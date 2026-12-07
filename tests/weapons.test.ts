import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { DEG } from '../src/core/math';
import { type Capsule, humanoidCapsules, type HitTarget, rayCapsule, raycastTargets } from '../src/sim/combat/hitbox';
import { Health } from '../src/sim/combat/health';
import { BULLET_GRAVITY, cycleTime, timeToKill, WEAPONS, zeroAngle, zoneDamage } from '../src/sim/weapons/defs';
import { Projectiles } from '../src/sim/weapons/projectiles';
import {
  aimWithOffset,
  sprintOutTime,
  type WeaponContext,
  WeaponController,
  type WeaponEvent,
  WeaponInstance,
  type WeaponInput,
} from '../src/sim/weapons/weapon';

const DT = 1 / 120;
const IDLE: WeaponInput = { fireHeld: false, firePresses: 0, adsHeld: false, reload: false };
const STAND: WeaponContext = { stance: 'stand', sprinting: false, handsFree: true };

/** Run a controller for `seconds`, feeding input per tick; returns every event with its time. */
function drive(
  wc: WeaponController,
  seconds: number,
  input: (t: number, tick: number) => Partial<WeaponInput>,
  ctx: (t: number) => WeaponContext = () => STAND,
) {
  const view = { yaw: 0, pitch: 0 };
  const events: { t: number; e: WeaponEvent }[] = [];
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    const t = wc.t;
    wc.tick(DT, { ...IDLE, ...input(t, i) }, ctx(t), view, () => {});
    for (const e of wc.events) events.push({ t: wc.t, e });
    wc.events.length = 0;
  }
  return { events, view };
}

function ready(id: keyof typeof WEAPONS, tier = 0) {
  const wc = new WeaponController(3);
  wc.give(0, WeaponInstance.of(id, tier));
  wc.snapReady();
  return wc;
}

const fires = <T extends { e: WeaponEvent }>(ev: T[]) => ev.filter((x) => x.e.type === 'fire');

describe('weapon data', () => {
  it('reproduces the reference head and leg damage by rounding', () => {
    expect(zoneDamage(WEAPONS.pike, 'head', 10)).toBe(20);
    expect(zoneDamage(WEAPONS.pike, 'legs', 10)).toBe(11);
    expect(zoneDamage(WEAPONS.wasp, 'head', 10)).toBe(23);
    expect(zoneDamage(WEAPONS.verdict, 'head', 10)).toBe(68);
    expect(zoneDamage(WEAPONS.verdict, 'legs', 10)).toBe(41);
    expect(zoneDamage(WEAPONS.warden, 'head', 10)).toBe(126);
    expect(zoneDamage(WEAPONS.goliath, 'head', 10)).toBe(210);
  });

  it('counts a head hit past the headshot range as a body hit', () => {
    expect(zoneDamage(WEAPONS.wasp, 'head', 37)).toBe(23);
    expect(zoneDamage(WEAPONS.wasp, 'head', 39)).toBe(18);
    expect(zoneDamage(WEAPONS.pike, 'head', 310)).toBe(15);
  });

  it('matches the time-to-kill table against 200 EHP', () => {
    const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 2);
    near(timeToKill(WEAPONS.pike), 0.963);
    near(timeToKill(WEAPONS.pike, 200, 'head'), 0.667);
    near(timeToKill(WEAPONS.brute), 0.9);
    near(timeToKill(WEAPONS.brute, 200, 'head'), 0.7);
    near(timeToKill(WEAPONS.wasp), 1.1);
    near(timeToKill(WEAPONS.wasp, 200, 'head'), 0.8);
    near(timeToKill(WEAPONS.verdict), 1.429);
    near(timeToKill(WEAPONS.verdict, 200, 'head'), 0.714);
    near(cycleTime(WEAPONS.warden), 1.923);
    near(timeToKill(WEAPONS.goliath), 2.433);
    expect(timeToKill(WEAPONS.goliath, 200, 'head')).toBe(0);
  });

  it('recoil patterns pass through the researched checkpoints', () => {
    const p = WEAPONS.pike.recoil.pattern!;
    expect(p[0]).toEqual([0, 0]);
    expect(p[5][0]).toBeCloseTo(0.63, 6);
    expect(p[5][1]).toBeCloseTo(2.69, 6);
    expect(p[15][1]).toBeCloseTo(4.16, 6);
    expect(p[28][0]).toBeCloseTo(1.29, 6);
    expect(p[28][1]).toBeCloseTo(4.94, 6);
    const b = WEAPONS.brute.recoil.pattern!;
    expect(b[20][0]).toBeCloseTo(-1.81, 6);
    expect(b[30][1]).toBeCloseTo(6.26, 6);
    // The climb never reverses within the first ten rounds.
    for (let i = 1; i <= 10; i++) expect(p[i][1]).toBeGreaterThanOrEqual(p[i - 1][1] - 1e-9);
  });
});

describe('hitboxes', () => {
  it('intersects capsules on the side, on the caps and from inside', () => {
    const a = new Vector3(0, 0, 0);
    const b = new Vector3(0, 2, 0);
    expect(rayCapsule(new Vector3(0, 1, -5), new Vector3(0, 0, 1), a, b, 0.5)).toBeCloseTo(4.5, 6);
    expect(rayCapsule(new Vector3(0, 5, 0), new Vector3(0, -1, 0), a, b, 0.5)).toBeCloseTo(2.5, 6);
    expect(rayCapsule(new Vector3(2, 1, -5), new Vector3(0, 0, 1), a, b, 0.5)).toBe(-1);
    expect(rayCapsule(new Vector3(0, 1, 0.2), new Vector3(0, 0, 1), a, b, 0.5)).toBe(0);
    // Behind the origin is a miss.
    expect(rayCapsule(new Vector3(0, 1, 5), new Vector3(0, 0, 1), a, b, 0.5)).toBe(-1);
  });

  it('sorts a humanoid into head, body and legs by height', () => {
    const caps: Capsule[] = [];
    const target: HitTarget = { id: 1, team: 2, alive: true, center: new Vector3(0, 0.95, -20), radius: 1.2, capsules: caps };
    humanoidCapsules(caps, new Vector3(0, 0, -20), 0);
    const zoneAt = (y: number, x = 0) => raycastTargets(new Vector3(x, y, 0), new Vector3(0, 0, -1), 100, [target])?.zone;
    expect(zoneAt(1.66)).toBe('head');
    expect(zoneAt(1.3)).toBe('body');
    expect(zoneAt(1.0)).toBe('body');
    expect(zoneAt(0.5, 0.1)).toBe('legs');
    // A shot between the knees misses.
    expect(zoneAt(0.5, 0)).toBeUndefined();
    expect(zoneAt(2.0)).toBeUndefined();
    // Same team: no hit.
    expect(raycastTargets(new Vector3(0, 1.3, 0), new Vector3(0, 0, -1), 100, [target], 0, 2)).toBeNull();
  });

  it('soaks damage with shields first and reports the break', () => {
    const h = new Health(3);
    expect(h.ehp).toBe(200);
    const r1 = h.damage(90);
    expect(r1.shield).toBe(90);
    const r2 = h.damage(20);
    expect(r2.shield).toBe(10);
    expect(r2.health).toBe(10);
    expect(r2.broke).toBe(true);
    const r3 = h.damage(500);
    expect(r3.killed).toBe(true);
    expect(h.hp).toBe(0);
  });
});

describe('ballistics', () => {
  it('drops by g t^2 / 2 over 100 m of flight', () => {
    const pr = new Projectiles(null);
    const p = pr.spawn(WEAPONS.pike, new Vector3(0, 0, 0), new Vector3(0, 0, -1), 0, 0);
    while (p.alive && p.pos.z > -100) pr.tick(DT, []);
    const t = p.age;
    const g = BULLET_GRAVITY * 1.3;
    // Hit the 100 m plane between two ticks: compare at the exact flight time.
    expect(p.pos.y).toBeCloseTo(-0.5 * g * t * t, 2);
    expect(-p.pos.z / t).toBeGreaterThan(WEAPONS.pike.speed * 0.99);
  });

  it('crosses the sight line again at the zero distance', () => {
    for (const def of [WEAPONS.pike, WEAPONS.wasp, WEAPONS.warden]) {
      const pr = new Projectiles(null);
      const dir = aimWithOffset(0, zeroAngle(def), 0, 0, new Vector3());
      const p = pr.spawn(def, new Vector3(), dir, 0, 0);
      let prevY = 0;
      let prevZ = 0;
      while (p.pos.z > -def.zero) {
        prevY = p.pos.y;
        prevZ = p.pos.z;
        pr.tick(DT / 4, []);
      }
      const k = (-def.zero - prevZ) / (p.pos.z - prevZ);
      const y = prevY + (p.pos.y - prevY) * k;
      expect(Math.abs(y), def.id).toBeLessThan(0.005);
    }
  });

  it('hits a target and applies the zone multiplier', () => {
    const caps: Capsule[] = [];
    const target: HitTarget = { id: 9, team: 2, alive: true, center: new Vector3(0, 0.95, -30), radius: 1.2, capsules: caps };
    humanoidCapsules(caps, new Vector3(0, 0, -30), 0);
    const pr = new Projectiles(null);
    pr.spawn(WEAPONS.verdict, new Vector3(0, 1.66, 0), aimWithOffset(0, zeroAngle(WEAPONS.verdict), 0, 0, new Vector3()), 0, 1);
    for (let i = 0; i < 40 && !pr.events.length; i++) pr.tick(DT, [target]);
    expect(pr.events.length).toBe(1);
    const h = pr.events[0];
    expect(h.kind).toBe('target');
    expect(h.zone).toBe('head');
    expect(h.damage).toBe(68);
    expect(h.distance).toBeGreaterThan(29.5);
  });
});

describe('weapon controller', () => {
  it('fires the carbine at 810 RPM while the trigger is held', () => {
    const wc = ready('pike', 3);
    const { events } = drive(wc, 1.0, () => ({ fireHeld: true }));
    const n = fires(events).length;
    expect(n).toBeGreaterThanOrEqual(13);
    expect(n).toBeLessThanOrEqual(14);
    const ts = fires(events).map((x) => x.t);
    const avg = (ts[ts.length - 1] - ts[0]) / (ts.length - 1);
    expect(avg).toBeCloseTo(60 / 810, 2);
  });

  it('empties the magazine and reloads on its own with the empty-reload time', () => {
    const wc = ready('pike', 0);
    const { events } = drive(wc, 6, () => ({ fireHeld: true }));
    const shots = fires(events);
    const reload = events.find((x) => x.e.type === 'reload')!;
    const done = events.find((x) => x.e.type === 'reloaded')!;
    expect(shots.filter((x) => x.t <= reload.t).length).toBe(21);
    expect((reload.e as any).empty).toBe(true);
    expect(done.t - reload.t).toBeCloseTo(3.2, 1);
    expect(wc.weapon!.mag).toBeLessThan(21);
  });

  it('uses the faster tactical reload with rounds left', () => {
    const wc = ready('pike', 2);
    const { events } = drive(wc, 4, (_t, i) => ({ fireHeld: i < 30, reload: i === 60 }));
    const reload = events.find((x) => x.e.type === 'reload')!;
    const done = events.find((x) => x.e.type === 'reloaded')!;
    expect((reload.e as any).empty).toBe(false);
    expect(done.t - reload.t).toBeCloseTo(2.24, 1);
    expect(wc.weapon!.mag).toBe(28);
  });

  it('fires the revolver once per click, no faster than its cadence', () => {
    const wc = ready('verdict');
    const held = drive(wc, 1, () => ({ fireHeld: true }), undefined);
    expect(fires(held.events).length).toBe(0);
    const wc2 = ready('verdict');
    // Click every 0.1 s for 1 s: the trigger resets every 0.357 s.
    const clicks = drive(wc2, 1, (_t, i) => ({ firePresses: i % 12 === 0 ? 1 : 0, fireHeld: i % 12 < 3 }));
    const n = fires(clicks.events).length;
    expect(n).toBe(3);
  });

  it('cycles the bolt between sniper shots', () => {
    const wc = ready('warden');
    const { events } = drive(wc, 4, () => ({ firePresses: 1, fireHeld: true }));
    const ts = fires(events).map((x) => x.t);
    expect(ts.length).toBe(3);
    expect(ts[1] - ts[0]).toBeCloseTo(cycleTime(WEAPONS.warden), 1);
    expect(events.some((x) => x.e.type === 'bolt')).toBe(true);
  });

  it('drops the .50 scope for the bolt and zooms back in after', () => {
    const wc = ready('goliath');
    // Aim in first.
    drive(wc, 0.8, () => ({ adsHeld: true }));
    expect(wc.ads).toBe(1);
    let minAds = 1;
    const { events } = drive(
      wc,
      3.4,
      (_t, i) => ({ adsHeld: true, firePresses: i === 0 ? 1 : 0, fireHeld: i === 0 }),
      () => STAND,
    );
    expect(fires(events).length).toBe(1);
    // Track the lowest ADS value in a second pass of the same timeline.
    const wc2 = ready('goliath');
    drive(wc2, 0.8, () => ({ adsHeld: true }));
    for (let i = 0; i < Math.round(3.4 / DT); i++) {
      wc2.tick(
        DT,
        { ...IDLE, adsHeld: true, firePresses: i === 0 ? 1 : 0, fireHeld: i === 0 },
        STAND,
        { yaw: 0, pitch: 0 },
        () => {},
      );
      minAds = Math.min(minAds, wc2.ads);
    }
    expect(minAds).toBe(0);
    expect(wc2.ads).toBe(1);
  });

  it('needs the sprint-out time before the first shot', () => {
    const wc = ready('pike');
    drive(
      wc,
      0.5,
      () => ({}),
      () => ({ ...STAND, stance: 'sprint', sprinting: true }),
    );
    expect(wc.sprintPose).toBe(1);
    const { events } = drive(wc, 0.5, () => ({ fireHeld: true }));
    const first = fires(events)[0].t - (wc.t - 0.5);
    expect(first).toBeGreaterThan(sprintOutTime(WEAPONS.pike) * 0.6);
    expect(first).toBeLessThan(sprintOutTime(WEAPONS.pike) * 0.8 + DT);
  });

  it('waits for the draw, and a swap costs holster plus draw', () => {
    const wc = new WeaponController();
    wc.give(0, WeaponInstance.of('pike'));
    wc.give(1, WeaponInstance.of('wasp'), false);
    const a = drive(wc, 1, () => ({ fireHeld: true }));
    expect(fires(a.events)[0].t).toBeCloseTo(WEAPONS.pike.draw, 1);
    wc.select(1);
    const b = drive(wc, 2, () => ({ fireHeld: true }));
    const first = fires(b.events)[0];
    expect((first.e as any).weapon.def.id).toBe('wasp');
    expect(first.t - (wc.t - 2)).toBeCloseTo(WEAPONS.pike.holster + WEAPONS.wasp.draw, 1);
  });

  it('climbs with the pattern, keeps the hard part and recovers the soft part', () => {
    const wc = ready('pike', 3);
    const view = { yaw: 0, pitch: 0 };
    for (let i = 0; i < Math.round(28 / 13.5 / DT); i++) wc.tick(DT, { ...IDLE, fireHeld: true }, STAND, view, () => {});
    const softPeak = wc.recoil.target.pitch;
    const hard = view.pitch;
    expect(hard).toBeGreaterThan(0);
    expect(softPeak).toBeGreaterThan(hard * 3);
    const total = (softPeak + hard) / DEG;
    // 4.94 pattern units x (2.325 + 0.35) x 0.34 deg x 1.15 from the hip = 5.2 deg, plus the
    // slightly upward random part.
    expect(total).toBeGreaterThan(4.4);
    expect(total).toBeLessThan(6.6);
    for (let i = 0; i < 120; i++) wc.tick(DT, IDLE, STAND, view, () => {});
    expect(Math.abs(wc.recoil.target.pitch)).toBeLessThan(softPeak * 0.02);
    expect(view.pitch).toBeCloseTo(hard, 9);
  });

  it('widens the cone in the air and tightens it when aiming', () => {
    const wc = ready('wasp');
    drive(
      wc,
      1,
      () => ({}),
      () => ({ ...STAND, stance: 'air' }),
    );
    expect(wc.spread).toBeCloseTo(7, 1);
    drive(wc, 1, () => ({ adsHeld: true }));
    expect(wc.spread).toBeCloseTo(0.35, 1);
  });
});
