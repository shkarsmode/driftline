import { Vector3 } from 'three';
import type { DamageResult } from '../sim/combat/health';
import type { HitZone } from '../sim/combat/hitbox';
import { emptyCmd, type MoveCmd } from '../sim/movement/mover';
import { G_WORLD, groups, type PhysicsWorld } from '../sim/physics';
import { type Stance, WEAPONS, type WeaponId } from '../sim/weapons/defs';
import { type Projectile, type ProjectileHit, Projectiles } from '../sim/weapons/projectiles';
import { rng } from '../sim/weapons/recoil';
import { WeaponInstance } from '../sim/weapons/weapon';
import { Dropship } from './dropship';
import type { Stack } from './inventory';
import { Inventory } from './inventory';
import { type Island, SEA, SIZE } from './island';
import { type HealId, type ItemId, ITEMS } from './items';
import { type GroundItem, LootWorld } from './loot';
import { Ring, RING_TICK } from './ring';
import { HEAL_MOVE_SCALE, REVIVE_RANGE, REVIVE_TIME, Soldier } from './soldier';
import type { LootSpot } from './structures';

/** What a soldier wants to do this tick: the player's input or a bot's decision. */
export interface Intent {
  move: MoveCmd;
  fire: boolean;
  firePresses: number;
  ads: boolean;
  reload: boolean;
  /** Draw a slot (0, 1) or holster (-1); null leaves it. */
  slot: number | null;
  /** Jump out of the dropship. */
  jump: boolean;
  /** Pick up this ground or box item. */
  take: number | null;
  /** Hold to revive this teammate (soldier id), or -1. */
  revive: number;
  /** Start a heal. */
  heal: HealId | null;
  /** Downed: hold the down shield up. */
  kdUp: boolean;
}

export function emptyIntent(): Intent {
  return {
    move: emptyCmd(),
    fire: false,
    firePresses: 0,
    ads: false,
    reload: false,
    slot: null,
    jump: false,
    take: null,
    revive: -1,
    heal: null,
    kdUp: false,
  };
}

/** Fills an intent for one soldier each tick. */
export interface Controller {
  think(s: Soldier, match: Match, dt: number, out: Intent): void;
  /**
   * Optional: run the soldier's weapons itself (the player, through PlayerCombat with its
   * viewmodel and sounds). Bots leave it out and the match ticks their WeaponController.
   */
  weapons?(s: Soldier, match: Match, dt: number, intent: Intent): void;
}

export interface Team {
  id: number;
  members: Soldier[];
  /** Final placement once out (1 = winner), 0 while still in. */
  placement: number;
  color: string;
}

export type FeedKind = 'knock' | 'kill' | 'ring' | 'fall' | 'bleed';

export interface FeedEntry {
  id: number;
  time: number;
  kind: FeedKind;
  killer?: Soldier;
  victim: Soldier;
  weapon?: WeaponId;
  headshot?: boolean;
}

export type MatchEvent =
  | { type: 'shot'; soldier: Soldier; origin: Vector3; dir: Vector3; weapon: WeaponId; projectile: Projectile }
  | { type: 'impact'; hit: ProjectileHit }
  | {
      type: 'hit';
      attacker: Soldier | null;
      target: Soldier;
      dealt: number;
      res: DamageResult;
      zone: HitZone | 'kd' | 'ring';
      point: Vector3;
      dir: Vector3;
    }
  | { type: 'knock'; attacker: Soldier | null; target: Soldier }
  | { type: 'death'; attacker: Soldier | null; target: Soldier }
  | { type: 'revive'; by: Soldier; target: Soldier }
  | { type: 'heal'; soldier: Soldier; item: HealId }
  | { type: 'take'; soldier: Soldier; stack: Stack }
  | { type: 'jump'; soldier: Soldier }
  | { type: 'land'; soldier: Soldier }
  | { type: 'core'; soldier: Soldier; level: number }
  | { type: 'ring'; round: number; phase: 'wait' | 'close' | 'done' }
  | { type: 'teamOut'; team: Team; placement: number }
  | { type: 'end'; winner: Team | null };

export interface MatchConfig {
  seed: number;
  teams: number;
  teamSize: number;
  /** Names and legends for every soldier, team by team; the first is the player if `player` is set. */
  roster: { name: string; legend: string }[];
}

const DOWN = new Vector3(0, -1, 0);
/** Squad slot colors: the first member, the second. */
export const TEAM_COLORS = ['#f2b544', '#4fc3f7'];
/** Below this height a soldier has fallen into the sea floor or out of the world. */
const FALL_DEATH_Y = -30;
/** Wading speed in shallow water, the depth where the sea is out of bounds, and the grace time. */
const WADE_SCALE = 0.55;
const DEEP_WATER = 1.4;
export const OUT_OF_BOUNDS_TIME = 6;

/**
 * A battle royale match on TIDEBREAK: teams of soldiers, the dropship, loot, the ring,
 * damage between soldiers with knockdowns, bleed-out, revives and death boxes, and the
 * end. Pure simulation: no rendering, no DOM. The game reads `events` after each tick.
 */
export class Match {
  readonly soldiers: Soldier[] = [];
  readonly teams: Team[] = [];
  readonly loot = new LootWorld();
  readonly ring: Ring;
  readonly ship: Dropship;
  readonly projectiles: Projectiles;
  readonly events: MatchEvent[] = [];
  readonly feed: FeedEntry[] = [];
  readonly rand: () => number;
  readonly controllers = new Map<number, Controller>();
  /** Gunshots of the last moments, for bots to hear: where, when and who. */
  readonly noises: { pos: Vector3; time: number; soldier: Soldier; weapon: WeaponId }[] = [];
  time = 0;
  phase: 'dropship' | 'playing' | 'ended' = 'dropship';
  winner: Team | null = null;
  private feedId = 1;
  private boxId = 1;
  private readonly intent = emptyIntent();
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();

  constructor(
    readonly phys: PhysicsWorld,
    readonly island: Island,
    lootSpots: LootSpot[],
    cfg: MatchConfig,
    /** The player's weapon controller (PlayerCombat's), used for soldier 1. */
    playerWc?: Soldier['wc'],
    projectiles?: Projectiles,
  ) {
    this.rand = rng(cfg.seed);
    this.projectiles = projectiles ?? new Projectiles(phys);
    this.ring = new Ring(this.rand, (x, z) => island.isLand(x, z, 30));
    this.ship = new Dropship(this.rand);
    let id = 1;
    for (let t = 0; t < cfg.teams; t++) {
      const team: Team = { id: t + 1, members: [], placement: 0, color: TEAM_COLORS[0] };
      for (let k = 0; k < cfg.teamSize; k++) {
        const r = cfg.roster[(id - 1) % cfg.roster.length];
        const s = new Soldier(id, team.id, r.name, r.legend, !(playerWc && id === 1), phys, id === 1 ? playerWc : undefined);
        s.starterKit();
        s.mover.teleport(this.ship.pos);
        this.soldiers.push(s);
        team.members.push(s);
        id++;
      }
      this.teams.push(team);
    }
    this.loot.spawn(lootSpots, this.rand);
  }

  soldier(id: number): Soldier | undefined {
    return this.soldiers[id - 1];
  }

  team(id: number): Team {
    return this.teams[id - 1];
  }

  teammates(s: Soldier): Soldier[] {
    return this.team(s.team).members.filter((m) => m !== s);
  }

  get squadsLeft() {
    return this.teams.filter((t) => t.placement === 0).length;
  }

  get playersAlive() {
    return this.soldiers.filter((s) => s.state !== 'dead').length;
  }

  // ------------------------------------------------------------------ tick

  tick(dt: number) {
    this.events.length = 0;
    if (this.phase === 'ended') return;
    this.time += dt;
    while (this.noises.length && this.time - this.noises[0].time > 1.5) this.noises.shift();
    this.ship.tick(dt);
    if (this.phase === 'dropship' && this.soldiers.every((s) => s.state !== 'dropship')) this.phase = 'playing';
    // The ring starts counting when the doors open.
    if (this.ship.doorsOpen) {
      const before = `${this.ring.round}|${this.ring.phase}`;
      this.ring.tick(dt);
      if (`${this.ring.round}|${this.ring.phase}` !== before)
        this.events.push({ type: 'ring', round: this.ring.round, phase: this.ring.phase });
    }

    for (const s of this.soldiers) s.updateHitbox();

    for (const s of this.soldiers) {
      if (s.state === 'dead') continue;
      const c = this.controllers.get(s.id);
      const it = this.intent;
      resetIntent(it);
      it.move.yaw = s.yaw;
      it.move.pitch = s.pitch;
      c?.think(s, this, dt, it);
      s.yaw = it.move.yaw;
      s.pitch = it.move.pitch;
      this.tickSoldier(s, it, dt, c);
    }

    this.projectiles.tick(dt, this.soldiers);
    for (const h of this.projectiles.events) {
      if (h.kind === 'world') this.events.push({ type: 'impact', hit: h });
      else if (h.target) this.shotHit(h);
    }
    this.projectiles.events.length = 0;
    this.projectiles.spawned.length = 0;

    this.tickRing(dt);
    this.tickDowned(dt);
    this.checkEnd();
  }

  private tickSoldier(s: Soldier, it: Intent, dt: number, c?: Controller) {
    const m = s.mover;
    if (s.state === 'dropship') {
      m.teleport(this.ship.pos);
      if ((it.jump && this.ship.doorsOpen) || this.ship.done) {
        s.state = 'skydive';
        s.skydive.start(this.tmp.copy(this.ship.pos).setY(this.ship.pos.y - 4), this.ship.vel);
        this.events.push({ type: 'jump', soldier: s });
      }
      return;
    }
    if (s.state === 'skydive') {
      m.tick(it.move, dt);
      if (s.skydive.landed || !m.control) {
        s.state = 'alive';
        // Draw a weapon on landing if there is one.
        if (s.wc.active < 0) s.wc.select(s.wc.slots[0] ? 0 : s.wc.slots[1] ? 1 : -1);
        this.events.push({ type: 'land', soldier: s });
      }
      this.fellOut(s, dt);
      return;
    }

    // Items: pick up what the intent names (within reach).
    if (it.take !== null && s.state === 'alive') this.take(s, it.take);
    // Heals.
    if (it.heal && s.state === 'alive') s.startHeal(it.heal);
    if (s.healing && (it.fire || it.slot !== null)) s.cancelHeal();
    const healed = s.tickHeal(dt);
    if (healed) this.events.push({ type: 'heal', soldier: s, item: healed });
    // Revive a teammate: hold, stay in range, both still on the field.
    this.tickRevive(s, it, dt);

    // Weapons.
    s.inv.syncReserves(s.wc.slots);
    const before = s.wc.slots.map((w) => w?.reserve ?? 0);
    const busy = !!s.healing || !!s.reviving || s.state === 'downed';
    if (s.state === 'downed') s.kdUp = it.kdUp && s.kdHp > 0;
    if (busy) {
      // Hands are full: the gun goes away until the heal, the revive or the knock is over.
      it.fire = it.ads = it.reload = false;
      it.firePresses = 0;
      it.slot = -1;
    }
    if (c?.weapons) c.weapons(s, this, dt, it);
    else this.tickBotWeapons(s, it, dt);
    s.wc.slots.forEach((w, i) => {
      if (w && w.reserve < before[i]) s.inv.spendAmmo(w, before[i] - w.reserve);
    });

    // Movement (the weapon tick has just set the pose and speed scales fresh).
    if (s.healing) m.speedScale *= HEAL_MOVE_SCALE;
    if (s.healing || s.reviving) it.move.sprint = false;
    if (s.reviving) {
      it.move.fwd = 0;
      it.move.side = 0;
      it.move.jump = false;
    }
    if (s.revivedBy) {
      it.move.fwd = 0;
      it.move.side = 0;
    }
    m.tick(it.move, dt);
    this.fellOut(s, dt);
  }

  /** Bots' guns: the same weapon state machine as the player, without a viewmodel. */
  private tickBotWeapons(s: Soldier, it: Intent, dt: number) {
    const wc = s.wc;
    if (it.slot !== null) wc.select(it.slot);
    const m = s.mover;
    const stance: Stance = m.sprinting
      ? 'sprint'
      : !m.onGround
        ? 'air'
        : m.crouched || m.state === 'slide'
          ? 'crouch'
          : m.hSpeed() > 1
            ? 'walk'
            : 'stand';
    const handsFree = m.state !== 'mantle' && m.state !== 'climb';
    const eye = s.eye;
    const view = { yaw: s.yaw, pitch: s.pitch };
    wc.tick(
      dt,
      { fireHeld: it.fire, firePresses: it.firePresses, adsHeld: it.ads, reload: it.reload },
      { stance, sprinting: m.sprinting, handsFree },
      view,
      (dir, w) => {
        this.fire(s, eye, dir, w.def.id);
      },
    );
    // Bots aim with their own view: recoil kicks it and their aim code corrects.
    s.yaw = view.yaw;
    s.pitch = view.pitch;
    wc.events.length = 0;
    m.poseScale = wc.poseScale(0.87);
    m.speedScale = wc.moveScale();
    m.sprintBlocked = wc.blockSprint;
  }

  /** Spawn a bullet for a soldier (also used by the player's PlayerCombat via the shared Projectiles). */
  fire(s: Soldier, origin: Vector3, dir: Vector3, weapon: WeaponId) {
    const projectile = this.projectiles.spawn(WEAPONS[weapon], origin, dir, s.id, s.team, true);
    this.events.push({ type: 'shot', soldier: s, origin: origin.clone(), dir: dir.clone(), weapon, projectile });
    this.noise(s, origin, weapon);
  }

  /** A gunshot others can hear (bots react to it). The player's shots come in here too. */
  noise(s: Soldier, pos: Vector3, weapon: WeaponId) {
    const last = this.noises[this.noises.length - 1];
    if (!last || last.soldier !== s || this.time - last.time > 0.2)
      this.noises.push({ pos: pos.clone(), time: this.time, soldier: s, weapon });
  }

  /**
   * World guards after a move: never below the terrain (the heightfield is one-sided, so a
   * hull pushed under it would fall forever), wading slows in shallow water, and deep water
   * is out of bounds: a few seconds there and the soldier is out.
   */
  private fellOut(s: Soldier, dt = 0) {
    const m = s.mover;
    const p = m.pos;
    const half = SIZE / 2 - 1;
    if (Math.abs(p.x) < half && Math.abs(p.z) < half) {
      const g = this.island.heightAt(p.x, p.z);
      if (p.y < g - 0.25) {
        p.y = g;
        if (m.vel.y < 0) m.vel.y = 0;
      }
    }
    if (s.state === 'alive' || s.state === 'downed') {
      if (p.y < SEA - 0.3) m.speedScale *= WADE_SCALE;
      s.deepWater = p.y < SEA - DEEP_WATER ? s.deepWater + dt : 0;
      if (s.deepWater > OUT_OF_BOUNDS_TIME) {
        s.health.hp = 0;
        this.die(s, null, 'fall');
        return;
      }
    }
    if (p.y < FALL_DEATH_Y && s.state !== 'dead') {
      s.health.hp = 0;
      this.die(s, null, 'fall');
    }
  }

  // ------------------------------------------------------------------ damage

  private shotHit(h: ProjectileHit) {
    const target = h.target as Soldier;
    const attacker = this.soldier(h.projectile.owner) ?? null;
    const dir = this.tmp2.copy(h.projectile.vel).normalize();
    this.damage(target, h.damage, attacker, h.zone ?? 'body', h.point, dir, h.projectile.origin, h.projectile.def.id);
  }

  /**
   * Apply damage from an attacker (null for the ring or a fall). Handles shields, the down
   * shield, knocks, kills, core charge and the feed.
   */
  damage(
    target: Soldier,
    amount: number,
    attacker: Soldier | null,
    zone: HitZone | 'ring',
    point: Vector3,
    dir: Vector3,
    from: Vector3 | null,
    weapon?: WeaponId,
  ) {
    if (!target.alive || amount <= 0) return;
    if (attacker && attacker.team === target.team && attacker !== target) return;
    if (from) {
      target.incoming.push({ from: from.clone(), at: this.time });
      if (target.incoming.length > 6) target.incoming.shift();
    }
    const headshot = zone === 'head';
    if (target.state === 'downed') {
      if (from && zone !== 'ring' && target.kdBlocks(from)) {
        const blocked = Math.min(target.kdHp, amount);
        target.kdHp -= blocked;
        this.events.push({
          type: 'hit',
          attacker,
          target,
          dealt: blocked,
          res: { shield: blocked, health: 0, broke: target.kdHp <= 0, killed: false, tier: target.inv.kdLevel },
          zone: 'kd',
          point: point.clone(),
          dir: dir.clone(),
        });
        return;
      }
      target.bleedHp -= amount;
      const res: DamageResult = { shield: 0, health: amount, broke: false, killed: target.bleedHp <= 0, tier: 0 };
      this.events.push({ type: 'hit', attacker, target, dealt: amount, res, zone, point: point.clone(), dir: dir.clone() });
      if (attacker) attacker.stats.damage += amount;
      if (target.bleedHp <= 0) this.die(target, attacker, zone === 'ring' ? 'ring' : 'kill', weapon, headshot);
      return;
    }
    const res = target.health.damage(amount, zone === 'ring');
    const dealt = res.shield + res.health;
    this.events.push({ type: 'hit', attacker, target, dealt, res, zone, point: point.clone(), dir: dir.clone() });
    if (attacker && attacker !== target) {
      attacker.stats.damage += dealt;
      const lvl = attacker.inv.addCharge(dealt);
      if (lvl) {
        const full = attacker.health.shield >= attacker.health.shieldMax - 0.5;
        attacker.setShieldLevel(lvl, full ? Infinity : attacker.health.shield);
        this.events.push({ type: 'core', soldier: attacker, level: lvl });
      }
    }
    if (target.state === 'skydive' && res.killed) {
      this.die(target, attacker, 'kill', weapon, headshot);
      return;
    }
    if (res.killed) {
      // Down if someone on the team can still fight, otherwise straight out.
      const canFight = this.teammates(target).some((m) => m.standing);
      if (canFight) {
        target.knock(attacker?.id ?? -1);
        if (attacker) attacker.stats.knocks++;
        this.pushFeed('knock', target, attacker, weapon, headshot);
        this.events.push({ type: 'knock', attacker, target });
      } else this.die(target, attacker, zone === 'ring' ? 'ring' : 'kill', weapon, headshot);
    }
  }

  /** A soldier is out: death box, feed, and the rest of a team with nobody standing dies too. */
  die(s: Soldier, killer: Soldier | null, kind: FeedKind, weapon?: WeaponId, headshot = false) {
    if (s.state === 'dead') return;
    // Bleeding out credits whoever knocked them.
    const credited = killer ?? (s.knockedBy >= 0 && kind === 'bleed' ? (this.soldier(s.knockedBy) ?? null) : null);
    s.state = 'dead';
    s.stats.diedAt = this.time;
    s.healing = null;
    s.stopReviving();
    if (s.revivedBy) s.revivedBy.reviving = null;
    s.revivedBy = null;
    if (credited && credited.team !== s.team) credited.stats.kills++;
    this.pushFeed(kind, s, credited, weapon, headshot);
    this.events.push({ type: 'death', attacker: credited, target: s });
    this.dropBox(s);
    // Team wipe: if nobody left can fight, every downed member dies with them.
    const team = this.team(s.team);
    if (!team.members.some((m) => m.standing))
      for (const m of team.members) if (m.state === 'downed') this.die(m, this.soldier(m.knockedBy) ?? null, 'kill');
    if (team.members.every((m) => m.state === 'dead') && team.placement === 0) {
      team.placement = this.squadsLeft;
      this.events.push({ type: 'teamOut', team, placement: team.placement });
    }
  }

  private dropBox(s: Soldier) {
    const stacks: Stack[] = [];
    for (const w of s.wc.slots) if (w) stacks.push({ item: `w_${w.def.id}` as ItemId, count: 1, tier: w.tier, mag: w.mag });
    if (s.inv.shieldLevel > 0)
      stacks.push({ item: `shield${s.inv.shieldLevel}` as ItemId, count: 1, mag: Inventory.shieldMax(s.inv.shieldLevel) });
    if (s.inv.kdLevel > 1) stacks.push({ item: `kd${s.inv.kdLevel}` as ItemId, count: 1 });
    if (s.inv.packLevel > 0) stacks.push({ item: `pack${s.inv.packLevel}` as ItemId, count: 1 });
    for (const st of s.inv.slots) stacks.push({ ...st });
    s.wc.slots[0] = s.wc.slots[1] = null;
    s.wc.active = -1;
    s.inv.slots = [];
    const pos = this.groundUnder(s.mover.pos);
    const box = this.loot.addBox(
      { id: this.boxId++, pos, owner: s.id, name: s.name, legend: s.legend, team: s.team, time: this.time },
      stacks,
    );
    s.boxId = box.id;
  }

  /** The ground under a point (or the point itself when nothing is below within 50 m). */
  groundUnder(p: Vector3): Vector3 {
    const o = this.tmp.copy(p).setY(p.y + 1);
    const hit = this.phys.raycast(o, DOWN, 60, groups(0xffff, G_WORLD));
    return new Vector3(p.x, hit ? hit.point.y : p.y, p.z);
  }

  private pushFeed(kind: FeedKind, victim: Soldier, killer: Soldier | null, weapon?: WeaponId, headshot?: boolean) {
    this.feed.push({ id: this.feedId++, time: this.time, kind, victim, killer: killer ?? undefined, weapon, headshot });
    if (this.feed.length > 30) this.feed.shift();
  }

  // ------------------------------------------------------------------ downed, revive, ring

  private tickRevive(s: Soldier, it: Intent, dt: number) {
    const target = it.revive >= 0 ? this.soldier(it.revive) : undefined;
    const ok =
      !!target &&
      s.state === 'alive' &&
      target.state === 'downed' &&
      target.team === s.team &&
      target.mover.pos.distanceTo(s.mover.pos) <= REVIVE_RANGE &&
      (!target.revivedBy || target.revivedBy === s);
    if (!ok) {
      s.stopReviving();
      return;
    }
    if (s.reviving !== target) {
      s.stopReviving();
      s.reviving = target;
      target.revivedBy = s;
      target.reviveT = 0;
      s.cancelHeal();
    }
    target.reviveT += dt;
    if (target.reviveT >= REVIVE_TIME) {
      target.revive();
      s.reviving = null;
      s.stats.revives++;
      this.events.push({ type: 'revive', by: s, target });
    }
  }

  private tickDowned(dt: number) {
    for (const s of this.soldiers) {
      if (s.state !== 'downed') continue;
      // The clock stops while someone is reviving (the reference keeps it running but never
      // lets it finish a revive in progress; stopping it is the same thing for the player).
      if (!s.revivedBy) s.bleedLeft -= dt;
      if (s.bleedLeft <= 0) this.die(s, null, 'bleed');
    }
  }

  private tickRing(dt: number) {
    if (!this.ship.doorsOpen) return;
    for (const s of this.soldiers) {
      if (!s.alive || s.state === 'skydive') {
        s.inRing = false;
        continue;
      }
      s.inRing = this.ring.outside(s.mover.pos.x, s.mover.pos.z);
      if (!s.inRing) {
        s.ringClock = 0;
        continue;
      }
      s.ringClock += dt;
      if (s.ringClock >= RING_TICK) {
        s.ringClock -= RING_TICK;
        const p = s.mover.pos;
        this.damage(s, this.ring.damage, null, 'ring', this.tmp.set(p.x, p.y + 1, p.z), this.tmp2.set(0, -1, 0), null);
      }
    }
  }

  private checkEnd() {
    const left = this.teams.filter((t) => t.placement === 0);
    if (this.phase !== 'ended' && left.length <= 1) {
      this.phase = 'ended';
      this.winner = left[0] ?? null;
      if (this.winner) this.winner.placement = 1;
      this.events.push({ type: 'end', winner: this.winner });
    }
  }

  // ------------------------------------------------------------------ items

  /** Can this soldier reach the item (on the ground near them or in a nearby box)? */
  reach(s: Soldier, g: GroundItem): boolean {
    const box = g.box >= 0 ? this.loot.boxById(g.box) : null;
    const p = box ? box.pos : g.pos;
    return p.distanceTo(s.mover.pos) <= 3.2;
  }

  /** Pick up an item: weapons swap, equipment upgrades swap, stacks fill the backpack. */
  take(s: Soldier, uid: number): boolean {
    const g = this.loot.get(uid);
    if (!g || !this.reach(s, g)) return false;
    const st = g.stack;
    const def = ITEMS[st.item];
    const dropAt = s.mover.pos;
    const groundY = (x: number, z: number, y: number) => this.groundUnder(this.tmp.set(x, y, z)).y;
    if (def.kind === 'weapon') {
      const w = new WeaponInstance(WEAPONS[def.weapon!], st.tier ?? 0);
      if (st.mag !== undefined) w.mag = Math.min(w.magSize, st.mag);
      const slot = s.wc.slots[0] ? (s.wc.slots[1] ? Math.max(0, s.wc.active) : 1) : 0;
      const old = s.wc.slots[slot];
      if (old)
        this.loot.drop({ item: `w_${old.def.id}` as ItemId, count: 1, tier: old.tier, mag: old.mag }, dropAt, this.rand, groundY);
      this.loot.remove(uid);
      s.wc.slots[slot] = w;
      if (s.wc.active === slot || s.wc.active < 0) {
        s.wc.active = -1;
        s.wc.phase = 'ready';
        s.wc.select(slot);
      }
    } else if (def.kind === 'shield' || def.kind === 'kdshield' || def.kind === 'pack') {
      const level = def.level ?? 0;
      this.loot.remove(uid);
      if (def.kind === 'shield') {
        const oldLevel = s.inv.shieldLevel;
        const oldShield = s.health.shield;
        if (oldLevel > 0)
          this.loot.drop({ item: `shield${oldLevel}` as ItemId, count: 1, mag: oldShield }, dropAt, this.rand, groundY);
        s.setShieldLevel(level, st.mag ?? Inventory.shieldMax(level));
        s.inv.charge = Math.max(s.inv.charge, [0, 0, 450, 1700, 1700][level]);
      } else if (def.kind === 'kdshield') {
        if (s.inv.kdLevel > 0) this.loot.drop({ item: `kd${s.inv.kdLevel}` as ItemId, count: 1 }, dropAt, this.rand, groundY);
        s.inv.kdLevel = level;
      } else {
        if (s.inv.packLevel > 0)
          this.loot.drop({ item: `pack${s.inv.packLevel}` as ItemId, count: 1 }, dropAt, this.rand, groundY);
        s.inv.packLevel = level;
        for (const o of s.inv.overflow()) this.loot.drop(o, dropAt, this.rand, groundY);
      }
    } else {
      const left = s.inv.add(st.item, st.count);
      if (left === st.count) return false;
      if (left > 0) {
        st.count = left;
        this.loot.version++;
      } else this.loot.remove(uid);
    }
    this.events.push({ type: 'take', soldier: s, stack: { ...st } });
    return true;
  }

  /** Drop a backpack slot (or part of it) on the ground. */
  dropSlot(s: Soldier, index: number, count?: number) {
    const st = s.inv.takeSlot(index, count);
    if (st) this.loot.drop(st, s.mover.pos, this.rand, (x, z, y) => this.groundUnder(this.tmp.set(x, y, z)).y);
  }

  dropWeapon(s: Soldier, slot: 0 | 1) {
    const w = s.wc.slots[slot];
    if (!w) return;
    s.wc.slots[slot] = null;
    if (s.wc.active === slot) s.wc.active = -1;
    this.loot.drop(
      { item: `w_${w.def.id}` as ItemId, count: 1, tier: w.tier, mag: w.mag },
      s.mover.pos,
      this.rand,
      (x, z, y) => this.groundUnder(this.tmp.set(x, y, z)).y,
    );
  }
}

function resetIntent(it: Intent) {
  const m = it.move;
  m.fwd = m.side = 0;
  m.jump = m.jumpHeld = m.crouch = m.crouchPressed = m.sprint = m.use = false;
  it.fire = it.ads = it.reload = it.jump = it.kdUp = false;
  it.firePresses = 0;
  it.slot = null;
  it.take = null;
  it.revive = -1;
  it.heal = null;
}
