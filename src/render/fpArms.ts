import { Group, Matrix4, type Object3D, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GunParts } from './gunAssets';

/**
 * A legend's first-person arms (tools/blender/legends: `<id>_fp_arms.glb` and its `.json`):
 * rigid upper arm, forearm and hand per side, exported in camera space holding a rifle. Every
 * frame the hands are put on the gun (the right hand's grip point on the `grip_r` empty, the
 * left hand's support point on `grip_l`, each turned as in the exported layout relative to the
 * gun) and a two-bone solve from the fixed shoulders places the upper arm and forearm, with the
 * elbows bending toward where the layout has them.
 */

interface NodeTRS {
  translation: [number, number, number];
  rotation: [number, number, number, number];
}

interface ArmsMeta {
  lengths: { upperarm: number; forearm: number; hand: number };
  hand_R: { grip_point: [number, number, number] };
  hand_L: { support_point: [number, number, number] };
  default_layout: { nodes: Record<string, NodeTRS> };
}

interface Side {
  upper: Object3D;
  fore: Object3D;
  hand: Object3D;
  shoulder: Vector3;
  /** Where the layout has the elbow: the bend leans toward it. */
  pole: Vector3;
  /** The hand's turn relative to the gun. */
  handRot: Quaternion;
  /** Grip (right) or support (left) point in hand space. */
  point: Vector3;
}

const cache = new Map<string, Promise<FpArms | null>>();

const _m = new Matrix4();
const _rel = new Matrix4();
const _gp = new Vector3();
const _gq = new Quaternion();
const _gs = new Vector3();
const _q = new Quaternion();
const _w = new Vector3();
const _d = new Vector3();
const _b = new Vector3();
const _e = new Vector3();
const _x = new Vector3();
const _y = new Vector3();
const _z = new Vector3();
const _basis = new Matrix4();

export class FpArms {
  readonly root = new Group();
  /** The grapple's claw on the right forearm's launcher (TETHER), hidden while it is out. */
  readonly claw: Object3D | null;
  /** The launcher's barrel mouth, where the grapple's rope leaves the arm. */
  readonly muzzle: Object3D | null;
  private readonly sides: Side[];
  private readonly upperLen: number;
  private readonly foreLen: number;
  /**
   * Turn of the left hand about the barrel (radians, positive turns the palm up): the layout
   * holds a vertical foregrip, the guns' `grip_l` is the underside of a handguard, so the hand
   * clamps it from the side.
   */
  supportRoll = 0.9;
  private readonly roll = new Quaternion();

  /** Load (once per legend) a legend's arms, or null when it has none. */
  static load(id: string): Promise<FpArms | null> {
    let p = cache.get(id);
    if (!p) {
      const base = `${import.meta.env.BASE_URL}assets/legends/${id}_fp_arms`;
      p = Promise.all([new GLTFLoader().loadAsync(`${base}.glb`), fetch(`${base}.json`).then((r) => r.json())])
        .then(([g, meta]) => new FpArms(g.scene, meta as ArmsMeta))
        .catch(() => null);
      cache.set(id, p);
    }
    return p;
  }

  private constructor(scene: Object3D, meta: ArmsMeta) {
    const get = (name: string) => scene.getObjectByName(name) ?? null;
    const nodes = meta.default_layout.nodes;
    const side = (s: 'L' | 'R', point: [number, number, number]): Side => {
      const upper = get(`upperarm_${s}`)!;
      const fore = get(`forearm_${s}`)!;
      const hand = get(`hand_${s}`)!;
      const t = (n: string) => new Vector3().fromArray(nodes[n].translation);
      return {
        upper,
        fore,
        hand,
        shoulder: t(`upperarm_${s}`),
        pole: t(`forearm_${s}`),
        // The layout holds a rifle pointing straight down -Z: its hand turns are relative to the gun.
        handRot: new Quaternion().fromArray(nodes[`hand_${s}`].rotation),
        point: new Vector3().fromArray(point),
      };
    };
    this.sides = [side('R', meta.hand_R.grip_point), side('L', meta.hand_L.support_point)];
    this.upperLen = meta.lengths.upperarm;
    this.foreLen = meta.lengths.forearm;
    // Segments sit flat under one root in camera space; the launcher stays on its forearm.
    for (const s of this.sides) this.root.add(s.upper, s.fore, s.hand);
    this.claw = get('claw_R');
    this.muzzle = get('muzzle_R');
    this.root.traverse((o) => {
      (o as any).castShadow = false;
      (o as any).receiveShadow = false;
      o.frustumCulled = false;
    });
  }

  /**
   * Put the hands on a gun whose root sits in the same space as this root (the viewmodel's
   * holder) and solve the arms.
   */
  update(gun: GunParts, clawOut: boolean) {
    if (this.claw) this.claw.visible = !clawOut;
    const root = gun.root;
    root.updateMatrix();
    root.matrix.decompose(_gp, _gq, _gs);
    this.solve(this.sides[0], gun.gripR, root, _gq);
    this.roll.setFromAxisAngle(_e.set(0, 0, 1), this.supportRoll);
    this.solve(this.sides[1], gun.gripL, root, _gq.multiply(this.roll));
  }

  private solve(s: Side, grip: Object3D, root: Object3D, gunRot: Quaternion) {
    // The grip in root-parent space: the root's matrix times the grip's chain under it.
    _rel.identity();
    for (let o: Object3D | null = grip; o && o !== root; o = o.parent) {
      o.updateMatrix();
      _rel.premultiply(o.matrix);
    }
    _m.multiplyMatrices(root.matrix, _rel);
    _w.setFromMatrixPosition(_m);
    // Hand: turned with the gun, its grip point on the grip.
    _q.multiplyQuaternions(gunRot, s.handRot);
    s.hand.quaternion.copy(_q);
    s.hand.position.copy(_w).sub(_e.copy(s.point).applyQuaternion(_q));
    const wrist = s.hand.position;

    // Two bones from the shoulder to the wrist, bending toward the layout's elbow.
    const a = this.upperLen;
    const b = this.foreLen;
    _d.subVectors(wrist, s.shoulder);
    const dist = Math.min(Math.max(_d.length(), Math.abs(a - b) + 1e-3), a + b - 1e-3);
    _d.normalize();
    _b.subVectors(s.pole, s.shoulder);
    _b.addScaledVector(_d, -_b.dot(_d));
    if (_b.lengthSq() < 1e-8) _b.set(0, -1, 0).addScaledVector(_d, -_d.y);
    _b.normalize();
    const cosA = (a * a + dist * dist - b * b) / (2 * a * dist);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    const elbow = _e
      .copy(s.shoulder)
      .addScaledVector(_d, a * cosA)
      .addScaledVector(_b, a * sinA);

    // Upper arm: +Y to the elbow, +Z toward the side the forearm folds to, +X the hinge.
    _y.subVectors(elbow, s.shoulder).normalize();
    _z.subVectors(wrist, elbow);
    _z.addScaledVector(_y, -_z.dot(_y));
    if (_z.lengthSq() < 1e-8) _z.copy(_b).negate();
    _z.normalize();
    _x.crossVectors(_y, _z);
    _basis.makeBasis(_x, _y, _z);
    s.upper.position.copy(s.shoulder);
    s.upper.quaternion.setFromRotationMatrix(_basis);
    // Forearm: +Y to the wrist about the same hinge.
    _y.subVectors(wrist, elbow).normalize();
    _z.crossVectors(_x, _y);
    _basis.makeBasis(_x, _y, _z);
    s.fore.position.copy(elbow);
    s.fore.quaternion.setFromRotationMatrix(_basis);
  }
}
