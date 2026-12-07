import { DEG, lerp } from '../../core/math';
import type { WeaponDef } from './defs';

/** Small deterministic PRNG (mulberry32) so recoil and spread replay in tests. */
export function rng(seed = 1): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * View kick. Every shot moves the aim by the weapon's pattern (or its single-shot kick):
 * the hard share turns the view for good, the soft share goes into a spring "punch" that
 * the aim and camera both follow and that recovers toward zero once firing stops
 * [estimate: the Respawn soft / hard split read as Source punch vs view angles].
 * Angles are radians; pitch up and yaw left are positive.
 */
export class Recoil {
  pitch = 0;
  yaw = 0;
  prevPitch = 0;
  prevYaw = 0;
  private tp = 0;
  private ty = 0;
  private vp = 0;
  private vy = 0;
  private lastKickAt = -1e9;
  /** Spring frequency of the punch following its target (rad/s). */
  stiffness = 38;

  /**
   * Kick for shot number `index` (1-based within the burst). Returns the hard part, which the
   * caller adds to the view angles.
   */
  kick(def: WeaponDef, index: number, ads: number, sustain: number, now: number, rand: () => number) {
    const r = def.recoil;
    let dx: number;
    let dy: number;
    if (r.pattern) {
      const p = r.pattern;
      const i = Math.min(index, p.length - 1);
      const j = Math.min(index - 1, p.length - 1);
      if (index < p.length) {
        dx = p[i][0] - p[j][0];
        dy = p[i][1] - p[j][1];
      } else {
        // Past the stored pattern: repeat the average step of its last five shots.
        const n = p.length - 1;
        dx = (p[n][0] - p[n - 5][0]) / 5;
        dy = (p[n][1] - p[n - 5][1]) / 5;
      }
      dy += (rand() - 0.35) * r.random[0];
      dx += (rand() * 2 - 1) * r.random[1];
    } else {
      dy = (r.pitchKick ?? 0) + rand() * r.random[0];
      dx = -(r.yawKick ?? 0) + (rand() * 2 - 1) * r.random[1];
    }
    const scale = r.degPerUnit * DEG * lerp(r.hipScale, 1, ads) * (r.sustainMax ? lerp(1, r.sustainMax, sustain) : 1);
    // Pattern x is to the right; view yaw grows to the left.
    const softP = dy * r.pitchSoft * scale;
    const softY = -dx * r.yawSoft * scale;
    const hardP = dy * r.pitchHard * scale;
    const hardY = -dx * r.yawHard * scale;
    this.tp += softP;
    this.ty += softY;
    this.lastKickAt = now;
    return { pitch: hardP, yaw: hardY };
  }

  tick(dt: number, now: number, def: WeaponDef | null) {
    this.prevPitch = this.pitch;
    this.prevYaw = this.yaw;
    const r = def?.recoil;
    if (!r || now - this.lastKickAt > r.recoverDelay) {
      const k = Math.exp(-(r?.recoverRate ?? 8) * dt);
      this.tp *= k;
      this.ty *= k;
    }
    const w = this.stiffness;
    this.vp += (w * w * (this.tp - this.pitch) - 2 * w * this.vp) * dt;
    this.vy += (w * w * (this.ty - this.yaw) - 2 * w * this.vy) * dt;
    this.pitch += this.vp * dt;
    this.yaw += this.vy * dt;
  }

  /** Soft target (where the punch is heading), for tests. */
  get target() {
    return { pitch: this.tp, yaw: this.ty };
  }

  reset() {
    this.pitch = this.yaw = this.prevPitch = this.prevYaw = 0;
    this.tp = this.ty = this.vp = this.vy = 0;
    this.lastKickAt = -1e9;
  }
}
