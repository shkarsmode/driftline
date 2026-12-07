import { Vector3 } from 'three';
import { type BotSituation, type Effect, type Kit, segmentCrossesSphere, segmentNearPoint } from '../br/abilities';
import type { Intent, Match } from '../br/match';
import type { Soldier } from '../br/soldier';
import type { Projectile, ProjectileHit } from '../sim/weapons/projectiles';
import { Charge, Lob, throwVelocity, WORLD_RAY } from './common';
import { LEGENDS } from './roster';

const INFO = LEGENDS.bastion;
const DEG = Math.PI / 180;

/** BULWARK DOME: a canister that raises a bullet-proof dome where it lands. */
export const DOME = {
  radius: 5,
  /** Seconds to rise to full size (part of the standing time). */
  rise: 0.4,
  /** Seconds it stops bullets, counted from the landing. */
  time: 12,
  /** Seconds the collapse takes after that (views only, nothing is blocked). */
  fall: 0.6,
  /** Throw speed, m/s. */
  speed: 20,
  /** Recent bullet stops kept for the view's ripples. */
  hits: 8,
} as const;

/** SANCTUM: a wide field that restores shields and speeds up revives. */
export const SANCTUM = {
  radius: 9,
  /** Height band of the field around its center (meters below and above). */
  below: 2.5,
  above: 4.5,
  time: 15,
  /** Grows to full size over this long after landing (views). */
  rise: 0.6,
  fall: 0.8,
  /** Shield points per second for allies inside, up to their core's max. */
  shieldRate: 6,
  /** Revive speed multiplier for allies reviving inside. */
  revive: 1.5,
  speed: 16,
} as const;

/** GUN SHIELD: a curved panel in front of the chest while aiming down sights. */
export const GUN_SHIELD = {
  hp: 50,
  /** Broken: seconds before it can come back (at full strength). */
  lockout: 8,
  /** Seconds without hits before it regenerates, and the regeneration rate (points per second). */
  regenDelay: 4,
  regenRate: 25,
  /** The panel is a patch of a sphere around a pivot below the eye: radius, half width and half height (angles). */
  radius: 0.9,
  halfWidth: 42 * DEG,
  halfHeight: 33 * DEG,
  /** Pivot depth below the eye, meters. */
  drop: 0.28,
  /** ADS blend that raises it, and the blend below which it drops again. */
  raiseAt: 0.55,
  lowerAt: 0.2,
  /** Recent hits kept for the view. */
  hits: 4,
} as const;

/** A thrown canister that has not landed after this long deploys where it is. */
const MAX_FLIGHT = 4;
const GRAVITY = 18;
const TAN_W = Math.tan(GUN_SHIELD.halfWidth);
const SIN_H = Math.sin(GUN_SHIELD.halfHeight);
const R2 = GUN_SHIELD.radius * GUN_SHIELD.radius;
const DOWN = new Vector3(0, -1, 0);
const tmp = new Vector3();
const tmp2 = new Vector3();

/** Settle a landed canister on the floor right under it (it drops off walls and soldiers). */
function settle(m: Match, p: Vector3, out: Vector3): Vector3 {
  const from = tmp.set(p.x, p.y + 0.05, p.z);
  const hit = m.phys.raycast(from, DOWN, 40, WORLD_RAY);
  out.set(p.x, hit ? hit.point.y : p.y, p.z);
  const g = m.island.heightAt(out.x, out.z);
  if (out.y < g) out.y = g;
  return out;
}

/**
 * Launch velocity that lands a throw from `from` on `to` (the low arc), or a 40 degree lob
 * toward it when it is out of reach. Bots use it to place domes and fields exactly.
 */
export function lobVelocity(from: Vector3, to: Vector3, speed: number, out: Vector3, g = GRAVITY): Vector3 {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const dy = to.y - from.y;
  const flat = Math.hypot(dx, dz);
  if (flat < 0.3) return out.set(0, -speed, 0);
  const v2 = speed * speed;
  const disc = v2 * v2 - g * (g * flat * flat + 2 * dy * v2);
  const angle = disc >= 0 ? Math.atan((v2 - Math.sqrt(disc)) / (g * flat)) : 40 * DEG;
  const c = Math.cos(angle) * speed;
  return out.set((dx / flat) * c, Math.sin(angle) * speed, (dz / flat) * c);
}

/** The thrown part of a dome or a field: flies as a canister, then stands where it landed. */
abstract class Deployed implements Effect {
  abstract readonly kind: string;
  readonly pos = new Vector3();
  readonly lob: Lob;
  phase: 'flying' | 'up' | 'down' = 'flying';
  /** Match time it landed (-1 in flight). */
  landedAt = -1;

  constructor(
    readonly id: number,
    readonly owner: Soldier,
    readonly team: number,
    readonly born: number,
    from: Vector3,
    vel: Vector3,
  ) {
    this.lob = new Lob(from, vel, GRAVITY, true, owner);
    this.pos.copy(from);
  }

  /** Seconds it stands once landed. */
  protected abstract get duration(): number;
  protected abstract get fallTime(): number;
  protected abstract landed(m: Match): void;
  protected abstract ended(m: Match): void;
  /** While standing, every tick. */
  protected standing(_m: Match, _dt: number, _t: number) {}

  /** Seconds since it landed (negative in flight). */
  age(now: number) {
    return this.landedAt < 0 ? -1 : now - this.landedAt;
  }

  /** Fraction of the standing time left (1 in flight, 0 once down). */
  left(now: number): number {
    if (this.phase === 'flying') return 1;
    if (this.phase === 'down') return 0;
    return Math.max(0, 1 - (now - this.landedAt) / this.duration);
  }

  tick(m: Match, dt: number): boolean {
    if (this.phase === 'flying') {
      const down = this.lob.step(m, dt) || this.lob.age > MAX_FLIGHT;
      this.pos.copy(this.lob.pos);
      if (down) {
        settle(m, this.lob.pos, this.pos);
        this.phase = 'up';
        this.landedAt = m.time;
        this.landed(m);
      }
      return true;
    }
    const t = m.time - this.landedAt;
    if (this.phase === 'up') {
      this.standing(m, dt, t);
      if (t >= this.duration) {
        this.phase = 'down';
        this.ended(m);
      }
      return true;
    }
    return t < this.duration + this.fallTime;
  }
}

/**
 * BULWARK DOME: a sphere of DOME.radius around where the canister landed. Every bullet
 * that crosses its surface stops, from any team and either way; soldiers walk through it.
 * Bots cannot see through it either (it would only waste their rounds).
 */
export class DomeEffect extends Deployed {
  readonly kind = 'dome';
  /** Blocking radius right now: grows over the rise, 0 in flight and once down. */
  radius = 0;
  /** Recent bullet stops for the view: world points and match times (a ring of DOME.hits). */
  readonly hitPoints: Vector3[] = Array.from({ length: DOME.hits }, () => new Vector3());
  readonly hitTimes = new Float64Array(DOME.hits).fill(-99);
  /** Bullets stopped so far. */
  hitCount = 0;

  protected get duration() {
    return DOME.time;
  }
  protected get fallTime() {
    return DOME.fall;
  }

  protected landed(m: Match) {
    this.radius = DOME.radius * 0.12;
    m.events.push({ type: 'kit', soldier: this.owner, name: 'domeUp', pos: this.pos.clone() });
  }

  protected standing(_m: Match, _dt: number, t: number) {
    const k = Math.min(1, t / DOME.rise);
    this.radius = DOME.radius * (0.12 + 0.88 * (1 - (1 - k) ** 3));
  }

  protected ended(m: Match) {
    this.radius = 0;
    m.events.push({ type: 'kit', soldier: this.owner, name: 'domeDown', pos: this.pos.clone() });
  }

  /** Is a point inside the standing dome? */
  contains(p: Vector3): boolean {
    return this.phase === 'up' && p.distanceToSquared(this.pos) < this.radius * this.radius;
  }

  blocksShot(_p: Projectile, from: Vector3, dir: Vector3, len: number): number {
    if (this.phase !== 'up') return -1;
    return segmentCrossesSphere(from, dir, len, this.pos, this.radius);
  }

  blocksSight(a: Vector3, b: Vector3): boolean {
    if (this.phase !== 'up') return false;
    const inA = this.contains(a);
    if (inA !== this.contains(b)) return true;
    return !inA && segmentNearPoint(a, b, this.pos, this.radius);
  }

  onShot(m: Match, hit: ProjectileHit) {
    const i = this.hitCount++ % DOME.hits;
    this.hitPoints[i].copy(hit.point);
    this.hitTimes[i] = m.time;
  }
}

/**
 * SANCTUM: a field of SANCTUM.radius (a short cylinder around where it landed). Allies
 * standing inside regain shield points; allies reviving inside revive faster.
 */
export class SanctumEffect extends Deployed {
  readonly kind = 'sanctum';
  /** Shield points given so far. */
  restored = 0;

  protected get duration() {
    return SANCTUM.time;
  }
  protected get fallTime() {
    return SANCTUM.fall;
  }

  protected landed(m: Match) {
    m.events.push({ type: 'kit', soldier: this.owner, name: 'sanctumUp', pos: this.pos.clone() });
  }

  protected ended(m: Match) {
    m.events.push({ type: 'kit', soldier: this.owner, name: 'sanctumDown', pos: this.pos.clone() });
  }

  contains(p: Vector3): boolean {
    if (this.phase !== 'up') return false;
    const dx = p.x - this.pos.x;
    const dz = p.z - this.pos.z;
    const dy = p.y - this.pos.y;
    return dx * dx + dz * dz <= SANCTUM.radius * SANCTUM.radius && dy >= -SANCTUM.below && dy <= SANCTUM.above;
  }

  protected standing(m: Match, dt: number) {
    for (const s of m.soldiers) {
      if (s.team !== this.team || s.state !== 'alive' || s.inv.shieldLevel <= 0) continue;
      const h = s.health;
      if (h.shield >= h.shieldMax || !this.contains(s.mover.pos)) continue;
      const add = Math.min(h.shieldMax - h.shield, SANCTUM.shieldRate * dt);
      h.shield += add;
      this.restored += add;
    }
  }

  reviveScale(reviver: Soldier): number {
    return reviver.team === this.team && this.contains(reviver.mover.pos) ? SANCTUM.revive : 1;
  }
}

/**
 * GUN SHIELD, while it is up: a patch of a sphere (GUN_SHIELD.radius around a pivot just
 * below the eye) facing where its soldier aims. Enemy bullets entering the patch from the
 * front stop on it; anything from behind, from inside it or from the soldier's own team
 * passes. Its hit points live in the kit, so it keeps them between raises.
 */
export class GunShield implements Effect {
  readonly kind = 'gunshield';
  /** Pivot (the sphere's center), aim, and the panel's right and up axes. */
  readonly pos = new Vector3();
  readonly fwd = new Vector3(0, 0, -1);
  readonly right = new Vector3(1, 0, 0);
  readonly up = new Vector3(0, 1, 0);
  on = true;

  constructor(
    readonly id: number,
    readonly owner: Soldier,
    readonly team: number,
    readonly born: number,
    private readonly kit: BastionKit,
  ) {
    this.place();
  }

  /** Follow the soldier's eye and aim. */
  place() {
    const s = this.owner;
    s.aimDir(this.fwd);
    this.pos.copy(s.eye);
    this.pos.y -= GUN_SHIELD.drop;
    const h = Math.hypot(this.fwd.x, this.fwd.z) || 1e-6;
    this.right.set(-this.fwd.z / h, 0, this.fwd.x / h);
    this.up.crossVectors(this.right, this.fwd);
  }

  tick(_m: Match, _dt: number): boolean {
    if (!this.on || this.owner.state !== 'alive') {
      this.on = false;
      return false;
    }
    this.place();
    return true;
  }

  blocksShot(p: Projectile, from: Vector3, dir: Vector3, len: number): number {
    if (!this.on || p.team === this.team) return -1;
    const c = this.pos;
    const ox = from.x - c.x;
    const oy = from.y - c.y;
    const oz = from.z - c.z;
    const cc = ox * ox + oy * oy + oz * oz - R2;
    // Starting inside the sphere (point blank) or moving away from it: no entry.
    if (cc <= 0) return -1;
    const b = ox * dir.x + oy * dir.y + oz * dir.z;
    if (b >= 0) return -1;
    const disc = b * b - cc;
    if (disc < 0) return -1;
    const t = -b - Math.sqrt(disc);
    if (t > len) return -1;
    // Where it enters, in the panel's frame: in front, within the width and the height.
    const qx = ox + dir.x * t;
    const qy = oy + dir.y * t;
    const qz = oz + dir.z * t;
    const f = this.fwd;
    const a = qx * f.x + qy * f.y + qz * f.z;
    if (a <= 0) return -1;
    if (Math.abs(qx * this.right.x + qz * this.right.z) > a * TAN_W) return -1;
    const u = this.up;
    if (Math.abs(qx * u.x + qy * u.y + qz * u.z) > GUN_SHIELD.radius * SIN_H) return -1;
    return t;
  }

  onShot(m: Match, hit: ProjectileHit) {
    this.kit.shieldHit(m, hit, this);
  }
}

/**
 * BASTION: BULWARK DOME (tactical), SANCTUM (ultimate), GUN SHIELD (passive).
 * Domes and fields are thrown canisters (Lob) that deploy where they land; the gun shield is
 * an effect that exists while its soldier aims down sights with a gun drawn.
 */
export class BastionKit implements Kit {
  readonly legend = 'bastion';
  readonly tactical = new Charge(INFO.tactical.cooldown ?? 30, INFO.tactical.charges ?? 1);
  readonly ultimate = new Charge(INFO.ultimate.cooldown ?? 150, 1, 0.35);

  // Gun shield.
  shieldHp: number = GUN_SHIELD.hp;
  /** Broken: match time it may come back, or -1. */
  shieldLockedUntil = -1;
  shieldLastHit = -99;
  shieldBrokeAt = -99;
  /** Match times it last went up and down (the view animates from them). */
  shieldUpAt = -99;
  shieldDownAt = -99;
  /** The shield effect while it is up. */
  shield: GunShield | null = null;
  /** Recent hits on the panel for the view: u, v in -1..1 (across, up) and match times. */
  readonly shieldHitUV = new Float32Array(GUN_SHIELD.hits * 2);
  readonly shieldHitAt = new Float64Array(GUN_SHIELD.hits).fill(-99);
  shieldHitCount = 0;

  /** The last dome and field thrown. */
  dome: DomeEffect | null = null;
  sanctum: SanctumEffect | null = null;

  /** A bot's throw: velocity worked out in botUse for this tick's throw. */
  private readonly botVel = new Vector3();
  private botVelSet = false;
  private botNext = 0;
  private readonly from = new Vector3();
  private readonly vel = new Vector3();
  private readonly aim = new Vector3();

  get shieldUp() {
    return !!this.shield;
  }

  tick(s: Soldier, m: Match, dt: number, it: Intent) {
    this.tactical.tick(dt);
    this.ultimate.tick(dt);
    this.tickShield(s, m, dt);
    if (it.tactical && s.state === 'alive' && this.tactical.use()) {
      this.dome = new DomeEffect(m.nextEffectId(), s, s.team, m.time, ...this.launch(s, DOME.speed));
      m.addEffect(this.dome);
      m.events.push({ type: 'ability', soldier: s, slot: 'tactical', name: INFO.tactical.name });
    }
    if (it.ultimate && s.state === 'alive' && this.ultimate.use()) {
      this.sanctum = new SanctumEffect(m.nextEffectId(), s, s.team, m.time, ...this.launch(s, SANCTUM.speed));
      m.addEffect(this.sanctum);
      m.events.push({ type: 'ability', soldier: s, slot: 'ultimate', name: INFO.ultimate.name });
    }
    this.botVelSet = false;
    // The HUD shows the dome and the field as running while they stand.
    const d = this.dome;
    this.tactical.active = d && d.phase !== 'down' ? d.left(m.time) : -1;
    const f = this.sanctum;
    this.ultimate.active = f && f.phase !== 'down' ? f.left(m.time) : -1;
  }

  /** Where a throw leaves from and how fast: the eye, along the view (or a bot's worked-out arc). */
  private launch(s: Soldier, speed: number): [Vector3, Vector3] {
    const from = this.from.copy(s.eye);
    if (this.botVelSet) {
      this.vel.copy(this.botVel).setLength(speed);
    } else throwVelocity(s.aimDir(this.aim), speed, 0.12, this.vel);
    return [from, this.vel];
  }

  private tickShield(s: Soldier, m: Match, dt: number) {
    const now = m.time;
    if (this.shieldLockedUntil >= 0) {
      if (now >= this.shieldLockedUntil) {
        this.shieldLockedUntil = -1;
        this.shieldHp = GUN_SHIELD.hp;
      }
    } else if (this.shieldHp < GUN_SHIELD.hp && now - this.shieldLastHit >= GUN_SHIELD.regenDelay)
      this.shieldHp = Math.min(GUN_SHIELD.hp, this.shieldHp + GUN_SHIELD.regenRate * dt);
    const w = s.wc;
    const armed = s.state === 'alive' && !!w.weapon && w.phase !== 'holster' && !s.healing && !s.reviving;
    const want = armed && this.shieldLockedUntil < 0 && w.ads >= (this.shield ? GUN_SHIELD.lowerAt : GUN_SHIELD.raiseAt);
    if (want && !this.shield) {
      this.shield = new GunShield(m.nextEffectId(), s, s.team, now, this);
      m.addEffect(this.shield);
      this.shieldUpAt = now;
    } else if (!want && this.shield) this.lowerShield(now);
  }

  private lowerShield(now: number) {
    if (!this.shield) return;
    this.shield.on = false;
    this.shield = null;
    this.shieldDownAt = now;
  }

  /** A bullet stopped on the gun shield: take it off the shield's points, break at zero. */
  shieldHit(m: Match, hit: ProjectileHit, e: GunShield) {
    if (!e.on) return;
    const now = m.time;
    this.shieldHp -= hit.damage;
    this.shieldLastHit = now;
    // Where on the panel, for the ripple: azimuth and elevation over the half extents.
    const q = tmp2.copy(hit.point).sub(e.pos);
    const a = q.dot(e.fwd);
    const i = this.shieldHitCount++ % GUN_SHIELD.hits;
    this.shieldHitUV[i * 2] = Math.atan2(q.dot(e.right), a) / GUN_SHIELD.halfWidth;
    this.shieldHitUV[i * 2 + 1] = Math.asin(Math.max(-1, Math.min(1, q.dot(e.up) / GUN_SHIELD.radius))) / GUN_SHIELD.halfHeight;
    this.shieldHitAt[i] = now;
    if (this.shieldHp <= 0) {
      this.shieldHp = 0;
      this.shieldLockedUntil = now + GUN_SHIELD.lockout;
      this.shieldBrokeAt = now;
      this.lowerShield(now);
      m.events.push({ type: 'kit', soldier: e.owner, name: 'gunShieldBreak', pos: hit.point.clone() });
    }
  }

  interrupt(_s: Soldier, m: Match) {
    this.lowerShield(m.time);
  }

  /**
   * Bots: a dome over a revive or a heal with an enemy about, or when caught in the open
   * under fire; the field over a revive or when hurt with the squad close. Throws are aimed
   * at the spot (their feet, or between them and the teammate) with a worked-out arc.
   */
  botUse(s: Soldier, m: Match, sit: BotSituation, it: Intent) {
    if (m.time < this.botNext || s.state !== 'alive') return;
    this.botNext = m.time + 0.3;
    const me = s.mover.pos;
    const mate = sit.downedMate && sit.downedMate.mover.pos.distanceTo(me) < 7 ? sit.downedMate : null;
    const enemy = !!sit.target && sit.targetDist < 120;
    const spot = (o: Soldier | null) => {
      const p = tmp.copy(me);
      if (o) p.lerp(o.mover.pos, 0.5);
      return p;
    };
    if (this.tactical.ready && !this.dome?.contains(me)) {
      let at: Vector3 | null = null;
      if (mate && enemy) at = spot(mate);
      else if ((sit.goal === 'heal' || s.healing) && enemy && sit.targetDist < 45) at = spot(null);
      else if (sit.sinceHurt < 0.7 && sit.health < 0.75 && enemy && sit.targetDist > 6 && sit.targetDist < 90) at = spot(null);
      if (at) {
        this.aimThrow(s, at, DOME.speed);
        it.tactical = true;
        return;
      }
    }
    if (this.ultimate.ready && !this.sanctum?.contains(me)) {
      let at: Vector3 | null = null;
      const squadNear = m.teammates(s).some((o) => o.state === 'alive' && o.mover.pos.distanceTo(me) < 15);
      if (mate && (sit.goal === 'revive' || s.reviving)) at = spot(mate);
      else if (sit.health < 0.6 && squadNear && sit.sinceHurt > 0.5) at = spot(null);
      if (at) {
        this.aimThrow(s, at, SANCTUM.speed);
        it.ultimate = true;
      }
    }
  }

  /** Work out a throw that lands on `at` (a point near the ground) for this tick. */
  private aimThrow(s: Soldier, at: Vector3, speed: number) {
    // A little ahead of the spot along the facing, so it never lands behind the thrower's feet.
    const target = tmp2.copy(at);
    target.x += -Math.sin(s.yaw) * 0.8;
    target.z += -Math.cos(s.yaw) * 0.8;
    lobVelocity(s.eye, target, speed, this.botVel);
    this.botVelSet = true;
  }
}

export const makeBastionKit = (_s: Soldier, _m: Match): Kit => new BastionKit();
