import { readFileSync } from 'node:fs';
import { exportNavMesh } from 'recast-navigation';
import { generateSoloNavMesh } from 'recast-navigation/generators';
import { Vector3 } from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Nav, NAV_WATER_Y, navGeometryHash, type NavBakeMeta } from '../src/ai/nav';
import { Island, type Poi, POIS } from '../src/br/island';
import { buildIslandMap } from '../src/br/structures';
import { rng } from '../src/sim/weapons/recoil';

const island = new Island(7);
const map = buildIslandMap(island);
const prims = map.chunks.flatMap((c) => c.prims);
const file = (name: string) => readFileSync(new URL(`../public/nav/${name}`, import.meta.url));

const poi = (id: Poi['id']) => POIS.find((p) => p.id === id)!;
const v3 = (p: readonly number[]) => new Vector3(p[0], p[1], p[2]);
const fmt = (p: Vector3) => `(${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)})`;
const length = (path: Vector3[]) => path.reduce((sum, c, i) => (i ? sum + c.distanceTo(path[i - 1]) : 0), 0);

let nav: Nav;
beforeAll(async () => {
  nav = await Nav.load(new Uint8Array(file('tidebreak.bin')));
});
afterAll(() => nav?.dispose());

/** The walkable spot nearest the middle of a point of interest. */
function middle(p: Poi): Vector3 {
  const out = new Vector3();
  expect(nav.closest(new Vector3(p.x, island.heightAt(p.x, p.z), p.z), out, new Vector3(8, 6, 8)), `${p.name} middle`).toBe(true);
  return out;
}

/** Outside a point of interest: its station, on the inland side of the pad (as islandWorld). */
function station(p: Poi): Vector3 {
  const a = Math.atan2(-p.z, -p.x);
  const x = p.x + Math.cos(a) * (p.r + 8);
  const z = p.z + Math.sin(a) * (p.r + 8);
  const out = new Vector3();
  expect(nav.closest(new Vector3(x, island.heightAt(x, z), z), out, new Vector3(4, 4, 4)), `${p.name} station`).toBe(true);
  return out;
}

describe('TIDEBREAK navmesh', () => {
  it('was baked from the current island and structures', () => {
    const meta = JSON.parse(file('tidebreak.json').toString()) as NavBakeMeta;
    const hash = navGeometryHash(island, prims);
    expect(hash, 'public/nav/tidebreak.bin is stale: the island or its structures changed, run `npm run bake:nav`').toBe(
      meta.geometryHash,
    );
  });

  it('walks from HARBOR to QUARRY on land, without a long detour', () => {
    const from = middle(poi('harbor'));
    const to = middle(poi('quarry'));
    const path = nav.findPath(from, to);
    expect(path, `no path ${fmt(from)} to ${fmt(to)}`).not.toBeNull();
    expect(path![0].distanceTo(from)).toBeLessThan(0.05);
    expect(path![path!.length - 1].distanceTo(to)).toBeLessThan(0.05);
    expect(length(path!)).toBeLessThan(2 * from.distanceTo(to));
    for (const c of path!) expect(c.y, `corner ${fmt(c)}`).toBeGreaterThan(NAV_WATER_Y);
  });

  it('sees each leg of a path as a straight walk, and not a line straight across the island', () => {
    const from = middle(poi('harbor'));
    const to = middle(poi('quarry'));
    const path = nav.findPath(from, to)!;
    const a = new Vector3();
    const b = new Vector3();
    for (let i = 1; i < path.length; i++) {
      // Just inside the leg: corners sit on wall corners, where a ray may graze the wall.
      a.lerpVectors(path[i - 1], path[i], 0.02);
      b.lerpVectors(path[i - 1], path[i], 0.98);
      expect(nav.walkableLine(a, b), `leg ${fmt(path[i - 1])} to ${fmt(path[i])}`).toBe(true);
    }
    expect(nav.walkableLine(from, to)).toBe(false);
  });

  it('climbs from the street onto the roofs of OLD TOWN', () => {
    const p = poi('oldtown');
    const roofs = map.loot
      .map((l) => v3(l.pos))
      .filter((l) => Math.hypot(l.x - p.x, l.z - p.z) < p.r + 20 && l.y - p.pad! >= 7.4);
    expect(roofs.length).toBeGreaterThan(0);
    const street = station(p);
    const cutOff = roofs.filter((roof) => {
      const path = nav.findPath(street, roof);
      return !path || path[path.length - 1].distanceTo(roof) > 1;
    });
    expect(cutOff.map(fmt), `no walking path from ${fmt(street)} to these roof loot spots`).toEqual([]);
  });

  it('finds random points near every point of interest, all on the network', () => {
    const rand = rng(1234);
    const out = new Vector3();
    const snapped = new Vector3();
    for (const p of POIS) {
      const center = new Vector3(p.x, p.pad ?? island.heightAt(p.x, p.z), p.z);
      const mid = middle(p);
      for (let i = 0; i < 6; i++) {
        expect(nav.randomPointNear(center, p.r, rand, out), p.name).toBe(true);
        expect(Math.hypot(out.x - p.x, out.z - p.z), p.name).toBeLessThanOrEqual(p.r + 1e-3);
        expect(nav.closest(out, snapped, new Vector3(0.1, 0.5, 0.1)), `${p.name} ${fmt(out)}`).toBe(true);
        expect(snapped.distanceTo(out), `${p.name} ${fmt(out)}`).toBeLessThan(0.05);
        expect(nav.findPath(mid, out), `${p.name}: ${fmt(mid)} to ${fmt(out)}`).not.toBeNull();
      }
    }
  });

  it('has nothing far out at sea', () => {
    const out = new Vector3();
    for (const [x, z] of [
      [520, 520],
      [-530, 40],
      [60, -530],
    ]) {
      expect(island.heightAt(x, z)).toBeLessThan(NAV_WATER_Y - 5);
      expect(nav.closest(new Vector3(x, 0, z), out, new Vector3(2, 2, 2)), `${x}, ${z}`).toBe(false);
    }
  });
});

describe('Nav.walkableLine', () => {
  it('ends on the floor of the end point, not on one straight above or below it', async () => {
    // A 20 m square of ground and a 10 m deck 3 m over its middle, with no way up.
    const positions: number[] = [];
    const indices: number[] = [];
    const quad = (x0: number, z0: number, x1: number, z1: number, y: number) => {
      const i = positions.length / 3;
      positions.push(x0, y, z0, x1, y, z0, x0, y, z1, x1, y, z1);
      indices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
    };
    quad(-10, -10, 10, 10, 0);
    quad(-5, -5, 5, 5, 3);
    const built = generateSoloNavMesh(positions, indices, {
      cs: 0.2,
      ch: 0.2,
      walkableHeight: 10,
      walkableClimb: 2,
      walkableRadius: 2,
    });
    if (!built.success) throw new Error(built.error);
    const small = await Nav.load(exportNavMesh(built.navMesh));
    built.navMesh.destroy();
    try {
      expect(small.walkableLine(new Vector3(-8, 0, 0), new Vector3(8, 0, 0)), 'under the deck').toBe(true);
      expect(small.walkableLine(new Vector3(-2, 3, 0), new Vector3(2, 3, 0)), 'on the deck').toBe(true);
      expect(small.walkableLine(new Vector3(-2, 0, 0), new Vector3(2, 3, 0)), 'ground to deck').toBe(false);
      expect(small.walkableLine(new Vector3(-2, 3, 0), new Vector3(2, 0, 0)), 'deck to ground').toBe(false);
    } finally {
      small.dispose();
    }
  });
});
