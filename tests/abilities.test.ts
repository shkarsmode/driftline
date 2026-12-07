import { Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { BotBrain, PERSONALITIES } from '../src/ai/brain';
import { type Effect, segmentCrossesSphere, segmentNearPoint } from '../src/br/abilities';
import { Island, POIS } from '../src/br/island';
import { addIslandPhysics } from '../src/br/islandWorld';
import { Match } from '../src/br/match';
import type { Soldier } from '../src/br/soldier';
import { buildIslandMap, type IslandMap } from '../src/br/structures';
import { attachKits } from '../src/legends';
import { Charge } from '../src/legends/common';
import { DEFAULT_MOVE } from '../src/sim/movement/params';
import { initPhysics, PhysicsWorld } from '../src/sim/physics';
import { WeaponInstance } from '../src/sim/weapons/weapon';
import { WEAPONS } from '../src/sim/weapons/defs';

/**
 * The ability framework the legend kits build on: charges, phase, shot barriers, smoke
 * against bot sight, reveals, and every kit running in a bot match without errors.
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

const LEGENDS = ['tether', 'veil', 'salvo', 'bastion', 'trace'];
const roster = Array.from({ length: 24 }, (_, i) => ({ name: `S${i + 1}`, legend: LEGENDS[i % LEGENDS.length] }));
const newMatch = (teams = 2) => new Match(phys, island, map.loot, { seed: 11, teams, teamSize: 1, roster });

/** Stand a soldier on open ground near a point of interest, facing -Z. */
function place(s: Soldier, x: number, z: number) {
  s.state = 'alive';
  s.yaw = 0;
  s.pitch = 0;
  s.mover.teleport(new Vector3(x, island.heightAt(x, z) + 0.2, z));
}

/** Find a flat open spot: two points 20 m apart along Z with a clear line between them. */
function openSpot(m: Match): { x: number; z: number } {
  for (const p of POIS)
    for (let k = 0; k < 40; k++) {
      const x = p.x + ((k * 37) % 120) - 60;
      const z = p.z + ((k * 53) % 120) - 60;
      if (!island.isLand(x, z, 10)) continue;
      const a = new Vector3(x, island.heightAt(x, z) + 1.3, z);
      const b = new Vector3(x, island.heightAt(x, z - 20) + 1.3, z - 20);
      if (Math.abs(a.y - b.y) > 1) continue;
      const d = b.clone().sub(a);
      const len = d.length();
      if (!m.phys.raycast(a, d.divideScalar(len), len)) return { x, z };
    }
  throw new Error('no open spot');
}

/** Shooter at (x, z) aims along -Z at a target 20 m away; fires one PIKE round per call. */
function duel(m: Match) {
  const [a, b] = [m.soldier(1)!, m.soldier(2)!];
  const { x, z } = openSpot(m);
  place(a, x, z);
  place(b, x, z - 20);
  for (const s of m.soldiers) s.updateHitbox();
  const shoot = () => {
    const eye = a.eye.clone();
    const chest = b.mover.pos.clone().setY(b.mover.pos.y + 1.2);
    m.fire(a, eye, chest.sub(eye).normalize(), 'pike');
    for (let i = 0; i < 30; i++) {
      m.projectiles.tick(1 / 120, m.soldiers);
      for (const h of m.projectiles.events)
        if (h.kind === 'shield') (h.blocker as Effect).onShot?.(m, h);
        else if (h.target) m.damage(h.target as Soldier, h.damage, a, h.zone ?? 'body', h.point, h.normal, eye, 'pike');
      const kinds = m.projectiles.events.map((h) => h.kind);
      m.projectiles.events.length = 0;
      if (kinds.length) return kinds[0];
    }
    return 'none';
  };
  return { a, b, shoot };
}

describe('ability framework', () => {
  it('charges recharge, hold several, and start ultimates part full', () => {
    const c = new Charge(10, 2);
    expect(c.charges).toBe(2);
    expect(c.use()).toBe(true);
    expect(c.use()).toBe(true);
    expect(c.use()).toBe(false);
    c.tick(5);
    expect(c.progress).toBeCloseTo(0.5);
    expect(c.cooldownLeft).toBeCloseTo(5);
    c.tick(5);
    expect(c.charges).toBe(1);
    c.tick(20);
    expect(c.charges).toBe(2);
    expect(c.progress).toBe(1);
    const u = new Charge(100, 1, 0.35);
    expect(u.charges).toBe(0);
    expect(u.progress).toBeCloseTo(0.35);
  });

  it('geometry helpers find sphere crossings both ways', () => {
    const c = new Vector3(0, 0, 0);
    const o = new Vector3(-10, 0, 0);
    const d = new Vector3(1, 0, 0);
    expect(segmentCrossesSphere(o, d, 20, c, 4)).toBeCloseTo(6);
    // From inside going out.
    expect(segmentCrossesSphere(new Vector3(0, 0, 0), d, 20, c, 4)).toBeCloseTo(4);
    expect(segmentCrossesSphere(o, d, 5, c, 4)).toBe(-1);
    expect(segmentNearPoint(o, new Vector3(10, 0, 0), new Vector3(0, 1, 0), 1.5)).toBe(true);
    expect(segmentNearPoint(o, new Vector3(10, 0, 0), new Vector3(0, 3, 0), 1.5)).toBe(false);
  });

  it('a soldier out of phase is not hit and takes no damage', () => {
    const m = newMatch();
    const { b, shoot } = duel(m);
    expect(shoot()).toBe('target');
    const hp = b.health.hp + b.health.shield;
    expect(hp).toBeLessThan(150);
    b.phased = 1;
    b.updateHitbox();
    expect(shoot()).not.toBe('target');
    m.damage(b, 50, m.soldier(1)!, 'body', b.mover.pos, new Vector3(0, 0, -1), null);
    expect(b.health.hp + b.health.shield).toBe(hp);
  });

  it('an effect with blocksShot stops bullets on it', () => {
    const m = newMatch();
    const { a, b, shoot } = duel(m);
    const center = a.mover.pos
      .clone()
      .lerp(b.mover.pos, 0.5)
      .setY(a.mover.pos.y + 1);
    let stopped = 0;
    const wall: Effect = {
      id: m.nextEffectId(),
      kind: 'test-wall',
      owner: b,
      team: b.team,
      pos: center,
      born: m.time,
      tick: () => true,
      blocksShot: (_p, from, dir, len) => segmentCrossesSphere(from, dir, len, center, 3),
      onShot: () => stopped++,
    };
    m.addEffect(wall);
    const hp = b.health.hp + b.health.shield;
    expect(shoot()).toBe('shield');
    expect(stopped).toBe(1);
    expect(b.health.hp + b.health.shield).toBe(hp);
  });

  it('smoke hides a soldier from bots, a reveal shows it through anything', () => {
    const m = newMatch();
    const { a, b } = duel(m);
    // a is a bot looking at b (straight ahead along -Z).
    const brain = new BotBrain(PERSONALITIES[1], 3);
    m.controllers.set(a.id, brain);
    m.controllers.set(b.id, { think() {} });
    const smokeAt = a.mover.pos
      .clone()
      .lerp(b.mover.pos, 0.5)
      .setY(a.mover.pos.y + 1.3);
    const smoke: Effect = {
      id: m.nextEffectId(),
      kind: 'test-smoke',
      owner: b,
      team: b.team,
      pos: smokeAt,
      born: m.time,
      tick: () => true,
      blocksSight: (p, q) => segmentNearPoint(p, q, smokeAt, 3),
    };
    m.addEffect(smoke);
    m.phase = 'playing';
    for (let i = 0; i < 60; i++) m.tick(1 / 120);
    expect(brain.target?.visible ?? false).toBe(false);
    m.reveal(b, a.team, 3);
    for (let i = 0; i < 60; i++) m.tick(1 / 120);
    expect(brain.target?.s).toBe(b);
    expect(brain.target?.visible).toBe(false);
  });

  it('every kit runs in a bot match without errors', () => {
    const m = new Match(phys, island, map.loot, { seed: 4, teams: 10, teamSize: 2, roster });
    attachKits(m);
    for (const s of m.soldiers) m.controllers.set(s.id, new BotBrain(PERSONALITIES[s.id % PERSONALITIES.length], 100 + s.id));
    expect(m.soldiers.filter((s) => s.kit).length).toBe(16);
    for (const s of m.soldiers) if (s.legend !== 'tether') s.wc.slots[0] = new WeaponInstance(WEAPONS.pike, 1);
    for (let i = 0; i < 120 * 120 && m.phase !== 'ended'; i++) m.tick(1 / 120);
    expect(m.time).toBeGreaterThan(60);
  }, 120_000);
});
