import type { AmmoType, WeaponId } from '../sim/weapons/defs';
import { WeaponInstance } from '../sim/weapons/weapon';
import { ammoItemFor, CORE_CHARGE, HEAL_ORDER, type HealId, type ItemId, ITEMS, slotsFor } from './items';

/** A stack of items: in a backpack slot, on the ground or in a death box. */
export interface Stack {
  item: ItemId;
  count: number;
  /** Weapon tier for weapons. */
  tier?: number;
  /** Rounds in the magazine for dropped weapons. */
  mag?: number;
}

/**
 * One soldier's gear: two weapon slots, equipment (shield core, down shield, pack) and a
 * backpack of stacked slots for ammo and heals. Pure data and rules, shared by the player
 * and the bots; the match decides when to call it.
 */
export class Inventory {
  slots: Stack[] = [];
  /** Shield core level 0..4 and its charge (cumulative damage dealt). */
  shieldLevel = 1;
  charge = 0;
  kdLevel = 1;
  packLevel = 0;
  selectedHeal: HealId = 'patch';

  get capacity() {
    return slotsFor(this.packLevel);
  }

  count(item: ItemId): number {
    let n = 0;
    for (const s of this.slots) if (s.item === item) n += s.count;
    return n;
  }

  ammoFor(w: WeaponId): number {
    const a = ammoItemFor(w);
    return a ? this.count(a) : 0;
  }

  /** Room for this many more of an item, counting partial stacks and empty slots. */
  room(item: ItemId): number {
    const def = ITEMS[item];
    let r = 0;
    for (const s of this.slots) if (s.item === item) r += def.stack - s.count;
    r += Math.max(0, this.capacity - this.slots.length) * def.stack;
    return r;
  }

  /** Add up to `count`; returns how many did not fit. */
  add(item: ItemId, count: number): number {
    const def = ITEMS[item];
    let left = count;
    for (const s of this.slots) {
      if (left <= 0) break;
      if (s.item !== item || s.count >= def.stack) continue;
      const k = Math.min(left, def.stack - s.count);
      s.count += k;
      left -= k;
    }
    while (left > 0 && this.slots.length < this.capacity) {
      const k = Math.min(left, def.stack);
      this.slots.push({ item, count: k });
      left -= k;
    }
    return left;
  }

  /** Take up to `count` from the stacks (smallest stacks first); returns how many came out. */
  remove(item: ItemId, count: number): number {
    let left = count;
    const stacks = this.slots.filter((s) => s.item === item).sort((a, b) => a.count - b.count);
    for (const s of stacks) {
      if (left <= 0) break;
      const k = Math.min(left, s.count);
      s.count -= k;
      left -= k;
    }
    this.slots = this.slots.filter((s) => s.count > 0);
    return count - left;
  }

  /** Remove a slot (or part of it) and return what came out, for dropping. */
  takeSlot(index: number, count?: number): Stack | null {
    const s = this.slots[index];
    if (!s) return null;
    const k = Math.min(s.count, count ?? s.count);
    s.count -= k;
    if (s.count <= 0) this.slots.splice(index, 1);
    return { item: s.item, count: k };
  }

  /** Too much after a smaller pack: the overflow, to be dropped on the ground. */
  overflow(): Stack[] {
    const out: Stack[] = [];
    while (this.slots.length > this.capacity) out.push(this.slots.pop()!);
    return out;
  }

  /** Show the backpack's rounds as each held gun's reserve (the match calls this each tick). */
  syncReserves(weapons: readonly (WeaponInstance | null)[]) {
    for (const w of weapons) {
      if (!w || w.def.fixedReserve !== undefined) continue;
      w.reserve = this.ammoFor(w.def.id);
    }
  }

  /** After a reload took `used` rounds from a gun's reserve, take them out of the backpack. */
  spendAmmo(w: WeaponInstance, used: number) {
    if (used <= 0 || w.def.fixedReserve !== undefined) return;
    const a = ammoItemFor(w.def.id);
    if (a) this.remove(a, used);
  }

  /** Heals carried, by kind. */
  heals(): Record<HealId, number> {
    const out = {} as Record<HealId, number>;
    for (const h of HEAL_ORDER) out[h] = this.count(h);
    return out;
  }

  /** Is this ground item worth picking up as an upgrade (equipment) or at all (stacks)? */
  wants(stack: Stack): boolean {
    const def = ITEMS[stack.item];
    switch (def.kind) {
      case 'shield':
        return (def.level ?? 0) > this.shieldLevel;
      case 'kdshield':
        return (def.level ?? 0) > this.kdLevel;
      case 'pack':
        return (def.level ?? 0) > this.packLevel;
      case 'weapon':
        return true;
      default:
        return this.room(stack.item) > 0;
    }
  }

  /** Shield max for the current core level. */
  static shieldMax(level: number) {
    return [0, 50, 75, 100, 125][level] ?? 0;
  }

  /**
   * Damage dealt charges the core. Returns the new level when it levels up (the match tops
   * the shield up to the new max if it was full), or 0.
   */
  addCharge(damage: number): number {
    this.charge += damage;
    if (this.shieldLevel >= 1 && this.shieldLevel < 3 && this.charge >= CORE_CHARGE[this.shieldLevel + 1]) {
      this.shieldLevel++;
      return this.shieldLevel;
    }
    return 0;
  }

  /** Charge progress toward the next level, 0..1. */
  chargeProgress(): number {
    const l = this.shieldLevel;
    if (l < 1 || l >= 3) return l >= 3 ? 1 : 0;
    const a = CORE_CHARGE[l];
    const b = CORE_CHARGE[l + 1];
    return Math.max(0, Math.min(1, (this.charge - a) / (b - a)));
  }

  /** Best heal for the situation: shields first when they are down, health when it is low. */
  pickHeal(hp: number, maxHp: number, shield: number, shieldMax: number): HealId | null {
    const missHp = maxHp - hp;
    const missSh = shieldMax - shield;
    const has = (h: HealId) => this.count(h) > 0;
    if (missHp > 60 && missSh > 60 && has('overhaul')) return 'overhaul';
    if (missHp >= 50 && has('fieldkit')) return 'fieldkit';
    if (missSh >= 50 && has('shieldpack')) return 'shieldpack';
    if (missSh > 0 && has('patch')) return 'patch';
    if (missHp > 0 && has('stim')) return 'stim';
    if (missSh > 0 && has('shieldpack')) return 'shieldpack';
    if (missHp > 0 && has('fieldkit')) return 'fieldkit';
    return null;
  }

  /** Ammo type stacks for the HUD. */
  ammoCount(a: AmmoType): number {
    return a === 'special' ? 0 : this.count(`ammo_${a}` as ItemId);
  }
}
