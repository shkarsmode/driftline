import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Charges } from '../src/sim/abilities/charges';
import { GRAPPLE } from '../src/sim/abilities/grappleParams';
import { emptyCmd } from '../src/sim/movement/mover';
import { DT, eyeOf, runScenario, SCENARIOS, setup } from './grappleHarness';

const U = 0.0254;
const byName = (n: string) => SCENARIOS.find((s) => s.name === n)!;

describe('grapple: datamined pull model', () => {
  it('hook flies at about 51 m/s and attaches to a wall 12.7 m away', async () => {
    const r = await runScenario(byName('wall-12m'));
    expect(r.attachT).not.toBeNull();
    // 12.7 m at 50.8 m/s = 0.25 s (plus up to one tick)
    expect(r.attachT!).toBeGreaterThan(0.22);
    expect(r.attachT!).toBeLessThan(0.28);
  });

  it('pulls to a 12.7 m anchor in about 1.1 s and releases on arrival', async () => {
    const r = await runScenario(byName('wall-12m'));
    expect(r.releaseReason).toBe('arrive');
    const pull = r.releaseT! - r.attachT!;
    // Research estimate for 500 u with the attach impulse: 1.10 s (no gravity, no friction).
    expect(pull).toBeGreaterThan(0.85);
    expect(pull).toBeLessThan(1.45);
    // The pull speed limit never exceeds 800 u/s toward the anchor (plus a small vertical part).
    expect(r.peakSpeed).toBeLessThan(800 * U + 3);
  });

  it('full-range pull onto a rooftop takes about 1.6 s and ends on the roof', async () => {
    const r = await runScenario(byName('rooftop-20m'));
    expect(r.attachT!).toBeGreaterThan(0.38);
    expect(r.attachT!).toBeLessThan(0.46);
    expect(r.releaseT).not.toBeNull();
    const pull = r.releaseT! - r.attachT!;
    expect(pull).toBeGreaterThan(1.2);
    expect(pull).toBeLessThan(2.2);
    // ends up on top of the 14 m building
    const last = r.samples[r.samples.length - 1];
    expect(last.y).toBeGreaterThan(13.5);
  });

  it('jump release clamps horizontal speed to 600 u/s and pops upward', async () => {
    const r = await runScenario(byName('slingshot'));
    expect(r.releaseReason).toBe('jump');
    const rel = r.events.find((x) => x.e.type === 'release')!;
    const after = r.samples.find((s) => s.t >= rel.t)!;
    expect(after.hs).toBeLessThanOrEqual(600 * U + 1e-3);
    const i = r.samples.indexOf(after);
    expect(r.samples[i + 1].y).toBeGreaterThan(after.y); // still rising after the jump
  });

  it('misses beyond 21.6 m, retracts, and gives the charge back after a lockout', async () => {
    const { m, g } = await setup([], [0, 0.05, 0]);
    const eye = new Vector3();
    g.activate(eyeOf(m, eye), new Vector3(0, 0.3, -1).normalize());
    expect(g.charges.count).toBe(1);
    let missed = false;
    for (let i = 0; i < 120; i++) {
      m.tick(emptyCmd(), DT);
      g.tick(DT, eyeOf(m, eye));
      if (g.events.some((e) => e.type === 'miss')) missed = true;
      g.events.length = 0;
    }
    expect(missed).toBe(true);
    expect(g.state).toBe('idle');
    expect(g.charges.count).toBe(2);
    expect(g.hookTravel).toBeGreaterThan(GRAPPLE.maxLength - 0.01);
  });

  it('beam swing releases with momentum carried past the beam', async () => {
    const r = await runScenario(byName('beam-swing'));
    expect(r.attachT).not.toBeNull();
    expect(r.releaseT).not.toBeNull();
    const rel = r.events.find((x) => x.e.type === 'release')!;
    expect(rel.e.type === 'release' && rel.e.speed).toBeGreaterThan(8);
  });

  it('rope prototype swings past a beam and lets go at 90 degrees', async () => {
    const r = await runScenario(byName('beam-swing'), { model: 'rope' });
    expect(r.releaseReason).toBe('swing');
    const last = r.samples[r.samples.length - 1];
    expect(last.z).toBeLessThan(-14); // carried beyond the beam
  });
});

describe('ability charges', () => {
  it('two charges refill one at a time, 20 s each', () => {
    const c = new Charges(2, 20);
    expect(c.consume()).toBe(true);
    expect(c.consume()).toBe(true);
    expect(c.consume()).toBe(false);
    for (let i = 0; i < 20 * 120 - 1; i++) c.tick(DT);
    expect(c.count).toBe(0);
    c.tick(DT * 2);
    expect(c.count).toBe(1);
    for (let i = 0; i < 20 * 120 + 2; i++) c.tick(DT);
    expect(c.count).toBe(2);
  });

  it('distance mode scales the cooldown between 10 and 30 s with path length', async () => {
    const r = await runScenario(byName('rooftop-20m'), { cooldownMode: 'distance' });
    // keep ticking until tracking ends (speed under 500 u/s or 5 s)
    const g = r.g;
    const eye = new Vector3();
    for (let i = 0; i < 600 && g.charges.pending > 100; i++) {
      r.m.tick(emptyCmd(), DT);
      g.tick(DT, eyeOf(r.m, eye));
    }
    expect(g.charges.pendingTotal).toBeGreaterThan(10);
    expect(g.charges.pendingTotal).toBeLessThan(30);
  });
});
