import {
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import type { Grapple } from '../sim/abilities/grapple';

const SEGMENTS = 32;
const UP = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,190,120,0.9)');
  grad.addColorStop(0.6, 'rgba(255,107,44,0.25)');
  grad.addColorStop(1, 'rgba(255,107,44,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

/**
 * Rope and claw for the grapple. The rope is a chain of thin cylinders from the hand to the
 * claw: it whips with a travelling wave while the hook flies, snaps straight with a short
 * shiver on attach, and sags while it reels back. Its radius grows with distance so it never
 * thins below about a pixel. The claw points along its flight, then bites into the surface.
 */
export class GrappleView {
  readonly root = new Group();
  private readonly rope: InstancedMesh;
  private readonly claw = new Group();
  private readonly flash: Sprite;
  private readonly pts = Array.from({ length: SEGMENTS + 1 }, () => new Vector3());
  private readonly m4 = new Matrix4();
  private readonly q = new Quaternion();
  private readonly v1 = new Vector3();
  private readonly v2 = new Vector3();
  private readonly v3 = new Vector3();
  private readonly end = new Vector3();
  private readonly side = new Vector3();
  private readonly scale = new Vector3();
  private flashT = 1;
  private shiverT = 1;
  private flyT = 0;
  private lastState = 'idle';

  constructor() {
    const ropeMat = new MeshStandardMaterial({ color: 0x2a2e34, roughness: 0.42, metalness: 0.75 });
    this.rope = new InstancedMesh(new CylinderGeometry(1, 1, 1, 6, 1, true), ropeMat, SEGMENTS);
    this.rope.frustumCulled = false;
    this.rope.castShadow = true;
    this.root.add(this.rope);

    // Claw: a steel body with three orange-tipped prongs, built along +Z.
    const steel = new MeshStandardMaterial({ color: 0x3b4048, roughness: 0.35, metalness: 0.85 });
    const accent = new MeshStandardMaterial({
      color: 0xff6b2c,
      roughness: 0.4,
      metalness: 0.3,
      emissive: 0xff6b2c,
      emissiveIntensity: 0.35,
    });
    const body = new Mesh(new CylinderGeometry(0.03, 0.04, 0.13, 8), steel);
    body.rotation.x = Math.PI / 2;
    this.claw.add(body);
    const collar = new Mesh(new CylinderGeometry(0.045, 0.045, 0.025, 8), accent);
    collar.rotation.x = Math.PI / 2;
    collar.position.z = -0.05;
    this.claw.add(collar);
    for (let i = 0; i < 3; i++) {
      const arm = new Group();
      arm.rotation.z = (i / 3) * Math.PI * 2;
      const prong = new Mesh(new BoxGeometry(0.016, 0.016, 0.1), steel);
      prong.position.set(0, 0.035, 0.09);
      prong.rotation.x = -0.55;
      const tip = new Mesh(new BoxGeometry(0.018, 0.018, 0.04), accent);
      tip.position.set(0, 0.075, 0.13);
      tip.rotation.x = 0.5;
      arm.add(prong, tip);
      this.claw.add(arm);
    }
    this.claw.traverse((o) => (o.castShadow = true));
    this.root.add(this.claw);

    this.flash = new Sprite(
      new SpriteMaterial({ map: glowTexture(), blending: AdditiveBlending, depthWrite: false, transparent: true }),
    );
    this.flash.visible = false;
    this.root.add(this.flash);
    this.root.visible = false;
  }

  /**
   * @param hand world position the rope leaves from (first person: just under the view)
   * @param cam camera position, for distance-based thickness
   * @param alpha render interpolation factor between the last two ticks
   */
  update(g: Grapple, hand: Vector3, cam: Vector3, alpha: number, dt: number) {
    if (g.state !== this.lastState) {
      if (g.state === 'firing') this.flyT = 0;
      if (g.state === 'attached') {
        this.flashT = 0;
        this.shiverT = 0;
      }
      this.lastState = g.state;
    }
    this.flyT += dt;
    this.flashT += dt;
    this.shiverT += dt;

    if (g.state === 'idle') {
      this.root.visible = false;
      return;
    }
    this.root.visible = true;

    // Rope end: interpolated hook head, or the anchor once it bit.
    if (g.state === 'attached') this.end.copy(g.anchor);
    else this.end.copy(g.prevHookPos).lerp(g.hookPos, alpha);

    const dir = this.v1.copy(this.end).sub(hand);
    const len = dir.length();
    if (len < 0.05) {
      this.root.visible = false;
      return;
    }
    dir.divideScalar(len);
    this.side.crossVectors(dir, UP);
    if (this.side.lengthSq() < 1e-4) this.side.set(1, 0, 0);
    this.side.normalize();
    const lift = this.v2.crossVectors(this.side, dir).normalize();

    // Shape: whip while flying, shiver after the bite, sag while reeling back.
    const whip = g.state === 'firing' ? 0.16 * Math.max(0, 1 - this.flyT / 0.45) : 0;
    const shiver = g.state === 'attached' ? 0.05 * Math.max(0, 1 - this.shiverT / 0.18) : 0;
    const sag = g.state === 'retracting' ? Math.min(0.6, len * 0.06) : 0;
    for (let i = 0; i <= SEGMENTS; i++) {
      const s = i / SEGMENTS;
      const env = Math.sin(Math.PI * s);
      const p = this.pts[i].copy(hand).addScaledVector(dir, len * s);
      if (whip > 0) p.addScaledVector(this.side, whip * env * Math.sin(Math.PI * 2 * (s * 2.5 - this.flyT * 7)));
      if (whip > 0) p.addScaledVector(lift, whip * 0.5 * env * Math.cos(Math.PI * 2 * (s * 1.5 - this.flyT * 5)));
      if (shiver > 0) p.addScaledVector(this.side, shiver * env * Math.sin(Math.PI * 2 * (s * 6 + this.shiverT * 40)));
      if (sag > 0) p.y -= sag * env;
    }

    for (let i = 0; i < SEGMENTS; i++) {
      const a = this.pts[i];
      const b = this.pts[i + 1];
      const seg = this.v3.copy(b).sub(a);
      const l = seg.length();
      const mid = seg.multiplyScalar(0.5).add(a);
      const r = Math.max(0.0045, mid.distanceTo(cam) * 0.0011);
      this.q.setFromUnitVectors(UP, l > 1e-6 ? this.v2.copy(b).sub(a).divideScalar(l) : UP);
      this.m4.compose(mid, this.q, this.scale.set(r, l, r));
      this.rope.setMatrixAt(i, this.m4);
    }
    this.rope.instanceMatrix.needsUpdate = true;

    // Claw: along the flight, into the surface once attached, trailing the rope on the way back.
    this.claw.position.copy(this.end);
    if (g.state === 'attached') this.q.setFromUnitVectors(Z, this.v3.copy(g.anchorNormal).negate());
    else if (g.state === 'firing') this.q.setFromUnitVectors(Z, g.hookDir);
    else this.q.setFromUnitVectors(Z, dir);
    this.claw.quaternion.copy(this.q);
    this.claw.scale.setScalar(Math.max(1, this.end.distanceTo(cam) / 12));

    // Bite flash.
    const ft = this.flashT / 0.2;
    this.flash.visible = ft < 1;
    if (this.flash.visible) {
      this.flash.position.copy(g.anchor).addScaledVector(g.anchorNormal, 0.05);
      const sz = (0.5 + ft * 0.9) * Math.max(1, this.end.distanceTo(cam) / 14);
      this.flash.scale.set(sz, sz, 1);
      this.flash.material.opacity = 1 - ft;
    }
  }
}
