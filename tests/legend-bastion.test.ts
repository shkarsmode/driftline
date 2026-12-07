import { Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { BotBrain, PERSONALITIES } from '../src/ai/brain';
import type { Effect } from '../src/br/abilities';
import { Island, POIS } from '../src/br/island';
import { addIslandPhysics } from '../src/br/islandWorld';
import { type Controller, Match } from '../src/br/match';
import { REVIVE_TIME, type Soldier } from '../src/br/soldier';
import { buildIslandMap, type IslandMap } from '../src/br/structures';
import { attachKits } from '../src/legends';
import { BastionKit, DOME, DomeEffect, GUN_SHIELD, GunShield, SANCTUM, SanctumEffect } from '../src/legends/bastion';
import { DEFAULT_MOVE } from '../src/sim/movement/params';
import { initPhysics, PhysicsWorld } from '../src/sim/physics';
import { WeaponInstance } from '../src/sim/weapons/weapon';

/**
 * BASTION: the dome stops bullets both ways while it stands, the gun shield takes frontal
 * fire up to its hit points and comes back, the field restores shields and speeds revives,
 * and bots use all of it on their own.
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
const roster = Array.from({ length: 24 }, (_, i) => ({ name: `B${i + 1}`, legend: 'bastion' }));

function newMatch(teams = 2, teamSize = 1, seed = 11) {
  const m = new Match(phys, island, map.loot, { seed, teams, teamSize, roster });
  attachKits(m);
  // Nobody thinks unless a test says so.
  for (const s of m.soldiers) m.controllers.set(s.id, { think() {} });
  return m;
}

const kitOf = (s: Soldier) => s.kit as BastionKit;

/** Stand a soldier on the ground at (x, z) facing `yaw` (0 looks along -Z). */
function place(s: Soldier, x: number, z: number, yaw = 0) {
  s.state = 'alive';
  s.yaw = yaw;
  s.pitch = 0;
  s.mover.teleport(new Vector3(x, island.heightAt(x, z) + 0.05, z));
  s.updateHitbox();
}

/** A flat open spot: two points 20 m apart along Z with a clear line between them. */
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

function run(m: Match, seconds: number, each?: () => void) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    m.tick(DT);
    each?.();
  }
}

/** One PIKE round from `a`'s eye at `b`'s chest; resolves it like the match does. Returns what it hit. */
function shoot(m: Match, a: Soldier, b: Soldier, height = 1.2, side = 0): 'shield' | 'target' | 'world' | 'none' {
  for (const s of m.soldiers) s.updateHitbox();
  const eye = a.eye.clone();
  const aim = b.mover.pos.clone().setY(b.mover.pos.y + height);
  aim.x += side;
  m.fire(a, eye, aim.sub(eye).normalize(), 'pike');
  for (let i = 0; i < 40; i++) {
    m.projectiles.tick(DT, m.soldiers);
    const evs = [...m.projectiles.events];
    m.projectiles.events.length = 0;
    for (const h of evs)
      if (h.kind === 'shield') (h.blocker as Effect).onShot?.(m, h);
      else if (h.target) m.damage(h.target as Soldier, h.damage, a, h.zone ?? 'body', h.point, h.normal, eye, 'pike');
    if (evs.length) return evs[0].kind;
  }
  return 'none';
}

/** A controller that presses a key once on the next tick (and holds `ads` / `revive` if asked). */
function keys(o: { ads?: boolean; revive?: number } = {}) {
  const c = {
    tactical: false,
    ultimate: false,
    ads: o.ads ?? false,
    revive: o.revive ?? -1,
    think(_s: Soldier, _m: Match, _dt: number, it: Parameters<Controller['think']>[3]) {
      it.tactical = c.tactical;
      it.ultimate = c.ultimate;
      it.ads = c.ads;
      it.revive = c.revive;
      c.tactical = c.ultimate = false;
    },
  };
  return c;
}

const ehp = (s: Soldier) => s.health.hp + s.health.shield;

describe('BASTION', () => {
  it('BULWARK DOME lands where thrown and stops bullets both ways while it stands', () => {
    const m = newMatch();
    const [a, b] = [m.soldier(1)!, m.soldier(2)!];
    const { x, z } = openSpot(m);
    place(a, x, z);
    place(b, x, z - 20, Math.PI);
    const ka = keys();
    m.controllers.set(a.id, ka);
    // Look at the ground just ahead and throw.
    a.pitch = -1.2;
    ka.tactical = true;
    run(m, 0.1);
    expect(kitOf(a).tactical.charges).toBe(0);
    const dome = m.effects.find((e) => e.kind === 'dome') as DomeEffect;
    expect(dome).toBeTruthy();
    run(m, 0.6);
    expect(dome.phase).toBe('up');
    expect(dome.radius).toBeCloseTo(DOME.radius, 3);
    // It landed at the thrower's feet: the thrower is inside, the target 20 m away is not.
    expect(dome.pos.distanceTo(a.mover.pos)).toBeLessThan(2);
    expect(dome.contains(a.eye)).toBe(true);
    expect(dome.contains(b.eye)).toBe(false);
    a.pitch = 0;

    // Out through the dome, and in through it: both stop on the surface.
    const hpA = ehp(a);
    const hpB = ehp(b);
    expect(shoot(m, a, b)).toBe('shield');
    expect(shoot(m, b, a)).toBe('shield');
    expect(dome.hitCount).toBe(2);
    expect(ehp(a)).toBe(hpA);
    expect(ehp(b)).toBe(hpB);
    // The view's ripples get the points on the surface.
    expect(dome.hitPoints[0].distanceTo(dome.pos)).toBeCloseTo(DOME.radius, 1);
    // HUD: the tactical shows as running.
    expect(kitOf(a).tactical.active).toBeGreaterThan(0);

    // Down after its time: the next round goes through.
    let down = false;
    run(m, DOME.time, () => (down ||= m.events.some((e) => e.type === 'kit' && e.name === 'domeDown')));
    expect(down).toBe(true);
    expect(dome.phase).toBe('down');
    expect(shoot(m, a, b)).toBe('target');
    expect(ehp(b)).toBeLessThan(hpB);
    run(m, DOME.fall + 0.1);
    expect(m.effects.includes(dome)).toBe(false);
    expect(kitOf(a).tactical.active).toBe(-1);
  });

  it('BULWARK DOME blocks bot sight across its surface, not inside it', () => {
    const m = newMatch();
    const [a, b] = [m.soldier(1)!, m.soldier(2)!];
    const { x, z } = openSpot(m);
    place(a, x, z);
    place(b, x, z - 20, Math.PI);
    const ka = keys();
    m.controllers.set(a.id, ka);
    a.pitch = -1.2;
    ka.tactical = true;
    run(m, 0.8);
    const dome = m.effects.find((e) => e.kind === 'dome') as DomeEffect;
    const inside = dome.pos.clone().setY(dome.pos.y + 1.5);
    expect(m.blocksSight(a.eye, b.eye)).toBe(true);
    expect(m.blocksSight(inside, a.eye)).toBe(false);
    expect(m.blocksSight(b.eye, b.eye.clone().setX(b.eye.x + 10))).toBe(false);
  });

  it('GUN SHIELD rises with ADS, stops frontal fire only, breaks at 50 and comes back', () => {
    const m = newMatch();
    const [a, b] = [m.soldier(1)!, m.soldier(2)!];
    const { x, z } = openSpot(m);
    place(a, x, z);
    // b (BASTION) faces a, gun drawn, aiming down sights.
    place(b, x, z - 20, Math.PI);
    b.wc.give(0, WeaponInstance.of('pike', 1));
    const kb = keys({ ads: true });
    m.controllers.set(b.id, kb);
    const k = kitOf(b);
    expect(k.shieldUp).toBe(false);
    run(m, 0.8);
    expect(b.wc.ads).toBeGreaterThan(0.9);
    expect(k.shieldUp).toBe(true);
    const shield = m.effects.find((e) => e.kind === 'gunshield') as GunShield;
    expect(shield).toBeTruthy();

    // Frontal: stopped, the shield loses the round's damage, b loses nothing.
    const hp = ehp(b);
    expect(shoot(m, a, b)).toBe('shield');
    expect(ehp(b)).toBe(hp);
    expect(k.shieldHp).toBe(GUN_SHIELD.hp - 15);
    // At the head too (the panel covers it from the front).
    expect(shoot(m, a, b, 1.66)).toBe('shield');
    expect(k.shieldHp).toBe(GUN_SHIELD.hp - 30);
    // Legs are open (aim at one, the line between them is a gap).
    expect(shoot(m, a, b, 0.62, 0.11)).toBe('target');
    const afterLegs = ehp(b);
    expect(afterLegs).toBeLessThan(hp);

    // From behind: b turns away and the round hits b.
    b.yaw = 0;
    run(m, 0.05);
    expect(k.shieldUp).toBe(true);
    expect(shoot(m, a, b)).toBe('target');
    expect(ehp(b)).toBeLessThan(afterLegs);
    expect(k.shieldHp).toBe(GUN_SHIELD.hp - 30);

    // A teammate's round passes it: b's own team never hits it.
    b.yaw = Math.PI;
    run(m, 0.05);
    expect(shield.blocksShot({ team: b.team } as any, a.eye, new Vector3(0, 0, -1), 40)).toBe(-1);

    // Break: two more frontal rounds (20 left, then below zero).
    expect(shoot(m, a, b)).toBe('shield');
    expect(k.shieldHp).toBe(GUN_SHIELD.hp - 45);
    expect(shoot(m, a, b)).toBe('shield');
    expect(m.events.some((e) => e.type === 'kit' && e.name === 'gunShieldBreak')).toBe(true);
    expect(k.shieldHp).toBe(0);
    expect(k.shieldUp).toBe(false);
    run(m, 0.05);
    expect(m.effects.includes(shield)).toBe(false);
    const beforeOpen = ehp(b);
    expect(shoot(m, a, b)).toBe('target');
    expect(ehp(b)).toBeLessThan(beforeOpen);
    // Locked out for 8 s even while aiming, then back at full strength.
    run(m, GUN_SHIELD.lockout - 0.5);
    expect(k.shieldUp).toBe(false);
    run(m, 1);
    expect(k.shieldUp).toBe(true);
    expect(k.shieldHp).toBe(GUN_SHIELD.hp);

    // Regeneration: hit twice, nothing for 4 s, then it refills.
    expect(shoot(m, a, b)).toBe('shield');
    expect(shoot(m, a, b)).toBe('shield');
    expect(k.shieldHp).toBe(GUN_SHIELD.hp - 30);
    run(m, GUN_SHIELD.regenDelay - 0.5);
    expect(k.shieldHp).toBe(GUN_SHIELD.hp - 30);
    run(m, 1.2);
    expect(k.shieldHp).toBeGreaterThan(GUN_SHIELD.hp - 30);
    run(m, 1.5);
    expect(k.shieldHp).toBe(GUN_SHIELD.hp);

    // Lowering the sights drops it.
    kb.ads = false;
    run(m, 0.5);
    expect(k.shieldUp).toBe(false);
  });

  it('SANCTUM restores teammates shields (not enemies) and speeds up revives inside it', () => {
    const m = newMatch(2, 2);
    const [b, mate, e1, e2] = [m.soldier(1)!, m.soldier(2)!, m.soldier(3)!, m.soldier(4)!];
    const { x, z } = openSpot(m);
    place(b, x, z);
    place(mate, x + 1.5, z);
    place(e1, x - 2, z - 1, Math.PI);
    place(e2, x + 30, z - 60);
    const kb = keys();
    m.controllers.set(b.id, kb);
    const k = kitOf(b);
    expect(k.ultimate.ready).toBe(false);
    k.ultimate.fill();
    b.pitch = -1.2;
    kb.ultimate = true;
    run(m, 0.8);
    const field = m.effects.find((e) => e.kind === 'sanctum') as SanctumEffect;
    expect(field?.phase).toBe('up');
    expect(field.contains(mate.mover.pos)).toBe(true);
    expect(field.contains(e1.mover.pos)).toBe(true);
    expect(field.contains(e2.mover.pos)).toBe(false);
    b.pitch = 0;

    // Shields: about 6 per second for the teammate, none for the enemy standing in it.
    mate.health.shield = 0;
    e1.health.shield = 0;
    run(m, 5);
    expect(mate.health.shield).toBeGreaterThan(SANCTUM.shieldRate * 5 - 1.5);
    expect(mate.health.shield).toBeLessThanOrEqual(mate.health.shieldMax);
    expect(e1.health.shield).toBe(0);
    run(m, 5);
    expect(mate.health.shield).toBe(mate.health.shieldMax);

    // Revive inside: 1.5x faster.
    mate.knock(e1.id);
    m.controllers.set(b.id, keys({ revive: mate.id }));
    let t = 0;
    run(m, 4, () => {
      if (mate.state === 'downed') t += DT;
    });
    expect(mate.state).toBe('alive');
    expect(t).toBeLessThan(REVIVE_TIME / SANCTUM.revive + 0.1);
    expect(t).toBeGreaterThan(REVIVE_TIME / SANCTUM.revive - 0.2);

    // After it ends: a revive takes the normal time again.
    run(m, SANCTUM.time);
    expect(field.phase).toBe('down');
    m.controllers.set(b.id, keys());
    mate.knock(e1.id);
    m.controllers.set(b.id, keys({ revive: mate.id }));
    t = 0;
    run(m, 6, () => {
      if (mate.state === 'downed') t += DT;
    });
    expect(mate.state).toBe('alive');
    expect(t).toBeGreaterThan(REVIVE_TIME - 0.1);
  });

  it('bots raise the gun shield, throw domes and fields in a 2-minute bot skirmish', () => {
    const { m, stats } = skirmish(5, 120);
    console.log('BASTION skirmish', stats);
    expect(stats.shieldRaises).toBeGreaterThan(0);
    expect(stats.shieldBlocks).toBeGreaterThan(0);
    expect(stats.domes).toBeGreaterThan(0);
    expect(stats.domeBlocks).toBeGreaterThan(0);
    expect(stats.fields).toBeGreaterThan(0);
    expect(m.time).toBeGreaterThan(60);
  }, 120_000);
});

/**
 * Four bot squads of BASTIONs placed around an open area, armed and with their ultimates
 * ready, fighting for `seconds`. Counts what their kits did.
 */
function skirmish(seed: number, seconds: number) {
  const m = newMatch(4, 2, seed);
  const c = POIS.find((p) => p.id === 'relay')!;
  let i = 0;
  for (const s of m.soldiers) {
    const team = s.team - 1;
    const a = (team / 4) * Math.PI * 2;
    const x = c.x + Math.cos(a) * 32 + (i % 2) * 3;
    const z = c.z + Math.sin(a) * 32 + (i % 2) * 2;
    place(s, x, z, Math.atan2(Math.cos(a), Math.sin(a)));
    s.wc.give(0, WeaponInstance.of('pike', 1));
    s.inv.add('ammo_light', 160);
    kitOf(s).ultimate.fill();
    m.controllers.set(s.id, new BotBrain(PERSONALITIES[(s.id + seed) % PERSONALITIES.length], seed * 100 + s.id));
    i++;
  }
  m.phase = 'playing';
  const stats = { shieldRaises: 0, shieldBlocks: 0, domes: 0, domeBlocks: 0, fields: 0, fieldShield: 0, knocks: 0, revives: 0 };
  const seen = new Set<Effect>();
  run(m, seconds, () => {
    for (const e of m.events) {
      if (e.type === 'ability' && e.slot === 'tactical') stats.domes++;
      if (e.type === 'ability' && e.slot === 'ultimate') stats.fields++;
      if (e.type === 'knock') stats.knocks++;
      if (e.type === 'revive') stats.revives++;
      if (e.type === 'impact' && e.hit.kind === 'shield') {
        if (e.hit.blocker instanceof GunShield) stats.shieldBlocks++;
        if (e.hit.blocker instanceof DomeEffect) stats.domeBlocks++;
      }
    }
    for (const e of m.effects)
      if (!seen.has(e)) {
        seen.add(e);
        if (e instanceof GunShield) stats.shieldRaises++;
        if (e instanceof SanctumEffect) seen.add(e);
      }
  });
  for (const e of seen) if (e instanceof SanctumEffect) stats.fieldShield += Math.round(e.restored);
  return { m, stats };
}
