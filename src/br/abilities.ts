import type { Vector3 } from 'three';
import type { Projectile, ProjectileHit } from '../sim/weapons/projectiles';
import type { Intent, Match } from './match';
import type { Soldier } from './soldier';

/**
 * The contract between the match and legend abilities. The match knows nothing about any
 * one legend: a soldier may carry a Kit (its legend's abilities, run every tick for the
 * player and bots alike) and the match holds world Effects (smoke, domes, rifts, shells)
 * that can block sight lines and bullets. Kits live in src/legends and are attached from
 * outside the match, so this module is types only.
 */

/** One ability slot's state, for the HUD and for bots deciding whether they can use it. */
export interface AbilityState {
  /** Charges ready now, and the most it holds (1 for most abilities). */
  charges: number;
  maxCharges: number;
  /** Recharge progress of the next charge, 0..1 (1 when full). */
  progress: number;
  /** Seconds until the next charge (0 when full). */
  cooldownLeft: number;
  /** Running right now (a phase, a hunt, a rift being stretched): fraction of its time left 0..1, or -1. */
  active: number;
}

/** What a bot sees when it decides whether to use an ability (filled by the bot brain). */
export interface BotSituation {
  /** The brain's current goal: 'fight', 'heal', 'revive', 'ring', 'loot', 'roam', 'follow', ... */
  goal: string;
  target: Soldier | null;
  /** Last known target position (feet) and whether it is in sight right now. */
  targetPos: Vector3 | null;
  targetVisible: boolean;
  targetDist: number;
  /** Seconds since this bot was last hurt. */
  sinceHurt: number;
  /** (hp + shield) / max, 0..1. */
  health: number;
  /** Where it is walking to, if anywhere (the ring's safe point, loot, a teammate). */
  dest: Vector3 | null;
  /** A teammate is down nearby (and who). */
  downedMate: Soldier | null;
  /** 0..1 personality traits. */
  aggression: number;
  skill: number;
}

/** One legend's abilities on one soldier. */
export interface Kit {
  readonly legend: string;
  readonly tactical: AbilityState;
  readonly ultimate: AbilityState;
  /**
   * Every tick before the soldier's weapons: recharge, start abilities from `it.tactical`
   * and `it.ultimate` (pressed this tick), veto firing while busy, and scale movement by
   * multiplying `s.speedMul` (reset to 1 by the match just before).
   */
  tick(s: Soldier, m: Match, dt: number, it: Intent): void;
  /** After the soldier moved this tick (optional). */
  post?(s: Soldier, m: Match, dt: number): void;
  /** The soldier was knocked down or died: stop whatever is running. */
  interrupt?(s: Soldier, m: Match): void;
  /** Bots only: set `it.tactical` / `it.ultimate` (or aim first) when it makes sense. */
  botUse?(s: Soldier, m: Match, sit: BotSituation, it: Intent): void;
}

/**
 * Something an ability left in the world. The match ticks effects after the soldiers and
 * removes them when tick returns false. Rendering is separate (src/render/effectViews.ts
 * maps `kind` to a view).
 */
export interface Effect {
  /** Unique id from match.nextEffectId(). */
  readonly id: number;
  /** View key, e.g. 'smoke', 'dome', 'rift', 'barrage', 'sanctum', 'scan', 'canister'. */
  readonly kind: string;
  readonly owner: Soldier;
  readonly team: number;
  /** Anchor position (views read it every frame). */
  readonly pos: Vector3;
  /** Match time it was made. */
  readonly born: number;
  /** Advance by dt; return false when it is over. */
  tick(m: Match, dt: number): boolean;
  /** Does it block the sight line from a to b (bots use this; smoke)? */
  blocksSight?(a: Vector3, b: Vector3): boolean;
  /**
   * Does it stop this bullet on the segment from `from` along unit `dir` for `len` meters?
   * Return the distance along the segment where it stops, or -1.
   */
  blocksShot?(p: Projectile, from: Vector3, dir: Vector3, len: number): number;
  /** A bullet stopped on it (after blocksShot returned a distance). */
  onShot?(m: Match, hit: ProjectileHit): void;
  /** Revive speed multiplier for a soldier reviving at `pos` (1 when it does not apply). */
  reviveScale?(reviver: Soldier): number;
}

/**
 * Point where segment from `o` along unit `d` first crosses the sphere surface (entering or
 * leaving), or -1 if it does not cross within `len`. Used for domes and shields that stop
 * shots both ways.
 */
export function segmentCrossesSphere(o: Vector3, d: Vector3, len: number, c: Vector3, r: number): number {
  const ox = o.x - c.x;
  const oy = o.y - c.y;
  const oz = o.z - c.z;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const cc = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - cc;
  if (disc < 0) return -1;
  const sq = Math.sqrt(disc);
  const t0 = -b - sq;
  const t1 = -b + sq;
  if (t0 >= 0 && t0 <= len) return t0;
  if (t1 >= 0 && t1 <= len) return t1;
  return -1;
}

/** Does the segment a-b pass within r of c? */
export function segmentNearPoint(a: Vector3, b: Vector3, c: Vector3, r: number): boolean {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const l2 = abx * abx + aby * aby + abz * abz;
  let t = l2 > 0 ? ((c.x - a.x) * abx + (c.y - a.y) * aby + (c.z - a.z) * abz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = a.x + abx * t - c.x;
  const dy = a.y + aby * t - c.y;
  const dz = a.z + abz * t - c.z;
  return dx * dx + dy * dy + dz * dz <= r * r;
}
