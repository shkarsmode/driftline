import { Vector3 } from 'three';

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
/** Source-engine units, the scale the movement research is measured in: 1 unit = 1 inch. */
export const UNIT = 0.0254;
export const toUnits = (m: number) => m / UNIT;
export const fromUnits = (u: number) => u * UNIT;

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const saturate = (v: number) => clamp(v, 0, 1);
export const smoothstep = (a: number, b: number, v: number) => {
  const t = saturate((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Frame-rate independent exponential smoothing. `rate` is 1/seconds. */
export const damp = (current: number, target: number, rate: number, dt: number) =>
  lerp(current, target, 1 - Math.exp(-rate * dt));

/** Move `current` toward `target` by at most `maxDelta`. */
export const approach = (current: number, target: number, maxDelta: number) => {
  if (current < target) return Math.min(current + maxDelta, target);
  return Math.max(current - maxDelta, target);
};

export const wrapAngle = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

export const horizontalLength = (v: Vector3) => Math.hypot(v.x, v.z);

/** Forward vector on the XZ plane for a yaw angle. Yaw 0 looks down -Z (three.js convention). */
export function yawForward(yaw: number, out: Vector3): Vector3 {
  return out.set(-Math.sin(yaw), 0, -Math.cos(yaw));
}
export function yawRight(yaw: number, out: Vector3): Vector3 {
  return out.set(Math.cos(yaw), 0, -Math.sin(yaw));
}

/** Full 3D view direction from yaw/pitch (pitch positive looks up). */
export function viewDir(yaw: number, pitch: number, out: Vector3): Vector3 {
  const cp = Math.cos(pitch);
  return out.set(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
}

/** Remove the component of v along unit normal n, with an overbounce factor (Source ClipVelocity). */
export function clipVelocity(v: Vector3, n: Vector3, overbounce = 1.0): Vector3 {
  const backoff = v.dot(n) * overbounce;
  v.x -= n.x * backoff;
  v.y -= n.y * backoff;
  v.z -= n.z * backoff;
  // Guard against tiny re-penetration from float error.
  const adjust = v.dot(n);
  if (adjust < 0) {
    v.x -= n.x * adjust;
    v.y -= n.y * adjust;
    v.z -= n.z * adjust;
  }
  return v;
}

/** Seeded PRNG (mulberry32) so tests and recoil patterns are reproducible. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
