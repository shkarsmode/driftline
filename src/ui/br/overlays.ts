import { ITEMS, KD_SHIELD_HP, RARITY } from '../../br/items';
import { ACCENT, Arc, Bar, clamp01, el, Flag, keyLabel, MINT, Sty, Txt, Vis } from './dom';
import type { HudPrompt, HudState } from './hudState';
import { glyph, healColor, healIcon } from './icons';

/**
 * Center-screen overlays: the interaction prompt under the crosshair, the healing and reviving
 * progress ring, the big banner, the downed state, the dropship and skydive readout, the
 * spectating label and the edge glow while ring damage is being taken.
 */

const INK = '#e9edf2';

/** `[E] PICK UP WASP`: key cap with a hold ring, rarity bar, optional second line. */
export class Prompt {
  readonly el: HTMLElement;
  private readonly vis: Vis;
  private readonly key: Txt;
  private readonly longKey: Flag;
  private readonly text: Txt;
  private readonly sub: Txt;
  private readonly subVis: Vis;
  private readonly color: Sty;
  private readonly ring: Arc;
  private readonly hold: Flag;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-a br-prompt-a br-off', parent);
    this.vis = new Vis(this.el);
    const p = el('div', 'br-prompt', this.el);
    this.color = new Sty(p, '--c');
    const cap = el(
      'div',
      'br-prompt-key',
      p,
      '<svg viewBox="-20 -20 40 40" aria-hidden="true"><circle class="bg" r="18"/><circle class="fg" r="18" pathLength="100"/></svg>',
    );
    this.ring = new Arc(cap.querySelector('.fg') as SVGElement);
    this.hold = new Flag(cap, 'hold');
    this.longKey = new Flag(cap, 'long');
    this.key = new Txt(el('b', '', cap));
    const body = el('div', 'br-prompt-body', p);
    this.text = new Txt(el('div', 'br-prompt-text', body));
    const sub = el('div', 'br-prompt-sub', body);
    this.sub = new Txt(sub);
    this.subVis = new Vis(sub);
  }

  update(pr: HudPrompt | null) {
    this.vis.set(!!pr);
    if (!pr) return;
    this.key.set(pr.key);
    this.longKey.set(pr.key.length > 2);
    this.text.set(pr.text);
    this.sub.set(pr.sub ?? '');
    this.subVis.set(!!pr.sub);
    this.color.set(pr.color ?? INK);
    this.hold.set(pr.hold !== undefined);
    this.ring.set(pr.hold ?? 0);
  }
}

/** Healing or reviving: a ring around the crosshair with the item and the time left. */
export class ActionRing {
  readonly el: HTMLElement;
  private readonly vis: Vis;
  private readonly ring: Arc;
  private readonly color: Sty;
  private readonly ico: HTMLElement;
  private icoKey = '';
  private readonly label: Txt;
  private readonly sub: Txt;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-act br-off', parent);
    this.vis = new Vis(this.el);
    this.color = new Sty(this.el, '--c');
    el(
      'div',
      'br-act-ring',
      this.el,
      '<svg viewBox="-40 -40 80 80" aria-hidden="true"><circle class="bg" r="34"/><circle class="fg" r="34" pathLength="100"/></svg>',
    );
    this.ring = new Arc(this.el.querySelector('.fg') as SVGElement);
    const lbl = el('div', 'br-act-lbl', this.el);
    this.ico = el('i', '', lbl);
    this.label = new Txt(el('b', '', lbl));
    this.sub = new Txt(el('span', '', lbl));
  }

  update(st: HudState) {
    const p = st.player;
    const rev = p.reviving;
    const heal = p.healing;
    const on = (!!rev || !!heal) && (p.state === 'alive' || !!rev);
    this.vis.set(on);
    if (!on) return;
    let icon: string;
    if (rev) {
      icon = 'revive';
      this.label.set('REVIVING');
      this.sub.set(rev.name);
      this.ring.set(rev.progress);
      this.color.set(MINT);
    } else {
      const h = heal!;
      icon = h.item;
      const def = ITEMS[h.item];
      this.label.set(def.name);
      this.sub.set(`${Math.max(0, (1 - h.progress) * (def.heal?.time ?? 0)).toFixed(1)} S`);
      this.ring.set(h.progress);
      this.color.set(healColor(h.item));
    }
    if (icon !== this.icoKey) {
      this.icoKey = icon;
      this.ico.innerHTML = rev ? glyph('revive') : healIcon(heal!.item);
    }
  }
}

/** Big center-top message. The intro and fade come from the banner's age. */
export class Banner {
  readonly el: HTMLElement;
  private readonly inner: HTMLElement;
  private readonly title: Txt;
  private readonly sub: Txt;
  private readonly subVis: Vis;
  private readonly color: Sty;
  private readonly out: Flag;
  private readonly op: Sty;
  private readonly tf: Sty;
  private readonly line: Sty;
  private key = '';
  private on = false;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-a br-banner-a out', parent);
    this.out = new Flag(this.el, 'out');
    this.out.set(true);
    this.inner = el('div', 'br-banner', this.el);
    this.color = new Sty(this.inner, '--c');
    this.op = new Sty(this.inner, 'opacity');
    const row = el('div', 'br-banner-row', this.inner);
    el('i', 'l', row);
    const t = el('div', 'br-banner-t', row);
    el('i', 'r', row);
    this.title = new Txt(t);
    this.tf = new Sty(t, 'transform');
    this.line = new Sty(this.inner, '--k');
    const sub = el('div', 'br-banner-s', this.inner);
    this.sub = new Txt(sub);
    this.subVis = new Vis(sub);
  }

  update(b: HudState['banner']) {
    if (!b) {
      if (this.on) {
        this.on = false;
        this.out.set(true);
      }
      return;
    }
    const key = `${b.title}|${b.sub ?? ''}|${b.color ?? ''}`;
    if (key !== this.key) {
      this.key = key;
      this.title.set(b.title);
      this.sub.set(b.sub ?? '');
      this.subVis.set(!!b.sub);
      this.color.set(b.color ?? ACCENT);
    }
    if (!this.on) {
      this.on = true;
      this.out.set(false);
    }
    const intro = clamp01(b.age / 0.4);
    const e = 1 - (1 - intro) * (1 - intro) * (1 - intro);
    const fade = 1 - clamp01((b.age - 3.6) / 0.6);
    this.op.set((Math.min(1, intro * 2.5) * fade).toFixed(2));
    this.tf.set(`scale(${(1.22 - 0.22 * e).toFixed(3)})`);
    this.line.set(e.toFixed(3));
  }
}

/** Knocked down: red vignette, bleed-out bar, down shield, revive progress and a hint. */
export class Downed {
  readonly el: HTMLElement;
  private readonly vis: Vis;
  private readonly bleed: Bar;
  private readonly kd: Vis;
  private readonly kdBar: Bar;
  private readonly kdColor: Sty;
  private readonly kdHp: Txt;
  private readonly kdState: Txt;
  private readonly kdUp: Flag;
  private readonly rev: Vis;
  private readonly revBar: Bar;
  private readonly hint: Txt;
  private readonly calm: Flag;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-down br-off', parent);
    this.vis = new Vis(this.el);
    this.calm = new Flag(this.el, 'calm');
    el('div', 'br-down-vig', this.el);
    const box = el('div', 'br-a br-down-a', this.el);
    el('div', 'br-down-title', box, `<i>${glyph('plus')}</i>YOU ARE DOWN`);
    const bl = el('div', 'br-down-row bleed', box, '<span>BLEEDING OUT</span>');
    this.bleed = new Bar(el('b', '', el('div', 'br-down-bar', bl)));
    const kd = el('div', 'br-down-row kd', box, '<span>DOWN SHIELD</span>');
    this.kd = new Vis(kd);
    this.kdUp = new Flag(kd, 'up');
    this.kdHp = new Txt(el('em', '', kd));
    this.kdState = new Txt(el('strong', '', kd));
    this.kdBar = new Bar(el('b', '', el('div', 'br-down-bar', kd)));
    this.kdColor = new Sty(kd, '--kd');
    const rv = el('div', 'br-down-row rev', box, '<span>BEING REVIVED</span>');
    this.rev = new Vis(rv);
    this.revBar = new Bar(el('b', '', el('div', 'br-down-bar', rv)));
    this.hint = new Txt(el('div', 'br-down-hint', box));
  }

  update(st: HudState) {
    const p = st.player;
    const on = p.state === 'downed';
    this.vis.set(on);
    if (!on) return;
    this.bleed.set(p.bleed ?? 1);
    const tier = p.kdShieldTier;
    this.kd.set(tier > 0);
    if (tier > 0) {
      const max = KD_SHIELD_HP[Math.min(KD_SHIELD_HP.length - 1, tier)];
      const hp = Math.max(0, p.kdShieldHp ?? max);
      this.kdBar.set(max > 0 ? hp / max : 0);
      this.kdColor.set(RARITY[Math.min(RARITY.length - 1, tier)].color);
      this.kdHp.set(`${Math.ceil(hp)}`);
      this.kdUp.set(!!p.kdShieldUp);
      this.kdState.set(p.kdShieldUp ? 'RAISED' : hp > 0 ? 'LOWERED' : 'BROKEN');
    }
    const reviving = p.revive !== undefined;
    this.rev.set(reviving);
    this.calm.set(reviving);
    if (reviving) this.revBar.set(p.revive!);
    this.hint.set(
      reviving
        ? 'HOLD ON, A TEAMMATE IS REVIVING YOU'
        : tier > 0
          ? `HOLD ${keyLabel('fire', 'LMB')} TO RAISE THE DOWN SHIELD`
          : 'CRAWL TO COVER AND WAIT FOR A REVIVE',
    );
  }
}

/** Dropship and skydive: altitude, fall speed, the altimeter and the jump hint. */
export class DropPanel {
  readonly el: HTMLElement;
  private readonly vis: Vis;
  private readonly alt: Txt;
  private readonly spd: Txt;
  private readonly mark: Sty;
  private readonly fill: Bar;
  private readonly jump: Vis;
  private readonly shut: Flag;
  private readonly route: Txt;
  private readonly routeBar: Bar;
  private readonly mode: Txt;
  private top = 400;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-drop-wrap br-off', parent);
    this.vis = new Vis(this.el);
    const panel = el('div', 'br-a br-drop-a', this.el);
    const d = el('div', 'br-drop', panel);
    const gauge = el('div', 'br-drop-gauge', d);
    this.fill = new Bar(el('b', '', gauge), true);
    const mark = el('i', '', gauge);
    this.mark = new Sty(mark, 'transform');
    const col = el('div', 'br-drop-col', d);
    this.mode = new Txt(el('div', 'br-drop-mode', col));
    const a = el('div', 'br-drop-v', col, '<span>ALTITUDE</span>');
    this.alt = new Txt(el('b', '', a));
    el('small', '', a, 'M');
    const s = el('div', 'br-drop-v', col, '<span>FALL SPEED</span>');
    this.spd = new Txt(el('b', '', s));
    el('small', '', s, 'M/S');

    const j = el('div', 'br-a br-jump-a', this.el);
    this.jump = new Vis(j);
    this.shut = new Flag(j, 'shut');
    el('div', 'br-jump', j, `<kbd>${keyLabel('jump', 'SPACE')}</kbd><b>JUMP</b>`);
    const r = el('div', 'br-jump-route', j, '<span>ROUTE</span>');
    this.routeBar = new Bar(el('b', '', el('div', 'br-jump-bar', r)));
    this.route = new Txt(el('em', '', r));
  }

  update(st: HudState) {
    const p = st.player;
    const ship = p.state === 'dropship';
    const on = ship || p.state === 'skydive';
    this.vis.set(on);
    if (!on) return;
    const alt = Math.max(0, p.altitude ?? 0);
    if (alt > this.top) this.top = alt;
    this.mode.set(ship ? 'DROPSHIP' : 'SKYDIVING');
    this.alt.set(Math.round(alt));
    this.spd.set(ship ? '-' : Math.round(p.fallSpeed ?? 0));
    const f = clamp01(alt / this.top);
    this.fill.set(f);
    this.mark.set(`translateY(${((1 - f) * 150).toFixed(1)}px)`);
    this.jump.set(ship);
    const path = st.shipPath;
    this.shut.set(ship && path?.doors === false);
    if (ship && path) {
      const tx = path.to[0] - path.from[0];
      const tz = path.to[1] - path.from[1];
      const len2 = tx * tx + tz * tz;
      const t = len2 > 0 ? clamp01(((path.pos[0] - path.from[0]) * tx + (path.pos[1] - path.from[1]) * tz) / len2) : 0;
      this.routeBar.set(t);
      this.route.set(`${Math.round(t * 100)}%`);
    }
  }
}

/** 'SPECTATING NAME' under the compass. */
export class Spectate {
  readonly el: HTMLElement;
  private readonly vis: Vis;
  private readonly name: Txt;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-a br-spec-a br-off', parent);
    this.vis = new Vis(this.el);
    const s = el('div', 'br-spec', this.el, `<i>${glyph('alive')}</i><span>SPECTATING</span>`);
    this.name = new Txt(el('b', '', s));
  }

  update(st: HudState) {
    this.vis.set(!!st.spectating);
    if (st.spectating) this.name.set(st.spectating);
  }
}

/** Edge glow in the ring color while ring damage is being taken. */
export class RingGlow {
  readonly el: HTMLElement;
  private readonly vis: Vis;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-ringglow br-off', parent);
    this.vis = new Vis(this.el);
  }

  update(st: HudState) {
    this.vis.set(st.player.inRing && st.player.state !== 'dead' && st.player.state !== 'eliminated');
  }
}
