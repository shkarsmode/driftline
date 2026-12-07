import { Euler, Quaternion, Vector3 } from 'three';
import { DEG } from '../core/math';
import type { PhysicsWorld } from '../sim/physics';
import { rockPoints, wedgeLocalPoints, type LevelDef, type Prim } from './types';

/** Create colliders for every level primitive. Shared by the game and the headless tests. */
export function buildLevelPhysics(phys: PhysicsWorld, level: LevelDef) {
  for (const prim of level.prims) addPrim(phys, prim);
  // Make freshly added static colliders visible to scene queries.
  phys.step();
}

export function addPrim(phys: PhysicsWorld, prim: Prim) {
  if (prim.noCollide) return;
  const info = { surface: prim.surface ?? 'concrete', grapple: prim.grapple ?? true, tag: prim.tag };
  if (prim.kind === 'box') {
    const q = new Quaternion();
    if (prim.rot) q.setFromEuler(new Euler(prim.rot[0] * DEG, prim.rot[1] * DEG, prim.rot[2] * DEG));
    return phys.addBox(
      new Vector3(...prim.center),
      new Vector3(prim.size[0] / 2, prim.size[1] / 2, prim.size[2] / 2),
      prim.rot ? q : undefined,
      info,
    );
  }
  if (prim.kind === 'wedge') {
    const pts = wedgeLocalPoints(prim.size);
    const rot = (prim.rotY ?? 0) * DEG;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const arr = new Float32Array(pts.length * 3);
    pts.forEach(([x, y, z], i) => {
      arr[i * 3] = prim.center[0] + x * c + z * s;
      arr[i * 3 + 1] = prim.center[1] + y;
      arr[i * 3 + 2] = prim.center[2] - x * s + z * c;
    });
    return phys.addConvexHull(arr, info);
  }
  if (prim.kind === 'rock') {
    return phys.addConvexHull(new Float32Array(rockPoints(prim)), { ...info, surface: prim.surface ?? 'rock' });
  }
  if (prim.kind === 'cylinder') {
    const q = new Quaternion();
    if (prim.rot) q.setFromEuler(new Euler(prim.rot[0] * DEG, prim.rot[1] * DEG, prim.rot[2] * DEG));
    return phys.addCylinder(new Vector3(...prim.center), prim.height / 2, prim.radius, prim.rot ? q : undefined, info);
  }
  return undefined;
}
