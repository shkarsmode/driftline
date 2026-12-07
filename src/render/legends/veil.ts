import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  Group,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  type Scene,
  ShaderMaterial,
  Vector3,
} from 'three';
import { sfx } from '../../audio/sfx';
import { settings } from '../../core/settings';
import type { Effect } from '../../br/abilities';
import type { MatchEvent } from '../../br/match';
import type { Soldier } from '../../br/soldier';
import { RIFT, RiftEffect, VeilKit } from '../../legends/veil';
import type { EffectView, KitView, LegendViewCtx, LegendViews, PlayerOverlay } from './types';
import {
  acquire,
  Billboards,
  dotTexture,
  FxClock,
  P,
  Particles,
  peek,
  randomDir,
  release,
  resetInit,
  Sparks,
  Streaks,
  Uploader,
} from './veilSalvoFx';
import './veilSounds';

/**
 * VEIL's visuals. Phase Step: a burst of violet motes going out of phase and coming back,
 * motes trailing the ghost while out (the ghost itself is SoldierFx's), and for the player a
 * violet vignette with a small FOV push. Rift: two swirling portal discs that turn to face
 * the viewer around the vertical axis, a glowing ring on the ground under each, a faint
 * thread along the path she ran, and a pulse when someone goes through. Tremor: a chevron on
 * the HUD pointing at the unseen enemy, with a soft chime from that side.
 */

const VIOLET = new Color('#8f57ff');
const HOT = new Color(1.5, 0.85, 3.4);
const DEEP = new Color(0.03, 0.012, 0.085);
/** Mote colors, HDR (bright violet-white fading to deep violet). */
const MOTE_A = [1.45, 0.62, 3.6] as const;
const MOTE_B = [0.42, 0.12, 1.45] as const;

const FX_KEY = 'veil.fx';
const DISC_LIFT = 1.3;
const DISC_W = 0.85;
const DISC_H = 1.25;
const THREAD_LIFT = 0.95;

const tmpA = new Vector3();
const tmpB = new Vector3();
const tmpC = new Vector3();
const NO_TREMORS: VeilKit['tremors'] = [];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
function easeOutBack(t: number) {
  const c = 1.9;
  const u = t - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
}

// ------------------------------------------------------------------ shared motes

/** VEIL's glowing motes for every effect in a scene: one additive draw. */
class VeilFx {
  readonly root = new Group();
  readonly motes = new Particles(1400);
  readonly clock = new FxClock();
  /** Spawn delay for bursts from match events (set by onEvent, 0 otherwise). */
  delay = 0;
  private readonly tex = dotTexture();
  private readonly glow = new Billboards(1400, { map: this.tex, mode: 'add', renderOrder: 7 });
  /** Shards of light thrown off when she phases. */
  private readonly shards = new Sparks(400);
  private readonly lines = new Streaks(400);

  constructor(readonly scene: Scene) {
    this.root.name = 'veil-fx';
    this.root.add(this.glow.mesh, this.lines.mesh);
    scene.add(this.root);
  }

  /** Advance and draw once per rendered frame (any view may call it). */
  frame(ctx: LegendViewCtx) {
    if (!this.clock.tick(ctx)) return;
    this.motes.update(this.clock.dt);
    this.shards.update(this.clock.dt);
    this.glow.begin();
    this.motes.draw(this.glow);
    this.glow.end(ctx.camera);
    this.lines.begin();
    this.shards.draw(this.lines, 0.05);
    this.lines.end();
  }

  /** Motes bursting out of (or, `inward`, rushing into) a body-sized volume, with shards and a flash. */
  phaseBurst(at: Vector3, inward: boolean) {
    for (let i = 0; i < 24; i++) {
      const d = randomDir(tmpA, 0.25);
      const h = 0.3 + Math.random() * 1.5;
      const sp = 6 + Math.random() * 6;
      const life = 0.2 + Math.random() * 0.18;
      const r0 = inward ? sp * life * 0.75 : 0.2;
      const k = inward ? -1 : 1;
      this.shards.spawn(
        at.x + d.x * r0,
        at.y + h + d.y * r0 * 0.3,
        at.z + d.z * r0,
        d.x * sp * k,
        d.y * sp * 0.3 * k,
        d.z * sp * k,
        life,
        0.028,
        1.8,
        0.8,
        4.4,
        2.5,
        0,
        this.delay,
      );
    }
    this.ringBurst(at, 0.45);
    const p = resetInit();
    for (let i = 0; i < 60; i++) {
      const d = randomDir(tmpA);
      const h = 0.15 + Math.random() * 1.65;
      const sp = 2.2 + Math.random() * 3.2;
      p.life = 0.4 + Math.random() * 0.45;
      if (inward) {
        p.x = at.x + d.x * 1.3;
        p.y = at.y + h;
        p.z = at.z + d.z * 1.3;
        p.vx = -d.x * sp * 0.9;
        p.vy = (Math.random() - 0.5) * 0.6;
        p.vz = -d.z * sp * 0.9;
        p.drag = 1.2;
      } else {
        p.x = at.x + d.x * 0.25;
        p.y = at.y + h;
        p.z = at.z + d.z * 0.25;
        p.vx = d.x * sp;
        p.vy = 0.4 + Math.random() * 1.2;
        p.vz = d.z * sp;
        p.drag = 3.2;
      }
      p.size0 = 0.06 + Math.random() * 0.07;
      p.size1 = 0.015;
      this.color(p, 1);
      p.fadeOut = 0.35;
      this.motes.spawn(p, this.delay);
    }
    // A tall soft flash where the body is.
    resetInit();
    for (let k = 0; k < 3; k++) {
      p.x = at.x;
      p.y = at.y + 0.45 + k * 0.5;
      p.z = at.z;
      p.life = 0.24;
      p.size0 = 0.75;
      p.size1 = inward ? 0.35 : 1.25;
      p.r = p.r1 = 0.95;
      p.g = p.g1 = 0.42;
      p.b = p.b1 = 2.5;
      p.alpha = 0.55;
      p.fadeOut = 0;
      this.motes.spawn(p, this.delay);
    }
  }

  /** A ring of motes running out along the ground and a flash at the disc (an end opens, someone passes). */
  ringBurst(at: Vector3, strength: number) {
    const p = resetInit();
    const n = Math.round(30 * strength);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
      const sp = 3 + Math.random() * 2.5;
      p.x = at.x + Math.cos(a) * 0.5;
      p.y = at.y + 0.15 + Math.random() * 0.3;
      p.z = at.z + Math.sin(a) * 0.5;
      p.vx = Math.cos(a) * sp;
      p.vy = 0.6 + Math.random() * 1.4;
      p.vz = Math.sin(a) * sp;
      p.drag = 2.6;
      p.life = 0.5 + Math.random() * 0.4;
      p.size0 = 0.06;
      p.size1 = 0.015;
      this.color(p, 1);
      p.fadeOut = 0.3;
      this.motes.spawn(p, this.delay);
    }
    resetInit();
    p.x = at.x;
    p.y = at.y + DISC_LIFT;
    p.z = at.z;
    p.life = 0.35;
    p.size0 = 1.2 * strength;
    p.size1 = 2.2 * strength;
    p.r = p.r1 = 1.1;
    p.g = p.g1 = 0.5;
    p.b = p.b1 = 2.9;
    p.alpha = 0.6;
    p.fadeOut = 0;
    this.motes.spawn(p, this.delay);
  }

  /** One mote at a point with a velocity (trails, swirls). */
  mote(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, k = 1) {
    const p = resetInit();
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = life;
    p.size0 = size;
    p.size1 = size * 0.3;
    this.color(p, k);
    p.fadeIn = 0.15;
    p.fadeOut = 0.4;
    this.motes.spawn(p, this.delay);
  }

  private color(p: typeof P, k: number) {
    p.r = MOTE_A[0] * k;
    p.g = MOTE_A[1] * k;
    p.b = MOTE_A[2] * k;
    p.r1 = MOTE_B[0] * k;
    p.g1 = MOTE_B[1] * k;
    p.b1 = MOTE_B[2] * k;
  }

  dispose() {
    this.glow.dispose();
    this.lines.dispose();
    this.tex.dispose();
    this.motes.clear();
    this.shards.clear();
    this.root.removeFromParent();
  }
}

// ------------------------------------------------------------------ rift

const PORTAL_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const NOISE = /* glsl */ `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + 1.7;
      a *= 0.5;
    }
    return s;
  }`;

/**
 * A portal: a dark violet well with arms of light spiralling into a bright eye, a hot rim,
 * and a flash on every pass. Premultiplied output so the well darkens what is behind it while
 * the light adds on top.
 */
function portalMaterial(seed: number) {
  return new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpen: { value: 0 },
      uPulse: { value: 0 },
      uFade: { value: 1 },
      uSeed: { value: seed },
      uColor: { value: VIOLET.clone() },
      uHot: { value: HOT.clone() },
      uDeep: { value: DEEP.clone() },
    },
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    vertexShader: PORTAL_VERT,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpen;
      uniform float uPulse;
      uniform float uFade;
      uniform float uSeed;
      uniform vec3 uColor;
      uniform vec3 uHot;
      uniform vec3 uDeep;
      varying vec2 vUv;
      ${NOISE}
      void main() {
        vec2 p = vUv / max(uOpen, 0.001);
        float r = length(p);
        if (r > 1.0) discard;
        float ang = atan(p.y, p.x);
        float t = uTime + uSeed;
        // Spiral: the angle winds up toward the eye and the whole thing turns.
        float tw = ang + (1.0 - r) * (1.0 - r) * 5.5 - t * 1.6;
        vec2 sp = vec2(cos(tw), sin(tw)) * (0.5 + r * 1.7);
        float n = fbm(sp * 1.9 + vec2(t * 0.17, -t * 0.11));
        float arms = 0.5 + 0.5 * sin(tw * 3.0 + r * 7.0);
        float swirl = smoothstep(0.42, 0.95, n * 0.8 + arms * 0.45);
        // Thin bright filaments along the arms.
        float fil = pow(smoothstep(0.55, 1.0, swirl), 3.0);
        float rim = smoothstep(0.8, 0.95, r) * (1.0 - smoothstep(0.95, 1.0, r));
        float eye = 1.0 - smoothstep(0.0, 0.38, r);
        vec3 col = uDeep * (0.6 + 0.8 * r);
        col += uColor * swirl * (0.25 + 0.75 * r);
        col += uHot * fil * 0.35 * (0.3 + r);
        col += uHot * rim * (0.55 + 0.6 * n);
        col += uHot * eye * eye * (0.4 + 0.15 * sin(t * 3.1));
        col *= 1.0 + uPulse * 2.2;
        float edge = 1.0 - smoothstep(0.93, 1.0, r);
        float alpha = (0.94 - 0.2 * swirl) * edge;
        gl_FragColor = vec4(col * edge * uFade, alpha * uFade);
      }`,
  });
}

/** The glowing ring on the ground under an end: a solid ring, turning dashes, a soft fill. */
function groundMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uFade: { value: 1 },
      uPulse: { value: 0 },
      uColor: { value: new Color(VIOLET.r * 1.6, VIOLET.g * 1.6, VIOLET.b * 1.6) },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    vertexShader: PORTAL_VERT,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFade;
      uniform float uPulse;
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        float r = length(vUv);
        if (r > 1.0) discard;
        float ang = atan(vUv.y, vUv.x);
        float ring = smoothstep(0.07, 0.0, abs(r - 0.62));
        float dash = smoothstep(0.35, 0.5, abs(fract(ang * 1.9099 + uTime * 0.35) - 0.5) * 2.0);
        float outer = smoothstep(0.045, 0.0, abs(r - 0.86)) * dash;
        float fill = (1.0 - smoothstep(0.0, 0.62, r)) * 0.22;
        float wave = smoothstep(0.12, 0.0, abs(r - fract(uTime * 0.6) * 1.0)) * (1.0 - r) * 0.5;
        float a = (ring + outer * 0.7 + fill + wave) * uFade * (1.0 + uPulse * 2.5);
        gl_FragColor = vec4(uColor, a);
      }`,
  });
}

/** The path as a camera-facing ribbon: a faint core with pulses running along it. */
function threadMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uFade: { value: 1 },
      uTotal: { value: 1 },
      uBoth: { value: 0 },
      uWidth: { value: 0.045 },
      uColor: { value: new Color(VIOLET.r * 2.2, VIOLET.g * 2.2, VIOLET.b * 2.2) },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aTan;
      attribute float aSide;
      attribute float aDist;
      uniform float uWidth;
      varying float vSide;
      varying float vDist;
      void main() {
        vec3 p = position;
        vec3 toCam = normalize(cameraPosition - p);
        vec3 side = cross(aTan, toCam);
        float sl = length(side);
        side = sl > 1e-4 ? side / sl : vec3(1.0, 0.0, 0.0);
        float dist = length(cameraPosition - p);
        p += side * aSide * max(uWidth, dist * 0.0018);
        vSide = aSide;
        vDist = aDist;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFade;
      uniform float uTotal;
      uniform float uBoth;
      uniform vec3 uColor;
      varying float vSide;
      varying float vDist;
      void main() {
        float across = 1.0 - abs(vSide);
        float core = across * across;
        float a1 = pow(0.5 + 0.5 * sin(vDist * 0.7 - uTime * 6.0), 10.0);
        float a2 = pow(0.5 + 0.5 * sin(vDist * 0.7 + uTime * 6.0 + 1.7), 10.0) * uBoth;
        float pulse = max(a1, a2);
        float ends = smoothstep(0.0, 1.2, vDist) * smoothstep(0.0, 1.2, uTotal - vDist);
        float a = core * (0.5 + 1.9 * pulse) * uFade * mix(0.35, 1.0, ends);
        gl_FragColor = vec4(uColor, a);
      }`,
  });
}

/** One end of a rift: the portal disc, its ground ring, and its swirling motes. */
class RiftEnd {
  readonly disc: Mesh;
  readonly ground: Mesh;
  readonly discMat: ShaderMaterial;
  readonly groundMat: ShaderMaterial;
  private emit = 0;
  private readonly right = new Vector3();

  constructor(parent: Group, discGeo: PlaneGeometry, groundGeo: PlaneGeometry, seed: number) {
    this.discMat = portalMaterial(seed);
    this.groundMat = groundMaterial();
    this.disc = new Mesh(discGeo, this.discMat);
    this.disc.scale.set(DISC_W, DISC_H, 1);
    this.disc.renderOrder = 6;
    this.disc.frustumCulled = false;
    this.ground = new Mesh(groundGeo, this.groundMat);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.scale.setScalar(1.55);
    this.ground.renderOrder = 5;
    parent.add(this.disc, this.ground);
  }

  /** Place at an anchor (feet), facing the camera around the vertical axis. */
  update(at: Vector3, open: number, fade: number, pulse: number, time: number, ctx: LegendViewCtx, fx: VeilFx) {
    const vis = open > 0.01 && fade > 0.01;
    this.disc.visible = this.ground.visible = vis;
    if (!vis) return;
    const cam = ctx.camera.position;
    this.disc.position.set(at.x, at.y + DISC_LIFT, at.z);
    this.disc.rotation.y = Math.atan2(cam.x - at.x, cam.z - at.z);
    this.ground.position.set(at.x, at.y + 0.04, at.z);
    const u = this.discMat.uniforms;
    u.uTime.value = time;
    u.uOpen.value = open;
    u.uFade.value = fade;
    u.uPulse.value = pulse;
    const g = this.groundMat.uniforms;
    g.uTime.value = time;
    g.uFade.value = fade * Math.min(1, open * 1.4);
    g.uPulse.value = pulse;
    // Motes drawn in from the rim, spiralling toward the eye.
    this.emit += fx.clock.dt * 16 * open * fade;
    if (this.emit >= 1) {
      const yaw = this.disc.rotation.y;
      this.right.set(Math.cos(yaw), 0, -Math.sin(yaw));
      while (this.emit >= 1) {
        this.emit -= 1;
        const a = Math.random() * Math.PI * 2;
        const rr = 1.15 + Math.random() * 0.25;
        const ox = Math.cos(a) * rr * DISC_W * open;
        const oy = Math.sin(a) * rr * DISC_H * open;
        const x = at.x + this.right.x * ox;
        const y = at.y + DISC_LIFT + oy;
        const z = at.z + this.right.z * ox;
        // Inward and a little around (in the disc's plane: along `right` and up).
        const side = (-ox - Math.sin(a) * 0.9 * DISC_W * open) * 1.35;
        const up = (-oy + Math.cos(a) * 0.9 * DISC_H * open) * 1.35;
        fx.mote(x, y, z, this.right.x * side, up, this.right.z * side, 0.6 + Math.random() * 0.25, 0.04 + Math.random() * 0.025);
      }
    }
  }

  dispose() {
    this.disc.removeFromParent();
    this.ground.removeFromParent();
    this.discMat.dispose();
    this.groundMat.dispose();
  }
}

/** The thread along the recorded path, as a ribbon through its points at waist height. */
class Thread {
  readonly mesh: Mesh;
  readonly mat = threadMaterial();
  private readonly geo = new BufferGeometry();
  private readonly pos: BufferAttribute;
  private readonly tan: BufferAttribute;
  private readonly dist: BufferAttribute;
  private readonly up: Uploader;
  private readonly max = RIFT.maxPoints + 1;
  private src: RiftEffect | null = null;
  private recorded = 0;
  private head: Vector3 | null = null;
  total = 0;

  constructor(parent: Group) {
    const n = this.max * 2;
    this.pos = new BufferAttribute(new Float32Array(n * 3), 3);
    this.tan = new BufferAttribute(new Float32Array(n * 3), 3);
    this.dist = new BufferAttribute(new Float32Array(n), 1);
    const side = new Float32Array(n);
    for (let i = 0; i < n; i++) side[i] = i % 2 ? 1 : -1;
    const index: number[] = [];
    for (let i = 0; i < this.max - 1; i++) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.geo.setAttribute('position', this.pos);
    this.geo.setAttribute('aTan', this.tan);
    this.geo.setAttribute('aSide', new BufferAttribute(side, 1));
    this.geo.setAttribute('aDist', this.dist);
    this.up = new Uploader([this.pos, this.tan, this.dist]);
    this.geo.setIndex(index);
    this.geo.setDrawRange(0, 0);
    this.mesh = new Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    parent.add(this.mesh);
  }

  /** Rebuild from the rift's trail, plus a live head (VEIL while she stretches it). */
  build(r: RiftEffect, head: Vector3 | null) {
    this.src = r;
    this.recorded = Math.min(r.points, this.max - 1);
    this.head = head;
    const n = this.recorded + (head ? 1 : 0);
    const P3 = this.pos.array as Float32Array;
    const T3 = this.tan.array as Float32Array;
    const D = this.dist.array as Float32Array;
    let d = 0;
    for (let i = 0; i < n; i++) {
      const p = this.point(i, tmpA);
      if (i > 0) d += p.distanceTo(this.point(i - 1, tmpB));
      const prev = this.point(Math.max(0, i - 1), tmpB);
      const next = this.point(Math.min(n - 1, i + 1), tmpC);
      const t = next.sub(prev);
      if (t.lengthSq() < 1e-8) t.set(0, 0, 1);
      t.normalize();
      for (let k = 0; k < 2; k++) {
        const v = i * 2 + k;
        P3[v * 3] = p.x;
        P3[v * 3 + 1] = p.y;
        P3[v * 3 + 2] = p.z;
        T3[v * 3] = t.x;
        T3[v * 3 + 1] = t.y;
        T3[v * 3 + 2] = t.z;
        D[v] = d;
      }
    }
    this.total = d;
    this.geo.setDrawRange(0, Math.max(0, n - 1) * 6);
    this.up.upload(n * 2);
  }

  /** Path point `i` at thread height: recorded points, then the live head. */
  private point(i: number, out: Vector3) {
    const tr = this.src!.trail;
    if (i < this.recorded || !this.head) return out.set(tr[i * 3], tr[i * 3 + 1] + THREAD_LIFT, tr[i * 3 + 2]);
    return out.set(this.head.x, this.head.y + THREAD_LIFT, this.head.z);
  }

  dispose() {
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}

class RiftView implements EffectView {
  private readonly root = new Group();
  private readonly discGeo = new PlaneGeometry(2, 2);
  private readonly groundGeo = new PlaneGeometry(2, 2);
  private readonly a: RiftEnd;
  private readonly b: RiftEnd;
  private readonly thread: Thread;
  private readonly fx: VeilFx;
  private readonly scene: Scene;
  private version = -1;
  private readonly head = new Vector3();

  constructor(e: Effect, ctx: LegendViewCtx) {
    this.scene = ctx.scene;
    this.fx = acquire(ctx.scene, FX_KEY, () => new VeilFx(ctx.scene));
    this.root.name = `rift-${e.id}`;
    this.a = new RiftEnd(this.root, this.discGeo, this.groundGeo, e.id * 1.7);
    this.b = new RiftEnd(this.root, this.discGeo, this.groundGeo, e.id * 1.7 + 4.1);
    this.thread = new Thread(this.root);
    ctx.scene.add(this.root);
  }

  update(e: Effect, _dt: number, ctx: LegendViewCtx) {
    const r = e as RiftEffect;
    this.fx.frame(ctx);
    const now = this.fx.clock.now;
    const t = ctx.time;
    const open = r.state === 'open';
    const openK = open ? clamp01((now - r.openedAt) / 0.45) : 0;
    const closeK = open ? clamp01((r.closesAt - now) / 1.2) : 1;
    const size = open ? Math.max(0, easeOutBack(openK)) * closeK : 0;
    const pulseA = this.pulse(r, 0, now);
    const pulseB = this.pulse(r, 1, now);
    // End A forms while she stretches (smaller, breathing); both open full once B is down.
    const formA = 0.42 + 0.05 * Math.sin(t * 3.3);
    this.a.update(r.pos, open ? size : formA, open ? closeK : 0.85, pulseA, t, ctx, this.fx);
    this.b.update(r.b, size, closeK, pulseB, t + 3.7, ctx, this.fx);
    // Thread: grows behind her while stretching, then glows both ways.
    if (r.state === 'stretch') {
      const m = r.owner.mover;
      this.head.lerpVectors(m.prevPos, m.pos, ctx.alpha);
      this.thread.build(r, this.head);
      this.version = -1;
    } else if (this.version !== r.version) {
      this.version = r.version;
      this.thread.build(r, null);
    }
    const tu = this.thread.mat.uniforms;
    tu.uTime.value = t;
    tu.uTotal.value = this.thread.total;
    tu.uBoth.value = open ? 1 : 0;
    tu.uFade.value = open ? closeK * (0.8 + 0.6 * Math.max(pulseA, pulseB)) : 0.75;
  }

  /** Both ends flash on a pass (the one stepped into a little more). */
  private pulse(r: RiftEffect, k: 0 | 1, now: number) {
    const last = Math.max(r.passAt[0], r.passAt[1]);
    return Math.exp(-Math.max(0, now - last) * 4) * 0.7 + Math.exp(-Math.max(0, now - r.passAt[k]) * 3) * 0.3;
  }

  dispose() {
    this.a.dispose();
    this.b.dispose();
    this.thread.dispose();
    this.discGeo.dispose();
    this.groundGeo.dispose();
    this.root.removeFromParent();
    release(this.scene, FX_KEY);
  }
}

// ------------------------------------------------------------------ kit view

/** On every VEIL: motes trailing the ghost while out of phase, a wisp at the hand while stretching. */
class VeilKitView implements KitView {
  private readonly fx: VeilFx;
  private readonly scene: Scene;
  private emit = 0;
  private readonly at = new Vector3();
  private readonly last = new Vector3();
  private trailing = false;

  constructor(_s: Soldier, ctx: LegendViewCtx) {
    this.scene = ctx.scene;
    this.fx = acquire(ctx.scene, FX_KEY, () => new VeilFx(ctx.scene));
  }

  update(s: Soldier, _dt: number, ctx: LegendViewCtx) {
    this.fx.frame(ctx);
    const kit = s.kit instanceof VeilKit ? s.kit : null;
    const phased = s.phased > 0;
    const stretching = !!kit?.rift;
    if (!s.alive || (s === ctx.me && ctx.firstPerson) || (!phased && !stretching)) {
      this.emit = 0;
      this.trailing = false;
      return;
    }
    const m = s.mover;
    const p = this.at.lerpVectors(m.prevPos, m.pos, ctx.alpha);
    // Spread what this frame emits along the way since the last one (no clumps after a long step).
    if (!this.trailing) this.last.copy(p);
    this.trailing = true;
    this.emit += this.fx.clock.dt * (phased ? 70 : 26);
    const n = Math.min(120, Math.floor(this.emit));
    this.emit -= Math.floor(this.emit);
    for (let j = 1; j <= n; j++) {
      const k = j / n;
      const bx = this.last.x + (p.x - this.last.x) * k;
      const by = this.last.y + (p.y - this.last.y) * k;
      const bz = this.last.z + (p.z - this.last.z) * k;
      if (phased) {
        const a = Math.random() * Math.PI * 2;
        const rr = Math.random() * 0.3;
        this.fx.mote(
          bx + Math.cos(a) * rr,
          by + 0.1 + Math.random() * 1.7,
          bz + Math.sin(a) * rr,
          -m.vel.x * 0.15 + (Math.random() - 0.5) * 0.4,
          0.3 + Math.random() * 0.5,
          -m.vel.z * 0.15 + (Math.random() - 0.5) * 0.4,
          0.45 + Math.random() * 0.35,
          0.035 + Math.random() * 0.035,
        );
      } else {
        // Right hand, about where the thread leaves her.
        const sy = Math.sin(s.yaw);
        const cy = Math.cos(s.yaw);
        this.fx.mote(
          bx + cy * 0.3 - sy * 0.15,
          by + THREAD_LIFT + (Math.random() - 0.5) * 0.15,
          bz - sy * 0.3 - cy * 0.15,
          (Math.random() - 0.5) * 0.5,
          0.2 + Math.random() * 0.4,
          (Math.random() - 0.5) * 0.5,
          0.5,
          0.04,
          1.3,
        );
      }
    }
    this.last.copy(p);
  }

  dispose() {
    release(this.scene, FX_KEY);
  }
}

// ------------------------------------------------------------------ player overlay

const STYLE_ID = 'veil-overlay-style';
const STYLE = `
.veil-ov { position: absolute; inset: 0; pointer-events: none; }
.veil-ov .phase { position: absolute; inset: 0; opacity: 0;
  background: radial-gradient(ellipse 75% 70% at 50% 50%, rgba(155,107,255,0) 52%, rgba(126,74,240,0.22) 74%, rgba(66,26,150,0.62) 100%); }
.veil-ov .phase::after { content: ''; position: absolute; inset: -20%;
  background: repeating-conic-gradient(from 0deg, rgba(210,185,255,0) 0deg 5deg, rgba(210,185,255,0.13) 6deg 6.6deg, rgba(210,185,255,0) 7.5deg 11deg);
  -webkit-mask-image: radial-gradient(circle, transparent 38%, black 78%); mask-image: radial-gradient(circle, transparent 38%, black 78%);
  animation: veil-spin 9s linear infinite; }
.veil-ov .flash { position: absolute; inset: 0; opacity: 0;
  background: radial-gradient(ellipse at 50% 50%, rgba(235,220,255,0.55), rgba(150,100,255,0.35) 60%, rgba(80,30,180,0.5)); }
.veil-ov .tremor { position: absolute; left: 50%; top: 50%; width: 0; height: 0; }
.veil-ov .tremor i { position: absolute; left: -17px; top: -12px; width: 34px; height: 24px; opacity: 0;
  filter: drop-shadow(0 0 6px rgba(155,107,255,0.9)) drop-shadow(0 1px 2px rgba(0,0,0,0.7)); }
.veil-ov .rift { position: absolute; left: 50%; top: calc(50% + 54px); transform: translateX(-50%); opacity: 0;
  font-family: var(--display, sans-serif); text-align: center; color: #dccbff; letter-spacing: 0.16em;
  text-shadow: 0 1px 3px rgba(0,0,0,0.85); transition: opacity 0.15s; }
.veil-ov .rift b { font-size: 13px; font-weight: 700; margin-right: 8px; color: #b997ff; }
.veil-ov .rift span { font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums; }
.veil-ov .rift em { display: block; width: 120px; height: 3px; margin: 5px auto 3px; background: rgba(255,255,255,0.16); }
.veil-ov .rift u { display: block; height: 100%; background: #9b6bff; box-shadow: 0 0 8px rgba(155,107,255,0.9); }
.veil-ov .rift small { font-size: 10px; letter-spacing: 0.2em; color: rgba(220,203,255,0.7); }
@keyframes veil-spin { to { transform: rotate(360deg); } }
`;

const CHEVRON = `<svg viewBox="0 0 34 24" width="34" height="24"><path d="M3 21 L17 5 L31 21" fill="none" stroke="#c7a8ff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 21 L17 13 L24 21" fill="none" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/></svg>`;

/** Flash requests from match events for the player's overlay (a pass through a rift). */
let flashRequest = 0;

class VeilOverlay implements PlayerOverlay {
  private readonly root = document.createElement('div');
  private readonly phaseEl: HTMLElement;
  private readonly flashEl: HTMLElement;
  private readonly chevrons: HTMLElement[];
  private readonly riftEl: HTMLElement;
  private readonly riftText: HTMLElement;
  private readonly riftBar: HTMLElement;
  private phaseK = 0;
  private flashK = 0;
  private wasPhased = false;
  private shown = { phase: -1, flash: -1, rift: -1, meters: -1, bar: -1 };
  /** What each chevron shows: opacity, and its placement quantized (strings only built on change). */
  private readonly chevronState: { op: number; key: number }[] = [];

  constructor(ctx: LegendViewCtx) {
    if (!document.getElementById(STYLE_ID)) {
      const st = document.createElement('style');
      st.id = STYLE_ID;
      st.textContent = STYLE;
      document.head.appendChild(st);
    }
    this.root.className = 'veil-ov';
    this.root.innerHTML = `<div class="phase"></div><div class="flash"></div>
      <div class="tremor">${`<i>${CHEVRON}</i>`.repeat(4)}</div>
      <div class="rift"><b>RIFT</b><span>70 M</span><em><u></u></em><small>Z TO SET THE FAR END</small></div>`;
    this.phaseEl = this.root.querySelector('.phase') as HTMLElement;
    this.flashEl = this.root.querySelector('.flash') as HTMLElement;
    this.chevrons = [...this.root.querySelectorAll<HTMLElement>('.tremor i')];
    for (let i = 0; i < this.chevrons.length; i++) this.chevronState.push({ op: -1, key: Number.NaN });
    this.riftEl = this.root.querySelector('.rift') as HTMLElement;
    this.riftText = this.root.querySelector('.rift span') as HTMLElement;
    this.riftBar = this.root.querySelector('.rift u') as HTMLElement;
    ctx.hud.prepend(this.root);
  }

  update(dt: number, ctx: LegendViewCtx) {
    const me = ctx.me;
    const kit = me.kit instanceof VeilKit ? me.kit : null;
    const fp = ctx.firstPerson && me.state === 'alive';
    // Phase: vignette in fast, out a little slower; a flash on each edge.
    const phased = me.phased > 0;
    if (phased !== this.wasPhased) {
      this.flashK = Math.max(this.flashK, phased ? 1 : 0.7);
      this.wasPhased = phased;
    }
    if (flashRequest > 0) {
      this.flashK = Math.max(this.flashK, flashRequest);
      flashRequest = 0;
    }
    const target = phased && fp ? 1 : 0;
    this.phaseK += (target - this.phaseK) * Math.min(1, dt * (target > this.phaseK ? 14 : 6));
    this.flashK = Math.max(0, this.flashK - dt * 4.5);
    this.set('phase', this.phaseEl, fp ? this.phaseK : 0);
    this.set('flash', this.flashEl, fp ? this.flashK * 0.8 : 0);
    // A small FOV push while out of phase (the rig sets the FOV fresh every frame).
    const kick = fp && settings.fovAbilityScaling ? this.phaseK * 0.05 + this.flashK * 0.035 : 0;
    if (kick > 0.002) {
      const cam = ctx.camera;
      const half = Math.atan(Math.tan((cam.fov * Math.PI) / 360) * (1 + kick));
      cam.fov = (half * 360) / Math.PI;
      cam.updateProjectionMatrix();
    }

    // Tremor chevrons toward the enemies that aimed, tracking them as the view turns.
    const now = ctx.match.time;
    const list = kit ? kit.tremors : NO_TREMORS;
    let k = 0;
    if (fp)
      for (let i = list.length - 1; i >= 0 && k < this.chevrons.length; i--) {
        const w = list[i];
        const age = now - w.at;
        if (age > 2.4 || age < 0) continue;
        const src = w.from.alive ? w.from.mover.pos : w.pos;
        const dx = src.x - me.mover.pos.x;
        const dz = src.z - me.mover.pos.z;
        const sy = Math.sin(me.yaw);
        const cy = Math.cos(me.yaw);
        const ahead = -dx * sy - dz * cy;
        const right = dx * cy - dz * sy;
        const ang = Math.atan2(right, ahead);
        const pop = age < 0.25 ? 1 + (0.25 - age) * 1.6 : 1;
        const op = Math.min(1, age / 0.08) * Math.min(1, (2.4 - age) / 0.7) * (0.75 + 0.25 * Math.sin(age * 18));
        this.chevron(k++, op, ang, pop);
      }
    for (; k < this.chevrons.length; k++) this.chevron(k, 0, 0, 0);

    // Rift stretch readout: meters left and the budget bar.
    const r = fp ? kit?.rift : null;
    this.set('rift', this.riftEl, r ? 1 : 0);
    if (r) {
      const meters = Math.max(0, Math.round(RIFT.maxPath - r.pathLen));
      if (meters !== this.shown.meters) {
        this.shown.meters = meters;
        this.riftText.textContent = `${meters} M`;
      }
      const bar = Math.round((1 - r.stretchUsed) * 100);
      if (bar !== this.shown.bar) {
        this.shown.bar = bar;
        this.riftBar.style.width = `${bar}%`;
      }
    }
  }

  private set(key: 'phase' | 'flash' | 'rift', el: HTMLElement, v: number) {
    const q = Math.round(v * 100) / 100;
    if (q === this.shown[key]) return;
    this.shown[key] = q;
    el.style.opacity = String(q);
  }

  /** Chevron `i` at angle `ang` (radians, clockwise from straight ahead) on a 118 px circle. */
  private chevron(i: number, op: number, ang: number, pop: number) {
    const st = this.chevronState[i];
    const q = Math.round(op * 50) / 50;
    if (q !== st.op) {
      st.op = q;
      this.chevrons[i].style.opacity = String(q);
    }
    if (q <= 0) return;
    const deg = Math.round((ang * 180) / Math.PI);
    const sc = Math.round(pop * 50);
    const key = deg * 1000 + sc;
    if (key === st.key) return;
    st.key = key;
    const a = (deg * Math.PI) / 180;
    const R = 118;
    this.chevrons[i].style.transform =
      `translate(${(Math.sin(a) * R).toFixed(1)}px, ${(-Math.cos(a) * R).toFixed(1)}px) rotate(${deg}deg) scale(${sc / 50})`;
  }

  dispose() {
    this.root.remove();
    document.getElementById(STYLE_ID)?.remove();
  }
}

// ------------------------------------------------------------------ events

function onEvent(e: MatchEvent, ctx: LegendViewCtx) {
  const fx = peek<VeilFx>(ctx.scene, FX_KEY);
  if (fx) fx.delay = fx.clock.delay(ctx);
  handle(e, ctx, fx);
  if (fx) fx.delay = 0;
}

function handle(e: MatchEvent, ctx: LegendViewCtx, fx: VeilFx | undefined) {
  if (e.type === 'kit') {
    const s = e.soldier;
    if (s.legend !== 'veil') return;
    const me = s === ctx.me;
    const at = e.pos ?? s.mover.pos;
    switch (e.name) {
      case 'phaseIn':
      case 'phaseOut': {
        const name = e.name === 'phaseIn' ? 'veilPhaseIn' : 'veilPhaseOut';
        if (me) sfx.play(name, { gain: 0.55 });
        else sfx.play(name, { at: tmpA.copy(at).setY(at.y + 1), gain: 1.2 });
        if (fx && !(me && ctx.firstPerson)) fx.phaseBurst(at, e.name === 'phaseOut');
        break;
      }
      case 'riftStart':
        sfx.play('veilRiftStart', me ? { gain: 0.5 } : { at, gain: 1.1 });
        fx?.ringBurst(at, 0.7);
        break;
      case 'riftOpen': {
        sfx.play('veilRiftOpen', me ? { gain: 0.6 } : { at, gain: 1.3 });
        fx?.ringBurst(at, 1);
        // The other end opens too.
        for (const f of ctx.match.effects)
          if (f instanceof RiftEffect && f.owner === s && f.state === 'open' && f.b.distanceTo(at) < 0.5) {
            fx?.ringBurst(f.pos, 1);
            if (!me) sfx.play('veilRiftOpen', { at: f.pos, gain: 1.1 });
          }
        break;
      }
      case 'riftCollapse':
      case 'riftFizzle':
      case 'riftClose':
        sfx.play('veilRiftClose', { at, gain: 1.1 });
        fx?.ringBurst(at, 0.6);
        break;
      case 'tremor':
        if (me && e.pos) {
          // From the enemy's side, close to the ear so it is clear where it comes from.
          const ear = ctx.camera.position;
          const dir = tmpB.copy(e.pos).sub(ear).normalize();
          sfx.play('veilTremor', { at: tmpA.copy(ear).addScaledVector(dir, 3), gain: 1.3, spread: 0 });
        }
        break;
    }
    return;
  }
  if (e.type === 'teleport') {
    // Only passes through a rift (other teleports, if any, are not VEIL's).
    let rift = false;
    for (const f of ctx.match.effects)
      if (f instanceof RiftEffect && (f.b.distanceTo(e.to) < 0.6 || f.pos.distanceTo(e.to) < 0.6)) rift = true;
    if (!rift) return;
    const me = e.soldier === ctx.me;
    if (me) {
      sfx.play('veilRiftPass', { gain: 0.6 });
      flashRequest = 0.9;
    } else {
      sfx.play('veilRiftPass', { at: e.from, gain: 1 });
      sfx.play('veilRiftPass', { at: e.to, gain: 1 });
    }
    fx?.ringBurst(e.from, 0.8);
    fx?.ringBurst(e.to, 0.8);
  }
}

/** VEIL's visuals: the rift view, the kit view on its soldiers, the player overlay, event cues. */
export const VEIL_VIEWS: LegendViews = {
  effects: { rift: (e, ctx) => new RiftView(e, ctx) },
  kit: (s, ctx) => new VeilKitView(s, ctx),
  overlay: (ctx) => new VeilOverlay(ctx),
  onEvent,
};
