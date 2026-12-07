import {
  BoxGeometry,
  type BufferGeometry,
  CylinderGeometry,
  Group,
  type Material,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WEAPONS, type WeaponId } from '../sim/weapons/defs';

/**
 * Weapon models from tools/blender/weapons (public/assets/weapons): a root node named after
 * the weapon at the right-hand grip, meshes body / mag / bolt / trigger, and empties for the
 * muzzle, sight line, ejection port, magazine well and both hands. -Z is the muzzle direction.
 */
export interface GunParts {
  root: Object3D;
  body: Object3D;
  mag: Object3D | null;
  bolt: Object3D | null;
  trigger: Object3D | null;
  muzzle: Object3D;
  sight: Object3D;
  eject: Object3D;
  gripL: Object3D;
  gripR: Object3D;
}

const loader = new GLTFLoader();
const cache = new Map<string, Promise<Object3D>>();
const base = (import.meta as any).env?.BASE_URL ?? '/';

function load(file: string): Promise<Object3D> {
  let p = cache.get(file);
  if (!p) {
    p = loader.loadAsync(`${base}assets/weapons/${file}`).then((g) => {
      const root = g.scene.children.length === 1 ? g.scene.children[0] : g.scene;
      if (file.endsWith('_world.glb')) bakeParts(root);
      root.traverse((o) => {
        const m = o as Mesh;
        if (m.isMesh) {
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });
      return root;
    });
    cache.set(file, p);
  }
  return p;
}

/**
 * World models never move their parts (no reload or bolt animation in third person), so they
 * are baked into one mesh per material: about half the draw calls of the loose parts, for
 * every gun on the ground and in every soldier's hands. The named empties (grips, muzzle,
 * sight, ejection port) stay, moved to the root where they were.
 */
function bakeParts(root: Object3D) {
  root.updateMatrixWorld(true);
  const toRoot = new Matrix4().copy(root.matrixWorld).invert();
  const byMaterial = new Map<Material, { mesh: Mesh; at: Matrix4 }[]>();
  const keep: Object3D[] = [];
  root.traverse((o) => {
    if (o === root) return;
    const at = new Matrix4().multiplyMatrices(toRoot, o.matrixWorld);
    const mesh = o as Mesh;
    if (mesh.isMesh) {
      const list = byMaterial.get(mesh.material as Material) ?? [];
      list.push({ mesh, at });
      byMaterial.set(mesh.material as Material, list);
    } else if (o.name) {
      const empty = new Object3D();
      empty.name = o.name;
      at.decompose(empty.position, empty.quaternion, empty.scale);
      keep.push(empty);
    }
  });
  for (const [material, parts] of byMaterial) {
    // A mirrored part would turn inside out once baked, and an array of materials has groups:
    // those stay as they are.
    const plain = parts.filter((p) => p.at.determinant() > 0 && !Array.isArray(p.mesh.material));
    const merged = plain.length > 1 ? mergeAll(plain.map((p) => p.mesh.geometry.clone().applyMatrix4(p.at))) : null;
    if (merged) {
      const mesh = new Mesh(merged, material);
      mesh.name = `baked_${material.name}`;
      keep.push(mesh);
    }
    for (const p of parts) {
      if (merged && plain.includes(p)) continue;
      const mesh = new Mesh(p.mesh.geometry, p.mesh.material);
      mesh.name = p.mesh.name;
      p.at.decompose(mesh.position, mesh.quaternion, mesh.scale);
      keep.push(mesh);
    }
  }
  root.clear();
  root.add(...keep);
}

/** Merge geometries that may differ in attributes or indexing; null when they cannot be merged. */
function mergeAll(list: BufferGeometry[]): BufferGeometry | null {
  const names = Object.keys(list[0].attributes).filter((n) => list.every((g) => g.attributes[n]));
  for (const g of list) {
    for (const n of Object.keys(g.attributes)) if (!names.includes(n)) g.deleteAttribute(n);
    g.morphAttributes = {};
  }
  const indexed = list.every((g) => g.index);
  return mergeGeometries(indexed ? list : list.map((g) => (g.index ? g.toNonIndexed() : g)), false);
}

/** First-person (`fp`) or world model; falls back to a blocky stand-in when the file is missing. */
export async function loadGun(id: WeaponId, kind: 'fp' | 'world' = 'fp'): Promise<GunParts> {
  let root: Object3D;
  try {
    const tpl = await load(kind === 'fp' ? `${id}.glb` : `${id}_world.glb`);
    root = tpl.clone(true);
  } catch {
    root = placeholderGun(id);
  }
  return partsOf(root);
}

export function partsOf(root: Object3D): GunParts {
  const find = (name: string) => root.getObjectByName(name) ?? null;
  const need = (name: string, fallback: [number, number, number]) => {
    let o = find(name);
    if (!o) {
      o = new Object3D();
      o.name = name;
      o.position.set(...fallback);
      root.add(o);
    }
    return o;
  };
  return {
    root,
    body: find('body') ?? root,
    mag: find('mag'),
    bolt: find('bolt'),
    trigger: find('trigger'),
    muzzle: need('muzzle', [0, 0.06, -0.5]),
    sight: need('sight', [0, 0.12, 0.1]),
    eject: need('eject', [0.02, 0.06, -0.03]),
    gripL: need('grip_l', [0, 0.03, -0.28]),
    gripR: need('grip_r', [0, -0.04, 0.015]),
  };
}

/** Stand-in proportions per class until the Blender model exists. */
function placeholderGun(id: WeaponId): Object3D {
  const def = WEAPONS[id];
  const len = def.cls === 'pistol' ? 0.3 : def.cls === 'smg' ? 0.55 : def.cls === 'sniper' ? 1.15 : 0.85;
  const mat = (c: number, metal = 0.2, rough = 0.6): Material =>
    new MeshStandardMaterial({ color: c, metalness: metal, roughness: rough });
  const root = new Group();
  root.name = id;
  const body = new Mesh(new BoxGeometry(0.05, 0.09, len * 0.6), mat(0xd9d6cf));
  body.name = 'body';
  body.position.set(0, 0.05, -len * 0.25);
  const barrel = new Mesh(new CylinderGeometry(0.012, 0.012, len * 0.45, 10), mat(0x2b2e33, 0.8, 0.35));
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.06, -len * 0.55 - len * 0.2);
  body.add(barrel);
  barrel.position.sub(body.position);
  const grip = new Mesh(new BoxGeometry(0.035, 0.11, 0.045), mat(0x23262b));
  grip.position.set(0, -0.04, 0.01);
  grip.rotation.x = 0.25;
  root.add(body, grip);
  const mag = new Mesh(new BoxGeometry(0.03, 0.12, 0.05), mat(0xe2683c));
  mag.name = 'mag';
  mag.position.set(0, -0.06, -0.14);
  root.add(mag);
  const sight = new Object3D();
  sight.name = 'sight';
  sight.position.set(0, 0.12, 0.08);
  const muzzle = new Object3D();
  muzzle.name = 'muzzle';
  muzzle.position.set(0, 0.06, -len * 0.98);
  root.add(sight, muzzle);
  root.traverse((o) => {
    if ((o as Mesh).isMesh) (o as Mesh).castShadow = true;
  });
  return root;
}
