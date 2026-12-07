import { Vector3 } from 'three';

export type HitZone = 'head' | 'body' | 'legs';

/** A capsule hitbox in world space: segment a-b, radius r. Arms count as body (RESEARCH 6.5). */
export interface Capsule {
  a: Vector3;
  b: Vector3;
  r: number;
  zone: HitZone;
}

/** Anything bullets can damage. Capsules are world space and refreshed by the owner each tick. */
export interface HitTarget {
  readonly id: number;
  /** Team id; shots from the same team pass through (no friendly fire). */
  team: number;
  alive: boolean;
  /** Out of phase or otherwise not hittable right now (optional). */
  readonly intangible?: boolean;
  /** Broad phase bounding sphere. */
  center: Vector3;
  radius: number;
  capsules: Capsule[];
}

const ba = new Vector3();
const oa = new Vector3();
const oc = new Vector3();

/**
 * Ray against capsule (after Inigo Quilez's capIntersect). `rd` must be unit length.
 * Returns the distance along the ray to the first surface hit, 0 if the origin is inside,
 * or -1 for a miss.
 */
export function rayCapsule(ro: Vector3, rd: Vector3, pa: Vector3, pb: Vector3, r: number): number {
  ba.subVectors(pb, pa);
  oa.subVectors(ro, pa);
  const baba = ba.dot(ba);
  const bard = ba.dot(rd);
  const baoa = ba.dot(oa);
  const rdoa = rd.dot(oa);
  const oaoa = oa.dot(oa);
  // Inside test: distance from the origin to the axis segment.
  const tAxis = baba > 0 ? Math.max(0, Math.min(1, baoa / baba)) : 0;
  const dx = oa.x - ba.x * tAxis;
  const dy = oa.y - ba.y * tAxis;
  const dz = oa.z - ba.z * tAxis;
  if (dx * dx + dy * dy + dz * dz <= r * r) return 0;

  const a = baba - bard * bard;
  if (a > 1e-12) {
    const b = baba * rdoa - baoa * bard;
    const c = baba * oaoa - baoa * baoa - r * r * baba;
    const h = b * b - a * c;
    if (h < 0) return -1;
    const t = (-b - Math.sqrt(h)) / a;
    const y = baoa + t * bard;
    if (y > 0 && y < baba) return t >= 0 ? t : -1;
  }
  // Caps: the sphere at the end the ray meets first.
  let best = -1;
  for (const end of [pa, pb]) {
    oc.subVectors(ro, end);
    const b = rd.dot(oc);
    const c = oc.dot(oc) - r * r;
    const h = b * b - c;
    if (h < 0) continue;
    const t = -b - Math.sqrt(h);
    if (t >= 0 && (best < 0 || t < best)) best = t;
  }
  return best;
}

/** Ray against sphere; returns the entry distance or -1 (0 when the origin is inside). */
export function raySphere(ro: Vector3, rd: Vector3, center: Vector3, r: number): number {
  oc.subVectors(ro, center);
  const c = oc.dot(oc) - r * r;
  if (c <= 0) return 0;
  const b = rd.dot(oc);
  const h = b * b - c;
  if (h < 0) return -1;
  const t = -b - Math.sqrt(h);
  return t >= 0 ? t : -1;
}

export interface TargetRayHit {
  target: HitTarget;
  zone: HitZone;
  distance: number;
}

/**
 * First hitbox along a ray segment of length `maxDist`, with every capsule inflated by
 * `inflate` (projectile radius). Head wins ties within 1 mm so a shot through the neck
 * area does not depend on capsule order.
 */
export function raycastTargets(
  ro: Vector3,
  rd: Vector3,
  maxDist: number,
  targets: Iterable<HitTarget>,
  inflate = 0,
  ignoreTeam = -1,
): TargetRayHit | null {
  let best: TargetRayHit | null = null;
  for (const t of targets) {
    if (!t.alive || t.intangible || t.team === ignoreTeam) continue;
    const broad = raySphere(ro, rd, t.center, t.radius + inflate);
    if (broad < 0 || broad > maxDist) continue;
    for (const c of t.capsules) {
      const d = rayCapsule(ro, rd, c.a, c.b, c.r + inflate);
      if (d < 0 || d > maxDist) continue;
      if (!best || d < best.distance - 0.001 || (Math.abs(d - best.distance) <= 0.001 && c.zone === 'head')) {
        best = { target: t, zone: c.zone, distance: d };
      }
    }
  }
  return best;
}

/**
 * Standard humanoid hitbox set for a standing character whose feet are at `feet`, facing
 * `yaw`, total height `h` (1.83 m for the default hull). Crouched characters pass a lower h.
 */
export function humanoidCapsules(out: Capsule[], feet: Vector3, yaw: number, h = 1.83): Capsule[] {
  const s = h / 1.83;
  if (out.length === 0) {
    for (const zone of ['head', 'body', 'body', 'legs', 'legs'] as HitZone[])
      out.push({ a: new Vector3(), b: new Vector3(), r: 0, zone });
  }
  const sx = Math.cos(yaw);
  const sz = -Math.sin(yaw);
  const set = (c: Capsule, ax: number, ay: number, bx: number, by: number, r: number) => {
    c.a.set(feet.x + sx * ax, feet.y + ay * s, feet.z + sz * ax);
    c.b.set(feet.x + sx * bx, feet.y + by * s, feet.z + sz * bx);
    c.r = r * Math.min(1, 0.6 + 0.4 * s);
  };
  // Head: a short capsule so the hit area reads like a skull, not a ball on a stick.
  set(out[0], 0, 1.62, 0, 1.7, 0.115);
  // Chest and shoulders, then the pelvis.
  set(out[1], -0.12, 1.3, 0.12, 1.3, 0.2);
  set(out[2], 0, 0.95, 0, 1.2, 0.19);
  // Legs.
  set(out[3], -0.11, 0.1, -0.1, 0.86, 0.1);
  set(out[4], 0.11, 0.1, 0.1, 0.86, 0.1);
  return out;
}
