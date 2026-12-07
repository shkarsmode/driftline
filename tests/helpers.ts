import { Vector3 } from 'three';
import { buildLevelPhysics } from '../src/levels/physicsBuild';
import type { LevelDef, Prim } from '../src/levels/types';
import { emptyCmd, Mover, type MoveCmd } from '../src/sim/movement/mover';
import { initPhysics, PhysicsWorld } from '../src/sim/physics';

export const DT = 1 / 120;

export async function makeWorld(prims: Prim[] = []) {
  await initPhysics();
  const phys = new PhysicsWorld(-19.05, DT);
  const level: LevelDef = {
    name: 'test',
    prims: [{ kind: 'box', center: [0, -0.5, 0], size: [400, 1, 400] }, ...prims],
    ziplines: [],
    spawn: { pos: [0, 0, 0], yaw: 0 },
  };
  buildLevelPhysics(phys, level);
  return phys;
}

export function makeMover(phys: PhysicsWorld, at = new Vector3(0, 0.05, 0), holstered = true) {
  const m = new Mover(phys);
  m.teleport(at);
  m.poseScale = holstered ? m.p.holsterScale : 1;
  // settle onto the ground
  run(m, emptyCmd(), 10);
  return m;
}

export function cmd(over: Partial<MoveCmd> = {}): MoveCmd {
  return { ...emptyCmd(), ...over };
}

/** Run `ticks` ticks with the same command (edge flags only on the first tick). */
export function run(m: Mover, c: MoveCmd, ticks: number, onTick?: (m: Mover, i: number) => void) {
  for (let i = 0; i < ticks; i++) {
    const cc = i === 0 ? c : { ...c, jump: false, crouchPressed: false, use: false };
    m.tick(cc, DT);
    onTick?.(m, i);
  }
}

export const secs = (s: number) => Math.round(s / DT);
