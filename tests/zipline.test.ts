import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Prim } from '../src/levels/types';
import { ZiplineGun, ZIPGUN } from '../src/sim/abilities/ziplineGun';
import { emptyCmd, type MoveCmd, type Mover } from '../src/sim/movement/mover';
import { Zipline, ZiplineRider, ZIPLINE } from '../src/sim/movement/zipline';
import { DT, makeMover, makeWorld } from './helpers';

const U = 0.0254;

const eyeOf = (m: Mover) => new Vector3(m.pos.x, m.pos.y + m.eyeHeight, m.pos.z);
const viewOf = (yaw: number, pitch = 0) =>
  new Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));

async function setup(lines: Zipline[], start: [number, number, number] = [0, 0.05, 0], prims: Prim[] = []) {
  const phys = await makeWorld(prims);
  const m = makeMover(phys, new Vector3(...start));
  const r = new ZiplineRider(m, lines);
  return { phys, m, r };
}

/** One tick of the game order: use key, then the mover (which runs the rider while riding). */
function step(m: Mover, r: ZiplineRider, c: MoveCmd) {
  r.update(c, eyeOf(m), viewOf(c.yaw, c.pitch));
  m.tick(c, DT);
}

function ride(m: Mover, r: ZiplineRider, seconds: number, over: Partial<MoveCmd> = {}) {
  for (let i = 0; i < Math.round(seconds / DT); i++) step(m, r, { ...emptyCmd(), ...over });
}

const flatLine = () => new Zipline(new Vector3(0, 3.4, 4), new Vector3(0, 3.4, -90));

describe('zipline riding', () => {
  it('grabs a line in reach with the use key and accelerates to 600 u/s at 400 u/s²', async () => {
    const { m, r } = await setup([flatLine()]);
    step(m, r, { ...emptyCmd(), use: true });
    expect(r.riding).toBe(true);
    expect(m.state).toBe('zipline');
    ride(m, r, 0.75);
    expect(r.speed).toBeGreaterThan(400 * 0.74 * U);
    expect(r.speed).toBeLessThan(400 * 0.77 * U);
    ride(m, r, 0.8);
    expect(r.speed).toBeCloseTo(600 * U, 5);
    // travels the way the player looks (yaw 0 looks down -z)
    expect(m.vel.z).toBeLessThan(0);
    // the eye hangs under the cable
    expect(eyeOf(m).y).toBeLessThan(3.4 - 0.3);
  });

  it('a line grabbed in the air accelerates at 1000 u/s²', async () => {
    const { m, r } = await setup([flatLine()], [0, 1.2, 0]);
    m.teleport(new Vector3(0, 1.2, 0));
    step(m, r, { ...emptyCmd(), use: true });
    expect(r.jumpedOn).toBe(true);
    ride(m, r, 0.3);
    expect(r.speed).toBeGreaterThan(1000 * 0.29 * U);
    ride(m, r, 0.35);
    expect(r.speed).toBeCloseTo(600 * U, 5);
  });

  it('ignores lines out of reach and re-grabs only after the 0.4 s cooldown', async () => {
    const high = new Zipline(new Vector3(0, 6, 4), new Vector3(0, 6, -60));
    const { m, r } = await setup([high]);
    step(m, r, { ...emptyCmd(), use: true });
    expect(r.riding).toBe(false);

    const { m: m2, r: r2 } = await setup([flatLine()]);
    step(m2, r2, { ...emptyCmd(), use: true });
    ride(m2, r2, 0.3);
    step(m2, r2, { ...emptyCmd(), crouch: true, crouchPressed: true });
    expect(r2.riding).toBe(false);
    step(m2, r2, { ...emptyCmd(), use: true });
    expect(r2.riding).toBe(false);
    ride(m2, r2, 0.42);
    step(m2, r2, { ...emptyCmd(), use: false });
    step(m2, r2, { ...emptyCmd(), use: true });
    expect(r2.riding).toBe(true);
  });

  it('leaves the end of a line at exactly 600 u/s along the end segment', async () => {
    const down = new Zipline(new Vector3(0, 3.4, 2), new Vector3(0, 1.0, -20));
    const { m, r } = await setup([down]);
    step(m, r, { ...emptyCmd(), use: true });
    let exit: number | null = null;
    for (let i = 0; i < 600 && exit === null; i++) {
      step(m, r, emptyCmd());
      for (const e of r.events) if (e.type === 'exit') exit = e.speed;
      r.events.length = 0;
    }
    expect(exit).not.toBeNull();
    expect(exit!).toBeCloseTo(600 * U, 4);
    const tan = down.tangent(1);
    expect(m.vel.clone().normalize().dot(tan)).toBeGreaterThan(0.999);
  });

  it('jumping off keeps the ride speed, steers toward the view and adds a jump', async () => {
    const { m, r } = await setup([flatLine()]);
    step(m, r, { ...emptyCmd(), use: true });
    ride(m, r, 1.6);
    // look 90 degrees to the right of travel and jump
    step(m, r, { ...emptyCmd(), yaw: -Math.PI / 2, jump: true, jumpHeld: true });
    expect(r.riding).toBe(false);
    const hs = Math.hypot(m.vel.x, m.vel.z);
    expect(hs).toBeLessThanOrEqual(600 * U + 1e-6);
    expect(m.vel.x).toBeGreaterThan(0); // pushed to the right (+x)
    expect(m.vel.y).toBeGreaterThan(m.jumpSpeed() * 0.9);
  });

  it('vertical lines carry the rider up and launch 600 u/s upward at the top', async () => {
    const vert = new Zipline(new Vector3(0, 0.2, -1), new Vector3(0, 20, -1), true);
    const { m, r } = await setup([vert]);
    step(m, r, { ...emptyCmd(), use: true });
    expect(r.riding).toBe(true);
    expect(r.dirSign).toBe(1);
    let exitVy: number | null = null;
    for (let i = 0; i < 600 && exitVy === null; i++) {
      step(m, r, emptyCmd());
      if (r.events.some((e) => e.type === 'exit')) exitVy = m.vel.y;
      r.events.length = 0;
    }
    expect(exitVy).toBeCloseTo(600 * U, 4);
    expect(m.pos.y).toBeGreaterThan(16);
  });
});

describe('zipline gun', () => {
  const wall = (z: number): Prim => ({ kind: 'box', center: [0, 10, z], size: [40, 20, 1] });

  it('strings a fast line to a far wall that rides at 1000 u/s', async () => {
    const { phys, m, r } = await setup([], [0, 0.05, 0], [wall(-45)]);
    const gun = new ZiplineGun(phys, m, r);
    gun.fire(eyeOf(m), viewOf(0, 8 * (Math.PI / 180)));
    for (let i = 0; i < 120 && gun.state === 'flying'; i++) gun.tick(DT);
    const placed = gun.events.find((e) => e.type === 'placed');
    expect(placed).toBeTruthy();
    expect(gun.lines.length).toBe(1);
    const line = gun.lines[0];
    expect(line.length).toBeGreaterThan(ZIPGUN.minLength);
    expect(r.lines).toContain(line);
    step(m, r, { ...emptyCmd(), use: true });
    expect(r.riding).toBe(true);
    ride(m, r, 1.6);
    expect(r.speed).toBeCloseTo(1000 * U, 3);
  });

  it('refunds the charge when the anchor lands closer than 17.8 m', async () => {
    const { phys, m, r } = await setup([], [0, 0.05, 0], [wall(-8)]);
    const gun = new ZiplineGun(phys, m, r);
    gun.fire(eyeOf(m), viewOf(0));
    for (let i = 0; i < 60 && gun.state === 'flying'; i++) gun.tick(DT);
    expect(gun.events.some((e) => e.type === 'fail' && e.reason === 'tooClose')).toBe(true);
    expect(gun.lines.length).toBe(0);
    expect(gun.charges.ready).toBe(true);
  });

  it('keeps at most two lines alive', async () => {
    const { phys, m, r } = await setup([], [0, 0.05, 0], [wall(-45)]);
    const gun = new ZiplineGun(phys, m, r);
    for (let k = 0; k < 3; k++) {
      gun.charges.refill();
      gun.fire(eyeOf(m), viewOf((k - 1) * 0.3, 0.1));
      for (let i = 0; i < 120 && gun.state === 'flying'; i++) gun.tick(DT);
    }
    expect(gun.lines.length).toBe(ZIPGUN.maxLines);
    expect(r.lines.length).toBe(ZIPGUN.maxLines);
    expect(gun.events.filter((e) => e.type === 'removed').length).toBe(1);
  });
});

describe('zipline geometry', () => {
  it('closest point lands on the sagging cable', () => {
    const z = new Zipline(new Vector3(0, 5, 0), new Vector3(0, 5, -60));
    const s = z.closest(new Vector3(0, 4, -30));
    expect(s).toBeCloseTo(0.5, 2);
    expect(z.point(s).y).toBeCloseTo(5 - z.sag, 4);
    expect(ZIPLINE.useRange).toBeCloseTo(120 * U, 6);
  });
});
