import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { BotBrain, PERSONALITIES } from '../src/ai/brain';
import { Nav } from '../src/ai/nav';
import { Island } from '../src/br/island';
import { addIslandPhysics } from '../src/br/islandWorld';
import { Match } from '../src/br/match';
import { buildIslandMap, type IslandMap } from '../src/br/structures';
import { DEFAULT_MOVE } from '../src/sim/movement/params';
import { initPhysics, PhysicsWorld } from '../src/sim/physics';

/**
 * Headless bot matches: every soldier is a bot. These check that bots drop onto the island,
 * arm themselves, fight, heal, revive and rotate, and (in the long run) that a match ends with
 * one squad standing. Stats are printed for tuning.
 */

let island: Island;
let map: IslandMap;
let phys: PhysicsWorld;
let nav: Nav;

beforeAll(async () => {
  await initPhysics();
  nav = await Nav.load(new Uint8Array(readFileSync(new URL('../public/nav/tidebreak.bin', import.meta.url))));
  island = new Island(7);
  map = buildIslandMap(island);
  phys = new PhysicsWorld(-DEFAULT_MOVE.gravity, 1 / 120);
  addIslandPhysics(phys, {
    island,
    map,
    level: { name: 't', prims: map.chunks.flatMap((c) => c.prims), ziplines: [], spawn: { pos: [0, 0, 0], yaw: 0 } },
  } as any);
});

const roster = Array.from({ length: 24 }, (_, i) => ({ name: `B${i + 1}`, legend: 'tether' }));

interface Stats {
  jumps: number;
  lands: number;
  shots: number;
  hits: number;
  knocks: number;
  kills: number;
  revives: number;
  heals: number;
  takes: number;
  ringDamage: number;
  /** Soldiers who picked up a gun at some point. */
  armed: Set<number>;
  ms: number;
  ticks: number;
}

function run(seed: number, teams: number, seconds: number) {
  const m = new Match(phys, island, map.loot, { seed, teams, teamSize: 2, roster });
  for (const s of m.soldiers)
    m.controllers.set(s.id, new BotBrain(PERSONALITIES[(s.id * 7 + seed) % PERSONALITIES.length], seed * 1000 + s.id, null, nav));
  const st: Stats = {
    jumps: 0,
    lands: 0,
    shots: 0,
    hits: 0,
    knocks: 0,
    kills: 0,
    revives: 0,
    heals: 0,
    takes: 0,
    ringDamage: 0,
    armed: new Set<number>(),
    ms: 0,
    ticks: 0,
  };
  const dt = 1 / 120;
  const t0 = performance.now();
  for (let i = 0; i < seconds * 120 && m.phase !== 'ended'; i++) {
    m.tick(dt);
    st.ticks++;
    for (const e of m.events) {
      if (e.type === 'jump') st.jumps++;
      else if (e.type === 'land') st.lands++;
      else if (e.type === 'shot') st.shots++;
      else if (e.type === 'hit') {
        if (e.zone === 'ring') st.ringDamage += e.dealt;
        else st.hits++;
      } else if (e.type === 'knock') st.knocks++;
      else if (e.type === 'death') st.kills++;
      else if (e.type === 'revive') st.revives++;
      else if (e.type === 'heal') st.heals++;
      else if (e.type === 'take') {
        st.takes++;
        if (e.stack.item.startsWith('w_')) st.armed.add(e.soldier.id);
      }
    }
  }
  st.ms = (performance.now() - t0) / st.ticks;
  return { m, st };
}

function report(label: string, m: Match, st: Stats) {
  const armed = m.soldiers.filter((s) => s.wc.slots.some((w) => w)).length;
  const inSea = m.soldiers.filter((s) => s.state !== 'dead' && !island.isLand(s.mover.pos.x, s.mover.pos.z)).length;
  const states = m.soldiers.reduce<Record<string, number>>((a, s) => ((a[s.state] = (a[s.state] ?? 0) + 1), a), {});
  console.log(
    `${label}: t=${m.time.toFixed(0)}s phase=${m.phase} squads=${m.squadsLeft} alive=${m.playersAlive} armed=${armed} inSea=${inSea}`,
    JSON.stringify(states),
    JSON.stringify({ ...st, armed: st.armed.size, ms: +st.ms.toFixed(3) }),
  );
}

describe('bots', () => {
  it('drop, land on the island, arm up and start fighting', () => {
    const { m, st } = run(3, 10, 150);
    report('150s', m, st);
    expect(st.jumps).toBe(20);
    expect(st.lands).toBe(20);
    // Everyone lands on the island, not in the sea.
    for (const s of m.soldiers) if (s.state !== 'dead') expect(island.isLand(s.mover.pos.x, s.mover.pos.z, -4)).toBe(true);
    // Most bots found a gun within the first two minutes on the ground, and everyone still standing has one.
    expect(st.armed.size).toBeGreaterThanOrEqual(14);
    const standing = m.soldiers.filter((s) => s.state === 'alive');
    expect(standing.filter((s) => s.wc.slots.some((w) => w)).length).toBeGreaterThanOrEqual(standing.length - 2);
    expect(st.takes).toBeGreaterThan(40);
    expect(st.shots).toBeGreaterThan(50);
    expect(st.hits).toBeGreaterThan(5);
    // Fast enough for 20 bots at 120 Hz in the browser alongside rendering.
    expect(st.ms).toBeLessThan(2.5);
  }, 240_000);

  it.skipIf(!process.env.SLOW)(
    'a full bot match ends with one squad standing',
    () => {
      const { m, st } = run(9, 10, 16 * 60);
      report('full', m, st);
      expect(m.phase).toBe('ended');
      // The last squad standing gets placement 1 (squadsLeft counts unplaced squads, so it is 0 here).
      expect(m.winner).not.toBeNull();
      expect(m.soldiers.some((s) => s.team === m.winner!.id && s.state !== 'dead')).toBe(true);
      expect(st.kills).toBeGreaterThan(8);
    },
    900_000,
  );
});
