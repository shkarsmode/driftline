import { beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { initPhysics, PhysicsWorld } from '../src/sim/physics';

/** Rapier's heightfield layout, which the terrain mesh must copy exactly (src/render/terrain.ts). */
describe('rapier heightfield layout', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('maps column-major heights[row + col * (nrows + 1)] with rows along Z', () => {
    const n = 4; // 4x4 cells, 5x5 samples over 8 m: 2 m per cell
    const heights = new Float32Array((n + 1) * (n + 1));
    // height = sample's x index (0..4) in meters if columns run along X.
    for (let row = 0; row <= n; row++) for (let col = 0; col <= n; col++) heights[row + col * (n + 1)] = col;
    const phys = new PhysicsWorld();
    phys.addHeightfield(n, n, heights, new Vector3(8, 1, 8), new Vector3(0, 0, 0));
    phys.step();
    const down = new Vector3(0, -1, 0);
    const at = (x: number, z: number) => {
      const h = phys.raycast(new Vector3(x, 20, z), down, 50);
      return h ? 20 - h.distance : NaN;
    };
    // x = -4 is column 0, x = +4 is column 4.
    expect(at(-3.9, 0)).toBeCloseTo(0.05, 1);
    expect(at(3.9, 0)).toBeCloseTo(3.95, 1);
    expect(at(0, -3.9)).toBeCloseTo(2, 1);
    expect(at(0, 3.9)).toBeCloseTo(2, 1);
  });

  it('splits each cell along the (x1, z0) to (x0, z1) diagonal', () => {
    const n = 1;
    const heights = new Float32Array(4);
    // Raise the corner at row 0 (z = -1), col 0 (x = -1) of a 2 x 2 m cell.
    heights[0] = 1;
    const phys = new PhysicsWorld();
    phys.addHeightfield(n, n, heights, new Vector3(2, 1, 2), new Vector3(0, 0, 0));
    phys.step();
    const down = new Vector3(0, -1, 0);
    const at = (x: number, z: number) => {
      const h = phys.raycast(new Vector3(x, 5, z), down, 10);
      return h ? 5 - h.distance : NaN;
    };
    // With that split the raised corner sits alone in triangle (x0 z0, x1 z0, x0 z1): the center
    // is on the flat diagonal and a point a quarter in from the corner reads 0.5, not 0.75.
    expect(at(0, 0)).toBeCloseTo(0, 2);
    expect(at(-0.5, -0.5)).toBeCloseTo(0.5, 2);
    expect(at(0.5, 0.5)).toBeCloseTo(0, 2);
  });
});
