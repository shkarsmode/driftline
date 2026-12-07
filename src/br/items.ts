import { type AmmoType, TIERS, WEAPON_ORDER, WEAPONS, type WeaponId } from '../sim/weapons/defs';

/**
 * Everything that can lie on the ground or sit in a backpack. Original names; the numbers
 * follow the researched baseline (RESEARCH 5.1 to 5.3): heal amounts and use times, shield
 * core and knockdown shield levels, ammo stacks.
 */

export type ItemKind = 'weapon' | 'ammo' | 'heal' | 'shield' | 'kdshield' | 'pack';
export type HealId = 'patch' | 'stim' | 'shieldpack' | 'fieldkit' | 'overhaul';
export type ItemId =
  | `w_${WeaponId}`
  | `ammo_${Exclude<AmmoType, 'special'>}`
  | HealId
  | 'shield1'
  | 'shield2'
  | 'shield3'
  | 'shield4'
  | 'kd1'
  | 'kd2'
  | 'kd3'
  | 'pack1'
  | 'pack2'
  | 'pack3';

export interface HealDef {
  /** Shield and health restored; Infinity means to full. */
  shield: number;
  health: number;
  /** Seconds to use. */
  time: number;
}

export interface ItemDef {
  id: ItemId;
  kind: ItemKind;
  name: string;
  /** Short line for tooltips. */
  desc: string;
  /** Rarity 0 basic, 1 common, 2 rare, 3 epic, 4 legendary (shield level 4 only). */
  rarity: number;
  /** Most per inventory slot (1 for equipment and weapons). */
  stack: number;
  /** How many a ground pickup holds. */
  pickup: number;
  heal?: HealDef;
  ammo?: Exclude<AmmoType, 'special'>;
  weapon?: WeaponId;
  /** Equipment level (shield core, knockdown shield, pack). */
  level?: number;
}

export const RARITY = [
  { name: 'BASIC', color: '#a3a9b1' },
  { name: 'COMMON', color: '#e8ecef' },
  { name: 'RARE', color: '#3d9bff' },
  { name: 'EPIC', color: '#b25cff' },
  { name: 'LEGENDARY', color: '#ff4b4b' },
] as const;

export const AMMO_STACK: Record<Exclude<AmmoType, 'special'>, number> = { light: 60, heavy: 60, sniper: 24 };

const defs: ItemDef[] = [
  {
    id: 'ammo_light',
    kind: 'ammo',
    name: 'LIGHT ROUNDS',
    desc: 'For the Pike and the Wasp.',
    rarity: 1,
    stack: AMMO_STACK.light,
    pickup: 20,
    ammo: 'light',
  },
  {
    id: 'ammo_heavy',
    kind: 'ammo',
    name: 'HEAVY ROUNDS',
    desc: 'For the Brute and the Verdict.',
    rarity: 1,
    stack: AMMO_STACK.heavy,
    pickup: 20,
    ammo: 'heavy',
  },
  {
    id: 'ammo_sniper',
    kind: 'ammo',
    name: 'SNIPER ROUNDS',
    desc: 'For the Warden.',
    rarity: 1,
    stack: AMMO_STACK.sniper,
    pickup: 8,
    ammo: 'sniper',
  },
  {
    id: 'patch',
    kind: 'heal',
    name: 'SHIELD PATCH',
    desc: 'Restores 25 shield.',
    rarity: 1,
    stack: 6,
    pickup: 2,
    heal: { shield: 25, health: 0, time: 2.5 },
  },
  {
    id: 'stim',
    kind: 'heal',
    name: 'STIM SHOT',
    desc: 'Restores 25 health.',
    rarity: 1,
    stack: 6,
    pickup: 2,
    heal: { shield: 0, health: 25, time: 4 },
  },
  {
    id: 'shieldpack',
    kind: 'heal',
    name: 'SHIELD PACK',
    desc: 'Fully restores shields.',
    rarity: 2,
    stack: 2,
    pickup: 1,
    heal: { shield: Infinity, health: 0, time: 5 },
  },
  {
    id: 'fieldkit',
    kind: 'heal',
    name: 'FIELD KIT',
    desc: 'Fully restores health.',
    rarity: 2,
    stack: 2,
    pickup: 1,
    heal: { shield: 0, health: Infinity, time: 8 },
  },
  {
    id: 'overhaul',
    kind: 'heal',
    name: 'OVERHAUL KIT',
    desc: 'Fully restores health and shields.',
    rarity: 3,
    stack: 1,
    pickup: 1,
    heal: { shield: Infinity, health: Infinity, time: 10 },
  },
  ...[1, 2, 3, 4].map((l): ItemDef => ({
    id: `shield${l}` as ItemId,
    kind: 'shield',
    name: `SHIELD CORE LV${l}`,
    desc: `${[50, 75, 100, 125][l - 1]} shield. Dealing damage charges it to the next level.`,
    rarity: l,
    stack: 1,
    pickup: 1,
    level: l,
  })),
  ...[1, 2, 3].map((l): ItemDef => ({
    id: `kd${l}` as ItemId,
    kind: 'kdshield',
    name: `DOWN SHIELD LV${l}`,
    desc: `Blocks ${[200, 450, 750][l - 1]} damage from the front while knocked.`,
    rarity: l,
    stack: 1,
    pickup: 1,
    level: l,
  })),
  ...[1, 2, 3].map((l): ItemDef => ({
    id: `pack${l}` as ItemId,
    kind: 'pack',
    name: `PACK LV${l}`,
    desc: `${2 * l} more inventory slots.`,
    rarity: l,
    stack: 1,
    pickup: 1,
    level: l,
  })),
  ...WEAPON_ORDER.map((w): ItemDef => ({
    id: `w_${w}` as ItemId,
    kind: 'weapon',
    name: w.toUpperCase(),
    desc: '',
    rarity: 1,
    stack: 1,
    pickup: 1,
    weapon: w,
  })),
];

export const ITEMS = Object.fromEntries(defs.map((d) => [d.id, d])) as Record<ItemId, ItemDef>;

export const HEAL_ORDER: HealId[] = ['patch', 'shieldpack', 'stim', 'fieldkit', 'overhaul'];

/** Knockdown shield hit points by level (RESEARCH 5.3). */
export const KD_SHIELD_HP = [0, 200, 450, 750];

/** Inventory slots: 8 base, 2 more per pack level. */
export const BASE_SLOTS = 8;
export const slotsFor = (packLevel: number) => BASE_SLOTS + 2 * packLevel;

/** Shield core charge needed for each level: cumulative damage dealt (RESEARCH 5.1, 6.5). */
export const CORE_CHARGE = [0, 0, 450, 1700, Infinity];

/** Rarity of a dropped weapon follows its tier: BASIC 0 .. EPIC 3. */
export const weaponRarity = (tier: number) => Math.max(0, Math.min(TIERS.length - 1, tier));

/** Display color of an item stack on the ground or in the inventory. */
export function itemColor(id: ItemId, tier = 0): string {
  const d = ITEMS[id];
  return RARITY[d.kind === 'weapon' ? weaponRarity(tier) : d.rarity].color;
}

/** The ammo item a weapon uses, or null for weapons with a fixed supply. */
export function ammoItemFor(w: WeaponId): ItemId | null {
  const a = WEAPONS[w].ammo;
  return a === 'special' ? null : (`ammo_${a}` as ItemId);
}
