import {
  CanvasTexture,
  Color,
  LinearMipmapLinearFilter,
  type Material,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
} from 'three';

/**
 * Graybox materials: a procedural meter grid mapped triplanar in world space, so every
 * surface reads distance and speed at a glance regardless of how a primitive is rotated.
 */

function gridTexture(base: string, line: string, accent: string): Texture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);
  // Subtle noise so large flat areas do not look like plastic.
  const img = g.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 10;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  // Quarter-meter lines (texture covers 1 m).
  g.strokeStyle = line;
  g.globalAlpha = 0.35;
  g.lineWidth = 2;
  for (let i = 1; i < 4; i++) {
    const p = (i * size) / 4;
    g.beginPath();
    g.moveTo(p, 0);
    g.lineTo(p, size);
    g.moveTo(0, p);
    g.lineTo(size, p);
    g.stroke();
  }
  // Meter border.
  g.globalAlpha = 0.9;
  g.lineWidth = 6;
  g.strokeStyle = accent;
  g.strokeRect(0, 0, size, size);
  g.globalAlpha = 1;
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.anisotropy = 16;
  return tex;
}

/** Surface patterns for the world style (the island), painted on a 512 px canvas. */
type Pattern = 'slab' | 'plaster' | 'tiles' | 'ribs' | 'planks' | 'formwork' | 'plain';

/** Which pattern each material key gets in the world style, and how many meters one tile covers. */
const WORLD: Record<string, { pattern: Pattern; meters: number }> = {
  floor: { pattern: 'slab', meters: 2 },
  wall: { pattern: 'plaster', meters: 4 },
  white: { pattern: 'plaster', meters: 4 },
  dark: { pattern: 'tiles', meters: 1 },
  metal: { pattern: 'ribs', meters: 1 },
  orange: { pattern: 'ribs', meters: 1 },
  blue: { pattern: 'ribs', meters: 1 },
  teal: { pattern: 'ribs', meters: 1 },
  red: { pattern: 'plaster', meters: 4 },
  yellow: { pattern: 'ribs', meters: 1 },
  green: { pattern: 'ribs', meters: 1 },
  concrete: { pattern: 'formwork', meters: 2 },
  wood: { pattern: 'planks', meters: 1 },
};

function worldTexture(base: string, line: string, pattern: Pattern): Texture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);
  // Soft blotches first (they must tile, so each is drawn at its wrapped copies too).
  const blot = pattern === 'plaster' || pattern === 'formwork' || pattern === 'slab' ? 70 : 24;
  for (let i = 0; i < blot; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 20 + Math.random() * 70;
    const light = Math.random() < 0.5;
    for (const ox of [-size, 0, size])
      for (const oy of [-size, 0, size]) {
        const grad = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        grad.addColorStop(0, light ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = grad;
        g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
  }
  const img = g.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 8;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  g.strokeStyle = line;
  g.fillStyle = line;
  const hLine = (y: number, w: number, a: number) => {
    g.globalAlpha = a;
    g.fillRect(0, y - w / 2, size, w);
  };
  const vLine = (x: number, y0: number, y1: number, w: number, a: number) => {
    g.globalAlpha = a;
    g.fillRect(x - w / 2, y0, w, y1 - y0);
  };
  if (pattern === 'slab') {
    // Two meter slabs with a thin seam.
    hLine(1, 3, 0.45);
    vLine(1, 0, size, 3, 0.45);
  } else if (pattern === 'formwork') {
    // Board-formed concrete: panel seams every meter and tie holes.
    hLine(1, 3, 0.35);
    hLine(size / 2, 2, 0.25);
    vLine(1, 0, size, 3, 0.35);
    vLine(size / 2, 0, size, 2, 0.25);
    g.globalAlpha = 0.45;
    for (const x of [64, 192, 320, 448])
      for (const y of [64, 192, 320, 448]) {
        g.beginPath();
        g.arc(x, y, 3.5, 0, Math.PI * 2);
        g.fill();
      }
  } else if (pattern === 'tiles') {
    // Roof tiles: six courses, each shaded from light to dark, staggered joints.
    const rows = 6;
    const rh = size / rows;
    for (let r = 0; r < rows; r++) {
      const grad = g.createLinearGradient(0, r * rh, 0, (r + 1) * rh);
      grad.addColorStop(0, 'rgba(255,255,255,0.06)');
      grad.addColorStop(1, 'rgba(0,0,0,0.22)');
      g.globalAlpha = 1;
      g.fillStyle = grad;
      g.fillRect(0, r * rh, size, rh);
      g.fillStyle = line;
      const off = r % 2 ? rh * 0.75 : 0;
      for (let x = off; x < size + rh; x += rh * 1.5) vLine(x % size, r * rh, (r + 1) * rh, 2, 0.35);
    }
  } else if (pattern === 'ribs') {
    // Corrugated sheet: eight ribs per meter, shaded like a sine.
    const ribs = 8;
    const rw = size / ribs;
    for (let i = 0; i < ribs; i++) {
      const grad = g.createLinearGradient(i * rw, 0, (i + 1) * rw, 0);
      grad.addColorStop(0, 'rgba(0,0,0,0.16)');
      grad.addColorStop(0.45, 'rgba(255,255,255,0.10)');
      grad.addColorStop(1, 'rgba(0,0,0,0.16)');
      g.globalAlpha = 1;
      g.fillStyle = grad;
      g.fillRect(i * rw, 0, rw, size);
    }
  } else if (pattern === 'planks') {
    // Five boards per meter with dark gaps, grain streaks and staggered butt joints.
    const rows = 5;
    const rh = size / rows;
    for (let r = 0; r < rows; r++) {
      g.globalAlpha = 0.1 + Math.random() * 0.08;
      g.fillStyle = Math.random() < 0.5 ? '#000' : '#fff';
      g.fillRect(0, r * rh, size, rh);
      g.fillStyle = line;
      for (let k = 0; k < 7; k++) hLine(r * rh + 6 + Math.random() * (rh - 12), 1.2, 0.12);
      hLine(r * rh + 1, 3, 0.6);
      vLine((r * 197) % size, r * rh, (r + 1) * rh, 3, 0.5);
    }
  }
  g.globalAlpha = 1;
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.anisotropy = 16;
  return tex;
}

function triplanar(mat: MeshStandardMaterial, tex: Texture, scale: number) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.triMap = { value: tex };
    shader.uniforms.triScale = { value: scale };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTriPos;\nvarying vec3 vTriNormal;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 triWorld = modelMatrix * vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          triWorld = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        #endif
        vTriPos = triWorld.xyz;
        vTriNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform sampler2D triMap;\nuniform float triScale;\nvarying vec3 vTriPos;\nvarying vec3 vTriNormal;',
      )
      .replace(
        '#include <map_fragment>',
        `vec3 triN = normalize(vTriNormal);
        vec3 bw = pow(abs(triN), vec3(6.0));
        bw /= (bw.x + bw.y + bw.z);
        vec3 tx = texture2D(triMap, vTriPos.zy * triScale).rgb;
        vec3 ty = texture2D(triMap, vTriPos.xz * triScale).rgb;
        vec3 tz = texture2D(triMap, vTriPos.xy * triScale).rgb;
        diffuseColor.rgb *= tx * bw.x + ty * bw.y + tz * bw.z;`,
      );
  };
  mat.customProgramCacheKey = () => 'triplanar';
  return mat;
}

interface GrayboxSpec {
  base: string;
  line: string;
  accent: string;
  roughness: number;
  metalness?: number;
}

const SPECS: Record<string, GrayboxSpec> = {
  floor: { base: '#a9adb1', line: '#5b6066', accent: '#474c52', roughness: 0.9 },
  wall: { base: '#7c8189', line: '#3c4148', accent: '#2f343a', roughness: 0.85 },
  dark: { base: '#4a5059', line: '#262a30', accent: '#1d2025', roughness: 0.8 },
  orange: { base: '#d9743a', line: '#8a3f17', accent: '#6e3010', roughness: 0.7 },
  blue: { base: '#4f86c9', line: '#24507f', accent: '#1b3c62', roughness: 0.75 },
  yellow: { base: '#e1bd45', line: '#8f7217', accent: '#6e5710', roughness: 0.7 },
  green: { base: '#5ea36a', line: '#2f6139', accent: '#244a2b', roughness: 0.85 },
  white: { base: '#d8dadc', line: '#8d9196', accent: '#6c7075', roughness: 0.85 },
  metal: { base: '#8f969e', line: '#50565d', accent: '#3d4247', roughness: 0.45, metalness: 0.6 },
  concrete: { base: '#b9b6ae', line: '#7d7a73', accent: '#6a675f', roughness: 0.92 },
  rock: { base: '#8e8a82', line: '#8e8a82', accent: '#8e8a82', roughness: 0.95 },
  wood: { base: '#9a7350', line: '#6a4a30', accent: '#5a3e27', roughness: 0.85 },
  red: { base: '#c2463b', line: '#7a2620', accent: '#5e1d18', roughness: 0.75 },
  teal: { base: '#3e9c94', line: '#1f5c57', accent: '#174744', roughness: 0.75 },
  trunk: { base: '#6b5440', line: '#6b5440', accent: '#6b5440', roughness: 0.95 },
  leaf: { base: '#5d7f3c', line: '#5d7f3c', accent: '#5d7f3c', roughness: 0.9 },
  leafDry: { base: '#8f8a4a', line: '#8f8a4a', accent: '#8f8a4a', roughness: 0.9 },
};

const cache = new Map<string, Material>();

/**
 * Material for a level surface. 'grid' is the Movement Lab look (a meter grid on everything);
 * 'world' paints each key as a believable surface (slabs, plaster, roof tiles, corrugated
 * sheet, boards) for the battle royale island.
 */
export function grayboxMaterial(key = 'floor', style: 'grid' | 'world' = 'grid'): Material {
  const id = `${style}:${key}`;
  const hit = cache.get(id);
  if (hit) return hit;
  const spec = SPECS[key] ?? SPECS.floor;
  const world = style === 'world' ? (WORLD[key] ?? { pattern: 'plain' as Pattern, meters: 2 }) : null;
  const tex = world ? worldTexture(spec.base, spec.line, world.pattern) : gridTexture(spec.base, spec.line, spec.accent);
  const mat = new MeshStandardMaterial({
    // The grid textures are authored a little dark; this lifts them to concrete-like albedo.
    color: new Color().setScalar(world ? 1.12 : 1.4),
    roughness: spec.roughness,
    metalness: spec.metalness ?? 0,
    envMapIntensity: 0.9,
  });
  triplanar(mat, tex, world ? 1 / world.meters : 1);
  if (world) mat.customProgramCacheKey = () => 'triplanar';
  mat.name = `${style}:${key}`;
  cache.set(id, mat);
  return mat;
}
