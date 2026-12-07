import {
  BoxGeometry,
  type BufferGeometry,
  CapsuleGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  type PerspectiveCamera,
  SphereGeometry,
  Vector3,
} from 'three';
import { lerp } from '../core/math';
import type { Soldier } from '../br/soldier';
import type { WeaponId } from '../sim/weapons/defs';
import { type GunParts, loadGun } from './gunAssets';
import { LegendBody, loadLegendAsset } from './legendBody';

/**
 * A soldier seen from outside. A legend with a model (public/assets/legends/<id>.glb) is drawn
 * with it: its clips chosen from the movement state and blended, the drawn gun held in front of
 * the chest and pitched with the view, both hands placed on its grips by a two-bone arm solver.
 * Until that file loads, and for any legend without one, an original light robot frame built
 * from primitives stands in, posed procedurally (walk and run cycles, crouch, slide, air,
 * skydive, the downed crawl).
 */

const geo = {
  torso: new BoxGeometry(0.4, 0.46, 0.24),
  chest: new BoxGeometry(0.34, 0.2, 0.06),
  pelvis: new BoxGeometry(0.32, 0.16, 0.2),
  head: new BoxGeometry(0.2, 0.24, 0.22),
  visor: new BoxGeometry(0.17, 0.05, 0.02),
  pack: new BoxGeometry(0.28, 0.32, 0.12),
  limb: new CapsuleGeometry(0.055, 0.3, 4, 8),
  limbThin: new CapsuleGeometry(0.045, 0.26, 4, 8),
  joint: new SphereGeometry(0.07, 10, 8),
  foot: new BoxGeometry(0.1, 0.07, 0.22),
};

const frameMat = new MeshStandardMaterial({ color: '#d9dde2', roughness: 0.45, metalness: 0.35 });
const darkMat = new MeshStandardMaterial({ color: '#2b3038', roughness: 0.6, metalness: 0.4 });
const visorCache = new Map<string, MeshStandardMaterial>();
const accentCache = new Map<string, MeshStandardMaterial>();

function visorMat(color: string) {
  let m = visorCache.get(color);
  if (!m) {
    m = new MeshStandardMaterial({ color: '#111', emissive: new Color(color), emissiveIntensity: 2.2 });
    visorCache.set(color, m);
  }
  return m;
}
function accentMat(color: string) {
  let m = accentCache.get(color);
  if (!m) {
    m = new MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.2 });
    accentCache.set(color, m);
  }
  return m;
}

function part(g: BufferGeometry, mat: MeshStandardMaterial, x = 0, y = 0, z = 0): Mesh {
  const m = new Mesh(g, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

/** A pivot group at a position, for posing a limb from its joint. */
function pivot(parent: Object3D, x: number, y: number, z: number): Group {
  const g = new Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

interface Leg {
  hip: Group;
  knee: Group;
}

const wA = new Vector3();
const wB = new Vector3();
const wC = new Vector3();
const wD = new Vector3();
/** Where the gun's grip sits from the middle of the shoulders, before the view pitch (m). */
const GUN_OFFSET = new Vector3(0.12, -0.2, -0.34);
/**
 * Beyond this distance, at a 70 degree field of view, the held gun is a few pixels long and is
 * not drawn (m). Scopes narrow the view and push it out.
 */
const GUN_LOD = 110;
/** Past this distance a legend draws as one vertex-colored mesh: about 30 px tall at 1080p (m). */
const BODY_LOD = 50;
const GUN_LOD_TAN = Math.tan((35 * Math.PI) / 180);

export class SoldierView {
  readonly root = new Group();
  private readonly body = new Group();
  private readonly hips: Group;
  private readonly spine: Group;
  private readonly head: Group;
  private readonly armR: Group;
  private readonly armL: Group;
  private readonly elbowR: Group;
  private readonly elbowL: Group;
  private readonly gunMount: Group;
  private readonly legs: [Leg, Leg];
  private phase = 0;
  private gunId: WeaponId | null = null;
  private gun: Object3D | null = null;
  private loading: WeaponId | null = null;
  private readonly pos = new Vector3();
  private lean = 0;
  private crouch = 0;
  private prone = 0;
  private dive = 0;
  /** Fades the body out after death. */
  private deadT = 0;
  /** Drawn as the far body: animated every other frame, hands left to the clip. */
  private far = false;
  private skipped = false;
  private animDt = 0;
  private gunParts: GunParts | null = null;
  /** The legend's own model once it has loaded, its tilt pivot (at the feet) and gun anchor. */
  private legend: LegendBody | null = null;
  private readonly legendPivot = new Group();
  private readonly legendGun = new Group();
  private disposed = false;

  constructor(
    readonly soldier: Soldier,
    accent: string,
  ) {
    this.root.add(this.body);
    this.hips = pivot(this.body, 0, 0.95, 0);
    this.hips.add(part(geo.pelvis, darkMat));
    this.spine = pivot(this.hips, 0, 0.08, 0);
    this.spine.add(part(geo.torso, frameMat, 0, 0.25, 0));
    this.spine.add(part(geo.chest, accentMat(accent), 0, 0.33, -0.13));
    this.spine.add(part(geo.pack, darkMat, 0, 0.26, 0.17));
    this.head = pivot(this.spine, 0, 0.56, 0);
    this.head.add(part(geo.head, frameMat, 0, 0.1, 0));
    this.head.add(part(geo.visor, visorMat(accent), 0, 0.13, -0.115));
    // Arms: shoulder pivots, upper arm hanging down the pivot's -Y, elbow, forearm.
    const arm = (side: number): [Group, Group] => {
      const sh = pivot(this.spine, side * 0.25, 0.44, 0);
      sh.add(part(geo.joint, darkMat));
      sh.add(part(geo.limb, frameMat, 0, -0.17, 0));
      const el = pivot(sh, 0, -0.34, 0);
      el.add(part(geo.limbThin, darkMat, 0, -0.15, 0));
      return [sh, el];
    };
    [this.armR, this.elbowR] = arm(1);
    [this.armL, this.elbowL] = arm(-1);
    this.gunMount = pivot(this.spine, 0.16, 0.36, -0.32);
    const leg = (side: number): Leg => {
      const hip = pivot(this.hips, side * 0.11, -0.04, 0);
      hip.add(part(geo.limb, frameMat, 0, -0.21, 0));
      const knee = pivot(hip, 0, -0.43, 0);
      knee.add(part(geo.joint, darkMat));
      knee.add(part(geo.limb, darkMat, 0, -0.2, 0));
      knee.add(part(geo.foot, darkMat, 0, -0.44, -0.05));
      return { hip, knee };
    };
    this.legs = [leg(1), leg(-1)];

    this.root.add(this.legendPivot);
    loadLegendAsset(soldier.legend).then((asset) => {
      if (!asset || this.disposed) return;
      this.legend = new LegendBody(asset);
      this.legendPivot.add(this.legend.root, this.legendGun);
      // The stand-in is never drawn again: out of the scene graph, it costs no matrix updates.
      this.body.removeFromParent();
      if (this.gun) this.legendGun.add(this.gun);
    });
  }

  /** The soldier used an ability: play its cast on the model (TETHER's grapple has its own). */
  cast(slot: 'tactical' | 'ultimate') {
    const L = this.legend;
    if (!L) return;
    const clip = slot === 'tactical' && L.has('grapple_fire') ? 'grapple_fire' : 'ability';
    if (L.has(clip)) L.cast(clip, this.soldier.mover.hSpeed());
  }

  private setGun(id: WeaponId | null) {
    if (id === this.gunId) return;
    this.gunId = id;
    if (this.gun) {
      this.gun.removeFromParent();
      this.gun = null;
      this.gunParts = null;
    }
    if (!id || this.loading === id) return;
    this.loading = id;
    loadGun(id, 'world').then((parts) => {
      this.loading = null;
      if (this.gunId !== id || this.disposed) return;
      this.gun = parts.root;
      this.gunParts = parts;
      this.gun.traverse((o) => ((o as Mesh).castShadow = true));
      (this.legend ? this.legendGun : this.gunMount).add(this.gun);
    });
  }

  /** Pose and place from the soldier's interpolated state; `cam` is the camera it is drawn with. */
  update(alpha: number, dt: number, show: boolean, cam?: PerspectiveCamera) {
    const s = this.soldier;
    const m = s.mover;
    const dead = s.state === 'dead';
    this.deadT = dead ? this.deadT + dt : 0;
    this.root.visible = show && s.state !== 'dropship' && this.deadT < 1.2;
    if (!this.root.visible) return;
    this.pos.lerpVectors(m.prevPos, m.pos, alpha);
    this.root.position.copy(this.pos);
    this.root.rotation.y = s.yaw;
    this.setGun(s.state === 'alive' && s.wc.active >= 0 ? (s.wc.slots[s.wc.active]?.def.id ?? null) : null);
    // Level of detail by apparent size: distances are for the default view and grow as the
    // view zooms in.
    if (cam) {
      const zoom = GUN_LOD_TAN / Math.tan((cam.fov * Math.PI) / 360);
      const d2 = this.pos.distanceToSquared(cam.position);
      if (this.gun) this.gun.visible = d2 < (GUN_LOD * zoom) ** 2;
      this.far = d2 > (BODY_LOD * zoom) ** 2;
      this.legend?.setFar(this.far);
    }
    if (this.legend) return this.poseLegend(this.legend, dt);

    const speed = m.hSpeed();
    const k = 1 - Math.exp(-10 * dt);
    const downed = s.state === 'downed' || dead;
    const sky = s.state === 'skydive';
    this.prone += ((downed ? 1 : 0) - this.prone) * k;
    this.dive += ((sky && !s.skydive.deployed ? 1 : 0) - this.dive) * k;
    this.crouch += ((m.crouched && !downed ? 1 : 0) - this.crouch) * k;
    const sliding = m.state === 'slide';
    this.lean += ((sliding ? -0.5 : 0) - this.lean) * k;

    // Gait: the cycle advances with ground speed; the stride grows with it.
    const grounded = m.onGround || downed;
    if (grounded) this.phase += dt * (downed ? speed * 3.2 : Math.min(14, 2.2 + speed * 1.45));
    const stride = grounded ? Math.min(0.85, speed * 0.14) * (sliding ? 0.1 : 1) : 0;
    const sw = Math.sin(this.phase);

    // Whole body: prone when downed, flat when diving, leaning back in a slide.
    const fall = dead ? Math.min(1, this.deadT * 3) : 0;
    this.body.rotation.x = -this.prone * 1.35 - this.dive * 1.25 + this.lean * 0.6 - fall * 0.2;
    this.body.position.y = -this.prone * 0.62 - this.crouch * 0.28 + this.dive * 0.6;
    this.hips.position.y = 0.95 - this.crouch * 0.1;
    this.spine.rotation.x = this.crouch * 0.25 + (sliding ? -0.2 : 0);
    // Head and gun follow the view pitch while standing.
    const aim = downed || sky ? 0 : s.pitch;
    this.head.rotation.x = aim * 0.6;
    this.gunMount.rotation.x = aim;

    // Legs.
    const [r, l] = this.legs;
    const bend = this.crouch * 0.9;
    // Limbs hang down -Y and the robot faces -Z: a positive X turn swings a limb forward, so
    // hips flex positive and knees bend negative.
    if (sky) {
      const spread = 0.35 + this.dive * 0.2;
      r.hip.rotation.set(0.25, 0, -spread);
      l.hip.rotation.set(0.25, 0, spread);
      r.knee.rotation.x = l.knee.rotation.x = -0.6;
    } else if (!grounded) {
      r.hip.rotation.set(0.6, 0, 0);
      l.hip.rotation.set(0.25, 0, 0);
      r.knee.rotation.x = -1.1;
      l.knee.rotation.x = -0.5;
    } else {
      r.hip.rotation.set(bend + sw * stride, 0, 0);
      l.hip.rotation.set(bend - sw * stride, 0, 0);
      r.knee.rotation.x = -bend * 1.6 - Math.max(0, -Math.cos(this.phase)) * stride * 1.4;
      l.knee.rotation.x = -bend * 1.6 - Math.max(0, Math.cos(this.phase)) * stride * 1.4;
    }

    // Arms: holding the gun forward when drawn, swinging otherwise.
    const holding = !!this.gun && !downed && !sky;
    if (holding) {
      this.armR.rotation.set(1.15 + aim, 0, 0.1);
      this.elbowR.rotation.set(0.55, 0, 0);
      this.armL.rotation.set(1.25 + aim, 0, -0.55);
      this.elbowL.rotation.set(0.75, 0, 0);
    } else if (sky) {
      this.armR.rotation.set(0.2, 0, 1.2);
      this.armL.rotation.set(0.2, 0, -1.2);
      this.elbowR.rotation.x = this.elbowL.rotation.x = 0.3;
    } else if (downed) {
      // Crawl: arms reach forward in turn.
      this.armR.rotation.set(2.4 + sw * 0.4, 0, 0.1);
      this.armL.rotation.set(2.4 - sw * 0.4, 0, -0.1);
      this.elbowR.rotation.x = this.elbowL.rotation.x = 0.4;
    } else {
      this.armR.rotation.set(-sw * stride * 0.8, 0, 0.08);
      this.armL.rotation.set(sw * stride * 0.8, 0, -0.08);
      this.elbowR.rotation.x = this.elbowL.rotation.x = 0.25 + stride * 0.4;
    }
    this.gunMount.visible = holding;
    // Slight bob.
    this.hips.position.y += grounded && !downed ? Math.abs(Math.cos(this.phase)) * stride * 0.05 : 0;
    this.body.position.y = lerp(this.body.position.y, this.body.position.y - fall * 0.3, 1);
  }

  /** Drive the legend model: clip from the movement state, body tilts, the gun and both hands. */
  private poseLegend(L: LegendBody, dt: number) {
    const s = this.soldier;
    const m = s.mover;
    const dead = s.state === 'dead';
    const downed = s.state === 'downed' || m.state === 'knocked';
    const sky = s.state === 'skydive';
    const k = 1 - Math.exp(-10 * dt);
    this.dive += ((sky && !s.skydive.deployed ? 1 : 0) - this.dive) * k;
    const mode = dead ? 'dead' : downed ? 'downed' : sky ? 'skydive' : m.state;
    // A far body is a few dozen pixels tall: it animates at half the frame rate.
    this.animDt += dt;
    this.skipped = this.far && !this.skipped;
    if (!this.skipped) {
      L.update(this.animDt, { mode, crouched: m.crouched, speed: m.hSpeed(), vy: m.vel.y });
      this.animDt = 0;
    }
    // Flat and head first in a dive; killed, it falls back onto the ground.
    const fall = dead ? Math.min(1, this.deadT * 2.6) : 0;
    this.legendPivot.rotation.x = -this.dive * 1.25 + fall * fall * 1.45;
    this.legendPivot.position.y = this.dive * 0.6;

    const holding = !!this.gun && !dead && !downed && !sky && m.state !== 'zipline' && m.state !== 'climb';
    this.legendGun.visible = holding;
    // Past the gun's own cutoff the hands stay where the clip puts them.
    if (!holding || !this.gunParts || !this.gun?.visible) return;
    const shR = L.bones.get('upperarm_R');
    const shL = L.bones.get('upperarm_L');
    if (!shR || !shL) return;
    // The gun hangs in front of the chest from the middle of the shoulders, pitched with the view.
    const mid = this.legendPivot.worldToLocal(shR.getWorldPosition(wA).add(shL.getWorldPosition(wB)).multiplyScalar(0.5));
    const aim = s.pitch;
    const c = Math.cos(aim);
    const sn = Math.sin(aim);
    const o = GUN_OFFSET;
    this.legendGun.position.set(mid.x + o.x, mid.y + o.y * c - o.z * sn, mid.z + o.y * sn + o.z * c);
    this.legendGun.rotation.set(aim, 0, 0);
    this.legendGun.updateMatrixWorld(true);
    // Hands onto the grips, elbows down and out.
    const gripR = this.gunParts.gripR.getWorldPosition(wB);
    const gripL = this.gunParts.gripL.getWorldPosition(wC);
    const poleR = this.legendPivot.localToWorld(wD.set(mid.x + 0.5, mid.y - 0.6, mid.z + 0.2));
    L.reach('R', gripR, poleR);
    const poleL = this.legendPivot.localToWorld(wD.set(mid.x - 0.5, mid.y - 0.7, mid.z - 0.05));
    L.reach('L', gripL, poleL);
  }

  dispose() {
    this.disposed = true;
    this.legend?.dispose();
    this.root.removeFromParent();
  }
}
