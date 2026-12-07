import { Group, Vector3 } from 'three';
import { addPrim } from '../levels/physicsBuild';
import type { LevelDef, V3 } from '../levels/types';
import { buildLevelMeshes } from '../render/levelMeshes';
import { buildTerrain } from '../render/terrain';
import type { PhysicsWorld } from '../sim/physics';
import { CELLS, Island, POIS, SIZE } from './island';
import { buildIslandMap, type IslandMap } from './structures';

export interface IslandWorld {
  island: Island;
  map: IslandMap;
  /** The whole island as a level definition (prims of every chunk, ziplines, stations). */
  level: LevelDef;
  /** Terrain, water and one merged mesh group per chunk. */
  meshes: Group;
}

/** Generate TIDEBREAK and its meshes. Physics is added separately with `addIslandPhysics`. */
export function makeIslandWorld(seed = 7): IslandWorld {
  const island = new Island(seed);
  const map = buildIslandMap(island);
  const prims = map.chunks.flatMap((c) => c.prims);
  const stations = POIS.map((p) => {
    // Stand on the inland side of the pad, looking toward its middle.
    const a = Math.atan2(-p.z, -p.x);
    const sx = p.x + Math.cos(a) * (p.r + 8);
    const sz = p.z + Math.sin(a) * (p.r + 8);
    const yaw = Math.atan2(-(p.x - sx), -(p.z - sz));
    return { name: p.name, pos: [sx, island.heightAt(sx, sz) + 0.4, sz] as V3, yaw: (yaw * 180) / Math.PI };
  });
  const level: LevelDef = {
    name: 'TIDEBREAK',
    prims,
    ziplines: map.ziplines,
    spawn: { pos: stations[0].pos, yaw: stations[0].yaw },
    stations,
  };
  const meshes = new Group();
  meshes.name = 'island';
  meshes.add(buildTerrain(island));
  for (const c of map.chunks) {
    const g = buildLevelMeshes({ name: c.name, prims: c.prims, ziplines: [], spawn: { pos: [0, 0, 0], yaw: 0 }, style: 'world' });
    meshes.add(g);
  }
  return { island, map, level, meshes };
}

/** Terrain heightfield plus every structure collider. */
export function addIslandPhysics(phys: PhysicsWorld, world: IslandWorld) {
  phys.addHeightfield(CELLS, CELLS, world.island.rapierHeights(), new Vector3(SIZE, 1, SIZE), new Vector3(0, 0, 0), {
    surface: 'grass',
    grapple: true,
  });
  for (const p of world.level.prims) addPrim(phys, p);
  phys.step();
}
