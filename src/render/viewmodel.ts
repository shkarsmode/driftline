import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  DirectionalLight,
  Euler,
  Group,
  HemisphereLight,
  type Object3D,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import { clamp, DEG, lerp, saturate } from '../core/math';
import { verticalFovFrom43 } from '../core/settings';
import type { Mover } from '../sim/movement/mover';
import { fireInterval, type WeaponId } from '../sim/weapons/defs';
import type { WeaponController, WeaponEvent } from '../sim/weapons/weapon';
import { FpArms } from './fpArms';
import { type GunParts, loadGun } from './gunAssets';

/** Hip placement of the grip in camera space (meters) and the hip cant (degrees). */
interface VmPose {
  hip: [number, number, number];
  rot: [number, number, number];
  /**
   * Extra pull-back when aiming, on top of the eye relief the model's `sight` empty already
   * carries (that empty is the eye point behind the rear sight).
   */
  relief: number;
  /** Visual kick per shot: back (m), up (deg). */
  kick: [number, number];
}

const POSES: Record<WeaponId, VmPose> = {
  pike: { hip: [0.17, -0.19, -0.42], rot: [1.5, 3.5, -2], relief: 0.1, kick: [0.022, 1.6] },
  brute: { hip: [0.17, -0.19, -0.41], rot: [1.5, 3.5, -2], relief: 0.12, kick: [0.03, 2.4] },
  wasp: { hip: [0.16, -0.18, -0.4], rot: [1.5, 4, -3], relief: 0.11, kick: [0.018, 1.4] },
  verdict: { hip: [0.13, -0.14, -0.36], rot: [2, 4, -3], relief: 0.24, kick: [0.04, 9] },
  warden: { hip: [0.17, -0.225, -0.47], rot: [1.5, 3, -2], relief: 0.08, kick: [0.05, 5] },
  goliath: { hip: [0.18, -0.265, -0.52], rot: [1.5, 3, -2], relief: 0.08, kick: [0.075, 7] },
};

/** Viewmodel field of view on the 4:3 basis, independent of the world FOV slider. */
const VM_FOV43 = 72;

function flashTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,250,235,1)');
  grad.addColorStop(0.18, 'rgba(255,214,140,0.95)');
  grad.addColorStop(0.45, 'rgba(255,140,50,0.35)');
  grad.addColorStop(1, 'rgba(255,90,20,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  // Four uneven prongs.
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    const len = 40 + (i % 2) * 18;
    g.save();
    g.translate(64, 64);
    g.rotate(a);
    const pg = g.createLinearGradient(0, 0, len, 0);
    pg.addColorStop(0, 'rgba(255,230,170,0.9)');
    pg.addColorStop(1, 'rgba(255,120,40,0)');
    g.fillStyle = pg;
    g.beginPath();
    g.moveTo(0, -5);
    g.lineTo(len, 0);
    g.lineTo(0, 5);
    g.fill();
    g.restore();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = 'srgb';
  return t;
}

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
/** 0 -> 1 -> 0 envelope over [a, b] with soft edges. */
const window01 = (t: number, a: number, b: number, edge = 0.12) => saturate((t - a) / edge) * saturate((b - t) / edge);

/**
 * First-person weapon: placement, ADS alignment to the model's sight empty, sway, bob, sprint
 * and slide poses, recoil kick, draw / holster / reload / bolt animation of the model's parts,
 * and the muzzle flash. Drawn as a separate scene over the world with its own FOV so the gun
 * keeps its shape at any FOV setting; lights follow the world sun and dim in shade.
 */
export class Viewmodel {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(60, 1, 0.01, 20);
  private readonly holder = new Group();
  private readonly sun = new DirectionalLight(0xfff1dc, 2.6);
  private readonly hemi = new HemisphereLight(0xcfe3ff, 0x8a7d6a, 0.55);
  private current: { id: WeaponId; parts: GunParts; restMag: Vector3; restBolt: Vector3; restTrigger: Quaternion } | null = null;
  private wanted: WeaponId | null = null;
  private loadingId: WeaponId | null = null;
  private readonly flash: Sprite;
  private flashT = 0;
  private readonly sightPos = new Vector3();
  // Springs and phases.
  private swayYaw = 0;
  private swayPitch = 0;
  private swayYawV = 0;
  private swayPitchV = 0;
  private kickZ = 0;
  private kickZV = 0;
  private kickP = 0;
  private kickPV = 0;
  private kickR = 0;
  private kickRV = 0;
  private landY = 0;
  private landYV = 0;
  private bobPhase = 0;
  private bobAmp = 0;
  private slideK = 0;
  private boltAnim = { t: 0, dur: 0, active: false };
  private autoBolt = 0;
  private triggerT = 0;
  private shade = 1;
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly q = new Quaternion();
  private readonly tmp = new Vector3();
  private arms: FpArms | null = null;
  private armsId: string | null = null;
  visible = true;
  /** The grapple is out: the claw has left the arm's launcher. */
  grappleOut = false;

  constructor(environment: Scene['environment']) {
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.9;
    this.scene.add(this.camera);
    this.camera.add(this.holder);
    this.scene.add(this.sun, this.sun.target, this.hemi);
    const mat = new SpriteMaterial({
      map: flashTexture(),
      blending: AdditiveBlending,
      depthWrite: false,
      transparent: true,
      color: new Color(3, 2.6, 2.1),
    });
    this.flash = new Sprite(mat);
    this.flash.visible = false;
    this.flash.renderOrder = 10;
  }

  /** Show a weapon (loads its model on first use). */
  setWeapon(id: WeaponId | null) {
    this.wanted = id;
    if (!id) {
      if (this.current) this.holder.remove(this.current.parts.root);
      this.current = null;
      return;
    }
    if (this.current?.id === id || this.loadingId === id) return;
    this.loadingId = id;
    loadGun(id, 'fp').then((parts) => {
      if (this.loadingId === id) this.loadingId = null;
      if (this.wanted !== id) return;
      if (this.current) this.holder.remove(this.current.parts.root);
      parts.root.traverse((o) => {
        (o as any).castShadow = false;
        (o as any).receiveShadow = false;
        o.frustumCulled = false;
      });
      parts.root.updateMatrixWorld(true);
      // Sight empty relative to the root, for ADS alignment.
      parts.sight.getWorldPosition(this.sightPos);
      parts.root.worldToLocal(this.sightPos);
      if (this.flash.parent) this.flash.parent.remove(this.flash);
      parts.muzzle.add(this.flash);
      this.holder.add(parts.root);
      this.current = {
        id,
        parts,
        restMag: parts.mag?.position.clone() ?? new Vector3(),
        restBolt: parts.bolt?.position.clone() ?? new Vector3(),
        restTrigger: parts.trigger?.quaternion.clone() ?? new Quaternion(),
      };
    });
  }

  get muzzle(): Object3D | null {
    return this.current?.parts.muzzle ?? null;
  }

  /** The legend whose first-person arms hold the gun (none until its model has loaded). */
  setArms(id: string | null) {
    if (id === this.armsId) return;
    this.armsId = id;
    if (this.arms) this.holder.remove(this.arms.root);
    this.arms = null;
    if (!id) return;
    FpArms.load(id).then((arms) => {
      if (this.armsId !== id || !arms) return;
      this.arms = arms;
      this.holder.add(arms.root);
    });
  }

  /** Simulation events for the active weapon. */
  onEvent(e: WeaponEvent) {
    const pose = this.current ? POSES[this.current.id] : POSES.pike;
    if (e.type === 'fire') {
      const k = lerp(1, 0.45, e.ads);
      this.kickZV += pose.kick[0] * 26 * k;
      this.kickPV += pose.kick[1] * 26 * k;
      this.kickRV += (Math.random() * 2 - 1) * 70 * k;
      this.flashT = e.weapon.def.cls === 'sniper' ? 0.05 : 0.035;
      this.flash.material.rotation = Math.random() * Math.PI * 2;
      const s = e.weapon.def.cls === 'sniper' ? 0.36 : e.weapon.def.cls === 'pistol' ? 0.24 : 0.17;
      this.flash.scale.setScalar(s * (0.8 + Math.random() * 0.4));
      this.triggerT = 0.08;
      if (e.weapon.def.mode === 'auto') this.autoBolt = 1;
    } else if (e.type === 'bolt') {
      this.boltAnim = { t: 0, dur: e.time, active: true };
    } else if (e.type === 'draw' || e.type === 'reload') {
      this.boltAnim.active = false;
    }
  }

  /** A landing dip, scaled 0..1. */
  land(strength: number) {
    this.landYV -= 0.35 * clamp(strength, 0, 1);
  }

  update(
    dt: number,
    mainCam: PerspectiveCamera,
    wc: WeaponController,
    m: Mover,
    lookRateYaw: number,
    lookRatePitch: number,
    sunDir: Vector3,
    inShade: boolean,
  ) {
    const cam = this.camera;
    cam.position.copy(mainCam.position);
    cam.quaternion.copy(mainCam.quaternion);
    const zoom = wc.def ? lerp(VM_FOV43, Math.max(46, wc.def.zoomFov * 0.6 + 30), wc.ads) : VM_FOV43;
    const vfov = verticalFovFrom43(zoom);
    if (Math.abs(cam.fov - vfov) > 1e-3 || cam.aspect !== mainCam.aspect) {
      cam.fov = vfov;
      cam.aspect = mainCam.aspect;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
    this.sun.position.copy(cam.position).addScaledVector(sunDir, 10);
    this.sun.target.position.copy(cam.position);
    this.sun.target.updateMatrixWorld();
    this.shade += ((inShade ? 0.18 : 1) - this.shade) * (1 - Math.exp(-6 * dt));
    this.sun.intensity = 2.6 * this.shade;

    const cur = this.current;
    const show = this.visible && !!cur && wc.weapon?.def.id === cur.id;
    this.holder.visible = show;
    if (!cur || !show) return;
    const def = wc.def!;
    const pose = POSES[cur.id];
    const ads = easeInOut(wc.ads);
    // Scoped weapons hand over to the scope overlay at full zoom.
    if ((def.sight === 'scope4' || def.sight === 'scope6') && wc.ads > 0.94) this.holder.visible = false;

    // Springs, sub-stepped so long frames (background tabs, hitches) stay stable.
    const swayScale = lerp(1, 0.22, ads);
    const ty = clamp(-lookRateYaw * 0.018, -0.09, 0.09) * swayScale;
    const tp = clamp(-lookRatePitch * 0.014, -0.07, 0.07) * swayScale;
    let rest = Math.min(dt, 0.1);
    while (rest > 1e-6) {
      const h = Math.min(rest, 1 / 240);
      rest -= h;
      const spring = (x: number, v: number, w: number, zeta: number, target = 0): [number, number] => {
        v += (-w * w * (x - target) - 2 * zeta * w * v) * h;
        return [x + v * h, v];
      };
      [this.swayYaw, this.swayYawV] = spring(this.swayYaw, this.swayYawV, 13, 0.75, ty);
      [this.swayPitch, this.swayPitchV] = spring(this.swayPitch, this.swayPitchV, 13, 0.75, tp);
      [this.kickZ, this.kickZV] = spring(this.kickZ, this.kickZV, 24, 0.62);
      [this.kickP, this.kickPV] = spring(this.kickP, this.kickPV, 20, 0.6);
      [this.kickR, this.kickRV] = spring(this.kickR, this.kickRV, 18, 0.6);
      [this.landY, this.landYV] = spring(this.landY, this.landYV, 14, 0.55);
    }

    // Bob with ground speed, gone in the air and mostly gone in ADS.
    const hs = m.hSpeed();
    const grounded = m.onGround && m.state === 'ground';
    this.bobAmp += ((grounded ? saturate(hs / 7) : 0) - this.bobAmp) * (1 - Math.exp(-8 * dt));
    this.bobPhase += dt * (hs > 0.2 ? 2.2 + hs * 0.95 : 0);
    const bobK = this.bobAmp * lerp(1, 0.12, ads);
    this.slideK += ((m.state === 'slide' ? 1 : 0) - this.slideK) * (1 - Math.exp(-9 * dt));
    const sprint = easeInOut(wc.sprintPose) * (1 - ads);

    // Position: hip -> ADS (sight empty on the view axis), plus offsets.
    const hx = pose.hip[0];
    const hy = pose.hip[1];
    const hz = pose.hip[2];
    const ax = -this.sightPos.x;
    const ay = -this.sightPos.y;
    const az = -pose.relief - this.sightPos.z;
    let px = lerp(hx, ax, ads);
    let py = lerp(hy, ay, ads);
    let pz = lerp(hz, az, ads);
    let rx = lerp(pose.rot[0], 0, ads) * DEG;
    let ry = lerp(pose.rot[1], 0, ads) * DEG;
    let rz = lerp(pose.rot[2], 0, ads) * DEG;

    px += Math.sin(this.bobPhase) * 0.007 * bobK + this.swayYaw * -0.08;
    py += -Math.abs(Math.cos(this.bobPhase)) * 0.009 * bobK + this.landY * 0.05 + this.swayPitch * -0.06;
    py += -clamp(m.vel.y * 0.0025, -0.018, 0.018) * (1 - ads) * (m.onGround ? 0 : 1);
    rz += Math.sin(this.bobPhase) * 1.2 * DEG * bobK;

    // Sprint: gun angled down and across the body.
    px += -0.02 * sprint;
    py += -0.035 * sprint;
    pz += 0.03 * sprint;
    rx += -16 * DEG * sprint;
    ry += 30 * DEG * sprint;
    rz += 18 * DEG * sprint;
    // Slide: canted and dropped.
    rz += -9 * DEG * this.slideK * (1 - ads * 0.7);
    py += -0.012 * this.slideK * (1 - ads);

    // Recoil.
    pz += this.kickZ;
    rx += this.kickP * DEG;
    rz += this.kickR * DEG * 0.5;
    py += this.kickP * 0.0012;

    // Draw / holster: swing up from below or down out of view.
    if (wc.phase === 'draw' || wc.phase === 'holster') {
      const p = wc.phaseProgress;
      const d = wc.phase === 'draw' ? 1 - easeInOut(p) : easeInOut(p);
      rx += -55 * DEG * d;
      py += -0.16 * d;
      rz += 12 * DEG * d;
    }

    // Reload: tilt the gun, mag out, mag in, settle.
    let magDrop = 0;
    if (wc.phase === 'reload') {
      const t = wc.phaseProgress;
      const env = window01(t, 0.02, 0.98, 0.16);
      rz += 24 * DEG * env;
      rx += 8 * DEG * env;
      py += -0.03 * env;
      px += -0.025 * env;
      // Mag leaves between 15-35% and returns between 50-72%.
      if (t < 0.5) magDrop = easeInOut(saturate((t - 0.15) / 0.2));
      else magDrop = 1 - easeInOut(saturate((t - 0.5) / 0.22));
      // Seat the mag with a small jolt.
      const seat = window01(t, 0.7, 0.8, 0.04);
      py += 0.006 * seat;
    }

    // Bolt work (snipers): the bolt runs back and forward while the gun rolls toward the hand.
    let boltBack = 0;
    if (this.boltAnim.active) {
      this.boltAnim.t += dt;
      const k = this.boltAnim.t / Math.max(0.1, this.boltAnim.dur);
      if (k >= 1) this.boltAnim.active = false;
      else {
        const env = window01(k, 0.05, 0.95, 0.2);
        rz += 10 * DEG * env;
        rx += 4 * DEG * env;
        boltBack = window01(k, 0.25, 0.7, 0.12);
      }
    }
    this.autoBolt = Math.max(0, this.autoBolt - dt / Math.max(0.03, fireInterval(def) * 0.8));
    if (def.mode === 'auto') boltBack = Math.max(boltBack, this.autoBolt);

    const root = cur.parts.root;
    root.position.set(px, py, pz);
    this.euler.set(rx + this.swayPitch, ry + this.swayYaw, rz, 'YXZ');
    root.quaternion.setFromEuler(this.euler);
    this.arms?.update(cur.parts, this.grappleOut);

    // Parts.
    if (cur.parts.mag) {
      cur.parts.mag.position.copy(cur.restMag);
      cur.parts.mag.position.y -= 0.22 * magDrop;
      cur.parts.mag.position.z += 0.05 * magDrop;
      cur.parts.mag.visible = magDrop < 0.97;
    }
    if (cur.parts.bolt) {
      cur.parts.bolt.position.copy(cur.restBolt);
      cur.parts.bolt.position.z += (def.mode === 'auto' ? 0.03 : 0.075) * boltBack;
    }
    if (cur.parts.trigger) {
      this.triggerT = Math.max(0, this.triggerT - dt);
      this.q.setFromAxisAngle(this.tmp.set(1, 0, 0), (this.triggerT > 0 ? 14 : 0) * DEG);
      cur.parts.trigger.quaternion.copy(cur.restTrigger).multiply(this.q);
    }
    // Muzzle flash.
    this.flashT = Math.max(0, this.flashT - dt);
    this.flash.visible = this.flashT > 0 && this.holder.visible;
  }

  /**
   * World point that appears where the muzzle is drawn: the viewmodel uses its own FOV, so its
   * muzzle is re-projected through the world camera at the same view depth.
   */
  muzzleWorld(mainCam: PerspectiveCamera, out: Vector3): Vector3 | null {
    const mz = this.muzzle;
    if (!mz || !this.current) return null;
    return this.reproject(mz, mainCam, out);
  }

  /** World point where the grapple's rope leaves the arm's launcher, when the arms are drawn. */
  ropeWorld(mainCam: PerspectiveCamera, out: Vector3): Vector3 | null {
    const mz = this.arms?.muzzle;
    if (!mz || !this.holder.visible || !this.visible) return null;
    return this.reproject(mz, mainCam, out);
  }

  private reproject(mz: Object3D, mainCam: PerspectiveCamera, out: Vector3): Vector3 {
    mz.getWorldPosition(out);
    const view = out.clone().applyMatrix4(this.camera.matrixWorldInverse);
    const depth = Math.max(0.05, -view.z);
    out.project(this.camera);
    out.z = 0.5;
    out.unproject(mainCam);
    const dir = out.sub(mainCam.position).normalize();
    const fwd = this.tmp.set(0, 0, -1).applyQuaternion(mainCam.quaternion);
    const k = depth / Math.max(0.05, dir.dot(fwd));
    return out.copy(mainCam.position).addScaledVector(dir, k);
  }
}
