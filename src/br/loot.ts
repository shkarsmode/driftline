import { Vector3 } from 'three';
import { WEAPONS, type WeaponId } from '../sim/weapons/defs';
import type { Stack } from './inventory';
import { ammoItemFor, type ItemId, ITEMS } from './items';
import type { LootSpot } from './structures';

/** A stack lying on the ground, or held in a death box (box >= 0). */
export interface GroundItem {
  uid: number;
  stack: Stack;
  pos: Vector3;
  box: number;
}

export interface DeathBox {
  id: number;
  pos: Vector3;
  owner: number;
  name: string;
  legend: string;
  team: number;
  items: GroundItem[];
  /** Match time it dropped. */
  time: number;
}

type Entry = [weight: number, make: (r: () => number) => Stack[]];

const weapon =
  (ids: WeaponId[], tiers: number[]): Entry[1] =>
  (r) => {
    const id = ids[Math.floor(r() * ids.length)];
    const tier = tiers[Math.floor(r() * tiers.length)];
    const out: Stack[] = [{ item: `w_${id}` as ItemId, count: 1, tier, mag: WEAPONS[id].mag[tier] }];
    // A pile of the right ammo next to every gun.
    const a = ammoItemFor(id);
    if (a) out.push({ item: a, count: ITEMS[a].pickup * (WEAPONS[id].cls === 'sniper' ? 1 : 2) });
    return out;
  };
const one =
  (item: ItemId, count?: number): Entry[1] =>
  () => [{ item, count: count ?? ITEMS[item].pickup }];
const pick =
  (items: ItemId[]): Entry[1] =>
  (r) => {
    const item = items[Math.floor(r() * items.length)];
    return [{ item, count: ITEMS[item].pickup }];
  };

const FLOOR_GUNS: WeaponId[] = ['pike', 'brute', 'wasp', 'verdict', 'warden'];

/** Weighted loot tables by area quality (0 normal, 1 good, 2 high tier). */
const TABLES: Entry[][] = [
  [
    [24, weapon(FLOOR_GUNS, [0, 0, 1, 1, 2])],
    [30, pick(['ammo_light', 'ammo_light', 'ammo_heavy', 'ammo_heavy', 'ammo_sniper'])],
    [16, one('patch')],
    [14, one('stim')],
    [4, one('shieldpack')],
    [3, one('fieldkit')],
    [5, pick(['shield2', 'shield2', 'shield3'])],
    [3, one('kd2')],
    [8, pick(['pack1', 'pack1', 'pack2'])],
  ],
  [
    [25, weapon(FLOOR_GUNS, [1, 1, 2, 2, 3])],
    [24, pick(['ammo_light', 'ammo_heavy', 'ammo_sniper'])],
    [14, one('patch')],
    [11, one('stim')],
    [7, one('shieldpack')],
    [5, one('fieldkit')],
    [1, one('overhaul')],
    [7, pick(['shield2', 'shield3'])],
    [4, pick(['kd2', 'kd3'])],
    [8, pick(['pack1', 'pack2', 'pack2', 'pack3'])],
  ],
  [
    [27, weapon([...FLOOR_GUNS, 'goliath'], [2, 2, 3, 3])],
    [18, pick(['ammo_light', 'ammo_heavy', 'ammo_sniper'])],
    [10, one('patch')],
    [8, one('stim')],
    [9, one('shieldpack')],
    [7, one('fieldkit')],
    [3, one('overhaul')],
    [9, pick(['shield3', 'shield3', 'shield4'])],
    [5, pick(['kd2', 'kd3'])],
    [8, pick(['pack2', 'pack3'])],
  ],
];

function roll(table: Entry[], r: () => number): Stack[] {
  let total = 0;
  for (const [w] of table) total += w;
  let x = r() * total;
  for (const [w, make] of table) {
    x -= w;
    if (x <= 0) return make(r);
  }
  return table[0][1](r);
}

/** Items per spot by area quality. */
const PER_SPOT: [number, number][] = [
  [1, 2],
  [2, 2],
  [2, 3],
];

/**
 * Everything on the ground and in death boxes, with a coarse grid for "what is near me"
 * queries (bots looking for loot, the player's pickup prompt).
 */
export class LootWorld {
  readonly items = new Map<number, GroundItem>();
  readonly boxes: DeathBox[] = [];
  /** Bumped on every change so views know to resync. */
  version = 0;
  private nextUid = 1;
  private readonly grid = new Map<number, Set<GroundItem>>();
  private static readonly CELL = 16;

  private key(x: number, z: number) {
    return (Math.floor(x / LootWorld.CELL) + 1000) * 4096 + (Math.floor(z / LootWorld.CELL) + 1000);
  }

  /** Fill the island's loot spots. */
  spawn(spots: LootSpot[], r: () => number) {
    for (const s of spots) {
      const [lo, hi] = PER_SPOT[s.tier] ?? PER_SPOT[0];
      const n = lo + Math.floor(r() * (hi - lo + 1));
      let k = 0;
      for (let i = 0; i < n; i++)
        for (const st of roll(TABLES[s.tier] ?? TABLES[0], r)) {
          // Lay a spot's items out in a small ring so they do not overlap.
          const a = k * 2.1 + r() * 0.4;
          const d = k === 0 ? 0 : 0.45 + 0.1 * k;
          this.add(st, new Vector3(s.pos[0] + Math.cos(a) * d, s.pos[1], s.pos[2] + Math.sin(a) * d));
          k++;
        }
    }
  }

  add(stack: Stack, pos: Vector3): GroundItem {
    const g: GroundItem = { uid: this.nextUid++, stack, pos: pos.clone(), box: -1 };
    this.items.set(g.uid, g);
    const k = this.key(pos.x, pos.z);
    let cell = this.grid.get(k);
    if (!cell) this.grid.set(k, (cell = new Set()));
    cell.add(g);
    this.version++;
    return g;
  }

  /** Drop a stack near a point, scattered a little so drops do not pile up exactly. */
  drop(stack: Stack, at: Vector3, r: () => number, groundY?: (x: number, z: number, y: number) => number): GroundItem {
    const a = r() * Math.PI * 2;
    const d = 0.5 + r() * 0.6;
    const p = new Vector3(at.x + Math.cos(a) * d, at.y, at.z + Math.sin(a) * d);
    if (groundY) p.y = groundY(p.x, p.z, at.y + 0.5);
    return this.add(stack, p);
  }

  remove(uid: number) {
    const g = this.items.get(uid);
    if (g) {
      this.items.delete(uid);
      this.grid.get(this.key(g.pos.x, g.pos.z))?.delete(g);
      this.version++;
      return g;
    }
    for (const b of this.boxes) {
      const i = b.items.findIndex((it) => it.uid === uid);
      if (i >= 0) {
        this.version++;
        return b.items.splice(i, 1)[0];
      }
    }
    return null;
  }

  /** A box item by uid (or a ground item). */
  get(uid: number): GroundItem | null {
    const g = this.items.get(uid);
    if (g) return g;
    for (const b of this.boxes) for (const it of b.items) if (it.uid === uid) return it;
    return null;
  }

  /** Ground items within `radius` of a point (not box contents). */
  near(p: Vector3, radius: number, out: GroundItem[] = []): GroundItem[] {
    out.length = 0;
    const c = LootWorld.CELL;
    const x0 = Math.floor((p.x - radius) / c);
    const x1 = Math.floor((p.x + radius) / c);
    const z0 = Math.floor((p.z - radius) / c);
    const z1 = Math.floor((p.z + radius) / c);
    const r2 = radius * radius;
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++) {
        const cell = this.grid.get((x + 1000) * 4096 + (z + 1000));
        if (!cell) continue;
        for (const g of cell) if (g.pos.distanceToSquared(p) <= r2) out.push(g);
      }
    return out;
  }

  /** Put a dead soldier's gear in a box. */
  addBox(box: Omit<DeathBox, 'items'>, stacks: Stack[]): DeathBox {
    const b: DeathBox = { ...box, pos: box.pos.clone(), items: [] };
    for (const s of stacks) b.items.push({ uid: this.nextUid++, stack: s, pos: b.pos, box: b.id });
    this.boxes.push(b);
    this.version++;
    return b;
  }

  boxById(id: number): DeathBox | undefined {
    return this.boxes.find((b) => b.id === id);
  }
}
