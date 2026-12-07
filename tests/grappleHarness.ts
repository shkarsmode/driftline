import { Vector3 } from 'three';
import type { Prim } from '../src/levels/types';
import { Grapple, type GrappleEvent } from '../src/sim/abilities/grapple';
import { GRAPPLE, type GrappleParams } from '../src/sim/abilities/grappleParams';
import { emptyCmd, type MoveCmd, type Mover } from '../src/sim/movement/mover';
import type { PhysicsWorld } from '../src/sim/physics';
import { cmd, DT, makeMover, makeWorld } from './helpers';

export interface TrajSample {
  t: number;
  x: number;
  y: number;
  z: number;
  speed: number;
  hs: number;
  state: string;
  hook: string;
}

export interface GrappleRun {
  samples: TrajSample[];
  /** Simulation time when the hook was fired (after any run-up). */
  fireT: number;
  events: { t: number; e: GrappleEvent }[];
  attachT: number | null;
  releaseT: number | null;
  releaseReason: string | null;
  releaseSpeed: number;
  peakSpeed: number;
  m: Mover;
  g: Grapple;
}

export interface Scenario {
  name: string;
  /** One line for the report. */
  about: string;
  prims: Prim[];
  start: [number, number, number];
  yaw: number;
  /** Point to aim at when firing. */
  aim: [number, number, number];
  /** Run-up before firing (sprint forward for this long). */
  runUp?: number;
  /** Seconds after firing to press jump (slingshot / jump release). */
  jumpAt?: number;
  /** Hold forward during the grapple. */
  holdForward?: boolean;
  duration: number;
}

export function eyeOf(m: Mover, out = new Vector3()) {
  return out.copy(m.pos).setY(m.pos.y + m.eyeHeight);
}

export async function setup(prims: Prim[], start: [number, number, number], params: Partial<GrappleParams> = {}) {
  const phys: PhysicsWorld = await makeWorld(prims);
  const m = makeMover(phys, new Vector3(...start));
  const g = new Grapple(phys, m, { ...GRAPPLE, ...params });
  return { phys, m, g };
}

/** Run one scripted grapple and record every tick. */
export async function runScenario(s: Scenario, params: Partial<GrappleParams> = {}): Promise<GrappleRun> {
  const { m, g } = await setup(s.prims, s.start, params);
  const samples: TrajSample[] = [];
  const events: { t: number; e: GrappleEvent }[] = [];
  const eye = new Vector3();
  const base: MoveCmd = { ...emptyCmd(), yaw: s.yaw };
  let t = 0;
  const record = () => {
    samples.push({
      t: +t.toFixed(4),
      x: m.pos.x,
      y: m.pos.y,
      z: m.pos.z,
      speed: m.vel.length(),
      hs: m.hSpeed(),
      state: m.state,
      hook: g.state,
    });
  };
  const step = (c: MoveCmd) => {
    m.tick(c, DT);
    g.tick(DT, eyeOf(m, eye));
    for (const e of g.events) events.push({ t, e });
    g.events.length = 0;
    t += DT;
    record();
  };
  // Run-up
  const runTicks = Math.round((s.runUp ?? 0) / DT);
  for (let i = 0; i < runTicks; i++) step({ ...base, fwd: 1, sprint: true });
  // Fire
  const aimDir = new Vector3(...s.aim).sub(eyeOf(m, eye)).normalize();
  const pitch = Math.asin(aimDir.y);
  g.activate(eyeOf(m, eye), aimDir);
  const fireT = t;
  const total = Math.round(s.duration / DT);
  let jumped = false;
  for (let i = 0; i < total; i++) {
    const since = t - fireT;
    const c: MoveCmd = { ...base, pitch, fwd: s.holdForward || runTicks > 0 ? 1 : 0, sprint: runTicks > 0 };
    if (s.jumpAt !== undefined && !jumped && since >= s.jumpAt) {
      c.jump = true;
      c.jumpHeld = true;
      jumped = true;
    }
    step(c);
  }
  const attach = events.find((x) => x.e.type === 'attach');
  const release = events.find((x) => x.e.type === 'release');
  return {
    samples,
    fireT,
    events,
    attachT: attach ? attach.t - fireT : null,
    releaseT: release ? release.t - fireT : null,
    releaseReason: release && release.e.type === 'release' ? release.e.reason : null,
    releaseSpeed: release && release.e.type === 'release' ? release.e.speed : 0,
    peakSpeed: Math.max(...samples.map((x) => x.speed)),
    m,
    g,
  };
}

export { cmd, DT };

/** Standard lab scenarios used by the tests and the trajectory report. */
export const SCENARIOS: Scenario[] = [
  {
    name: 'wall-12m',
    about: 'Standing start. Hook aimed 2 m up a wall 12.7 m ahead, no input during the pull.',
    prims: [{ kind: 'box', center: [0, 10, -13.5], size: [30, 20, 1.6] }],
    start: [0, 0.05, 0],
    yaw: 0,
    aim: [0, 2.0, -12.7],
    duration: 2.5,
  },
  {
    // Front face at z = -16.4, roof at 14 m: the hook lands 0.25 m under the roof edge, 20.5 m away.
    name: 'rooftop-20m',
    about: 'Standing start. Hook aimed just under the edge of a 14 m roof, 20.5 m away, holding forward.',
    prims: [{ kind: 'box', center: [0, 7, -19.4], size: [12, 14, 6] }],
    start: [0, 0.05, 0],
    yaw: 0,
    aim: [0, 13.9, -16.6],
    holdForward: true,
    duration: 3.0,
  },
  {
    // The hook bites 0.19 s after firing; the jump comes right after, while the rope pulls.
    name: 'slingshot',
    about: 'Standing start. Hook on the ground 10 m ahead, jump as it bites, holding forward.',
    prims: [],
    start: [0, 0.05, 0],
    yaw: 0,
    aim: [0, 0, -10],
    jumpAt: 0.21,
    holdForward: true,
    duration: 2.0,
  },
  {
    name: 'beam-swing',
    about: 'Sprint run-up of 1.2 s, hook on the underside of a beam 9 m up, no input after firing.',
    prims: [{ kind: 'box', center: [0, 9, -14], size: [30, 1, 1.2] }],
    start: [0, 0.05, 6],
    yaw: 0,
    aim: [0, 8.5, -13.4],
    runUp: 1.2,
    duration: 3.0,
  },
];
