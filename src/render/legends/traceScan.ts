import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { Effect } from '../../br/abilities';
import { SCAN, type ScanEffect } from '../../legends/trace';
import type { EffectView, LegendViewCtx } from './types';

/** TRACE's green, and a hot green-white for the leading edge. */
export const TRACE_GREEN = new Color('#9be15d');
export const TRACE_HOT = new Color('#eaffd6');

const SEGS = 48;
const ROWS = 10;
/** Most enemies one pulse marks (more than a few squads at once is rare). */
const MARKS = 8;
/** Seconds a mark pings once the wavefront reaches it. */
const PING = 0.7;
const Z = new Vector3(0, 0, 1);

/** The wavefront: the cap of a unit sphere inside the cone around +Z (x: 0 at the axis, 1 at the rim; y: around). */
function capGeometry(): BufferGeometry {
  const pos: number[] = [];
  const p: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= ROWS; j++)
    for (let i = 0; i <= SEGS; i++) {
      const th = (j / ROWS) * SCAN.halfAngle;
      const ph = (i / SEGS) * Math.PI * 2;
      pos.push(Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th));
      p.push(j / ROWS, i / SEGS);
    }
  for (let j = 0; j < ROWS; j++)
    for (let i = 0; i < SEGS; i++) {
      const a = j * (SEGS + 1) + i;
      const b = a + SEGS + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('aP', new Float32BufferAttribute(p, 2));
  g.setIndex(idx);
  return g;
}

/** The cone's side from the apex (x 0) to the unit sphere (x 1). */
function wallGeometry(): BufferGeometry {
  const pos: number[] = [];
  const p: number[] = [];
  const idx: number[] = [];
  const s = Math.sin(SCAN.halfAngle);
  const c = Math.cos(SCAN.halfAngle);
  for (let j = 0; j <= 4; j++)
    for (let i = 0; i <= SEGS; i++) {
      const t = j / 4;
      const ph = (i / SEGS) * Math.PI * 2;
      pos.push(s * Math.cos(ph) * t, s * Math.sin(ph) * t, c * t);
      p.push(t, i / SEGS);
    }
  for (let j = 0; j < 4; j++)
    for (let i = 0; i < SEGS; i++) {
      const a = j * (SEGS + 1) + i;
      const b = a + SEGS + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('aP', new Float32BufferAttribute(p, 2));
  g.setIndex(idx);
  return g;
}

/** The wedge on the ground: segments across the cone and rows out to the front. */
const ARC = 40;
const ARC_ROWS = 8;

/** The cone's wedge on the ground (x: 0..1 across; y: 0 at the scanner, 1 at the front), laid on the terrain per frame. */
function wedgeGeometry(): BufferGeometry {
  const p: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= ARC_ROWS; j++) for (let i = 0; i <= ARC; i++) p.push(i / ARC, j / ARC_ROWS);
  for (let j = 0; j < ARC_ROWS; j++)
    for (let i = 0; i < ARC; i++) {
      const a = j * (ARC + 1) + i;
      const b = a + ARC + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new BufferGeometry();
  const pos = new Float32BufferAttribute(new Float32Array((ARC + 1) * (ARC_ROWS + 1) * 3), 3);
  pos.setUsage(DynamicDrawUsage);
  g.setAttribute('position', pos);
  g.setAttribute('aP', new Float32BufferAttribute(p, 2));
  g.setIndex(idx);
  return g;
}

const CAP_GEO = capGeometry();
const WALL_GEO = wallGeometry();
const MARK_GEO = new PlaneGeometry(1, 1);

const VERT = /* glsl */ `
  attribute vec2 aP;
  varying vec2 vP;
  varying vec3 vWorld;
  void main() {
    vP = aP;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const CAP_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform float uFade;
  uniform float uTime;
  varying vec2 vP;
  float sq(float x) { return x * x; }
  void main() {
    float r = vP.x;
    // A hot rim, faint circles running outward and spokes, brighter toward the edge; a scan
    // line running across.
    float rim = exp(-sq((1.0 - r) * 9.0));
    float rings = exp(-sq(fract(r * 4.0 + 0.5 - uTime * 1.6) - 0.5) * 260.0) * 0.35;
    float spokes = exp(-sq(fract(vP.y * 24.0) - 0.5) * 500.0) * 0.25 * r;
    float sweep = exp(-sq(fract(vP.y - uTime * 0.9) - 0.5) * 60.0) * 0.25;
    float body = 0.04 + 0.14 * r * r;
    vec3 col = uColor * (body + rings + spokes + sweep) + uHot * rim * 0.7;
    gl_FragColor = vec4(col * uFade, 1.0);
  }`;

const WALL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform float uFade;
  uniform float uLen;
  varying vec2 vP;
  float sq(float x) { return x * x; }
  void main() {
    // Brightest at the front, a line every few meters behind it, the edges of the cone sharp.
    float t = vP.x;
    float front = pow(t, 3.0);
    float d = t * uLen;
    float lines = exp(-sq(fract(d / 6.0) - 0.5) * 120.0) * t;
    float edge = exp(-sq(fract(vP.y * 8.0) - 0.5) * 900.0) * t;
    vec3 col = uColor * (front * 0.16 + lines * 0.12 + edge * 0.3) + uHot * pow(t, 24.0) * 0.5;
    gl_FragColor = vec4(col * uFade, 1.0);
  }`;

const ARC_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform float uFade;
  uniform float uLife;
  uniform float uLen;
  uniform float uSpread;
  uniform float uNear;
  uniform float uBody;
  varying vec2 vP;
  float sq(float x) { return x * x; }
  void main() {
    // Meters: from the scanner, behind the front, in from the wedge's sides.
    float r = vP.y * uLen;
    float behind = uLen - r;
    float side = min(vP.x, 1.0 - vP.x) * uSpread * r;
    float apex = smoothstep(uNear * 0.2, uNear, r);
    // A hot front sweeping over the ground with a glow trailing it; the wedge's sides and a
    // faint fill linger a moment after, with range lines every 10 m.
    float edge = exp(-sq(behind / 1.4)) * uFade;
    float trail = exp(-behind / 9.0) * 0.55 * uFade;
    float sides = exp(-sq(side / 0.45)) * 0.7;
    float lines = exp(-sq((fract(r / 10.0 + 0.5) - 0.5) * 10.0 / 0.6)) * 0.22;
    float fill = (0.07 + sides + lines) * uBody;
    vec3 col = uColor * (trail + edge * 1.2 + fill * uLife) + uHot * edge * 0.8;
    gl_FragColor = vec4(col * apex, 1.0);
  }`;

const MARK_VERT = /* glsl */ `
  attribute float aPing;
  varying vec2 vUv;
  varying float vPing;
  void main() {
    vUv = position.xy * 2.0;
    vPing = aPing;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
  }`;

const MARK_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  varying vec2 vUv;
  varying float vPing;
  float sq(float x) { return x * x; }
  void main() {
    if (vPing < 0.0 || vPing > 1.0) discard;
    float d = length(vUv);
    // An expanding ring and a diamond that flares and settles.
    float ring = exp(-sq((d - (0.25 + vPing * 0.7)) * 22.0)) * (1.0 - vPing);
    float dia = abs(vUv.x) + abs(vUv.y);
    float diamond = (1.0 - smoothstep(0.16, 0.2, dia)) * (0.6 + 0.4 * (1.0 - vPing));
    float edge = exp(-sq((dia - 0.26) * 40.0));
    float k = 1.0 - smoothstep(0.7, 1.0, vPing);
    vec3 col = uColor * (ring * 1.4 + edge * 1.2) * k + uHot * diamond * 1.6 * k;
    gl_FragColor = vec4(col, 1.0);
  }`;

function glow(fragmentShader: string, vertexShader = VERT, extra: Record<string, { value: unknown }> = {}): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    uniforms: { uColor: { value: TRACE_GREEN }, uHot: { value: TRACE_HOT }, uFade: { value: 0 }, uTime: { value: 0 }, ...extra },
    vertexShader,
    fragmentShader,
  });
}

/**
 * PULSE SCAN: a wavefront racing out along the cone (a glowing cap with a hot rim, the
 * cone's sides lit behind it, a sweep across the ground) that fades as it nears full range,
 * and, for the scanner's squad, a ping on every enemy it found as the front reaches them
 * (drawn through walls).
 */
export class ScanView implements EffectView {
  private readonly root = new Group();
  private readonly cap: Mesh;
  private readonly wall: Mesh;
  private readonly arc: Mesh;
  private readonly capMat = glow(CAP_FRAG);
  private readonly wallMat = glow(WALL_FRAG, VERT, { uLen: { value: 1 } });
  private readonly arcMat = glow(ARC_FRAG, VERT, {
    uLife: { value: 0 },
    uLen: { value: 1 },
    uSpread: { value: SCAN.halfAngle * 2 },
    uNear: { value: 6 },
    uBody: { value: 1 },
  });
  private readonly markMat = glow(MARK_FRAG, MARK_VERT);
  /** The cone's heading on the ground, and how level it is (the sweep fades as it tilts away). */
  private readonly heading: number;
  private readonly level: number;
  private laidTo = -1;
  private readonly marks: InstancedMesh;
  private readonly ping = new InstancedBufferAttribute(new Float32Array(MARKS).fill(-1), 1);
  private readonly m4 = new Matrix4();
  private readonly v = new Vector3();
  private readonly s3 = new Vector3();
  private readonly q = new Quaternion();

  constructor(
    private readonly e: ScanEffect,
    ctx: LegendViewCtx,
  ) {
    this.cap = new Mesh(CAP_GEO, this.capMat);
    this.wall = new Mesh(WALL_GEO, this.wallMat);
    this.cap.frustumCulled = this.wall.frustumCulled = false;
    this.cap.renderOrder = this.wall.renderOrder = 6;
    this.root.add(this.cap, this.wall);
    this.root.position.copy(e.pos);
    this.root.quaternion.setFromUnitVectors(Z, this.v.copy(e.dir).normalize());
    ctx.scene.add(this.root);
    // The sweep on the ground lives in world space (laid on the terrain each frame).
    this.arcMat.polygonOffset = true;
    this.arcMat.polygonOffsetFactor = -2;
    this.arcMat.polygonOffsetUnits = -2;
    this.arc = new Mesh(wedgeGeometry(), this.arcMat);
    this.arc.frustumCulled = false;
    this.arc.renderOrder = 5;
    this.arc.visible = false;
    ctx.scene.add(this.arc);
    this.heading = Math.atan2(this.v.x, this.v.z);
    this.level = Math.max(0, 1 - Math.abs(Math.asin(Math.max(-1, Math.min(1, this.v.y)))) / SCAN.halfAngle);
    // Marks: one billboard per enemy found, only for the squad that scanned.
    const geo = MARK_GEO.clone();
    geo.setAttribute('aPing', this.ping);
    this.marks = new InstancedMesh(geo, this.markMat, MARKS);
    this.marks.count = 0;
    this.marks.frustumCulled = false;
    this.marks.renderOrder = 9;
    this.markMat.depthTest = false;
    if (e.team === ctx.me.team && e.found.length > 0) ctx.scene.add(this.marks);
  }

  update(_e: Effect, _dt: number, ctx: LegendViewCtx) {
    const e = this.e;
    const age = ctx.match.time - e.born;
    const k = Math.min(1, age / SCAN.reach);
    const front = SCAN.range * (1 - (1 - k) ** 2);
    // Through the scanner's own eyes the front starts faint, so the view is not washed over.
    const own = e.owner === ctx.me && ctx.firstPerson;
    const near = own ? Math.min(1, Math.max(0, (front - 3) / 12)) : 1;
    const capFade = (1 - Math.max(0, (k - 0.7) / 0.3) ** 2) * near;
    const life = Math.max(0, 1 - Math.max(0, age - SCAN.reach) / (SCAN.sweep - SCAN.reach));
    this.cap.visible = k < 1;
    this.cap.scale.setScalar(Math.max(0.01, front));
    this.wall.scale.setScalar(Math.max(0.01, front));
    this.capMat.uniforms.uFade.value = capFade;
    this.capMat.uniforms.uTime.value = ctx.time;
    this.wallMat.uniforms.uFade.value = (own ? 0.5 : 1) * life * Math.min(1, age / 0.05);
    this.wallMat.uniforms.uLen.value = front;
    // Lines from under your own feet would stand up the screen: in first person only the
    // sweeping front shows, from a few meters out.
    this.arcMat.uniforms.uNear.value = own ? 12 : 6;
    this.arcMat.uniforms.uBody.value = own ? 0 : 1;
    this.layArc(ctx, front, capFade * this.level, life * this.level);

    // Pings on the enemies found, each when the front gets to them.
    if (!this.marks.parent) return;
    const n = Math.min(MARKS, e.found.length);
    this.marks.count = n;
    const cam = ctx.camera;
    for (let i = 0; i < n; i++) {
      const o = e.found[i];
      const at = (e.dist[i] / SCAN.range) * SCAN.reach;
      const t = (age - at) / PING;
      this.ping.setX(i, t);
      const m = o.mover;
      this.v.lerpVectors(m.prevPos, m.pos, ctx.alpha);
      this.v.y += o.downed ? 0.5 : 1.15;
      // About a body tall up close, then a constant size on screen.
      const size = Math.max(1.6, cam.position.distanceTo(this.v) * 0.08);
      this.s3.setScalar(size);
      this.m4.compose(this.v, this.q.copy(cam.quaternion), this.s3);
      this.marks.setMatrixAt(i, this.m4);
    }
    this.ping.needsUpdate = true;
    this.marks.instanceMatrix.needsUpdate = true;
  }

  /** Lays the cone's wedge on the terrain out to the front (front: the sweeping edge; life: the wedge). */
  private layArc(ctx: LegendViewCtx, front: number, fade: number, life: number) {
    this.arc.visible = (fade > 0.01 || life > 0.01) && front > 1;
    if (!this.arc.visible) return;
    const u = this.arcMat.uniforms;
    u.uFade.value = fade;
    u.uLife.value = life;
    u.uLen.value = front;
    // The wedge only needs laying while the front moves.
    if (front === this.laidTo) return;
    this.laidTo = front;
    const island = ctx.match.island;
    const o = this.e.pos;
    const attr = this.arc.geometry.getAttribute('position') as Float32BufferAttribute;
    const a = attr.array as Float32Array;
    for (let i = 0; i <= ARC; i++) {
      const h = this.heading + SCAN.halfAngle * (i / ARC - 0.5) * 2;
      const sx = Math.sin(h);
      const cz = Math.cos(h);
      for (let j = 0; j <= ARC_ROWS; j++) {
        const r = Math.max(0.3, (front * j) / ARC_ROWS);
        const x = o.x + sx * r;
        const z = o.z + cz * r;
        const k = (j * (ARC + 1) + i) * 3;
        a[k] = x;
        a[k + 1] = island.heightAt(x, z) + 0.06;
        a[k + 2] = z;
      }
    }
    attr.needsUpdate = true;
  }

  dispose() {
    this.root.removeFromParent();
    this.marks.removeFromParent();
    this.arc.removeFromParent();
    this.arc.geometry.dispose();
    this.capMat.dispose();
    this.wallMat.dispose();
    this.arcMat.dispose();
    this.markMat.dispose();
    this.marks.geometry.dispose();
    this.marks.dispose();
  }
}
