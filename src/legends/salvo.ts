import { Vector3 } from 'three';
import { type BotSituation, type Effect, type Kit, segmentNearPoint } from '../br/abilities';
import type { Intent, Match } from '../br/match';
import type { Soldier } from '../br/soldier';
import { Charge, Lob, throwVelocity, WORLD_RAY } from './common';
import { LEGENDS } from './roster';

const INFO = LEGENDS.salvo;

/** SMOKE LAUNCHER: the canister and the wall it bursts into. */
export const SMOKE = {
  /** Launch speed (m/s), loft added to the aim, and the canister's gravity. */
  speed: 38,
  loft: 0.1,
  gravity: 18,
  /** Puffs in the wall, their spacing across the flight direction, and their full radius. */
  puffs: 7,
  spacing: 2.4,
  radius: 2.6,
  /** Seconds to grow to full size, to last, and to thin out at the end. */
  grow: 1.2,
  life: 18,
  fade: 2,
  /** Puff centers this many radii above the ground (the wall stands about two radii tall). */
  lift: 0.8,
  /** Sight is blocked through the dense core of a puff while it is at least this dense. */
  blockDensity: 0.35,
  core: 0.85,
  /** A canister still flying after this long bursts where it is. */
  maxFlight: 8,
};

/** BARRAGE: the marker, the delay, and the shells that walk across the area. */
export const BARRAGE = {
  /** Throw speed (m/s), loft and gravity of the marker (a drogue flare: it carries far). */
  speed: 26,
  loft: 0.15,
  gravity: 6.5,
  /** Seconds from the marker landing to the first shell, and how long the shells fall. */
  delay: 2.5,
  duration: 6,
  /** Area radius around the marker. */
  radius: 18,
  /** Rows walked from the near side to the far side, and shells per row (about 4 a second). */
  rows: [-15, -9, -3, 3, 9, 15],
  perRow: [3, 4, 5, 5, 4, 3],
  /** Seconds a shell is seen coming down before it lands. */
  descent: 0.9,
  blastRadius: 5.5,
  /** Shells burst this far above where they hit (a ray from exactly on the ground could catch the ground itself). */
  burstHeight: 0.35,
  maxDamage: 45,
  minDamage: 10,
  maxFlight: 10,
};

/** DRIVE: a hit within `window` seconds makes SALVO faster. */
export const DRIVE = {
  window: 2,
  speed: 1.3,
};

const DOWN = new Vector3(0, -1, 0);
const tmpA = new Vector3();
const tmpB = new Vector3();
const tmpC = new Vector3();

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Height of the first surface (roof or ground) below a point, searching `depth` meters down; NaN if none. */
function surfaceBelow(m: Match, x: number, y: number, z: number, depth: number): number {
  const hit = m.phys.raycast(tmpC.set(x, y, z), DOWN, depth, WORLD_RAY);
  return hit ? hit.point.y : NaN;
}

/** Flat direction of a velocity, or the thrower's facing if it fell straight down. */
function flatDir(vel: Vector3, owner: Soldier, out: Vector3): Vector3 {
  out.set(vel.x, 0, vel.z);
  if (out.lengthSq() < 0.01) out.set(-Math.sin(owner.yaw), 0, -Math.cos(owner.yaw));
  return out.normalize();
}

/**
 * Launch velocity at `speed` from `from` that comes down on `to` under `gravity` (the flat,
 * fast arc). Out of reach, it aims 45 degrees toward the target (the longest throw) and
 * returns false.
 */
export function solveLaunch(from: Vector3, to: Vector3, speed: number, gravity: number, out: Vector3): boolean {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const d = Math.hypot(dx, dz);
  const h = to.y - from.y;
  if (d < 0.5) {
    out.set(0, -speed, 0);
    return true;
  }
  const v2 = speed * speed;
  const disc = v2 * v2 - gravity * (gravity * d * d + 2 * h * v2);
  const ok = disc >= 0;
  const ang = ok ? Math.atan((v2 - Math.sqrt(disc)) / (gravity * d)) : Math.PI / 4;
  const c = Math.cos(ang) * speed;
  out.set((dx / d) * c, Math.sin(ang) * speed, (dz / d) * c);
  return ok;
}

/**
 * A smoke canister and the wall it bursts into: SMOKE.puffs puffs in a line across the
 * flight direction, growing over SMOKE.grow seconds, lasting SMOKE.life and thinning out over
 * the last SMOKE.fade. Bots cannot see through the dense puffs; bullets pass.
 */
export class SmokeEffect implements Effect {
  readonly kind = 'smoke';
  /** The canister while it flies, then the middle of the wall. */
  readonly pos = new Vector3();
  readonly lob: Lob;
  /** Match time it burst (-1 while flying) and seconds since. */
  burstAt = -1;
  t = 0;
  /** Flight direction on the ground and the wall's direction (across it). */
  readonly dir = new Vector3();
  readonly across = new Vector3();
  /** Puff centers, filled when it bursts. */
  readonly puffs: Vector3[] = [];
  /** Bounding radius of the wall around `pos`, at full size. */
  bound = 0;

  constructor(
    readonly id: number,
    readonly owner: Soldier,
    readonly born: number,
    from: Vector3,
    vel: Vector3,
  ) {
    this.lob = new Lob(from, vel, SMOKE.gravity, true, owner);
    this.pos.copy(from);
  }

  get team() {
    return this.owner.team;
  }

  get flying() {
    return this.burstAt < 0;
  }

  /** Puff radius now (meters). */
  get radius(): number {
    if (this.burstAt < 0) return 0;
    const k = Math.min(1, this.t / SMOKE.grow);
    const ease = 1 - (1 - k) * (1 - k) * (1 - k);
    return SMOKE.radius * (0.25 + 0.75 * ease);
  }

  /** How thick it is, 0..1: thin for the first instant, thinning out over the last seconds. */
  get density(): number {
    if (this.burstAt < 0) return 0;
    const rise = Math.min(1, this.t / 0.25);
    const fall = Math.max(0, Math.min(1, (SMOKE.life - this.t) / SMOKE.fade));
    return rise * fall;
  }

  tick(m: Match, dt: number): boolean {
    if (this.burstAt < 0) {
      this.lob.step(m, dt);
      this.pos.copy(this.lob.pos);
      if (this.lob.landed || this.lob.age > SMOKE.maxFlight) this.burst(m);
      return true;
    }
    this.t += dt;
    return this.t < SMOKE.life;
  }

  blocksSight(a: Vector3, b: Vector3): boolean {
    if (this.burstAt < 0 || this.density < SMOKE.blockDensity) return false;
    const r = this.radius * SMOKE.core;
    if (!segmentNearPoint(a, b, this.pos, this.bound + r)) return false;
    for (const c of this.puffs) if (segmentNearPoint(a, b, c, r)) return true;
    return false;
  }

  private burst(m: Match) {
    this.burstAt = m.time;
    this.t = 0;
    const lob = this.lob;
    flatDir(lob.vel, this.owner, this.dir);
    this.across.set(-this.dir.z, 0, this.dir.x);
    const c = tmpA.copy(lob.pos);
    // Off a wall: the smoke rolls out in front of it, back toward the thrower.
    if (lob.normal.y < 0.6) c.addScaledVector(tmpB.set(lob.normal.x, 0, lob.normal.z).normalize(), 1.2);
    // On the ground (or a roof) under where it burst.
    const g = surfaceBelow(m, c.x, c.y + 1, c.z, 8);
    const groundY = Number.isNaN(g) ? c.y : g;
    // How far the wall can run each way before something solid.
    const half = ((SMOKE.puffs - 1) / 2) * SMOKE.spacing;
    const o = tmpB.set(c.x, groundY + 1.2, c.z);
    const right = m.phys.raycast(o, this.across, half + 0.6, WORLD_RAY)?.distance ?? half + 0.6;
    const left = m.phys.raycast(o, tmpC.copy(this.across).negate(), half + 0.6, WORLD_RAY)?.distance ?? half + 0.6;
    const sum = new Vector3();
    for (let i = 0; i < SMOKE.puffs; i++) {
      let off = (i - (SMOKE.puffs - 1) / 2) * SMOKE.spacing;
      // Short of a wall the puffs bunch up instead of going inside it.
      off = Math.max(-left + 0.6, Math.min(right - 0.6, off));
      const x = c.x + this.across.x * off;
      const z = c.z + this.across.z * off;
      const gy = surfaceBelow(m, x, groundY + 2.5, z, 6);
      const y = Number.isNaN(gy) ? groundY : Math.max(groundY - 2.5, Math.min(groundY + 2.5, gy));
      const p = new Vector3(x, y + SMOKE.radius * SMOKE.lift, z);
      this.puffs.push(p);
      sum.add(p);
    }
    this.pos.copy(sum.divideScalar(this.puffs.length));
    this.bound = 0;
    for (const p of this.puffs) this.bound = Math.max(this.bound, p.distanceTo(this.pos));
    m.events.push({ type: 'kit', soldier: this.owner, name: 'smokePop', pos: this.pos.clone() });
  }
}

/** One shell of a barrage: where it lands and when (match time). */
export interface Shell {
  x: number;
  y: number;
  z: number;
  at: number;
  done: boolean;
}

/**
 * A barrage: the marker flies, lands, and BARRAGE.delay seconds later shells walk across the
 * area around it for BARRAGE.duration seconds, row by row from the near side to the far side
 * along the throw. Each shell is seen coming down for BARRAGE.descent seconds, then blasts.
 */
export class BarrageEffect implements Effect {
  readonly kind = 'barrage';
  /** The marker. */
  readonly pos = new Vector3();
  readonly lob: Lob;
  /** Match time the marker landed (-1 while flying). */
  landedAt = -1;
  /** Throw direction on the ground (the shells walk along it). */
  readonly dir = new Vector3();
  /** Every shell, in landing order (filled when the marker lands). */
  readonly shells: Shell[] = [];
  /** Index of the next shell to land. */
  next = 0;

  constructor(
    readonly id: number,
    readonly owner: Soldier,
    readonly born: number,
    from: Vector3,
    vel: Vector3,
  ) {
    this.lob = new Lob(from, vel, BARRAGE.gravity, true, owner);
    this.pos.copy(from);
  }

  get team() {
    return this.owner.team;
  }

  get flying() {
    return this.landedAt < 0;
  }

  /** Match time of the first and the last shells' window. */
  get startAt() {
    return this.landedAt < 0 ? Infinity : this.landedAt + BARRAGE.delay;
  }

  get endAt() {
    return this.landedAt < 0 ? Infinity : this.landedAt + BARRAGE.delay + BARRAGE.duration;
  }

  tick(m: Match, dt: number): boolean {
    if (this.landedAt < 0) {
      this.lob.step(m, dt);
      this.pos.copy(this.lob.pos);
      if (this.lob.landed || this.lob.age > BARRAGE.maxFlight) this.land(m);
      return true;
    }
    while (this.next < this.shells.length && this.shells[this.next].at <= m.time) {
      const sh = this.shells[this.next++];
      sh.done = true;
      const at = tmpA.set(sh.x, sh.y + BARRAGE.burstHeight, sh.z);
      m.blast(this.owner, at, BARRAGE.blastRadius, BARRAGE.maxDamage, BARRAGE.minDamage);
    }
    return this.next < this.shells.length || m.time < this.endAt + 0.5;
  }

  /** Lay out the shells: jittered rows across the throw, near side first, a second per row. */
  private land(m: Match) {
    this.landedAt = m.time;
    flatDir(this.lob.vel, this.owner, this.dir);
    // Landed on someone or in the air: the marker drops to the ground below.
    const g = surfaceBelow(m, this.pos.x, this.pos.y + 0.2, this.pos.z, 4);
    if (!Number.isNaN(g) && this.lob.normal.y > 0.6) this.pos.y = g;
    const across = tmpB.set(-this.dir.z, 0, this.dir.x);
    const rand = mulberry(this.id * 7919 + Math.floor(this.pos.x * 13) * 31 + Math.floor(this.pos.z * 17));
    const R = BARRAGE.radius;
    const rowTime = BARRAGE.duration / BARRAGE.rows.length;
    const start = this.startAt;
    const top = this.pos.y + 60;
    for (let i = 0; i < BARRAGE.rows.length; i++) {
      const along = Math.max(-R + 1, Math.min(R - 1, BARRAGE.rows[i] + (rand() - 0.5) * 1.6));
      const half = Math.sqrt(R * R - along * along);
      const n = BARRAGE.perRow[i];
      for (let k = 0; k < n; k++) {
        const off = -half + ((k + 0.5) * 2 * half) / n + (rand() - 0.5) * 1.6;
        const x = this.pos.x + this.dir.x * along + across.x * off;
        const z = this.pos.z + this.dir.z * along + across.z * off;
        const y = surfaceBelow(m, x, top, z, 160);
        this.shells.push({
          x,
          y: Number.isNaN(y) ? m.island.heightAt(x, z) : y,
          z,
          at: start + i * rowTime + rand() * rowTime,
          done: false,
        });
      }
    }
    this.shells.sort((a, b) => a.at - b.at);
    m.events.push({ type: 'kit', soldier: this.owner, name: 'barrageMark', pos: this.pos.clone() });
  }
}

/**
 * SALVO: SMOKE LAUNCHER (tactical), BARRAGE (ultimate), DRIVE (passive).
 *
 * Smoke Launcher: two charges; a canister flies from the eye along the aim and bursts into a
 * smoke wall where it lands. Barrage: a marker is thrown; shells walk across the area around
 * it. Drive: a hit in the last DRIVE.window seconds makes SALVO 30% faster.
 */
export class SalvoKit implements Kit {
  readonly legend = 'salvo';
  readonly tactical = new Charge(INFO.tactical.cooldown ?? 30, INFO.tactical.charges ?? 2);
  readonly ultimate = new Charge(INFO.ultimate.cooldown ?? 150, 1, 0.35);
  /** Drive: seconds left (0 when off). */
  driveLeft = 0;
  /** The last barrage this kit called in (for the HUD's active fill). */
  barrage: BarrageEffect | null = null;
  private driveOn = false;
  /** Launch velocities a bot worked out for its next press (null: along the view). */
  private botSmoke: Vector3 | null = null;
  private botMarker: Vector3 | null = null;
  private botSmokeNext = 0;
  private botUltNext = 0;

  tick(s: Soldier, m: Match, dt: number, it: Intent) {
    this.tactical.tick(dt);
    this.ultimate.tick(dt);
    const alive = s.state === 'alive';

    if (it.tactical && alive && this.tactical.use()) {
      const vel = this.botSmoke ?? throwVelocity(s.aimDir(tmpA), SMOKE.speed, SMOKE.loft, tmpB);
      const from = tmpC.copy(vel).normalize().multiplyScalar(0.5).add(s.eye);
      m.addEffect(new SmokeEffect(m.nextEffectId(), s, m.time, from, vel));
      m.events.push({ type: 'ability', soldier: s, slot: 'tactical', name: INFO.tactical.name });
    }
    if (it.ultimate && alive && this.ultimate.use()) {
      const vel = this.botMarker ?? throwVelocity(s.aimDir(tmpA), BARRAGE.speed, BARRAGE.loft, tmpB);
      const from = tmpC.copy(vel).normalize().multiplyScalar(0.5).add(s.eye);
      this.barrage = new BarrageEffect(m.nextEffectId(), s, m.time, from, vel);
      m.addEffect(this.barrage);
      m.events.push({ type: 'ability', soldier: s, slot: 'ultimate', name: INFO.ultimate.name });
    }
    this.botSmoke = this.botMarker = null;

    // The ultimate tile shows the strike running, from the throw to the last shell.
    const b = this.barrage;
    if (b && (b.flying || m.time < b.endAt)) {
      const left = b.flying ? 1 : (b.endAt - m.time) / (BARRAGE.delay + BARRAGE.duration);
      this.ultimate.active = Math.max(0, Math.min(1, left));
    } else {
      this.barrage = null;
      this.ultimate.active = -1;
    }

    // Drive: taking fire speeds SALVO up.
    const last = s.incoming[s.incoming.length - 1];
    const since = last ? m.time - last.at : Infinity;
    const on = alive && since < DRIVE.window;
    if (on) {
      s.speedMul *= DRIVE.speed;
      this.driveLeft = DRIVE.window - since;
      if (!this.driveOn) {
        m.events.push({ type: 'ability', soldier: s, slot: 'passive', name: INFO.passive.name });
        m.events.push({ type: 'kit', soldier: s, name: 'drive', pos: s.mover.pos.clone() });
      }
    } else this.driveLeft = 0;
    this.driveOn = on;
  }

  interrupt() {
    this.driveOn = false;
    this.driveLeft = 0;
  }

  botUse(s: Soldier, m: Match, sit: BotSituation, it: Intent) {
    const now = m.time;
    const p = s.mover.pos;
    const eye = s.eye;
    // Smoke: break the line of sight when hurt and under fire, aiming partway to the enemy...
    if (this.tactical.ready && now >= this.botSmokeNext && sit.target && sit.targetPos) {
      const tp = sit.targetPos;
      let aim: Vector3 | null = null;
      if (sit.health < 0.5 && sit.sinceHurt < 1 && sit.targetVisible) {
        const d = Math.max(1, sit.targetDist);
        const k = Math.max(0.2, Math.min(0.6, Math.min(12, d * 0.4) / d));
        aim = tmpA.lerpVectors(p, tp, k);
      } else if (sit.downedMate && sit.downedMate.mover.pos.distanceTo(p) < 25) {
        // ...or cover a revive: a wall a few meters out from the downed teammate, toward the enemy.
        const mp = sit.downedMate.mover.pos;
        const dx = tp.x - mp.x;
        const dz = tp.z - mp.z;
        const d = Math.hypot(dx, dz);
        if (d > 6) {
          const k = Math.min(6, d * 0.4) / d;
          aim = tmpA.set(mp.x + dx * k, mp.y, mp.z + dz * k);
        }
      }
      if (aim) {
        aim.y += 0.3;
        this.botSmoke = new Vector3();
        solveLaunch(eye, aim, SMOKE.speed, SMOKE.gravity, this.botSmoke);
        it.tactical = true;
        this.botSmokeNext = now + 6;
        return;
      }
    }
    // Barrage: a target in sight 25 to 110 m away.
    if (
      this.ultimate.ready &&
      now >= this.botUltNext &&
      sit.targetVisible &&
      sit.targetPos &&
      sit.targetDist >= 25 &&
      sit.targetDist <= 110
    ) {
      this.botUltNext = now + 2;
      this.botMarker = new Vector3();
      solveLaunch(eye, sit.targetPos, BARRAGE.speed, BARRAGE.gravity, this.botMarker);
      it.ultimate = true;
    }
  }
}

export const makeSalvoKit = (_s: Soldier, _m: Match): Kit => new SalvoKit();
