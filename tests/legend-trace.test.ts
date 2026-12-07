import { Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { BotBrain, PERSONALITIES } from '../src/ai/brain';
import { Island, POIS } from '../src/br/island';
import { addIslandPhysics } from '../src/br/islandWorld';
import { type Controller, Match } from '../src/br/match';
import type { Soldier } from '../src/br/soldier';
import { buildIslandMap, type IslandMap } from '../src/br/structures';
import { attachKits } from '../src/legends';
import { HUNT, SCAN, ScanEffect, SPOOR, spoorOf, TraceKit } from '../src/legends/trace';
import { DEFAULT_MOVE } from '../src/sim/movement/params';
import { initPhysics, PhysicsWorld } from '../src/sim/physics';
import { WeaponInstance } from '../src/sim/weapons/weapon';

/**
 * TRACE: the pulse reveals what is in its cone and nothing behind, the hunt reveals everyone
 * close and recharges the pulse fast, footprints are recorded and expire, and bots use it all.
 */

let island: Island;
let map: IslandMap;
let phys: PhysicsWorld;

beforeAll(async () => {
  await initPhysics();
  island = new Island(7);
  map = buildIslandMap(island);
  phys = new PhysicsWorld(-DEFAULT_MOVE.gravity, 1 / 120);
  addIslandPhysics(phys, {
    island,
    map,
    level: { name: 't', prims: map.chunks.flatMap((c) => c.prims), ziplines: [], spawn: { pos: [0, 0, 0], yaw: 0 } },
  } as any);
});

const DT = 1 / 120;
const roster = Array.from({ length: 24 }, (_, i) => ({ name: `T${i + 1}`, legend: 'trace' }));

function newMatch(teams = 3, teamSize = 1, seed = 13) {
  const m = new Match(phys, island, map.loot, { seed, teams, teamSize, roster });
  attachKits(m);
  for (const s of m.soldiers) m.controllers.set(s.id, { think() {} });
  return m;
}

const kitOf = (s: Soldier) => s.kit as TraceKit;

function place(s: Soldier, x: number, z: number, yaw = 0) {
  s.state = 'alive';
  s.yaw = yaw;
  s.pitch = 0;
  s.mover.teleport(new Vector3(x, island.heightAt(x, z) + 0.05, z));
  s.updateHitbox();
}

/** Open, fairly flat land around a point of interest with room to walk. */
function openSpot(): { x: number; z: number } {
  for (const p of POIS)
    for (let k = 0; k < 40; k++) {
      const x = p.x + ((k * 37) % 120) - 60;
      const z = p.z + ((k * 53) % 120) - 60;
      if (!island.isLand(x, z, 30)) continue;
      const h = island.heightAt(x, z);
      if ([-20, 20].some((d) => Math.abs(island.heightAt(x + d, z) - h) > 3 || Math.abs(island.heightAt(x, z + d) - h) > 3))
        continue;
      return { x, z };
    }
  throw new Error('no open spot');
}

function run(m: Match, seconds: number, each?: () => void) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    m.tick(DT);
    each?.();
  }
}

function keys(o: { fwd?: number } = {}) {
  const c = {
    tactical: false,
    ultimate: false,
    fwd: o.fwd ?? 0,
    think(_s: Soldier, _m: Match, _dt: number, it: Parameters<Controller['think']>[3]) {
      it.tactical = c.tactical;
      it.ultimate = c.ultimate;
      it.move.fwd = c.fwd;
      c.tactical = c.ultimate = false;
    },
  };
  return c;
}

describe('TRACE', () => {
  it('PULSE SCAN reveals enemies in its cone through walls, not those behind or beside', () => {
    const m = newMatch(5);
    const [t, ahead, far, behind, beside] = [1, 2, 3, 4, 5].map((i) => m.soldier(i)!);
    const { x, z } = openSpot();
    place(t, x, z);
    place(ahead, x + 6, z - 40);
    place(far, x, z - 75);
    place(behind, x + 2, z + 20);
    place(beside, x + 30, z - 5);
    const kt = keys();
    m.controllers.set(t.id, kt);
    kt.tactical = true;
    let cue: any = null;
    run(m, DT, () => (cue ??= m.events.find((e) => e.type === 'kit' && e.name === 'scanPulse')));
    expect(kitOf(t).tactical.charges).toBe(0);
    expect(ahead.revealedTo(t.team, m.time)).toBe(true);
    expect(far.revealedTo(t.team, m.time)).toBe(false);
    expect(behind.revealedTo(t.team, m.time)).toBe(false);
    expect(beside.revealedTo(t.team, m.time)).toBe(false);
    expect(cue?.count).toBe(1);
    expect(kitOf(t).lastScanFound).toBe(1);
    const scan = m.effects.find((e) => e.kind === 'scan') as ScanEffect;
    expect(scan.found).toEqual([ahead]);
    // The reveal lasts 4 s, the sweep 1.2 s.
    run(m, SCAN.sweep + 0.05);
    expect(m.effects.includes(scan)).toBe(false);
    run(m, SCAN.reveal - SCAN.sweep - 0.3);
    expect(ahead.revealedTo(t.team, m.time)).toBe(true);
    run(m, 0.5);
    expect(ahead.revealedTo(t.team, m.time)).toBe(false);
    // Recharges in 25 s.
    run(m, 25 - SCAN.reveal - 0.5);
    expect(kitOf(t).tactical.ready).toBe(false);
    run(m, 0.7);
    expect(kitOf(t).tactical.ready).toBe(true);
  });

  it('HUNT: faster, reveals every enemy within 60 m for 25 s, and the pulse recharges 4x', () => {
    const m = newMatch(3);
    const [t, near, far] = [1, 2, 3].map((i) => m.soldier(i)!);
    const { x, z } = openSpot();
    place(t, x, z);
    place(near, x + 30, z + 35);
    place(far, x - 70, z + 10);
    const kt = keys();
    m.controllers.set(t.id, kt);
    const k = kitOf(t);
    expect(k.ultimate.ready).toBe(false);
    k.ultimate.fill();
    kt.ultimate = true;
    let started = false;
    run(m, 0.5, () => (started ||= m.events.some((e) => e.type === 'kit' && e.name === 'huntStart')));
    expect(started).toBe(true);
    expect(k.hunting).toBe(true);
    expect(k.ultimate.active).toBeGreaterThan(0.95);
    expect(near.revealedTo(t.team, m.time)).toBe(true);
    expect(far.revealedTo(t.team, m.time)).toBe(false);
    expect(t.speedMul).toBeCloseTo(HUNT.speed);
    // Walking speed goes up too (the mover scales by speedMul).
    kt.fwd = 1;
    let vmax = 0;
    run(m, 1, () => (vmax = Math.max(vmax, t.mover.hSpeed())));
    // The far enemy walks into range and shows up within a refresh.
    place(far, x - 40, z + 10);
    run(m, HUNT.refresh + DT);
    expect(far.revealedTo(t.team, m.time)).toBe(true);

    // Pulse: used, then back in 25 / 4 s while hunting.
    kt.fwd = 0;
    kt.tactical = true;
    run(m, DT);
    expect(k.tactical.charges).toBe(0);
    run(m, 25 / HUNT.scanRate - 0.3);
    expect(k.tactical.ready).toBe(false);
    run(m, 0.4);
    expect(k.tactical.ready).toBe(true);

    // The hunt ends after 25 s: reveals lapse, speed back to normal, the ultimate recharges again.
    let ended = false;
    run(m, HUNT.time, () => (ended ||= m.events.some((e) => e.type === 'kit' && e.name === 'huntEnd')));
    expect(ended).toBe(true);
    expect(k.hunting).toBe(false);
    expect(k.ultimate.active).toBe(-1);
    expect(t.speedMul).toBe(1);
    run(m, 0.6);
    expect(near.revealedTo(t.team, m.time)).toBe(false);
    expect(k.ultimate.progress).toBeGreaterThan(0);

    // A clean comparison of speed: hunting vs not, same walk.
    const m2 = newMatch(2);
    const [t2] = [m2.soldier(1)!];
    place(t2, x, z);
    const k2 = keys({ fwd: 1 });
    m2.controllers.set(t2.id, k2);
    let v2 = 0;
    run(m2, 1, () => (v2 = Math.max(v2, t2.mover.hSpeed())));
    expect(vmax).toBeGreaterThan(v2 * 1.15);
  });

  it('HUNT stops when TRACE is knocked down', () => {
    const m = newMatch(2, 2);
    const [t, mate, e] = [1, 2, 3].map((i) => m.soldier(i)!);
    const { x, z } = openSpot();
    place(t, x, z);
    place(mate, x + 3, z);
    place(e, x + 20, z - 20);
    const kt = keys();
    m.controllers.set(t.id, kt);
    kitOf(t).ultimate.fill();
    kt.ultimate = true;
    run(m, 0.2);
    expect(kitOf(t).hunting).toBe(true);
    t.health.shield = 0;
    m.damage(t, 200, e, 'body', t.eye, new Vector3(0, 0, -1), e.eye);
    expect(t.state).toBe('downed');
    expect(kitOf(t).hunting).toBe(false);
    expect(m.events.some((ev) => ev.type === 'kit' && ev.name === 'huntEnd')).toBe(true);
  });

  it('SPOOR records footprints of walking soldiers, a stride apart, and they expire after 40 s', () => {
    const m = newMatch(2);
    const [t, e] = [m.soldier(1)!, m.soldier(2)!];
    const { x, z } = openSpot();
    place(t, x, z);
    place(e, x + 10, z, Math.PI / 2);
    m.controllers.set(e.id, keys({ fwd: 1 }));
    run(m, 4);
    const st = spoorOf(m);
    const n = st.countFor(t.team);
    const walked = e.mover.pos.distanceTo(new Vector3(x + 10, e.mover.pos.y, z));
    expect(walked).toBeGreaterThan(8);
    // One print per stride walked (give or take the first and the last).
    expect(n).toBeGreaterThan(walked / SPOOR.stride - 3);
    expect(n).toBeLessThanOrEqual(walked / SPOOR.stride + 1);
    // Prints alternate feet, point the way walked (yaw PI/2 walks along -X), and sit on the ground.
    const k0 = st.index(0);
    const k1 = st.index(1);
    expect(st.side[k0]).toBe(-st.side[k1]);
    expect(st.dx[k0]).toBeLessThan(-0.9);
    expect(Math.abs(st.y[k0] - island.heightAt(st.x[k0], st.z[k0]))).toBeLessThan(0.5);
    // TRACE's own team (standing still) left none; bots find the fresh ones.
    expect(st.countFor(e.team)).toBe(0);
    expect(st.freshest(t.mover.pos, 30, t.team, 10, m.time)).toBeGreaterThanOrEqual(0);
    expect(st.freshest(t.mover.pos, 30, e.team, 10, m.time)).toBe(-1);
    // Stop and wait: everything older than 40 s goes.
    m.controllers.set(e.id, keys());
    run(m, SPOOR.life - 4);
    expect(st.countFor(t.team)).toBeGreaterThan(0);
    expect(st.freshest(t.mover.pos, 30, t.team, 10, m.time)).toBe(-1);
    run(m, 5);
    expect(st.countFor(t.team)).toBe(0);
    expect(st.size).toBe(0);
  });

  it('bots hunt, scan lost targets and follow tracks in a 2-minute bot skirmish', () => {
    const { m, stats } = skirmish(3, 120);
    console.log('TRACE skirmish', stats);
    expect(stats.scans).toBeGreaterThan(0);
    expect(stats.found).toBeGreaterThan(0);
    expect(stats.hunts).toBeGreaterThan(0);
    expect(stats.prints).toBeGreaterThan(100);
    expect(m.time).toBeGreaterThan(60);
  }, 120_000);
});

/** Four bot squads of TRACEs around an open area, armed, ultimates ready, for `seconds`. */
function skirmish(seed: number, seconds: number) {
  const m = newMatch(4, 2, seed);
  const c = POIS.find((p) => p.id === 'relay')!;
  let i = 0;
  for (const s of m.soldiers) {
    const team = s.team - 1;
    const a = (team / 4) * Math.PI * 2 + 0.4;
    const x = c.x + Math.cos(a) * 45 + (i % 2) * 3;
    const z = c.z + Math.sin(a) * 45 + (i % 2) * 2;
    place(s, x, z, Math.atan2(-Math.cos(a), -Math.sin(a)));
    s.wc.give(0, WeaponInstance.of('pike', 1));
    s.inv.add('ammo_light', 160);
    kitOf(s).ultimate.fill();
    m.controllers.set(s.id, new BotBrain(PERSONALITIES[(s.id + seed) % PERSONALITIES.length], seed * 100 + s.id));
    i++;
  }
  m.phase = 'playing';
  const stats = { scans: 0, found: 0, hunts: 0, knocks: 0, prints: 0 };
  run(m, seconds, () => {
    for (const e of m.events) {
      if (e.type === 'ability' && e.slot === 'tactical') stats.scans++;
      if (e.type === 'ability' && e.slot === 'ultimate') stats.hunts++;
      if (e.type === 'kit' && e.name === 'scanPulse') stats.found += (e as { count?: number }).count ?? 0;
      if (e.type === 'knock') stats.knocks++;
    }
  });
  stats.prints = spoorOf(m).total;
  return { m, stats };
}
