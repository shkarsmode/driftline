import { describe, expect, it } from 'vitest';
import { Island, POIS, ROADS, SEA } from '../src/br/island';
import { buildIslandMap } from '../src/br/structures';

const island = new Island(7);
const map = buildIslandMap(island);

describe('TIDEBREAK island', () => {
  it('is deterministic for a seed', () => {
    const again = new Island(7);
    expect(again.heights).toEqual(island.heights);
  });

  it('puts every point of interest on dry land', () => {
    for (const p of POIS) {
      expect(island.heightAt(p.x, p.z), p.name).toBeGreaterThan(SEA + 2);
      expect(Math.hypot(p.x, p.z), p.name).toBeLessThan(island.coastRadius(p.x, p.z));
    }
  });

  it('flattens the pads to their height', () => {
    for (const p of POIS) {
      if (p.pad === null || p.id === 'quarry') continue;
      for (const [dx, dz] of [
        [0, 0],
        [p.r * 0.5, 0],
        [0, -p.r * 0.5],
      ])
        expect(Math.abs(island.heightAt(p.x + dx, p.z + dz) - p.pad), p.name).toBeLessThan(0.6);
    }
  });

  it('keeps the roads on land', () => {
    for (const road of ROADS) for (const [x, z] of road) expect(island.heightAt(x, z), `${x},${z}`).toBeGreaterThan(SEA + 0.5);
  });

  it('has loot, ziplines and a sane amount of geometry', () => {
    const prims = map.chunks.reduce((n, c) => n + c.prims.length, 0);
    expect(map.loot.length).toBeGreaterThan(150);
    expect(map.ziplines.length).toBeGreaterThan(4);
    expect(prims).toBeLessThan(12000);
    // Loot never floats in the sea.
    for (const l of map.loot) expect(l.pos[1]).toBeGreaterThan(SEA);
  });
});
