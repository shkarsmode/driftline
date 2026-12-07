import type { LevelDef, Prim, V3, ZiplineDef } from './types';

/**
 * Movement Lab: a graybox course for checking every movement mechanic in isolation.
 * Layout (Y up, spawn looks down -Z):
 *  - Sprint lane along x = 0 with markers every 10 m
 *  - Slope bay (x < -35): 10 to 50 degree ramps off one shared platform
 *  - Mantle walls (x > 30): 0.5 to 7 m, the reach limit is visible
 *  - Steps and clutter: stairs, curbs, debris for snag tests
 *  - Gap jumps: 2 to 8 m
 *  - Wall-bounce wall beside the lane
 *  - Grapple park behind spawn: towers, a beam to swing under, a bridge, ziplines
 */
export function movementLab(): LevelDef {
  const prims: Prim[] = [];
  const labels: NonNullable<LevelDef['labels']> = [];
  const ziplines: ZiplineDef[] = [];
  const box = (center: V3, size: V3, mat = 'wall', extra: Partial<Prim> = {}) =>
    prims.push({ kind: 'box', center, size, mat, ...extra } as Prim);
  const label = (text: string, pos: V3, size = 0.8) => labels.push({ text, pos, size });

  // Ground
  box([0, -0.5, -30], [320, 1, 340], 'floor', { surface: 'concrete' });

  // ---------------------------------------------------------------- sprint lane
  label('SPRINT LANE', [0, 3.2, 12], 1.1);
  for (let d = 0; d <= 200; d += 10) {
    const z = 10 - d;
    box([0, 0.004, z], [5, 0.008, 0.18], d % 50 === 0 ? 'orange' : 'yellow', { noCollide: true });
    if (d > 0) label(`${d} m`, [3.4, 1.2, z], 0.55);
  }
  box([-2.6, 0.004, -90], [0.08, 0.008, 200], 'white', { noCollide: true });
  box([2.6, 0.004, -90], [0.08, 0.008, 200], 'white', { noCollide: true });

  // Wall-bounce wall and a low ledge row beside the lane
  label('WALL BOUNCE', [9, 9, -30], 0.8);
  box([10.5, 4, -50], [1, 8, 60], 'orange');
  for (let i = 0; i < 5; i++) {
    const h = [0.8, 1.0, 1.25, 2.3, 2.5][i];
    box([7.2, h / 2, -100 - i * 8], [2.2, h, 3], 'orange');
    label(`${h} m`, [7.2, h + 0.9, -100 - i * 8], 0.5);
  }

  // ---------------------------------------------------------------- slope bay
  label('SLOPE BAY', [-62, 12, -6], 1.1);
  const platformH = 8;
  box([-62, platformH / 2, -16], [44, platformH, 8], 'dark');
  // access ramp from the spawn side (rises toward -z)
  prims.push({
    kind: 'wedge',
    center: [-62, platformH / 2, -12 + 17.2 / 2 + 0],
    size: [10, platformH, 17.2],
    rotY: 180,
    mat: 'blue',
  });
  const angles = [10, 20, 30, 40, 50];
  angles.forEach((deg, i) => {
    const L = platformH / Math.tan((deg * Math.PI) / 180);
    const x = -46 - i * 8;
    // rises toward +z, high end touching the platform front at z = -20
    prims.push({
      kind: 'wedge',
      center: [x, platformH / 2, -20 - L / 2],
      size: [6.5, platformH, L],
      mat: deg > 45 ? 'orange' : 'blue',
    });
    label(`${deg}°`, [x, platformH + 2, -17], 0.9);
  });

  // ---------------------------------------------------------------- mantle walls
  label('MANTLE / CLIMB', [55, 9, -8], 1.1);
  const heights = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 4.0, 5.0, 6.0, 7.0];
  heights.forEach((h, i) => {
    const x = 34 + i * 4.5;
    box([x, h / 2, -20], [3.2, h, 4], i < 7 ? 'orange' : 'dark');
    label(`${h.toFixed(1)} m`, [x, h + 0.9, -17.6], 0.5);
  });

  // ---------------------------------------------------------------- steps and clutter
  label('STEPS / SNAGS', [55, 4, -36], 1.0);
  const stepHs = [0.15, 0.3, 0.45, 0.55, 0.6];
  stepHs.forEach((h, i) => {
    const x = 34 + i * 5;
    box([x, h / 2, -44], [3.6, h, 1.2], 'yellow');
    label(`${Math.round(h * 100)} cm`, [x, h + 0.8, -42.6], 0.45);
  });
  // stair flight: 0.2 rise, 0.3 run, up to 4 m
  for (let i = 0; i < 20; i++) {
    box([62, (i + 1) * 0.1, -40 - i * 0.3], [4, (i + 1) * 0.2, 0.3], 'white');
  }
  box([62, 2, -47.35], [4, 4, 3], 'white');
  // debris: small boxes and a pipe
  for (let i = 0; i < 10; i++) {
    const s = 0.2 + (i % 4) * 0.12;
    box([36 + (i % 5) * 3.3, s / 2, -52 - Math.floor(i / 5) * 3], [s * 2, s, s * 1.5], 'dark', { rot: [0, i * 23, 0] });
  }
  prims.push({
    kind: 'cylinder',
    center: [45, 0.25, -60],
    radius: 0.25,
    height: 12,
    rot: [0, 0, 90],
    mat: 'metal',
    surface: 'metal',
  });

  // ---------------------------------------------------------------- gap jumps
  label('GAPS', [55, 5, -70], 1.0);
  const gaps = [2, 3, 4, 5, 6, 7, 8];
  gaps.forEach((g, i) => {
    const x = 32 + i * 6;
    box([x, 1, -76], [4, 2, 6], 'dark');
    box([x, 1, -76 - 3 - g - 3], [4, 2, 6], 'dark');
    label(`${g} m`, [x, 3, -79 - g / 2], 0.5);
  });

  // ---------------------------------------------------------------- grapple park
  label('GRAPPLE PARK', [0, 6, 40], 1.2);
  box([-22, 10, 70], [12, 20, 12], 'dark');
  box([16, 14, 86], [10, 28, 10], 'dark');
  box([-4, 8, 112], [16, 16, 10], 'dark');
  box([32, 6, 122], [8, 12, 14], 'dark');
  box([-40, 15, 118], [6, 30, 6], 'metal', { surface: 'metal' });
  // beam to swing under
  box([44, 9, 64], [2, 18, 2], 'metal', { surface: 'metal' });
  box([44, 9, 100], [2, 18, 2], 'metal', { surface: 'metal' });
  box([44, 18.5, 82], [2.4, 1, 38], 'metal', { surface: 'metal' });
  // bridge from the first tower to the long block
  box([-13, 16.2, 91], [3, 0.4, 32], 'white', { rot: [0, 18, 0] });
  // low cover blocks to land on and slide off
  box([-8, 1, 58], [6, 2, 3], 'white');
  box([8, 1.5, 62], [4, 3, 4], 'white');
  box([24, 0.75, 100], [5, 1.5, 8], 'white');
  // ramp to launch from
  prims.push({ kind: 'wedge', center: [-30, 1.5, 40], size: [8, 3, 12], rotY: 0, mat: 'blue' });

  // ---------------------------------------------------------------- firing range
  // Firing line at z = 110 on x = -125, targets down -Z out to 300 m, weapon bench on the left.
  const RX = -125;
  const RZ = 110;
  label('FIRING RANGE', [RX, 6.5, RZ + 6], 1.2);
  box([RX, 0.004, RZ + 0.4], [46, 0.008, 0.3], 'orange', { noCollide: true });
  for (const d of [10, 20, 35, 50, 75, 100, 150, 200, 300]) {
    box([RX, 0.004, RZ - d], [46, 0.008, 0.12], 'white', { noCollide: true });
    label(`${d} m`, [RX - 24.5, 1.4, RZ - d], d >= 150 ? 1.2 : 0.7);
  }
  box([RX, 9, RZ - 306], [70, 18, 3], 'dark');
  box([RX - 34, 3, RZ - 150], [1, 6, 300], 'dark');
  box([RX + 34, 3, RZ - 150], [1, 6, 300], 'dark');
  // Low cover to peek from.
  box([RX - 9, 0.55, RZ - 4], [3, 1.1, 0.6], 'white');
  box([RX + 10, 0.6, RZ - 7], [0.6, 1.2, 3], 'white');
  // Weapon bench.
  box([RX - 12, 0.45, RZ + 3], [11, 0.9, 1.1], 'white');
  label('WEAPON BENCH  E TO TAKE', [RX - 12, 2.2, RZ + 3], 0.5);

  ziplines.push({ a: [-22, 20.4, 64.5], b: [16, 28.4, 81] });
  ziplines.push({ a: [-4, 16.4, 106.5], b: [32, 12.4, 115.5] });
  ziplines.push({ a: [-36.6, 0.2, 118], b: [-36.6, 29.6, 118], vertical: true });
  ziplines.push({ a: [6, 2.9, 20], b: [-22, 20.4, 63.5] });

  return {
    name: 'movement-lab',
    prims,
    ziplines,
    labels,
    spawn: { pos: [0, 0.1, 18], yaw: 0 },
    stations: [
      { name: 'Spawn', pos: [0, 0.1, 18], yaw: 0 },
      { name: 'Slope bay top', pos: [-62, 8.2, -14], yaw: 0 },
      { name: 'Mantle walls', pos: [50, 0.1, -8], yaw: 0 },
      { name: 'Steps and snags', pos: [45, 0.1, -36], yaw: 0 },
      { name: 'Gap jumps', pos: [44, 2.1, -74], yaw: 0 },
      { name: 'Wall bounce', pos: [6, 0.1, -20], yaw: 0 },
      { name: 'Grapple park', pos: [0, 0.1, 45], yaw: Math.PI },
      { name: 'Tower roof', pos: [16, 28.2, 86], yaw: Math.PI },
      { name: 'Firing range', pos: [-119, 0.1, 114], yaw: 0 },
    ],
  };
}
