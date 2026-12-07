import { Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { Inventory } from '../src/br/inventory';
import { Island, POIS } from '../src/br/island';
import { type Controller, type Intent, Match } from '../src/br/match';
import { Ring, RING_ROUNDS } from '../src/br/ring';
import type { Soldier } from '../src/br/soldier';
import { buildIslandMap, type IslandMap } from '../src/br/structures';
import { addIslandPhysics } from '../src/br/islandWorld';
import { initPhysics, PhysicsWorld } from '../src/sim/physics';
import { DEFAULT_MOVE } from '../src/sim/movement/params';
import { rng } from '../src/sim/weapons/recoil';
import { WeaponInstance } from '../src/sim/weapons/weapon';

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

const roster = Array.from({ length: 24 }, (_, i) => ({ name: `S${i + 1}`, legend: 'tether' }));
const newMatch = (teams = 3) => new Match(phys, island, map.loot, { seed: 5, teams, teamSize: 2, roster });

/** Put a soldier on the ground at a point of interest, standing. */
function place(m: Match, s: Soldier, poi = 3, dx = 0, dz = 0) {
  const p = POIS[poi];
  const x = p.x + dx;
  const z = p.z + dz;
  s.state = 'alive';
  s.mover.teleport(new Vector3(x, island.heightAt(x, z) + 0.2, z));
  for (let i = 0; i < 30; i++)
    s.mover.tick(
      {
        fwd: 0,
        side: 0,
        yaw: 0,
        pitch: 0,
        jump: false,
        jumpHeld: false,
        crouch: false,
        crouchPressed: false,
        sprint: false,
        use: false,
      },
      1 / 120,
    );
}

const at = new Vector3();
const dir = new Vector3(0, 0, -1);
const hit = (m: Match, target: Soldier, amount: number, attacker: Soldier | null, zone: 'body' | 'head' = 'body') =>
  m.damage(target, amount, attacker, zone, at.copy(target.mover.pos), dir, attacker ? attacker.eye.clone() : null, 'pike');

describe('inventory', () => {
  it('stacks, fills slots and reports room', () => {
    const inv = new Inventory();
    expect(inv.capacity).toBe(8);
    expect(inv.add('ammo_light', 130)).toBe(0);
    expect(inv.slots.map((s) => s.count)).toEqual([60, 60, 10]);
    expect(inv.add('patch', 10)).toBe(0);
    expect(inv.count('patch')).toBe(10);
    expect(inv.remove('ammo_light', 15)).toBe(15);
    expect(inv.count('ammo_light')).toBe(115);
    inv.packLevel = 0;
    expect(inv.room('stim')).toBe(6 * (8 - inv.slots.length));
  });

  it('charges the shield core with damage dealt', () => {
    const inv = new Inventory();
    expect(inv.addCharge(300)).toBe(0);
    expect(inv.addCharge(200)).toBe(2);
    expect(inv.addCharge(1300)).toBe(3);
    expect(inv.shieldLevel).toBe(3);
  });
});

describe('ring', () => {
  it('shrinks through every round to nothing, each circle inside the last', () => {
    const r = new Ring(rng(3), () => true);
    let prev = { ...r.to };
    let t = 0;
    while (r.phase !== 'done' && t < 3000) {
      r.tick(0.5);
      t += 0.5;
      if (r.to.r !== prev.r) {
        expect(Math.hypot(r.to.x - r.from.x, r.to.z - r.from.z) + r.to.r).toBeLessThanOrEqual(r.from.r + 1e-6);
        prev = { ...r.to };
      }
    }
    const total = RING_ROUNDS.reduce((a, b) => a + b.wait + b.close, 0);
    expect(r.phase).toBe('done');
    expect(Math.abs(t - total)).toBeLessThan(1);
    expect(r.now.r).toBeCloseTo(0, 5);
  });
});

describe('match', () => {
  it('fills the island with loot', () => {
    const m = newMatch();
    expect(m.loot.items.size).toBeGreaterThan(300);
  });

  it('knocks first, kills the last one standing, and boxes their gear', () => {
    const m = newMatch();
    const [a, b] = m.team(1).members;
    const [c, d] = m.team(2).members;
    for (const s of [a, b, c, d]) place(m, s, 3, s.id * 3, 0);
    c.wc.slots[0] = WeaponInstance.of('brute', 2);
    // 50 shield then 100 health: the last point knocks C because D can still fight.
    hit(m, c, 50, a);
    expect(c.health.shield).toBe(0);
    hit(m, c, 100, a);
    expect(c.state).toBe('downed');
    expect(a.stats.knocks).toBe(1);
    expect(m.feed.at(-1)?.kind).toBe('knock');
    // Finishing a downed soldier takes 100 bleed-out health.
    hit(m, c, 100, a);
    expect(c.state).toBe('dead');
    expect(a.stats.kills).toBe(1);
    const box = m.loot.boxById(c.boxId)!;
    expect(box.items.some((i) => i.stack.item === 'w_brute')).toBe(true);
    expect(box.items.some((i) => i.stack.item === 'patch')).toBe(true);
    // D is the last one: no knock, straight out, and the team is placed.
    hit(m, d, 150, b);
    expect(d.state).toBe('dead');
    expect(m.team(2).placement).toBe(3);
  });

  it('wipes a team when the last standing member falls with a teammate down', () => {
    const m = newMatch();
    const [a] = m.team(1).members;
    const [c, d] = m.team(2).members;
    for (const s of [a, c, d]) place(m, s, 2, s.id * 3, 0);
    hit(m, c, 150, a);
    expect(c.state).toBe('downed');
    hit(m, d, 150, a);
    expect(d.state).toBe('dead');
    expect(c.state).toBe('dead');
    expect(m.team(2).placement).toBeGreaterThan(0);
  });

  it('revives a teammate held for five seconds, back with 20 health', () => {
    const m = newMatch();
    const [a, b] = m.team(1).members;
    const [c] = m.team(2).members;
    for (const s of [a, b, c]) place(m, s, 6, s.id * 1.2, 0);
    hit(m, b, 150, c);
    expect(b.state).toBe('downed');
    const reviver: Controller = {
      think(s: Soldier, _m: Match, _dt: number, it: Intent) {
        if (s === a) it.revive = b.id;
      },
    };
    m.controllers.set(a.id, reviver);
    for (let i = 0; i < 120 * 4.9; i++) m.tick(1 / 120);
    expect(b.state).toBe('downed');
    for (let i = 0; i < 120 * 0.2; i++) m.tick(1 / 120);
    expect(b.state).toBe('alive');
    expect(b.health.hp).toBe(20);
    expect(a.stats.revives).toBe(1);
  });

  it('heals over the item time and uses one up', () => {
    const m = newMatch();
    const [a] = m.team(1).members;
    place(m, a, 4, 30, 12);
    a.health.shield = 10;
    a.health.hp = 50;
    expect(a.startHeal('patch')).toBe(true);
    for (let i = 0; i < 120 * 2.4; i++) m.tick(1 / 120);
    expect(a.health.shield).toBe(10);
    for (let i = 0; i < 120 * 0.2; i++) m.tick(1 / 120);
    expect(a.health.shield).toBe(35);
    expect(a.inv.count('patch')).toBe(3);
    expect(a.startHeal('stim')).toBe(true);
    for (let i = 0; i < 120 * 4.1; i++) m.tick(1 / 120);
    expect(a.health.hp).toBe(75);
  });

  it('bleeds out after 90 s and credits the knock', () => {
    const m = newMatch();
    const [a] = m.team(1).members;
    const [c] = m.team(2).members;
    for (const s of [a, c]) place(m, s, 5, s.id * 2, 0);
    hit(m, c, 150, a);
    expect(c.state).toBe('downed');
    expect(c.bleedLeft).toBe(90);
    for (let i = 0; i < 120 * 91; i++) m.tick(1 / 120);
    expect(c.state).toBe('dead');
    expect(a.stats.kills).toBe(1);
  });

  it('swaps weapons and shield cores, and fills ammo up to the room left', () => {
    const m = newMatch();
    const [a] = m.team(1).members;
    place(m, a, 3);
    const p = a.mover.pos.clone();
    const gun = m.loot.add({ item: 'w_wasp', count: 1, tier: 3, mag: 26 }, p);
    expect(m.take(a, gun.uid)).toBe(true);
    expect(a.wc.slots[0]?.def.id).toBe('wasp');
    const core = m.loot.add({ item: 'shield3', count: 1, mag: 100 }, p);
    expect(m.take(a, core.uid)).toBe(true);
    expect(a.inv.shieldLevel).toBe(3);
    expect(a.health.shield).toBe(100);
    // The old level 1 core is now on the ground next to the soldier.
    expect(m.loot.near(p, 3).some((g) => g.stack.item === 'shield1')).toBe(true);
    const far = m.loot.add({ item: 'ammo_light', count: 20 }, p.clone().add(new Vector3(10, 0, 0)));
    expect(m.take(a, far.uid)).toBe(false);
  });

  it('hurts soldiers outside the ring through their shields', () => {
    const m = newMatch();
    const [a] = m.team(1).members;
    place(m, a, 0);
    // Shrink the ring to nothing far away so the soldier is outside.
    Object.assign(m.ring.now, { x: 300, z: -300, r: 10 });
    m.ring.phase = 'wait';
    m.ring.t = 0;
    m.ship.t = 10;
    const shield = a.health.shield;
    for (let i = 0; i < 120 * 3.05; i++) m.tick(1 / 120);
    expect(a.health.shield).toBe(shield);
    expect(a.health.hp).toBe(100 - 2 * m.ring.damage);
  });

  it('flies everyone in, they jump, skydive and land standing', () => {
    const m = newMatch(2);
    const jumper: Controller = {
      think(s, match, _dt, it) {
        // Jump once the ship is over the middle of the island.
        if (s.state === 'dropship' && Math.hypot(match.ship.pos.x, match.ship.pos.z) < 200) it.jump = true;
        if (s.state === 'skydive') {
          it.move.fwd = 1;
          it.move.pitch = -1.2;
        }
      },
    };
    for (const s of m.soldiers) m.controllers.set(s.id, jumper);
    for (let i = 0; i < 120 * 60 && m.soldiers.some((s) => s.state !== 'alive'); i++) m.tick(1 / 120);
    for (const s of m.soldiers) {
      expect(s.state).toBe('alive');
      expect(s.mover.pos.y).toBeGreaterThan(-1);
    }
    expect(m.phase).toBe('playing');
  });
});
