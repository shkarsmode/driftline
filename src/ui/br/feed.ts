import { el, esc, Sty, Txt, Vis } from './dom';
import type { HudFeedEntry, HudState } from './hudState';
import { feedIcon, glyph, weaponIcon } from './icons';

/**
 * Top right: squads left, players alive and the player's kills, and under them the kill feed:
 * the last five events, each fading out eight seconds after it happened. Rows are pooled and
 * only rebuilt when a new event takes one.
 */

const MAX = 5;
const LIFE = 8;
const FADE = 1.2;
const ROW = 27;

export class Counters {
  readonly el: HTMLElement;
  private readonly squads: Txt;
  private readonly alive: Txt;
  private readonly kills: Txt;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-counts', parent);
    const chip = (cls: string, icon: string, label: string) => {
      const c = el('div', `br-cnt ${cls}`, this.el, `<i>${icon}</i>`);
      const b = el('b', '', c);
      el('span', '', c, label);
      return new Txt(b);
    };
    this.squads = chip('sq', glyph('squads'), 'SQUADS');
    this.alive = chip('al', glyph('alive'), 'ALIVE');
    this.kills = chip('k', glyph('kills'), 'KILLS');
  }

  update(st: HudState) {
    this.squads.set(st.squadsLeft);
    this.alive.set(st.playersAlive);
    this.kills.set(st.player.kills);
  }
}

class Row {
  readonly el: HTMLElement;
  private readonly inner: HTMLElement;
  private readonly y: Sty;
  private readonly op: Sty;
  private readonly vis: Vis;
  id = -1;
  private slot = -1;
  private fresh = 0;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-kf-row br-off', parent);
    this.inner = el('div', 'br-kf-in', this.el);
    this.y = new Sty(this.el, 'transform');
    this.op = new Sty(this.el, 'opacity');
    this.vis = new Vis(this.el);
  }

  fill(e: HudFeedEntry) {
    this.id = e.id;
    const k = e.killer;
    const killer = k ? `<span class="n${k.squad ? ' sq' : ''}">${esc(k.name)}</span>` : '';
    const weapon = e.weapon ? weaponIcon(e.weapon, 'br-ico br-kf-w') : '';
    const head = e.headshot ? feedIcon('headshot', 'br-ico br-kf-hs') : '';
    const victim = `<span class="n${e.victim.squad ? ' sq' : ''}">${esc(e.victim.name)}</span>`;
    this.inner.innerHTML = killer + weapon + head + feedIcon(e.kind, 'br-ico br-kf-t') + victim;
    this.el.className = `br-kf-row br-kf-${e.kind}${e.victim.squad ? ' lost' : k?.squad ? ' won' : ''}`;
    this.vis.set(true);
    // Place without sliding, then slide in from the right.
    this.slot = -1;
    this.fresh = 2;
    this.el.style.transition = 'none';
    this.inner.animate(
      [
        { transform: 'translateX(28px)', opacity: 0 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' },
    );
  }

  place(slot: number, age: number) {
    if (slot !== this.slot) {
      this.slot = slot;
      this.y.set(`translateY(${slot * ROW}px)`);
    }
    if (this.fresh > 0 && --this.fresh === 0) this.el.style.transition = '';
    const a = age < LIFE - FADE ? 1 : Math.max(0, (LIFE - age) / FADE);
    this.op.set(a >= 1 ? '1' : a.toFixed(2));
  }

  release() {
    this.id = -1;
    this.vis.set(false);
  }
}

export class KillFeed {
  readonly el: HTMLElement;
  private readonly rows: Row[] = [];
  private readonly shown: HudFeedEntry[] = [];

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-feed', parent);
    for (let i = 0; i < MAX; i++) this.rows.push(new Row(this.el));
  }

  update(st: HudState) {
    const now = st.time;
    const shown = this.shown;
    shown.length = 0;
    for (let i = st.feed.length - 1; i >= 0 && shown.length < MAX; i--) {
      const e = st.feed[i];
      if (now - e.time < LIFE) shown.push(e);
    }
    shown.reverse(); // oldest on top, newest at the bottom
    for (const r of this.rows) {
      if (r.id < 0) continue;
      let keep = false;
      for (const e of shown) if (e.id === r.id) keep = true;
      if (!keep) r.release();
    }
    for (let i = 0; i < shown.length; i++) {
      const e = shown[i];
      let row: Row | undefined;
      for (const r of this.rows) if (r.id === e.id) row = r;
      if (!row) {
        for (const r of this.rows) if (r.id < 0 && !row) row = r;
        if (!row) continue;
        row.fill(e);
      }
      row.place(i, now - e.time);
    }
  }
}
