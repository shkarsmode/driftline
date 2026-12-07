import { settings } from '../core/settings';
import { isLegendId, type LegendId, type LegendInfo } from '../legends/roster';
import { legendIcon } from '../ui/br/icons';
import { keyName } from '../ui/bindings';
import { ABILITY_ICONS } from '../ui/legendIcons';

/** Pieces shared by the main menu and the legend gallery. */

/** Where the menus remember the chosen legend. */
export const LEGEND_KEY = 'driftline.legend';

export function savedLegend(): LegendId {
  try {
    const v = localStorage.getItem(LEGEND_KEY);
    if (isLegendId(v)) return v;
  } catch {
    /* storage may be unavailable */
  }
  return 'tether';
}

export function saveLegend(id: LegendId) {
  try {
    localStorage.setItem(LEGEND_KEY, id);
  } catch {
    /* storage may be unavailable */
  }
}

/** The legend named in the address (?legend=veil), if any. */
export function urlLegend(): LegendId | null {
  const v = new URLSearchParams(location.search).get('legend');
  return isLegendId(v) ? v : null;
}

/** The legend's portrait glyph (the same one the match HUD uses on squad cards). */
export const legendGlyph = (id: LegendId, cls = '') => legendIcon(id, `fe-glyph ${cls}`.trim());

/** The key bound to an action, as shown on key caps. */
export function boundKey(action: string): string | null {
  const code = settings.bindings[action]?.[0];
  return code ? keyName(code) : null;
}

/** Passive, tactical and ultimate rows: icon tile, slot and key, name, recharge and text. */
export function abilityRows(L: LegendInfo): string {
  const icons = ABILITY_ICONS[L.id];
  const row = (slot: 'passive' | 'tactical' | 'ultimate', label: string, key: string | null) => {
    const a = L[slot];
    const meta = [a.charges ? `${a.charges} CHARGES` : '', a.cooldown ? `${a.cooldown} S` : ''].filter(Boolean).join(' · ');
    return `<div class="fe-ab fe-ab-${slot}">
      <div class="fe-ab-ico">${icons[slot]}</div>
      <div class="fe-ab-txt">
        <div class="fe-ab-h"><span>${label}</span>${key ? `<kbd>${key}</kbd>` : ''}${meta ? `<em>${meta}</em>` : ''}</div>
        <b>${a.name}</b>
        <p>${a.desc}</p>
      </div>
    </div>`;
  };
  return (
    row('passive', 'PASSIVE', null) +
    row('tactical', 'TACTICAL', boundKey('tactical')) +
    row('ultimate', 'ULTIMATE', boundKey('ultimate'))
  );
}

/** A short controls reference built from the current bindings. */
export function controlsReference(): string {
  const k = (a: string) => boundKey(a) ?? '-';
  const wasd = ['forward', 'left', 'back', 'right'].map(k);
  const move = wasd.join('') === 'WASD' ? 'WASD' : wasd.join(' ');
  const items: [string, string][] = [
    [move, 'MOVE'],
    [k('sprint'), 'SPRINT'],
    [k('crouch'), 'SLIDE'],
    [k('jump'), 'JUMP'],
    [k('tactical'), 'TACTICAL'],
    [k('ultimate'), 'ULTIMATE'],
    [k('interact'), 'INTERACT'],
    [k('heal'), 'HEAL'],
    [k('inventory'), 'BACKPACK'],
    [k('map'), 'MAP'],
    [k('ping'), 'PING'],
  ];
  return items.map(([key, what]) => `<span><kbd>${key}</kbd>${what}</span>`).join('');
}

/** The boot cover with the logo and a running bar (styles.css), removed with a fade. */
export function bootScreen(): { done(): void } {
  const boot = document.createElement('div');
  boot.className = 'boot';
  boot.innerHTML = '<div><div class="logo">DRIFTLINE</div><div class="bar"><i></i></div></div>';
  document.body.appendChild(boot);
  return {
    done() {
      boot.classList.add('done');
      setTimeout(() => boot.remove(), 700);
    },
  };
}

/** Wait for the UI fonts so the first frame lays out with the right metrics. */
export async function loadFonts() {
  await Promise.all([
    document.fonts.load('700 64px "Barlow Condensed"'),
    document.fonts.load('italic 800 64px "Barlow Condensed"'),
    document.fonts.load('600 16px "Barlow Condensed"'),
    document.fonts.load('400 14px "Barlow"'),
    document.fonts.load('600 14px "Barlow"'),
  ]).catch(() => undefined);
}

/** Scale the rem-based front-end UI with the window (see front.css). */
export function useFrontScale() {
  document.documentElement.classList.add('fe-scale');
}
