import {
  CylinderGeometry,
  type DirectionalLight,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshStandardMaterial,
  PointLight,
  type Scene,
  ShaderMaterial,
  type Texture,
  UniformsLib,
  UniformsUtils,
  Vector3,
} from 'three';
import { sfx } from '../../audio/sfx';
import type { Effect } from '../../br/abilities';
import type { MatchEvent } from '../../br/match';
import type { Soldier } from '../../br/soldier';
import { WORLD_RAY } from '../../legends/common';
import { BARRAGE, BarrageEffect, DRIVE, SalvoKit, SMOKE, SmokeEffect } from '../../legends/salvo';
import type { EffectView, KitView, LegendViewCtx, LegendViews, PlayerOverlay } from './types';
import {
  acquire,
  Billboards,
  dotTexture,
  findSun,
  FxClock,
  Particles,
  peek,
  randomDir,
  release,
  resetInit,
  scorchTexture,
  smokeAtlas,
  Sparks,
  Streaks,
  Uploader,
} from './veilSalvoFx';
import './salvoSounds';

/**
 * SALVO's visuals. Smoke Launcher: the canister with its trail, then a wall of dense, softly
 * lit smoke that churns slowly, spills along the ground and thins out at the end (with a
 * screen of smoke when the camera is inside it). Barrage: the marker and its red trail, then a
 * blinking beacon with a beam and a ring on the ground around the area, shells streaking down
 * onto glowing spots, and a heavy explosion for every shell: flash light, fireball, sparks,
 * debris, a dust ring, a smoke column, a scorch mark, camera shake and sound by distance.
 * Drive: orange streaks off the heels, and a small DRIVE readout for the player.
 */

const FX_KEY = 'salvo.fx';
/** Smoke wall color (lit by the sun and the sky in the shader). */
const SMOKE_RGB = [0.95, 0.94, 0.96] as const;
/** Billboards per puff of the wall, and the floats kept for each. */
const SUBS = 13;
const SUB_F = 9;

const DOWN = new Vector3(0, -1, 0);
const UP = new Vector3(0, 1, 0);
const tmpA = new Vector3();
const tmpB = new Vector3();
const tmpC = new Vector3();

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Smoothstep from a to b (a may be above b for a falling edge). */
function smooth(a: number, b: number, x: number) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
const easeOutCubic = (t: number) => 1 - (1 - t) * (1 - t) * (1 - t);

/**
 * Gain for a sound played at a distance so it is heard about as loud as `near / (1 + d / reach)`,
 * undoing most of the mixer's own falloff (inverse, ref 3 m, rolloff 1.1): explosions carry.
 */
function carry(d: number, near: number, reach: number) {
  const mixer = 3 / (3 + 1.1 * Math.max(0, d - 3));
  return Math.min(14, near / (1 + d / reach) / mixer);
}

// ------------------------------------------------------------------ scorch marks

const SCORCH_LIFE = 10;
const SCORCH_FADE = 3.5;
const SCORCH_F = 9;

/** Scorch marks laid on the ground under blasts, one instanced draw, fading after a while. */
class Scorches {
  readonly mesh: Mesh;
  private readonly geo = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly aPos: InstancedBufferAttribute;
  private readonly aNormal: InstancedBufferAttribute;
  private readonly aParam: InstancedBufferAttribute;
  private readonly up: Uploader;
  /** Per slot: position, normal, radius, rotation, birth time. */
  private readonly data: Float32Array;
  private next = 0;

  constructor(
    readonly max: number,
    map: Texture,
  ) {
    this.geo.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.aPos = new InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(DynamicDrawUsage);
    this.aNormal = new InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(DynamicDrawUsage);
    this.aParam = new InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(DynamicDrawUsage);
    this.geo.setAttribute('aPos', this.aPos);
    this.geo.setAttribute('aNormal', this.aNormal);
    this.geo.setAttribute('aParam', this.aParam);
    this.geo.instanceCount = 0;
    this.up = new Uploader([this.aPos, this.aNormal, this.aParam]);
    this.data = new Float32Array(max * SCORCH_F);
    for (let i = 0; i < max; i++) this.data[i * SCORCH_F + 8] = -1e9;
    const uniforms = UniformsUtils.merge([UniformsLib.fog, { uMap: { value: null } }]);
    uniforms.uMap.value = map;
    this.material = new ShaderMaterial({
      uniforms,
      fog: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      vertexShader: /* glsl */ `
        attribute vec3 aPos;
        attribute vec3 aNormal;
        attribute vec4 aParam;
        varying vec2 vUv;
        varying float vAlpha;
        varying float vHeat;
        #include <fog_pars_vertex>
        void main() {
          vec3 n = normalize(aNormal);
          vec3 ref = abs(n.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 t = normalize(cross(ref, n));
          vec3 b = cross(n, t);
          float c = cos(aParam.y);
          float s = sin(aParam.y);
          vec2 q = position.xy;
          vec2 r = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
          vec3 p = aPos + n * 0.03 + (t * r.x + b * r.y) * aParam.x;
          vUv = q * 0.5 + 0.5;
          vAlpha = aParam.z;
          vHeat = aParam.w;
          vec4 mvPosition = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec2 vUv;
        varying float vAlpha;
        varying float vHeat;
        #include <fog_pars_fragment>
        void main() {
          vec4 tx = texture2D(uMap, vUv);
          float a = tx.a * vAlpha;
          if (a < 0.004) discard;
          // Embers glowing in the middle for the first moments.
          float core = 1.0 - smoothstep(0.0, 0.32, length(vUv - 0.5));
          vec3 col = tx.rgb + vec3(3.4, 0.95, 0.2) * vHeat * core * tx.a;
          gl_FragColor = vec4(col, a);
          #include <fog_fragment>
        }`,
    });
    this.mesh = new Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  add(p: Vector3, n: Vector3, radius: number, born: number) {
    const o = this.next * SCORCH_F;
    this.next = (this.next + 1) % this.max;
    const d = this.data;
    d[o] = p.x;
    d[o + 1] = p.y;
    d[o + 2] = p.z;
    d[o + 3] = n.x;
    d[o + 4] = n.y;
    d[o + 5] = n.z;
    d[o + 6] = radius;
    d[o + 7] = Math.random() * Math.PI * 2;
    d[o + 8] = born;
  }

  update(now: number) {
    const d = this.data;
    let n = 0;
    for (let i = 0; i < this.max; i++) {
      const o = i * SCORCH_F;
      const age = now - d[o + 8];
      if (age < 0 || age > SCORCH_LIFE) continue;
      const a = Math.min(1, age / 0.06) * Math.min(1, (SCORCH_LIFE - age) / SCORCH_FADE) * 0.9;
      const heat = Math.max(0, 1 - age / 1.6);
      this.aPos.setXYZ(n, d[o], d[o + 1], d[o + 2]);
      this.aNormal.setXYZ(n, d[o + 3], d[o + 4], d[o + 5]);
      this.aParam.setXYZW(n, d[o + 6], d[o + 7], a, heat * heat);
      n++;
    }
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

// ------------------------------------------------------------------ shared batches

/** Something drawn into the shared batches every frame (a smoke wall, a barrage). */
interface Source {
  draw(fx: SalvoFx, ctx: LegendViewCtx): void;
  /** How deep the camera is inside it, 0..1 (smoke). */
  inside?(cam: Vector3): number;
}

/**
 * Everything SALVO draws in a scene, batched: lit smoke (walls, explosion smoke, dust), fire
 * and glows (additive), sparks and streaks, scorch marks, one flash light for explosions
 * (kept in the scene from the start at zero intensity so the light count, and every shader,
 * never changes). The first SALVO view to update in a frame advances and draws it all.
 */
class SalvoFx {
  readonly root = new Group();
  readonly clock = new FxClock();
  /** Spawn delay for things started by match events (set by onEvent, 0 otherwise). */
  delay = 0;
  private readonly smokeTex = smokeAtlas();
  private readonly dotTex = dotTexture();
  private readonly scorchTex = scorchTexture();
  readonly smoke = new Billboards(2000, { map: this.smokeTex, mode: 'lit', cols: 2, renderOrder: 6 });
  readonly fire = new Billboards(500, { map: this.smokeTex, mode: 'add', cols: 2, renderOrder: 7 });
  readonly glow = new Billboards(900, { map: this.dotTex, mode: 'add', renderOrder: 7 });
  /** Glows lying on the ground (shell warnings, embers), so the ground never cuts them. */
  readonly ground = new Billboards(200, { map: this.dotTex, mode: 'add', flat: true, renderOrder: 3 });
  readonly streaks = new Streaks(1400);
  readonly smokeP = new Particles(1400);
  readonly fireP = new Particles(450);
  readonly glowP = new Particles(500);
  readonly groundP = new Particles(160);
  readonly sparks = new Sparks(900);
  readonly scorches: Scorches;
  readonly light = new PointLight(0xffa860, 0, 34, 2);
  private lightAt = -1e9;
  readonly canisterGeo = new CylinderGeometry(0.055, 0.06, 0.3, 10);
  readonly canisterMat = new MeshStandardMaterial({ color: 0x40474f, metalness: 0.6, roughness: 0.42 });
  readonly markerGeo = new CylinderGeometry(0.04, 0.05, 0.38, 8);
  readonly markerMat = new MeshStandardMaterial({
    color: 0x3a0c0c,
    emissive: 0xff2414,
    emissiveIntensity: 2.4,
    roughness: 0.5,
  });
  private readonly sources: Source[] = [];
  private readonly sunDir = new Vector3(0.45, 0.8, 0.35).normalize();
  private sun: DirectionalLight | null = null;
  private sunSearch = 0;

  constructor(readonly scene: Scene) {
    this.scorches = new Scorches(40, this.scorchTex);
    this.root.name = 'salvo-fx';
    this.light.position.set(0, -500, 0);
    this.root.add(
      this.smoke.mesh,
      this.fire.mesh,
      this.glow.mesh,
      this.ground.mesh,
      this.streaks.mesh,
      this.scorches.mesh,
      this.light,
    );
    scene.add(this.root);
  }

  add(s: Source) {
    this.sources.push(s);
  }

  remove(s: Source) {
    const i = this.sources.indexOf(s);
    if (i >= 0) this.sources.splice(i, 1);
  }

  /** Advance, draw every source and particle, upload: once per rendered frame. */
  frame(ctx: LegendViewCtx) {
    if (!this.clock.tick(ctx)) return;
    const dt = this.clock.dt;
    this.smokeP.update(dt);
    this.fireP.update(dt);
    this.glowP.update(dt);
    this.groundP.update(dt);
    this.sparks.update(dt);
    const la = Math.max(0, this.clock.now - this.lightAt);
    this.light.intensity = la < 0.6 ? 320 * Math.exp(-la * 13) : 0;

    this.smoke.begin();
    this.fire.begin();
    this.glow.begin();
    this.ground.begin();
    this.streaks.begin();
    const cam = ctx.camera.position;
    let inside = 0;
    for (const s of this.sources) {
      s.draw(this, ctx);
      if (s.inside) inside = Math.max(inside, s.inside(cam));
    }
    // In the smoke: a sheet of it right in front of the eye.
    if (inside > 0.01) {
      const f = tmpA.set(0, 0, -1).transformDirection(ctx.camera.matrixWorld);
      this.smoke.push(
        cam.x + f.x * 0.3,
        cam.y + f.y * 0.3,
        cam.z + f.z * 0.3,
        1.4,
        0,
        SMOKE_RGB[0],
        SMOKE_RGB[1],
        SMOKE_RGB[2],
        inside * 0.97,
      );
    }
    this.smokeP.draw(this.smoke);
    this.fireP.draw(this.fire);
    this.glowP.draw(this.glow);
    this.groundP.draw(this.ground);
    this.sparks.draw(this.streaks, 0.035);
    this.smoke.end(ctx.camera, this.sunDirection());
    this.fire.end(ctx.camera);
    this.glow.end(ctx.camera);
    this.ground.end(ctx.camera);
    this.streaks.end();
    this.scorches.update(this.clock.now);
  }

  /** Toward the sun (the scene's directional light, looked up now and then until found). */
  private sunDirection() {
    if (!this.sun && --this.sunSearch <= 0) {
      this.sun = findSun(this.scene);
      this.sunSearch = 120;
    }
    if (this.sun) {
      this.sunDir.subVectors(this.sun.position, this.sun.target.position);
      if (this.sunDir.lengthSq() > 1e-6) this.sunDir.normalize();
      else this.sunDir.set(0, 1, 0);
    }
    return this.sunDir;
  }

  /** A shell lands: flash, fireball, sparks, debris, dust ring, smoke column, scorch, shake, sound. */
  explode(pos: Vector3, ctx: LegendViewCtx) {
    const delay = this.delay;
    const born = this.clock.now + delay;
    const hit = ctx.match.phys.raycast(tmpA.set(pos.x, pos.y + 1.5, pos.z), DOWN, 4.5, WORLD_RAY);
    const gy = hit ? hit.point.y : pos.y;
    if (hit) this.scorches.add(tmpB.set(pos.x, gy, pos.z), hit.normal, 2 + Math.random() * 0.6, born);
    this.light.position.set(pos.x, gy + 2.4, pos.z);
    this.lightAt = born;
    const x = pos.x;
    const z = pos.z;

    // Flash: a wide short burst and a hot core.
    let p = resetInit();
    p.x = x;
    p.y = gy + 1.6;
    p.z = z;
    p.life = 0.14;
    p.size0 = 5.5;
    p.size1 = 7.5;
    p.r = p.r1 = 4.2;
    p.g = p.g1 = 2.9;
    p.b = p.b1 = 1.7;
    p.alpha = 0.85;
    p.fadeOut = 0;
    this.glowP.spawn(p, delay);
    p.life = 0.36;
    p.size0 = 2.8;
    p.size1 = 4.2;
    p.r = 9;
    p.g = 6.5;
    p.b = 3.8;
    p.r1 = 3;
    p.g1 = 1.1;
    p.b1 = 0.3;
    p.alpha = 1;
    this.glowP.spawn(p, delay);
    // Embers glowing on the ground where it hit.
    p.y = gy + 0.12;
    p.life = 1.6;
    p.size0 = 2.6;
    p.size1 = 1.4;
    p.r = p.r1 = 2.2;
    p.g = p.g1 = 0.6;
    p.b = p.b1 = 0.12;
    p.alpha = 0.8;
    p.fadeOut = 0.15;
    this.groundP.spawn(p, delay);

    // Fireball: billowing fire puffs rolling up and out.
    for (let i = 0; i < 15; i++) {
      p = resetInit();
      const d = randomDir(tmpC, 0.7);
      const sp = 3 + Math.random() * 6;
      p.x = x + d.x * 0.7;
      p.y = gy + 0.6 + Math.abs(d.y) * 1.1;
      p.z = z + d.z * 0.7;
      p.vx = d.x * sp;
      p.vy = Math.abs(d.y) * sp + 2.2;
      p.vz = d.z * sp;
      p.drag = 3.2;
      p.gravity = -2;
      p.life = 0.5 + Math.random() * 0.4;
      p.size0 = 1.1 + Math.random() * 0.6;
      p.size1 = 3.0 + Math.random() * 1.3;
      p.rot = Math.random() * Math.PI * 2;
      p.spin = (Math.random() - 0.5) * 2;
      p.r = 5.4;
      p.g = 2.1;
      p.b = 0.42;
      p.r1 = 1.1;
      p.g1 = 0.19;
      p.b1 = 0.04;
      p.alpha = 1;
      p.fadeIn = 0.02;
      p.fadeOut = 0.3;
      p.frame = Math.floor(Math.random() * 4);
      this.fireP.spawn(p, delay);
    }

    // Sparks.
    for (let i = 0; i < 44; i++) {
      const d = randomDir(tmpC, 0.6);
      const sp = 10 + Math.random() * 22;
      this.sparks.spawn(
        x + d.x * 0.3,
        gy + 0.4,
        z + d.z * 0.3,
        d.x * sp,
        Math.abs(d.y) * sp * 0.9 + 2,
        d.z * sp,
        0.35 + Math.random() * 0.6,
        0.022 + Math.random() * 0.02,
        6,
        3,
        1.1,
        1.3,
        14,
        delay,
      );
    }

    // Debris: dark bits thrown up that fall back.
    for (let i = 0; i < 10; i++) {
      p = resetInit();
      const d = randomDir(tmpC, 0.8);
      const sp = 6 + Math.random() * 8;
      p.x = x;
      p.y = gy + 0.4;
      p.z = z;
      p.vx = d.x * sp;
      p.vy = Math.abs(d.y) * sp + 3;
      p.vz = d.z * sp;
      p.drag = 0.5;
      p.gravity = 17;
      p.life = 0.9 + Math.random() * 0.5;
      p.size0 = p.size1 = 0.07 + Math.random() * 0.08;
      p.rot = Math.random() * 6;
      p.spin = (Math.random() - 0.5) * 12;
      p.r = p.r1 = 0.07;
      p.g = p.g1 = 0.062;
      p.b = p.b1 = 0.055;
      p.fadeOut = 0.8;
      p.frame = Math.floor(Math.random() * 4);
      this.smokeP.spawn(p, delay);
    }

    // Dust ring racing out along the ground.
    for (let i = 0; i < 22; i++) {
      p = resetInit();
      const a = (i / 22) * Math.PI * 2 + Math.random() * 0.3;
      const sp = 8 + Math.random() * 6;
      const c = Math.cos(a);
      const s = Math.sin(a);
      p.x = x + c * 0.8;
      // Low, but lifting as it grows, so the ground never cuts a hard line through a puff.
      p.y = gy + 0.5;
      p.z = z + s * 0.8;
      p.vx = c * sp;
      p.vy = 1.6 + Math.random() * 1.2;
      p.vz = s * sp;
      p.drag = 3.2;
      p.gravity = -0.9;
      p.life = 1.1 + Math.random() * 0.8;
      p.size0 = 0.6;
      p.size1 = 2.5 + Math.random() * 0.9;
      p.rot = Math.random() * 6;
      p.spin = (Math.random() - 0.5) * 0.8;
      p.r = 0.52;
      p.g = 0.45;
      p.b = 0.35;
      p.r1 = 0.6;
      p.g1 = 0.55;
      p.b1 = 0.47;
      p.alpha = 0.62;
      p.fadeOut = 0.3;
      p.frame = Math.floor(Math.random() * 4);
      p.near = 1;
      this.smokeP.spawn(p, delay);
    }

    // Smoke column: dark at first, greying as it rises and spreads.
    for (let i = 0; i < 15; i++) {
      p = resetInit();
      const a = Math.random() * Math.PI * 2;
      const rr = Math.random() * 1.4;
      const c = Math.cos(a);
      const s = Math.sin(a);
      p.x = x + c * rr;
      p.y = gy + 0.6 + Math.random() * 1.6;
      p.z = z + s * rr;
      p.vx = c * (0.6 + Math.random() * 1.4);
      p.vy = 2 + Math.random() * 3.6;
      p.vz = s * (0.6 + Math.random() * 1.4);
      p.drag = 0.8;
      p.gravity = -0.3;
      p.life = 3 + Math.random() * 2;
      p.size0 = 1.2 + Math.random() * 0.6;
      p.size1 = 4.2 + Math.random() * 1.8;
      p.rot = Math.random() * 6;
      p.spin = (Math.random() - 0.5) * 0.5;
      const g = 0.11 + Math.random() * 0.06;
      p.r = g * 1.05;
      p.g = g;
      p.b = g * 0.92;
      p.r1 = 0.38;
      p.g1 = 0.37;
      p.b1 = 0.37;
      p.alpha = 0.9;
      p.fadeIn = 0.06;
      p.fadeOut = 0.4;
      p.frame = Math.floor(Math.random() * 4);
      p.near = 1.2;
      this.smokeP.spawn(p, delay + 0.03);
    }

    // Felt and heard by distance.
    const d = ctx.camera.position.distanceTo(pos);
    if (d < 48) ctx.shake(0.4 * (1 - d / 48) ** 2 + (d < 8 ? 0.12 : 0));
    if (d < 45) sfx.play('salvoBoom', { at: pos, gain: carry(d, 1.25, 30) });
    else sfx.play('salvoBoomFar', { at: pos, gain: carry(d, 1.25, 30) });
  }

  dispose() {
    this.smoke.dispose();
    this.fire.dispose();
    this.glow.dispose();
    this.ground.dispose();
    this.streaks.dispose();
    this.scorches.dispose();
    this.smokeTex.dispose();
    this.dotTex.dispose();
    this.scorchTex.dispose();
    this.canisterGeo.dispose();
    this.canisterMat.dispose();
    this.markerGeo.dispose();
    this.markerMat.dispose();
    this.light.dispose();
    this.root.removeFromParent();
  }
}

// ------------------------------------------------------------------ smoke

/** The canister in flight, then the wall. */
class SmokeView implements EffectView, Source {
  private readonly e: SmokeEffect;
  private readonly fx: SalvoFx;
  private readonly scene: Scene;
  private readonly can: Mesh;
  /** Billboards of each puff: offset (in radii), size, rotation, spin, atlas frame, tone, phase. */
  private subs: Float32Array | null = null;
  private readonly origin = new Vector3();
  private readonly last = new Vector3();
  private hasLast = false;
  private trail = 0;
  private wisps = 0;

  constructor(e: Effect, ctx: LegendViewCtx) {
    this.e = e as SmokeEffect;
    this.scene = ctx.scene;
    this.fx = acquire(ctx.scene, FX_KEY, () => new SalvoFx(ctx.scene));
    this.can = new Mesh(this.fx.canisterGeo, this.fx.canisterMat);
    this.fx.root.add(this.can);
    this.fx.add(this);
  }

  update(_e: Effect, _dt: number, ctx: LegendViewCtx) {
    this.fx.frame(ctx);
  }

  draw(fx: SalvoFx, ctx: LegendViewCtx) {
    const e = this.e;
    if (e.flying) {
      this.flight(fx, ctx);
      return;
    }
    this.can.visible = false;
    if (!this.subs) this.build(fx);
    this.wall(fx);
  }

  /** The canister along its arc: a hot tail and a thin trail of smoke. */
  private flight(fx: SalvoFx, ctx: LegendViewCtx) {
    const lob = this.e.lob;
    const p = tmpA.lerpVectors(lob.prev, lob.pos, ctx.alpha);
    const v = tmpB.copy(lob.vel);
    if (v.lengthSq() < 1e-6) v.set(0, 1, 0);
    v.normalize();
    this.can.visible = true;
    this.can.position.copy(p);
    this.can.quaternion.setFromUnitVectors(UP, v);
    fx.glow.push(p.x - v.x * 0.17, p.y - v.y * 0.17, p.z - v.z * 0.17, 0.2, 0, 4, 1.8, 0.5, 1);
    fx.glow.push(p.x - v.x * 0.17, p.y - v.y * 0.17, p.z - v.z * 0.17, 0.55, 0, 1.2, 0.45, 0.12, 0.6);
    if (!this.hasLast) {
      this.last.copy(p);
      this.hasLast = true;
    }
    const dist = this.last.distanceTo(p);
    this.trail += dist / 0.3;
    const n = Math.min(40, Math.floor(this.trail));
    this.trail -= Math.floor(this.trail);
    for (let i = 1; i <= n; i++) {
      const k = i / n;
      const q = resetInit();
      q.x = this.last.x + (p.x - this.last.x) * k - v.x * 0.2;
      q.y = this.last.y + (p.y - this.last.y) * k - v.y * 0.2;
      q.z = this.last.z + (p.z - this.last.z) * k - v.z * 0.2;
      q.vx = (Math.random() - 0.5) * 0.4;
      q.vy = 0.2 + Math.random() * 0.3;
      q.vz = (Math.random() - 0.5) * 0.4;
      q.drag = 1;
      q.life = 0.8 + Math.random() * 0.5;
      q.size0 = 0.1;
      q.size1 = 0.55 + Math.random() * 0.25;
      q.rot = Math.random() * 6;
      q.r = q.r1 = SMOKE_RGB[0];
      q.g = q.g1 = SMOKE_RGB[1];
      q.b = q.b1 = SMOKE_RGB[2];
      q.alpha = 0.42;
      q.fadeOut = 0.3;
      q.frame = Math.floor(Math.random() * 4);
      q.near = 0.8;
      fx.smokeP.spawn(q);
    }
    this.last.copy(p);
  }

  /** Lay out the wall's billboards and blow the pop out of the canister. */
  private build(fx: SalvoFx) {
    const e = this.e;
    const n = e.puffs.length;
    const subs = (this.subs = new Float32Array(n * SUBS * SUB_F));
    for (let i = 0; i < n * SUBS; i++) {
      const j = i % SUBS;
      // A point in the puff (a squat ellipsoid sitting on the ground).
      let ux = 0;
      let uy = 0;
      let uz = 0;
      do {
        ux = Math.random() * 2 - 1;
        uy = Math.random() * 2 - 1;
        uz = Math.random() * 2 - 1;
      } while (ux * ux + uy * uy + uz * uz > 1);
      const o = i * SUB_F;
      const outer = j < 4;
      const core = j >= 10;
      subs[o] = ux * (outer ? 0.5 : 0.62);
      subs[o + 1] = core ? -0.3 + uy * 0.25 : uy * 0.55 + 0.05;
      subs[o + 2] = uz * (outer ? 0.5 : 0.62);
      subs[o + 3] = outer ? 1.0 + Math.random() * 0.2 : core ? 0.5 + Math.random() * 0.15 : 0.66 + Math.random() * 0.22;
      subs[o + 4] = Math.random() * Math.PI * 2;
      subs[o + 5] = (Math.random() - 0.5) * 0.22;
      subs[o + 6] = Math.floor(Math.random() * 4);
      subs[o + 7] = 0.9 + Math.random() * 0.14;
      subs[o + 8] = Math.random() * Math.PI * 2;
    }
    this.origin.copy(e.lob.pos);
    // The pop: jets of smoke out along the wall and up.
    for (let i = 0; i < 28; i++) {
      const q = resetInit();
      const side = i % 2 ? 1 : -1;
      const sp = 5 + Math.random() * 6;
      q.x = this.origin.x;
      q.y = this.origin.y + 0.3;
      q.z = this.origin.z;
      q.vx = e.across.x * side * sp + (Math.random() - 0.5) * 2;
      q.vy = 1 + Math.random() * 3.5;
      q.vz = e.across.z * side * sp + (Math.random() - 0.5) * 2;
      q.drag = 2.4;
      q.life = 1.1 + Math.random() * 0.7;
      q.size0 = 0.35;
      q.size1 = 1.5 + Math.random() * 0.6;
      q.rot = Math.random() * 6;
      q.spin = (Math.random() - 0.5) * 1.5;
      q.r = q.r1 = SMOKE_RGB[0];
      q.g = q.g1 = SMOKE_RGB[1];
      q.b = q.b1 = SMOKE_RGB[2];
      q.alpha = 0.75;
      q.fadeOut = 0.35;
      q.frame = Math.floor(Math.random() * 4);
      q.near = 1.2;
      fx.smokeP.spawn(q);
    }
    const q = resetInit();
    q.x = this.origin.x;
    q.y = this.origin.y + 0.3;
    q.z = this.origin.z;
    q.life = 0.18;
    q.size0 = 0.6;
    q.size1 = 1.6;
    q.r = q.r1 = 3;
    q.g = q.g1 = 2.2;
    q.b = q.b1 = 1.4;
    q.alpha = 0.7;
    q.fadeOut = 0;
    fx.glowP.spawn(q);
  }

  /** The wall: every puff's billboards, rolling out from the canister, churning, thinning at the end. */
  private wall(fx: SalvoFx) {
    const e = this.e;
    const subs = this.subs!;
    const R = e.radius;
    const dens = e.density;
    const t = e.t;
    const time = fx.clock.now;
    const spread = easeOutCubic(Math.min(1, t / 0.7));
    const thin = 1 - clamp01((SMOKE.life - t) / SMOKE.fade);
    const grow = 1 + 0.25 * thin;
    const rise = thin * 0.9;
    const o0 = this.origin;
    for (let i = 0; i < e.puffs.length; i++) {
      const c = e.puffs[i];
      const cx = o0.x + (c.x - o0.x) * spread;
      const cy = o0.y + (c.y - o0.y) * spread;
      const cz = o0.z + (c.z - o0.z) * spread;
      for (let j = 0; j < SUBS; j++) {
        const o = (i * SUBS + j) * SUB_F;
        const ph = subs[o + 8];
        // Slow churn: offsets swing around the puff's axis and breathe.
        const w = 0.35 * Math.sin(time * 0.17 + ph);
        const cw = Math.cos(w);
        const sw = Math.sin(w);
        const br = R * (1 + 0.06 * Math.sin(time * 0.45 + ph * 1.7));
        const ox = (subs[o] * cw - subs[o + 2] * sw) * br;
        const oz = (subs[o] * sw + subs[o + 2] * cw) * br;
        const oy = subs[o + 1] * br + rise * (0.5 + subs[o + 1]);
        const layer = j < 4 ? 0.55 : j >= 10 ? 0.97 : 0.88;
        // Darker low down and in the middle of the wall, as if the smoke shades itself.
        const tone = subs[o + 7] * (0.6 + 0.46 * clamp01(subs[o + 1] + 0.55));
        fx.smoke.push(
          cx + ox,
          cy + oy,
          cz + oz,
          subs[o + 3] * R * grow,
          subs[o + 4] + subs[o + 5] * time,
          SMOKE_RGB[0] * tone,
          SMOKE_RGB[1] * tone,
          SMOKE_RGB[2] * tone,
          dens * layer,
          subs[o + 6],
          2.2,
        );
      }
    }
    // Wisps spilling out along the ground while it is thick.
    if (t < SMOKE.life - 3) {
      this.wisps += fx.clock.dt * 6;
      while (this.wisps >= 1) {
        this.wisps -= 1;
        const c = e.puffs[Math.floor(Math.random() * e.puffs.length)];
        const a = Math.random() * Math.PI * 2;
        const q = resetInit();
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        q.x = c.x + ca * R * 0.75;
        q.y = c.y - R * 0.4;
        q.z = c.z + sa * R * 0.75;
        q.vx = ca * (0.4 + Math.random() * 0.5);
        q.vy = 0.05;
        q.vz = sa * (0.4 + Math.random() * 0.5);
        q.drag = 0.25;
        q.gravity = -0.04;
        q.life = 3 + Math.random() * 1.2;
        q.size0 = 0.9;
        q.size1 = 2.3;
        q.rot = Math.random() * 6;
        q.spin = (Math.random() - 0.5) * 0.3;
        q.r = q.r1 = SMOKE_RGB[0];
        q.g = q.g1 = SMOKE_RGB[1];
        q.b = q.b1 = SMOKE_RGB[2];
        q.alpha = 0.36;
        q.fadeIn = 0.25;
        q.fadeOut = 0.5;
        q.frame = Math.floor(Math.random() * 4);
        q.near = 1.5;
        fx.smokeP.spawn(q);
      }
    }
  }

  inside(cam: Vector3): number {
    const e = this.e;
    if (!this.subs || e.flying) return 0;
    let best = Infinity;
    for (const c of e.puffs) {
      const dx = cam.x - c.x;
      const dy = (cam.y - c.y) * 1.25;
      const dz = cam.z - c.z;
      best = Math.min(best, dx * dx + dy * dy + dz * dz);
    }
    const ratio = Math.sqrt(best) / Math.max(0.1, e.radius * 0.95);
    return smooth(1, 0.45, ratio) * e.density;
  }

  dispose() {
    this.fx.remove(this);
    this.can.removeFromParent();
    release(this.scene, FX_KEY);
  }
}

// ------------------------------------------------------------------ barrage

const RING_N = 56;
/** Shells come down from up here, from behind the thrower. */
const SHELL_UP = 80;
const SHELL_BACK = 18;

/** The marker, its beacon, beam and area ring, the incoming shells and their warnings. */
class BarrageView implements EffectView, Source {
  private readonly e: BarrageEffect;
  private readonly fx: SalvoFx;
  private readonly scene: Scene;
  private readonly marker: Mesh;
  private ring: Float32Array | null = null;
  private readonly last = new Vector3();
  private hasLast = false;
  private trail = 0;
  private beat = 0;
  private whistled = 0;

  constructor(e: Effect, ctx: LegendViewCtx) {
    this.e = e as BarrageEffect;
    this.scene = ctx.scene;
    this.fx = acquire(ctx.scene, FX_KEY, () => new SalvoFx(ctx.scene));
    this.marker = new Mesh(this.fx.markerGeo, this.fx.markerMat);
    this.fx.root.add(this.marker);
    this.fx.add(this);
  }

  update(_e: Effect, _dt: number, ctx: LegendViewCtx) {
    this.fx.frame(ctx);
  }

  draw(fx: SalvoFx, ctx: LegendViewCtx) {
    const e = this.e;
    if (e.flying) {
      this.flight(fx, ctx);
      return;
    }
    const now = fx.clock.now;
    const m = e.pos;
    this.marker.position.set(m.x, m.y + 0.19, m.z);
    this.marker.quaternion.identity();
    if (!this.ring) this.buildRing(ctx);

    // Beacon: blinks faster and faster until the shells start, then pulses; gone at the end.
    const since = now - e.landedAt;
    const fade = clamp01((e.endAt + 0.5 - now) / 0.5) * clamp01(since / 0.15);
    let blink: number;
    if (now < e.startAt) {
      const D = BARRAGE.delay;
      const phase = 2 * since + (8 * since * since * since) / (3 * D * D);
      blink = phase % 1 < 0.4 ? 1 : 0.12;
      const beat = Math.floor(phase);
      if (beat > this.beat) {
        this.beat = beat;
        sfx.play('salvoBeep', { at: m, gain: 1.1 });
      }
    } else blink = 0.65 + 0.35 * Math.sin(now * 14);
    const b = blink * fade;
    this.marker.visible = fade > 0.02;
    fx.glow.push(m.x, m.y + 0.42, m.z, 0.5 + 0.6 * b, 0, 5 * b, 0.4 * b, 0.25 * b, 1);
    fx.glow.push(m.x, m.y + 0.42, m.z, 2.2, 0, 1.4 * b, 0.1 * b, 0.06 * b, 0.5);
    // Beam straight up.
    fx.streaks.push(m.x, m.y + 60, m.z, m.x, m.y + 0.4, m.z, 0.11, 3.6, 0.25, 0.15, (0.4 + 0.45 * b) * fade);
    fx.streaks.push(m.x, m.y + 45, m.z, m.x, m.y + 0.4, m.z, 0.7, 1.4, 0.08, 0.05, (0.14 + 0.1 * b) * fade);

    // The area: a ring following the ground, pulsing, a light running round it.
    const ring = this.ring!;
    const pulse = 0.55 + 0.45 * Math.sin(now * (now < e.startAt ? 9 : 5));
    const run = (now * 0.35) % 1;
    for (let i = 0; i < RING_N; i++) {
      const o = i * 3;
      const o2 = ((i + 1) % RING_N) * 3;
      const k = i / RING_N;
      const dr = Math.min(Math.abs(k - run), 1 - Math.abs(k - run));
      const hot = Math.max(0, 1 - dr * 10);
      fx.streaks.push(
        ring[o],
        ring[o + 1],
        ring[o + 2],
        ring[o2],
        ring[o2 + 1],
        ring[o2 + 2],
        0.16,
        3.4 + 3 * hot,
        0.3 + 0.4 * hot,
        0.14,
        (0.45 + 0.4 * pulse + hot * 0.6) * fade,
      );
    }

    // Incoming shells: a streak falling onto a glowing spot that tightens and brightens.
    const shells = e.shells;
    const D = BARRAGE.descent;
    const dx = e.dir.x * SHELL_BACK;
    const dz = e.dir.z * SHELL_BACK;
    const cam = ctx.camera.position;
    for (let i = e.next; i < shells.length; i++) {
      const sh = shells[i];
      const t0 = sh.at - D;
      if (t0 > now) break;
      const t = clamp01((now - t0) / D);
      const hx = sh.x - dx * (1 - t);
      const hy = sh.y + SHELL_UP * (1 - t);
      const hz = sh.z - dz * (1 - t);
      const tl = 0.075;
      fx.streaks.push(hx - dx * tl, hy + SHELL_UP * tl, hz - dz * tl, hx, hy, hz, 0.12, 7, 3.2, 1.1, 0.95);
      fx.glow.push(hx, hy, hz, 0.8, 0, 5, 2.4, 0.8, 1);
      fx.ground.push(sh.x, sh.y + 0.1, sh.z, 2.6 - 1.6 * t, 0, 3.2, 0.4, 0.12, 0.25 + 0.6 * t);
    }
    // Their whistles (once each, only for shells still coming).
    while (this.whistled < shells.length && shells[this.whistled].at - D - 0.05 <= now) {
      const sh = shells[this.whistled++];
      if (sh.at <= now) continue;
      const d = Math.hypot(sh.x - cam.x, sh.y - cam.y, sh.z - cam.z);
      if (d < 95) sfx.play('salvoWhistle', { at: tmpC.set(sh.x, sh.y + 6, sh.z), gain: carry(d, 0.5, 25) });
    }
  }

  /** The marker in the air, a red flare trailing sparks. */
  private flight(fx: SalvoFx, ctx: LegendViewCtx) {
    const lob = this.e.lob;
    const p = tmpA.lerpVectors(lob.prev, lob.pos, ctx.alpha);
    const v = tmpB.copy(lob.vel);
    if (v.lengthSq() < 1e-6) v.set(0, 1, 0);
    v.normalize();
    this.marker.visible = true;
    this.marker.position.copy(p);
    this.marker.quaternion.setFromUnitVectors(UP, v);
    const flick = 0.75 + 0.25 * Math.sin(fx.clock.now * 47);
    fx.glow.push(p.x, p.y, p.z, 0.32 * flick, 0, 6, 0.5, 0.3, 1);
    fx.glow.push(p.x, p.y, p.z, 1.1, 0, 1.8, 0.12, 0.06, 0.55);
    if (!this.hasLast) {
      this.last.copy(p);
      this.hasLast = true;
    }
    this.trail += this.last.distanceTo(p) / 0.25;
    const n = Math.min(40, Math.floor(this.trail));
    this.trail -= Math.floor(this.trail);
    for (let i = 1; i <= n; i++) {
      const k = i / n;
      const x = this.last.x + (p.x - this.last.x) * k;
      const y = this.last.y + (p.y - this.last.y) * k;
      const z = this.last.z + (p.z - this.last.z) * k;
      fx.sparks.spawn(
        x,
        y,
        z,
        (Math.random() - 0.5) * 1.5,
        (Math.random() - 0.2) * 1.5,
        (Math.random() - 0.5) * 1.5,
        0.35 + Math.random() * 0.3,
        0.03,
        4.5,
        0.4,
        0.25,
        2,
        3,
      );
      const q = resetInit();
      q.x = x;
      q.y = y;
      q.z = z;
      q.vy = 0.3;
      q.drag = 1;
      q.life = 0.7;
      q.size0 = 0.12;
      q.size1 = 0.45;
      q.rot = Math.random() * 6;
      q.r = q.r1 = 0.75;
      q.g = q.g1 = 0.55;
      q.b = q.b1 = 0.55;
      q.alpha = 0.35;
      q.frame = Math.floor(Math.random() * 4);
      fx.smokeP.spawn(q);
    }
    this.last.copy(p);
  }

  /** The ring's points on the ground (or roofs) around the marker. */
  private buildRing(ctx: LegendViewCtx) {
    const e = this.e;
    const ring = (this.ring = new Float32Array(RING_N * 3));
    const R = BARRAGE.radius;
    for (let i = 0; i < RING_N; i++) {
      const a = (i / RING_N) * Math.PI * 2;
      const x = e.pos.x + Math.cos(a) * R;
      const z = e.pos.z + Math.sin(a) * R;
      const hit = ctx.match.phys.raycast(tmpC.set(x, e.pos.y + 30, z), DOWN, 90, WORLD_RAY);
      ring[i * 3] = x;
      ring[i * 3 + 1] = (hit ? hit.point.y : ctx.match.island.heightAt(x, z)) + 0.25;
      ring[i * 3 + 2] = z;
    }
  }

  dispose() {
    this.fx.remove(this);
    this.marker.removeFromParent();
    release(this.scene, FX_KEY);
  }
}

// ------------------------------------------------------------------ kit view

/** On every SALVO: keeps the shared batches (and the flash light) alive; Drive streaks off the heels. */
class SalvoKitView implements KitView {
  private readonly fx: SalvoFx;
  private readonly scene: Scene;
  private emit = 0;

  constructor(_s: Soldier, ctx: LegendViewCtx) {
    this.scene = ctx.scene;
    this.fx = acquire(ctx.scene, FX_KEY, () => new SalvoFx(ctx.scene));
  }

  update(s: Soldier, _dt: number, ctx: LegendViewCtx) {
    const fx = this.fx;
    fx.frame(ctx);
    const kit = s.kit instanceof SalvoKit ? s.kit : null;
    if (!kit || kit.driveLeft <= 0 || s.state !== 'alive' || (s === ctx.me && ctx.firstPerson)) {
      this.emit = 0;
      return;
    }
    const m = s.mover;
    const p = tmpA.lerpVectors(m.prevPos, m.pos, ctx.alpha);
    const k = kit.driveLeft / DRIVE.window;
    this.emit += fx.clock.dt * 40 * (0.4 + 0.6 * k);
    const n = Math.min(20, Math.floor(this.emit));
    this.emit -= Math.floor(this.emit);
    for (let i = 0; i < n; i++)
      fx.sparks.spawn(
        p.x + (Math.random() - 0.5) * 0.5,
        p.y + 0.1 + Math.random() * 1.3,
        p.z + (Math.random() - 0.5) * 0.5,
        -m.vel.x * 0.35,
        0.3,
        -m.vel.z * 0.35,
        0.22 + Math.random() * 0.12,
        0.018,
        3,
        1.3,
        0.3,
        3,
        0,
      );
  }

  dispose() {
    release(this.scene, FX_KEY);
  }
}

// ------------------------------------------------------------------ player overlay

const STYLE_ID = 'salvo-overlay-style';
const STYLE = `
.salvo-ov { position: absolute; inset: 0; pointer-events: none; }
.salvo-ov .drive { position: absolute; left: 50%; top: calc(50% + 50px); transform: translateX(-50%); opacity: 0;
  display: flex; align-items: center; gap: 8px; font-family: var(--display, sans-serif); font-size: 12px; font-weight: 700;
  letter-spacing: 0.2em; color: #ffb35c; text-shadow: 0 1px 3px rgba(0,0,0,0.85); }
.salvo-ov .drive b { font-size: 14px; letter-spacing: -0.12em; color: #ff8a2a; }
.salvo-ov .drive em { display: block; width: 46px; height: 3px; background: rgba(255,255,255,0.18); }
.salvo-ov .drive u { display: block; height: 100%; background: #ff9a3c; box-shadow: 0 0 6px rgba(255,140,40,0.9); }
`;

/** DRIVE: a small readout under the crosshair while it is on, draining with the time left. */
class SalvoOverlay implements PlayerOverlay {
  private readonly root = document.createElement('div');
  private readonly drive: HTMLElement;
  private readonly bar: HTMLElement;
  private shown = -1;
  private width = -1;

  constructor(ctx: LegendViewCtx) {
    if (!document.getElementById(STYLE_ID)) {
      const st = document.createElement('style');
      st.id = STYLE_ID;
      st.textContent = STYLE;
      document.head.appendChild(st);
    }
    this.root.className = 'salvo-ov';
    this.root.innerHTML = `<div class="drive"><b>&gt;&gt;</b><span>DRIVE</span><em><u></u></em></div>`;
    this.drive = this.root.querySelector('.drive') as HTMLElement;
    this.bar = this.root.querySelector('.drive u') as HTMLElement;
    ctx.hud.prepend(this.root);
  }

  update(_dt: number, ctx: LegendViewCtx) {
    const kit = ctx.me.kit instanceof SalvoKit ? ctx.me.kit : null;
    const left = kit && ctx.me.state === 'alive' ? kit.driveLeft : 0;
    const op = left > 0 ? Math.min(1, left / 0.25) : 0;
    const q = Math.round(op * 50) / 50;
    if (q !== this.shown) {
      this.shown = q;
      this.drive.style.opacity = String(q);
    }
    const w = Math.round((left / DRIVE.window) * 100);
    if (w !== this.width) {
      this.width = w;
      this.bar.style.width = `${w}%`;
    }
  }

  dispose() {
    this.root.remove();
    document.getElementById(STYLE_ID)?.remove();
  }
}

// ------------------------------------------------------------------ events

function onEvent(e: MatchEvent, ctx: LegendViewCtx) {
  const fx = peek<SalvoFx>(ctx.scene, FX_KEY);
  if (fx) fx.delay = fx.clock.delay(ctx);
  handle(e, ctx, fx);
  if (fx) fx.delay = 0;
}

function handle(e: MatchEvent, ctx: LegendViewCtx, fx: SalvoFx | undefined) {
  if (e.type === 'blast') {
    if (fx && e.owner?.legend === 'salvo') fx.explode(e.pos, ctx);
    return;
  }
  if (e.type === 'ability') {
    if (e.soldier.legend !== 'salvo' || e.slot === 'passive') return;
    const me = e.soldier === ctx.me;
    sfx.play('salvoLaunch', me ? { gain: 0.75 } : { at: e.soldier.eye, gain: 1.4 });
    return;
  }
  if (e.type !== 'kit' || e.soldier.legend !== 'salvo') return;
  const at = e.pos ?? e.soldier.mover.pos;
  const d = ctx.camera.position.distanceTo(at);
  if (e.name === 'smokePop') sfx.play('salvoSmokePop', { at, gain: carry(d, 0.9, 30) });
  else if (e.name === 'barrageMark') sfx.play('salvoMarker', { at, gain: carry(d, 0.7, 25) });
  else if (e.name === 'drive' && e.soldier === ctx.me) sfx.play('salvoDrive', { gain: 0.7 });
}

/** SALVO's visuals: smoke and barrage views, the kit view on its soldiers, the DRIVE readout, event cues. */
export const SALVO_VIEWS: LegendViews = {
  effects: {
    smoke: (e, ctx) => new SmokeView(e, ctx),
    barrage: (e, ctx) => new BarrageView(e, ctx),
  },
  kit: (s, ctx) => new SalvoKitView(s, ctx),
  overlay: (ctx) => new SalvoOverlay(ctx),
  onEvent,
};
