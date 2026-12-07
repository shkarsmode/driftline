import type { SurfaceType } from '../sim/physics';

export type V3 = [number, number, number];

interface PrimBase {
  /** Visual material key (see render/materials). */
  mat?: string;
  surface?: SurfaceType;
  grapple?: boolean;
  tag?: string;
  /** Visual only, no collider. */
  noCollide?: boolean;
  /** Collider only, invisible. */
  invisible?: boolean;
}

/** Axis-aligned box before rotation; rot is XYZ Euler in degrees. */
export interface BoxPrim extends PrimBase {
  kind: 'box';
  center: V3;
  size: V3;
  rot?: V3;
}

/**
 * Wedge (ramp): footprint size[0] wide (X) by size[2] long (Z), rising to size[1] at +Z.
 * center is the center of its bounding box; rotY spins it around Y in degrees.
 */
export interface WedgePrim extends PrimBase {
  kind: 'wedge';
  center: V3;
  size: V3;
  rotY?: number;
}

export interface CylinderPrim extends PrimBase {
  kind: 'cylinder';
  center: V3;
  radius: number;
  height: number;
  rot?: V3;
  segments?: number;
}

/** A boulder: an icosphere with its vertices pushed in and out, collided as its convex hull. */
export interface RockPrim extends PrimBase {
  kind: 'rock';
  center: V3;
  /** Half extents of the boulder before noise. */
  size: V3;
  rotY?: number;
  seed: number;
}

export type Prim = BoxPrim | WedgePrim | CylinderPrim | RockPrim;

export interface ZiplineDef {
  a: V3;
  b: V3;
  /** Vertical ziplines carry you straight up/down. */
  vertical?: boolean;
}

export interface LevelDef {
  name: string;
  prims: Prim[];
  ziplines: ZiplineDef[];
  spawn: { pos: V3; yaw: number };
  /** Named teleports for the lab menu. */
  stations?: { name: string; pos: V3; yaw: number }[];
  /** Floating labels in the world. */
  labels?: { text: string; pos: V3; size?: number; rotY?: number }[];
  /** Surface look: the lab's meter grid (default) or believable world materials. */
  style?: 'grid' | 'world';
}

/** Wedge vertices in local space (before rotation), bottom first. */
export function wedgeLocalPoints(size: V3): number[][] {
  const [w, h, l] = size;
  const x = w / 2;
  const z = l / 2;
  const y0 = -h / 2;
  const y1 = h / 2;
  return [
    [-x, y0, -z],
    [x, y0, -z],
    [x, y0, z],
    [-x, y0, z],
    [-x, y1, z],
    [x, y1, z],
  ];
}

/**
 * Boulder vertices in world space: an icosahedron subdivided once, each vertex pushed in or out
 * by a hash of the seed, scaled to `size`, turned by rotY and moved to `center`.
 */
export function rockPoints(prim: RockPrim): number[] {
  const t = (1 + Math.sqrt(5)) / 2;
  const base = [
    [-1, t, 0],
    [1, t, 0],
    [-1, -t, 0],
    [1, -t, 0],
    [0, -1, t],
    [0, 1, t],
    [0, -1, -t],
    [0, 1, -t],
    [t, 0, -1],
    [t, 0, 1],
    [-t, 0, -1],
    [-t, 0, 1],
  ];
  const faces = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1],
  ];
  const verts: number[][] = base.map((v) => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l];
  });
  // One subdivision: midpoints of every edge.
  const mid = new Map<string, number>();
  const midpoint = (a: number, b: number) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    const hit = mid.get(key);
    if (hit !== undefined) return hit;
    const m = [0, 1, 2].map((k) => (verts[a][k] + verts[b][k]) / 2);
    const l = Math.hypot(m[0], m[1], m[2]);
    verts.push([m[0] / l, m[1] / l, m[2] / l]);
    mid.set(key, verts.length - 1);
    return verts.length - 1;
  };
  for (const [a, b, c] of faces) {
    midpoint(a, b);
    midpoint(b, c);
    midpoint(c, a);
  }
  let s = prim.seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = s;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const rot = ((prim.rotY ?? 0) * Math.PI) / 180;
  const c = Math.cos(rot);
  const sn = Math.sin(rot);
  const out: number[] = [];
  for (const v of verts) {
    const k = 0.78 + rand() * 0.34;
    // Flatter underside so boulders sit on the ground.
    const y = v[1] < -0.3 ? v[1] * 0.55 : v[1];
    const lx = v[0] * k * prim.size[0];
    const ly = y * k * prim.size[1];
    const lz = v[2] * k * prim.size[2];
    out.push(prim.center[0] + lx * c + lz * sn, prim.center[1] + ly, prim.center[2] - lx * sn + lz * c);
  }
  return out;
}
