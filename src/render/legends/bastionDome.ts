import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  CustomBlending,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  Vector4,
} from 'three';
import type { Effect } from '../../br/abilities';
import type { Match } from '../../br/match';
import { DOME, type DomeEffect } from '../../legends/bastion';
import { WORLD_RAY } from '../../legends/common';
import type { EffectView, LegendViewCtx } from './types';

/** BASTION's signature blue, a hot near-white for impacts, and a deep blue for the canister glass. */
export const BASTION_BLUE = new Color('#4fa8ff');
export const BASTION_HOT = new Color('#cfe9ff');

const DOWN = new Vector3(0, -1, 0);
const probe = new Vector3();

/**
 * Height of the floor at (x, z) near `nearY`: a short ray down through the level (floors,
 * roofs, terrain), the terrain height if that finds nothing close.
 */
export function groundY(m: Match, x: number, z: number, nearY: number): number {
  const hit = m.phys.raycast(probe.set(x, nearY + 1.6, z), DOWN, 6, WORLD_RAY);
  if (hit && hit.distance > 0.02) return hit.point.y;
  const g = m.island.heightAt(x, z);
  return Math.abs(g - nearY) < 4 ? g : nearY;
}

// ------------------------------------------------------------------ canister

const canGeo = {
  body: new CylinderGeometry(0.085, 0.095, 0.24, 18),
  cap: new CylinderGeometry(0.06, 0.085, 0.05, 18),
  band: new CylinderGeometry(0.099, 0.099, 0.028, 18, 1, true),
  core: new SphereGeometry(0.045, 12, 8),
};
const canMat = {
  body: new MeshStandardMaterial({ color: '#2a3442', roughness: 0.42, metalness: 0.7 }),
  cap: new MeshStandardMaterial({ color: '#c9d2dc', roughness: 0.35, metalness: 0.8 }),
  glow: new MeshStandardMaterial({ color: '#0b1a2b', emissive: BASTION_BLUE, emissiveIntensity: 3.2, roughness: 0.4 }),
};

/** The thrown canister: dark body, bright caps and two glowing bands (shared parts). */
export function makeCanister(): Group {
  const g = new Group();
  const body = new Mesh(canGeo.body, canMat.body);
  body.castShadow = true;
  g.add(body);
  for (const y of [-0.135, 0.135]) {
    const c = new Mesh(canGeo.cap, canMat.cap);
    c.position.y = y;
    if (y < 0) c.rotation.x = Math.PI;
    g.add(c);
  }
  for (const y of [-0.06, 0.06]) {
    const b = new Mesh(canGeo.band, canMat.glow);
    b.position.y = y;
    g.add(b);
  }
  const core = new Mesh(canGeo.core, canMat.glow);
  core.position.y = 0.17;
  g.add(core);
  return g;
}

/** Place a canister: tumbling along its flight, or standing on the ground once landed. */
export function poseCanister(c: Group, e: { phase: string; lob: { pos: Vector3; prev: Vector3 } }, alpha: number, t: number) {
  if (e.phase === 'flying') {
    c.position.lerpVectors(e.lob.prev, e.lob.pos, alpha);
    c.rotation.set(t * 11, t * 3, t * 7);
  } else c.rotation.set(0, t * 0.6, 0);
}

// ------------------------------------------------------------------ dome shell

/**
 * A geodesic sphere whose hex cells are the dual of its triangles: each fragment knows its
 * barycentric weights (the cell borders are where the two largest are equal) and a random
 * value per cell (the corner it belongs to), so the shader draws clean hexagons with no
 * pinching at the top.
 */
function geodesic(detail: number): BufferGeometry {
  const ico = new IcosahedronGeometry(1, detail);
  const pos = ico.getAttribute('position');
  const n = pos.count;
  const bary = new Float32Array(n * 3);
  const cell = new Float32Array(n * 3);
  const rand = (x: number, y: number, z: number) => {
    const h = Math.sin(Math.round(x * 1e4) * 12.9898 + Math.round(y * 1e4) * 78.233 + Math.round(z * 1e4) * 37.719) * 43758.5453;
    return h - Math.floor(h);
  };
  for (let t = 0; t < n; t += 3) {
    const r = [0, 1, 2].map((k) => rand(pos.getX(t + k), pos.getY(t + k), pos.getZ(t + k)));
    for (let k = 0; k < 3; k++) {
      bary[(t + k) * 3 + k] = 1;
      cell.set(r, (t + k) * 3);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', pos);
  g.setAttribute('aBary', new Float32BufferAttribute(bary, 3));
  g.setAttribute('aCell', new Float32BufferAttribute(cell, 3));
  g.computeBoundingSphere();
  ico.dispose();
  return g;
}

const DOME_GEO = geodesic(7);

const DOME_VERT = /* glsl */ `
  attribute vec3 aBary;
  attribute vec3 aCell;
  varying vec3 vBary;
  varying vec3 vCell;
  varying vec3 vDir;
  varying vec3 vWorld;
  varying vec3 vNormal;
  void main() {
    vBary = aBary;
    vCell = aCell;
    vDir = normalize(position);
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vNormal = normalize(mat3(modelMatrix) * position);
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const DOME_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform float uTime;
  uniform float uAge;
  uniform float uFall;
  uniform float uRadius;
  uniform vec4 uHits[${DOME.hits}];
  varying vec3 vBary;
  varying vec3 vCell;
  varying vec3 vDir;
  varying vec3 vWorld;
  varying vec3 vNormal;
  float sq(float x) { return x * x; }
  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorld);
    float fres = pow(1.0 - abs(dot(N, V)), 2.6);

    // Hex cells: borders where the two largest barycentric weights meet.
    vec3 b = vBary;
    float mx = max(b.x, max(b.y, b.z));
    float mn = min(b.x, min(b.y, b.z));
    float md = b.x + b.y + b.z - mx - mn;
    float e = mx - md;
    float aa = fwidth(e);
    float line = 1.0 - smoothstep(0.03, 0.03 + aa * 1.5 + 0.02, e);
    float cell = b.x >= mx ? vCell.x : (b.y >= mx ? vCell.y : vCell.z);
    float inner = smoothstep(0.55, 1.0, mx);

    // Each cell breathes on its own; a soft band climbs the dome now and then.
    float shimmer = 0.5 + 0.5 * sin(uTime * (0.7 + cell * 1.9) + cell * 37.0);
    float h = vDir.y;
    float bandAt = fract(uTime * 0.16) * 1.5 - 0.25;
    float band = exp(-sq((h - bandAt) * 8.0));

    // Impacts: a hot flash, a ripple running out over the surface, the cells around lit.
    float ring = 0.0;
    float flash = 0.0;
    float lit = 0.0;
    for (int i = 0; i < ${DOME.hits}; i++) {
      vec4 hit = uHits[i];
      if (hit.w < 0.0 || hit.w > 1.0) continue;
      float d = length(vDir - hit.xyz) * uRadius;
      float k = 1.0 - hit.w;
      ring += exp(-sq((d - 0.2 - hit.w * 3.2) * 4.5)) * k;
      flash += exp(-d * d * 9.0) * exp(-hit.w * 8.0);
      lit += (1.0 - smoothstep(0.0, 1.1, d)) * exp(-hit.w * 5.0);
    }

    // Rising: a bright charge that settles. Collapsing: cells drop out from the top, edges burning.
    float rise = exp(-uAge * 4.5);
    float order = cell * 0.55 + (0.5 - h * 0.5) * 0.45;
    float cut = uFall * 1.2;
    if (order < cut) discard;
    float burn = (1.0 - smoothstep(0.0, 0.1, order - cut)) * step(0.001, uFall);

    float body = 0.035 + 0.05 * shimmer * inner;
    float lines = line * (0.5 + 0.35 * shimmer + 1.6 * band);
    float glow = body + lines + fres * 1.1 + band * 0.1 + lit * (0.35 + line * 1.4) + rise * (0.8 + line * 3.0);
    vec3 col = uColor * glow + uHot * (fres * fres * 0.4 + ring * (0.3 + line * 2.6) + flash * 4.5 + burn * 3.0);
    float a = clamp(body * 1.6 + line * 0.18 + fres * 0.34 + ring * 0.3 + flash * 0.4 + burn * 0.3, 0.0, 0.85);
    gl_FragColor = vec4(col, a);
  }`;

/** Premultiplied blending: the shell both tints what is behind it a little and glows. */
function premultiplied(m: ShaderMaterial): ShaderMaterial {
  m.blending = CustomBlending;
  m.blendSrc = OneFactor;
  m.blendDst = OneMinusSrcAlphaFactor;
  return m;
}

function domeMaterial(): ShaderMaterial {
  return premultiplied(
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      uniforms: {
        uColor: { value: BASTION_BLUE },
        uHot: { value: BASTION_HOT },
        uTime: { value: 0 },
        uAge: { value: 0 },
        uFall: { value: 0 },
        uRadius: { value: DOME.radius },
        uHits: { value: Array.from({ length: DOME.hits }, () => new Vector4(0, 1, 0, -1)) },
      },
      vertexShader: DOME_VERT,
      fragmentShader: DOME_FRAG,
    }),
  );
}

// ------------------------------------------------------------------ base ring

const RING_VERT = /* glsl */ `
  attribute float aSide;
  varying float vSide;
  varying float vAround;
  void main() {
    vSide = aSide;
    vAround = uv.x;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const RING_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform float uTime;
  uniform float uFade;
  varying float vSide;
  varying float vAround;
  float sq(float x) { return x * x; }
  void main() {
    // Brightest on the line where the shell meets the ground, a glow spilling inward.
    float core = exp(-sq(vSide * 7.0));
    float spill = exp(-max(0.0, -vSide) * 2.4) * step(vSide, 0.0) * 0.35;
    float dash = 0.75 + 0.25 * sin(vAround * 6.2831 * 40.0 - uTime * 3.0);
    vec3 col = (uColor * (spill + core * 0.9) + uHot * core * 0.9) * dash * uFade;
    gl_FragColor = vec4(col, 1.0);
  }`;

/**
 * The line where the dome meets the floor: around the circle, the floor height is found and
 * the sphere's radius at that height used, twice over, so the ring sits on slopes and steps.
 */
function baseRing(m: Match, c: Vector3, radius: number): BufferGeometry {
  const seg = 72;
  const pos: number[] = [];
  const uv: number[] = [];
  const side: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const cx = Math.cos(a);
    const sz = Math.sin(a);
    let r = radius;
    let y = c.y;
    for (let k = 0; k < 2; k++) {
      y = groundY(m, c.x + cx * r, c.z + sz * r, c.y);
      const dy = y - c.y;
      r = Math.sqrt(Math.max(0.01, radius * radius - dy * dy));
    }
    // Inner, line, outer: the line is the bright core, the strip spills inward over the floor.
    for (const [o, s] of [
      [-0.9, -1],
      [0, 0],
      [0.12, 0.25],
    ] as const) {
      const rr = Math.max(0.05, r + o);
      const gy = o === 0 ? y : groundY(m, c.x + cx * rr, c.z + sz * rr, y);
      pos.push(cx * rr, gy - c.y + 0.04, sz * rr);
      uv.push(i / seg, 0);
      side.push(s);
    }
  }
  for (let i = 0; i < seg; i++)
    for (let k = 0; k < 2; k++) {
      const a = i * 3 + k;
      const b = (i + 1) * 3 + k;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setAttribute('aSide', new Float32BufferAttribute(side, 1));
  g.setIndex(idx);
  return g;
}

/**
 * BULWARK DOME: the canister in flight, then a hex energy shell rising from where it landed
 * (fresnel rim, shimmering cells, ripples where bullets stop), a glowing line where it meets
 * the floor, and a collapse that drops the cells out from the top.
 */
export class DomeView implements EffectView {
  private readonly root = new Group();
  private readonly canister = makeCanister();
  private readonly shell: Mesh;
  private readonly mat = domeMaterial();
  private ring: Mesh | null = null;
  private ringMat: ShaderMaterial | null = null;
  private readonly tmp = new Vector3();

  constructor(
    private readonly e: DomeEffect,
    ctx: LegendViewCtx,
  ) {
    this.shell = new Mesh(DOME_GEO, this.mat);
    this.shell.visible = false;
    this.shell.renderOrder = 6;
    this.shell.frustumCulled = false;
    this.root.add(this.shell, this.canister);
    ctx.scene.add(this.root);
  }

  update(_e: Effect, _dt: number, ctx: LegendViewCtx) {
    const e = this.e;
    const now = ctx.match.time;
    poseCanister(this.canister, e, ctx.alpha, ctx.time);
    if (e.phase === 'flying') {
      this.canister.position.lerpVectors(e.lob.prev, e.lob.pos, ctx.alpha);
      return;
    }
    if (!this.ring) this.buildRing(ctx);
    const age = now - e.landedAt;
    this.canister.position.copy(e.pos).setY(e.pos.y + 0.14);
    const fall = e.phase === 'down' ? Math.min(1, (age - DOME.time) / DOME.fall) : 0;
    // The sim radius eases out over the rise; past it the shell holds full size.
    const k = Math.min(1, age / DOME.rise);
    const radius = DOME.radius * (0.12 + 0.88 * (1 - (1 - k) ** 3));
    this.shell.visible = fall < 1;
    this.shell.position.copy(e.pos);
    this.shell.scale.setScalar(radius);
    const u = this.mat.uniforms;
    u.uTime.value = ctx.time;
    u.uAge.value = age;
    u.uFall.value = fall;
    u.uRadius.value = radius;
    const hits = u.uHits.value as Vector4[];
    for (let i = 0; i < DOME.hits; i++) {
      const a = now - e.hitTimes[i];
      if (a < 0 || a > 1) hits[i].w = -1;
      else {
        const d = this.tmp.copy(e.hitPoints[i]).sub(e.pos).normalize();
        hits[i].set(d.x, d.y, d.z, a);
      }
    }
    if (this.ring && this.ringMat) {
      this.ring.position.copy(e.pos);
      this.ringMat.uniforms.uTime.value = ctx.time;
      this.ringMat.uniforms.uFade.value = Math.min(1, age / DOME.rise) * (1 - fall);
    }
    this.canister.visible = fall < 0.9;
  }

  private buildRing(ctx: LegendViewCtx) {
    this.ringMat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      uniforms: {
        uColor: { value: BASTION_BLUE },
        uHot: { value: BASTION_HOT },
        uTime: { value: 0 },
        uFade: { value: 0 },
      },
      vertexShader: RING_VERT,
      fragmentShader: RING_FRAG,
    });
    this.ring = new Mesh(baseRing(ctx.match, this.e.pos, DOME.radius), this.ringMat);
    this.ring.renderOrder = 5;
    this.root.add(this.ring);
  }

  dispose() {
    this.root.removeFromParent();
    this.mat.dispose();
    this.ring?.geometry.dispose();
    this.ringMat?.dispose();
  }
}
