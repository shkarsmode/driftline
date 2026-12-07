import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { FixedLoop } from '../src/core/loop';
import { emptyCmd, type MoveCmd, type Mover } from '../src/sim/movement/mover';
import { type Stance, WEAPONS } from '../src/sim/weapons/defs';
import { sprintOutTime, WeaponController, WeaponInstance } from '../src/sim/weapons/weapon';
import { cmd, DT, makeMover, makeWorld, run, secs } from './helpers';

const U = 0.0254;
const SPRINT = cmd({ fwd: 1, sprint: true });

describe('ground movement', () => {
  it('winds up to sprint speed over about a second, holstered 7.59 m/s', async () => {
    const m = makeMover(await makeWorld());
    let at025 = 0;
    run(m, SPRINT, secs(1.5), (mm, i) => {
      if (i === secs(0.25)) at025 = mm.hSpeed();
    });
    expect(m.hSpeed()).toBeCloseTo(299 * U, 2);
    // walk speed is reached quickly, the last stretch to sprint is the slow wind-up
    expect(at025).toBeGreaterThan(173.5 * U * 1.15 - 0.6);
    expect(at025).toBeLessThan(299 * U - 0.8);
  });

  it('stops from sprint in about a quarter second', async () => {
    const m = makeMover(await makeWorld());
    run(m, SPRINT, secs(1.5));
    let ticks = 0;
    while (m.hSpeed() > 0.01 && ticks < 200) {
      m.tick(emptyCmd(), DT);
      ticks++;
    }
    expect(ticks * DT).toBeGreaterThan(0.18);
    expect(ticks * DT).toBeLessThan(0.3);
  });

  it('jumps 56 units high with about 0.77 s of airtime', async () => {
    const m = makeMover(await makeWorld());
    const y0 = m.pos.y;
    let peak = y0;
    let air = 0;
    m.tick(cmd({ jump: true }), DT);
    while (!m.onGround && air < 300) {
      m.tick(emptyCmd(), DT);
      peak = Math.max(peak, m.pos.y);
      air++;
    }
    expect(peak - y0).toBeCloseTo(56 * U, 1);
    expect((air + 1) * DT).toBeGreaterThan(0.72);
    expect((air + 1) * DT).toBeLessThan(0.82);
  });

  it('steps up a curb but not a waist-high box', async () => {
    const phys = await makeWorld([
      { kind: 'box', center: [0, 0.2, -4], size: [4, 0.4, 1] },
      { kind: 'box', center: [6, 0.45, -4], size: [4, 0.9, 1] },
    ]);
    const a = makeMover(phys, new Vector3(0, 0.05, 0));
    run(a, SPRINT, secs(1.5));
    expect(a.pos.z).toBeLessThan(-5);
    const b = makeMover(phys, new Vector3(6, 0.05, 0));
    run(b, SPRINT, secs(1.5));
    expect(b.pos.z).toBeGreaterThan(-4);
  });
});

describe('slide', () => {
  it('boosts to the 400 u/s cap and decelerates linearly', async () => {
    const m = makeMover(await makeWorld());
    run(m, SPRINT, secs(1.5));
    m.tick(cmd({ fwd: 1, sprint: true, crouch: true, crouchPressed: true }), DT);
    expect(m.state).toBe('slide');
    expect(m.hSpeed()).toBeCloseTo(400 * U, 1);
    run(m, cmd({ fwd: 1, crouch: true }), secs(1));
    // about 100 u/s^2 of friction
    expect(m.hSpeed()).toBeGreaterThan(400 * U - 110 * U);
    expect(m.hSpeed()).toBeLessThan(400 * U - 90 * U);
    // keeps sliding until about 125 u/s
    let t = 0;
    while (m.state === 'slide' && t < 1000) {
      m.tick(cmd({ fwd: 1, crouch: true }), DT);
      t++;
    }
    expect(m.state).toBe('ground');
    expect(m.crouched).toBe(true);
  });

  it('only boosts once every 2 seconds', async () => {
    const m = makeMover(await makeWorld());
    run(m, SPRINT, secs(1.5));
    m.tick(cmd({ fwd: 1, sprint: true, crouch: true, crouchPressed: true }), DT);
    const first = m.hSpeed();
    run(m, SPRINT, secs(0.6));
    m.tick(cmd({ fwd: 1, sprint: true, crouch: true, crouchPressed: true }), DT);
    expect(m.hSpeed()).toBeLessThan(first - 0.5);
  });

  it('accelerates down a 25 degree slope', async () => {
    // A long ramp descending toward -Z.
    // Wedge rises toward +Z: high end at z = 1.45, low end at z = -41.45 (about 25 degrees).
    const phys = await makeWorld([{ kind: 'wedge', center: [0, 10, -20], size: [8, 20, 42.9] }]);
    const m = makeMover(phys, new Vector3(0, 19.6, -1));
    run(m, SPRINT, secs(0.6));
    m.tick(cmd({ fwd: 1, crouch: true, crouchPressed: true }), DT);
    const start = m.vel.length();
    run(m, cmd({ fwd: 1, crouch: true }), secs(1.2));
    expect(m.state).toBe('slide');
    expect(m.vel.length()).toBeGreaterThan(start + 3);
  });

  it('slide-jump keeps at most 350 u/s from the boost', async () => {
    const m = makeMover(await makeWorld());
    run(m, SPRINT, secs(1.5));
    m.tick(cmd({ fwd: 1, sprint: true, crouch: true, crouchPressed: true }), DT);
    m.tick(cmd({ fwd: 1, crouch: true, jump: true }), DT);
    expect(m.state).toBe('air');
    expect(m.hSpeed()).toBeCloseTo(350 * U, 1);
  });

  it('chained slide hops hold speed well above sprint', async () => {
    const m = makeMover(await makeWorld());
    run(m, SPRINT, secs(1.5));
    const startZ = m.pos.z;
    let t = 0;
    // slide, jump, land into slide, jump, for 4 seconds
    for (let i = 0; i < secs(4); i++) {
      const c: MoveCmd = cmd({ fwd: 1, sprint: true, crouch: true, crouchPressed: i === 0 });
      if (m.onGround && m.state === 'slide' && m.slideTime > 0.05) c.jump = true;
      m.tick(c, DT);
      t += DT;
    }
    const avg = (startZ - m.pos.z) / t;
    expect(avg).toBeGreaterThan(299 * U * 1.05);
  });
});

describe('climb and mantle', () => {
  it('mantles onto a 1.6 m box after a jump', async () => {
    const phys = await makeWorld([{ kind: 'box', center: [0, 0.8, -6], size: [4, 1.6, 8] }]);
    const m = makeMover(phys);
    run(m, cmd({ fwd: 1 }), secs(0.3));
    run(m, cmd({ fwd: 1, jump: true }), secs(1.5));
    expect(m.pos.y).toBeGreaterThan(1.55);
    expect(m.onGround).toBe(true);
  });

  it('climbs and mantles a 4 m wall', async () => {
    const phys = await makeWorld([{ kind: 'box', center: [0, 2, -6], size: [6, 4, 8] }]);
    const m = makeMover(phys);
    run(m, cmd({ fwd: 1 }), secs(0.4));
    run(m, cmd({ fwd: 1, jump: true }), secs(2.5));
    expect(m.pos.y).toBeGreaterThan(3.95);
  });

  it('cannot reach a 7.5 m ledge', async () => {
    const phys = await makeWorld([{ kind: 'box', center: [0, 3.75, -6], size: [6, 7.5, 8] }]);
    const m = makeMover(phys);
    run(m, cmd({ fwd: 1 }), secs(0.4));
    run(m, cmd({ fwd: 1, jump: true }), secs(3));
    expect(m.pos.y).toBeLessThan(1);
  });
});

describe('superglide and hard landing', () => {
  /** Mantle onto a 1.6 m box, jump in the last 0.1 s, then crouch `after` ticks later. */
  async function superglide(after: number) {
    const phys = await makeWorld([{ kind: 'box', center: [0, 0.8, -6], size: [4, 1.6, 8] }]);
    const m = makeMover(phys);
    run(m, cmd({ fwd: 1 }), secs(0.3));
    m.tick(cmd({ fwd: 1, jump: true }), DT);
    let guard = 0;
    while (m.state !== 'mantle' && guard++ < 400) m.tick(cmd({ fwd: 1 }), DT);
    const run_ = (m as any).mantleRun as { t: number; duration: number };
    while (run_.duration - run_.t > 0.1) m.tick(cmd({ fwd: 1 }), DT);
    m.tick(cmd({ fwd: 1, jump: true, jumpHeld: true }), DT);
    for (let i = 1; i < after; i++) m.tick(cmd({ fwd: 1 }), DT);
    m.tick(cmd({ fwd: 1, crouch: true, crouchPressed: true }), DT);
    let glided = false;
    for (const e of m.events) if (e.type === 'superglide') glided = true;
    return { m, glided };
  }

  it('turns a crouch one or two ticks after the mantle jump into a superglide', async () => {
    for (const after of [1, 2]) {
      const { m, glided } = await superglide(after);
      expect(glided, `crouch ${after} ticks after`).toBe(true);
      expect(m.hSpeed()).toBeGreaterThan(10);
    }
  });

  it('misses when the crouch comes later than the 16.7 ms window', async () => {
    const { glided } = await superglide(3);
    expect(glided).toBe(false);
  });

  /** Fall from `h` meters while holding sprint; seconds from touchdown until sprint resumes. */
  async function sprintBlockAfterFall(h: number) {
    const phys = await makeWorld();
    const m = makeMover(phys);
    m.teleport(new Vector3(0, h, 0));
    let landed = -1;
    for (let i = 0; i < secs(4); i++) {
      m.tick(cmd({ fwd: 1, sprint: true }), DT);
      if (landed < 0 && m.onGround) landed = i;
      if (landed >= 0 && m.sprinting) return (i - landed) * DT;
    }
    return Infinity;
  }

  it('blocks sprint for 70% of the slowdown at full strength and less for soft landings', async () => {
    // Hard landings start at a 300 u (7.6 m) fall and reach full strength at 800 u (20.3 m).
    const soft = await sprintBlockAfterFall(9);
    const hard = await sprintBlockAfterFall(24);
    expect(hard).toBeGreaterThan(0.65);
    expect(hard).toBeLessThan(0.75);
    expect(soft).toBeGreaterThan(0.1);
    expect(soft).toBeLessThan(0.2);
  });
});

describe('air', () => {
  it('lurch redirects momentum by at most 0.7 x sprint', async () => {
    const m = makeMover(await makeWorld());
    run(m, SPRINT, secs(1.5));
    m.tick(cmd({ fwd: 1, sprint: true, jump: true }), DT);
    const before = m.vel.clone();
    m.tick(cmd({ side: 1 }), DT);
    const delta = Math.hypot(m.vel.x - before.x, m.vel.z - before.z);
    expect(delta).toBeGreaterThan(2);
    expect(delta).toBeLessThan(0.7 * 260 * U * 1.15 + 0.2);
  });

  it('air strafe alone barely changes speed', async () => {
    const m = makeMover(await makeWorld());
    run(m, SPRINT, secs(1.5));
    m.tick(cmd({ fwd: 1, sprint: true, jump: true }), DT);
    const s0 = m.hSpeed();
    run(m, cmd({ fwd: 1 }), secs(0.5));
    expect(Math.abs(m.hSpeed() - s0)).toBeLessThan(0.1);
  });
});

describe('determinism', () => {
  it('ends in the same place at 60, 144 and 240 rendered FPS', async () => {
    const phys = await makeWorld([
      { kind: 'wedge', center: [0, 1, -20], size: [8, 2, 8] },
      { kind: 'box', center: [0, 0.75, -40], size: [6, 1.5, 2] },
    ]);
    const results: Vector3[] = [];
    for (const fps of [60, 144, 240]) {
      const m = makeMover(phys);
      let tick = 0;
      const script = (i: number): MoveCmd => {
        const c = cmd({ fwd: 1, sprint: true });
        if (i === 130) Object.assign(c, { crouch: true, crouchPressed: true });
        if (i > 130 && i < 200) c.crouch = true;
        if (i === 180) c.jump = true;
        if (i === 400) c.jump = true;
        c.yaw = Math.sin(i / 90) * 0.2;
        return c;
      };
      const loop = new FixedLoop(
        120,
        (dt) => m.tick(script(tick++), dt),
        () => {},
      );
      const frames = Math.round(6 * fps);
      for (let f = 0; f < frames; f++) loop.advance(1 / fps);
      // finish on an exact tick count so all runs simulate the same ticks
      while (tick < 720) m.tick(script(tick++), DT);
      results.push(m.pos.clone());
    }
    expect(results[1].distanceTo(results[0])).toBeLessThan(1e-6);
    expect(results[2].distanceTo(results[0])).toBeLessThan(1e-6);
  });
});

describe('sprint and the gun', () => {
  /** One tick as the game runs it: the gun first (holding the trigger blocks sprint), then the mover. */
  function step(m: Mover, wc: WeaponController, c: MoveCmd, fire: boolean, onShot = () => {}) {
    const stance: Stance = m.sprinting ? 'sprint' : !m.onGround ? 'air' : m.crouched || m.state === 'slide' ? 'crouch' : 'walk';
    const inp = { fireHeld: fire, firePresses: 0, adsHeld: false, reload: false };
    wc.tick(DT, inp, { stance, sprinting: m.sprinting, handsFree: true }, { yaw: 0, pitch: 0 }, onShot);
    wc.events.length = 0;
    m.sprintBlocked = wc.blockSprint;
    m.tick(c, DT);
  }

  async function sprinting() {
    const m = makeMover(await makeWorld());
    const wc = new WeaponController(3);
    wc.give(0, WeaponInstance.of('pike'));
    wc.snapReady();
    for (let i = 0; i < secs(1.5); i++) step(m, wc, SPRINT, false);
    expect(m.sprinting).toBe(true);
    expect(wc.sprintPose).toBe(1);
    return { m, wc };
  }

  it('a slide out of a sprint brings the gun up, and it fires mid-slide', async () => {
    const { m, wc } = await sprinting();
    step(m, wc, cmd({ fwd: 1, sprint: true, crouch: true, crouchPressed: true }), false);
    expect(m.state).toBe('slide');
    expect(m.sprinting).toBe(false);
    // The trigger is held from the next tick on, with the sprint key still down.
    let first = 0;
    for (let i = 1; i <= secs(0.6) && !first; i++) {
      step(m, wc, cmd({ fwd: 1, sprint: true, crouch: true }), true, () => (first = i));
      expect(m.sprinting).toBe(false);
    }
    expect(first).toBeGreaterThan(0);
    expect(first * DT).toBeLessThan(sprintOutTime(WEAPONS.pike) + 2 * DT);
    expect(m.state).toBe('slide');
  });

  it('a trigger pulled in a sprint jump brings the gun up before landing', async () => {
    const { m, wc } = await sprinting();
    step(m, wc, cmd({ fwd: 1, sprint: true, jump: true }), false);
    expect(m.onGround).toBe(false);
    let first = 0;
    for (let i = 1; i <= secs(0.6) && !first; i++) step(m, wc, SPRINT, true, () => (first = i));
    expect(first).toBeGreaterThan(0);
    expect(m.sprinting).toBe(false);
    expect(m.onGround).toBe(false);
  });
});
