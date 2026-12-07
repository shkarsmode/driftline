import {
  AnimationClip,
  type BufferGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Group,
  type KeyframeTrack,
  type Material,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  Quaternion,
  QuaternionKeyframeTrack,
  SphereGeometry,
  TorusGeometry,
  VectorKeyframeTrack,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { clone as cloneRig } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { LEGENDS, type LegendId } from '../legends/roster';

/**
 * Legend models for the menus. A legend with a file at public/assets/legends/<id>.glb (from
 * tools/blender/legends) loads it with its clips; every other legend gets the stand-in robot
 * the match draws (the SoldierView frame), finished for close-ups, tinted with the legend's
 * colors, with a small piece of its kit and three procedural clips (idle, walk, run in place).
 *
 * Either way the root stands with its feet at y = 0, faces +Z, is about 1.8 to 2 m tall and is
 * a fresh copy, so several views can show the same legend at once.
 */
export interface LegendModel {
  root: Object3D;
  clips: AnimationClip[];
  /** 'glb' when the model came from the file, 'robot' for the stand-in. */
  source: 'glb' | 'robot';
}

const BASE = import.meta.env.BASE_URL ?? '/';
const loader = new GLTFLoader();
const templates = new Map<LegendId, Promise<{ scene: Object3D; clips: AnimationClip[] } | null>>();

/**
 * Does the file exist? The dev server answers unknown paths with index.html for requests that
 * accept HTML, so ask for a binary type and reject an HTML answer as well.
 */
async function glbExists(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD', cache: 'no-cache', headers: { Accept: 'model/gltf-binary' } });
    if (!res.ok) return false;
    return !(res.headers.get('content-type') ?? '').includes('text/html');
  } catch {
    return false;
  }
}

function template(id: LegendId) {
  let p = templates.get(id);
  if (!p) {
    p = (async () => {
      const url = `${BASE}assets/legends/${id}.glb`;
      if (!(await glbExists(url))) return null;
      const gltf = await loader.loadAsync(url);
      return { scene: gltf.scene, clips: gltf.animations };
    })().catch((err) => {
      console.warn(`[legends] ${id}.glb did not load, showing the stand-in robot`, err);
      return null;
    });
    templates.set(id, p);
  }
  return p;
}

/** Load a legend's model: the GLB when there is one, the tinted stand-in robot otherwise. */
export async function loadLegendModel(id: LegendId): Promise<LegendModel> {
  const tpl = await template(id);
  if (!tpl) return buildRobot(id);
  const inner = cloneRig(tpl.scene);
  inner.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.receiveShadow = true;
    // Skinned parts move away from their bind-pose bounds while animating.
    if ((m as any).isSkinnedMesh) m.frustumCulled = false;
  });
  const root = new Group();
  root.name = `legend-${id}`;
  root.add(inner);
  return { root, clips: tpl.clips, source: 'glb' };
}

/** The clip a lobby should loop: 'idle' itself, else any standing idle, else nothing. */
export function idleClip(clips: AnimationClip[]): AnimationClip | null {
  const lower = (c: AnimationClip) => c.name.toLowerCase();
  return (
    clips.find((c) => lower(c) === 'idle') ??
    clips.find((c) => lower(c).includes('idle') && !lower(c).includes('crouch')) ??
    clips.find((c) => lower(c).includes('idle')) ??
    null
  );
}

// ------------------------------------------------------------------ stand-in robot

const geo = {
  torso: new RoundedBoxGeometry(0.4, 0.46, 0.24, 3, 0.04),
  chest: new RoundedBoxGeometry(0.34, 0.2, 0.06, 2, 0.02),
  pelvis: new RoundedBoxGeometry(0.32, 0.16, 0.2, 2, 0.035),
  head: new RoundedBoxGeometry(0.2, 0.24, 0.22, 3, 0.045),
  visor: new RoundedBoxGeometry(0.17, 0.05, 0.02, 2, 0.008),
  pack: new RoundedBoxGeometry(0.28, 0.32, 0.12, 2, 0.03),
  limb: new CapsuleGeometry(0.055, 0.3, 6, 16),
  limbThin: new CapsuleGeometry(0.045, 0.26, 6, 16),
  joint: new SphereGeometry(0.07, 20, 14),
  foot: new RoundedBoxGeometry(0.1, 0.07, 0.22, 2, 0.022),
};

interface RobotMats {
  frame: Material;
  dark: Material;
  accent: Material;
  deep: Material;
  visor: Material;
  glow: Material;
  steel: Material;
}

const matCache = new Map<LegendId, RobotMats>();

function robotMats(id: LegendId): RobotMats {
  let m = matCache.get(id);
  if (!m) {
    const L = LEGENDS[id];
    const tint = new Color('#e6e9ec').lerp(new Color(L.color), 0.08);
    m = {
      frame: new MeshStandardMaterial({ color: tint, roughness: 0.42, metalness: 0.22 }),
      dark: new MeshStandardMaterial({ color: '#262b33', roughness: 0.55, metalness: 0.45 }),
      accent: new MeshStandardMaterial({ color: L.color, roughness: 0.45, metalness: 0.12 }),
      deep: new MeshStandardMaterial({ color: L.deep, roughness: 0.62, metalness: 0.1, side: DoubleSide }),
      visor: new MeshStandardMaterial({ color: '#0b0d10', roughness: 0.2, emissive: L.color, emissiveIntensity: 2.2 }),
      glow: new MeshStandardMaterial({ color: '#0b0d10', emissive: L.color, emissiveIntensity: 3 }),
      steel: new MeshStandardMaterial({ color: '#8a9099', roughness: 0.3, metalness: 1 }),
    };
    matCache.set(id, m);
  }
  return m;
}

function part(parent: Object3D, g: BufferGeometry, mat: Material, x = 0, y = 0, z = 0): Mesh {
  const m = new Mesh(g, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function pivot(parent: Object3D, name: string, x: number, y: number, z: number): Group {
  const g = new Group();
  g.name = name;
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

interface Rig {
  hips: Group;
  spine: Group;
  head: Group;
  armR: Group;
  armL: Group;
  elbowR: Group;
  elbowL: Group;
  legR: Group;
  legL: Group;
  kneeR: Group;
  kneeL: Group;
}

/**
 * The SoldierView frame: same parts and joints, built facing -Z like the match robot. The
 * wrapper turns it around to face +Z. Joint names are unique so clips can address them.
 */
function buildRobot(id: LegendId): LegendModel {
  const mats = robotMats(id);
  const root = new Group();
  root.name = `legend-${id}`;
  const body = new Group();
  body.name = 'robot';
  body.rotation.y = Math.PI;
  root.add(body);

  const hips = pivot(body, 'hips', 0, 0.95, 0);
  part(hips, geo.pelvis, mats.dark);
  const spine = pivot(hips, 'spine', 0, 0.08, 0);
  part(spine, geo.torso, mats.frame, 0, 0.25, 0);
  part(spine, geo.chest, mats.accent, 0, 0.33, -0.13);
  part(spine, geo.pack, mats.dark, 0, 0.26, 0.17);
  const head = pivot(spine, 'head', 0, 0.56, 0);
  part(head, geo.head, mats.frame, 0, 0.1, 0);
  part(head, geo.visor, mats.visor, 0, 0.13, -0.115);
  const arm = (side: number, tag: string): [Group, Group] => {
    const sh = pivot(spine, `arm_${tag}`, side * 0.25, 0.44, 0);
    part(sh, geo.joint, mats.dark);
    part(sh, geo.limb, mats.frame, 0, -0.17, 0);
    const el = pivot(sh, `elbow_${tag}`, 0, -0.34, 0);
    part(el, geo.limbThin, mats.dark, 0, -0.15, 0);
    return [sh, el];
  };
  const [armR, elbowR] = arm(1, 'R');
  const [armL, elbowL] = arm(-1, 'L');
  const leg = (side: number, tag: string): [Group, Group] => {
    const hip = pivot(hips, `leg_${tag}`, side * 0.11, -0.04, 0);
    part(hip, geo.limb, mats.frame, 0, -0.21, 0);
    const knee = pivot(hip, `knee_${tag}`, 0, -0.43, 0);
    part(knee, geo.joint, mats.dark);
    part(knee, geo.limb, mats.dark, 0, -0.2, 0);
    part(knee, geo.foot, mats.dark, 0, -0.44, -0.05);
    return [hip, knee];
  };
  const [legR, kneeR] = leg(1, 'R');
  const [legL, kneeL] = leg(-1, 'L');
  const rig: Rig = { hips, spine, head, armR, armL, elbowR, elbowL, legR, legL, kneeR, kneeL };
  addKit(id, rig, mats);
  applyPose(rig, idlePose(0));
  return { root, clips: robotClips(), source: 'robot' };
}

/** A recognizable piece of each legend's kit on the stand-in (front is -Z, right is +X here). */
function addKit(id: LegendId, r: Rig, m: RobotMats) {
  if (id === 'tether') {
    // Cable spool between the shoulder blades and a hook launcher on the right forearm.
    const spool = new Group();
    spool.position.set(0, 0.3, 0.25);
    r.spine.add(spool);
    part(spool, new CylinderGeometry(0.11, 0.11, 0.07, 28), m.dark).rotation.x = Math.PI / 2;
    part(spool, new TorusGeometry(0.1, 0.018, 10, 32), m.accent);
    part(r.elbowR, new RoundedBoxGeometry(0.085, 0.2, 0.09, 2, 0.02), m.accent, 0.035, -0.17, -0.02);
    const claw = part(r.elbowR, new ConeGeometry(0.035, 0.08, 12), m.steel, 0.035, -0.3, -0.02);
    claw.rotation.x = Math.PI;
  } else if (id === 'veil') {
    // A hood over the helmet, a scarf and a long tabard front and back.
    // Open at the front (phi 3/2 pi is -Z) so the visor shows.
    const hood = part(
      r.head,
      new SphereGeometry(0.17, 28, 14, -0.61, Math.PI * 2 - 1.92, 0, Math.PI * 0.58),
      m.deep,
      0,
      0.1,
      0.012,
    );
    hood.scale.set(1, 1.08, 1.08);
    part(r.spine, new TorusGeometry(0.13, 0.035, 10, 28), m.accent, 0, 0.52, 0).rotation.x = Math.PI / 2;
    const tab = new RoundedBoxGeometry(0.22, 0.42, 0.02, 2, 0.008);
    part(r.hips, tab, m.deep, 0, -0.22, -0.115);
    part(r.hips, tab, m.deep, 0, -0.22, 0.115);
  } else if (id === 'salvo') {
    // A launcher tube over the right shoulder and canisters on the belt.
    const mount = new Group();
    mount.position.set(0.24, 0.6, 0.04);
    r.spine.add(mount);
    part(mount, new RoundedBoxGeometry(0.14, 0.12, 0.3, 2, 0.025), m.dark);
    const tube = part(mount, new CylinderGeometry(0.065, 0.065, 0.56, 20), m.accent, 0, 0.1, -0.04);
    tube.rotation.x = Math.PI / 2;
    part(mount, new TorusGeometry(0.066, 0.012, 8, 22), m.dark, 0, 0.1, -0.32);
    for (const x of [-0.1, 0, 0.1]) part(r.hips, new CylinderGeometry(0.03, 0.03, 0.1, 12), m.accent, x, -0.02, -0.12);
  } else if (id === 'bastion') {
    // An arm shield on the left forearm and heavy pauldrons.
    part(r.elbowL, new RoundedBoxGeometry(0.04, 0.46, 0.32, 2, 0.015), m.accent, -0.075, -0.17, 0);
    part(r.elbowL, new RoundedBoxGeometry(0.045, 0.3, 0.08, 2, 0.01), m.deep, -0.08, -0.17, 0);
    for (const s of [1, -1]) part(r.spine, new RoundedBoxGeometry(0.2, 0.1, 0.26, 2, 0.03), m.accent, s * 0.27, 0.5, 0);
    part(r.spine, new RoundedBoxGeometry(0.32, 0.12, 0.1, 2, 0.02), m.glow, 0, 0.44, 0.24);
  } else {
    // A wrist scanner on the left forearm and an antenna on the pack.
    part(r.elbowL, new RoundedBoxGeometry(0.075, 0.13, 0.09, 2, 0.015), m.dark, 0, -0.2, -0.035);
    part(r.elbowL, new RoundedBoxGeometry(0.01, 0.09, 0.065, 1, 0.003), m.glow, -0.04, -0.2, -0.035);
    part(r.spine, new CylinderGeometry(0.008, 0.008, 0.42, 8), m.steel, 0.1, 0.62, 0.2);
    part(r.spine, new SphereGeometry(0.022, 12, 8), m.glow, 0.1, 0.84, 0.2);
    const lens = part(r.head, new CylinderGeometry(0.03, 0.03, 0.03, 16), m.accent, 0.07, 0.13, -0.125);
    lens.rotation.x = Math.PI / 2;
  }
}

// ------------------------------------------------------------------ procedural clips

/** Joint angles (radians, Euler XYZ) and the hip height. Limbs hang down: +x swings them forward. */
interface Pose {
  rot: Partial<Record<keyof Rig, [number, number, number]>>;
  hipsY: number;
}

const JOINT_NAMES: Record<keyof Rig, string> = {
  hips: 'hips',
  spine: 'spine',
  head: 'head',
  armR: 'arm_R',
  armL: 'arm_L',
  elbowR: 'elbow_R',
  elbowL: 'elbow_L',
  legR: 'leg_R',
  legL: 'leg_L',
  kneeR: 'knee_R',
  kneeL: 'knee_L',
};

const TAU = Math.PI * 2;

/** Standing idle, 4 s loop: breathing, a slow glance around, weight shifting. */
function idlePose(t: number): Pose {
  const w = (TAU * t) / 4;
  const breathe = Math.sin(2 * w);
  const sway = Math.sin(w);
  return {
    hipsY: 0.945 + 0.004 * breathe,
    rot: {
      hips: [0, 0.04 * sway, 0.022 * sway],
      spine: [-0.03 - 0.015 * breathe, -0.03 * sway, -0.02 * sway],
      head: [0.03 + 0.02 * Math.sin(2 * w + 1), 0.22 * Math.sin(w + 0.6), 0],
      armR: [0.04 + 0.025 * Math.sin(w + 1), 0, 0.1 + 0.012 * breathe],
      armL: [0.04 + 0.025 * Math.sin(w + 2), 0, -0.1 - 0.012 * breathe],
      elbowR: [0.2 + 0.03 * breathe, 0, 0],
      elbowL: [0.24 + 0.03 * breathe, 0, 0],
      legR: [0.03, 0, -0.022 * sway + 0.02],
      legL: [0.03, 0, -0.022 * sway - 0.02],
      kneeR: [-0.07 - 0.03 * Math.max(0, sway), 0, 0],
      kneeL: [-0.07 - 0.03 * Math.max(0, -sway), 0, 0],
    },
  };
}

/** Walk or run in place: the SoldierView gait with knees and elbows bending the human way. */
function gaitPose(t: number, period: number, run: boolean): Pose {
  const p = (TAU * t) / period;
  const s = Math.sin(p);
  const c = Math.cos(p);
  const stride = run ? 0.78 : 0.42;
  const kneeLift = run ? 1.35 : 0.6;
  const arm = run ? 0.62 : 0.32;
  return {
    hipsY: (run ? 0.9 : 0.935) + (run ? 0.035 : 0.018) * Math.cos(2 * p),
    rot: {
      hips: [0, 0.07 * s, 0],
      spine: [run ? -0.16 : -0.04, -0.1 * s, 0],
      head: [run ? 0.12 : 0.03, 0.06 * s, 0],
      legR: [stride * s + (run ? 0.12 : 0), 0, 0.02],
      legL: [-stride * s + (run ? 0.12 : 0), 0, -0.02],
      kneeR: [-(0.06 + kneeLift * Math.max(0, c) ** 1.5), 0, 0],
      kneeL: [-(0.06 + kneeLift * Math.max(0, -c) ** 1.5), 0, 0],
      armR: [-arm * s, 0, 0.12],
      armL: [arm * s, 0, -0.12],
      elbowR: [(run ? 1.25 : 0.3) - (run ? 0.25 : 0.1) * s, 0, 0],
      elbowL: [(run ? 1.25 : 0.3) + (run ? 0.25 : 0.1) * s, 0, 0],
    },
  };
}

function applyPose(r: Rig, pose: Pose) {
  r.hips.position.y = pose.hipsY;
  for (const [k, e] of Object.entries(pose.rot) as [keyof Rig, [number, number, number]][]) r[k].rotation.set(e[0], e[1], e[2]);
}

function sampleClip(name: string, duration: number, pose: (t: number) => Pose): AnimationClip {
  const fps = 30;
  const n = Math.round(duration * fps);
  const times: number[] = [];
  const quats = new Map<keyof Rig, number[]>();
  const hips: number[] = [];
  const q = new Quaternion();
  const e = new Euler();
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * duration;
    times.push(t);
    const p = pose(t);
    hips.push(0, p.hipsY, 0);
    for (const [k, v] of Object.entries(p.rot) as [keyof Rig, [number, number, number]][]) {
      q.setFromEuler(e.set(v[0], v[1], v[2]));
      let arr = quats.get(k);
      if (!arr) quats.set(k, (arr = []));
      arr.push(q.x, q.y, q.z, q.w);
    }
  }
  const tracks: KeyframeTrack[] = [new VectorKeyframeTrack('hips.position', times, hips)];
  for (const [k, values] of quats) tracks.push(new QuaternionKeyframeTrack(`${JOINT_NAMES[k]}.quaternion`, times, values));
  return new AnimationClip(name, duration, tracks);
}

let clipCache: AnimationClip[] | null = null;

/** idle (4 s), walk and run in place; shared by every stand-in (the joint names match). */
function robotClips(): AnimationClip[] {
  if (!clipCache) {
    const walk = TAU / 6.55;
    const run = TAU / 10.9;
    clipCache = [
      sampleClip('idle', 4, idlePose),
      sampleClip('walk', walk, (t) => gaitPose(t, walk, false)),
      sampleClip('run', run, (t) => gaitPose(t, run, true)),
    ];
  }
  return clipCache;
}
