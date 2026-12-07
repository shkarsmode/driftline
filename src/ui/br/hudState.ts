import type { HealId, ItemId } from '../../br/items';
import type { AmmoType, WeaponId } from '../../sim/weapons/defs';

/**
 * The battle royale HUD's input: a plain snapshot the match fills every rendered frame.
 * The HUD never reads simulation objects directly, so it can be built and tested with a
 * mock state (?mode=hud). World positions are meters: X east, Y up, Z south.
 */

export type V3 = [number, number, number];

export type SoldierState = 'dropship' | 'skydive' | 'alive' | 'downed' | 'dead' | 'eliminated';

export interface HudSquadMember {
  id: number;
  name: string;
  /** Legend id (tether, veil, salvo, bastion, trace) for the portrait. */
  legend: string;
  /** Squad slot color, e.g. '#f2b544' for the player and '#4fc3f7' for the teammate. */
  color: string;
  hp: number;
  maxHp: number;
  shield: number;
  shieldMax: number;
  /** 0 none, 1..4 shield core level (colors in sim/combat/health.ts SHIELD_TIERS). */
  shieldTier: number;
  state: SoldierState;
  /** Downed: bleedout left 0..1. */
  bleed?: number;
  /** Being revived: progress 0..1. */
  revive?: number;
  /** Healing: item and progress 0..1. */
  healing?: { item: HealId; progress: number };
  pos: V3;
  /** View yaw in radians (0 faces -Z, positive turns left toward -X). */
  yaw: number;
}

export interface HudWeaponSlot {
  id: WeaponId;
  name: string;
  /** Weapon tier 0..3, which is also its rarity color (items.ts RARITY). */
  tier: number;
  mag: number;
  magSize: number;
  /** Rounds of its ammo type in the backpack (or the fixed reserve). */
  reserve: number;
  ammo: AmmoType;
}

export interface HudInventory {
  capacity: number;
  slots: { item: ItemId; count: number }[];
  shield: { level: number; charge: number; next: number };
  kdShield: number;
  pack: number;
  weapons: [HudWeaponSlot | null, HudWeaponSlot | null];
  /** Drawn slot or -1. */
  active: number;
  /** The heal the quick-use key will use, and how many of each heal there are. */
  selectedHeal: HealId;
  heals: Record<HealId, number>;
}

export interface HudPlayer extends HudSquadMember {
  /** Shield core charge toward the next level 0..1 (dealing damage fills it). */
  coreCharge: number;
  kdShieldTier: number;
  /** Downed only: the knockdown shield's remaining hit points and whether it is raised. */
  kdShieldHp?: number;
  kdShieldUp?: boolean;
  /** Reviving someone: progress 0..1 and their name. */
  reviving?: { name: string; progress: number };
  /** Ring damage is being taken right now. */
  inRing: boolean;
  kills: number;
  damage: number;
  /** Altitude above ground in the dropship and while skydiving, meters. */
  altitude?: number;
  /** Skydive speed in m/s. */
  fallSpeed?: number;
}

export interface HudRing {
  round: number;
  rounds: number;
  /** 'wait' before a shrink, 'close' while shrinking, 'done' when fully closed. */
  phase: 'wait' | 'close' | 'done';
  /** Seconds until the phase changes. */
  timeLeft: number;
  /**
   * Optional: full length of the current phase in seconds, for the ring progress bar. Without it
   * the HUD uses the largest timeLeft it has seen since the phase began.
   */
  duration?: number;
  center: [number, number];
  radius: number;
  /** Where the current or next shrink ends. */
  next: { center: [number, number]; radius: number };
  /** Ring damage per tick (every 1.5 s) for this round. */
  damage: number;
}

export type FeedKind = 'knock' | 'kill' | 'finish' | 'ring' | 'fall' | 'bleed';

export interface HudFeedEntry {
  id: number;
  /** Match time in seconds when it happened. */
  time: number;
  kind: FeedKind;
  killer?: { name: string; squad: boolean };
  victim: { name: string; squad: boolean };
  weapon?: WeaponId;
  headshot?: boolean;
}

export type PingKind = 'go' | 'enemy' | 'loot' | 'looting' | 'defend' | 'danger';

export interface HudPing {
  id: number;
  kind: PingKind;
  pos: V3;
  /** Who pinged it, and their squad color. */
  owner: string;
  color: string;
  /** Item name for loot pings, 'ENEMY' etc. */
  label?: string;
  /** Seconds since it was placed (pings fade out after about 20 s). */
  age: number;
}

/** A world-space marker drawn as an icon over the 3D view (and on the map). */
export interface HudMarker {
  id: number;
  kind: 'teammate' | 'deathbox' | 'banner' | 'loot' | 'downed';
  pos: V3;
  color?: string;
  label?: string;
}

export interface HudPrompt {
  /** The key to show, already resolved from the bindings ('E', 'F', ...). */
  key: string;
  text: string;
  /** Second line, e.g. 'HOLD TO REVIVE' or a weapon's tier name. */
  sub?: string;
  /** Rarity color for item pickups. */
  color?: string;
  /** Hold progress 0..1 for hold interactions. */
  hold?: number;
}

export interface HudLootItem {
  /** Stable id for the take action. */
  uid: number;
  item: ItemId;
  count: number;
  /** Weapon tier for weapons. */
  tier?: number;
  /** The item would be an upgrade over what the player has. */
  upgrade?: boolean;
}

/** The death box or supply bin being looked into. */
export interface HudLootView {
  title: string;
  /** Owner's legend for death boxes. */
  legend?: string;
  items: HudLootItem[];
}

export interface HudResults {
  placement: number;
  squads: number;
  champion: boolean;
  /** Match length in seconds. */
  time: number;
  squad: {
    name: string;
    legend: string;
    color: string;
    kills: number;
    damage: number;
    knocks: number;
    revives: number;
    survived: number;
  }[];
}

export interface HudState {
  /** Seconds since the match started (dropship launch). */
  time: number;
  phase: 'dropship' | 'playing' | 'ended';
  squadsLeft: number;
  playersAlive: number;
  /** Island size in meters (square, centered on the origin), for the map. */
  mapSize: number;
  player: HudPlayer;
  /** The player's squad including the player (player first). */
  squad: HudSquadMember[];
  inventory: HudInventory;
  ring: HudRing | null;
  /** Dropship path from start to end (x, z), drawn on the map while in the dropship. */
  /** The dropship's route and position; doors is false until it can be left. */
  shipPath?: { from: [number, number]; to: [number, number]; pos: [number, number]; doors?: boolean };
  feed: HudFeedEntry[];
  pings: HudPing[];
  markers: HudMarker[];
  prompt: HudPrompt | null;
  /** Big message in the middle: 'RING CLOSING', 'YOU ARE THE JUMPMASTER', ... */
  banner?: { title: string; sub?: string; color?: string; age: number };
  lootView: HudLootView | null;
  results: HudResults | null;
  /** Which full-screen panel is open. */
  panel: 'none' | 'inventory' | 'map' | 'loot';
  /** Hit markers and damage numbers stay in ui/weaponHud.ts; this is the incoming damage
   * direction indicator: world positions of recent attackers with age in seconds. */
  incoming: { from: V3; age: number }[];
  /** Spectating a teammate after death. */
  spectating?: string;
}

/** Things the player does in HUD panels; the game applies them. */
export type HudAction =
  | { type: 'take'; uid: number }
  | { type: 'drop'; slot: number; count?: number }
  | { type: 'dropWeapon'; slot: 0 | 1 }
  | { type: 'dropEquip'; which: 'shield' | 'kdShield' | 'pack' }
  | { type: 'selectHeal'; item: HealId }
  | { type: 'useHeal'; item: HealId }
  | { type: 'close' }
  | { type: 'mapPing'; x: number; z: number }
  | { type: 'playAgain' }
  | { type: 'toMenu' };
