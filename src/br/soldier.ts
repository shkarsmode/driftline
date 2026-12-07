import { Vector3 } from 'three';
import { Health } from '../sim/combat/health';
import { type Capsule, type HitTarget, humanoidCapsules } from '../sim/combat/hitbox';
import { Mover } from '../sim/movement/mover';
import type { PhysicsWorld } from '../sim/physics';
import { WeaponController } from '../sim/weapons/weapon';
import type { Kit } from './abilities';
import { Inventory } from './inventory';
import { type HealId, ITEMS, KD_SHIELD_HP } from './items';
import { Skydive } from './skydive';

export type SoldierState = 'dropship' | 'skydive' | 'alive' | 'downed' | 'dead';

/** Bleed-out time for the 1st, 2nd, 3rd and later knocks in a match (RESEARCH 5.3). */
export const BLEED_TIMES = [90, 60, 30, 15];
export const REVIVE_TIME = 5;
export const REVIVE_RANGE = 2.8;
/** Health after a revive (RESEARCH 5.3: 20% of max). */
export const REVIVE_HP = 20;
/** Knockdown shield arc in front of a downed soldier (RESEARCH 6.5: 120 degrees). */
export const KD_ARC = (120 * Math.PI) / 180;
/** Moving while healing (RESEARCH 5.2 and 6.5). */
export const HEAL_MOVE_SCALE = 0.6;

export interface SoldierStats {
  kills: number;
  knocks: number;
  damage: number;
  revives: number;
  /** Match time of death, or -1. */
  diedAt: number;
}

/**
 * One fighter in a match: the player or a bot. It owns the same Mover and WeaponController
 * the lab uses, its health and shields, its inventory, and the downed, revive and heal
 * state. The match drives it and resolves everything between soldiers.
 */
export class Soldier implements HitTarget {
  readonly mover: Mover;
  readonly wc: WeaponController;
  readonly health = new Health(1);
  readonly inv = new Inventory();
  readonly skydive: Skydive;
  state: SoldierState = 'dropship';
  /** View angles, radians (the player's come from the mouse, bots aim with them). */
  yaw = 0;
  pitch = 0;

  // Downed.
  bleedHp = 100;
  bleedLeft = 0;
  bleedMax = 0;
  knockCount = 0;
  kdHp = 0;
  kdUp = false;
  /** Who knocked this soldier (gets the kill if they bleed out). */
  knockedBy = -1;
  /** Revive in progress on this soldier: by whom and how far. */
  revivedBy: Soldier | null = null;
  reviveT = 0;
  /** This soldier is reviving someone. */
  reviving: Soldier | null = null;

  /** Heal in progress. */
  healing: { item: HealId; t: number; time: number } | null = null;

  // Hit target.
  center = new Vector3();
  radius = 1.2;
  capsules: Capsule[] = [];
  readonly stats: SoldierStats = { kills: 0, knocks: 0, damage: 0, revives: 0, diedAt: -1 };
  /** Recent attackers for the incoming-damage indicator: position and match time. */
  readonly incoming: { from: Vector3; at: number }[] = [];
  /** Ring damage timer. */
  ringClock = 0;
  inRing = false;
  /** Id of the death box this soldier left. */
  boxId = -1;
  /** Seconds spent in deep water (out of bounds). */
  deepWater = 0;

  // Legend abilities.
  /** This soldier's legend kit, attached from outside the match (src/legends). */
  kit: Kit | null = null;
  /** Seconds left out of phase: bullets pass through, no damage, cannot shoot. */
  phased = 0;
  /** Movement multiplier from abilities this tick (the match resets it to 1 before the kit runs). */
  speedMul = 1;
  /** Shown to other teams through walls: team id to match time it ends. */
  readonly revealed = new Map<number, number>();

  constructor(
    readonly id: number,
    public team: number,
    readonly name: string,
    readonly legend: string,
    readonly isBot: boolean,
    phys: PhysicsWorld,
    /** The player's soldier shares the PlayerCombat weapon controller. */
    wc?: WeaponController,
  ) {
    this.mover = new Mover(phys);
    this.wc = wc ?? new WeaponController(1000 + id);
    this.skydive = new Skydive(this.mover);
  }

  /** Counts as a hit target: on the ground, standing or downed (skydivers cannot be hit). */
  get alive(): boolean {
    return this.state === 'alive' || this.state === 'downed';
  }

  get downed() {
    return this.state === 'downed';
  }

  /** Out of phase: bullets and hit scans pass through. */
  get intangible() {
    return this.phased > 0;
  }

  /** Is this soldier revealed to a team at match time `now`? */
  revealedTo(team: number, now: number): boolean {
    return (this.revealed.get(team) ?? -1) > now;
  }

  /** Can fight: standing on the island or still in the air. */
  get standing() {
    return this.state === 'alive' || this.state === 'skydive' || this.state === 'dropship';
  }

  get eye(): Vector3 {
    return this._eye.copy(this.mover.pos).setY(this.mover.pos.y + this.mover.eyeHeight);
  }
  private readonly _eye = new Vector3();

  /** Unit aim direction from the view angles. */
  aimDir(out: Vector3): Vector3 {
    const cp = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
  }

  /** Refresh the capsules from the mover (call once per tick before bullets move). */
  updateHitbox() {
    const m = this.mover;
    const h = this.downed ? 0.95 : m.height() * (1.83 / m.p.standHeight);
    humanoidCapsules(this.capsules, m.pos, this.yaw, h);
    this.center.set(m.pos.x, m.pos.y + h * 0.5, m.pos.z);
    this.radius = h * 0.62;
  }

  /** Equip the starting kit (RESEARCH 5.2): level 1 shield core and down shield, 4 patches, 4 stims. */
  starterKit() {
    this.inv.shieldLevel = 1;
    this.inv.kdLevel = 1;
    this.inv.add('patch', 4);
    this.inv.add('stim', 4);
    this.health.tier = 1;
    this.health.hp = this.health.maxHp;
    this.health.shield = this.health.shieldMax;
  }

  /** Set the shield core level, keeping shield points (capped to the new max). */
  setShieldLevel(level: number, shield?: number) {
    this.inv.shieldLevel = level;
    this.health.tier = level;
    this.health.shield = Math.min(this.health.shieldMax, shield ?? this.health.shield);
  }

  /** Go down: bleed-out timer by knock count, down shield up to its level's hit points. */
  knock(by: number) {
    this.state = 'downed';
    this.bleedHp = 100;
    this.bleedMax = BLEED_TIMES[Math.min(BLEED_TIMES.length - 1, this.knockCount)];
    this.bleedLeft = this.bleedMax;
    this.knockCount++;
    this.kdHp = KD_SHIELD_HP[this.inv.kdLevel] ?? 0;
    this.kdUp = false;
    this.knockedBy = by;
    this.health.shield = 0;
    this.healing = null;
    this.stopReviving();
    this.mover.state = 'knocked';
    this.mover.control = null;
    this.wc.select(-1);
  }

  /** Back on their feet after a revive. */
  revive() {
    this.state = 'alive';
    this.health.hp = REVIVE_HP;
    this.revivedBy = null;
    this.reviveT = 0;
    this.kdUp = false;
    this.mover.state = 'ground';
  }

  stopReviving() {
    if (this.reviving) {
      if (this.reviving.revivedBy === this) {
        this.reviving.revivedBy = null;
        this.reviving.reviveT = 0;
      }
      this.reviving = null;
    }
  }

  /**
   * Does the raised down shield stop a shot coming from `from`? It covers an arc in front
   * of where the downed soldier faces.
   */
  kdBlocks(from: Vector3): boolean {
    if (!this.downed || !this.kdUp || this.kdHp <= 0) return false;
    const dx = from.x - this.mover.pos.x;
    const dz = from.z - this.mover.pos.z;
    const facingX = -Math.sin(this.yaw);
    const facingZ = -Math.cos(this.yaw);
    const len = Math.hypot(dx, dz) || 1;
    return (dx * facingX + dz * facingZ) / len >= Math.cos(KD_ARC / 2);
  }

  /** Can this heal be used now (has one, something to restore, a shield core for shields)? */
  canHeal(item: HealId): boolean {
    if (this.state !== 'alive' || this.inv.count(item) <= 0) return false;
    const h = ITEMS[item].heal!;
    const needHp = h.health > 0 && this.health.hp < this.health.maxHp;
    const needSh = h.shield > 0 && this.inv.shieldLevel > 0 && this.health.shield < this.health.shieldMax;
    return needHp || needSh;
  }

  startHeal(item: HealId): boolean {
    if (this.healing || !this.canHeal(item)) return false;
    this.healing = { item, t: 0, time: ITEMS[item].heal!.time };
    this.wc.select(-1);
    return true;
  }

  /** Advance the heal; applies it when done and returns the item used on that tick. */
  tickHeal(dt: number): HealId | null {
    const h = this.healing;
    if (!h) return null;
    if (this.state !== 'alive') {
      this.healing = null;
      return null;
    }
    h.t += dt;
    if (h.t < h.time) return null;
    const def = ITEMS[h.item].heal!;
    this.healing = null;
    if (this.inv.remove(h.item, 1) < 1) return null;
    this.health.hp = Math.min(this.health.maxHp, this.health.hp + def.health);
    if (this.inv.shieldLevel > 0) this.health.shield = Math.min(this.health.shieldMax, this.health.shield + def.shield);
    return h.item;
  }

  cancelHeal() {
    this.healing = null;
  }
}
