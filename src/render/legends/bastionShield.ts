import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Quaternion,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
} from 'three';
import { sfx } from '../../audio/sfx';
import type { Soldier } from '../../br/soldier';
import { type BastionKit, GUN_SHIELD } from '../../legends/bastion';
import { BASTION_BLUE, BASTION_HOT } from './bastionDome';
import type { KitView, LegendViewCtx } from './types';

const W = GUN_SHIELD.halfWidth;
const H = GUN_SHIELD.halfHeight;
const R = GUN_SHIELD.radius;
/** Seconds the panel takes to unfold and to fold away. */
const RAISE = 0.16;
const LOWER = 0.14;
const SHARDS = 22;
const SHATTER = 0.75;

/** Local direction of a point on the panel at (u, v) in -1..1 (forward is -Z, right +X, up +Y). */
function panelDir(u: number, v: number, out: Vector3): Vector3 {
  const az = u * W;
  const el = v * H;
  return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

/** The panel: the same patch of a sphere the simulation blocks with, uv in -1..1. */
function panelGeometry(): BufferGeometry {
  const nu = 26;
  const nv = 18;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const d = new Vector3();
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i <= nu; i++) {
      const u = -1 + (2 * i) / nu;
      const v = -1 + (2 * j) / nv;
      panelDir(u, v, d).multiplyScalar(R);
      pos.push(d.x, d.y, d.z);
      uv.push(u, v);
    }
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      const b = a + nu + 1;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

const PANEL_GEO = panelGeometry();
const SHARD_GEO = new BufferGeometry();
SHARD_GEO.setAttribute('position', new Float32BufferAttribute([0, 0.055, 0, -0.045, -0.03, 0, 0.05, -0.022, 0], 3));
const WARN = new Color('#ffb14a');

const PANEL_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vNormal;
  void main() {
    vUv = uv;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vNormal = normalize(mat3(modelMatrix) * position);
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const PANEL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform vec3 uWarn;
  uniform float uTime;
  uniform float uRaise;
  uniform float uHp;
  uniform float uFlash;
  uniform float uFP;
  uniform vec2 uSize;
  uniform vec4 uHits[${GUN_SHIELD.hits}];
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vNormal;

  // Distance to the nearest hex border (0 on it, 0.5 at the center) for p in hex units.
  float hexEdge(vec2 p, out vec2 id) {
    const vec2 s = vec2(1.0, 1.7320508);
    vec2 a = mod(p, s) - s * 0.5;
    vec2 b = mod(p - s * 0.5, s) - s * 0.5;
    vec2 g = dot(a, a) < dot(b, b) ? a : b;
    id = p - g;
    vec2 ag = abs(g);
    return 0.5 - max(dot(ag, s * 0.5), ag.x);
  }

  float sq(float x) { return x * x; }
  void main() {
    vec2 uv = vUv;
    vec2 pm = uv * uSize;
    // Rounded panel outline (meters): sd < 0 inside.
    vec2 q = abs(pm) - (uSize - 0.13);
    float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.13;
    if (sd > 0.0) discard;
    // Unfolding from the middle out.
    float rr = length(uv * vec2(1.0, 0.9));
    float reach = uRaise * 1.4;
    if (rr > reach) discard;
    float front = (1.0 - smoothstep(0.0, 0.14, reach - rr)) * (1.0 - step(0.999, uRaise));

    vec2 id;
    float he = hexEdge(pm / 0.105 + vec2(0.0, uTime * 0.05), id);
    float hex = 1.0 - smoothstep(0.03, 0.08, he);
    float cell = fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453);
    float breathe = 0.5 + 0.5 * sin(uTime * (1.3 + cell * 2.0) + cell * 20.0);
    float frame = 1.0 - smoothstep(0.0, 0.028, -sd);
    float frameIn = 1.0 - smoothstep(0.0, 0.1, -sd);
    float sheen = exp(-sq((uv.x * 0.8 + uv.y * 0.5) - (fract(uTime * 0.3) * 3.2 - 1.6)) * 10.0);
    float fres = pow(1.0 - abs(dot(normalize(vNormal), normalize(cameraPosition - vWorld))), 2.0);

    float ring = 0.0;
    float flash = 0.0;
    for (int i = 0; i < ${GUN_SHIELD.hits}; i++) {
      vec4 h = uHits[i];
      if (h.z < 0.0 || h.z > 0.6) continue;
      float d = length(pm - h.xy * uSize);
      float k = 1.0 - h.z / 0.6;
      ring += exp(-sq((d - h.z * 1.3) * 14.0)) * k;
      flash += exp(-d * d * 90.0) * exp(-h.z * 12.0);
    }

    // Low on points: warmer, flickering.
    float low = 1.0 - smoothstep(0.2, 0.5, uHp);
    float flick = 1.0 - low * 0.45 * step(0.55, fract(uTime * 11.0 + cell * 0.7));
    vec3 base = mix(uColor, uWarn, low * 0.8);
    float glow = 0.05 + hex * (0.22 + 0.18 * breathe) + frame * (1.2 + 0.8 * uHp) + frameIn * 0.3 + sheen * 0.18 + fres * 0.35
      + ring * 0.8 + uFlash * (0.25 + frame);
    vec3 col = base * glow * flick + uHot * (ring * (0.4 + hex * 1.4) + flash * 2.2 + front * 1.5 + frame * uFlash * 0.6);
    float a = clamp(0.05 + hex * 0.07 + frame * 0.4 + frameIn * 0.08 + fres * 0.08 + ring * 0.15 + uFlash * 0.06, 0.0, 0.8);

    // Through the soldier's own eyes: subtler, and the middle of the view stays clear.
    vec3 vp = (viewMatrix * vec4(vWorld, 1.0)).xyz;
    float cen = length(vp.xy / max(0.05, -vp.z));
    float clear = mix(1.0, (0.1 + 0.9 * smoothstep(0.15, 0.75, cen)) * 0.42, uFP);
    gl_FragColor = vec4(col, a) * clear;
  }`;

function panelMaterial(): ShaderMaterial {
  const m = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    uniforms: {
      uColor: { value: BASTION_BLUE },
      uHot: { value: BASTION_HOT },
      uWarn: { value: WARN },
      uTime: { value: 0 },
      uRaise: { value: 0 },
      uHp: { value: 1 },
      uFlash: { value: 0 },
      uFP: { value: 0 },
      uSize: { value: new Vector2(W * R, H * R) },
      uHits: { value: Array.from({ length: GUN_SHIELD.hits }, () => new Vector4(0, 0, -1, 0)) },
    },
    vertexShader: PANEL_VERT,
    fragmentShader: PANEL_FRAG,
  });
  m.blending = CustomBlending;
  m.blendSrc = OneFactor;
  m.blendDst = OneMinusSrcAlphaFactor;
  return m;
}

interface Shard {
  /** Start position and velocity (world), spin axis and rate. */
  p: Vector3;
  v: Vector3;
  axis: Vector3;
  spin: number;
}

/**
 * GUN SHIELD on one BASTION: a curved translucent panel in front of the chest that unfolds
 * when the shield goes up and folds away when it drops, ripples and flashes where bullets
 * stop, warms and flickers when low, and bursts into shards when it breaks. Everyone sees it;
 * through the soldier's own eyes it stays faint with the middle of the view clear.
 */
export class GunShieldView implements KitView {
  private readonly root = new Group();
  private readonly panel: Mesh;
  private readonly mat = panelMaterial();
  private readonly shards: InstancedMesh;
  private readonly shardMat = new MeshBasicMaterial({
    color: BASTION_HOT,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
  });
  private readonly pieces: Shard[] = Array.from({ length: SHARDS }, () => ({
    p: new Vector3(),
    v: new Vector3(),
    axis: new Vector3(),
    spin: 0,
  }));
  private brokeSeen = -99;
  private upSeen = -99;
  private readonly m4 = new Matrix4();
  private readonly q = new Quaternion();
  private readonly v = new Vector3();
  private readonly s3 = new Vector3();

  constructor(
    private readonly s: Soldier,
    ctx: LegendViewCtx,
  ) {
    this.panel = new Mesh(PANEL_GEO, this.mat);
    this.panel.frustumCulled = false;
    this.panel.renderOrder = 7;
    this.root.add(this.panel);
    this.root.visible = false;
    this.shards = new InstancedMesh(SHARD_GEO, this.shardMat, SHARDS);
    this.shards.frustumCulled = false;
    this.shards.visible = false;
    this.shards.renderOrder = 7;
    ctx.scene.add(this.root, this.shards);
  }

  update(s: Soldier, _dt: number, ctx: LegendViewCtx) {
    const k = s.kit as BastionKit | null;
    if (!k || !('shieldHp' in k)) return;
    const now = ctx.match.time;
    // Pose: the pivot below the (interpolated) eye, turned to the view.
    const m = s.mover;
    const a = ctx.alpha;
    this.root.position.lerpVectors(m.prevPos, m.pos, a);
    this.root.position.y += m.prevEyeHeight + (m.eyeHeight - m.prevEyeHeight) * a - GUN_SHIELD.drop;
    this.root.rotation.set(s.pitch, s.yaw, 0, 'YXZ');

    // A soft electric unfold: for the soldier themselves, and quietly for anyone close.
    if (k.shieldUpAt !== this.upSeen) {
      this.upSeen = k.shieldUpAt;
      if (now - k.shieldUpAt < 0.1) {
        if (s === ctx.me) sfx.play('bastionShieldUp', { gain: 0.32, spread: 0.06 });
        else if (ctx.camera.position.distanceToSquared(s.mover.pos) < 400) sfx.play('bastionShieldUp', { at: s.eye, gain: 0.5 });
      }
    }
    // Unfold while up, fold away when lowered; gone at once when it breaks.
    let raise = 0;
    if (k.shieldUp) raise = Math.min(1, (now - k.shieldUpAt) / RAISE);
    else if (k.shieldDownAt !== k.shieldBrokeAt) raise = Math.max(0, 1 - (now - k.shieldDownAt) / LOWER);
    const alive = s.state === 'alive';
    this.root.visible = alive && raise > 0.001;
    if (this.root.visible) {
      const u = this.mat.uniforms;
      u.uTime.value = ctx.time;
      u.uRaise.value = raise;
      u.uHp.value = k.shieldHp / GUN_SHIELD.hp;
      u.uFP.value = s === ctx.me && ctx.firstPerson ? 1 : 0;
      let last = -99;
      const hits = u.uHits.value as Vector4[];
      for (let i = 0; i < GUN_SHIELD.hits; i++) {
        const age = now - k.shieldHitAt[i];
        last = Math.max(last, k.shieldHitAt[i]);
        if (age < 0 || age > 0.6) hits[i].z = -1;
        else hits[i].set(k.shieldHitUV[i * 2], k.shieldHitUV[i * 2 + 1], age, 0);
      }
      u.uFlash.value = Math.max(0, 1 - (now - last) / 0.18);
    }

    // Shatter.
    if (k.shieldBrokeAt !== this.brokeSeen) {
      this.brokeSeen = k.shieldBrokeAt;
      if (now - k.shieldBrokeAt < 0.2) this.shatter();
    }
    this.tickShards(now - this.brokeSeen);
  }

  /** Scatter shards from across the panel where it is now. */
  private shatter() {
    this.root.updateMatrixWorld();
    const mw = this.root.matrixWorld;
    const rot = this.q.setFromRotationMatrix(this.m4.extractRotation(mw));
    for (let i = 0; i < SHARDS; i++) {
      const sh = this.pieces[i];
      const u = (Math.random() * 2 - 1) * 0.95;
      const v = (Math.random() * 2 - 1) * 0.9;
      const d = panelDir(u, v, this.v);
      sh.p.copy(d).multiplyScalar(R).applyMatrix4(mw);
      // Outward along the panel's normal, scattered, a little lift.
      sh.v
        .copy(d)
        .applyQuaternion(rot)
        .multiplyScalar(1.8 + Math.random() * 2.4);
      sh.v.x += (Math.random() - 0.5) * 1.6;
      sh.v.y += 0.6 + Math.random() * 1.6;
      sh.v.z += (Math.random() - 0.5) * 1.6;
      sh.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      sh.spin = 6 + Math.random() * 14;
    }
  }

  private tickShards(t: number) {
    const on = t >= 0 && t < SHATTER;
    this.shards.visible = on;
    if (!on) return;
    const k = 1 - t / SHATTER;
    this.shardMat.opacity = k * k;
    for (let i = 0; i < SHARDS; i++) {
      const sh = this.pieces[i];
      this.v.copy(sh.p).addScaledVector(sh.v, t);
      this.v.y -= 4.9 * t * t;
      this.q.setFromAxisAngle(sh.axis, sh.spin * t);
      this.s3.setScalar(0.6 + 0.8 * k);
      this.m4.compose(this.v, this.q, this.s3);
      this.shards.setMatrixAt(i, this.m4);
    }
    this.shards.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.root.removeFromParent();
    this.shards.removeFromParent();
    this.mat.dispose();
    this.shardMat.dispose();
    this.shards.dispose();
  }
}
