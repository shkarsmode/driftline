import { describe, expect, it } from 'vitest';
import { WEAPON_ORDER, WEAPONS } from '../src/sim/weapons/defs';
import { simulateSpray } from '../src/sim/weapons/spray';

describe('spray simulation', () => {
  it('fires a full epic magazine for every weapon, first shot on center', () => {
    for (const id of WEAPON_ORDER) {
      const shots = simulateSpray(id, 3);
      expect(shots.length).toBe(WEAPONS[id].mag[3]);
      expect(Math.abs(shots[0].x) + Math.abs(shots[0].y)).toBeLessThan(1e-9);
    }
  });

  it('climbs for the automatics and is deterministic', () => {
    for (const id of ['pike', 'brute', 'wasp'] as const) {
      const a = simulateSpray(id, 3, 5);
      const b = simulateSpray(id, 3, 5);
      expect(a).toEqual(b);
      expect(a[a.length - 1].y).toBeGreaterThan(1);
    }
  });

  it('keeps the automatic cadence', () => {
    const s = simulateSpray('pike', 0);
    const dt = (s[s.length - 1].t - s[0].t) / (s.length - 1);
    expect(dt).toBeGreaterThan(60 / 810 - 0.01);
    expect(dt).toBeLessThan(60 / 810 + 0.01);
  });
});
