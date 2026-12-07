import { CELL, CELLS, type Island, POIS, ROADS, SEA, SIZE } from '../../br/island';

/**
 * The island as a clean cartographic map, painted once from the heightfield: water tinted by
 * depth, a foam line on the coast, beaches, grass that dries out with height, darker stippled
 * woods, rock on steep ground, hillshading lit from the north-west, contour hints every 10 m,
 * roads, point-of-interest pads and (optionally) their names. North is up: image x grows east,
 * image y grows south, and the image covers the whole SIZE x SIZE square centered on the origin.
 *
 * Results are cached per island and size, so calling it again is free.
 */

type RGB = [number, number, number];

const DEEP: RGB = [12, 34, 48];
const SHALLOW: RGB = [52, 120, 138];
const FOAM: RGB = [226, 236, 226];
const SAND: RGB = [221, 204, 156];
const GRASS_LOW: RGB = [122, 148, 86];
const GRASS_HIGH: RGB = [168, 162, 112];
const WOODS: RGB = [58, 88, 52];
const ROCK: RGB = [146, 140, 128];
const ROCK_DARK: RGB = [104, 99, 91];

/** Light from the north-west, 45 degrees up (x east, y up, z south), and relief exaggeration. */
const LX = -0.5;
const LY = Math.SQRT1_2;
const LZ = -0.5;
const RELIEF = 2.2;
const CONTOUR = 10;

const cache = new WeakMap<Island, Map<string, HTMLCanvasElement>>();

/** Render (or fetch from the cache) the island map at `size` x `size` pixels. */
export function renderIslandMap(island: Island, size: number, labels = true): HTMLCanvasElement {
  const px = Math.max(64, Math.round(size));
  let byKey = cache.get(island);
  if (!byKey) cache.set(island, (byKey = new Map()));
  const key = `${px}${labels ? ':labels' : ''}`;
  const hit = byKey.get(key);
  if (hit) return hit;
  let out: HTMLCanvasElement;
  if (labels) {
    const base = renderIslandMap(island, px, false);
    out = document.createElement('canvas');
    out.width = out.height = px;
    const ctx = out.getContext('2d')!;
    ctx.drawImage(base, 0, 0);
    drawLabels(ctx, px);
  } else out = paint(island, px);
  byKey.set(key, out);
  return out;
}

const smooth = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function paint(island: Island, size: number): HTMLCanvasElement {
  const n = island.n;
  const H = island.heights;
  // Per-vertex hillshade (1 = flat), steepness (0 flat) and woodland.
  const shade = new Float32Array(n * n);
  const steep = new Float32Array(n * n);
  const wood = new Float32Array(n * n);
  for (let iz = 0; iz < n; iz++)
    for (let ix = 0; ix < n; ix++) {
      const i = iz * n + ix;
      const hx = (H[iz * n + Math.min(n - 1, ix + 1)] - H[iz * n + Math.max(0, ix - 1)]) / (2 * CELL);
      const hz = (H[Math.min(n - 1, iz + 1) * n + ix] - H[Math.max(0, iz - 1) * n + ix]) / (2 * CELL);
      const ex = hx * RELIEF;
      const ez = hz * RELIEF;
      const len = Math.sqrt(ex * ex + 1 + ez * ez);
      shade[i] = (-ex * LX + LY - ez * LZ) / len / LY;
      steep[i] = 1 - 1 / Math.sqrt(1 + hx * hx + hz * hz);
      if (H[i] > SEA + 0.5) wood[i] = island.forest(-SIZE / 2 + ix * CELL, -SIZE / 2 + iz * CELL);
    }

  // Pixel centers to grid cells, shared by every row and column.
  const mpp = SIZE / size;
  const cell = new Int32Array(size);
  const frac = new Float32Array(size);
  for (let p = 0; p < size; p++) {
    const f = Math.min(CELLS - 1e-4, Math.max(0, ((p + 0.5) * mpp) / CELL));
    cell[p] = Math.floor(f);
    frac[p] = f - cell[p];
  }

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  let prev = new Float32Array(size);
  let row = new Float32Array(size);
  const col: RGB = [0, 0, 0];
  const mix = (c: RGB, t: number) => {
    if (t <= 0) return;
    col[0] += (c[0] - col[0]) * t;
    col[1] += (c[1] - col[1]) * t;
    col[2] += (c[2] - col[2]) * t;
  };

  for (let py = 0; py < size; py++) {
    const iz = cell[py];
    const tz = frac[py];
    for (let px = 0; px < size; px++) {
      const ix = cell[px];
      const tx = frac[px];
      const a = iz * n + ix;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      const w00 = (1 - tx) * (1 - tz);
      const w10 = tx * (1 - tz);
      const w01 = (1 - tx) * tz;
      const w11 = tx * tz;
      const h = H[a] * w00 + H[b] * w10 + H[c] * w01 + H[d] * w11;
      const sh = shade[a] * w00 + shade[b] * w10 + shade[c] * w01 + shade[d] * w11;
      row[px] = h;

      let light: number;
      if (h < SEA) {
        const t = Math.pow(Math.min(1, (SEA - h) / 14), 0.6);
        col[0] = SHALLOW[0] + (DEEP[0] - SHALLOW[0]) * t;
        col[1] = SHALLOW[1] + (DEEP[1] - SHALLOW[1]) * t;
        col[2] = SHALLOW[2] + (DEEP[2] - SHALLOW[2]) * t;
        light = 1 + (sh - 1) * 0.25;
      } else {
        const st = steep[a] * w00 + steep[b] * w10 + steep[c] * w01 + steep[d] * w11;
        const wd = wood[a] * w00 + wood[b] * w10 + wood[c] * w01 + wood[d] * w11;
        const e = smooth(6, 58, h);
        col[0] = GRASS_LOW[0] + (GRASS_HIGH[0] - GRASS_LOW[0]) * e;
        col[1] = GRASS_LOW[1] + (GRASS_HIGH[1] - GRASS_LOW[1]) * e;
        col[2] = GRASS_LOW[2] + (GRASS_HIGH[2] - GRASS_LOW[2]) * e;
        mix(WOODS, wd * 0.85);
        // Woods get a faint stipple, like tree dots on a survey map.
        if (wd > 0.3) {
          const hsh = (Math.imul(px, 73856093) ^ Math.imul(py, 19349663)) >>> 0;
          if ((hsh & 1023) < 90 * wd) mix(WOODS, 0.55);
        }
        const rock = smooth(0.08, 0.22, st);
        mix(ROCK, rock * 0.85);
        mix(ROCK_DARK, smooth(0.3, 0.5, st) * 0.7);
        mix(SAND, smooth(2.6, 1.0, h) * (1 - rock * 0.8));
        light = sh;
      }
      light = light < 0.45 ? 0.45 : light > 1.35 ? 1.35 : light;
      let r = col[0] * light;
      let g = col[1] * light;
      let bl = col[2] * light;

      // Coastline and contour hints against the left and upper neighbours.
      const hl = px > 0 ? row[px - 1] : h;
      const hu = py > 0 ? prev[px] : h;
      if (h >= SEA !== hl >= SEA || h >= SEA !== hu >= SEA) {
        r = FOAM[0];
        g = FOAM[1];
        bl = FOAM[2];
      } else if (h > SEA + 1) {
        const k = Math.floor(h / CONTOUR);
        const kl = Math.floor(hl / CONTOUR);
        const ku = Math.floor(hu / CONTOUR);
        if (k !== kl || k !== ku) {
          // Every fifth line (50 m) is an index contour, a little darker.
          const idx = Math.max(k, kl, ku) % 5 === 0 ? 0.74 : 0.86;
          r *= idx;
          g *= idx;
          bl *= idx;
        }
      } else if (h < SEA - 2) {
        // Two depth lines offshore: the shelf edge and the drop-off.
        const shelf = h >= -4 !== hl >= -4 || h >= -4 !== hu >= -4;
        const drop = h >= -9 !== hl >= -9 || h >= -9 !== hu >= -9;
        if (shelf || drop) {
          r = r * 0.8 + 60;
          g = g * 0.8 + 70;
          bl = bl * 0.8 + 72;
        }
      }
      const o = (py * size + px) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = bl;
      data[o + 3] = 255;
    }
    const t = prev;
    prev = row;
    row = t;
  }
  ctx.putImageData(img, 0, 0);

  const ppm = size / SIZE;
  const X = (x: number) => (x + SIZE / 2) * ppm;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Point-of-interest pads: packed ground, dashed edge.
  for (const p of POIS) {
    ctx.beginPath();
    ctx.arc(X(p.x), X(p.z), p.r * ppm, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(214, 206, 184, 0.14)';
    ctx.fill();
    ctx.setLineDash([5 * ppm, 3.5 * ppm]);
    ctx.lineWidth = Math.max(1, 1.1 * ppm);
    ctx.strokeStyle = 'rgba(246, 240, 222, 0.4)';
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // Roads: a dark casing under a pale track.
  const road = (width: number, style: string) => {
    ctx.lineWidth = width * ppm;
    ctx.strokeStyle = style;
    for (const r of ROADS) {
      ctx.beginPath();
      r.forEach(([x, z], i) => (i ? ctx.lineTo(X(x), X(z)) : ctx.moveTo(X(x), X(z))));
      ctx.stroke();
    }
  };
  road(6.5, 'rgba(58, 48, 34, 0.5)');
  road(3.2, '#e6d9b6');
  return canvas;
}

function drawLabels(ctx: CanvasRenderingContext2D, size: number) {
  const ppm = size / SIZE;
  const fs = Math.max(9, Math.round(size * 0.0135));
  ctx.font = `700 ${fs}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  ctx.letterSpacing = `${(fs * 0.12).toFixed(1)}px`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (const p of POIS) {
    const x = (p.x + SIZE / 2) * ppm;
    const y = (p.z + SIZE / 2) * ppm;
    ctx.lineWidth = fs * 0.32;
    ctx.strokeStyle = 'rgba(10, 14, 20, 0.78)';
    ctx.strokeText(p.name, x, y);
    ctx.fillStyle = '#f6f2e6';
    ctx.fillText(p.name, x, y);
  }
}
