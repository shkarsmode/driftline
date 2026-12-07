import {
  AdditiveBlending,
  BoxGeometry,
  type BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  type Material,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  RingGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { itemColor, ITEMS, RARITY } from '../br/items';
import type { DeathBox, GroundItem, LootWorld } from '../br/loot';
import { AMMO_COLORS } from '../sim/weapons/defs';
import { loadGun } from './gunAssets';

/**
 * Loot on the ground and death boxes. Only items near the camera get a visual (they are
 * small and unreadable further out); each sits on a soft glow ring in its rarity color.
 * Boxes show further out with a hovering marker in the best rarity inside. All of it but the
 * guns is drawn instanced, one draw call per shape and material: drawn one by one, a street
 * full of loot cost about seventy.
 */

const SHOW_ITEMS = 42;
const SHOW_BOXES = 260;
/** The ring of the item the player is looking at is this much brighter. */
const FOCUS_GLOW = 2.2;

const G = {
  ammo: new BoxGeometry(0.3, 0.17, 0.19),
  patch: new BoxGeometry(0.2, 0.06, 0.16),
  stim: new CylinderGeometry(0.035, 0.035, 0.26, 10),
  kit: new BoxGeometry(0.34, 0.16, 0.24),
  puck: new CylinderGeometry(0.17, 0.17, 0.08, 20),
  kd: new CylinderGeometry(0.2, 0.2, 0.04, 16, 1, false, 0, Math.PI),
  pack: new BoxGeometry(0.3, 0.36, 0.16),
  ring: new RingGeometry(0.26, 0.4, 32),
  crate: new BoxGeometry(0.95, 0.55, 0.62),
  stripe: new BoxGeometry(0.97, 0.08, 0.64),
  marker: new TorusGeometry(0.16, 0.035, 6, 4),
};
/** Shapes too flat or too bright to throw a shadow. */
const NO_SHADOW = new Set<BufferGeometry>([G.ring, G.stripe, G.marker]);

const mats = new Map<string, MeshStandardMaterial>();
const mat = (color: string, emissive = 0) => {
  const key = `${color}|${emissive}`;
  let m = mats.get(key);
  if (!m) {
    m = new MeshStandardMaterial({
      color,
      roughness: 0.5,
      metalness: 0.3,
      emissive: new Color(color),
      emissiveIntensity: emissive,
    });
    mats.set(key, m);
  }
  return m;
};
/** Rings and box markers share one additive material; each instance carries its own color. */
const glowMat = new MeshBasicMaterial({
  color: 0xffffff,
  transparent: true,
  opacity: 0.55,
  blending: AdditiveBlending,
  depthWrite: false,
  side: DoubleSide,
});

/** One shape of an item or a box, placed in the world. */
interface Piece {
  geo: BufferGeometry;
  mat: Material;
  at: Matrix4;
  color: Color | null;
}

const UP = new Vector3(0, 1, 0);
const ONE = new Vector3(1, 1, 1);
const place = new Object3D();

/** The frame of something lying on the ground: where it is and which way it faces. */
function frame(pos: Vector3, yaw: number) {
  return new Matrix4().compose(pos, new Quaternion().setFromAxisAngle(UP, yaw), ONE);
}

/** A shape at height `y` in a frame, turned by `rx` and `rz`. */
function piece(at: Matrix4, geo: BufferGeometry, m: Material, y: number, rx = 0, rz = 0, color: Color | null = null): Piece {
  place.position.set(0, y, 0);
  place.rotation.set(rx, 0, rz);
  place.updateMatrix();
  return { geo, mat: m, at: at.clone().multiply(place.matrix), color };
}

interface ShownItem {
  ring: Piece;
  body: Piece | null;
  /** Guns stay real objects: their models load late and are baked per weapon already. */
  gun: Group | null;
}

function itemVisual(g: GroundItem): ShownItem {
  const def = ITEMS[g.stack.item];
  const color = itemColor(g.stack.item, g.stack.tier);
  const yaw = (g.uid * 2.39996) % (Math.PI * 2);
  const at = frame(g.pos, yaw);
  const ring = piece(at, G.ring, glowMat, 0.02, -Math.PI / 2, 0, new Color(color));
  let body: Piece | null = null;
  let gun: Group | null = null;
  switch (def.kind) {
    case 'ammo':
      body = piece(at, G.ammo, mat(AMMO_COLORS[def.ammo!], 0.15), 0.085);
      break;
    case 'heal': {
      const id = def.id;
      const c = id === 'patch' || id === 'shieldpack' ? '#3d9bff' : id === 'overhaul' ? '#f2b544' : '#e34b4b';
      const geo = id === 'stim' ? G.stim : id === 'patch' ? G.patch : G.kit;
      body = piece(at, geo, mat(c, 0.2), id === 'patch' ? 0.03 : 0.08, 0, id === 'stim' ? Math.PI / 2 : 0);
      break;
    }
    case 'shield':
      body = piece(at, G.puck, mat(color, 0.6), 0.05);
      break;
    case 'kdshield':
      body = piece(at, G.kd, mat(color, 0.5), 0.03, Math.PI / 2);
      break;
    case 'pack':
      body = piece(at, G.pack, mat(color, 0.15), 0.08, -Math.PI / 2);
      break;
    case 'weapon': {
      const holder = new Group();
      holder.position.copy(g.pos);
      holder.rotation.y = yaw;
      loadGun(def.weapon!, 'world').then((parts) => {
        // Lying on its side, muzzle pointing along the item's yaw.
        parts.root.rotation.set(0, 0, Math.PI / 2);
        parts.root.position.y = 0.04;
        holder.add(parts.root);
      });
      gun = holder;
      break;
    }
  }
  return { ring, body, gun };
}

/** Instanced draws, one per shape and material, refilled whenever the set of pieces changes. */
class Batches {
  private readonly meshes = new Map<string, InstancedMesh>();
  private readonly lists = new Map<string, Piece[]>();

  constructor(private readonly root: Object3D) {}

  fill(pieces: Iterable<Piece>) {
    for (const list of this.lists.values()) list.length = 0;
    for (const p of pieces) {
      const key = `${p.geo.id}|${p.mat.id}`;
      let list = this.lists.get(key);
      if (!list) this.lists.set(key, (list = []));
      list.push(p);
    }
    for (const [key, list] of this.lists) {
      let mesh = this.meshes.get(key);
      if (!list.length) {
        if (mesh) mesh.visible = false;
        continue;
      }
      if (!mesh || mesh.instanceMatrix.count < list.length) {
        if (mesh) {
          mesh.removeFromParent();
          mesh.dispose();
        }
        mesh = new InstancedMesh(list[0].geo, list[0].mat, Math.max(8, list.length * 2));
        mesh.castShadow = !NO_SHADOW.has(list[0].geo);
        this.meshes.set(key, mesh);
        this.root.add(mesh);
      }
      list.forEach((p, i) => {
        mesh.setMatrixAt(i, p.at);
        if (p.color) mesh.setColorAt(i, p.color);
      });
      mesh.count = list.length;
      mesh.visible = true;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }
}

interface ShownBox {
  crate: Piece;
  stripe: Piece;
  yaw: number;
  /** Rarity color of the best item inside, for the marker. */
  color: Color;
  best: number;
  near: boolean;
}

export class LootView {
  readonly root = new Group();
  private readonly shown = new Map<number, ShownItem>();
  private readonly boxes = new Map<number, ShownBox>();
  private readonly batches = new Batches(this.root);
  private markers = new InstancedMesh(G.marker, glowMat, 16);
  private readonly bright = new Color();
  private version = -1;
  private lastCam = { x: 1e9, z: 1e9 };
  private lastFocus = -1;
  private t = 0;
  /** Item the player is looking at: its ring glows brighter. */
  focus = -1;

  constructor(private readonly loot: LootWorld) {
    this.markers.frustumCulled = false;
    this.root.add(this.markers);
  }

  update(cam: Vector3, dt: number) {
    this.t += dt;
    const moved = Math.hypot(cam.x - this.lastCam.x, cam.z - this.lastCam.z) > 2;
    if (moved || this.version !== this.loot.version || this.focus !== this.lastFocus) {
      this.version = this.loot.version;
      this.lastCam = { x: cam.x, z: cam.z };
      this.lastFocus = this.focus;
      this.syncItems(cam);
      this.syncBoxes(cam);
      this.refill();
    }
    this.drawMarkers();
  }

  private syncItems(cam: Vector3) {
    const near = this.loot.near(cam, SHOW_ITEMS);
    const keep = new Set<number>();
    for (const g of near) {
      keep.add(g.uid);
      if (!this.shown.has(g.uid)) {
        const v = itemVisual(g);
        if (v.gun) this.root.add(v.gun);
        this.shown.set(g.uid, v);
      }
    }
    for (const [uid, v] of this.shown)
      if (!keep.has(uid)) {
        v.gun?.removeFromParent();
        this.shown.delete(uid);
      }
  }

  private syncBoxes(cam: Vector3) {
    const alive = new Set<number>();
    for (const b of this.loot.boxes) {
      alive.add(b.id);
      let v = this.boxes.get(b.id);
      if (!v) {
        const yaw = (b.id * 1.7) % Math.PI;
        const at = frame(b.pos, yaw);
        v = {
          crate: piece(at, G.crate, mat('#2a2f37'), 0.275),
          stripe: piece(at, G.stripe, mat('#c9ced6', 0.1), 0.4),
          yaw,
          color: new Color(),
          best: -1,
          near: false,
        };
        this.boxes.set(b.id, v);
      }
      const best = bestRarity(b);
      if (v.best !== best) {
        v.best = best;
        v.color.set(RARITY[best].color);
      }
      v.near = b.pos.distanceTo(cam) < SHOW_BOXES;
    }
    for (const id of this.boxes.keys()) if (!alive.has(id)) this.boxes.delete(id);
  }

  private *pieces(): Generator<Piece> {
    for (const [uid, v] of this.shown) {
      yield uid === this.focus ? { ...v.ring, color: this.bright.copy(v.ring.color!).multiplyScalar(FOCUS_GLOW) } : v.ring;
      if (v.body) yield v.body;
    }
    for (const b of this.boxes.values())
      if (b.near) {
        yield b.crate;
        yield b.stripe;
      }
  }

  private refill() {
    this.batches.fill(this.pieces());
  }

  /** The markers spin and bob, so they are placed every frame. */
  private drawMarkers() {
    let n = 0;
    for (const b of this.loot.boxes) {
      const v = this.boxes.get(b.id);
      if (!v?.near || !b.items.length) continue;
      if (n >= this.markers.instanceMatrix.count) this.growMarkers();
      place.position.set(b.pos.x, b.pos.y + 1.15 + Math.sin(this.t * 2) * 0.06, b.pos.z);
      place.rotation.set(0, v.yaw + this.t * 1.6, 0);
      place.updateMatrix();
      this.markers.setMatrixAt(n, place.matrix);
      this.markers.setColorAt(n, v.color);
      n++;
    }
    this.markers.count = n;
    this.markers.visible = n > 0;
    this.markers.instanceMatrix.needsUpdate = true;
    if (this.markers.instanceColor) this.markers.instanceColor.needsUpdate = true;
  }

  /** Twice the room, keeping the markers already placed this frame. */
  private growMarkers() {
    const old = this.markers;
    const next = new InstancedMesh(G.marker, glowMat, old.instanceMatrix.count * 2);
    next.frustumCulled = false;
    next.instanceMatrix.array.set(old.instanceMatrix.array);
    if (old.instanceColor) {
      next.setColorAt(0, this.bright.setRGB(0, 0, 0));
      next.instanceColor!.array.set(old.instanceColor.array);
    }
    this.markers.removeFromParent();
    this.markers.dispose();
    this.markers = next;
    this.root.add(next);
  }
}

function bestRarity(b: DeathBox): number {
  let best = 0;
  for (const it of b.items) {
    const d = ITEMS[it.stack.item];
    best = Math.max(best, d.kind === 'weapon' ? Math.min(3, it.stack.tier ?? 0) : d.rarity);
  }
  return best;
}
