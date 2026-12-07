/**
 * Health and shields (RESEARCH 5.1): 100 health for everyone, shield cores of 50 / 75 / 100
 * (L1 white, L2 blue, L3 purple) and 125 red. Shields soak damage first; nothing overflows
 * back into shields, and ring damage skips them.
 */
export const SHIELD_TIERS = [
  { max: 0, color: '#8a9099', name: 'NONE' },
  { max: 50, color: '#e8ecef', name: 'LEVEL 1' },
  { max: 75, color: '#3d9bff', name: 'LEVEL 2' },
  { max: 100, color: '#b25cff', name: 'LEVEL 3' },
  { max: 125, color: '#ff4b4b', name: 'LEVEL 4' },
] as const;

export interface DamageResult {
  shield: number;
  health: number;
  /** The shield went from above zero to zero on this hit. */
  broke: boolean;
  killed: boolean;
  /** Shield tier color of the part that took damage (health hits are white). */
  tier: number;
}

export class Health {
  hp: number;
  maxHp: number;
  shield: number;
  tier: number;

  constructor(tier = 3, maxHp = 100) {
    this.maxHp = maxHp;
    this.hp = maxHp;
    this.tier = tier;
    this.shield = this.shieldMax;
  }

  get shieldMax() {
    return SHIELD_TIERS[this.tier].max;
  }

  get ehp() {
    return this.hp + this.shield;
  }

  get alive() {
    return this.hp > 0;
  }

  reset(tier = this.tier) {
    this.tier = tier;
    this.hp = this.maxHp;
    this.shield = this.shieldMax;
  }

  /** Apply damage; `bypassShield` for ring damage. */
  damage(amount: number, bypassShield = false): DamageResult {
    const res: DamageResult = { shield: 0, health: 0, broke: false, killed: false, tier: 0 };
    if (this.hp <= 0 || amount <= 0) return res;
    let left = amount;
    if (!bypassShield && this.shield > 0) {
      const s = Math.min(this.shield, left);
      this.shield -= s;
      left -= s;
      res.shield = s;
      res.tier = this.tier;
      if (this.shield <= 1e-6) {
        this.shield = 0;
        res.broke = true;
      }
    }
    if (left > 0) {
      const h = Math.min(this.hp, left);
      this.hp -= h;
      res.health = h;
      if (this.hp <= 1e-6) {
        this.hp = 0;
        res.killed = true;
      }
    }
    return res;
  }
}
