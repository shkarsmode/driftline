import { Vector3 } from 'three';
import { clamp, DEG, lerp } from '../core/math';
import { POIS, SEA } from '../br/island';
import { ITEMS } from '../br/items';
import type { BotSituation } from '../br/abilities';
import type { GroundItem } from '../br/loot';
import type { Controller, Intent, Match } from '../br/match';
import type { Soldier } from '../br/soldier';
import { SKYDIVE } from '../br/skydive';
import { SHIP } from '../br/dropship';
import { G_WORLD, groups } from '../sim/physics';
import { BULLET_GRAVITY, WEAPONS, type WeaponId } from '../sim/weapons/defs';
import { rng } from '../sim/weapons/recoil';

/**
 * Bot behavior. Each bot perceives five times a second (sight with line-of-sight rays in a
 * view cone, gunshots it hears, hits it takes), re-decides what to do four times a second
 * (revive, rotate from the ring, fight, heal, loot, follow, roam) and steers and aims every
 * tick. Aim is a human-like model: a reaction delay before tracking starts, a turn rate, an
 * error that wanders and settles while tracking, target leading and bullet drop scaled by
 * skill, and recoil fought only as fast as the bot can turn. Personalities scale all of it.
 * Movement follows navmesh paths when a pathfinder is plugged in, otherwise straight lines
 * with whisker checks; bots that stop making progress jump, sidestep, then give up.
 */

export interface Personality {
  name: string;
  /** 0..1: how readily it pushes fights and how far it chases. */
  aggression: number;
  /** 0..1: aim quality (error size, leading, settling). */
  skill: number;
  /** Seconds from first sight to starting to track. */
  reaction: number;
  /** Degrees per second it can turn its aim. */
  turnRate: number;
  /** Preferred fighting distance, meters. */
  range: number;
  /** 0..1: how much it values looting over moving on. */
  greed: number;
  /** Weapons it likes, best first. */
  guns: WeaponId[];
}

export const PERSONALITIES: Personality[] = [
  {
    name: 'rusher',
    aggression: 0.9,
    skill: 0.55,
    reaction: 0.3,
    turnRate: 420,
    range: 12,
    greed: 0.4,
    guns: ['wasp', 'brute', 'verdict', 'pike'],
  },
  {
    name: 'marksman',
    aggression: 0.35,
    skill: 0.75,
    reaction: 0.38,
    turnRate: 300,
    range: 70,
    greed: 0.5,
    guns: ['warden', 'goliath', 'pike', 'verdict'],
  },
  {
    name: 'looter',
    aggression: 0.3,
    skill: 0.45,
    reaction: 0.45,
    turnRate: 300,
    range: 25,
    greed: 0.95,
    guns: ['pike', 'brute', 'wasp'],
  },
  {
    name: 'anchor',
    aggression: 0.5,
    skill: 0.65,
    reaction: 0.34,
    turnRate: 360,
    range: 30,
    greed: 0.6,
    guns: ['brute', 'pike', 'warden', 'wasp'],
  },
  {
    name: 'flanker',
    aggression: 0.7,
    skill: 0.6,
    reaction: 0.32,
    turnRate: 400,
    range: 18,
    greed: 0.5,
    guns: ['wasp', 'pike', 'verdict'],
  },
];

/** The player's teammate: steady, stays near the player, revives, fights alongside. */
export const PARTNER: Personality = {
  name: 'partner',
  aggression: 0.55,
  skill: 0.68,
  reaction: 0.3,
  turnRate: 420,
  range: 25,
  greed: 0.55,
  guns: ['pike', 'brute', 'wasp', 'warden'],
};

/** Optional navmesh queries (src/ai/nav.ts implements them). */
export interface Pathfinder {
  /** Corners from `from` to `to` on foot, or null if unreachable. */
  findPath(from: Vector3, to: Vector3): Vector3[] | null;
  /** Closest walkable point within half extents of `p` (about 1.5 m sideways and 2.5 m up or down by default). */
  closest(p: Vector3, out: Vector3, halfExtents?: Vector3): boolean;
  /** A random walkable point within `radius` of `center`. */
  randomPointNear(center: Vector3, radius: number, rand: () => number, out: Vector3): boolean;
}

export type Goal = 'drop' | 'loot' | 'fight' | 'heal' | 'revive' | 'ring' | 'follow' | 'roam';

interface Known {
  s: Soldier;
  pos: Vector3;
  seenAt: number;
  visible: boolean;
  /** When this target was first seen in the current engagement. */
  firstSeen: number;
}

/** What the bots of one match share: where teams land and which items are spoken for. */
interface Lobby {
  landings: Map<number, Vector3>;
  claims: Map<number, { id: number; until: number }>;
}

const LOBBIES = new WeakMap<Match, Lobby>();
function lobby(m: Match): Lobby {
  let l = LOBBIES.get(m);
  if (!l) LOBBIES.set(m, (l = { landings: new Map(), claims: new Map() }));
  return l;
}

const WORLD = groups(0xffff, G_WORLD);
/** Comfortable horizontal reach of a glide from the ship, meters. */
const GLIDE_REACH = 1.3 * SHIP.altitude + 40;
const UP = new Vector3(0, 1, 0);
const tmpA = new Vector3();
const tmpB = new Vector3();
const tmpC = new Vector3();
const tmpD = new Vector3();
const tmpE = new Vector3();
/** How far off the walkable network a destination may be and still be walked to (loot on a shelf). */
const REACH = new Vector3(2.4, 2, 2.4);
/** Where to look for the walkable network from off it (a ledge, a roof, a car): mostly below. */
const LEDGE = new Vector3(8, 40, 8);
/** First at about the same height (along a beach under a cliff, across a roof)... */
const LEVEL = new Vector3(24, 4, 24);
/** ...and last farther out: off a steep slope the nearest walkable ground can be a long way off. */
const FAR = new Vector3(30, 60, 30);
/** A beach: walkable ground at the waterline, searched for around a soldier in the sea. */
const BEACH = new Vector3(5, 3, 5);
const tmpF = new Vector3();
const near: GroundItem[] = [];

/** Horizontal distance over height of a skydive at a dive amount 0..1. */
const glideRatio = (dive: number) =>
  lerp(SKYDIVE.glideSpeed, SKYDIVE.diveSpeed, dive) / lerp(SKYDIVE.glideFall, SKYDIVE.diveFall, dive);

export class BotBrain implements Controller {
  goal: Goal = 'drop';
  /** Where it means to land. */
  readonly landing = new Vector3();
  private landingPicked = false;
  /** When the teammate last looked for walkable ground under the player it follows down. */
  private snapAt = -Infinity;
  private readonly rand: () => number;
  /** Per-bot spread so a lobby does not act in lockstep. */
  private readonly jitter: number;
  private thinkAt = 0;
  private seeAt = 0;
  private readonly known = new Map<number, Known>();
  target: Known | null = null;
  /** Current move destination and path. */
  readonly dest = new Vector3();
  hasDest = false;
  path: Vector3[] = [];
  private pathAt = -1;
  /** Seconds between path queries; shorter while off the walkable network. */
  private repath = 5;
  /** Off the navmesh (swimming, on a car or a roof): walk straight and steer round walls. */
  private offMesh = false;
  lootUid = -1;
  private reviveId = -1;
  /** Items it could not reach: uid -> retry time. */
  private readonly ignore = new Map<number, number>();
  /** Aim error that wanders and settles while tracking (radians). */
  private errYaw = 0;
  private errPitch = 0;
  private strafe = 1;
  private strafeAt = 0;
  private crouchAt = 0;
  private lastShotAt = 0;
  private burst = 0;
  private hurtAt = -99;
  private roamAt = 0;
  /** Progress toward the destination: best distance so far and when it improved. */
  private bestDist = Infinity;
  private bestAt = 0;
  private jumpAt = 0;
  private avoidAt = 0;
  private avoidOffset = 0;

  constructor(
    readonly p: Personality,
    seed: number,
    /** Soldier to stay near (the player, for their teammate). */
    readonly leader: Soldier | null = null,
    public paths: Pathfinder | null = null,
  ) {
    this.rand = rng(seed);
    this.jitter = this.rand();
    this.thinkAt = this.rand() * 0.25;
    this.seeAt = this.rand() * 0.2;
  }

  think(s: Soldier, m: Match, dt: number, it: Intent) {
    const t = m.time;
    if (s.state === 'dropship') return this.dropship(s, m, it);
    if (s.state === 'skydive') return this.skydive(s, m, it);
    if (t >= this.seeAt) {
      this.seeAt = t + 0.2;
      this.perceive(s, m);
    }
    if (t >= this.thinkAt) {
      this.thinkAt = t + 0.25;
      this.decide(s, m);
    }
    if (s.state === 'downed') this.downed(s, m, dt, it);
    else this.act(s, m, dt, it);
    // The aim code turns the soldier's view directly; hand it to the match as the move angles.
    it.move.yaw = s.yaw;
    it.move.pitch = s.pitch;
  }

  // ------------------------------------------------------------------ drop

  private dropship(s: Soldier, m: Match, it: Intent) {
    if (!this.landingPicked) this.pickLanding(s, m);
    const ship = m.ship;
    if (!ship.doorsOpen) return;
    if (this.leader) {
      // The player's teammate jumps with the player.
      if (this.leader.state !== 'dropship') it.jump = true;
      return;
    }
    // Bot squads jump together.
    if (m.teammates(s).some((o) => o.isBot && o.state === 'skydive')) {
      it.jump = true;
      return;
    }
    const pass = ship.closest(this.landing.x, this.landing.z);
    const d = Math.hypot(this.landing.x - ship.pos.x, this.landing.z - ship.pos.z);
    // At the closest point of the pass (a little early, spread per bot), or once the target is
    // in reach and falling behind.
    if (ship.t >= pass.t - 1 - this.jitter * 3 || (ship.t > pass.t && d > GLIDE_REACH * 0.8)) it.jump = true;
  }

  private pickLanding(s: Soldier, m: Match) {
    this.landingPicked = true;
    const lb = lobby(m);
    const mine = lb.landings.get(s.team);
    if (mine) {
      // Teammates land together, each on its own item near the first pick.
      this.landing.copy(this.landingSpot(m, mine, 22) ?? mine);
      return;
    }
    if (this.leader) {
      this.landing.copy(this.leader.mover.pos);
      return;
    }
    // Candidates: the points of interest and a few lone buildings with loot.
    const cands = POIS.map((p) => ({ x: p.x, z: p.z, r: p.r, tier: p.tier + 0.6 }));
    const items = [...m.loot.items.values()];
    for (let i = 0; i < 10 && items.length; i++) {
      const g = items[Math.floor(this.rand() * items.length)];
      if (POIS.some((p) => Math.hypot(g.pos.x - p.x, g.pos.z - p.z) < p.r + 40)) continue;
      cands.push({ x: g.pos.x, z: g.pos.z, r: 30, tier: 0 });
    }
    let best = cands[0];
    let bestScore = -Infinity;
    for (const c of cands) {
      const pass = m.ship.closest(c.x, c.z);
      let crowd = 0;
      for (const l of lb.landings.values()) if (Math.hypot(l.x - c.x, l.z - c.z) < c.r + 60) crowd++;
      const score =
        (pass.dist < GLIDE_REACH ? 0 : -8) +
        c.tier * 0.8 -
        crowd * (1.4 + 2 * (1 - this.p.aggression)) -
        pass.dist / 600 +
        this.rand() * 2.4;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    const center = tmpA.set(best.x, 0, best.z);
    this.landing.copy(this.landingSpot(m, center, best.r * 0.8) ?? center);
    lb.landings.set(s.team, this.landing.clone());
  }

  /** An item under open sky within `radius` of a point, to land on; or null. */
  private landingSpot(m: Match, c: Vector3, radius: number): Vector3 | null {
    m.loot.near(c, radius, near);
    for (let i = 0; i < 8 && near.length; i++) {
      const g = near[Math.floor(this.rand() * near.length)];
      if (!m.phys.raycast(tmpB.copy(g.pos).setY(g.pos.y + 0.5), UP, 40, WORLD)) return g.pos;
    }
    return near.length ? near[0].pos : null;
  }

  private skydive(s: Soldier, m: Match, it: Intent) {
    let target = this.landing;
    const leader = this.leader && this.leader.state !== 'dead' ? this.leader : null;
    if (leader) {
      // Follow the player down, onto walkable ground near where it comes down: a ledge on a cliff
      // that the player can hold is a slide into the sea for a bot.
      const lp = leader.mover.pos;
      target = lp;
      if (this.paths && m.time - this.snapAt > 0.25) {
        this.snapAt = m.time;
        tmpF.set(lp.x, m.island.heightAt(lp.x, lp.z), lp.z);
        if (!this.paths.closest(tmpF, this.landing, FAR)) this.landing.copy(lp);
      }
      if (this.paths) target = this.landing;
    }
    const p = s.mover.pos;
    const dx = target.x - p.x;
    const dz = target.z - p.z;
    const dist = Math.hypot(dx, dz);
    it.move.yaw = Math.atan2(-dx, -dz);
    it.move.fwd = dist > 4 ? 1 : 0;
    // Dive as steeply as still reaches the target: glide when far, full dive when overhead.
    const need = (dist / Math.max(1, s.skydive.altitude)) * 1.1;
    let dive = 1;
    // The teammate stays up with the player, so it can still turn where the player turns.
    if (need >= glideRatio(0) || (leader && p.y < leader.mover.pos.y - 4)) dive = 0;
    else if (need > glideRatio(1)) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (glideRatio(mid) > need) lo = mid;
        else hi = mid;
      }
      dive = lo;
    }
    it.move.pitch = -dive * SKYDIVE.fullDivePitch * DEG;
  }

  // ------------------------------------------------------------------ perception

  private perceive(s: Soldier, m: Match) {
    const eye = s.eye;
    const now = m.time;
    const fwdX = -Math.sin(s.yaw);
    const fwdZ = -Math.cos(s.yaw);
    const sightRange = this.p.range > 50 ? 300 : 180;
    // Hits taken turn the bot toward the shooter.
    const last = s.incoming[s.incoming.length - 1];
    if (last && now - last.at < 0.3) this.hurtAt = now;
    for (const o of m.soldiers) {
      if (o.team === s.team || !o.alive) {
        this.known.delete(o.id);
        continue;
      }
      const d = o.mover.pos.distanceTo(s.mover.pos);
      const k = this.known.get(o.id);
      // Out of phase: gone from sight (but remembered where it was).
      if (o.intangible) {
        if (k) k.visible = false;
        continue;
      }
      // Revealed by a scan: known through walls, not in sight.
      if (o.revealedTo(s.team, now) && !k?.visible) this.see(o, o.mover.pos, now, false);
      if (d > sightRange) {
        if (k) k.visible = false;
        continue;
      }
      const dirX = (o.mover.pos.x - s.mover.pos.x) / (d || 1);
      const dirZ = (o.mover.pos.z - s.mover.pos.z) / (d || 1);
      const inCone = dirX * fwdX + dirZ * fwdZ > Math.cos(60 * DEG) || d < 10 || now - this.hurtAt < 2;
      let visible = false;
      if (inCone) {
        const chest = tmpA.copy(o.mover.pos).setY(o.mover.pos.y + (o.downed ? 0.4 : 1.25));
        const dir = tmpB.subVectors(chest, eye);
        const len = dir.length();
        dir.divideScalar(len);
        visible = !m.phys.raycast(eye, dir, len - 0.3, WORLD) && !m.blocksSight(eye, chest);
      }
      if (visible) this.see(o, o.mover.pos, now, true);
      else if (k) {
        k.visible = false;
        if (now - k.seenAt > 15) this.known.delete(o.id);
      }
    }
    // Gunshots are heard: the shooter is known roughly where the shot came from.
    for (const n of m.noises) {
      if (n.soldier.team === s.team || !n.soldier.alive || now - n.time > 0.6) continue;
      const loud = n.weapon === 'goliath' || n.weapon === 'warden' ? 130 : 70;
      if (n.pos.distanceTo(s.mover.pos) < loud && !this.known.get(n.soldier.id)?.visible) this.see(n.soldier, n.pos, now, false);
    }
  }

  private see(o: Soldier, pos: Vector3, now: number, visible: boolean) {
    const k = this.known.get(o.id);
    if (!k) {
      this.known.set(o.id, { s: o, pos: pos.clone(), seenAt: now, visible, firstSeen: now });
      return;
    }
    if (visible && !k.visible && now - k.seenAt > 3) k.firstSeen = now;
    k.pos.copy(pos);
    k.seenAt = now;
    k.visible = visible;
  }

  // ------------------------------------------------------------------ decisions

  private decide(s: Soldier, m: Match) {
    const now = m.time;
    const p = s.mover.pos;
    // Best target: visible, close, weak; downed ones only when nothing else is up.
    let best: Known | null = null;
    let bestScore = -Infinity;
    for (const k of this.known.values()) {
      if (!k.s.alive) continue;
      const d = k.pos.distanceTo(p);
      const score = (k.visible ? 100 : 40 - (now - k.seenAt) * 4) - d * 0.3 - k.s.health.ehp / 10 + (k.s.downed ? -40 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = k;
      }
    }
    this.target = best;
    const h = s.health;
    const ehp = h.hp + h.shield;
    const maxEhp = h.maxHp + h.shieldMax;
    const armed = s.wc.slots.some((w) => w && (w.mag > 0 || w.reserve > 0));
    const heal = s.inv.pickHeal(h.hp, h.maxHp, h.shield, h.shieldMax);
    const threat = best && (best.visible || now - best.seenAt < 2) ? best.pos.distanceTo(p) : Infinity;
    const lb = lobby(m);

    // In the sea: wade for the nearest beach before anything else.
    if (p.y < SEA - 0.3 && !m.island.isLand(p.x, p.z)) {
      this.goal = 'ring';
      this.setDest(this.shore(s), m);
      return;
    }
    // A downed teammate comes first unless an enemy is right there.
    const downedMate = m.teammates(s).find((o) => o.downed && (!o.revivedBy || o.revivedBy === s));
    if (downedMate && threat > 25 && downedMate.mover.pos.distanceTo(p) < 90) {
      this.goal = 'revive';
      this.reviveId = downedMate.id;
      this.setDest(downedMate.mover.pos, m);
      return;
    }
    // The ring: move when what is left is not enough to walk in.
    if (this.ringUrgent(s, m) && threat > 30) {
      this.goal = 'ring';
      this.setDest(this.safePoint(s, m), m);
      return;
    }
    // Fight what is close or shooting at it; enemies farther off are watched, not chased across the map.
    const engage = 35 + 110 * this.p.aggression + (s.wc.slots.some((w) => w?.def.cls === 'sniper') ? 100 : 0);
    const fresh = best && (best.visible || now - best.seenAt < 1 + 5 * this.p.aggression);
    if (best && armed && fresh && (best.pos.distanceTo(p) < engage || now - this.hurtAt < 5)) {
      // Badly hurt and out of sight: patch up first unless the enemy is nearly dead.
      if (!best.visible && heal && ehp < maxEhp * 0.4 && best.s.health.ehp > 50 && this.p.aggression < 0.85) {
        this.goal = 'heal';
        return;
      }
      this.goal = 'fight';
      return;
    }
    if (heal && ehp < maxEhp * 0.8 && now - this.hurtAt > 2.5) {
      this.goal = 'heal';
      return;
    }
    // Stay near the leader (the player) before anything else that moves far.
    const leader = this.leader && this.leader.alive ? this.leader : null;
    if (leader && leader.mover.pos.distanceTo(p) > 30) {
      this.goal = 'follow';
      this.setDest(leader.mover.pos, m);
      return;
    }
    const item = this.findLoot(s, m);
    if (item) {
      if (this.goal !== 'loot' || this.lootUid !== item.uid) this.resetProgress(now);
      this.goal = 'loot';
      this.lootUid = item.uid;
      lb.claims.set(item.uid, { id: s.id, until: now + 2 });
      this.setDest(item.box >= 0 ? (m.loot.boxById(item.box)?.pos ?? item.pos) : item.pos, m);
      return;
    }
    if (leader) {
      this.goal = 'follow';
      if (leader.mover.pos.distanceTo(p) > 8) this.setDest(leader.mover.pos, m);
      else this.hasDest = false;
      return;
    }
    if (this.goal !== 'roam' || !this.hasDest || now > this.roamAt) {
      this.goal = 'roam';
      this.roamAt = now + 25 + this.rand() * 25;
      this.pickRoam(s, m);
    }
  }

  /** Will the ring catch this bot before it can walk into the next circle? */
  private ringUrgent(s: Soldier, m: Match): boolean {
    const r = m.ring;
    const p = s.mover.pos;
    if (r.outside(p.x, p.z)) return true;
    if (r.phase === 'done') return false;
    const out = Math.hypot(p.x - r.to.x, p.z - r.to.z) - r.to.r;
    if (out <= 0) return false;
    const need = out / 6 + 8;
    const margin = r.now.r - Math.hypot(p.x - r.now.x, p.z - r.now.z);
    const edgeSpeed = Math.max(0.1, (r.from.r - r.to.r) / r.current.close);
    const left = (r.phase === 'wait' ? r.timeLeft : 0) + margin / edgeSpeed;
    return need > left * (0.55 + 0.35 * this.p.aggression);
  }

  /**
   * The nearest beach to a soldier in the sea: walkable ground at the waterline, found on rings
   * of growing radius (a cliff top above the water would be nearer, and no way out). Without a
   * navmesh, or with no beach in reach, the way to the middle of the island.
   */
  private shore(s: Soldier): Vector3 {
    const p = s.mover.pos;
    const nav = this.paths;
    let best = Infinity;
    for (let r = 8; nav && r <= 64 && best === Infinity; r *= 2) {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        tmpF.set(p.x + Math.cos(a) * r, SEA + 1.5, p.z + Math.sin(a) * r);
        // The nearest polygon can reach far up a slope: keep only ground at the waterline.
        if (!nav.closest(tmpF, tmpE, BEACH) || tmpE.y > SEA + 4.5) continue;
        const d = Math.hypot(tmpE.x - p.x, tmpE.z - p.z);
        if (d < best) {
          best = d;
          tmpC.copy(tmpE);
        }
      }
    }
    if (best === Infinity) {
      const d = Math.hypot(p.x, p.z) || 1;
      tmpC.set(p.x - (p.x / d) * 60, SEA, p.z - (p.z / d) * 60);
    }
    return tmpC;
  }

  /** A point well inside the next circle on this bot's side of it, on land. */
  private safePoint(s: Soldier, m: Match): Vector3 {
    const r = m.ring.phase === 'done' ? m.ring.now : m.ring.to;
    const p = s.mover.pos;
    const d = Math.hypot(p.x - r.x, p.z - r.z) || 1;
    const depth = Math.min(d, r.r * 0.55);
    let x = r.x + ((p.x - r.x) / d) * depth;
    let z = r.z + ((p.z - r.z) / d) * depth;
    if (!m.island.isLand(x, z, 4)) {
      x = r.x;
      z = r.z;
    }
    tmpC.set(x, m.island.heightAt(x, z), z);
    if (this.paths?.randomPointNear(tmpC, 12, this.rand, tmpD)) tmpC.copy(tmpD);
    return tmpC;
  }

  private pickRoam(s: Soldier, m: Match) {
    // A nearby point of interest or open ground inside the next circle, nearer ones first.
    const r = m.ring.to;
    const p = s.mover.pos;
    let bestScore = -Infinity;
    for (let i = 0; i < 16; i++) {
      const poi = POIS[Math.floor(this.rand() * POIS.length)];
      const x = i < 8 ? poi.x + (this.rand() - 0.5) * poi.r : r.x + (this.rand() - 0.5) * r.r * 1.6;
      const z = i < 8 ? poi.z + (this.rand() - 0.5) * poi.r : r.z + (this.rand() - 0.5) * r.r * 1.6;
      if (Math.hypot(x - r.x, z - r.z) > r.r * 0.85 || !m.island.isLand(x, z, 8)) continue;
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < 40) continue;
      const score = -d / 150 + (i < 8 ? 0.8 : 0) + this.rand();
      if (score > bestScore) {
        bestScore = score;
        tmpA.set(x, m.island.heightAt(x, z), z);
      }
    }
    if (bestScore > -Infinity && this.paths?.randomPointNear(tmpA, 10, this.rand, tmpD)) tmpA.copy(tmpD);
    this.setDest(bestScore > -Infinity ? tmpA : this.safePoint(s, m), m);
  }

  /** What a held gun is worth to this bot: tier and liking, or -9 when it has no rounds at all. */
  private gunValue(s: Soldier, slot: number): number {
    const w = s.wc.slots[slot];
    if (!w || w.mag + w.reserve <= 0) return -9;
    const pref = this.p.guns.indexOf(w.def.id);
    return w.tier + (pref >= 0 ? 4 - pref : 0);
  }

  /** The slot a better gun should replace. */
  private worstSlot(s: Soldier): number {
    return this.gunValue(s, 0) <= this.gunValue(s, 1) ? 0 : 1;
  }

  private findLoot(s: Soldier, m: Match): GroundItem | null {
    const now = m.time;
    const p = s.mover.pos;
    const lb = lobby(m);
    // Out of rounds counts as unarmed: search far, and rounds or a loaded gun come first.
    const hungry = !s.wc.slots.some((w) => w && (w.mag > 0 || w.reserve > 0));
    const radius = hungry ? 90 : 18 + this.p.greed * 32;
    m.loot.near(p, radius, near);
    for (const b of m.loot.boxes) if (b.pos.distanceTo(p) < radius) near.push(...b.items);
    let best: GroundItem | null = null;
    let bestScore = 0;
    let second: GroundItem | null = null;
    for (const g of near) {
      if ((this.ignore.get(g.uid) ?? 0) > now) continue;
      const claim = lb.claims.get(g.uid);
      if (claim && claim.id !== s.id && claim.until > now) continue;
      const dy = g.pos.y - p.y;
      // Without a navmesh only what is on about the same level is reachable.
      if (!this.paths && (dy > 1.6 || dy < -5)) continue;
      if (!s.inv.wants(g.stack)) continue;
      const value = this.itemValue(s, g, hungry);
      if (value <= 0) continue;
      const d = Math.hypot(g.pos.x - p.x, g.pos.z - p.z) + Math.abs(dy) * 2;
      const score = value * (0.5 + this.p.greed) - d * (hungry ? 0.04 : 0.1);
      if (score > bestScore) {
        bestScore = score;
        second = best;
        best = g;
      }
    }
    for (const g of [best, second]) {
      if (!g) continue;
      if (this.paths || g.pos.distanceTo(p) < 2.5 || this.clearLine(s, m, g.pos)) return g;
      // Blocked from here: try again later, from somewhere else.
      this.ignore.set(g.uid, now + 12);
    }
    return null;
  }

  private itemValue(s: Soldier, g: GroundItem, hungry: boolean): number {
    const def = ITEMS[g.stack.item];
    switch (def.kind) {
      case 'weapon': {
        const id = def.weapon!;
        const pref = this.p.guns.indexOf(id);
        const tier = g.stack.tier ?? 0;
        const like = pref >= 0 ? 4 - pref : 0;
        if (!s.wc.slots[0] && !s.wc.slots[1]) return 30 + like + tier;
        // A gun on the ground comes loaded: the way back into a fight for a bot that is dry.
        const loaded = (g.stack.mag ?? 0) > 0 || s.inv.ammoFor(id) > 0;
        if (hungry && loaded) return 24 + like + tier;
        if (s.wc.slots.some((w) => !w)) return 12 + like + tier;
        // Only swap for a clearly better gun than the worse one held (a dry one is worth nothing),
        // and never for one it could not load: that is how two guns get swapped back and forth.
        if (!loaded) return 0;
        return tier + like - this.gunValue(s, this.worstSlot(s)) - 1.5;
      }
      case 'ammo': {
        // Worth more the fewer rounds the guns that take it have left.
        let used = false;
        let rounds = s.inv.count(g.stack.item);
        for (const w of s.wc.slots)
          if (w && WEAPONS[w.def.id].ammo === def.ammo) {
            used = true;
            rounds += w.mag;
          }
        return used ? 3 + 14 * clamp(1 - rounds / 150, 0, 1) : 0;
      }
      case 'heal': {
        // A full stack of each is plenty: the rest of the backpack is for rounds.
        const have = s.inv.count(g.stack.item);
        return have >= def.stack ? 0 : 3 - Math.min(2.5, have / 3);
      }
      default:
        return 9 + (def.level ?? 0);
    }
  }

  /** Can it walk straight to a point (nothing solid at chest height in between)? */
  private clearLine(s: Soldier, m: Match, to: Vector3): boolean {
    const from = tmpA.copy(s.mover.pos).setY(s.mover.pos.y + 1.0);
    const dir = tmpB
      .copy(to)
      .setY(to.y + 0.6)
      .sub(from);
    const len = dir.length();
    if (len < 0.01) return true;
    dir.divideScalar(len);
    return !m.phys.raycast(from, dir, len, WORLD);
  }

  private setDest(p: Vector3, m: Match) {
    if (this.hasDest && this.dest.distanceTo(p) < 2) return;
    this.dest.copy(p);
    this.hasDest = true;
    this.path = [];
    this.pathAt = -99;
    this.resetProgress(m.time);
  }

  private resetProgress(now: number) {
    this.bestDist = Infinity;
    this.bestAt = now;
  }

  // ------------------------------------------------------------------ acting

  private act(s: Soldier, m: Match, dt: number, it: Intent) {
    const now = m.time;
    const k = this.target;
    // Draw a gun if holstered and the hands are free.
    if (s.wc.active < 0 && !s.healing && !s.reviving && this.goal !== 'heal' && this.goal !== 'revive') {
      const slot = s.wc.slots[0] ? 0 : s.wc.slots[1] ? 1 : -1;
      if (slot >= 0) it.slot = slot;
    }
    switch (this.goal) {
      case 'fight':
        if (k) this.fight(s, m, k, dt, it);
        break;
      case 'heal': {
        const h = s.inv.pickHeal(s.health.hp, s.health.maxHp, s.health.shield, s.health.shieldMax);
        if (!s.healing && h) it.heal = h;
        // Shuffle a little while healing and keep an eye on the last threat.
        if (now > this.strafeAt) {
          this.strafeAt = now + 0.6 + this.rand();
          this.strafe = this.rand() < 0.5 ? -1 : 1;
        }
        it.move.side = this.strafe * 0.6;
        if (k) this.lookAt(s, k.pos, dt, 0.5);
        return;
      }
      case 'revive': {
        const mate = m.soldier(this.reviveId);
        if (mate && mate.downed) {
          if (mate.mover.pos.distanceTo(s.mover.pos) < 2.2) {
            it.revive = mate.id;
            this.lookAt(s, mate.mover.pos, dt, 0.3);
            return;
          }
          this.walk(s, m, dt, it, true);
        }
        break;
      }
      case 'loot': {
        const g = m.loot.get(this.lootUid);
        if (!g) {
          this.thinkAt = now;
          break;
        }
        const at = g.box >= 0 ? (m.loot.boxById(g.box)?.pos ?? g.pos) : g.pos;
        if (at.distanceTo(s.mover.pos) < 2.6) {
          // A gun on the ground replaces the one in hand: hold the worse one first.
          const swap = ITEMS[g.stack.item].kind === 'weapon' && s.wc.slots[0] && s.wc.slots[1] ? this.worstSlot(s) : -1;
          if (swap >= 0 && s.wc.active !== swap) {
            if (s.wc.phase !== 'holster') it.slot = swap;
          } else {
            it.take = g.uid;
            this.thinkAt = now + 0.15;
          }
        } else this.walk(s, m, dt, it, at.distanceTo(s.mover.pos) > 6);
        break;
      }
      case 'ring':
      case 'roam':
        this.walk(s, m, dt, it, true);
        break;
      case 'follow':
        this.walk(s, m, dt, it, this.dest.distanceTo(s.mover.pos) > 14);
        break;
    }
    // Reload when low and nothing is in sight; when empty, always.
    const w = s.wc.weapon;
    if (w && w.reserve > 0 && s.wc.phase === 'ready' && (w.mag === 0 || (w.mag < w.magSize * 0.5 && !k?.visible)))
      it.reload = true;
    // Legend abilities: the kit decides from the situation.
    if (s.kit?.botUse && s.state === 'alive') s.kit.botUse(s, m, this.situation(s, m), it);
  }

  private readonly sit: BotSituation = {
    goal: 'roam',
    target: null,
    targetPos: null,
    targetVisible: false,
    targetDist: Infinity,
    sinceHurt: 99,
    health: 1,
    dest: null,
    downedMate: null,
    aggression: 0,
    skill: 0,
  };

  private situation(s: Soldier, m: Match): BotSituation {
    const k = this.target;
    const sit = this.sit;
    const h = s.health;
    sit.goal = this.goal;
    sit.target = k?.s ?? null;
    sit.targetPos = k?.pos ?? null;
    sit.targetVisible = !!k?.visible;
    sit.targetDist = k ? k.pos.distanceTo(s.mover.pos) : Infinity;
    sit.sinceHurt = m.time - this.hurtAt;
    sit.health = (h.hp + h.shield) / Math.max(1, h.maxHp + h.shieldMax);
    sit.dest = this.hasDest ? this.dest : null;
    sit.downedMate = m.teammates(s).find((o) => o.downed) ?? null;
    sit.aggression = this.p.aggression;
    sit.skill = this.p.skill;
    return sit;
  }

  private fight(s: Soldier, m: Match, k: Known, dt: number, it: Intent) {
    const now = m.time;
    const w = s.wc.weapon;
    const d = k.pos.distanceTo(s.mover.pos);
    // Pick the better gun for the distance (an empty one counts against it).
    if (s.wc.phase === 'ready' && s.wc.slots[0] && s.wc.slots[1]) {
      const fit = (i: number) => {
        const g = s.wc.slots[i]!;
        const ideal = g.def.cls === 'sniper' ? 90 : g.def.cls === 'smg' ? 10 : g.def.cls === 'pistol' ? 18 : 30;
        return -Math.abs(Math.log((d + 5) / (ideal + 5))) + (g.mag > 0 ? 0 : g.reserve > 0 ? -1.5 : -9);
      };
      const want = fit(0) >= fit(1) ? 0 : 1;
      if (want !== s.wc.active && Math.abs(fit(0) - fit(1)) > 0.6) it.slot = want;
    }
    // Aim at the chest, leading a moving target and allowing for drop, both by skill.
    const aimPoint = tmpC.copy(k.visible ? k.s.mover.pos : k.pos);
    aimPoint.y += k.s.downed ? 0.35 : 1.25;
    if (k.visible && w) {
      const flight = d / w.def.speed;
      aimPoint.addScaledVector(k.s.mover.vel, flight * this.p.skill);
      aimPoint.y += 0.5 * BULLET_GRAVITY * w.def.gravityScale * flight * flight * this.p.skill;
    }
    const tracking = k.visible && now - k.firstSeen > this.p.reaction;
    const err = this.lookAt(s, aimPoint, dt, tracking ? 1 : 0.35);
    const h = s.health;
    const low = h.hp + h.shield < (h.maxHp + h.shieldMax) * 0.3 && this.p.aggression < 0.75;
    // Movement: hold the preferred range, strafe, crouch now and then; back off when low.
    if (now > this.strafeAt) {
      this.strafeAt = now + 0.4 + this.rand() * 1.1;
      this.strafe = this.rand() < 0.5 ? -1 : 1;
      if (this.rand() < 0.12 * this.p.aggression && s.mover.onGround) it.move.jump = true;
    }
    if (!k.visible) {
      // Push the last known position if aggressive enough, otherwise hold and watch.
      if (this.p.aggression > 0.45 && !low) {
        this.setDest(k.pos, m);
        this.walk(s, m, dt, it, false);
        this.lookAt(s, aimPoint, dt, 0.5);
      }
      return;
    }
    const wantRange = w?.def.cls === 'sniper' ? Math.max(this.p.range, 60) : this.p.range;
    it.move.side = this.strafe;
    it.move.fwd = low ? -1 : d > wantRange * 1.3 ? 1 : d < wantRange * 0.6 ? -0.7 : 0;
    if (k.s.downed && this.p.aggression > 0.5) it.move.fwd = 1;
    if (now > this.crouchAt) {
      this.crouchAt = now + 0.8 + this.rand() * 2;
      it.move.crouch = this.rand() < 0.25;
    }
    // Fire control: in range, on target, with bursts at distance.
    if (!w || !tracking) return;
    const maxRange = w.def.cls === 'sniper' ? 450 : w.def.cls === 'smg' ? 45 : w.def.cls === 'pistol' ? 70 : 150;
    if (d > maxRange) return;
    const allowed = Math.atan2(0.45, d) + 0.6 * DEG;
    if (err > allowed * 2.5) return;
    it.ads = d > 12 || w.def.cls === 'sniper';
    if (w.def.mode === 'auto') {
      const burstLen = d < 20 ? 40 : d < 50 ? 7 : 3;
      if (this.burst < burstLen) {
        it.fire = true;
        this.burst += dt * (w.def.rpm / 60);
        this.lastShotAt = now;
      } else if (now - this.lastShotAt > 0.2 + d / 250) this.burst = 0;
    } else {
      const gap = w.def.mode === 'bolt' ? 0.35 + (1 - this.p.skill) * 0.6 : 0.16 + this.rand() * 0.2;
      if (now - this.lastShotAt > gap && err < allowed * 1.3) {
        it.fire = true;
        it.firePresses = 1;
        this.lastShotAt = now;
      }
    }
  }

  /**
   * Turn the view toward a point at the bot's turn rate, with an aim error that wanders and
   * settles while it focuses; returns the angle left to the true direction (radians).
   */
  private lookAt(s: Soldier, p: Vector3, dt: number, focus: number): number {
    const eye = s.eye;
    const dx = p.x - eye.x;
    const dy = p.y - eye.y;
    const dz = p.z - eye.z;
    const flat = Math.hypot(dx, dz);
    const wantYaw = Math.atan2(-dx, -dz);
    const wantPitch = Math.atan2(dy, flat);
    const spread = (1 - this.p.skill) * 2.4 * DEG + 0.5 * DEG;
    const settle = Math.exp(-dt * (1.2 + 2.5 * this.p.skill) * focus);
    if (this.rand() < dt * 3) {
      this.errYaw += (this.rand() - 0.5) * spread;
      this.errPitch += (this.rand() - 0.5) * spread * 0.6;
    }
    this.errYaw *= settle;
    this.errPitch *= settle;
    let dyaw = wantYaw + this.errYaw - s.yaw;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    const maxStep = this.p.turnRate * DEG * dt * (0.4 + 0.6 * focus);
    s.yaw += clamp(dyaw, -maxStep, maxStep);
    s.pitch += clamp(wantPitch + this.errPitch - s.pitch, -maxStep, maxStep);
    s.pitch = clamp(s.pitch, -85 * DEG, 85 * DEG);
    let ry = wantYaw - s.yaw;
    ry = Math.atan2(Math.sin(ry), Math.cos(ry));
    return Math.hypot(ry * Math.cos(wantPitch), wantPitch - s.pitch);
  }

  /** Walk toward the destination along the path (or straight), looking where it goes. */
  private walk(s: Soldier, m: Match, dt: number, it: Intent, sprint: boolean) {
    if (!this.hasDest) return;
    const now = m.time;
    const p = s.mover.pos;
    const nav = this.paths;
    if (nav && now - this.pathAt > this.repath) {
      this.pathAt = now;
      if (!nav.closest(p, tmpD)) {
        // Off the network: make for the nearest walkable ground (off the ledge, across the slope),
        // then straight on, steering round walls, and look again soon. In the sea the destination
        // is already the beach.
        this.offMesh = true;
        this.repath = 1;
        const wet = p.y < SEA - 0.3;
        const found = !wet && (nav.closest(p, tmpD, LEVEL) || nav.closest(p, tmpD, LEDGE) || nav.closest(p, tmpD, FAR));
        this.path = found ? [tmpD.clone(), this.dest.clone()] : [];
      } else {
        this.offMesh = false;
        this.repath = 5;
        // A teammate off the network (on a ledge, a roof edge) is followed to the walkable ground
        // nearest it.
        const reach = nav.closest(this.dest, tmpE, REACH);
        const end = reach || (this.goal === 'follow' && nav.closest(this.dest, tmpE, FAR)) ? tmpE : this.dest;
        const path = nav.findPath(p, end);
        if (!path) return this.giveUp(s, m);
        // Loot can lie a step off the network: finish with a straight step onto it.
        if (reach && Math.hypot(end.x - this.dest.x, end.z - this.dest.z) > 0.6) path.push(this.dest.clone());
        this.path = path;
      }
    }
    if (this.path.length === 0) this.path = [this.dest.clone()];
    while (this.path.length > 1 && Math.hypot(this.path[0].x - p.x, this.path[0].z - p.z) < 1.2) this.path.shift();
    const next = this.path[0];
    const dx = next.x - p.x;
    const dz = next.z - p.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.8 && this.path.length <= 1) {
      if (this.goal === 'roam' || this.goal === 'ring') this.hasDest = false;
      // Right under or over loot it cannot reach (on a deck, in the rafters): try something else.
      else if (this.goal === 'loot' && this.dest.distanceTo(p) > 2.5) this.giveUp(s, m);
      return;
    }
    let yaw = Math.atan2(-dx, -dz);
    // Whiskers (about ten times a second): without a navmesh, turn away from walls ahead.
    if (!nav || this.offMesh) {
      if (now >= this.avoidAt) {
        this.avoidAt = now + 0.1;
        this.avoidOffset = this.avoid(s, m, yaw);
      }
      yaw += this.avoidOffset;
    }
    if (this.goal !== 'fight') {
      let d = yaw - s.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      s.yaw += clamp(d, -6 * dt, 6 * dt);
      s.pitch *= 1 - Math.min(1, dt * 3);
    }
    const rel = yaw - s.yaw;
    it.move.fwd = Math.cos(rel);
    it.move.side = -Math.sin(rel);
    it.move.sprint = sprint && Math.cos(rel) > 0.7 && !s.healing;
    // Progress: jump and sidestep when it stalls, give up when it stays stuck.
    const goalDist = Math.hypot(this.dest.x - p.x, this.dest.z - p.z) + Math.abs(this.dest.y - p.y) * 0.5;
    if (goalDist < this.bestDist - 0.5) {
      this.bestDist = goalDist;
      this.bestAt = now;
    } else if (now - this.bestAt > 1.8) {
      if (now > this.jumpAt) {
        it.move.jump = true;
        this.jumpAt = now + 1.1;
        this.strafe = -this.strafe;
      }
      it.move.side += this.strafe;
      if (now - this.bestAt > 5) this.giveUp(s, m);
    }
    it.move.jumpHeld = it.move.jump;
  }

  /** Stuck or unreachable: drop this destination and try something else. */
  private giveUp(s: Soldier, m: Match) {
    const now = m.time;
    if (this.goal === 'loot' && this.lootUid >= 0) {
      this.ignore.set(this.lootUid, now + 30);
      lobby(m).claims.delete(this.lootUid);
      this.lootUid = -1;
      this.hasDest = false;
      this.thinkAt = now;
    } else if (this.goal === 'roam') {
      this.hasDest = false;
      this.roamAt = 0;
    } else {
      // Ring, follow, revive: step aside for a bit, then try the way again.
      const a = this.rand() * Math.PI * 2;
      const p = s.mover.pos;
      this.path.unshift(new Vector3(p.x + Math.cos(a) * 10, p.y, p.z + Math.sin(a) * 10));
    }
    this.resetProgress(now);
  }

  private avoid(s: Soldier, m: Match, yaw: number): number {
    const from = tmpA.copy(s.mover.pos).setY(s.mover.pos.y + 0.9);
    // On dry land the sea counts as a wall: a bot off the network never walks off a cliff into it.
    const dry = s.mover.pos.y > SEA + 0.2;
    const probe = (a: number) => {
      const dir = tmpB.set(-Math.sin(a), 0, -Math.cos(a));
      if (dry && m.island.heightAt(from.x + dir.x * 5, from.z + dir.z * 5) < SEA - 0.4) return 0;
      return m.phys.raycast(from, dir, 3, WORLD)?.distance ?? 99;
    };
    if (probe(yaw) > 2.5) return 0;
    for (const off of [0.6, -0.6, 1.2, -1.2, 1.9, -1.9]) if (probe(yaw + off) > 2.5) return off;
    return Math.PI * 0.75;
  }

  private downed(s: Soldier, m: Match, dt: number, it: Intent) {
    // Crawl toward a standing teammate; raise the down shield toward a visible threat.
    const mate = m.teammates(s).find((o) => o.state === 'alive');
    if (mate && mate.mover.pos.distanceTo(s.mover.pos) > 2) {
      this.goal = 'follow';
      this.setDest(mate.mover.pos, m);
      this.walk(s, m, dt, it, false);
    }
    const k = this.target;
    if (k?.visible) {
      this.lookAt(s, k.pos, dt, 0.4);
      it.kdUp = true;
    }
  }
}
