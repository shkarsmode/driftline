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
import { BARRAGE, BarrageEffect, DRIVE, SalvoKit, SMOKE, SmokeEffect, solveLaunch } from '../src/legends/salvo';
import { DEFAULT_MOVE } from '../src/sim/movement/params';
import { initPhysics, PhysicsWorld } from '../src/sim/physics';
import { WEAPONS } from '../src/sim/weapons/defs';
import { WeaponInstance } from '../src/sim/weapons/weapon';

/**
 * SALVO: the smoke wall (blocks bot sight, not bullets, ends on time), the barrage (hurts in
 * the area, not behind cover or far away), Drive (faster after a hit), and bots using both
 * abilities in a bot match.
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

function makeMatch(legends: string[]) {
  const roster = legends.map((legend, i) => ({ name: `S${i + 1}`, legend }));
  const m = new Match(phys, island, map.loot, { seed: 6, teams: legends.length, teamSize: 1, roster });
  attachKits(m);
  for (const s of m.soldiers) m.controllers.set(s.id, new Script());
  m.phase = 'playing';
  return m;
}

const script = (m: Match, s: Soldier) => m.controllers.get(s.id) as Script;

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

function run(m: Match, seconds: number, log?: MatchEvent[]) {
  const n = Math.max(1, Math.round(seconds * 120));
  for (let i = 0; i < n; i++) {
    m.tick(1 / 120);
    if (log) log.push(...m.events);
  }
}

const cues = (log: MatchEvent[]) => log.filter((e) => e.type === 'kit').map((e) => (e as { name: string }).name);
const ehp = (s: Soldier) => s.health.hp + s.health.shield;

/** Open, gently sloping land along -Z for `len` meters, with nothing in the way at body height. */
function openLine(m: Match, len: number, wide = 10): { x: number; z: number } {
  for (const p of POIS)
    for (let k = 0; k < 80; k++) {
      const x = p.x + ((k * 37) % 180) - 90;
      const z = p.z + ((k * 53) % 180) - 90;
      if (!island.isLand(x, z, wide) || !island.isLand(x, z - len, wide)) continue;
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

/** Open, fairly flat ground in a disc (no roofs, nothing standing) for the barrage. */
function openDisc(m: Match, r: number): { x: number; z: number } {
  for (const p of POIS)
    for (let k = 0; k < 120; k++) {
      const x = p.x + ((k * 41) % 240) - 120;
      const z = p.z + ((k * 59) % 240) - 120;
      if (!island.isLand(x, z, r + 8)) continue;
      const y0 = island.heightAt(x, z);
      let ok = true;
      for (let a = 0; a < 16 && ok; a++)
        for (const rr of [r * 0.4, r * 0.8, r + 6]) {
          const px = x + Math.cos((a / 16) * Math.PI * 2) * rr;
          const pz = z + Math.sin((a / 16) * Math.PI * 2) * rr;
          const y = island.heightAt(px, pz);
          if (Math.abs(y - y0) > 2.5 || Math.abs(groundY(m, px, pz) - y) > 0.3) ok = false;
        }
      if (ok) return { x, z };
    }
  throw new Error('no open disc');
}

/** Fire one PIKE round from a at b's chest (bullets ticked by hand). */
function shootAt(m: Match, a: Soldier, b: Soldier) {
  for (const s of m.soldiers) s.updateHitbox();
  const eye = a.eye.clone();
  const chest = b.mover.pos.clone().setY(b.mover.pos.y + 1.2);
  m.fire(a, eye, chest.sub(eye).normalize(), 'pike');
  for (let i = 0; i < 40; i++) {
    m.projectiles.tick(1 / 120, m.soldiers);
    for (const h of m.projectiles.events)
      if (h.target) m.damage(h.target as Soldier, h.damage, a, h.zone ?? 'body', h.point, h.normal, eye, 'pike');
    const kinds = m.projectiles.events.map((h) => h.kind);
    m.projectiles.events.length = 0;
    if (kinds.length) return kinds[0];
  }
  return 'none';
}

describe('SALVO', () => {
  it('smoke launcher: two charges, a canister that bursts into a wall across its flight', () => {
    const m = makeMatch(['salvo', 'veil']);
    const [s, o] = [m.soldier(1)!, m.soldier(2)!];
    const { x, z } = openLine(m, 44);
    place(m, s, x, z);
    place(m, o, x + 30, z + 10);
    run(m, 0.2);
    const kit = s.kit as SalvoKit;
    expect(kit.tactical.charges).toBe(2);
    const log: MatchEvent[] = [];
    script(m, s).tactical = true;
    run(m, 0.05, log);
    const smoke = m.effects.find((e) => e instanceof SmokeEffect) as SmokeEffect;
    expect(smoke).toBeDefined();
    expect(smoke.flying).toBe(true);
    expect(kit.tactical.charges).toBe(1);
    expect(log.some((e) => e.type === 'ability' && e.soldier === s && e.slot === 'tactical')).toBe(true);
    // A second one straight after (two charges), then none left.
    script(m, s).tactical = true;
    run(m, 0.05);
    expect(m.effects.filter((e) => e.kind === 'smoke').length).toBe(2);
    expect(kit.tactical.charges).toBe(0);
    script(m, s).tactical = true;
    run(m, 0.05);
    expect(m.effects.filter((e) => e.kind === 'smoke').length).toBe(2);

    run(m, 2, log);
    expect(smoke.flying).toBe(false);
    expect(cues(log)).toContain('smokePop');
    expect(smoke.puffs.length).toBe(SMOKE.puffs);
    // Out ahead along the throw (-Z), the wall running across it (along X).
    expect(z - smoke.pos.z).toBeGreaterThan(12);
    const xs = smoke.puffs.map((p) => p.x);
    const zs = smoke.puffs.map((p) => p.z);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(SMOKE.spacing * (SMOKE.puffs - 1) * 0.8);
    expect(Math.max(...zs) - Math.min(...zs)).toBeLessThan(1.5);
  });

  it('smoke blocks sight across it (not along it), lets bullets through, and stops when it ends', () => {
    const m = makeMatch(['salvo', 'veil']);
    const [s, o] = [m.soldier(1)!, m.soldier(2)!];
    const { x, z } = openLine(m, 44);
    place(m, s, x, z);
    run(m, 0.2);
    script(m, s).tactical = true;
    run(m, 0.05);
    const smoke = m.effects.find((e) => e instanceof SmokeEffect) as SmokeEffect;
    run(m, 2);
    expect(smoke.flying).toBe(false);
    // Thin for the first instant; thick once grown.
    run(m, SMOKE.grow);
    expect(smoke.density).toBe(1);
    const c = smoke.pos;
    const eye = s.eye.clone();
    const beyond = new Vector3(c.x, eye.y, c.z - 12);
    expect(m.blocksSight(eye, beyond)).toBe(true);
    // Sideways past the end of the wall: clear.
    const side = new Vector3(c.x + 25, eye.y, c.z);
    expect(m.blocksSight(new Vector3(c.x + 25, eye.y, z), new Vector3(side.x, eye.y, c.z - 12))).toBe(false);
    // A bot behind the wall cannot see SALVO; a round through the smoke still hits.
    place(m, o, c.x, c.z - 8);
    run(m, 0.2);
    expect(m.blocksSight(s.eye.clone(), o.eye.clone())).toBe(true);
    const hp = ehp(o);
    expect(shootAt(m, s, o)).toBe('target');
    expect(ehp(o)).toBeLessThan(hp);
    // Thinning out over the last seconds, then gone.
    run(m, SMOKE.life - SMOKE.grow - 2.2 - SMOKE.fade * 0.2);
    expect(smoke.density).toBeGreaterThan(0.5);
    run(m, SMOKE.fade * 0.75);
    expect(m.blocksSight(s.eye.clone(), o.eye.clone())).toBe(false);
    run(m, SMOKE.fade);
    expect(m.effects).not.toContain(smoke);
    expect(m.blocksSight(eye, beyond)).toBe(false);
  });

  it('barrage: shells walk across the area and hurt who is in it, not who is under cover or far off', () => {
    const m = makeMatch(['salvo', 'veil', 'veil', 'veil']);
    const [s, inArea, covered, far] = [m.soldier(1)!, m.soldier(2)!, m.soldier(3)!, m.soldier(4)!];
    const { x, z } = openDisc(m, BARRAGE.radius);
    const gy = groundY(m, x, z);
    // The shells walk along the throw (-Z): rows at +-3 m from the marker are the surest hits.
    place(m, s, x, z + 45);
    place(m, inArea, x, z - 3);
    place(m, far, x + 30, z);
    // A closed hut around the covered one (walls and roof), at the row behind the marker.
    const hutC = new Vector3(x, groundY(m, x, z + 3), z + 3);
    const parts = [
      [0, 2.6, 0, 1.8, 0.15, 1.8],
      [1.65, 1.3, 0, 0.15, 1.4, 1.8],
      [-1.65, 1.3, 0, 0.15, 1.4, 1.8],
      [0, 1.3, 1.65, 1.8, 1.4, 0.15],
      [0, 1.3, -1.65, 1.8, 1.4, 0.15],
    ];
    const hut = parts.map(([px, py, pz, hx, hy, hz]) =>
      m.phys.addBox(new Vector3(hutC.x + px, hutC.y + py, hutC.z + pz), new Vector3(hx, hy, hz)),
    );
    // New colliders reach ray queries after a step.
    m.phys.step();
    try {
      covered.state = 'alive';
      covered.mover.teleport(hutC.clone().setY(hutC.y + 0.1));
      run(m, 0.3);
      const hp = { inArea: ehp(inArea), covered: ehp(covered), far: ehp(far), s: ehp(s) };
      // The marker comes down on the middle of the area.
      const kit = s.kit as SalvoKit;
      const b = new BarrageEffect(m.nextEffectId(), s, m.time, new Vector3(x, gy + 3, z + 0.4), new Vector3(0, -4, -1));
      m.addEffect(b);
      const log: MatchEvent[] = [];
      run(m, 1, log);
      expect(b.flying).toBe(false);
      expect(cues(log)).toContain('barrageMark');
      expect(b.dir.z).toBeLessThan(-0.9);
      expect(Math.hypot(b.pos.x - x, b.pos.z - z)).toBeLessThan(1.5);
      // The layout: about 4 shells a second, within the area, near side first.
      expect(b.shells.length).toBeGreaterThanOrEqual(BARRAGE.duration * 3.5);
      for (const sh of b.shells) expect(Math.hypot(sh.x - b.pos.x, sh.z - b.pos.z)).toBeLessThanOrEqual(BARRAGE.radius);
      expect(b.shells[0].at).toBeGreaterThanOrEqual(b.landedAt + BARRAGE.delay);
      expect(b.shells.at(-1)!.at).toBeLessThanOrEqual(b.endAt + 1e-6);
      const along = (sh: { x: number; z: number }) => (sh.x - b.pos.x) * b.dir.x + (sh.z - b.pos.z) * b.dir.z;
      const firstHalf = b.shells.slice(0, b.shells.length / 2).map(along);
      const lastHalf = b.shells.slice(b.shells.length / 2).map(along);
      expect(Math.max(...firstHalf)).toBeLessThan(Math.min(...lastHalf) + 3);
      // Nothing lands before the delay.
      expect(ehp(inArea)).toBe(hp.inArea);
      run(m, BARRAGE.delay + BARRAGE.duration + 0.5, log);
      const blasts = log.filter((e) => e.type === 'blast');
      expect(blasts.length).toBe(b.shells.length);
      expect(ehp(inArea)).toBeLessThan(hp.inArea - 15);
      // Shells came down on the hut's roof too, and none of them reached inside.
      expect(b.shells.some((sh) => Math.hypot(sh.x - hutC.x, sh.z - hutC.z) < 1.6 && sh.y > hutC.y + 2)).toBe(true);
      expect(ehp(covered)).toBe(hp.covered);
      expect(ehp(far)).toBe(hp.far);
      expect(ehp(s)).toBe(hp.s);
      expect(m.effects).not.toContain(b);
      // Through the kit: a press throws the marker and spends the charge.
      kit.ultimate.fill();
      script(m, s).ultimate = true;
      run(m, 0.05);
      expect(kit.ultimate.ready).toBe(false);
      expect(m.effects.some((e) => e instanceof BarrageEffect && e.owner === s)).toBe(true);
      expect(kit.ultimate.active).toBe(1);
    } finally {
      for (const c of hut) m.phys.remove(c);
      m.phys.step();
    }
  });

  it('the launch solver lands the marker where a bot aims it', () => {
    const from = new Vector3(0, 1.6, 0);
    const vel = new Vector3();
    for (const d of [25, 60, 100]) {
      const to = new Vector3(d * 0.6, 0, -d * 0.8);
      expect(solveLaunch(from, to, BARRAGE.speed, BARRAGE.gravity, vel)).toBe(true);
      expect(vel.length()).toBeCloseTo(BARRAGE.speed);
      // Fly it: where does it come down to the target's height?
      const p = from.clone();
      const v = vel.clone();
      for (let i = 0; i < 2400 && !(v.y < 0 && p.y <= to.y); i++) {
        v.y -= BARRAGE.gravity / 120;
        p.addScaledVector(v, 1 / 120);
      }
      expect(Math.hypot(p.x - to.x, p.z - to.z)).toBeLessThan(1);
    }
    expect(solveLaunch(from, new Vector3(0, 0, -150), BARRAGE.speed, BARRAGE.gravity, vel)).toBe(false);
  });

  it('drive: a hit makes SALVO 30% faster for two seconds', () => {
    const m = makeMatch(['salvo', 'veil']);
    const [s, o] = [m.soldier(1)!, m.soldier(2)!];
    const { x, z } = openLine(m, 34);
    place(m, o, x + 20, z);
    const kit = s.kit as SalvoKit;
    // Distance run in one second at full stride (hit at the start and again before the second).
    const walk = (hit: boolean) => {
      place(m, s, x, z);
      run(m, 0.3);
      const ctl = script(m, s);
      ctl.fwd = 1;
      ctl.sprint = true;
      if (hit) m.damage(s, 5, o, 'body', s.mover.pos, new Vector3(0, 0, -1), o.eye);
      run(m, 1.2);
      if (hit) m.damage(s, 5, o, 'body', s.mover.pos, new Vector3(0, 0, -1), o.eye);
      const from = s.mover.pos.clone();
      run(m, 1);
      ctl.fwd = 0;
      ctl.sprint = false;
      const d = Math.hypot(s.mover.pos.x - from.x, s.mover.pos.z - from.z);
      return d;
    };
    const plain = walk(false);
    expect(kit.driveLeft).toBe(0);
    const log: MatchEvent[] = [];
    run(m, 2.5);
    place(m, s, x, z);
    run(m, 0.3);
    m.damage(s, 5, o, 'body', s.mover.pos, new Vector3(0, 0, -1), o.eye);
    run(m, 0.05, log);
    expect(s.speedMul).toBeCloseTo(DRIVE.speed);
    expect(kit.driveLeft).toBeGreaterThan(1.9);
    expect(log.some((e) => e.type === 'ability' && e.soldier === s && e.slot === 'passive')).toBe(true);
    expect(cues(log)).toContain('drive');
    run(m, 1.8);
    expect(s.speedMul).toBeCloseTo(DRIVE.speed);
    run(m, 0.25);
    expect(s.speedMul).toBe(1);
    expect(kit.driveLeft).toBe(0);
    // And it really runs faster.
    run(m, 1);
    const driven = walk(true);
    expect(driven / plain).toBeGreaterThan(1.25);
    expect(driven / plain).toBeLessThan(1.35);
    // Ring damage does not count (no shooter).
    run(m, 2.5);
    m.damage(s, 5, null, 'ring', s.mover.pos, new Vector3(0, -1, 0), null);
    run(m, 0.05);
    expect(kit.driveLeft).toBe(0);
  });

  it('bots smoke when hurt under fire and call barrages on targets in a bot match', () => {
    const roster = Array.from({ length: 16 }, (_, i) => ({ name: `B${i + 1}`, legend: 'salvo' }));
    const m = new Match(phys, island, map.loot, { seed: 23, teams: 8, teamSize: 2, roster });
    attachKits(m);
    const ammo = ammoItemFor('pike')!;
    // Teams spread round the relay, everyone armed, the ring around them (no need to move).
    const poi = POIS.find((p) => p.id === 'relay')!;
    const teams = new Map<number, Soldier[]>();
    for (const s of m.soldiers) teams.set(s.team, [...(teams.get(s.team) ?? []), s]);
    let t = 0;
    for (const members of teams.values()) {
      const ang = (t++ / teams.size) * Math.PI * 2;
      members.forEach((s, k) => {
        let x = poi.x;
        let z = poi.z;
        for (let rr = 40; rr < 110; rr += 4) {
          x = poi.x + Math.cos(ang) * rr + k * 2.5;
          z = poi.z + Math.sin(ang) * rr;
          if (island.isLand(x, z, 4)) break;
        }
        place(m, s, x, z, ang + Math.PI);
        s.wc.slots[0] = new WeaponInstance(WEAPONS.pike, 1);
        s.inv.add(ammo, 120);
        s.wc.select(0);
        (s.kit as SalvoKit).ultimate.fill();
        m.controllers.set(s.id, new BotBrain(PERSONALITIES[s.id % PERSONALITIES.length], 400 + s.id));
      });
    }
    const ring = { x: poi.x, z: poi.z, r: 400 };
    Object.assign(m.ring.now, ring);
    Object.assign(m.ring.from, ring);
    Object.assign(m.ring.to, ring);
    // (The match starts playing on its first tick: nobody is left in the dropship.)
    let smokes = 0;
    let barrages = 0;
    let blasts = 0;
    for (let i = 0; i < 120 * 120 && m.phase !== 'ended'; i++) {
      m.tick(1 / 120);
      for (const e of m.events) {
        if (e.type === 'ability' && e.soldier.legend === 'salvo' && e.slot === 'tactical') smokes++;
        if (e.type === 'ability' && e.soldier.legend === 'salvo' && e.slot === 'ultimate') barrages++;
        if (e.type === 'blast') blasts++;
      }
      if (smokes > 0 && blasts > 0) break;
    }
    expect(smokes).toBeGreaterThan(0);
    expect(barrages).toBeGreaterThan(0);
    expect(blasts).toBeGreaterThan(0);
  }, 120_000);
});
