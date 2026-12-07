/**
 * Bot navigation on TIDEBREAK: path and spatial queries on a Recast/Detour navigation mesh
 * (recast-navigation-js, WebAssembly) that is baked offline and shipped as a file.
 *
 * WHY A BAKED FILE
 * Building a tiled navmesh for the 1100 m island with every building in it takes tens of seconds
 * of WASM work and a lot of memory; loading the baked file takes milliseconds. The bake reads
 * exactly the geometry the physics colliders are made of (the terrain heightfield split like
 * Rapier's, every colliding prim shaped like its collider, see `buildNavGeometry`), so bots walk
 * where players walk, with the player hull: radius 0.41 m, height 1.83 m, step 0.56 m, slopes up
 * to 45.6 degrees. Ground below y = -0.4 is deep water and is left out.
 *
 * HOW TO RE-BAKE
 * Run this whenever the island, its structures or the bake settings change (src/br/island.ts,
 * src/br/structures.ts, src/levels/types.ts, src/levels/primTriangles.ts, tools/nav/bake.ts):
 *
 *   npm run bake:nav
 *
 * It writes public/nav/tidebreak.bin (the Detour navmesh) and public/nav/tidebreak.json (bake
 * settings, tile and polygon counts, bake time and `geometryHash`). tests/nav.test.ts fails while
 * that hash differs from `navGeometryHash` of the current island, and the game can make the same
 * check at runtime to warn about a stale file:
 *
 *   const meta: NavBakeMeta = await (await fetch('/nav/tidebreak.json')).json();
 *   if (meta.geometryHash !== navGeometryHash(world.island, world.level.prims)) console.warn('navmesh is stale: npm run bake:nav');
 *
 * WHAT IS ON THE MESH
 * Polygons of the island's main walkable network carry NAV_FLAG_WALK. Walkable patches that
 * cannot be reached on foot from it (container and car roofs, tower and turbine decks you reach
 * by zipline, the inside of closed boxes) carry NAV_FLAG_ISLAND and are ignored by every query
 * here, so any two points these queries return are connected. Ziplines, jumps, drops and mantles
 * are not off-mesh links yet: paths only use walking.
 */
import { Vector3 } from 'three';
import {
  Detour,
  importNavMesh,
  init as initRecast,
  type NavMesh,
  NavMeshQuery,
  QueryFilter,
  Raw,
  type RawModule,
  statusSucceed,
} from 'recast-navigation';
import { CELL, CELLS, type Island, SIZE } from '../br/island';
import { appendPrimTriangles, type TriangleSoup } from '../levels/primTriangles';
import type { Prim } from '../levels/types';

/** The hull bots are baked for: the player's (src/sim/movement/params.ts, docs/RESEARCH.md 2.1). */
export const NAV_AGENT = { radius: 0.41, height: 1.83, climb: 0.56, maxSlope: 45.6 } as const;
/** Walkable surface below this height is deep water. */
export const NAV_WATER_Y = -0.4;
/** Poly flags: the main walkable network, and patches not reachable on foot from it. */
export const NAV_FLAG_WALK = 1;
export const NAV_FLAG_ISLAND = 2;

/** Shape of public/nav/tidebreak.json. */
export interface NavBakeMeta {
  map: string;
  seed: number;
  geometryHash: string;
  geometry: { vertices: number; triangles: number };
  params: Record<string, number>;
  tiles: number;
  polygons: { total: number; walk: number; island: number };
  walkArea: number;
  bytes: number;
  bakeSeconds: number;
  recastNavigation: string;
}

// ------------------------------------------------------------------ input geometry and hash

/** Triangles fed to Recast: positions xyz, three vertex indices per triangle. */
export interface NavGeometry {
  positions: Float32Array;
  indices: Uint32Array;
}

/**
 * Everything bots can collide with or stand on: the terrain heightfield (same vertices and the
 * same (x1, z0) to (x0, z1) cell split as the physics heightfield) and the collider of every prim,
 * with all of it below NAV_WATER_Y cut away. Pass the prims of every chunk (`level.prims`).
 */
export function buildNavGeometry(island: Island, prims: readonly Prim[]): NavGeometry {
  const soup: TriangleSoup = { positions: [], indices: [] };
  const n = island.n;
  for (let iz = 0; iz < n; iz++)
    for (let ix = 0; ix < n; ix++) soup.positions.push(-SIZE / 2 + ix * CELL, island.heights[iz * n + ix], -SIZE / 2 + iz * CELL);
  for (let iz = 0; iz < CELLS; iz++)
    for (let ix = 0; ix < CELLS; ix++) {
      const a = iz * n + ix;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      soup.indices.push(a, c, b, b, c, d);
    }
  for (const p of prims) appendPrimTriangles(p, soup);
  return clipBelow(soup, NAV_WATER_Y);
}

/** Keep only the part of every triangle at or above `minY`, winding kept, unused vertices dropped. */
function clipBelow(soup: TriangleSoup, minY: number): NavGeometry {
  const src = soup.positions;
  const tris = soup.indices;
  const pos: number[] = [];
  const idx: number[] = [];
  const remap = new Int32Array(src.length / 3).fill(-1);
  const keep = (i: number) => {
    if (remap[i] < 0) {
      remap[i] = pos.length / 3;
      pos.push(src[i * 3], src[i * 3 + 1], src[i * 3 + 2]);
    }
    return remap[i];
  };
  const cut = (i: number, j: number) => {
    // Always from the lower index, so both triangles on an edge get the same point.
    const a = Math.min(i, j);
    const b = Math.max(i, j);
    const t = (minY - src[a * 3 + 1]) / (src[b * 3 + 1] - src[a * 3 + 1]);
    pos.push(src[a * 3] + (src[b * 3] - src[a * 3]) * t, minY, src[a * 3 + 2] + (src[b * 3 + 2] - src[a * 3 + 2]) * t);
    return pos.length / 3 - 1;
  };
  const poly: number[] = [];
  for (let t = 0; t < tris.length; t += 3) {
    const v0 = tris[t];
    const v1 = tris[t + 1];
    const v2 = tris[t + 2];
    const in0 = src[v0 * 3 + 1] >= minY;
    const in1 = src[v1 * 3 + 1] >= minY;
    const in2 = src[v2 * 3 + 1] >= minY;
    if (in0 && in1 && in2) {
      idx.push(keep(v0), keep(v1), keep(v2));
      continue;
    }
    if (!in0 && !in1 && !in2) continue;
    poly.length = 0;
    for (let k = 0; k < 3; k++) {
      const i = tris[t + k];
      const j = tris[t + ((k + 1) % 3)];
      const ii = src[i * 3 + 1] >= minY;
      if (ii) poly.push(keep(i));
      if (ii !== src[j * 3 + 1] >= minY) poly.push(cut(i, j));
    }
    for (let k = 1; k + 1 < poly.length; k++) idx.push(poly[0], poly[k], poly[k + 1]);
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

function mix(h: number, k: number): number {
  k = Math.imul(k, 0xcc9e2d51);
  k = (k << 15) | (k >>> 17);
  h ^= Math.imul(k, 0x1b873593);
  h = (h << 13) | (h >>> 19);
  return (Math.imul(h, 5) + 0xe6546b64) | 0;
}

function finish(h: number): string {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * 64-bit fingerprint of the navmesh input: positions rounded to centimeters (so the last-bit
 * differences between browsers' Math.sin never matter) and the triangle indices.
 */
export function hashNavGeometry(g: NavGeometry): string {
  let h1 = 0x2f0b3c1d ^ g.positions.length;
  let h2 = 0x61c88647 ^ g.indices.length;
  for (let i = 0; i < g.positions.length; i++) {
    const w = Math.round(g.positions[i] * 100) | 0;
    h1 = mix(h1, w);
    h2 = mix(h2, w ^ 0x9e3779b9);
  }
  for (let i = 0; i < g.indices.length; i++) {
    h1 = mix(h1, g.indices[i]);
    h2 = mix(h2, g.indices[i] ^ 0x9e3779b9);
  }
  return finish(h1 ^ g.indices.length) + finish(h2 ^ g.positions.length);
}

/** The geometry hash the bake stores in tidebreak.json, computed from the island in hand. */
export function navGeometryHash(island: Island, prims: readonly Prim[]): string {
  return hashNavGeometry(buildNavGeometry(island, prims));
}

// ------------------------------------------------------------------ queries

/** Largest polygon corridor and number of corners a path may have. */
const MAX_PATH_POLYS = 4096;
const MAX_CORNERS = 1024;
/** A* node pool: enough to cross the whole island through the towns. */
const MAX_NODES = 32768;
/** How far a position may be from the mesh to snap onto it (half extents, meters). */
const SNAP = new Vector3(1.5, 2.5, 1.5);
/** Random points: how far a sampled spot may move sideways when snapped onto the mesh. */
const RANDOM_SNAP_XZ = 1;
const RANDOM_TRIES = 16;
/** walkableLine: polygons a ray may visit, how short of the end a grazing ray may stop, and how
 * far the floor where it ends may be from the end's own (floors are at least 1.83 m apart). */
const MAX_RAY_POLYS = 1024;
const LINE_SLACK = 0.05;
const LEVEL_SLACK = 1;

let recastReady: Promise<void> | undefined;

export class Nav {
  readonly query: NavMeshQuery;
  /** Only the main walkable network (NAV_FLAG_WALK). */
  readonly filter: QueryFilter;
  private readonly q: RawModule.NavMeshQuery;
  // Reused input arrays and WASM-side outputs: a query allocates nothing but its result.
  private readonly a = [0, 0, 0];
  private readonly b = [0, 0, 0];
  private readonly ext = [0, 0, 0];
  private readonly ref = new Raw.UnsignedIntRef();
  private readonly pt = new Raw.Vec3();
  private readonly over = new Raw.BoolRef();
  private readonly polys = new Raw.UnsignedIntArray();
  private readonly corners = new Raw.FloatArray();
  private readonly cornerFlags = new Raw.UnsignedCharArray();
  private readonly cornerRefs = new Raw.UnsignedIntArray();
  private readonly count = new Raw.IntRef();
  private readonly hit = new Raw.Module.dtRaycastHit();
  private readonly rayPolys = new Raw.UnsignedIntArray();
  private readonly rayPath: boolean;

  private constructor(readonly navMesh: NavMesh) {
    this.filter = new QueryFilter();
    this.filter.includeFlags = NAV_FLAG_WALK;
    this.filter.excludeFlags = 0;
    this.query = new NavMeshQuery(navMesh, { maxNodes: MAX_NODES, defaultQueryFilter: this.filter });
    this.q = this.query.raw;
    this.polys.resize(MAX_PATH_POLYS);
    this.corners.resize(MAX_CORNERS * 3);
    this.cornerFlags.resize(MAX_CORNERS);
    this.cornerRefs.resize(MAX_CORNERS);
    this.rayPath = attachRayPath(this.hit, this.rayPolys, MAX_RAY_POLYS);
  }

  /** Load a baked navmesh: a URL in the browser (fetched), or the file's bytes (node, tests). */
  static async load(source: string | Uint8Array): Promise<Nav> {
    let bytes: Uint8Array;
    if (typeof source === 'string') {
      const res = await fetch(source);
      if (!res.ok) throw new Error(`navmesh ${source}: HTTP ${res.status}`);
      bytes = new Uint8Array(await res.arrayBuffer());
    } else bytes = source;
    // exportNavMesh writes a "MSET" header (little-endian int) before the tiles.
    if (bytes.byteLength < 16 || new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true) !== 0x4d534554)
      throw new Error('not a Detour navmesh export (run npm run bake:nav)');
    // One WASM instance for every load, even concurrent ones.
    await (recastReady ??= initRecast());
    const { navMesh } = importNavMesh(bytes);
    return new Nav(navMesh);
  }

  /** Snap (x, y, z) onto the main network within half extents. Leaves the point in `this.pt`. */
  private nearest(x: number, y: number, z: number, ex: number, ey: number, ez: number): number {
    const a = this.a;
    a[0] = x;
    a[1] = y;
    a[2] = z;
    const e = this.ext;
    e[0] = ex;
    e[1] = ey;
    e[2] = ez;
    const st = this.q.findNearestPoly(a, e, this.filter.raw, this.ref, this.pt, this.over);
    return statusSucceed(st) ? this.ref.value : 0;
  }

  /**
   * Straight path (string-pulled corners) from `from` to `to`, both snapped onto the mesh within
   * 1.5 m sideways and 2.5 m up or down. The first corner is the snapped start, the last the
   * snapped end. Null when either end is off the mesh or the end cannot be reached on foot.
   */
  findPath(from: Vector3, to: Vector3): Vector3[] | null {
    const startRef = this.nearest(from.x, from.y, from.z, SNAP.x, SNAP.y, SNAP.z);
    if (!startRef) return null;
    const s = this.b;
    s[0] = this.pt.x;
    s[1] = this.pt.y;
    s[2] = this.pt.z;
    const endRef = this.nearest(to.x, to.y, to.z, SNAP.x, SNAP.y, SNAP.z);
    if (!endRef) return null;
    // `a` holds `to`; overwrite it with the snapped end.
    const e = this.a;
    e[0] = this.pt.x;
    e[1] = this.pt.y;
    e[2] = this.pt.z;
    this.polys.resize(MAX_PATH_POLYS);
    let st = this.q.findPath(startRef, endRef, s, e, this.filter.raw, this.polys, MAX_PATH_POLYS);
    const n = this.polys.size;
    // A partial result ends at the polygon nearest the goal: the goal itself was not reached.
    if (!statusSucceed(st) || st & Detour.DT_PARTIAL_RESULT || n === 0 || this.polys.get(n - 1) !== endRef) return null;
    st = this.q.findStraightPath(s, e, this.polys, this.corners, this.cornerFlags, this.cornerRefs, this.count, MAX_CORNERS, 0);
    if (!statusSucceed(st)) return null;
    const m = this.count.value;
    const out: Vector3[] = new Array(m);
    for (let i = 0; i < m; i++)
      out[i] = new Vector3(this.corners.get(i * 3), this.corners.get(i * 3 + 1), this.corners.get(i * 3 + 2));
    return out;
  }

  /** Closest point on the main network within half extents of `p` (default 1.5, 2.5, 1.5). */
  closest(p: Vector3, out: Vector3, halfExtents: Vector3 = SNAP): boolean {
    if (!this.nearest(p.x, p.y, p.z, halfExtents.x, halfExtents.y, halfExtents.z)) return false;
    out.set(this.pt.x, this.pt.y, this.pt.z);
    return true;
  }

  /**
   * A random point on the main network within `radius` (horizontally) of `center`, drawn with
   * the caller's `rand` (0..1) so seeded bots stay deterministic: a uniform spot in the disc is
   * snapped onto the nearest polygon at most 1 m sideways (any height near center.y), up to 16
   * tries. Every point it returns is reachable from every other point the queries return.
   */
  randomPointNear(center: Vector3, radius: number, rand: () => number, out: Vector3): boolean {
    const ey = Math.max(4, radius);
    for (let i = 0; i < RANDOM_TRIES; i++) {
      const ang = rand() * Math.PI * 2;
      const r = radius * Math.sqrt(rand());
      const x = center.x + Math.cos(ang) * r;
      const z = center.z + Math.sin(ang) * r;
      if (!this.nearest(x, center.y, z, RANDOM_SNAP_XZ, ey, RANDOM_SNAP_XZ)) continue;
      const dx = this.pt.x - center.x;
      const dz = this.pt.z - center.z;
      if (dx * dx + dz * dz > radius * radius) continue;
      out.set(this.pt.x, this.pt.y, this.pt.z);
      return true;
    }
    return false;
  }

  /**
   * Can a bot walk in a straight line from `from` to `to` (both snapped like findPath)? A navmesh
   * raycast from the start toward the end that crosses no wall or mesh edge before it gets into
   * the end's polygon (or within 5 cm of the end), and on the end's floor: Detour's raycast is
   * 2D, so the line does not count when it only gets under or over the end, on another floor.
   */
  walkableLine(from: Vector3, to: Vector3): boolean {
    const startRef = this.nearest(from.x, from.y, from.z, SNAP.x, SNAP.y, SNAP.z);
    if (!startRef) return false;
    const s = this.b;
    s[0] = this.pt.x;
    s[1] = this.pt.y;
    s[2] = this.pt.z;
    const endRef = this.nearest(to.x, to.y, to.z, SNAP.x, SNAP.y, SNAP.z);
    if (!endRef) return false;
    const e = this.a;
    e[0] = this.pt.x;
    e[1] = this.pt.y;
    e[2] = this.pt.z;
    const hit = this.hit;
    if (!statusSucceed(this.q.raycast(startRef, s, e, this.filter.raw, 0, hit, 0))) return false;
    const n = hit.pathCount;
    const last = this.rayPath && n > 0 && n < MAX_RAY_POLYS ? this.rayPolys.get(n - 1) : 0;
    // Polygons are convex: once in the end's polygon the rest of the line is clear. (A hit there
    // is a ray running along one of its edges, where rounding can find a crossing.)
    if (last === endRef) return true;
    // t is FLT_MAX when the ray got to the end without hitting an edge.
    if (hit.t < 1 && (1 - hit.t) * Math.hypot(e[0] - s[0], e[2] - s[2]) > LINE_SLACK) return false;
    if (!last) return true;
    // At the end's spot in another polygon: a neighbor sharing the edge the end is on, or the
    // same spot on another floor.
    if (!statusSucceed(this.q.closestPointOnPoly(last, e, this.pt, this.over))) return false;
    return Math.abs(this.pt.y - e[1]) < LEVEL_SLACK;
  }

  /** Free the WASM-side mesh, query, filter and buffers. */
  dispose() {
    for (const o of [
      this.ref,
      this.pt,
      this.over,
      this.polys,
      this.corners,
      this.cornerFlags,
      this.cornerRefs,
      this.count,
      this.hit,
      this.rayPolys,
    ])
      Raw.destroy(o);
    this.query.destroy();
    Raw.destroy(this.filter.raw);
    this.navMesh.destroy();
  }
}

/**
 * Give a raycast hit a buffer for the polygons the ray visits (the last one is where it ended).
 * The bindings have no setter for dtRaycastHit's `path` pointer, so it is written into the struct
 * (wasm32: t, hitNormal[3], hitEdgeIndex, path, pathCount, maxPath, pathCost) once the fields
 * around it are confirmed where that layout puts them. False if they are not.
 */
function attachRayPath(hit: RawModule.dtRaycastHit, buffer: RawModule.UnsignedIntArray, max: number): boolean {
  const ptr = (hit as unknown as { ptr?: number }).ptr;
  if (!ptr) return false;
  hit.hitEdgeIndex = 0x1234;
  hit.pathCount = 0x2345;
  const heap = Raw.Module.HEAP32;
  if (heap[(ptr + 16) >> 2] !== 0x1234 || heap[(ptr + 24) >> 2] !== 0x2345) return false;
  buffer.resize(max);
  Raw.Module.HEAPU32[(ptr + 20) >> 2] = buffer.getDataPointer();
  hit.maxPath = max;
  return true;
}
