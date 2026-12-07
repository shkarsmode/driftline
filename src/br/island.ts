import { Noise2, smoothstep } from './noise';

/**
 * TIDEBREAK: the battle royale island. An original map: a wind-swept industrial island about
 * 850 m across, with a ridge of wind turbines in the north-east, a dammed gorge in the
 * north-west, a terraced quarry in the east, a harbor and salt pans on the south coast and an
 * old town and a relay station inland. Everything here is deterministic from the seed.
 *
 * Terrain is a heightfield over a square of SIZE meters (CELLS x CELLS cells), centered on the
 * origin, X east and Z south. Sea level is y = 0.
 */

export const SIZE = 1100;
export const CELLS = 320;
export const CELL = SIZE / CELLS;
export const SEA = 0;

export type PoiKind = 'harbor' | 'saltworks' | 'oldtown' | 'relay' | 'turbines' | 'dam' | 'quarry' | 'greenhouses';

export interface Poi {
  id: PoiKind;
  name: string;
  x: number;
  z: number;
  /** Radius of the flattened pad. */
  r: number;
  /**
   * Pad height above sea level: a number, 'auto' for the mean of the natural terrain under the
   * pad (plus `padOffset`), or null to keep the natural terrain.
   */
  pad: number | null;
  padMode?: 'fixed' | 'auto' | 'crest';
  padOffset?: number;
  /** Loot quality bias: 0 normal, 1 good, 2 high tier. */
  tier: number;
}

export const POIS: Poi[] = [
  { id: 'harbor', name: 'HARBOR', x: -265, z: 235, r: 72, pad: 3.2, padMode: 'fixed', tier: 0 },
  { id: 'saltworks', name: 'SALTWORKS', x: 45, z: 305, r: 78, pad: 4.5, padMode: 'fixed', tier: 0 },
  { id: 'oldtown', name: 'OLD TOWN', x: -215, z: -5, r: 82, pad: 0, padMode: 'auto', tier: 0 },
  { id: 'relay', name: 'RELAY', x: 40, z: 25, r: 58, pad: 0, padMode: 'crest', padOffset: -1.5, tier: 2 },
  { id: 'turbines', name: 'TURBINE RIDGE', x: 245, z: -205, r: 64, pad: null, tier: 1 },
  { id: 'dam', name: 'THE DAM', x: -175, z: -285, r: 60, pad: null, tier: 2 },
  { id: 'quarry', name: 'QUARRY', x: 300, z: 95, r: 74, pad: 0, padMode: 'auto', tier: 1 },
  { id: 'greenhouses', name: 'GREENHOUSES', x: 35, z: -285, r: 66, pad: 0, padMode: 'auto', tier: 0 },
];

/** The gorge the dam closes: from inland (south) out to the north coast. */
export const GORGE: [number, number][] = [
  [-120, -120],
  [-160, -210],
  [-178, -285],
  [-190, -360],
  [-215, -470],
];
export const GORGE_WIDTH = 46;
export const GORGE_DEPTH = 20;
/** The ridge line the turbines stand on. */
const RIDGE: [number, number][] = [
  [110, -360],
  [190, -265],
  [250, -205],
  [330, -150],
  [390, -60],
];
export const QUARRY_PIT = { x: 315, z: 105, r: 50, depth: 15, step: 5 };

/** Dirt roads between points of interest: [from, to, bend in meters (sideways at the middle)]. */
const ROAD_LINKS: [PoiKind, PoiKind, number][] = [
  ['harbor', 'oldtown', 30],
  ['harbor', 'saltworks', -25],
  ['saltworks', 'relay', 20],
  ['oldtown', 'relay', -22],
  ['relay', 'quarry', 18],
  ['quarry', 'turbines', -30],
  ['relay', 'greenhouses', 24],
  ['greenhouses', 'turbines', -18],
  ['oldtown', 'dam', 14],
  ['greenhouses', 'dam', 22],
];

/** Road center lines, each from the edge of one pad to the edge of the next. */
export const ROADS: [number, number][][] = ROAD_LINKS.map(([a, b, bend]) => {
  const pa = POIS.find((p) => p.id === a)!;
  const pb = POIS.find((p) => p.id === b)!;
  const dx = pb.x - pa.x;
  const dz = pb.z - pa.z;
  const len = Math.hypot(dx, dz);
  const ux = dx / len;
  const uz = dz / len;
  const pts: [number, number][] = [];
  const t0 = (pa.r * 0.8) / len;
  const t1 = 1 - (pb.r * 0.8) / len;
  for (let i = 0; i <= 8; i++) {
    const t = t0 + ((t1 - t0) * i) / 8;
    // A smooth sideways bow, zero at both ends.
    const side = bend * Math.sin(Math.PI * ((t - t0) / (t1 - t0)));
    pts.push([pa.x + dx * t - uz * side, pa.z + dz * t + ux * side]);
  }
  return pts;
});

/** Distance to the nearest road center line. */
export function roadDistance(x: number, z: number): number {
  let best = Infinity;
  for (const r of ROADS) best = Math.min(best, distToPolyline(x, z, r).d);
  return best;
}

/** Distance from a point to a polyline and the parameter along it (0..1). */
export function distToPolyline(x: number, z: number, pts: [number, number][]): { d: number; t: number } {
  let best = Infinity;
  let bestT = 0;
  let acc = 0;
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    const len = Math.sqrt(len2);
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
    const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
    if (d < best) {
      best = d;
      bestT = (acc + t * len) / total;
    }
    acc += len;
  }
  return { d: best, t: bestT };
}

export class Island {
  readonly n = CELLS + 1;
  /** Heights, row-major: index = iz * n + ix, x = -SIZE/2 + ix * CELL. */
  readonly heights: Float32Array;
  /** Coast radius per direction, for map drawing and bots. */
  readonly noise: Noise2;

  constructor(readonly seed = 7) {
    this.noise = new Noise2(seed);
    this.heights = new Float32Array(this.n * this.n);
    for (let iz = 0; iz < this.n; iz++)
      for (let ix = 0; ix < this.n; ix++)
        this.heights[iz * this.n + ix] = this.generate(-SIZE / 2 + ix * CELL, -SIZE / 2 + iz * CELL);
    this.smoothPads();
  }

  /** Coastline radius in the direction of (x, z). */
  coastRadius(x: number, z: number): number {
    const a = Math.atan2(z, x);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const nz = this.noise;
    return (
      405 + 48 * nz.noise(c * 1.4 + 3.1, s * 1.4 - 1.7) + 22 * nz.noise(c * 3.7 - 5.2, s * 3.7 + 2.2) + 8 * nz.noise(c * 9, s * 9)
    );
  }

  /** Raw terrain height before pads are blended in. */
  private generate(x: number, z: number): number {
    const nz = this.noise;
    const r = Math.hypot(x, z);
    const coast = this.coastRadius(x, z);
    // 1 inland, 0 at sea; a beach band where it crosses.
    const land = smoothstep(coast + 25, coast - 80, r);
    // Rolling hills, higher toward the middle.
    const hills = 6 + 24 * (0.5 + 0.5 * nz.fbm(x / 210 + 11, z / 210 - 4, 5)) + 14 * smoothstep(380, 60, r);
    // The north-east ridge.
    const rd = distToPolyline(x, z, RIDGE);
    const ridgeShape = Math.exp(-(rd.d * rd.d) / (2 * 55 * 55)) * Math.sin(Math.PI * Math.min(1, Math.max(0, rd.t * 1.08)));
    const ridge = ridgeShape * (46 + 18 * nz.ridged(x / 90, z / 90, 4));
    let h = land * (hills + ridge) + (1 - land) * -16;
    // Cliffs: on the north coast the land drops steeply instead of a beach.
    const north = smoothstep(-120, -320, z);
    h += land * north * 9;
    // The gorge, cut into everything around it.
    const g = distToPolyline(x, z, GORGE);
    const cut = smoothstep(GORGE_WIDTH * 0.5 + 18, GORGE_WIDTH * 0.5 - 6, g.d);
    if (cut > 0) {
      const floor = Math.max(2.5, 14 - g.t * 13);
      h = h * (1 - cut) + Math.min(h, floor) * cut;
    }
    // Small surface detail everywhere on land.
    h += land * 1.2 * nz.fbm(x / 23, z / 23, 3);
    return h;
  }

  /** Resolve 'auto' and 'crest' pad heights from the natural terrain under each pad. */
  private resolvePads() {
    for (const p of POIS) {
      if (p.pad === null || p.padMode === 'fixed' || p.padMode === undefined) continue;
      let sum = 0;
      let max = -Infinity;
      let count = 0;
      for (let a = 0; a < 24; a++)
        for (const rr of [0, 0.35, 0.7]) {
          const ang = (a / 24) * Math.PI * 2;
          const h = this.generate(p.x + Math.cos(ang) * p.r * rr, p.z + Math.sin(ang) * p.r * rr);
          sum += h;
          max = Math.max(max, h);
          count++;
        }
      const base = p.padMode === 'crest' ? max : sum / count;
      p.pad = Math.max(3, base + (p.padOffset ?? 0));
    }
  }

  /** Blend flat pads under the points of interest, then carve the quarry pit. */
  private smoothPads() {
    this.resolvePads();
    const n = this.n;
    for (let iz = 0; iz < n; iz++)
      for (let ix = 0; ix < n; ix++) {
        const x = -SIZE / 2 + ix * CELL;
        const z = -SIZE / 2 + iz * CELL;
        let h = this.heights[iz * n + ix];
        for (const p of POIS) {
          if (p.pad === null) continue;
          const d = Math.hypot(x - p.x, z - p.z);
          const k = smoothstep(p.r + 40, p.r * 0.85, d);
          if (k > 0) h = h * (1 - k) + p.pad * k;
        }
        // Quarry: a terraced bowl below the quarry pad.
        const q = QUARRY_PIT;
        const dq = Math.hypot(x - q.x, z - q.z);
        if (dq < q.r + 4) {
          const depth = q.depth * smoothstep(q.r, q.r * 0.25, dq);
          const stepped = Math.floor(depth / q.step + 0.15) * q.step;
          // Steps with a short 1.5 m slope between terraces rather than sheer walls.
          const frac = depth / q.step - Math.floor(depth / q.step + 0.15);
          const blend = smoothstep(0.55, 0.85, frac);
          h = Math.min(h, (POIS.find((p) => p.id === 'quarry')!.pad ?? 22) - (stepped + blend * q.step));
        }
        this.heights[iz * n + ix] = h;
      }
  }

  /** Terrain height at a point, using the same triangle split as the physics heightfield. */
  heightAt(x: number, z: number): number {
    const n = this.n;
    const fx = Math.min(CELLS - 1e-6, Math.max(0, (x + SIZE / 2) / CELL));
    const fz = Math.min(CELLS - 1e-6, Math.max(0, (z + SIZE / 2) / CELL));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const u = fx - ix;
    const v = fz - iz;
    const h00 = this.heights[iz * n + ix];
    const h10 = this.heights[iz * n + ix + 1];
    const h01 = this.heights[(iz + 1) * n + ix];
    const h11 = this.heights[(iz + 1) * n + ix + 1];
    // Diagonal from (x1, z0) to (x0, z1): u + v < 1 is the triangle holding (x0, z0).
    if (u + v <= 1) return h00 + (h10 - h00) * u + (h01 - h00) * v;
    return h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
  }

  /** Woodland density, 0 open meadow .. 1 forest. Drives tree placement and ground color. */
  forest(x: number, z: number): number {
    return smoothstep(-0.05, 0.4, this.noise.fbm(x / 150 - 21, z / 150 + 9, 4));
  }

  /** Approximate surface normal's y component (1 flat, 0 vertical). */
  flatness(x: number, z: number): number {
    const e = CELL;
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    return (2 * e) / Math.hypot(dx, 2 * e, dz);
  }

  /** Heights in Rapier's column-major layout: heights[row + col * (rows + 1)], rows along Z. */
  rapierHeights(): Float32Array {
    const n = this.n;
    const out = new Float32Array(n * n);
    for (let iz = 0; iz < n; iz++) for (let ix = 0; ix < n; ix++) out[iz + ix * n] = this.heights[iz * n + ix];
    return out;
  }

  /** Is this point on land above the beach and inside the playable coast? */
  isLand(x: number, z: number, margin = 0): boolean {
    return Math.hypot(x, z) < this.coastRadius(x, z) - 20 - margin && this.heightAt(x, z) > SEA + 1;
  }
}
