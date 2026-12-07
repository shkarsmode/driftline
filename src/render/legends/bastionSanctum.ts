import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { Effect } from '../../br/abilities';
import type { Match } from '../../br/match';
import { SANCTUM, type SanctumEffect } from '../../legends/bastion';
import { BASTION_HOT, groundY, makeCanister, poseCanister } from './bastionDome';
import type { EffectView, LegendViewCtx } from './types';

/** The field's light: a softer, paler blue than the dome, warm-white at its hottest. */
const SANCTUM_BLUE = new Color('#5fb8ff');
const RINGS = 7;
const SEGS = 44;
const MOTES = 96;
const CURTAIN = 1.8;

/** Floor height under a point of the field, kept inside the field's height band. */
function floorAt(m: Match, c: Vector3, x: number, z: number): { y: number; inside: number } {
  const y = groundY(m, x, z, c.y);
  const dy = y - c.y;
  return {
    y: Math.max(-SANCTUM.below, Math.min(SANCTUM.above, dy)),
    inside: dy >= -SANCTUM.below && dy <= SANCTUM.above ? 1 : 0,
  };
}

/**
 * The ground disk, laid over the floor: rings of points out to the field's radius, each set
 * to the floor height there, with the distance from the center (0..1) and the angle (0..1)
 * for the shader. Also returns the rim heights for the curtain.
 */
function groundDisk(m: Match, c: Vector3): { disk: BufferGeometry; rim: Float32Array } {
  const pos: number[] = [];
  const att: number[] = [];
  const idx: number[] = [];
  const rim = new Float32Array(SEGS + 1);
  const mid = floorAt(m, c, c.x, c.z);
  for (let k = 0; k <= RINGS; k++) {
    // Rings closer together toward the rim, where the detail is.
    const f = Math.sqrt(k / RINGS);
    const r = SANCTUM.radius * f;
    for (let i = 0; i <= SEGS; i++) {
      const a = (i / SEGS) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const g = k === 0 ? mid : i === SEGS ? null : floorAt(m, c, c.x + x, c.z + z);
      // The seam column repeats the first one (same point, angle 1 instead of 0).
      const y = g ? g.y : pos[k * (SEGS + 1) * 3 + 1] - 0.05;
      const inside = g ? g.inside : att[k * (SEGS + 1) * 3 + 2];
      pos.push(x, y + 0.05, z);
      att.push(f, i / SEGS, inside);
      if (k === RINGS) rim[i] = y;
    }
  }
  for (let k = 0; k < RINGS; k++)
    for (let i = 0; i < SEGS; i++) {
      const a = k * (SEGS + 1) + i;
      const b = a + SEGS + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('aDisk', new Float32BufferAttribute(att, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return { disk: g, rim };
}

/** The soft wall of light around the rim: a strip standing on the rim heights. */
function curtain(rim: Float32Array): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= SEGS; i++) {
    const a = (i / SEGS) * Math.PI * 2;
    const x = Math.cos(a) * SANCTUM.radius;
    const z = Math.sin(a) * SANCTUM.radius;
    for (const v of [0, 1]) {
      pos.push(x, rim[i] + 0.04, z);
      uv.push(i / SEGS, v);
    }
  }
  for (let i = 0; i < SEGS; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** Motes: one quad drawn MOTES times, each with its spot, phase, speed, size and floor height. */
function motes(m: Match, c: Vector3): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const seed = new Float32Array(MOTES * 4);
  const base = new Float32Array(MOTES * 2);
  for (let i = 0; i < MOTES; i++) {
    const a = i * 2.39996 + Math.random() * 0.4;
    const r = SANCTUM.radius * 0.94 * Math.sqrt((i + 0.5) / MOTES);
    seed.set([a, r, Math.random(), 0.12 + Math.random() * 0.16], i * 4);
    const f = floorAt(m, c, c.x + Math.cos(a) * r, c.z + Math.sin(a) * r);
    base.set([f.y, (0.07 + Math.random() * 0.07) * f.inside], i * 2);
  }
  g.setAttribute('aSeed', new InstancedBufferAttribute(seed, 4));
  g.setAttribute('aBase', new InstancedBufferAttribute(base, 2));
  g.instanceCount = MOTES;
  return g;
}

const DISK_VERT = /* glsl */ `
  attribute vec3 aDisk;
  varying vec3 vDisk;
  varying vec2 vXZ;
  void main() {
    vDisk = aDisk;
    vXZ = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const DISK_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform float uTime;
  uniform float uReach;
  uniform float uFade;
  varying vec3 vDisk;
  varying vec2 vXZ;
  float sq(float x) { return x * x; }
  void main() {
    float r = vDisk.x;
    if (r > uReach) discard;
    float ang = vDisk.y;
    // The front sweeping out while it grows.
    float front = exp(-sq((uReach - r) * 16.0)) * (1.0 - step(0.999, uReach));
    // A crisp line at the rim with a glow spilling inward.
    float rim = exp(-sq((r - 0.985) * 70.0));
    float spill = exp(-(1.0 - r) * 7.0);
    // Slow pulses breathing out from the middle.
    float p1 = fract(uTime * 0.32);
    float p2 = fract(uTime * 0.32 + 0.5);
    float pulse = exp(-sq((r - p1) * 12.0)) * (1.0 - p1) + exp(-sq((r - p2) * 12.0)) * (1.0 - p2);
    // An inner circle of dashes and a ring of ticks inside the rim, turning slowly.
    float circ = exp(-sq((r - 0.34) * 90.0)) * step(0.35, fract(ang * 20.0 + uTime * 0.05));
    float ticks = step(0.86, r) * step(r, 0.92) * step(0.78, fract(ang * 60.0 - uTime * 0.03));
    // A faint floor of soft cells.
    vec2 q = vXZ * 0.9;
    float cells = 0.5 + 0.5 * sin(q.x * 3.1 + sin(q.y * 1.7 + uTime * 0.4)) * sin(q.y * 2.9 + sin(q.x * 1.3 - uTime * 0.3));
    float fill = 0.05 + 0.045 * cells;
    vec3 col = uColor * (fill + spill * 0.45 + pulse * 0.32 + circ * 0.7 + ticks * 0.55) + uHot * (rim * 1.25 + front * 1.4);
    gl_FragColor = vec4(col * uFade * vDisk.z, 1.0);
  }`;

const CURTAIN_VERT = /* glsl */ `
  uniform float uHeight;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec3 p = position;
    p.y += uv.y * uHeight;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;

const CURTAIN_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform float uTime;
  uniform float uFade;
  varying vec2 vUv;
  float sq(float x) { return x * x; }
  void main() {
    float v = vUv.y;
    float a = pow(max(0.0, 1.0 - v), 2.2);
    float streak = 0.55 + 0.45 * sin(vUv.x * 6.2831 * 36.0 + uTime * 0.6) * sin(vUv.x * 6.2831 * 9.0 - uTime * 0.35);
    float rise = exp(-sq((v - fract(uTime * 0.45)) * 9.0)) * (1.0 - v);
    vec3 col = uColor * (a * 0.95 * streak + rise * 0.5) + uHot * exp(-v * 30.0) * 0.8;
    gl_FragColor = vec4(col * uFade, 1.0);
  }`;

const MOTE_VERT = /* glsl */ `
  attribute vec4 aSeed;
  attribute vec2 aBase;
  uniform float uTime;
  uniform float uReach;
  uniform float uFade;
  varying vec2 vUv;
  varying float vA;
  void main() {
    float f = fract(aSeed.z + uTime * aSeed.w);
    float ang = aSeed.x + f * 0.25;
    vec3 c = vec3(cos(ang) * aSeed.y, aBase.x + 0.08 + f * 3.0, sin(ang) * aSeed.y);
    vec4 mv = modelViewMatrix * vec4(c, 1.0);
    mv.xy += position.xy * aBase.y * (1.0 - 0.45 * f);
    gl_Position = projectionMatrix * mv;
    vUv = position.xy;
    vA = sin(3.14159 * f) * uFade * step(aSeed.y / ${SANCTUM.radius.toFixed(1)}, uReach);
  }`;

const MOTE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  varying vec2 vUv;
  varying float vA;
  void main() {
    float d2 = dot(vUv, vUv);
    if (d2 > 1.0) discard;
    float core = exp(-d2 * 9.0);
    float halo = (1.0 - d2) * 0.35;
    gl_FragColor = vec4((uColor * halo * 1.4 + uHot * core * 2.4) * vA, 1.0);
  }`;

function glowMaterial(
  vertexShader: string,
  fragmentShader: string,
  extra: Record<string, { value: unknown }> = {},
): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    uniforms: {
      uColor: { value: SANCTUM_BLUE },
      uHot: { value: BASTION_HOT },
      uTime: { value: 0 },
      uFade: { value: 0 },
      uReach: { value: 0 },
      ...extra,
    },
    vertexShader,
    fragmentShader,
  });
}

/**
 * SANCTUM: the canister in flight, then a glowing disk laid over the floor out to the
 * field's edge (a bright rim, slow pulses breathing out, turning dashes), a soft curtain of
 * light standing on the rim, and motes rising inside. It sweeps out from the canister when it
 * lands and fades when the field ends.
 */
export class SanctumView implements EffectView {
  private readonly root = new Group();
  private readonly canister = makeCanister();
  private parts: { meshes: Mesh[]; mats: ShaderMaterial[]; curtain: ShaderMaterial } | null = null;

  constructor(
    private readonly e: SanctumEffect,
    ctx: LegendViewCtx,
  ) {
    this.canister.scale.setScalar(1.15);
    this.root.add(this.canister);
    ctx.scene.add(this.root);
  }

  update(_e: Effect, _dt: number, ctx: LegendViewCtx) {
    const e = this.e;
    poseCanister(this.canister, e, ctx.alpha, ctx.time);
    if (e.phase === 'flying') return;
    if (!this.parts) this.build(ctx.match);
    const p = this.parts!;
    const age = ctx.match.time - e.landedAt;
    this.canister.position.copy(e.pos).setY(e.pos.y + 0.16);
    const k = Math.min(1, age / SANCTUM.rise);
    const reach = 1 - (1 - k) ** 3;
    const fall = age > SANCTUM.time ? Math.min(1, (age - SANCTUM.time) / SANCTUM.fall) : 0;
    const fade = Math.min(1, age / 0.15) * (1 - fall);
    const t = ctx.match.time;
    for (const m of p.mats) {
      m.uniforms.uTime.value = t;
      m.uniforms.uFade.value = fade;
      m.uniforms.uReach.value = reach;
    }
    p.curtain.uniforms.uHeight.value = CURTAIN * reach * (1 - fall * 0.7);
    this.canister.visible = fall < 0.9;
  }

  private build(m: Match) {
    const c = this.e.pos;
    const { disk, rim } = groundDisk(m, c);
    const diskMat = glowMaterial(DISK_VERT, DISK_FRAG);
    diskMat.polygonOffset = true;
    diskMat.polygonOffsetFactor = -2;
    diskMat.polygonOffsetUnits = -2;
    const curtainMat = glowMaterial(CURTAIN_VERT, CURTAIN_FRAG, { uHeight: { value: 0 } });
    const moteMat = glowMaterial(MOTE_VERT, MOTE_FRAG);
    const meshes = [new Mesh(disk, diskMat), new Mesh(curtain(rim), curtainMat), new Mesh(motes(m, c), moteMat)];
    meshes[0].renderOrder = 4;
    meshes[1].renderOrder = 5;
    meshes[2].renderOrder = 5;
    // The motes' quads are placed in the shader, so the bounds of the quad mean nothing.
    meshes[2].frustumCulled = false;
    for (const o of meshes) {
      o.position.copy(c);
      this.root.add(o);
    }
    this.parts = { meshes, mats: [diskMat, curtainMat, moteMat], curtain: curtainMat };
  }

  dispose() {
    this.root.removeFromParent();
    if (!this.parts) return;
    for (const o of this.parts.meshes) o.geometry.dispose();
    for (const mat of this.parts.mats) mat.dispose();
    this.parts = null;
  }
}
