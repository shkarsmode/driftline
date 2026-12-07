import { Euler, Quaternion, Vector3 } from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';
import { rockPoints, wedgeLocalPoints, type Prim } from './types';

/**
 * Collider surfaces of level primitives as plain triangles, with no DOM and no three.js
 * geometry objects, so it runs in node (the navmesh bake, tests) as well as in the browser.
 *
 * Each prim becomes exactly the shape `physicsBuild.addPrim` gives Rapier: boxes and wedges
 * are exact, rocks are the convex hull of `rockPoints`, cylinders are a polygon that encloses
 * Rapier's round cylinder (at most 2 cm wider). Triangles wind counter-clockwise seen from
 * outside, so cross(b - a, c - a) is the outward normal (what Recast reads as "up").
 */

/** A triangle list: xyz per vertex and three vertex indices per triangle. */
export interface TriangleSoup {
  positions: number[];
  indices: number[];
}

const DEG = Math.PI / 180;

/** Box corners are numbered x + 2y + 4z with 0 for the minus side and 1 for the plus side. */
const BOX_TRIS = [1, 3, 7, 1, 7, 5, 0, 4, 6, 0, 6, 2, 2, 6, 7, 2, 7, 3, 0, 1, 5, 0, 5, 4, 4, 5, 7, 4, 7, 6, 0, 2, 3, 0, 3, 1];
/** Wedge faces over `wedgeLocalPoints`: bottom, slope, high end, two sides. */
const WEDGE_TRIS = [0, 1, 2, 0, 2, 3, 0, 5, 1, 0, 4, 5, 3, 2, 5, 3, 5, 4, 0, 3, 4, 1, 5, 2];

const tmpQ = new Quaternion();
const tmpE = new Euler();
const tmpV = new Vector3();

/** Does this prim have a collider? Mirrors `addPrim`: only `noCollide` prims are skipped. */
export function primCollides(prim: Prim): boolean {
  return !prim.noCollide;
}

/** Sides of the polygon that stands in for a round cylinder of radius r. */
export function cylinderSegments(r: number): number {
  // Enough sides that the enclosing polygon is at most 2 cm wider than the circle.
  const n = Math.ceil(Math.PI / Math.acos(r / (r + 0.02)));
  return Math.max(8, Math.min(48, n));
}

function rotation(rot: readonly number[] | undefined): Quaternion | null {
  if (!rot) return null;
  return tmpQ.setFromEuler(tmpE.set(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG));
}

/** Push a local point, rotated by q and moved to c, as a new vertex. Returns its index. */
function vertex(out: TriangleSoup, c: readonly number[], q: Quaternion | null, x: number, y: number, z: number): number {
  tmpV.set(x, y, z);
  if (q) tmpV.applyQuaternion(q);
  out.positions.push(c[0] + tmpV.x, c[1] + tmpV.y, c[2] + tmpV.z);
  return out.positions.length / 3 - 1;
}

/** Append the collider surface of one prim to `out` (nothing for `noCollide` prims). */
export function appendPrimTriangles(prim: Prim, out: TriangleSoup): void {
  if (!primCollides(prim)) return;
  const idx = out.indices;
  if (prim.kind === 'box') {
    const q = rotation(prim.rot);
    const [hx, hy, hz] = [prim.size[0] / 2, prim.size[1] / 2, prim.size[2] / 2];
    const base = out.positions.length / 3;
    for (let i = 0; i < 8; i++) vertex(out, prim.center, q, i & 1 ? hx : -hx, i & 2 ? hy : -hy, i & 4 ? hz : -hz);
    for (const t of BOX_TRIS) idx.push(base + t);
    return;
  }
  if (prim.kind === 'wedge') {
    // Same transform as addPrim: spin by rotY around Y, then move to the center.
    const r = (prim.rotY ?? 0) * DEG;
    const c = Math.cos(r);
    const s = Math.sin(r);
    const base = out.positions.length / 3;
    for (const [x, y, z] of wedgeLocalPoints(prim.size))
      out.positions.push(prim.center[0] + x * c + z * s, prim.center[1] + y, prim.center[2] - x * s + z * c);
    for (const t of WEDGE_TRIS) idx.push(base + t);
    return;
  }
  if (prim.kind === 'cylinder') {
    const q = rotation(prim.rot);
    const n = cylinderSegments(prim.radius);
    const rr = prim.radius / Math.cos(Math.PI / n);
    const hh = prim.height / 2;
    const bottom = vertex(out, prim.center, q, 0, -hh, 0);
    const top = vertex(out, prim.center, q, 0, hh, 0);
    const ring = out.positions.length / 3;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      vertex(out, prim.center, q, rr * Math.cos(a), -hh, rr * Math.sin(a));
      vertex(out, prim.center, q, rr * Math.cos(a), hh, rr * Math.sin(a));
    }
    for (let k = 0; k < n; k++) {
      const b0 = ring + k * 2;
      const t0 = b0 + 1;
      const b1 = ring + ((k + 1) % n) * 2;
      const t1 = b1 + 1;
      idx.push(b0, t0, b1, b1, t0, t1, top, t1, t0, bottom, b0, b1);
    }
    return;
  }
  // Rock: the convex hull Rapier builds from the same points.
  const pts = rockPoints(prim);
  const vs: Vector3[] = [];
  for (let i = 0; i < pts.length; i += 3) vs.push(new Vector3(pts[i], pts[i + 1], pts[i + 2]));
  const hull = new ConvexHull().setFromPoints(vs);
  for (const face of hull.faces) {
    let edge = face.edge;
    do {
      const p = edge.head().point;
      out.positions.push(p.x, p.y, p.z);
      idx.push(out.positions.length / 3 - 1);
      edge = edge.next;
    } while (edge !== face.edge);
  }
}
