import { Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { BotBrain, PERSONALITIES } from '../src/ai/brain';
import { Island, POIS } from '../src/br/island';
import { addIslandPhysics } from '../src/br/islandWorld';
import { ammoItemFor } from '../src/br/items';
import { type Controller, type Intent, Match, type MatchEvent } from '../src/br/match';
import type { Soldier } from '../src/br/soldier';
import { buildIslandMap, type IslandMap } from '../src/br/structures';
import { attachKits } from '../src/legends';
import { WORLD_RAY } from '../src/legends/common';
import { PHASE, RIFT, RiftEffect, VeilKit } from '../src/legends/veil';
import { DEFAULT_MOVE } from '../src/sim/movement/params';
import { initPhysics, PhysicsWorld } from '../src/sim/physics';
import { WEAPONS } from '../src/sim/weapons/defs';
import { WeaponInstance } from '../src/sim/weapons/weapon';

/**
 * VEIL: Phase Step (untouchable, faster, on time), Rift (A to B, no bouncing back, collapse,
 * closing), Tremor (an unseen enemy aiming), and bots using both abilities in a bot match.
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

/** Presses what the test asks for (once) and walks forward while told to. */
class Script implements Controller {
  tactical = false;
  ultimate = false;
  fwd = 0;
  sprint = false;

  think(_s: Soldier, _m: Match, _dt: number, it: Intent) {
    if (this.tactical) it.tactical = true;
    if (this.ultimate) it.ultimate = true;
    this.tactical = this.ultimate = false;
    it.move.fwd = this.fwd;
    it.move.sprint = this.sprint;
  }
}

/** One soldier per team with these legends, kits attached, each driven by a Script. */
function makeMatch(legends: string[]) {
  const roster = legends.map((legend, i) => ({ name: `S${i + 1}`, legend }));
  const m = new Match(phys, island, map.loot, { seed: 5, teams: legends.length, teamSize: 1, roster });
  attachKits(m);
  for (const s of m.soldiers) m.controllers.set(s.id, new Script());
  m.phase = 'playing';
  return m;
}

const script = (m: Match, s: Soldier) => m.controllers.get(s.id) as Script;

/** Top of whatever is under (x, z): ground or roof. */
function groundY(m: Match, x: number, z: number): number {
  const hit = m.phys.raycast(new Vector3(x, 250, z), new Vector3(0, -1, 0), 500, WORLD_RAY);
  return hit ? hit.point.y : island.heightAt(x, z);
}

function place(m: Match, s: Soldier, x: number, z: number, yaw = 0) {
  s.state = 'alive';
  s.yaw = yaw;
  s.pitch = 0;
  s.mover.teleport(new Vector3(x, groundY(m, x, z) + 0.1, z));
}

/** Run the match for a while, collecting its events. */
function run(m: Match, seconds: number, log?: MatchEvent[]) {
  const n = Math.max(1, Math.round(seconds * 120));
  for (let i = 0; i < n; i++) {
    m.tick(1 / 120);
    if (log) log.push(...m.events);
  }
}

const cues = (log: MatchEvent[]) => log.filter((e) => e.type === 'kit').map((e) => (e as { name: string }).name);
const flat = (a: Vector3, b: Vector3) => Math.hypot(a.x - b.x, a.z - b.z);

/** Open, gently sloping land along -Z for `len` meters, with nothing in the way at body height. */
function openLine(m: Match, len: number): { x: number; z: number } {
  for (const p of POIS)
    for (let k = 0; k < 60; k++) {
      const x = p.x + ((k * 37) % 160) - 80;
      const z = p.z + ((k * 53) % 160) - 80;
      if (!island.isLand(x, z, 10) || !island.isLand(x, z - len, 10)) continue;
      const y0 = island.heightAt(x, z);
      if (Math.abs(groundY(m, x, z) - y0) > 0.3) continue;
      let ok = true;
      for (let d = 2; d <= len && ok; d += 2) {
        const y = island.heightAt(x, z - d);
        if (Math.abs(y - y0) > 1.2 || Math.abs(groundY(m, x, z - d) - y) > 0.3) ok = false;
      }
      if (!ok) continue;
      const dir = new Vector3(0, 0, -1);
      if (m.phys.raycast(new Vector3(x, y0 + 1.0, z), dir, len, WORLD_RAY)) continue;
      if (m.phys.raycast(new Vector3(x, y0 + 1.7, z), dir, len, WORLD_RAY)) continue;
      return { x, z };
    }
  throw new Error('no open line');
}

/** The shooter fires one PIKE round at the target's chest (bullets ticked by hand). */
function shootAt(m: Match, a: Soldier, b: Soldier) {
  for (const s of m.soldiers) s.updateHitbox();
  const eye = a.eye.clone();
  const chest = b.mover.pos.clone().setY(b.mover.pos.y + 1.2);
  m.fire(a, eye, chest.sub(eye).normalize(), 'pike');
  for (let i = 0; i < 30; i++) {
    m.projectiles.tick(1 / 120, m.soldiers);
    for (const h of m.projectiles.events)
      if (h.target) m.damage(h.target as Soldier, h.damage, a, h.zone ?? 'body', h.point, h.normal, eye, 'pike');
    const kinds = m.projectiles.events.map((h) => h.kind);
    m.projectiles.events.length = 0;
    if (kinds.length) return kinds[0];
  }
  return 'none';
}

const ehp = (s: Soldier) => s.health.hp + s.health.shield;

describe('VEIL', () => {
  it('phase step: bullets pass, no damage, faster, and it ends on time', () => {
    const m = makeMatch(['salvo', 'veil']);
    const [a, v] = [m.soldier(1)!, m.soldier(2)!];
    const { x, z } = openLine(m, 22);
    place(m, a, x, z);
    place(m, v, x, z - 20);
    run(m, 0.2);
    expect(shootAt(m, a, v)).toBe('target');
    const hp = ehp(v);
    const kit = v.kit as VeilKit;
    const log: MatchEvent[] = [];
    script(m, v).tactical = true;
    run(m, 0.05, log);
    expect(v.phased).toBeGreaterThan(1.5);
    expect(v.speedMul).toBeCloseTo(PHASE.speed);
    expect(kit.tactical.ready).toBe(false);
    expect(kit.tactical.active).toBeGreaterThan(0.9);
    expect(cues(log)).toContain('phaseIn');
    expect(log.some((e) => e.type === 'ability' && e.soldier === v && e.slot === 'tactical')).toBe(true);
    expect(shootAt(m, a, v)).not.toBe('target');
    m.damage(v, 40, a, 'body', v.mover.pos, new Vector3(0, 0, -1), a.eye);
    expect(ehp(v)).toBe(hp);
    // Still out at 1.5 s, back by 1.65 s.
    run(m, 1.45, log);
    expect(v.phased).toBeGreaterThan(0);
    expect(cues(log)).not.toContain('phaseOut');
    run(m, 0.15, log);
    expect(v.phased).toBe(0);
    expect(v.speedMul).toBe(1);
    expect(cues(log)).toContain('phaseOut');
    expect(shootAt(m, a, v)).toBe('target');
    // The recharge runs from the end of the phase.
    expect(kit.tactical.cooldownLeft).toBeGreaterThan(17.8);
    expect(kit.tactical.cooldownLeft).toBeLessThanOrEqual(18);
  });

  it('a phase ends early when VEIL goes down', () => {
    const m = makeMatch(['salvo', 'veil']);
    const v = m.soldier(2)!;
    const { x, z } = openLine(m, 4);
    place(m, v, x, z);
    run(m, 0.1);
    script(m, v).tactical = true;
    run(m, 0.05);
    expect(v.phased).toBeGreaterThan(0);
    // The ring still reaches her: enough of it takes her down and the phase stops with her.
    m.damage(v, 1000, null, 'ring', v.mover.pos, new Vector3(0, -1, 0), null);
    expect(v.state === 'downed' || v.state === 'dead').toBe(true);
    expect(v.phased).toBe(0);
    expect(cues(m.events)).toContain('phaseOut');
  });

  it('rift: stretched by running, then moves a soldier from A to B and not straight back', () => {
    const m = makeMatch(['veil', 'salvo']);
    const [v, w] = [m.soldier(1)!, m.soldier(2)!];
    const { x, z } = openLine(m, 34);
    place(m, v, x, z);
    place(m, w, x + 8, z + 6);
    const kit = v.kit as VeilKit;
    kit.ultimate.fill();
    run(m, 0.3);
    const log: MatchEvent[] = [];
    script(m, v).ultimate = true;
    run(m, 0.05, log);
    const r = kit.rift!;
    expect(r).toBeInstanceOf(RiftEffect);
    expect(r.state).toBe('stretch');
    expect(cues(log)).toContain('riftStart');
    expect(m.effects).toContain(r);
    const a = r.pos.clone();
    // Run ahead along -Z: 30% faster while stretching, the path recorded behind her.
    const s = script(m, v);
    s.fwd = 1;
    s.sprint = true;
    run(m, 0.6);
    expect(v.speedMul).toBeCloseTo(RIFT.stretchSpeed);
    run(m, 1.4);
    s.fwd = 0;
    s.sprint = false;
    run(m, 0.6);
    expect(r.pathLen).toBeGreaterThan(10);
    expect(r.points).toBeGreaterThan(10);
    expect(kit.ultimate.active).toBeGreaterThan(0);
    s.ultimate = true;
    run(m, 0.05, log);
    expect(kit.rift).toBeNull();
    expect(r.state).toBe('open');
    expect(cues(log)).toContain('riftOpen');
    expect(flat(r.b, a)).toBeGreaterThan(10);
    expect(kit.ultimate.ready).toBe(false);
    // VEIL stands in end B as it opens: she is not thrown back to A.
    run(m, 0.5);
    expect(flat(v.mover.pos, r.b)).toBeLessThan(1);
    place(m, v, r.b.x + 5, r.b.z);

    // Another soldier steps into end A and comes out at B.
    const moved: MatchEvent[] = [];
    w.mover.teleport(a.clone().setY(a.y + 0.1));
    run(m, 0.05, moved);
    const tp = moved.find((e) => e.type === 'teleport' && e.soldier === w);
    expect(tp).toBeDefined();
    expect(flat(w.mover.pos, r.b)).toBeLessThan(0.5);
    expect(r.passes).toBe(1);
    // Standing in B it stays there.
    run(m, 2);
    expect(flat(w.mover.pos, r.b)).toBeLessThan(1);
    // Through again from A, then out of B and straight back in: not through while the cooldown runs.
    place(m, w, r.b.x + 3, r.b.z);
    run(m, 0.1);
    w.mover.teleport(a.clone().setY(a.y + 0.1));
    run(m, 0.05);
    expect(flat(w.mover.pos, r.b)).toBeLessThan(0.5);
    expect(r.passes).toBe(2);
    place(m, w, r.b.x + 3, r.b.z);
    run(m, 0.1);
    w.mover.teleport(r.b.clone().setY(r.b.y + 0.1));
    run(m, 0.3);
    expect(flat(w.mover.pos, r.b)).toBeLessThan(1);
    expect(r.passes).toBe(2);
    // Once the cooldown is over, still standing in B, it goes through to A.
    run(m, RIFT.cooldown);
    expect(flat(w.mover.pos, a)).toBeLessThan(1);
    expect(r.passes).toBe(3);

    // It closes after RIFT.life seconds.
    const end: MatchEvent[] = [];
    run(m, RIFT.life, end);
    expect(m.effects).not.toContain(r);
    expect(cues(end)).toContain('riftClose');
    // And the ultimate recharged meanwhile (started when it opened).
    expect(kit.ultimate.progress).toBeGreaterThan(0.5);
  }, 30_000);

  it('rift: ends too close together fizzle and give the charge back; knocked while stretching, it collapses', () => {
    const m = makeMatch(['veil', 'salvo']);
    const [v, w] = [m.soldier(1)!, m.soldier(2)!];
    const { x, z } = openLine(m, 20);
    place(m, v, x, z);
    place(m, w, x + 10, z);
    const kit = v.kit as VeilKit;
    kit.ultimate.fill();
    run(m, 0.2);
    const log: MatchEvent[] = [];
    script(m, v).ultimate = true;
    run(m, 0.1);
    script(m, v).ultimate = true;
    run(m, 0.05, log);
    expect(cues(log)).toContain('riftFizzle');
    expect(kit.rift).toBeNull();
    expect(kit.ultimate.ready).toBe(true);
    run(m, 0.05);
    expect(m.effects.some((e) => e.kind === 'rift')).toBe(false);

    script(m, v).ultimate = true;
    run(m, 0.05);
    const r = kit.rift!;
    expect(r.state).toBe('stretch');
    const s = script(m, v);
    s.fwd = 1;
    run(m, 0.8);
    m.damage(v, 1000, w, 'body', v.mover.pos, new Vector3(0, 0, -1), w.eye);
    expect(r.state).toBe('closed');
    expect(kit.rift).toBeNull();
    expect(cues(m.events)).toContain('riftCollapse');
    run(m, 0.05);
    expect(m.effects).not.toContain(r);
  });

  it('tremor: a warning when an enemy she cannot see aims at her, once per enemy for a while', () => {
    const m = makeMatch(['veil', 'salvo']);
    const [v, e] = [m.soldier(1)!, m.soldier(2)!];
    const kit = v.kit as VeilKit;
    // Bots ignore it; the player's VEIL has it on.
    expect(kit.tremorOn).toBe(false);
    kit.tremorOn = true;
    const { x, z } = openLine(m, 26);
    // VEIL looks along -Z; the enemy stands 20 m behind her, looking off to the side.
    place(m, v, x, z - 22);
    place(m, e, x, z - 2, Math.PI / 2);
    const log: MatchEvent[] = [];
    run(m, 0.8, log);
    expect(cues(log)).not.toContain('tremor');
    const aimAt = () => {
      const eye = e.eye.clone();
      const d = v.mover.pos
        .clone()
        .setY(v.mover.pos.y + 1.2)
        .sub(eye)
        .normalize();
      e.yaw = Math.atan2(-d.x, -d.z);
      e.pitch = Math.asin(d.y);
    };
    // Aiming at her back: a warning naming the enemy.
    aimAt();
    run(m, 0.3, log);
    expect(cues(log).filter((n) => n === 'tremor').length).toBe(1);
    expect(kit.tremors.at(-1)?.from).toBe(e);
    // Not again for a few seconds.
    run(m, 3, log);
    expect(cues(log).filter((n) => n === 'tremor').length).toBe(1);
    // When she looks at the enemy, no warning even after the repeat time...
    v.yaw = Math.PI;
    run(m, 4, log);
    expect(cues(log).filter((n) => n === 'tremor').length).toBe(1);
    // ...and turning away again, it warns again.
    v.yaw = 0;
    run(m, 0.3, log);
    expect(cues(log).filter((n) => n === 'tremor').length).toBe(2);
  });

  it('bots phase out of trouble and rift on long ring rotations in a bot match', () => {
    const roster = Array.from({ length: 16 }, (_, i) => ({ name: `V${i + 1}`, legend: 'veil' }));
    const m = new Match(phys, island, map.loot, { seed: 21, teams: 8, teamSize: 2, roster });
    attachKits(m);
    const ammo = ammoItemFor('pike')!;
    // Teams spread round the relay, everyone armed; the ring closes far off so they must rotate.
    const poi = POIS.find((p) => p.id === 'relay')!;
    const ring = { x: -215, z: -5, r: 60 };
    const teams = new Map<number, Soldier[]>();
    for (const s of m.soldiers) teams.set(s.team, [...(teams.get(s.team) ?? []), s]);
    let t = 0;
    for (const members of teams.values()) {
      const ang = (t++ / teams.size) * Math.PI * 2;
      members.forEach((s, k) => {
        let x = poi.x;
        let z = poi.z;
        for (let rr = 55; rr < 120; rr += 4) {
          x = poi.x + Math.cos(ang) * rr + k * 2.5;
          z = poi.z + Math.sin(ang) * rr;
          if (island.isLand(x, z, 4)) break;
        }
        place(m, s, x, z, Math.random() * Math.PI * 2);
        s.wc.slots[0] = new WeaponInstance(WEAPONS.pike, 1);
        s.inv.add(ammo, 120);
        s.wc.select(0);
        (s.kit as VeilKit).ultimate.fill();
        m.controllers.set(s.id, new BotBrain(PERSONALITIES[s.id % PERSONALITIES.length], 300 + s.id));
      });
    }
    Object.assign(m.ring.now, ring);
    Object.assign(m.ring.from, ring);
    Object.assign(m.ring.to, ring);
    // (The match starts playing on its first tick: nobody is left in the dropship.)
    let phases = 0;
    let rifts = 0;
    let opened = 0;
    for (let i = 0; i < 120 * 120 && m.phase !== 'ended'; i++) {
      m.tick(1 / 120);
      for (const e of m.events) {
        if (e.type === 'ability' && e.soldier.legend === 'veil' && e.slot === 'tactical') phases++;
        if (e.type === 'ability' && e.soldier.legend === 'veil' && e.slot === 'ultimate') rifts++;
        if (e.type === 'kit' && e.name === 'riftOpen') opened++;
      }
      if (phases > 0 && opened > 0) break;
    }
    expect(phases).toBeGreaterThan(0);
    expect(rifts).toBeGreaterThan(0);
    expect(opened).toBeGreaterThan(0);
  }, 120_000);
});
