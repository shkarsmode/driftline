import {
  type AnimationAction,
  type AnimationClip,
  AnimationMixer,
  type Bone,
  BufferAttribute,
  type BufferGeometry,
  Color,
  LoopOnce,
  type Material,
  Matrix4,
  type Mesh,
  MeshStandardMaterial,
  type Object3D,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  Sphere,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clone as cloneRig } from 'three/examples/jsm/utils/SkeletonUtils.js';

/**
 * A legend's third-person body from public/assets/legends/<id>.glb (built by
 * tools/blender/legends): rigid hard-surface parts hung on a 20-bone armature, with its clips.
 *
 * The file has about 80 part meshes; drawn as they are, twenty soldiers would cost well over a
 * thousand draw calls. At load every part is baked into one skinned mesh per material, each
 * vertex bound with full weight to the node that carried the part, so a body draws in as many
 * calls as it has materials (six for TETHER) and still moves with plain node animation. A
 * second bake puts every part in one vertex-colored mesh for soldiers far from the camera.
 */

export interface LegendAsset {
  /** The rig with the merged skinned meshes; clone it with `cloneRig`. */
  scene: Object3D;
  clips: Map<string, AnimationClip>;
  /** Standing height of the model in meters. */
  height: number;
}

const cache = new Map<string, Promise<LegendAsset | null>>();

/** The legend's model, or null when it has none (the stand-in robot draws it then). */
export function loadLegendAsset(id: string): Promise<LegendAsset | null> {
  let p = cache.get(id);
  if (!p) {
    p = new GLTFLoader()
      .loadAsync(`${import.meta.env.BASE_URL}assets/legends/${id}.glb`)
      .then((g) => {
        const height = mergeParts(g.scene);
        return { scene: g.scene, clips: new Map(g.animations.map((c) => [c.name, c])), height };
      })
      .catch(() => null);
    cache.set(id, p);
  }
  return p;
}

/** The far body's one material: the part colors ride on the vertices. */
const FAR_MATERIAL = new MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.15 });
FAR_MATERIAL.name = 'legend_far';

const WHITE = new Color(1, 1, 1);
const GLOW = new Color();

/** A part's color at a distance: its base color, brightened by its glow. */
function farColor(mat: Material, out = new Color()): Color {
  const m = mat as MeshStandardMaterial;
  out.copy(m.color ?? WHITE);
  if (m.emissive && m.emissiveIntensity > 0)
    out.add(GLOW.copy(m.emissive).multiplyScalar(Math.min(2, m.emissiveIntensity) * 0.5));
  out.r = Math.min(1, out.r);
  out.g = Math.min(1, out.g);
  out.b = Math.min(1, out.b);
  return out;
}

/**
 * Bake every part mesh into one skinned mesh per material, plus one vertex-colored skinned mesh
 * of the whole body (`merged_far`, hidden) for drawing it far away. Returns the model's height.
 */
function mergeParts(scene: Object3D): number {
  scene.updateMatrixWorld(true);
  const parts: Mesh[] = [];
  scene.traverse((o) => {
    if ((o as Mesh).isMesh) parts.push(o as Mesh);
  });
  // Each part follows the node that carries it: that node becomes a skeleton bone.
  const carriers: Object3D[] = [];
  const byMaterial = new Map<Material, BufferGeometry[]>();
  const far: BufferGeometry[] = [];
  const tint = new Color();
  let top = 0;
  for (const part of parts) {
    const carrier = part;
    const index = carriers.push(carrier) - 1;
    const g = part.geometry.clone();
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    g.applyMatrix4(part.matrixWorld);
    g.computeBoundingBox();
    top = Math.max(top, g.boundingBox!.max.y);
    const n = g.attributes.position.count;
    const skinIndex = new Uint16Array(n * 4);
    const skinWeight = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      skinIndex[i * 4] = index;
      skinWeight[i * 4] = 1;
    }
    g.setAttribute('skinIndex', new BufferAttribute(skinIndex, 4));
    g.setAttribute('skinWeight', new BufferAttribute(skinWeight, 4));
    const mat = part.material as Material;
    const list = byMaterial.get(mat) ?? [];
    list.push(g);
    byMaterial.set(mat, list);
    const f = g.clone();
    farColor(mat, tint);
    const color = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) tint.toArray(color, i * 3);
    f.setAttribute('color', new BufferAttribute(color, 3));
    far.push(f);
  }
  // The carriers stay in the tree as transform nodes; the merged meshes draw instead.
  for (const part of parts) {
    part.visible = false;
    part.geometry = EMPTY;
  }
  // Skeleton only reads each bone's matrixWorld, so plain nodes can serve as bones.
  const skeleton = new Skeleton(carriers as Bone[]);
  for (const [mat, list] of byMaterial) {
    const indexed = list.every((g) => g.index);
    const merged = mergeGeometries(indexed ? list : list.map((g) => (g.index ? g.toNonIndexed() : g)), false);
    if (!merged) continue;
    const mesh = new SkinnedMesh(merged, mat);
    mesh.name = `merged_${mat.name}`;
    mesh.castShadow = true;
    // Bounds in model space that hold every pose, lying down included.
    mesh.boundingSphere = new Sphere(new Vector3(0, 0.9, 0), 2.4);
    scene.add(mesh);
    mesh.bind(skeleton, new Matrix4());
  }
  const indexed = far.every((g) => g.index);
  const merged = mergeGeometries(indexed ? far : far.map((g) => (g.index ? g.toNonIndexed() : g)), false);
  if (merged) {
    const mesh = new SkinnedMesh(merged, FAR_MATERIAL);
    mesh.name = 'merged_far';
    mesh.visible = false;
    mesh.castShadow = true;
    mesh.boundingSphere = new Sphere(new Vector3(0, 0.9, 0), 2.4);
    scene.add(mesh);
    mesh.bind(skeleton, new Matrix4());
  }
  return top;
}

const EMPTY = new SkinnedMesh().geometry;

/** What the body should be doing this frame, from the soldier's state. */
export interface BodyState {
  /** 'ground' | 'slide' | 'air' | 'climb' | 'mantle' | 'zipline' | 'downed' | 'skydive' | 'dead'. */
  mode: string;
  crouched: boolean;
  /** Horizontal speed, m/s. */
  speed: number;
  /** Vertical speed, m/s. */
  vy: number;
}

/** Ground speeds the locomotion clips were authored for (tools/blender/legends/README.md). */
const CLIP_SPEED: Record<string, number> = { walk: 1.6, run: 7.6, crouch_walk: 2.03, knocked_crawl: 1.12 };

const tmpV = new Vector3();
const tmpV2 = new Vector3();
const tmpQ = new Quaternion();
const tmpQ2 = new Quaternion();
const tmpQ3 = new Quaternion();
const rS = new Vector3();
const rE = new Vector3();
const rH = new Vector3();
const rU = new Vector3();
const rV = new Vector3();
const rElbow = new Vector3();
const rHand = new Vector3();

/** One soldier's copy of a legend body: the rig, its mixer and the locomotion state machine. */
export class LegendBody {
  /** The model, turned to face -Z like the rest of the game's views. */
  readonly root: Object3D;
  readonly bones = new Map<string, Object3D>();
  private readonly mixer: AnimationMixer;
  private readonly actions = new Map<string, AnimationAction>();
  private current: AnimationAction | null = null;
  private currentName = '';
  private oneShot: AnimationAction | null = null;
  /** The per-material meshes drawn up close, and the one-mesh body drawn far away. */
  private readonly nearMeshes: SkinnedMesh[] = [];
  private farMesh: SkinnedMesh | null = null;
  private far = false;

  constructor(readonly asset: LegendAsset) {
    this.root = cloneRig(asset.scene);
    this.root.rotation.y = Math.PI;
    // The clone gives every merged mesh a skeleton of its own over the same bones. Sharing the
    // first one means one bone-matrix pass and one bone-texture upload a frame per body, not
    // one per material.
    let skeleton: Skeleton | null = null;
    this.root.traverse((o) => {
      if (o.name) this.bones.set(o.name, o);
      const mesh = o as SkinnedMesh;
      if (!mesh.isSkinnedMesh || !mesh.skeleton) return;
      if (mesh.name === 'merged_far') this.farMesh = mesh;
      else this.nearMeshes.push(mesh);
      if (!skeleton) skeleton = mesh.skeleton;
      else {
        mesh.skeleton.dispose();
        mesh.skeleton = skeleton;
      }
    });
    this.mixer = new AnimationMixer(this.root);
    for (const [name, clip] of asset.clips) this.actions.set(name, this.mixer.clipAction(clip));
  }

  /** Draw the one-mesh body (one draw call) instead of one mesh per material. */
  setFar(far: boolean) {
    if (far === this.far || !this.farMesh) return;
    this.far = far;
    this.farMesh.visible = far;
    for (const m of this.nearMeshes) m.visible = !far;
  }

  has(clip: string) {
    return this.actions.has(clip);
  }

  /** Play a one-shot clip over the locomotion (ability casts); ignored while moving fast. */
  cast(clip: string, speed: number) {
    const a = this.actions.get(clip);
    if (!a || speed > 2.5) return;
    this.oneShot?.stop();
    a.reset();
    a.setLoop(LoopOnce, 1);
    a.clampWhenFinished = false;
    a.fadeIn(0.08).play();
    this.oneShot = a;
    this.current?.fadeOut(0.08);
  }

  /** Choose and blend the locomotion clip, then advance the animation. */
  update(dt: number, st: BodyState) {
    let name = 'idle';
    let rate = 1;
    switch (st.mode) {
      case 'downed':
        name = 'knocked_crawl';
        rate = st.speed > 0.2 ? st.speed / CLIP_SPEED.knocked_crawl : 0.12;
        break;
      case 'dead':
        name = this.currentName || 'idle';
        rate = 0;
        break;
      case 'skydive':
      case 'air':
      case 'mantle':
        name = st.vy > 1.5 && this.currentName !== 'fall' ? 'jump' : 'fall';
        break;
      case 'climb':
      case 'zipline':
        name = 'zipline_hang';
        break;
      case 'slide':
        name = 'slide';
        break;
      default:
        if (st.crouched) {
          name = st.speed > 0.4 ? 'crouch_walk' : 'crouch_idle';
          if (name === 'crouch_walk') rate = clamp(st.speed / CLIP_SPEED.crouch_walk, 0.5, 1.8);
        } else if (st.speed > 3.4) {
          name = 'run';
          rate = clamp(st.speed / CLIP_SPEED.run, 0.6, 1.5);
        } else if (st.speed > 0.35) {
          name = 'walk';
          rate = clamp(st.speed / CLIP_SPEED.walk, 0.5, 2);
        }
    }
    if (this.oneShot) {
      const a = this.oneShot;
      if (!a.isRunning() || a.time >= a.getClip().duration - 0.1 || st.speed > 2.5 || st.mode !== 'ground') {
        a.fadeOut(0.12);
        this.oneShot = null;
        this.currentName = '';
      }
    }
    if (!this.oneShot && name !== this.currentName) {
      const next = this.actions.get(name) ?? this.actions.get('idle');
      if (next && next !== this.current) {
        next.reset();
        if (name === 'jump') {
          next.setLoop(LoopOnce, 1);
          next.clampWhenFinished = true;
        }
        next.fadeIn(name === 'jump' ? 0.06 : 0.18).play();
        this.current?.fadeOut(name === 'jump' ? 0.06 : 0.18);
        this.current = next;
      }
      this.currentName = name;
    }
    // A finished jump hands over to the fall.
    if (this.currentName === 'jump' && this.current && this.current.time >= this.current.getClip().duration - 0.02) {
      this.currentName = '';
    }
    if (this.current) this.current.timeScale = rate;
    this.mixer.update(dt);
  }

  /**
   * Point an arm's upper arm and forearm so the hand lands on `target` (world space), with the
   * elbow bending toward `pole`. Swing-only rotations keep each bone's twist from the clip.
   */
  reach(side: 'L' | 'R', target: Vector3, pole: Vector3) {
    const upper = this.bones.get(`upperarm_${side}`);
    const fore = this.bones.get(`forearm_${side}`);
    const hand = this.bones.get(`hand_${side}`);
    if (!upper || !fore || !hand) return;
    const s = upper.getWorldPosition(rS);
    const e = fore.getWorldPosition(rE);
    const h = hand.getWorldPosition(rH);
    const a = s.distanceTo(e);
    const b = e.distanceTo(h);
    const u = rU.subVectors(target, s);
    const d = clamp(u.length(), Math.abs(a - b) + 1e-3, a + b - 1e-3);
    u.normalize();
    // Elbow on the circle around the shoulder-target line, toward the pole.
    const v = rV.subVectors(pole, s);
    v.addScaledVector(u, -v.dot(u));
    if (v.lengthSq() < 1e-8) v.set(0, -1, 0).addScaledVector(u, -u.y);
    v.normalize();
    const cosA = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    const elbow = rElbow
      .copy(s)
      .addScaledVector(u, a * cosA)
      .addScaledVector(v, a * sinA);
    const handAt = rHand.copy(s).addScaledVector(u, d);
    swing(upper, s, e, elbow);
    upper.updateMatrixWorld(true);
    swing(fore, fore.getWorldPosition(rE), hand.getWorldPosition(rH), handAt);
    fore.updateMatrixWorld(true);
  }

  dispose() {
    this.mixer.stopAllAction();
    this.root.removeFromParent();
  }
}

/** Rotate `node` (about its world position `from`) so the point now at `at` moves toward `to`. */
function swing(node: Object3D, from: Vector3, at: Vector3, to: Vector3) {
  const d0 = tmpV.subVectors(at, from);
  const d1 = tmpV2.subVectors(to, from);
  if (d0.lengthSq() < 1e-10 || d1.lengthSq() < 1e-10) return;
  tmpQ.setFromUnitVectors(d0.normalize(), d1.normalize());
  // World delta into the node's local rotation: q_local' = parentInv * delta * parent * q_local.
  node.parent!.getWorldQuaternion(tmpQ2);
  const worldQ = tmpQ3.copy(tmpQ2).multiply(node.quaternion).premultiply(tmpQ);
  node.quaternion.copy(tmpQ2.invert().multiply(worldQ));
}

function clamp(x: number, a: number, b: number) {
  return x < a ? a : x > b ? b : x;
}
