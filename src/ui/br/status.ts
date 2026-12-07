import { CORE_CHARGE, HEAL_ORDER, type HealId, ITEMS } from '../../br/items';
import { SHIELD_TIERS } from '../../sim/combat/health';
import { Arc, Att, Bar, clamp01, el, Flag, keyLabel, MINT, RED, Sty, Txt, Vis } from './dom';
import type { HudSquadMember, HudState } from './hudState';
import { glyph, healColor, healIcon, kdShieldIcon, legendIcon, packIcon } from './icons';

/**
 * Bottom left: the player's status (portrait, name, segmented shield in the core's color,
 * health with a trailing damage ghost, core charge, down shield and pack levels) with the
 * squad cards stacked above it. Bottom center-left: the heal selector.
 */

const SEG = 25;
const SEGS = 5;

const tierColor = (t: number) => SHIELD_TIERS[Math.max(0, Math.min(SHIELD_TIERS.length - 1, t))].color;

/** Five shield segments of 25 points; the ones past the core's maximum are hidden. */
class ShieldBar {
  private readonly fills: Bar[] = [];
  private readonly slots: Vis[] = [];
  private readonly empty: Flag[] = [];
  private readonly color: Sty;

  constructor(parent: HTMLElement, cls: string) {
    const row = el('div', cls, parent);
    this.color = new Sty(row, '--tier');
    for (let i = 0; i < SEGS; i++) {
      const slot = el('i', '', row);
      this.slots.push(new Vis(slot));
      this.empty.push(new Flag(slot, 'e'));
      this.fills.push(new Bar(el('b', '', slot)));
    }
  }

  set(shield: number, max: number, tier: number) {
    this.color.set(tierColor(tier));
    const n = Math.min(SEGS, Math.round(max / SEG));
    for (let i = 0; i < SEGS; i++) {
      const on = i < n;
      this.slots[i].set(on);
      if (!on) continue;
      const f = clamp01((shield - i * SEG) / SEG);
      this.fills[i].set(f);
      this.empty[i].set(f <= 0);
    }
  }
}

export class PlayerStatus {
  readonly el: HTMLElement;
  private readonly name: Txt;
  private readonly color: Sty;
  private readonly tier: Sty;
  private readonly glyph: HTMLElement;
  private legend = '';
  private readonly shield: ShieldBar;
  private readonly hp: Bar;
  private readonly ghost: Bar;
  private readonly low: Flag;
  private readonly core: Bar;
  private readonly coreColor: Sty;
  private readonly coreVis: Vis;
  private readonly kd: HTMLElement;
  private readonly pack: HTMLElement;
  private kdLevel = -1;
  private packLevel = -1;
  private ghostF = 1;
  private lastF = 1;
  private hold = 0;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-status', parent);
    const pf = el('div', 'br-pf', this.el);
    this.color = new Sty(this.el, '--pc');
    this.glyph = el('div', 'br-pf-glyph', pf);
    this.tier = new Sty(el('div', 'br-pf-tier', pf), 'background');
    const main = el('div', 'br-st-main', this.el);
    const top = el('div', 'br-st-top', main);
    this.name = new Txt(el('span', 'br-st-name', top));
    const eq = el('span', 'br-st-eq', top);
    this.kd = el('i', '', eq);
    this.pack = el('i', '', eq);
    this.shield = new ShieldBar(main, 'br-sh');
    const hp = el('div', 'br-hp', main);
    this.ghost = new Bar(el('b', 'g', hp));
    this.hp = new Bar(el('b', 'f', hp));
    this.low = new Flag(this.el, 'low');
    const core = el('div', 'br-core', main);
    this.coreVis = new Vis(core);
    const cf = el('b', '', core);
    this.core = new Bar(cf);
    this.coreColor = new Sty(cf, 'background');
  }

  update(st: HudState, dt: number) {
    const p = st.player;
    this.name.set(p.name);
    this.color.set(p.color);
    if (p.legend !== this.legend) {
      this.legend = p.legend;
      this.glyph.innerHTML = legendIcon(p.legend);
    }
    this.tier.set(tierColor(p.shieldTier));
    this.shield.set(p.shield, p.shieldMax, p.shieldTier);

    // Health with a ghost that holds briefly, then drains to the new value.
    const f = p.maxHp > 0 ? clamp01(p.hp / p.maxHp) : 0;
    if (f < this.lastF - 1e-4) this.hold = 0.45;
    this.lastF = f;
    if (f >= this.ghostF) this.ghostF = f;
    else if ((this.hold -= dt) <= 0) this.ghostF = Math.max(f, this.ghostF - dt * 0.9);
    this.hp.set(f);
    this.ghost.set(this.ghostF);
    this.low.set(p.state === 'alive' && f <= 0.3);

    // Hidden when the next level cannot be reached by charging (items.ts CORE_CHARGE).
    const maxed = !Number.isFinite(CORE_CHARGE[p.shieldTier + 1] ?? Infinity);
    this.coreVis.set(p.shieldTier > 0 && !maxed);
    this.core.set(p.coreCharge);
    this.coreColor.set(tierColor(p.shieldTier + 1));

    if (p.kdShieldTier !== this.kdLevel) {
      this.kdLevel = p.kdShieldTier;
      this.kd.innerHTML = kdShieldIcon(p.kdShieldTier);
    }
    const pack = st.inventory.pack;
    if (pack !== this.packLevel) {
      this.packLevel = pack;
      this.pack.innerHTML = packIcon(pack);
    }
  }
}

class MateCard {
  readonly el: HTMLElement;
  private readonly vis: Vis;
  private readonly state: Att;
  private readonly rev: Flag;
  private readonly color: Sty;
  private readonly name: Txt;
  private readonly tag: Txt;
  private readonly glyph: HTMLElement;
  private legend = '';
  private readonly shield: ShieldBar;
  private readonly hp: Bar;
  private readonly badge: Vis;
  private readonly ring: Arc;
  private readonly ringVis: Vis;
  private readonly ringColor: Sty;
  private readonly ico: HTMLElement;
  private icoKey = '';

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-mate br-off', parent);
    this.vis = new Vis(this.el);
    this.state = new Att(this.el, 'data-state');
    this.rev = new Flag(this.el, 'rev');
    this.color = new Sty(this.el, '--pc');
    const pf = el('div', 'br-mate-pf', this.el);
    this.glyph = el('div', 'br-pf-glyph', pf);
    const main = el('div', 'br-mate-main', this.el);
    const top = el('div', 'br-mate-top', main);
    this.name = new Txt(el('span', 'br-mate-name', top));
    this.tag = new Txt(el('span', 'br-mate-tag', top));
    this.shield = new ShieldBar(main, 'br-mate-sh');
    this.hp = new Bar(el('b', '', el('div', 'br-mate-hp', main)));
    const badge = el(
      'div',
      'br-mate-st',
      this.el,
      '<svg viewBox="-15 -15 30 30" aria-hidden="true"><circle class="bg" r="12.5"/><circle class="fg" r="12.5" pathLength="100"/></svg>',
    );
    this.badge = new Vis(badge);
    const fg = badge.querySelector('.fg') as SVGElement;
    this.ring = new Arc(fg);
    this.ringVis = new Vis(fg);
    this.ringColor = new Sty(fg, 'stroke');
    this.ico = el('div', 'br-mate-ico', badge);
  }

  hide() {
    this.vis.set(false);
  }

  update(m: HudSquadMember) {
    this.vis.set(true);
    this.state.set(m.state);
    this.rev.set(m.state === 'downed' && m.revive !== undefined);
    this.color.set(m.color);
    this.name.set(m.name);
    if (m.legend !== this.legend) {
      this.legend = m.legend;
      this.glyph.innerHTML = legendIcon(m.legend);
    }
    this.shield.set(m.shield, m.shieldMax, m.shieldTier);
    this.hp.set(m.maxHp > 0 ? m.hp / m.maxHp : 0);

    let tag = '';
    let icon = '';
    let ring = -1;
    let ringColor = '';
    switch (m.state) {
      case 'downed':
        if (m.revive !== undefined) {
          tag = 'REVIVING';
          icon = 'revive';
          ring = m.revive;
          ringColor = MINT;
        } else {
          tag = 'DOWNED';
          icon = 'plus';
          ring = m.bleed ?? 1;
          ringColor = RED;
        }
        break;
      case 'dead':
        tag = 'KILLED';
        icon = 'x';
        break;
      case 'eliminated':
        tag = 'ELIMINATED';
        icon = 'x';
        break;
      case 'dropship':
        tag = 'DROPSHIP';
        icon = 'ship';
        break;
      case 'skydive':
        tag = 'SKYDIVING';
        icon = 'chute';
        break;
      default:
        if (m.healing) {
          icon = `heal:${m.healing.item}`;
          ring = m.healing.progress;
          ringColor = healColor(m.healing.item);
        }
    }
    this.tag.set(tag);
    this.badge.set(icon !== '');
    if (icon !== this.icoKey) {
      this.icoKey = icon;
      this.ico.innerHTML = icon.startsWith('heal:')
        ? healIcon(icon.slice(5) as HealId)
        : icon
          ? glyph(icon as 'plus' | 'revive' | 'x' | 'ship' | 'chute')
          : '';
      this.ico.dataset.icon = icon.startsWith('heal:') ? 'heal' : icon;
    }
    this.ringVis.set(ring >= 0);
    if (ring >= 0) {
      this.ring.set(ring);
      this.ringColor.set(ringColor);
    }
  }
}

export class SquadCards {
  readonly el: HTMLElement;
  private readonly cards: MateCard[] = [];

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-squad', parent);
    for (let i = 0; i < 3; i++) this.cards.push(new MateCard(this.el));
  }

  update(st: HudState) {
    let k = 0;
    for (const m of st.squad) {
      if (m.id === st.player.id || k >= this.cards.length) continue;
      this.cards[k++].update(m);
    }
    for (; k < this.cards.length; k++) this.cards[k].hide();
  }
}

export class HealSelector {
  readonly el: HTMLElement;
  private readonly main: HTMLElement;
  private readonly count: Txt;
  private readonly empty: Flag;
  private readonly name: Txt;
  private readonly color: Sty;
  private readonly others: { el: HTMLElement; ico: HTMLElement; n: Txt; zero: Flag; id: HealId | '' }[] = [];
  private selected: HealId | '' = '';

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-heal', parent);
    this.color = new Sty(this.el, '--hc');
    el('div', 'br-heal-key', this.el, keyLabel('heal', 'H'));
    const tile = el('div', 'br-heal-tile', this.el);
    this.main = el('div', 'br-heal-ico', tile);
    this.count = new Txt(el('b', 'br-heal-n', tile));
    this.empty = new Flag(this.el, 'empty');
    const list = el('div', 'br-heal-list', this.el);
    for (let i = 0; i < HEAL_ORDER.length - 1; i++) {
      const o = el('div', 'br-heal-o', list);
      const ico = el('i', '', o);
      this.others.push({ el: o, ico, n: new Txt(el('b', '', o)), zero: new Flag(o, 'zero'), id: '' });
    }
    this.name = new Txt(el('div', 'br-heal-name', this.el));
  }

  update(st: HudState) {
    const inv = st.inventory;
    const sel = inv.selectedHeal;
    if (sel !== this.selected) {
      this.selected = sel;
      this.main.innerHTML = healIcon(sel);
      this.name.set(ITEMS[sel].name);
      this.color.set(healColor(sel));
      let k = 0;
      for (const h of HEAL_ORDER) {
        if (h === sel) continue;
        const o = this.others[k++];
        o.id = h;
        o.ico.innerHTML = healIcon(h);
      }
    }
    const n = inv.heals[sel] ?? 0;
    this.count.set(n);
    this.empty.set(n <= 0);
    for (const o of this.others) {
      if (!o.id) continue;
      const c = inv.heals[o.id] ?? 0;
      o.n.set(c);
      o.zero.set(c <= 0);
    }
  }
}
