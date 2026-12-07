import type { Effect } from '../../br/abilities';
import type { MatchEvent } from '../../br/match';
import type { Soldier } from '../../br/soldier';
import { BASTION_VIEWS } from './bastion';
import { SALVO_VIEWS } from './salvo';
import { TRACE_VIEWS } from './trace';
import type { EffectView, KitView, LegendViewCtx, LegendViews, PlayerOverlay } from './types';
import { VEIL_VIEWS } from './veil';

export type { EffectView, KitView, LegendViewCtx, LegendViews, PlayerOverlay } from './types';

const ALL: Record<string, LegendViews> = {
  veil: VEIL_VIEWS,
  salvo: SALVO_VIEWS,
  bastion: BASTION_VIEWS,
  trace: TRACE_VIEWS,
};

/**
 * Every legend's visuals in a match: effect views synced to `match.effects`, a kit view on
 * each soldier whose legend has one, the local player's overlay, and event hooks.
 */
export class LegendVisuals {
  private readonly effectViews = new Map<number, { e: Effect; v: EffectView }>();
  private readonly kitViews = new Map<number, KitView>();
  private overlay: PlayerOverlay | null = null;
  private readonly factories = new Map<string, (e: Effect, ctx: LegendViewCtx) => EffectView>();

  constructor(soldiers: readonly Soldier[], ctx: LegendViewCtx) {
    for (const views of Object.values(ALL)) for (const [k, f] of Object.entries(views.effects ?? {})) this.factories.set(k, f);
    for (const s of soldiers) {
      const make = ALL[s.legend]?.kit;
      if (make) this.kitViews.set(s.id, make(s, ctx));
    }
    const ov = ALL[ctx.me.legend]?.overlay;
    if (ov) this.overlay = ov(ctx);
  }

  /** Match events, once each (call after every simulation tick). */
  onEvents(events: readonly MatchEvent[], ctx: LegendViewCtx) {
    for (const views of Object.values(ALL)) if (views.onEvent) for (const e of events) views.onEvent(e, ctx);
  }

  /** Once per rendered frame. */
  update(effects: readonly Effect[], soldiers: readonly Soldier[], dt: number, ctx: LegendViewCtx) {
    const live = new Set<number>();
    for (const e of effects) {
      live.add(e.id);
      let rec = this.effectViews.get(e.id);
      if (!rec) {
        const make = this.factories.get(e.kind);
        if (!make) continue;
        rec = { e, v: make(e, ctx) };
        this.effectViews.set(e.id, rec);
      }
      rec.v.update(e, dt, ctx);
    }
    for (const [id, rec] of this.effectViews)
      if (!live.has(id)) {
        rec.v.dispose();
        this.effectViews.delete(id);
      }
    for (const s of soldiers) this.kitViews.get(s.id)?.update(s, dt, ctx);
    this.overlay?.update(dt, ctx);
  }

  dispose() {
    for (const rec of this.effectViews.values()) rec.v.dispose();
    for (const v of this.kitViews.values()) v.dispose();
    this.overlay?.dispose();
    this.effectViews.clear();
    this.kitViews.clear();
    this.overlay = null;
  }
}
