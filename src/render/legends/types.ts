import type { PerspectiveCamera, Scene } from 'three';
import type { Effect } from '../../br/abilities';
import type { Match, MatchEvent } from '../../br/match';
import type { Soldier } from '../../br/soldier';
import type { WeaponFx } from '../weaponFx';

/**
 * What legend visuals get from the game every frame. Views add their own objects to
 * `scene` (and remove them in dispose); screen overlays go into `hud`.
 */
export interface LegendViewCtx {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly match: Match;
  /** The local player's soldier. */
  readonly me: Soldier;
  /** Absolutely positioned layer over the canvas for screen overlays. */
  readonly hud: HTMLElement;
  /** Impacts, tracers and hit sparks (shared with the guns). */
  readonly fx: WeaponFx;
  /** Add camera shake (trauma 0..1, decays by itself). */
  shake(amount: number): void;
  /** The local player is looking through their own eyes right now. */
  readonly firstPerson: boolean;
  /** Interpolation between the last two simulation ticks, 0..1. */
  readonly alpha: number;
  /** Seconds since the page started (for shader time). */
  readonly time: number;
}

/** A view of one effect; created when the effect appears and disposed when it is gone. */
export interface EffectView {
  update(e: Effect, dt: number, ctx: LegendViewCtx): void;
  dispose(): void;
}

/** Extra visuals on one soldier carrying the kit (gun shield, phase shimmer, aura). */
export interface KitView {
  update(s: Soldier, dt: number, ctx: LegendViewCtx): void;
  dispose(): void;
}

/** Screen and world overlays while the local player plays this legend (footprints, vignette, warnings). */
export interface PlayerOverlay {
  update(dt: number, ctx: LegendViewCtx): void;
  dispose(): void;
}

export interface LegendViews {
  /** Views for this legend's effects, by Effect.kind. */
  effects?: Record<string, (e: Effect, ctx: LegendViewCtx) => EffectView>;
  /** Made once for every soldier with this legend. */
  kit?: (s: Soldier, ctx: LegendViewCtx) => KitView;
  /** Made once when the local player plays this legend. */
  overlay?: (ctx: LegendViewCtx) => PlayerOverlay;
  /** Every match event once (sounds, flashes, shakes); check the soldier's legend yourself. */
  onEvent?(e: MatchEvent, ctx: LegendViewCtx): void;
}
