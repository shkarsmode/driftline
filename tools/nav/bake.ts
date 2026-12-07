/**
 * Bakes the TIDEBREAK navmesh: npm run bake:nav (see the notes at the top of src/ai/nav.ts).
 *
 * Builds the island and its structures, collects the collider triangles (buildNavGeometry),
 * voxelizes them tile by tile with Recast for the player hull, joins the tiles into one Detour
 * navmesh, flags the polygons that are not on the main walkable network, and writes
 * public/nav/tidebreak.bin (exportNavMesh) and public/nav/tidebreak.json (NavBakeMeta).
 *
 * Settings can be tried without editing this file: npm run bake:nav -- --cs=0.3 --out=some/dir
 */
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  allocCompactHeightfield,
  allocContourSet,
  allocHeightfield,
  allocPolyMesh,
  allocPolyMeshDetail,
  buildCompactHeightfield,
  buildContours,
  buildDistanceField,
  buildPolyMesh,
  buildPolyMeshDetail,
  buildRegions,
  createHeightfield,
  createNavMeshData,
  Detour,
  erodeWalkableArea,
  exportNavMesh,
  filterLedgeSpans,
  filterLowHangingWalkableObstacles,
  filterWalkableLowHeightSpans,
  FloatArray,
  freeCompactHeightfield,
  freeContourSet,
  freeHeightfield,
  freePolyMesh,
  freePolyMeshDetail,
  importNavMesh,
  init,
  IntArray,
  markWalkableTriangles,
  NavMesh,
  NavMeshCreateParams,
  NavMeshParams,
  NavMeshQuery,
  QueryFilter,
  rasterizeTriangles,
  Recast,
  RecastBuildContext,
  statusFailed,
  statusToReadableString,
  UnsignedCharArray,
} from 'recast-navigation';
import {
  buildNavGeometry,
  hashNavGeometry,
  NAV_AGENT,
  NAV_FLAG_ISLAND,
  NAV_FLAG_WALK,
  NAV_WATER_Y,
  type NavBakeMeta,
} from '../../src/ai/nav';
import { Island, POIS } from '../../src/br/island';
import { buildIslandMap } from '../../src/br/structures';

const SEED = 7;
const NAME = 'tidebreak';

/** Bake settings in meters (voxel counts are derived below). */
const SETTINGS = {
  /**
   * Voxel size across: a quarter of the hull radius, so the radius is exactly 4 voxels. Coarser
   * voxels lose the 1.3 m house stairs and the 1.4 m mezzanine stairs: Recast trims the hull
   * radius, rounded up to whole voxels, plus one ledge voxel off both sides of a stair.
   */
  cs: NAV_AGENT.radius / 4,
  /** Voxel size up: 0.56 / 3 makes the step height exactly 3 voxels. */
  ch: NAV_AGENT.climb / 3,
  /**
   * Floors are also voxelized moved this far sideways (8 directions), which closes slots of up
   * to about twice this between them: the strip of stairwell left open beside and above a stair,
   * the gap between a stair top and the slab. The 0.82 m wide hull steps over those, but at a
   * fine voxel size Recast sees a hole there and cuts the stair off.
   */
  gapClose: 0.1,
  /**
   * Only walkable triangles at least this wide (smallest altitude) count as floors for gapClose:
   * surfaces the hull can stand on. Wall tops, window sills and rails stay as they are, so they
   * do not grow an overhang that would take headroom from the floor beside them.
   */
  gapCloseMinWidth: NAV_AGENT.radius * 2,
  /** Tile edge in voxels (256 x 0.1025 = 26.24 m). */
  tileSize: 256,
  /** Longest polygon edge along the mesh border. */
  maxEdgeLen: 12,
  /** How far simplified border edges may stray from the voxel outline, in voxels. */
  maxSimplificationError: 1.3,
  /** Isolated patches smaller than this many voxels across are dropped; smaller regions merge. */
  minRegionSize: 8,
  mergeRegionSize: 20,
  maxVertsPerPoly: 6,
  /** Height detail: sample spacing and the error it may leave. */
  detailSampleDist: 3,
  detailSampleMaxError: 0.37,
};

const flag = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
for (const key of Object.keys(SETTINGS) as (keyof typeof SETTINGS)[]) {
  const v = flag(key);
  if (v !== undefined) SETTINGS[key] = Number(v);
}
const outDir = path.resolve(flag('out') ?? 'public/nav');

const t0 = performance.now();
const S = SETTINGS;
const walkableHeight = Math.ceil(NAV_AGENT.height / S.ch - 1e-6);
const walkableClimb = Math.floor(NAV_AGENT.climb / S.ch + 1e-6);
const walkableRadius = Math.ceil(NAV_AGENT.radius / S.cs - 1e-6);
const borderSize = walkableRadius + 3;
const maxEdgeLen = Math.round(S.maxEdgeLen / S.cs);

// ------------------------------------------------------------------ input
const island = new Island(SEED);
const map = buildIslandMap(island);
const prims = map.chunks.flatMap((c) => c.prims);
const geo = buildNavGeometry(island, prims);
const geometryHash = hashNavGeometry(geo);
const nVerts = geo.positions.length / 3;
const nTris = geo.indices.length / 3;
const bmin = [Infinity, Infinity, Infinity];
const bmax = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < geo.positions.length; i++) {
  bmin[i % 3] = Math.min(bmin[i % 3], geo.positions[i]);
  bmax[i % 3] = Math.max(bmax[i % 3], geo.positions[i]);
}
const tcs = S.tileSize * S.cs;
const tilesX = Math.ceil((bmax[0] - bmin[0]) / tcs);
const tilesZ = Math.ceil((bmax[2] - bmin[2]) / tcs);
console.log(
  `TIDEBREAK: ${prims.length} prims, ${nTris} triangles, ${(bmax[0] - bmin[0]).toFixed(0)} x ${(bmax[2] - bmin[2]).toFixed(0)} m, ` +
    `${tilesX} x ${tilesZ} tiles of ${tcs} m, hash ${geometryHash}`,
);

// Floors for gapClose: walkable or not is decided per tile by Recast, width here.
const wide = new Uint8Array(nTris);
for (let t = 0; t < nTris; t++) {
  const p = [0, 1, 2].map((k) => geo.indices[t * 3 + k] * 3);
  const e = (i: number, j: number) =>
    Math.hypot(
      geo.positions[p[j]] - geo.positions[p[i]],
      geo.positions[p[j] + 1] - geo.positions[p[i] + 1],
      geo.positions[p[j] + 2] - geo.positions[p[i] + 2],
    );
  const ux = geo.positions[p[1]] - geo.positions[p[0]];
  const uy = geo.positions[p[1] + 1] - geo.positions[p[0] + 1];
  const uz = geo.positions[p[1] + 2] - geo.positions[p[0] + 2];
  const vx = geo.positions[p[2]] - geo.positions[p[0]];
  const vy = geo.positions[p[2] + 1] - geo.positions[p[0] + 1];
  const vz = geo.positions[p[2] + 2] - geo.positions[p[0] + 2];
  const twiceArea = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  const longest = Math.max(e(0, 1), e(1, 2), e(2, 0));
  wide[t] = longest > 0 && twiceArea / longest >= S.gapCloseMinWidth ? 1 : 0;
}

// Triangles per tile, over the tile grown by the border Recast needs to erode across tile edges
// (and by gapClose, for walkable triangles moved in from just outside).
const pad = borderSize * S.cs;
const bucketPad = pad + S.gapClose;
const buckets: number[][] = Array.from({ length: tilesX * tilesZ }, () => []);
for (let t = 0; t < nTris; t++) {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (let k = 0; k < 3; k++) {
    const v = geo.indices[t * 3 + k] * 3;
    x0 = Math.min(x0, geo.positions[v]);
    x1 = Math.max(x1, geo.positions[v]);
    z0 = Math.min(z0, geo.positions[v + 2]);
    z1 = Math.max(z1, geo.positions[v + 2]);
  }
  const tx0 = Math.max(0, Math.floor((x0 - bucketPad - bmin[0]) / tcs));
  const tx1 = Math.min(tilesX - 1, Math.floor((x1 + bucketPad - bmin[0]) / tcs));
  const tz0 = Math.max(0, Math.floor((z0 - bucketPad - bmin[2]) / tcs));
  const tz1 = Math.min(tilesZ - 1, Math.floor((z1 + bucketPad - bmin[2]) / tcs));
  for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) buckets[tz * tilesX + tx].push(t);
}

// ------------------------------------------------------------------ recast, tile by tile
await init();
const tileBits = Math.min(14, Math.ceil(Math.log2(tilesX * tilesZ)));
const navMesh = new NavMesh();
if (
  !navMesh.initTiled(
    NavMeshParams.create({
      orig: { x: bmin[0], y: bmin[1], z: bmin[2] },
      tileWidth: tcs,
      tileHeight: tcs,
      maxTiles: 1 << tileBits,
      maxPolys: 1 << (22 - tileBits),
    }),
  )
)
  throw new Error('navmesh init failed');

const verts = new FloatArray();
verts.copy(geo.positions);
const tris = new IntArray();
const areas = new UnsignedCharArray();
// Moved copies of a tile's walkable triangles: their own vertices, 0..n-1 as indices, all walkable.
const moved = new FloatArray();
const movedTris = new IntArray();
const movedAreas = new UnsignedCharArray();
const D = Math.SQRT1_2;
const MOVES = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [D, D],
  [D, -D],
  [-D, D],
  [-D, -D],
].map(([x, z]) => [x * S.gapClose, z * S.gapClose]);
const ctx = new RecastBuildContext();
const fail = (what: string, tx: number, tz: number): never => {
  throw new Error(`tile ${tx},${tz}: ${what}\n${ctx.logs.map((l) => l.msg).join('\n')}`);
};
let tiles = 0;
let lastReport = 0;
for (let tz = 0; tz < tilesZ; tz++)
  for (let tx = 0; tx < tilesX; tx++) {
    const bucket = buckets[tz * tilesX + tx];
    if (bucket.length === 0) continue;
    ctx.resetLog();
    const tmin: [number, number, number] = [bmin[0] + tx * tcs - pad, bmin[1], bmin[2] + tz * tcs - pad];
    const tmax: [number, number, number] = [bmin[0] + (tx + 1) * tcs + pad, bmax[1], bmin[2] + (tz + 1) * tcs + pad];
    const ids = new Int32Array(bucket.length * 3);
    for (let i = 0; i < bucket.length; i++) {
      const t = bucket[i] * 3;
      ids[i * 3] = geo.indices[t];
      ids[i * 3 + 1] = geo.indices[t + 1];
      ids[i * 3 + 2] = geo.indices[t + 2];
    }
    tris.copy(ids);
    areas.resize(bucket.length);
    areas.getHeapView().fill(0);

    const size = S.tileSize + borderSize * 2;
    const hf = allocHeightfield();
    if (!createHeightfield(ctx, hf, size, size, tmin, tmax, S.cs, S.ch)) fail('heightfield', tx, tz);
    markWalkableTriangles(ctx, NAV_AGENT.maxSlope, verts, nVerts, tris, bucket.length, areas);
    const walkable: number[] = [];
    const av = areas.getHeapView();
    for (let i = 0; i < bucket.length; i++) if (av[i] === Recast.RC_WALKABLE_AREA && wide[bucket[i]]) walkable.push(bucket[i]);
    if (!rasterizeTriangles(ctx, verts, nVerts, tris, areas, bucket.length, hf, walkableClimb)) fail('rasterize', tx, tz);
    if (S.gapClose > 0 && walkable.length > 0) {
      const n = walkable.length * 3;
      const local = new Float32Array(n * 3);
      for (let i = 0; i < walkable.length; i++)
        for (let k = 0; k < 3; k++) {
          const v = geo.indices[walkable[i] * 3 + k] * 3;
          local.set(geo.positions.subarray(v, v + 3), (i * 3 + k) * 3);
        }
      if (movedTris.size < n) {
        movedTris.copy(Int32Array.from({ length: n }, (_, i) => i));
        movedAreas.copy(new Uint8Array(n).fill(Recast.RC_WALKABLE_AREA));
      }
      const shifted = new Float32Array(local.length);
      for (const [dx, dz] of MOVES) {
        for (let i = 0; i < local.length; i += 3) {
          shifted[i] = local[i] + dx;
          shifted[i + 1] = local[i + 1];
          shifted[i + 2] = local[i + 2] + dz;
        }
        moved.copy(shifted);
        if (!rasterizeTriangles(ctx, moved, n, movedTris, movedAreas, walkable.length, hf, walkableClimb))
          fail('rasterize moved', tx, tz);
      }
    }
    filterLowHangingWalkableObstacles(ctx, walkableClimb, hf);
    filterLedgeSpans(ctx, walkableHeight, walkableClimb, hf);
    filterWalkableLowHeightSpans(ctx, walkableHeight, hf);
    const chf = allocCompactHeightfield();
    if (!buildCompactHeightfield(ctx, walkableHeight, walkableClimb, hf, chf)) fail('compact heightfield', tx, tz);
    freeHeightfield(hf);
    if (!erodeWalkableArea(ctx, walkableRadius, chf)) fail('erode', tx, tz);
    if (!buildDistanceField(ctx, chf)) fail('distance field', tx, tz);
    if (!buildRegions(ctx, chf, borderSize, S.minRegionSize ** 2, S.mergeRegionSize ** 2)) fail('regions', tx, tz);
    const cset = allocContourSet();
    if (!buildContours(ctx, chf, S.maxSimplificationError, maxEdgeLen, cset, Recast.RC_CONTOUR_TESS_WALL_EDGES))
      fail('contours', tx, tz);
    const pmesh = allocPolyMesh();
    if (!buildPolyMesh(ctx, cset, S.maxVertsPerPoly, pmesh)) fail('poly mesh', tx, tz);
    freeContourSet(cset);
    const dmesh = allocPolyMeshDetail();
    if (!buildPolyMeshDetail(ctx, pmesh, chf, S.detailSampleDist, S.detailSampleMaxError, dmesh)) fail('detail mesh', tx, tz);
    freeCompactHeightfield(chf);
    if (pmesh.npolys() > 0) {
      for (let i = 0; i < pmesh.npolys(); i++) {
        pmesh.setAreas(i, 0);
        pmesh.setFlags(i, NAV_FLAG_WALK);
      }
      const params = new NavMeshCreateParams();
      params.setPolyMeshCreateParams(pmesh);
      params.setPolyMeshDetailCreateParams(dmesh);
      params.setWalkableHeight(walkableHeight * S.ch);
      params.setWalkableRadius(walkableRadius * S.cs);
      params.setWalkableClimb(walkableClimb * S.ch);
      params.setCellSize(S.cs);
      params.setCellHeight(S.ch);
      params.setBuildBvTree(true);
      params.setTileX(tx);
      params.setTileY(tz);
      params.setTileLayer(0);
      const { success, navMeshData } = createNavMeshData(params);
      params.destroy();
      if (!success) fail('detour tile data', tx, tz);
      const added = navMesh.addTile(navMeshData, Detour.DT_TILE_FREE_DATA, 0);
      if (statusFailed(added.status)) fail(`add tile: ${statusToReadableString(added.status)}`, tx, tz);
      tiles++;
    }
    freePolyMesh(pmesh);
    freePolyMeshDetail(dmesh);
    const done = (tz * tilesX + tx + 1) / (tilesX * tilesZ);
    if (done - lastReport >= 0.1) {
      lastReport = done;
      console.log(`  ${Math.round(done * 100)}%  ${tiles} tiles  ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    }
  }
for (const a of [verts, tris, areas, moved, movedTris, movedAreas]) a.destroy();

// ------------------------------------------------------------------ main network vs islands
// Polygons linked to each other form components; the biggest by area is the network you can
// walk around the island on. Everything else (roofs of cars and containers, zipline-only decks,
// the inside of closed boxes) is flagged NAV_FLAG_ISLAND so queries skip it.
interface PolyInfo {
  ref: number;
  area: number;
  links: number[];
}
const polys: PolyInfo[] = [];
const index = new Map<number, number>();
for (let ti = 0; ti < navMesh.getMaxTiles(); ti++) {
  const tile = navMesh.getTile(ti);
  const header = tile?.header();
  if (!tile || !header) continue;
  const base = navMesh.getPolyRefBase(tile);
  for (let i = 0; i < header.polyCount(); i++) {
    const poly = tile.polys(i);
    const links: number[] = [];
    for (let l = poly.firstLink(); l !== Detour.DT_NULL_LINK; l = tile.links(l).next()) {
      const r = tile.links(l).ref();
      if (r) links.push(r);
    }
    let area = 0;
    const nv = poly.vertCount();
    for (let k = 0; k < nv; k++) {
      const a = poly.verts(k) * 3;
      const b = poly.verts((k + 1) % nv) * 3;
      area += tile.verts(a) * tile.verts(b + 2) - tile.verts(b) * tile.verts(a + 2);
    }
    index.set(base | i, polys.length);
    polys.push({ ref: base | i, area: Math.abs(area) / 2, links });
  }
}
const comp = new Int32Array(polys.length).fill(-1);
const compArea: number[] = [];
for (let s = 0; s < polys.length; s++) {
  if (comp[s] >= 0) continue;
  const id = compArea.length;
  compArea.push(0);
  const stack = [s];
  comp[s] = id;
  while (stack.length) {
    const p = polys[stack.pop()!];
    compArea[id] += p.area;
    for (const r of p.links) {
      const j = index.get(r);
      if (j !== undefined && comp[j] < 0) {
        comp[j] = id;
        stack.push(j);
      }
    }
  }
}
const main = compArea.indexOf(Math.max(...compArea));
let walkPolys = 0;
for (let i = 0; i < polys.length; i++) {
  if (comp[i] === main) walkPolys++;
  else navMesh.setPolyFlags(polys[i].ref, NAV_FLAG_ISLAND);
}

// ------------------------------------------------------------------ report what is reachable
// A loot spot counts when a bot on the main network gets within pickup reach (3.2 m, Match.reach).
const REACH = 3;
const walkFilter = new QueryFilter();
walkFilter.includeFlags = NAV_FLAG_WALK;
const walkQuery = new NavMeshQuery(navMesh, { defaultQueryFilter: walkFilter });
const reachable = (x: number, y: number, z: number) => {
  const r = walkQuery.findNearestPoly({ x, y, z }, { halfExtents: { x: REACH, y: REACH, z: REACH } });
  if (!r.success || !r.nearestRef) return false;
  return Math.hypot(r.nearestPoint.x - x, r.nearestPoint.y - y, r.nearestPoint.z - z) <= REACH;
};
let lootInReach = 0;
for (const p of POIS) {
  const a = Math.atan2(-p.z, -p.x);
  const sx = p.x + Math.cos(a) * (p.r + 8);
  const sz = p.z + Math.sin(a) * (p.r + 8);
  const lootHere = map.loot.filter((l) => Math.hypot(l.pos[0] - p.x, l.pos[2] - p.z) < p.r + 20);
  const out = lootHere.filter((l) => !reachable(...l.pos));
  const base = p.pad ?? island.heightAt(p.x, p.z);
  console.log(
    `  ${p.name.padEnd(14)} ${reachable(sx, island.heightAt(sx, sz), sz) ? 'on the network' : 'NOT on the network'}, ` +
      `loot in reach ${lootHere.length - out.length}/${lootHere.length}` +
      (out.length ? ` (not: ${out.map((l) => `${(l.pos[1] - base).toFixed(1)} m up`).join(', ')})` : ''),
  );
}
for (const l of map.loot) if (reachable(...l.pos)) lootInReach++;
walkQuery.destroy();

// ------------------------------------------------------------------ write
const bin = exportNavMesh(navMesh);
const check = importNavMesh(bin).navMesh;
let reloaded = 0;
for (let ti = 0; ti < check.getMaxTiles(); ti++) reloaded += check.getTile(ti)?.header()?.polyCount() ?? 0;
if (reloaded !== polys.length) throw new Error(`export round trip lost polygons: ${reloaded} of ${polys.length}`);
check.destroy();
navMesh.destroy();

const bakeSeconds = Math.round((performance.now() - t0) / 100) / 10;
const meta: NavBakeMeta = {
  map: 'TIDEBREAK',
  seed: SEED,
  geometryHash,
  geometry: { vertices: nVerts, triangles: nTris },
  params: {
    agentRadius: NAV_AGENT.radius,
    agentHeight: NAV_AGENT.height,
    agentClimb: NAV_AGENT.climb,
    agentMaxSlope: NAV_AGENT.maxSlope,
    waterY: NAV_WATER_Y,
    cellSize: Math.round(S.cs * 1e5) / 1e5,
    cellHeight: Math.round(S.ch * 1e5) / 1e5,
    gapClose: S.gapClose,
    gapCloseMinWidth: S.gapCloseMinWidth,
    walkableRadiusVx: walkableRadius,
    walkableHeightVx: walkableHeight,
    walkableClimbVx: walkableClimb,
    tileSizeVx: S.tileSize,
    borderSizeVx: borderSize,
    maxEdgeLenVx: maxEdgeLen,
    maxSimplificationError: S.maxSimplificationError,
    minRegionArea: S.minRegionSize ** 2,
    mergeRegionArea: S.mergeRegionSize ** 2,
    maxVertsPerPoly: S.maxVertsPerPoly,
    detailSampleDist: S.detailSampleDist,
    detailSampleMaxError: S.detailSampleMaxError,
  },
  tiles,
  polygons: { total: polys.length, walk: walkPolys, island: polys.length - walkPolys },
  walkArea: Math.round(compArea[main]),
  bytes: bin.byteLength,
  bakeSeconds,
  recastNavigation: '0.44.0',
};
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, `${NAME}.bin`), bin);
fs.writeFileSync(path.join(outDir, `${NAME}.json`), JSON.stringify(meta, null, 2) + '\n');
console.log(
  `${tiles} tiles, ${polys.length} polygons (${walkPolys} on the main network, ${compArea.length - 1} islands), ` +
    `${(meta.walkArea / 1e6).toFixed(3)} km2 walkable, loot in reach ${lootInReach}/${map.loot.length}, ` +
    `${(bin.byteLength / 1048576).toFixed(2)} MB, ${bakeSeconds} s -> ${path.relative(process.cwd(), outDir)}`,
);
