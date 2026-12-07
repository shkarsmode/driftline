import {
  AdditiveBlending,
  type BufferAttribute,
  type Camera,
  CanvasTexture,
  DataTexture,
  type DirectionalLight,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NormalBlending,
  type Object3D,
  RGBAFormat,
  ShaderMaterial,
  SRGBColorSpace,
  type Texture,
  UniformsLib,
  UniformsUtils,
  Vector3,
} from 'three';

/**
 * Render helpers shared by the VEIL and SALVO views: camera-facing particle batches drawn in
 * one instanced call (glowing or softly lit), streak batches, particle pools without
 * per-frame allocations, procedural textures, and a per-scene registry so one set of batches
 * serves every effect of a legend. Nothing here knows about either legend.
 */

// ------------------------------------------------------------------ registry

interface Entry {
  value: { dispose(): void };
  refs: number;
}
const registry = new WeakMap<object, Map<string, Entry>>();

/** Get (or make) the shared object `key` for a scene and hold a reference to it. */
export function acquire<T extends { dispose(): void }>(scene: object, key: string, make: () => T): T {
  let map = registry.get(scene);
  if (!map) registry.set(scene, (map = new Map()));
  let e = map.get(key);
  if (!e) {
    e = { value: make(), refs: 0 };
    map.set(key, e);
  }
  e.refs++;
  return e.value as T;
}

/** The shared object `key` of a scene if someone holds it. */
export function peek<T>(scene: object, key: string): T | undefined {
  return registry.get(scene)?.get(key)?.value as T | undefined;
}

/** Drop a reference; the last one disposes the object. */
export function release(scene: object, key: string) {
  const map = registry.get(scene);
  const e = map?.get(key);
  if (!map || !e) return;
  if (--e.refs <= 0) {
    map.delete(key);
    e.value.dispose();
  }
}

// ------------------------------------------------------------------ textures

function rand(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise on a `period` grid, smooth, 0..1. */
function valueNoise(seed: number, period: number) {
  const r = rand(seed);
  const g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = r();
  return (x: number, y: number) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const at = (i: number, j: number) => g[(((j % period) + period) % period) * period + (((i % period) + period) % period)];
    const a = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * ux;
    const b = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * ux;
    return a + (b - a) * uy;
  };
}

function canvasTexture(c: HTMLCanvasElement): CanvasTexture {
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** A square RGBA8 texture from raw bytes, mipmapped. */
function dataTexture(data: Uint8Array, size: number): DataTexture {
  const t = new DataTexture(data, size, size, RGBAFormat);
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** A soft round glow: white, alpha falling off from the middle. */
export function dotTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  // Close to a gaussian, so even a big bright one has no visible rim.
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.75)');
  grad.addColorStop(0.42, 'rgba(255,255,255,0.25)');
  grad.addColorStop(0.65, 'rgba(255,255,255,0.07)');
  grad.addColorStop(0.85, 'rgba(255,255,255,0.015)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return canvasTexture(c);
}

/**
 * Four billowing puffs in a 2x2 atlas. Alpha is the density (a cluster of soft lobes eroded
 * by noise, fading to nothing at the edge); the color channels hold a shading term (thin
 * rims bright, the thick middle and the crevices darker) that lit smoke multiplies in.
 */
export function smokeAtlas(): DataTexture {
  const S = 128;
  const d = new Uint8Array(S * 2 * S * 2 * 4);
  const n1 = valueNoise(11, 16);
  const n2 = valueNoise(29, 16);
  const fbm = (x: number, y: number) => {
    let s = 0;
    let a = 0.5;
    let f = 1;
    for (let o = 0; o < 4; o++) {
      s += a * n1(x * f, y * f);
      f *= 2.03;
      a *= 0.5;
    }
    return s / 0.9375;
  };
  for (let frame = 0; frame < 4; frame++) {
    const r = rand(100 + frame * 37);
    // A few lobes around the middle make the billowing outline.
    const lobes: [number, number, number][] = [[0, 0, 0.55]];
    for (let i = 0; i < 6; i++) {
      const a = r() * Math.PI * 2;
      const rr = 0.18 + r() * 0.28;
      lobes.push([Math.cos(a) * rr, Math.sin(a) * rr * 0.9, 0.26 + r() * 0.2]);
    }
    const ox = (frame % 2) * S;
    const oy = Math.floor(frame / 2) * S;
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const u = (x + 0.5) / S - 0.5;
        const v = (y + 0.5) / S - 0.5;
        let dens = 0;
        for (const [lx, ly, lr] of lobes) {
          const dx = (u * 2 - lx) / lr;
          const dy = (v * 2 - ly) / lr;
          dens = Math.max(dens, Math.exp(-(dx * dx + dy * dy) * 1.6));
        }
        const rad = Math.hypot(u, v) * 2;
        const edge = Math.max(0, 1 - rad * rad);
        const n = fbm(u * 5 + frame * 7.3, v * 5 - frame * 3.1);
        const fine = n2(u * 22 + frame * 5, v * 22);
        // Dense in the lobes with a soft but readable edge, so a few layers already hide what is behind.
        const m = Math.max(0, Math.min(1, (dens * edge * (0.55 + 0.6 * n) - 0.1) / 0.5));
        const a = m * m * (3 - 2 * m);
        // Shading: crevices (low noise) darker, plus a touch of fine grain.
        const shade = Math.max(0, Math.min(1, 0.45 + 0.55 * n + (fine - 0.5) * 0.18));
        const i = ((oy + y) * S * 2 + ox + x) * 4;
        const v8 = Math.round(shade * 255);
        d[i] = d[i + 1] = d[i + 2] = v8;
        d[i + 3] = Math.round(a * 255);
      }
  }
  // Data, not color: the shading term is used linearly.
  return dataTexture(d, S * 2);
}

/** A dark scorch mark with a ragged edge and a few streaks. */
export function scorchTexture(): DataTexture {
  const S = 128;
  const data = new Uint8Array(S * S * 4);
  const n = valueNoise(71, 12);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S - 0.5;
      const v = (y + 0.5) / S - 0.5;
      const r = Math.hypot(u, v) * 2;
      const a = Math.atan2(v, u);
      const rays = 0.84 + 0.16 * Math.sin(a * 7 + n(u * 4, v * 4) * 5);
      const ragged = r + (n(u * 9 + 3, v * 9) - 0.5) * 0.3;
      let alpha = Math.max(0, 1 - Math.pow(Math.max(0, ragged) / (0.95 * rays), 1.7));
      alpha *= 0.6 + 0.4 * n(u * 16, v * 16);
      const i = (y * S + x) * 4;
      const tone = 20 + 26 * n(u * 7, v * 7);
      data[i] = tone;
      data[i + 1] = tone * 0.9;
      data[i + 2] = tone * 0.8;
      data[i + 3] = Math.round(Math.min(1, alpha * 1.1) * 255);
    }
  const t = dataTexture(data, S);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** The scene's sun (the first directional light), if any. */
export function findSun(scene: Object3D): DirectionalLight | null {
  let sun: DirectionalLight | null = null;
  scene.traverse((o) => {
    if (!sun && (o as DirectionalLight).isDirectionalLight) sun = o as DirectionalLight;
  });
  return sun;
}

// ------------------------------------------------------------------ uploads

/**
 * Marks the first items of dynamic attributes for upload, reusing one range object per
 * attribute (three.js empties the list after each upload), so nothing is allocated per frame.
 */
export class Uploader {
  private readonly ranges: { start: number; count: number }[];

  constructor(private readonly attrs: readonly BufferAttribute[]) {
    this.ranges = attrs.map(() => ({ start: 0, count: 0 }));
  }

  upload(items: number) {
    for (let i = 0; i < this.attrs.length; i++) {
      const at = this.attrs[i];
      const r = this.ranges[i];
      r.count = Math.max(1, items) * at.itemSize;
      at.updateRanges.length = 0;
      at.updateRanges.push(r);
      at.needsUpdate = true;
    }
  }
}

// ------------------------------------------------------------------ billboards

const QUAD = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];

export interface BillboardOptions {
  map: Texture;
  /** 'add': glowing, additive. 'lit': soft smoke shaded by the sun, sorted back to front. */
  mode: 'add' | 'lit';
  /** Atlas columns (1 for a single image, 2 for a 2x2 atlas). */
  cols?: number;
  renderOrder?: number;
  /** Lie flat (world XZ plane) instead of facing the camera: glows on the ground. */
  flat?: boolean;
}

/**
 * Camera-facing quads in one instanced draw. Each instance: a position, a radius (half size,
 * meters), a rotation, an atlas frame, an HDR color with opacity, and a distance under which
 * it fades so the camera can stand inside a cloud without hard edges.
 */
/** Sort keys: depths from KEY_FAR meters in front down to KEY_FAR behind, 1/64 m steps; up to KEY_SLOTS quads. */
const KEY_FAR = 4096;
const KEY_SPAN = KEY_FAR * 2 * 64;
const KEY_SLOTS = 4096;

export class Billboards {
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  count = 0;
  private readonly geo: InstancedBufferGeometry;
  private readonly aPos: InstancedBufferAttribute;
  private readonly aColor: InstancedBufferAttribute;
  private readonly aParam: InstancedBufferAttribute;
  /** Where push() writes: the attribute arrays themselves, or staging copies when sorted. */
  private readonly sPos: Float32Array;
  private readonly sColor: Float32Array;
  private readonly sParam: Float32Array;
  /** Sort keys (depth and index packed in one number) and their power-of-two sized views. */
  private readonly keys: Float64Array | null;
  private readonly keyViews: Float64Array[] = [];
  private readonly fwd = new Vector3();
  private readonly up: Uploader;

  constructor(
    readonly max: number,
    opts: BillboardOptions,
  ) {
    const lit = opts.mode === 'lit';
    if (lit && max > KEY_SLOTS) throw new Error(`Billboards: at most ${KEY_SLOTS} sorted quads`);
    const defines: Record<string, string> = {};
    if (lit) defines.LIT = '';
    if (opts.flat) defines.FLAT = '';
    const geo = new InstancedBufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(QUAD, 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.aPos = new InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(DynamicDrawUsage);
    this.aColor = new InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(DynamicDrawUsage);
    this.aParam = new InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(DynamicDrawUsage);
    geo.setAttribute('aPos', this.aPos);
    geo.setAttribute('aColor', this.aColor);
    geo.setAttribute('aParam', this.aParam);
    geo.instanceCount = 0;
    this.geo = geo;
    this.up = new Uploader([this.aPos, this.aColor, this.aParam]);
    this.sPos = lit ? new Float32Array(max * 3) : (this.aPos.array as Float32Array);
    this.sColor = lit ? new Float32Array(max * 4) : (this.aColor.array as Float32Array);
    this.sParam = lit ? new Float32Array(max * 4) : (this.aParam.array as Float32Array);
    this.keys = lit ? new Float64Array(Math.max(64, 2 ** Math.ceil(Math.log2(max)))) : null;
    if (this.keys) for (let size = 64; size <= this.keys.length; size *= 2) this.keyViews.push(this.keys.subarray(0, size));
    const uniforms = UniformsUtils.merge([
      UniformsLib.fog,
      {
        uMap: { value: null },
        uCols: { value: opts.cols ?? 1 },
        uSun: { value: new Vector3(0, 1, 0) },
        uSunColor: { value: new Vector3(1.6, 1.5, 1.35) },
        uAmbient: { value: new Vector3(0.36, 0.4, 0.48) },
      },
    ]);
    uniforms.uMap.value = opts.map;
    this.material = new ShaderMaterial({
      uniforms,
      defines,
      transparent: true,
      depthWrite: false,
      fog: lit,
      blending: lit ? NormalBlending : AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aPos;
        attribute vec4 aColor;
        attribute vec4 aParam;
        uniform float uCols;
        varying vec2 vUv;
        varying vec2 vOff;
        varying vec4 vColor;
        varying float vFade;
        #include <fog_pars_vertex>
        void main() {
          float c = cos(aParam.y);
          float s = sin(aParam.y);
          vec2 q = position.xy;
          vec2 r = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
        #ifdef FLAT
          vec4 mvPosition = viewMatrix * vec4(aPos + vec3(r.x, 0.0, r.y) * aParam.x, 1.0);
        #else
          vec4 mvPosition = viewMatrix * vec4(aPos, 1.0);
          mvPosition.xy += r * aParam.x;
        #endif
          vec2 cell = vec2(mod(aParam.z, uCols), floor(aParam.z / uCols));
          vUv = (q * 0.5 + 0.5 + cell) / uCols;
          vOff = r;
          vColor = aColor;
          float d = -mvPosition.z;
          vFade = aParam.w > 0.0 ? clamp((d - 0.2 * aParam.w) / (0.8 * aParam.w), 0.0, 1.0) : 1.0;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uSun;
        uniform vec3 uSunColor;
        uniform vec3 uAmbient;
        varying vec2 vUv;
        varying vec2 vOff;
        varying vec4 vColor;
        varying float vFade;
        #include <fog_pars_fragment>
        void main() {
          vec4 t = texture2D(uMap, vUv);
          float a = t.a * vColor.a * vFade;
          if (a < 0.004) discard;
        #ifdef LIT
          // A puff is lit like a soft sphere: wrapped sun on the side facing it, sky all round.
          float r2 = min(dot(vOff, vOff), 1.0);
          vec3 n = normalize(vec3(vOff, sqrt(1.0 - r2) * 0.9 + 0.15));
          float ndl = dot(n, uSun);
          float sun = max(ndl, 0.0) * 0.75 + (ndl * 0.5 + 0.5) * 0.25;
          float shade = mix(0.48, 1.1, t.r);
          vec3 col = vColor.rgb * (uAmbient + uSunColor * sun) * shade;
          gl_FragColor = vec4(col, a);
          #include <fog_fragment>
        #else
          gl_FragColor = vec4(vColor.rgb * mix(1.0, t.r, 0.6), a);
        #endif
        }`,
    });
    this.mesh = new Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = opts.renderOrder ?? (lit ? 6 : 7);
  }

  begin() {
    this.count = 0;
  }

  /** Add one quad (dropped when full). `near`: fade out closer than this to the camera (0 = never). */
  push(
    x: number,
    y: number,
    z: number,
    radius: number,
    rot: number,
    r: number,
    g: number,
    b: number,
    a: number,
    frame = 0,
    near = 0,
  ) {
    if (this.count >= this.max || a <= 0.002 || radius <= 0) return;
    const i = this.count++;
    const p = this.sPos;
    const c = this.sColor;
    const q = this.sParam;
    p[i * 3] = x;
    p[i * 3 + 1] = y;
    p[i * 3 + 2] = z;
    c[i * 4] = r;
    c[i * 4 + 1] = g;
    c[i * 4 + 2] = b;
    c[i * 4 + 3] = a;
    q[i * 4] = radius;
    q[i * 4 + 1] = rot;
    q[i * 4 + 2] = frame;
    q[i * 4 + 3] = near;
  }

  /** Upload what was pushed (sorted back to front for lit smoke). */
  end(camera: Camera, sunWorld?: Vector3) {
    const n = this.count;
    const keys = this.keys;
    if (keys && n > 0) {
      const P = this.aPos.array as Float32Array;
      const C = this.aColor.array as Float32Array;
      const Q = this.aParam.array as Float32Array;
      const cam = camera.matrixWorld.elements;
      const cx = cam[12];
      const cy = cam[13];
      const cz = cam[14];
      // Camera forward is -Z of its world matrix.
      const fx = -cam[8];
      const fy = -cam[9];
      const fz = -cam[10];
      const sp = this.sPos;
      // Far first: the key grows as the depth shrinks (1/64 m steps), the index in the low bits.
      // A native numeric sort of a typed array, no comparator and nothing allocated.
      let v = 0;
      while (this.keyViews[v].length < n) v++;
      const view = this.keyViews[v];
      for (let i = 0; i < n; i++) {
        const depth = (sp[i * 3] - cx) * fx + (sp[i * 3 + 1] - cy) * fy + (sp[i * 3 + 2] - cz) * fz;
        const q = Math.max(0, Math.min(KEY_SPAN, Math.round((KEY_FAR - depth) * 64)));
        view[i] = q * KEY_SLOTS + i;
      }
      for (let i = n; i < view.length; i++) view[i] = Infinity;
      view.sort();
      for (let k = 0; k < n; k++) {
        const key = view[k];
        const i = key - Math.floor(key / KEY_SLOTS) * KEY_SLOTS;
        P[k * 3] = sp[i * 3];
        P[k * 3 + 1] = sp[i * 3 + 1];
        P[k * 3 + 2] = sp[i * 3 + 2];
        for (let j = 0; j < 4; j++) {
          C[k * 4 + j] = this.sColor[i * 4 + j];
          Q[k * 4 + j] = this.sParam[i * 4 + j];
        }
      }
    }
    if (sunWorld) this.fwd.copy(sunWorld).transformDirection(camera.matrixWorldInverse);
    if (sunWorld) this.material.uniforms.uSun.value.copy(this.fwd);
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    this.up.upload(n);
  }

  dispose() {
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.material.dispose();
  }
}

// ------------------------------------------------------------------ streaks

/** Glowing segments (sparks, falling shells, trails) in one instanced additive draw; the head end is brightest. */
export class Streaks {
  readonly mesh: Mesh;
  private readonly material: ShaderMaterial;
  private readonly geo: InstancedBufferGeometry;
  private readonly start: InstancedBufferAttribute;
  private readonly end_: InstancedBufferAttribute;
  private readonly color: InstancedBufferAttribute;
  private readonly width: InstancedBufferAttribute;
  private readonly up: Uploader;
  count = 0;

  constructor(readonly max: number) {
    const geo = new InstancedBufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.start = new InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(DynamicDrawUsage);
    this.end_ = new InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(DynamicDrawUsage);
    this.color = new InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(DynamicDrawUsage);
    this.width = new InstancedBufferAttribute(new Float32Array(max), 1).setUsage(DynamicDrawUsage);
    geo.setAttribute('aStart', this.start);
    geo.setAttribute('aEnd', this.end_);
    geo.setAttribute('aColor', this.color);
    geo.setAttribute('aWidth', this.width);
    this.up = new Uploader([this.start, this.end_, this.color, this.width]);
    geo.instanceCount = 0;
    this.geo = geo;
    this.material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aStart;
        attribute vec3 aEnd;
        attribute vec4 aColor;
        attribute float aWidth;
        varying vec4 vColor;
        varying vec2 vUv;
        void main() {
          vec3 p = mix(aStart, aEnd, position.y);
          vec3 d = aEnd - aStart;
          float len = length(d);
          vec3 dir = len > 1e-5 ? d / len : vec3(0.0, 1.0, 0.0);
          vec3 toCam = normalize(cameraPosition - p);
          vec3 side = cross(dir, toCam);
          float sl = length(side);
          side = sl > 1e-4 ? side / sl : vec3(1.0, 0.0, 0.0);
          float dist = length(cameraPosition - p);
          float w = max(aWidth, dist * 0.0011);
          p += side * position.x * w;
          vUv = position.xy;
          vColor = aColor;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vColor;
        varying vec2 vUv;
        void main() {
          float across = 1.0 - vUv.x * vUv.x;
          float along = pow(vUv.y, 1.4);
          float a = across * across * along * vColor.a;
          gl_FragColor = vec4(vColor.rgb, a);
        }`,
    });
    this.mesh = new Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
  }

  begin() {
    this.count = 0;
  }

  /** A segment from tail (x0..) to head (x1..). */
  push(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    w: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ) {
    if (this.count >= this.max || a <= 0.002) return;
    const i = this.count++;
    this.start.setXYZ(i, x0, y0, z0);
    this.end_.setXYZ(i, x1, y1, z1);
    this.color.setXYZW(i, r, g, b, a);
    this.width.setX(i, w);
  }

  end() {
    const n = this.count;
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    this.up.upload(n);
  }

  dispose() {
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.material.dispose();
  }
}

// ------------------------------------------------------------------ particle pools

/** What a new particle starts with (fill the shared `P` and pass it to Particles.spawn). */
export interface ParticleInit {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  /** Radius at birth and at death. */
  size0: number;
  size1: number;
  rot: number;
  spin: number;
  /** HDR color at birth and at death. */
  r: number;
  g: number;
  b: number;
  r1: number;
  g1: number;
  b1: number;
  alpha: number;
  /** Fraction of life to fade in, and where the fade out begins. */
  fadeIn: number;
  fadeOut: number;
  /** Velocity damping per second and downward acceleration (negative rises). */
  drag: number;
  gravity: number;
  frame: number;
  near: number;
}

/** A reusable init record: set what matters, then spawn. `resetInit` restores the defaults. */
export const P: ParticleInit = {
  x: 0,
  y: 0,
  z: 0,
  vx: 0,
  vy: 0,
  vz: 0,
  life: 1,
  size0: 0.1,
  size1: 0.1,
  rot: 0,
  spin: 0,
  r: 1,
  g: 1,
  b: 1,
  r1: 1,
  g1: 1,
  b1: 1,
  alpha: 1,
  fadeIn: 0,
  fadeOut: 0.5,
  drag: 0,
  gravity: 0,
  frame: 0,
  near: 0,
};

export function resetInit(): ParticleInit {
  P.vx = P.vy = P.vz = 0;
  P.rot = P.spin = 0;
  P.fadeIn = 0;
  P.fadeOut = 0.5;
  P.drag = P.gravity = 0;
  P.frame = 0;
  P.near = 0;
  P.alpha = 1;
  return P;
}

const FIELDS = 25;

/**
 * Billboard particles in flat typed arrays: spawn copies an init record in, update moves
 * and ages them (removing the dead by swapping in the last), draw pushes them to a batch.
 */
export class Particles {
  n = 0;
  private readonly f: Float32Array;

  constructor(readonly max: number) {
    this.f = new Float32Array(max * FIELDS);
  }

  /** Copy an init record in (false when the pool is full); born `delay` seconds into the next update. */
  spawn(p: ParticleInit, delay = 0): boolean {
    if (this.n >= this.max) return false;
    const o = this.n++ * FIELDS;
    const f = this.f;
    f[o] = p.x;
    f[o + 1] = p.y;
    f[o + 2] = p.z;
    f[o + 3] = p.vx;
    f[o + 4] = p.vy;
    f[o + 5] = p.vz;
    f[o + 6] = -delay;
    f[o + 7] = Math.max(0.01, p.life);
    f[o + 8] = p.size0;
    f[o + 9] = p.size1;
    f[o + 10] = p.rot;
    f[o + 11] = p.spin;
    f[o + 12] = p.r;
    f[o + 13] = p.g;
    f[o + 14] = p.b;
    f[o + 15] = p.r1;
    f[o + 16] = p.g1;
    f[o + 17] = p.b1;
    f[o + 18] = p.alpha;
    f[o + 19] = p.fadeIn;
    f[o + 20] = p.fadeOut;
    f[o + 21] = p.drag;
    f[o + 22] = p.gravity;
    f[o + 23] = p.frame;
    f[o + 24] = p.near;
    return true;
  }

  update(dt: number) {
    const f = this.f;
    let i = 0;
    while (i < this.n) {
      const o = i * FIELDS;
      const age0 = f[o + 6];
      const age = (f[o + 6] = age0 + dt);
      if (age >= f[o + 7]) {
        this.n--;
        if (i < this.n) f.copyWithin(o, this.n * FIELDS, this.n * FIELDS + FIELDS);
        continue;
      }
      i++;
      // Not born yet, or born during this step: move only for the time it has lived.
      if (age <= 0) continue;
      const h = age0 < 0 ? age : dt;
      const k = Math.exp(-f[o + 21] * h);
      f[o + 3] *= k;
      f[o + 4] = f[o + 4] * k - f[o + 22] * h;
      f[o + 5] *= k;
      f[o] += f[o + 3] * h;
      f[o + 1] += f[o + 4] * h;
      f[o + 2] += f[o + 5] * h;
      f[o + 10] += f[o + 11] * h;
    }
  }

  draw(b: Billboards) {
    const f = this.f;
    for (let i = 0; i < this.n; i++) {
      const o = i * FIELDS;
      if (f[o + 6] < 0) continue;
      const t = f[o + 6] / f[o + 7];
      const grow = 1 - (1 - t) * (1 - t);
      const size = f[o + 8] + (f[o + 9] - f[o + 8]) * grow;
      const fin = f[o + 19];
      const fout = f[o + 20];
      let a = f[o + 18];
      if (fin > 0 && t < fin) a *= t / fin;
      if (t > fout) a *= 1 - (t - fout) / Math.max(1e-3, 1 - fout);
      b.push(
        f[o],
        f[o + 1],
        f[o + 2],
        size,
        f[o + 10],
        f[o + 12] + (f[o + 15] - f[o + 12]) * t,
        f[o + 13] + (f[o + 16] - f[o + 13]) * t,
        f[o + 14] + (f[o + 17] - f[o + 14]) * t,
        a,
        f[o + 23],
        f[o + 24],
      );
    }
  }

  clear() {
    this.n = 0;
  }
}

const SFIELDS = 14;

/** Streak particles (sparks): a glowing segment along the velocity, falling and slowing. */
export class Sparks {
  n = 0;
  private readonly f: Float32Array;

  constructor(readonly max: number) {
    this.f = new Float32Array(max * SFIELDS);
  }

  spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    width: number,
    r: number,
    g: number,
    b: number,
    drag = 1.5,
    gravity = 9.8,
    delay = 0,
  ) {
    if (this.n >= this.max) return;
    const o = this.n++ * SFIELDS;
    const f = this.f;
    f[o] = x;
    f[o + 1] = y;
    f[o + 2] = z;
    f[o + 3] = vx;
    f[o + 4] = vy;
    f[o + 5] = vz;
    f[o + 6] = -delay;
    f[o + 7] = Math.max(0.01, life);
    f[o + 8] = width;
    f[o + 9] = r;
    f[o + 10] = g;
    f[o + 11] = b;
    f[o + 12] = drag;
    f[o + 13] = gravity;
  }

  update(dt: number) {
    const f = this.f;
    let i = 0;
    while (i < this.n) {
      const o = i * SFIELDS;
      const age0 = f[o + 6];
      const age = (f[o + 6] = age0 + dt);
      if (age >= f[o + 7]) {
        this.n--;
        if (i < this.n) f.copyWithin(o, this.n * SFIELDS, this.n * SFIELDS + SFIELDS);
        continue;
      }
      i++;
      if (age <= 0) continue;
      const h = age0 < 0 ? age : dt;
      const k = Math.exp(-f[o + 12] * h);
      f[o + 3] *= k;
      f[o + 4] = f[o + 4] * k - f[o + 13] * h;
      f[o + 5] *= k;
      f[o] += f[o + 3] * h;
      f[o + 1] += f[o + 4] * h;
      f[o + 2] += f[o + 5] * h;
    }
  }

  /** Each spark's tail trails `tail` seconds of its velocity. */
  draw(s: Streaks, tail = 0.03) {
    const f = this.f;
    for (let i = 0; i < this.n; i++) {
      const o = i * SFIELDS;
      if (f[o + 6] < 0) continue;
      const k = 1 - f[o + 6] / f[o + 7];
      s.push(
        f[o] - f[o + 3] * tail,
        f[o + 1] - f[o + 4] * tail,
        f[o + 2] - f[o + 5] * tail,
        f[o],
        f[o + 1],
        f[o + 2],
        f[o + 8],
        f[o + 9],
        f[o + 10],
        f[o + 11],
        k * k,
      );
    }
  }

  clear() {
    this.n = 0;
  }
}

/** Uniform random point direction helpers that do not allocate. */
export function randomDir(out: Vector3, upBias = 0): Vector3 {
  const u = Math.random() * 2 - 1;
  const a = Math.random() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  out.set(Math.cos(a) * s, u, Math.sin(a) * s);
  if (upBias > 0) out.y = Math.abs(out.y) * upBias + out.y * (1 - upBias);
  return out.normalize();
}

// ------------------------------------------------------------------ clock

/** What the clock needs from the view context. */
interface ClockCtx {
  readonly match: { readonly time: number };
  readonly alpha: number;
  readonly time: number;
}

/**
 * Effect time that follows the match (the rendered moment between two ticks) instead of the
 * wall clock: effects freeze while the game is paused and keep pace when automation steps
 * the simulation ahead. `tick` once per rendered frame; `delay` for spawning from match events
 * (which happen between frames) so the particles come out at the right moment.
 */
export class FxClock {
  /** Effect time of the current frame and the step since the last one (seconds). */
  now = 0;
  dt = 0;
  private started = false;
  private frame = Number.NaN;

  /** Advance once per rendered frame (repeat calls in the same frame return false). */
  tick(ctx: ClockCtx): boolean {
    if (ctx.time === this.frame) return false;
    this.frame = ctx.time;
    const t = ctx.match.time - (1 - ctx.alpha) / 120;
    if (!this.started) {
      this.started = true;
      this.now = t;
    }
    this.dt = Math.min(1, Math.max(0, t - this.now));
    this.now = Math.max(this.now, t);
    return true;
  }

  /** Delay for something that happens now in the match, to be born in the next update. */
  delay(ctx: ClockCtx): number {
    return Math.min(1, Math.max(0, ctx.match.time - this.now));
  }
}
