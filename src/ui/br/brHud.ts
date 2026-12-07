import type { PerspectiveCamera } from 'three';
import type { Island } from '../../br/island';
import './br.css';
import { Compass } from './compass';
import { el, Flag, Vis } from './dom';
import { Counters, KillFeed } from './feed';
import { FullMap } from './fullMap';
import type { HudAction, HudState } from './hudState';
import { Minimap } from './minimap';
import { ActionRing, Banner, Downed, DropPanel, Prompt, RingGlow, Spectate } from './overlays';
import { Inventory, LootView, Results, Tooltip } from './panels';
import { HealSelector, PlayerStatus, SquadCards } from './status';
import { DamageArcs, WorldMarkers } from './world';

export { renderIslandMap } from './islandMap';

/** Reference layout size: every group is designed at 1600x900 and scaled from its anchor. */
const REF_W = 1600;
const REF_H = 900;
/** Unscaled size of the tallest panel (the map) and the widest one (the inventory). */
const PANEL_H = 816;
const PANEL_W = 1080;

/**
 * The battle royale HUD. Build it once with the island, call update() every rendered frame with
 * the match snapshot, and listen to onAction for what the player does in the panels. The DOM is
 * built up front; update() writes only values that changed, and the minimap canvas redraws at
 * most 30 times a second.
 *
 * Layout: minimap and ring info top left, compass top center, counters and kill feed top right,
 * squad and player status bottom left, heal selector bottom center-left (right of the ability
 * tiles), prompt and action ring under the crosshair. The weapon panel (bottom right) and the
 * ability tiles belong to other modules and are left room.
 */
export class BrHud {
  onAction: (a: HudAction) => void = () => {};
  readonly el: HTMLElement;
  private w = 0;
  private h = 0;
  private dpr = 0;
  private s = 1;
  private lastPanel = '';

  private readonly pnlOn: Flag;
  private readonly resOn: Flag;
  private readonly glow: RingGlow;
  private readonly world: WorldMarkers;
  private readonly downed: Downed;
  private readonly dmg: DamageArcs;
  private readonly minimap: Minimap;
  private readonly compass: Compass;
  private readonly spectate: Spectate;
  private readonly banner: Banner;
  private readonly counters: Counters;
  private readonly feed: KillFeed;
  private readonly squad: SquadCards;
  private readonly status: PlayerStatus;
  private readonly heal: HealSelector;
  private readonly healVis: Vis;
  private readonly action: ActionRing;
  private readonly prompt: Prompt;
  private readonly drop: DropPanel;
  private readonly map: FullMap;
  private readonly inv: Inventory;
  private readonly loot: LootView;
  private readonly results: Results;
  private readonly tip: Tooltip;
  private readonly mapVis: Vis;
  private readonly invVis: Vis;
  private readonly lootVis: Vis;
  private readonly resVis: Vis;

  constructor(root: HTMLElement, island: Island) {
    this.el = el('div', 'br-hud', root);
    const emit = (a: HudAction) => this.onAction(a);
    this.pnlOn = new Flag(this.el, 'br-pnl-on');
    this.resOn = new Flag(this.el, 'br-res-on');

    this.glow = new RingGlow(this.el);
    this.world = new WorldMarkers(this.el);
    this.downed = new Downed(this.el);
    this.dmg = new DamageArcs(this.el);

    this.minimap = new Minimap(el('div', 'br-a br-tl', this.el), island);
    this.compass = new Compass(el('div', 'br-a br-tc', this.el));
    this.spectate = new Spectate(this.el);
    this.banner = new Banner(this.el);
    const tr = el('div', 'br-a br-tr', this.el);
    this.counters = new Counters(tr);
    this.feed = new KillFeed(tr);
    const bl = el('div', 'br-a br-bl', this.el);
    this.squad = new SquadCards(bl);
    this.status = new PlayerStatus(bl);
    const healA = el('div', 'br-a br-heal-a', this.el);
    this.healVis = new Vis(healA);
    this.heal = new HealSelector(healA);
    this.action = new ActionRing(this.el);
    this.prompt = new Prompt(this.el);
    this.drop = new DropPanel(this.el);

    this.tip = new Tooltip(this.el);
    this.map = new FullMap(this.el, island, emit);
    this.inv = new Inventory(this.el, this.tip, emit);
    this.loot = new LootView(this.el, this.tip, emit);
    this.results = new Results(this.el, emit);
    // The tooltip floats above every panel.
    this.el.appendChild(this.tip.el);
    this.mapVis = new Vis(this.map.el);
    this.invVis = new Vis(this.inv.el);
    this.lootVis = new Vis(this.loot.el);
    this.resVis = new Vis(this.results.el);
  }

  update(state: HudState, cam: PerspectiveCamera, width: number, height: number, dt: number): void {
    const dpr = window.devicePixelRatio || 1;
    if (width !== this.w || height !== this.h || dpr !== this.dpr) this.resize(width, height, dpr);
    const st = state;

    const res = st.results;
    this.resOn.set(!!res);
    this.resVis.set(!!res);
    if (res) {
      this.tip.hide();
      this.results.update(res);
      return;
    }

    const panel = st.panel;
    if (panel !== this.lastPanel) {
      this.lastPanel = panel;
      this.tip.hide();
    }
    this.pnlOn.set(panel !== 'none');
    this.mapVis.set(panel === 'map');
    this.invVis.set(panel === 'inventory');
    this.lootVis.set(panel === 'loot' && !!st.lootView);

    if (panel === 'none') {
      cam.updateMatrixWorld();
      this.world.update(st, cam, width, height, this.s);
      this.dmg.update(st);
      this.prompt.update(st.prompt);
      this.action.update(st);
    }
    if (panel === 'map') this.map.update(st);
    else {
      this.compass.update(st);
      this.minimap.update(st, cam, dt);
    }
    if (panel === 'inventory') this.inv.update(st);
    if (panel === 'loot') this.loot.update(st);

    this.counters.update(st);
    this.feed.update(st);
    this.squad.update(st);
    this.status.update(st, dt);
    const canHeal = st.player.state === 'alive';
    this.healVis.set(canHeal);
    if (canHeal) this.heal.update(st);
    this.banner.update(st.banner);
    this.downed.update(st);
    this.drop.update(st);
    this.spectate.update(st);
    this.glow.update(st);
  }

  private resize(w: number, h: number, dpr: number) {
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    // Linear with the window above the reference, gentler below it so 720p stays readable.
    const raw = Math.min(w / REF_W, h / REF_H);
    this.s = Math.max(0.7, raw < 1 ? 1 - (1 - raw) * 0.7 : raw);
    this.el.style.setProperty('--s', this.s.toFixed(4));
    // Panels use the same scale unless the largest (the map is the tallest, the inventory the
    // widest) would not fit the window.
    const sp = Math.min(this.s, (h - 24) / PANEL_H, (w - 24) / PANEL_W);
    this.el.style.setProperty('--sp', sp.toFixed(4));
    this.minimap.resize(this.s, dpr);
    this.map.resize(sp, dpr);
  }

  dispose(): void {
    this.world.clear();
    this.el.remove();
    this.onAction = () => {};
  }
}
