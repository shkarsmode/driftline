import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  CircleGeometry,
  Uint32BufferAttribute,
} from 'three';
import { CELL, CELLS, type Island, POIS, roadDistance, SEA, SIZE } from '../br/island';
import { smoothstep } from '../br/noise';

const C = {
  sand: new Color('#d8c69c'),
  wetSand: new Color('#a99a76'),
  grass: new Color('#6c8c46'),
  grassLush: new Color('#5a7d3c'),
  grassDry: new Color('#a59a5a'),
  meadow: new Color('#8f9a4e'),
  forestFloor: new Color('#4b6634'),
  road: new Color('#9a8566'),
  roadEdge: new Color('#7d7050'),
  dirt: new Color('#8b7457'),
  gravel: new Color('#9b927f'),
  rock: new Color('#8d877d'),
  rockDark: new Color('#68635c'),
  seabed: new Color('#5d6b5c'),
};

/**
 * Terrain mesh for the island heightfield. The triangles follow Rapier's cell split exactly
 * (diagonal from (x1, z0) to (x0, z1), see tests/heightfield.test.ts) so feet meet the ground.
 * Colors are painted per vertex from height, slope and noise in a soft, readable palette;
 * a little procedural grain in the shader breaks up large areas up close.
 */
export function buildTerrain(island: Island): Group {
  const n = island.n;
  const pos = new Float32Array(n * n * 3);
  const col = new Float32Array(n * n * 3);
  const nz = island.noise;
  const c = new Color();
  for (let iz = 0; iz < n; iz++)
    for (let ix = 0; ix < n; ix++) {
      const i = iz * n + ix;
      const x = -SIZE / 2 + ix * CELL;
      const z = -SIZE / 2 + iz * CELL;
      const h = island.heights[i];
      pos[i * 3] = x;
      pos[i * 3 + 1] = h;
      pos[i * 3 + 2] = z;
      // Slope from the neighbouring samples.
      const hx = island.heights[iz * n + Math.min(n - 1, ix + 1)] - island.heights[iz * n + Math.max(0, ix - 1)];
      const hz = island.heights[Math.min(n - 1, iz + 1) * n + ix] - island.heights[Math.max(0, iz - 1) * n + ix];
      const flat = (2 * CELL) / Math.hypot(hx, 2 * CELL, hz);
      const steep = smoothstep(0.86, 0.66, flat);
      const n1 = nz.fbm(x / 60, z / 60, 3);
      const n2 = nz.noise(x / 14 + 40, z / 14 - 7);
      // Grass family: dark under the woods, open meadows lighter and yellower, dry up high.
      const wood = island.forest(x, z);
      c.copy(C.grass).lerp(C.grassLush, smoothstep(0.1, -0.4, n1));
      c.lerp(C.meadow, (1 - wood) * smoothstep(-0.1, 0.35, n1) * 0.55);
      c.lerp(C.forestFloor, wood * 0.7);
      c.lerp(C.grassDry, smoothstep(30, 60, h) * 0.7 + smoothstep(0.3, 0.6, n1) * 0.3);
      c.lerp(C.dirt, smoothstep(0.35, 0.65, n2) * 0.35);
      // Roads: packed dirt with darker shoulders.
      const rd = roadDistance(x, z);
      if (rd < 7) {
        c.lerp(C.roadEdge, smoothstep(6.5, 3.5, rd) * 0.8);
        c.lerp(C.road, smoothstep(3.2, 1.6, rd) * 0.9);
      }
      // Pads: packed gravel under the points of interest, with a ragged edge.
      for (const p of POIS) {
        const d = Math.hypot(x - p.x, z - p.z) + 9 * nz.noise(x / 16 + 3, z / 16 - 5);
        const k = smoothstep(p.r + 6, p.r * 0.7, d);
        if (k > 0) c.lerp(C.gravel, k * (0.72 + 0.18 * n2));
      }
      // Rock on slopes, darker on cliffs.
      c.lerp(C.rock, steep);
      c.lerp(C.rockDark, smoothstep(0.55, 0.35, flat) * 0.7);
      // Beach and seabed.
      const beach = smoothstep(SEA + 3.2, SEA + 1.2, h) * (1 - steep * 0.6);
      c.lerp(C.sand, beach);
      c.lerp(C.wetSand, smoothstep(SEA + 0.8, SEA - 0.4, h));
      c.lerp(C.seabed, smoothstep(SEA - 0.5, SEA - 4, h));
      // Subtle large-scale brightness variation.
      const lum = 0.94 + 0.08 * n2;
      col[i * 3] = c.r * lum;
      col[i * 3 + 1] = c.g * lum;
      col[i * 3 + 2] = c.b * lum;
    }
  const idx = new Uint32Array(CELLS * CELLS * 6);
  let k = 0;
  for (let iz = 0; iz < CELLS; iz++)
    for (let ix = 0; ix < CELLS; ix++) {
      const a = iz * n + ix;
      const b = a + 1;
      const cc = a + n;
      const d = cc + 1;
      idx[k++] = a;
      idx[k++] = cc;
      idx[k++] = b;
      idx[k++] = b;
      idx[k++] = cc;
      idx[k++] = d;
    }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('color', new BufferAttribute(col, 3));
  geo.setIndex(new Uint32BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0, envMapIntensity: 0.8 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTerrPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTerrPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTerrPos;
        float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float tNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x), mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float grain = tNoise(vTerrPos.xz * 1.7) * 0.6 + tNoise(vTerrPos.xz * 0.37) * 0.4;
        diffuseColor.rgb *= 0.9 + 0.2 * grain;`,
      );
  };
  mat.customProgramCacheKey = () => 'terrain-grain';
  const mesh = new Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  mesh.name = 'terrain';

  // A disc out to where the fog has swallowed it, so the sea meets the sky without an edge.
  const water = new Mesh(
    new CircleGeometry(4200, 96),
    new MeshStandardMaterial({ color: '#21607a', roughness: 0.06, metalness: 0.0, transparent: true, opacity: 0.86 }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = SEA;
  water.receiveShadow = true;
  water.name = 'water';

  // The sea floor beyond the heightfield, level with its outer edge so the square never shows.
  const floor = new Mesh(
    new CircleGeometry(4200, 64),
    new MeshStandardMaterial({ color: C.seabed.clone().multiplyScalar(0.94), roughness: 0.95 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -16.2;
  floor.name = 'seafloor';

  const g = new Group();
  g.add(mesh, floor, water);
  return g;
}
