import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  Quaternion,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import type { SurfaceType } from '../sim/physics';
import type { Projectile } from '../sim/weapons/projectiles';

/**
 * Camera-facing streaks drawn in one instanced call: tracers and impact sparks. Each instance
 * is a segment (start, end) with a width and an HDR color; the head end is brightest.
 */
class StreakBatch {
  readonly mesh: Mesh;
  private readonly start: InstancedBufferAttribute;
  private readonly end: InstancedBufferAttribute;
  private readonly color: InstancedBufferAttribute;
  private readonly width: InstancedBufferAttribute;
  private readonly geo: InstancedBufferGeometry;
  count = 0;

  constructor(readonly max: number) {
    const geo = new InstancedBufferGeometry();
    // x: -1..1 across, y: 0 (tail) .. 1 (head).
    geo.setAttribute('position', new Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.start = new InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(DynamicDrawUsage);
    this.end = new InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(DynamicDrawUsage);
    this.color = new InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(DynamicDrawUsage);
    this.width = new InstancedBufferAttribute(new Float32Array(max), 1).setUsage(DynamicDrawUsage);
    geo.setAttribute('aStart', this.start);
    geo.setAttribute('aEnd', this.end);
    geo.setAttribute('aColor', this.color);
    geo.setAttribute('aWidth', this.width);
    geo.instanceCount = 0;
    this.geo = geo;
    const mat = new ShaderMaterial({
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
          // Keep a minimum on-screen width so distant tracers stay visible as thin lines.
          float dist = length(cameraPosition - p);
          float w = max(aWidth, dist * 0.0009);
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
          float along = pow(vUv.y, 1.6);
          float a = across * across * along * vColor.a;
          gl_FragColor = vec4(vColor.rgb * a, a);
        }`,
    });
    this.mesh = new Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  begin() {
    this.count = 0;
  }

  push(a: Vector3, b: Vector3, width: number, r: number, g: number, bl: number, alpha: number) {
    if (this.count >= this.max) return;
    const i = this.count++;
    this.start.setXYZ(i, a.x, a.y, a.z);
    this.end.setXYZ(i, b.x, b.y, b.z);
    this.color.setXYZW(i, r, g, bl, alpha);
    this.width.setX(i, width);
  }

  end_() {
    this.geo.instanceCount = this.count;
    for (const at of [this.start, this.end, this.color, this.width]) {
      at.needsUpdate = true;
      at.clearUpdateRanges();
      at.addUpdateRange(0, this.count * at.itemSize);
    }
  }
}

interface Spark {
  pos: Vector3;
  vel: Vector3;
  life: number;
  max: number;
  color: [number, number, number];
  width: number;
  drag: number;
  gravity: number;
}

interface Puff {
  sprite: Sprite;
  life: number;
  max: number;
  grow: number;
  vel: Vector3;
}

interface Tracer {
  id: number;
  p: Projectile;
  /** Visual offset from the eye to the muzzle at spawn; blends out over the first meters. */
  offset: Vector3;
  color: [number, number, number];
  width: number;
  /** Seconds the tracer stays after the projectile stops. */
  linger: number;
  lastPos: Vector3;
}

const SURFACE_DUST: Record<SurfaceType, number> = {
  concrete: 0xb9b4aa,
  metal: 0x8d9298,
  dirt: 0x8a7458,
  grass: 0x7d8a5a,
  wood: 0x9b7a55,
  rock: 0xa09a90,
  sand: 0xcab48a,
  glass: 0xd5e4ee,
};

function softDot(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,0.85)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.35)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new CanvasTexture(c);
  t.colorSpace = 'srgb';
  return t;
}

function holeTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  // Scorched ring, dark core, a few chips.
  const ring = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  ring.addColorStop(0, 'rgba(10,10,10,1)');
  ring.addColorStop(0.22, 'rgba(25,23,21,0.95)');
  ring.addColorStop(0.42, 'rgba(60,55,50,0.55)');
  ring.addColorStop(1, 'rgba(60,55,50,0)');
  g.fillStyle = ring;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = 'rgba(30,28,26,0.6)';
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + i;
    const r = 9 + (i % 3) * 4;
    g.beginPath();
    g.arc(32 + Math.cos(a) * r, 32 + Math.sin(a) * r, 1.4 + (i % 2), 0, Math.PI * 2);
    g.fill();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = 'srgb';
  return t;
}

const MAX_DECALS = 160;

/**
 * World-side weapon effects: tracers from the drawn muzzle along the real bullet path, impact
 * sparks and dust, bullet holes, and a short muzzle light that lights nearby walls.
 */
export class WeaponFx {
  readonly root = new Group();
  private readonly streaks = new StreakBatch(512);
  private readonly sparks: Spark[] = [];
  private readonly puffs: Puff[] = [];
  private readonly tracers: Tracer[] = [];
  private readonly decals: InstancedMesh;
  private decalNext = 0;
  private decalCount = 0;
  private readonly light = new PointLight(0xffb066, 0, 9, 2);
  private lightT = 0;
  private readonly dotTex = softDot();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly m4 = new Matrix4();
  private readonly q = new Quaternion();
  private readonly s = new Vector3();
  private readonly up = new Vector3(0, 0, 1);

  constructor() {
    this.root.add(this.streaks.mesh);
    // Kept in the scene at zero intensity so the light count (and shaders) never change.
    this.root.add(this.light);
    const decalMat = new MeshStandardMaterial({
      map: holeTexture(),
      transparent: true,
      depthWrite: false,
      roughness: 0.95,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.decals = new InstancedMesh(new PlaneGeometry(1, 1), decalMat, MAX_DECALS);
    this.decals.count = 0;
    this.decals.frustumCulled = false;
    this.decals.receiveShadow = true;
    this.root.add(this.decals);
  }

  /** A shot left the muzzle: flash light and a tracer that starts at the drawn muzzle. */
  shot(p: Projectile, muzzleWorld: Vector3 | null, eye: Vector3) {
    this.light.position.copy(muzzleWorld ?? eye);
    this.light.intensity = p.def.cls === 'sniper' ? 14 : 8;
    this.lightT = 0.045;
    if (!p.tracer) return;
    const offset = muzzleWorld ? muzzleWorld.clone().sub(eye) : new Vector3();
    const heavy = p.def.ammo === 'heavy' || p.def.cls === 'sniper';
    this.tracers.push({
      id: p.id,
      p,
      offset,
      color: p.def.cls === 'sniper' ? [7, 4.2, 2.2] : heavy ? [5.5, 3.6, 2] : [6, 4.6, 2.6],
      width: p.def.cls === 'sniper' ? 0.012 : 0.007,
      linger: 0.06,
      lastPos: p.pos.clone(),
    });
  }

  /** Bullet impact on the level. */
  /** Sparks, and on a solid surface a dust puff and a bullet hole (an energy barrier gets sparks only). */
  impact(point: Vector3, normal: Vector3, surface: SurfaceType, dir: Vector3, big = false, solid = true) {
    const metal = surface === 'metal';
    const n = metal ? 9 : 5;
    for (let i = 0; i < n; i++) {
      const v = new Vector3().copy(dir).reflect(normal).multiplyScalar(0.45);
      v.add(normal.clone().multiplyScalar(0.6));
      v.x += (Math.random() - 0.5) * 1.1;
      v.y += (Math.random() - 0.3) * 1.1;
      v.z += (Math.random() - 0.5) * 1.1;
      v.normalize().multiplyScalar((metal ? 7 : 4) * (0.5 + Math.random()));
      this.sparks.push({
        pos: point.clone().addScaledVector(normal, 0.01),
        vel: v,
        life: 0,
        max: (metal ? 0.32 : 0.18) * (0.6 + Math.random() * 0.8),
        color: metal ? [6, 3.4, 1.2] : [2.4, 2.0, 1.6],
        width: 0.006,
        drag: 2.5,
        gravity: 9.8,
      });
    }
    if (!solid) return;
    this.puff(point, normal, SURFACE_DUST[surface] ?? 0xb0aba2, big ? 0.55 : 0.32);
    this.decal(point, normal, big ? 0.075 : 0.05);
  }

  /** Hit on a character: sparks in the shield color, or hot sparks on bare armor. */
  hitTarget(point: Vector3, dir: Vector3, color: Color, crit: boolean) {
    const n = crit ? 12 : 7;
    for (let i = 0; i < n; i++) {
      const v = dir.clone().multiplyScalar(-2.5);
      v.x += (Math.random() - 0.5) * 5;
      v.y += (Math.random() - 0.2) * 5;
      v.z += (Math.random() - 0.5) * 5;
      this.sparks.push({
        pos: point.clone(),
        vel: v,
        life: 0,
        max: 0.16 + Math.random() * 0.14,
        color: [color.r * 5, color.g * 5, color.b * 5],
        width: crit ? 0.008 : 0.006,
        drag: 4,
        gravity: 4,
      });
    }
  }

  private puff(point: Vector3, normal: Vector3, color: number, size: number) {
    let pf = this.puffs.find((x) => x.life >= x.max);
    if (!pf) {
      const sprite = new Sprite(new SpriteMaterial({ map: this.dotTex, transparent: true, depthWrite: false }));
      this.root.add(sprite);
      pf = { sprite, life: 0, max: 0, grow: 0, vel: new Vector3() };
      this.puffs.push(pf);
    }
    pf.sprite.material.color.setHex(color);
    pf.sprite.position.copy(point).addScaledVector(normal, 0.08);
    pf.sprite.scale.setScalar(size * 0.4);
    pf.sprite.material.rotation = Math.random() * Math.PI * 2;
    pf.sprite.visible = true;
    pf.life = 0;
    pf.max = 0.55 + Math.random() * 0.25;
    pf.grow = size;
    pf.vel
      .copy(normal)
      .multiplyScalar(0.6)
      .add(new Vector3(0, 0.25, 0));
  }

  private decal(point: Vector3, normal: Vector3, size: number) {
    this.q.setFromUnitVectors(this.up, normal);
    const spin = new Quaternion().setFromAxisAngle(this.up, Math.random() * Math.PI * 2);
    this.q.multiply(spin);
    this.s.setScalar(size * (0.8 + Math.random() * 0.4));
    this.m4.compose(this.a.copy(point).addScaledVector(normal, 0.004), this.q, this.s);
    this.decals.setMatrixAt(this.decalNext, this.m4);
    this.decalNext = (this.decalNext + 1) % MAX_DECALS;
    this.decalCount = Math.min(MAX_DECALS, this.decalCount + 1);
    this.decals.count = this.decalCount;
    this.decals.instanceMatrix.needsUpdate = true;
  }

  clearDecals() {
    this.decalCount = 0;
    this.decalNext = 0;
    this.decals.count = 0;
  }

  /** Per rendered frame. `alpha` interpolates projectile positions between ticks. */
  update(dt: number, alpha: number) {
    this.lightT -= dt;
    if (this.lightT <= 0) this.light.intensity = 0;

    this.streaks.begin();
    // Tracers: a streak behind the bullet's interpolated position, converging from the muzzle.
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      const p = t.p;
      const alive = p.alive && p.id === t.id;
      if (alive) t.lastPos.lerpVectors(p.prev, p.pos, alpha);
      else {
        t.linger -= dt;
        if (t.linger <= 0) {
          this.tracers.splice(i, 1);
          continue;
        }
      }
      const travelled = Math.max(0, t.lastPos.distanceTo(p.origin));
      const k = Math.max(0, 1 - travelled / 12);
      const head = this.a.copy(t.lastPos).addScaledVector(t.offset, k);
      const tailLen = Math.min(travelled, p.def.speed * 0.012);
      const dirv = this.b.copy(p.vel).normalize();
      const tail = this.s.copy(head).addScaledVector(dirv, -tailLen);
      // Pull the tail toward the muzzle on the first frames so the streak leaves the gun.
      if (travelled < tailLen + 0.5) tail.copy(p.origin).add(t.offset);
      const fade = alive ? 1 : Math.max(0, t.linger / 0.06);
      this.streaks.push(tail, head, t.width, t.color[0], t.color[1], t.color[2], fade);
    }
    // Sparks.
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life += dt;
      if (s.life >= s.max) {
        this.sparks.splice(i, 1);
        continue;
      }
      s.vel.y -= s.gravity * dt;
      s.vel.multiplyScalar(Math.exp(-s.drag * dt));
      s.pos.addScaledVector(s.vel, dt);
      const k = 1 - s.life / s.max;
      this.a.copy(s.pos).addScaledVector(s.vel, -0.025);
      this.streaks.push(this.a, s.pos, s.width, s.color[0], s.color[1], s.color[2], k);
    }
    this.streaks.end_();
    // Dust.
    for (const pf of this.puffs) {
      if (pf.life >= pf.max) continue;
      pf.life += dt;
      const k = pf.life / pf.max;
      if (k >= 1) {
        pf.sprite.visible = false;
        continue;
      }
      pf.sprite.position.addScaledVector(pf.vel, dt);
      pf.sprite.scale.setScalar(pf.grow * (0.4 + 0.9 * Math.sqrt(k)));
      pf.sprite.material.opacity = 0.55 * (1 - k) * (1 - k);
    }
  }
}
