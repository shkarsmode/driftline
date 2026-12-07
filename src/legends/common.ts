import { Vector3 } from 'three';
import type { AbilityState } from '../br/abilities';
import type { Match } from '../br/match';
import type { Soldier } from '../br/soldier';
import { G_WORLD, groups } from '../sim/physics';

/** Ray groups for "the level" (terrain, buildings, rocks), not characters. */
export const WORLD_RAY = groups(0xffff, G_WORLD);

/**
 * An ability slot's charges and recharge, shaped as the HUD's AbilityState. Tacticals start
 * full; ultimates start part charged (as a match begins) unless told otherwise.
 */
export class Charge implements AbilityState {
  charges: number;
  progress = 1;
  cooldownLeft = 0;
  active = -1;
  /** Seconds into the refill of the next charge. */
  private t = 0;

  constructor(
    readonly cooldown: number,
    readonly maxCharges = 1,
    /** Starting charge 0..1 of the whole bar (1 = full). */
    start = 1,
  ) {
    const total = start * maxCharges;
    this.charges = Math.floor(total + 1e-6);
    this.t = (total - this.charges) * cooldown;
    this.sync();
  }

  get ready() {
    return this.charges > 0;
  }

  /** Recharge; `rate` speeds it up (2 = twice as fast). */
  tick(dt: number, rate = 1) {
    if (this.charges < this.maxCharges) {
      this.t += dt * rate;
      while (this.t >= this.cooldown && this.charges < this.maxCharges) {
        this.t -= this.cooldown;
        this.charges++;
      }
      if (this.charges >= this.maxCharges) this.t = 0;
    }
    this.sync();
  }

  /** Spend a charge; false if none is ready. */
  use(): boolean {
    if (this.charges <= 0) return false;
    this.charges--;
    this.sync();
    return true;
  }

  /** Give back a charge (an ability that failed to place). */
  refund() {
    this.charges = Math.min(this.maxCharges, this.charges + 1);
    this.sync();
  }

  /** Fill everything (lab and tests). */
  fill() {
    this.charges = this.maxCharges;
    this.t = 0;
    this.sync();
  }

  private sync() {
    const full = this.charges >= this.maxCharges;
    this.progress = full ? 1 : this.t / this.cooldown;
    this.cooldownLeft = full ? 0 : this.cooldown - this.t;
  }
}

/** Eye position and unit aim direction of a soldier. */
export function aimRay(s: Soldier, eye: Vector3, dir: Vector3) {
  eye.copy(s.eye);
  s.aimDir(dir);
}

/**
 * A thrown or launched object flying under gravity until it touches the level or a soldier:
 * canisters, markers, dome throwers. Call `step` from an effect's tick; `landed` says where.
 */
export class Lob {
  readonly pos = new Vector3();
  readonly vel = new Vector3();
  readonly prev = new Vector3();
  landed = false;
  /** Surface normal where it landed. */
  readonly normal = new Vector3(0, 1, 0);
  age = 0;
  private readonly dir = new Vector3();

  constructor(
    from: Vector3,
    velocity: Vector3,
    readonly gravity = 18,
    /** Stop on soldiers too (other than `ignore`). */
    readonly hitSoldiers = true,
    readonly ignore: Soldier | null = null,
  ) {
    this.pos.copy(from);
    this.prev.copy(from);
    this.vel.copy(velocity);
  }

  step(m: Match, dt: number): boolean {
    if (this.landed) return true;
    this.age += dt;
    this.prev.copy(this.pos);
    this.vel.y -= this.gravity * dt;
    this.pos.addScaledVector(this.vel, dt);
    const seg = this.dir.subVectors(this.pos, this.prev);
    const len = seg.length();
    if (len < 1e-6) return false;
    seg.divideScalar(len);
    let best = len;
    const hit = m.phys.raycast(this.prev, seg, len, WORLD_RAY);
    if (hit) {
      best = hit.distance;
      this.normal.copy(hit.normal);
    }
    if (this.hitSoldiers)
      for (const s of m.soldiers) {
        if (s === this.ignore || !s.alive || s.intangible) continue;
        const c = s.center;
        const toC = c.clone().sub(this.prev);
        const t = Math.max(0, Math.min(best, toC.dot(seg)));
        const closest = this.prev.clone().addScaledVector(seg, t);
        if (closest.distanceTo(c) < s.radius * 0.6) {
          best = t;
          this.normal.set(0, 1, 0);
        }
      }
    if (best < len) {
      this.pos.copy(this.prev).addScaledVector(seg, Math.max(0, best - 0.05));
      this.landed = true;
      return true;
    }
    // Never below the terrain (the heightfield is one-sided).
    const g = m.island.heightAt(this.pos.x, this.pos.z);
    if (this.pos.y < g) {
      this.pos.y = g + 0.02;
      this.normal.set(0, 1, 0);
      this.landed = true;
      return true;
    }
    return false;
  }
}

/** Launch velocity for a throw along the view: speed plus a little loft. */
export function throwVelocity(dir: Vector3, speed: number, loft = 0.12, out = new Vector3()): Vector3 {
  return out
    .copy(dir)
    .setY(dir.y + loft)
    .normalize()
    .multiplyScalar(speed);
}

/** Is there a clear line through the level from a to b? */
export function clearLine(m: Match, a: Vector3, b: Vector3): boolean {
  const d = b.clone().sub(a);
  const len = d.length();
  if (len < 0.01) return true;
  d.divideScalar(len);
  return !m.phys.raycast(a, d, len, WORLD_RAY);
}
