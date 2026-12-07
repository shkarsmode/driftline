import { type HealId, type ItemId, ITEMS, RARITY } from '../../br/items';
import { SHIELD_TIERS } from '../../sim/combat/health';
import { AMMO_COLORS, type AmmoType, type WeaponId } from '../../sim/weapons/defs';
import type { FeedKind, PingKind } from './hudState';

/**
 * Original SVG icons for the battle royale HUD: every item (ammo boxes tinted by ammo type,
 * the five heals, shield core, down shield, pack), one pictogram per weapon, legend portrait
 * glyphs, ping kinds, kill feed kinds and a few HUD glyphs.
 *
 * Icons are plain markup strings so any part of the game can drop them into innerHTML. Shapes
 * without their own tint draw in currentColor. The single-path shapes (PING_PATH, FEED_PATH,
 * GLYPH) are 24x24 path data filled with the even-odd rule, so the maps can also draw them on a
 * canvas through Path2D.
 */

export const INK_DARK = '#0b0f14';
export const SHIELD_BLUE = '#5ab8ff';
export const HEALTH_GREEN = '#6fe0a0';
const BRASS = '#ead7a4';
const EMPTY = '#5f6b79';

/** Wrap inner markup into an icon element. */
export function svg(inner: string, viewBox = '0 0 24 24', cls = 'br-ico'): string {
  return `<svg class="${cls}" viewBox="${viewBox}" aria-hidden="true">${inner}</svg>`;
}

/** A filled even-odd path. */
export const fillPath = (d: string, fill = 'currentColor') => `<path d="${d}" fill="${fill}" fill-rule="evenodd"/>`;

/** A single-path 24x24 shape as a full icon. */
export const pathIcon = (d: string, cls = 'br-ico') => svg(fillPath(d), '0 0 24 24', cls);

// ------------------------------------------------------------------ ammo

function cartridge(x: number, w: number, tip: number, shoulder: number): string {
  const m = x + w / 2;
  return `M${x} 13V${shoulder}Q${x} ${tip} ${m} ${tip}Q${x + w} ${tip} ${x + w} ${shoulder}V13Z`;
}

const ROUNDS: Record<AmmoType, string> = {
  light: [5.3, 10.4, 15.5].map((x) => cartridge(x, 3.2, 3.2, 8)).join(''),
  heavy: [5.4, 13.4].map((x) => cartridge(x, 5.2, 4.2, 8.6)).join(''),
  sniper: [7.3, 13.1].map((x) => cartridge(x, 3.6, 0.8, 6.4)).join(''),
  special: cartridge(8.6, 6.8, 1.2, 6.6),
};

/** An open ammo box with its rounds, tinted by the ammo color. */
export function ammoIcon(type: AmmoType): string {
  return svg(
    fillPath(ROUNDS[type], BRASS) +
      `<path d="M3 12.6h18v7.9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 20.5z" fill="${AMMO_COLORS[type]}"/>` +
      `<path d="M3 15h18v1.3H3z" fill="${INK_DARK}" opacity=".3"/>` +
      `<path d="M5.5 18.3h5.5v1.4H5.5z" fill="#fff" opacity=".5"/>`,
  );
}

// ------------------------------------------------------------------ heals

const HEAL_INNER: Record<HealId, string> = {
  // A stitched patch with a shield crest.
  patch:
    `<rect x="3.5" y="5" width="17" height="14" rx="2.6" fill="currentColor"/>` +
    `<rect x="5.4" y="6.9" width="13.2" height="10.2" rx="1.3" fill="none" stroke="${INK_DARK}" stroke-opacity=".4" stroke-width=".8" stroke-dasharray="1.4 1.1"/>` +
    `<path d="M12 8.1l3.4 1.4v2.7c0 2-1.4 3.3-3.4 4.1-2-.8-3.4-2.1-3.4-4.1V9.5z" fill="${SHIELD_BLUE}"/>`,
  // An auto-injector pen, needle down-left.
  stim:
    `<g transform="rotate(45 12 12)">` +
    `<rect x="9.4" y="1.4" width="5.2" height="2.4" rx=".7" fill="currentColor" opacity=".7"/>` +
    `<rect x="8.4" y="3.8" width="7.2" height="11.8" rx="1.8" fill="currentColor"/>` +
    `<rect x="8.4" y="7.4" width="7.2" height="4.4" fill="${HEALTH_GREEN}"/>` +
    `<path d="M9.8 15.6h4.4l-.9 2.3h-2.6z" fill="currentColor" opacity=".8"/>` +
    `<rect x="11.4" y="17.9" width="1.2" height="4.4" rx=".5" fill="currentColor"/></g>`,
  // A charged cell with a shield window.
  shieldpack:
    `<rect x="9" y="1.6" width="6" height="2.8" rx=".8" fill="currentColor" opacity=".75"/>` +
    `<rect x="5.4" y="4" width="13.2" height="18.2" rx="2.4" fill="currentColor"/>` +
    `<path d="M12 7.4l4.1 1.7v3.2c0 2.4-1.7 4-4.1 4.9-2.4-.9-4.1-2.5-4.1-4.9V9.1z" fill="${SHIELD_BLUE}"/>` +
    `<path d="M7.6 19.3h8.8" stroke="${INK_DARK}" stroke-opacity=".35" stroke-width="1.3"/>`,
  // A carry case with a plus.
  fieldkit:
    `<path d="M9 6.2V4.3a1.3 1.3 0 0 1 1.3-1.3h3.4A1.3 1.3 0 0 1 15 4.3v1.9" fill="none" stroke="currentColor" stroke-width="1.7"/>` +
    `<rect x="2.4" y="6" width="19.2" height="14.6" rx="2.2" fill="currentColor"/>` +
    `<path d="M10.4 8.5h3.2v3.2h3.2v3.2h-3.2v3.2h-3.2v-3.2H7.2v-3.2h3.2z" fill="${HEALTH_GREEN}"/>`,
  // A hex canister: shield cell inside, health plus on top.
  overhaul:
    `<path d="M12 1.6l9.2 5.3v10.2L12 22.4l-9.2-5.3V6.9z" fill="currentColor"/>` +
    `<path d="M12 4.7l6.5 3.8v7L12 19.3l-6.5-3.8v-7z" fill="${SHIELD_BLUE}"/>` +
    `<path d="M10.5 7.9h3v3h3v3h-3v3h-3v-3h-3v-3h3z" fill="${HEALTH_GREEN}" stroke="${INK_DARK}" stroke-opacity=".45" stroke-width=".8"/>`,
};

export const healIcon = (id: HealId) => svg(HEAL_INNER[id]);

/** What a heal restores: drives the color of its progress ring and counters. */
export function healColor(id: HealId): string {
  const h = ITEMS[id].heal!;
  if (h.shield > 0 && h.health > 0) return '#f2b544';
  return h.shield > 0 ? SHIELD_BLUE : HEALTH_GREEN;
}

// ------------------------------------------------------------------ equipment

const levelColor = (level: number) => (level > 0 ? RARITY[Math.min(RARITY.length - 1, level)].color : EMPTY);

export function shieldCoreIcon(level: number): string {
  const c = level > 0 ? SHIELD_TIERS[Math.min(SHIELD_TIERS.length - 1, level)].color : EMPTY;
  return svg(
    `<path d="M12 2.4l8.3 4.8v9.6L12 21.6l-8.3-4.8V7.2z" fill="none" stroke="${c}" stroke-width="1.9" stroke-linejoin="round"/>` +
      `<path d="M12 6.7l4.6 2.7v5.3L12 17.3l-4.6-2.6V9.4z" fill="${c}"/>`,
  );
}

export function kdShieldIcon(level: number): string {
  const c = levelColor(level);
  return svg(
    `<path d="M3.6 17.4a8.4 8.4 0 0 1 16.8 0" fill="none" stroke="${c}" stroke-width="2"/>` +
      `<path d="M7.6 17.4a4.4 4.4 0 0 1 8.8 0z" fill="${c}"/>` +
      `<path d="M2.2 19.8h19.6" stroke="${c}" stroke-width="2" stroke-linecap="round"/>`,
  );
}

export function packIcon(level: number): string {
  const c = levelColor(level);
  return svg(
    `<path d="M9 5.6V4.2a3 3 0 0 1 6 0v1.4" fill="none" stroke="${c}" stroke-width="1.7"/>` +
      `<rect x="4.6" y="5.2" width="14.8" height="16.6" rx="3.2" fill="${c}"/>` +
      `<rect x="7.6" y="12.6" width="8.8" height="5.8" rx="1.2" fill="${INK_DARK}" opacity=".35"/>` +
      `<path d="M7.6 9.3h8.8" stroke="${INK_DARK}" stroke-opacity=".35" stroke-width="1.3"/>`,
  );
}

// ------------------------------------------------------------------ weapons

/** Side silhouettes facing right in a 64x24 box. Holes (vents, flutes) use the even-odd rule. */
export const WEAPON_PATH: Record<WeaponId, string> = {
  // Light carbine: slim handguard, forward-swept magazine.
  pike:
    'M2 10.6L13 9v6.2l-8 2.1-2.4-.6z' +
    'M13 8h24v6.2H13z' +
    'M37 9h13v4H37z' +
    'M50 10.2h9.6v1.8H50z' +
    'M59 9.4h3.4v3.4H59z' +
    'M25 14.2h5l2.4 7.1-5 .9z' +
    'M17.5 14.2h4.1l-1.2 6.2h-4.2z' +
    'M31 5.8h4v2.2h-4z' +
    'M14.6 6.2h3V8h-3z' +
    'M39 10.4h2v1.2h-2zM43 10.4h2v1.2h-2z',
  // Heavy rifle: bulky receiver, vented shroud, big brake and a straight box magazine.
  brute:
    'M1.5 9.5L15 8v8.5l-12 1.1-1.5-.6z' +
    'M15 7h24v8.4H15z' +
    'M39 7.8h15v6.4H39z' +
    'M41 9.6h2.2v2.8H41zM45 9.6h2.2v2.8H45zM49 9.6h2.2v2.8H49z' +
    'M54 9.6h6.6v2.8H54z' +
    'M60 8.2h3.4v5.6H60z' +
    'M25 15.4h7.6l.6 7H25.6z' +
    'M17.6 15.4h4.2l-1.2 6.2h-4.2z' +
    'M18 5h17v2h-17z',
  // Compact SMG: skeleton stock and the twin-feed magazines.
  wasp:
    'M6 8.4h11v2.2H8.3v3.8H17v2.2H6z' +
    'M17 7h24v7.4H17z' +
    'M41 8.8h9.6v3.8H41z' +
    'M50.2 8.2h3.2v5H50.2z' +
    'M26.4 14.4h4.2v8.2h-4.2z' +
    'M31.4 14.4h4.2v7.4h-4.2z' +
    'M19.2 14.4h4.2l-1.1 6.2h-4.2z' +
    'M30 4.8h7v2.2h-7z',
  // Heavy revolver: fluted cylinder, top rib, hammer and trigger guard.
  verdict:
    'M13 11.4h8l-1.6 9.8c-2.4 1.1-5 .9-7.2-.2z' +
    'M16 7.2h6v6.2h-6z' +
    'M21.4 6.6h9.4v7.8h-9.4zM23 8.6h6.2v.9H23zM23 11.2h6.2v.9H23z' +
    'M30.8 8h19.4v3.8H30.8z' +
    'M30.8 6.6h17.6v1.4H30.8z' +
    'M48.4 5.6h1.8v2.4h-1.8z' +
    'M13.2 5L16.8 6l-.4 1.5-3.6-.9z' +
    'M21 13.4c0 2.6 1.6 3.6 4.4 3.4v-1.2c-2 .1-3.1-.6-3.1-2.2z',
  // Bolt-action rifle: long thin barrel, scope with bells, bolt knob.
  warden:
    'M1.5 10.6L17 9.6V14l-5 .4-2.6 3-5.8.4-2.1-.8z' +
    'M17 9.2h17v4.6H17z' +
    'M34 10.2h27.6v1.6H34z' +
    'M61 9.6h2v2.8h-2z' +
    'M19 5.2h17v2.6H19z' +
    'M17.4 4.2h3.6v4.6h-3.6zM34.4 3.8h4v5.2h-4z' +
    'M23 7.8h2v1.4h-2zM30 7.8h2v1.4h-2z' +
    'M30.6 13.8l3 2.8-1.2 1-3-2.8z' +
    'M23.6 13.8H28V17h-4.4z' +
    'M18.4 13.8h3l-1.2 5.6h-3z',
  // Anti-materiel rifle: thick barrel, slotted brake, big scope, bipod.
  goliath:
    'M1 9l15-1v8.4L1 17.6z' +
    'M2.6 17.6h2.8v3H2.6z' +
    'M16 7.2h21v8.4H16z' +
    'M37 9.2h20v3.6H37z' +
    'M56.4 7.4h7v7.2h-7zM58 9h1.2v4H58zM60.6 9h1.2v4h-1.2z' +
    'M19 2.6h17V6H19z' +
    'M17 1.6h4V7h-4zM35 1h4.6v6.2H35z' +
    'M22.6 6h2v1.2h-2zM30.6 6h2v1.2h-2z' +
    'M44 12.8h1.4l-3.8 9.6h-1.4zM45.4 12.8h1.4l3.4 9.6h-1.4z' +
    'M25 15.6h6.4v4.8H25z' +
    'M17.4 15.6h4l-1.4 6h-4z',
};

export const weaponIcon = (w: WeaponId, cls = 'br-ico br-wico') => svg(fillPath(WEAPON_PATH[w]), '0 0 64 24', cls);

/** Icon for any item id. Weapons use the wide 64x24 pictogram. */
export function itemIcon(id: ItemId): string {
  const d = ITEMS[id];
  switch (d.kind) {
    case 'weapon':
      return weaponIcon(d.weapon!);
    case 'ammo':
      return ammoIcon(d.ammo!);
    case 'heal':
      return healIcon(id as HealId);
    case 'shield':
      return shieldCoreIcon(d.level ?? 1);
    case 'kdshield':
      return kdShieldIcon(d.level ?? 1);
    case 'pack':
      return packIcon(d.level ?? 1);
  }
}

// ------------------------------------------------------------------ legends

const missile = (cx: number, top: number) => `M${cx} ${top}l3.2 5.2V${top + 19}l2.6 3.4h-11.6l2.6-3.4V${top + 5.2}z`;

/** Portrait glyphs in a 48x48 box, one per legend. */
const LEGENDS: Record<string, string> = {
  // A claw hook on a dotted cable.
  tether:
    `<path d="M9.5 39.5L26 23" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-dasharray=".1 6"/>` +
    `<circle cx="29.5" cy="19.5" r="5.2" fill="currentColor"/>` +
    `<path d="M27 15.4c-1.9-5.6-.4-10.1 3.6-12.4-.2 4 1.1 7.2 4.1 9.4z" fill="currentColor"/>` +
    `<path d="M33.6 16.9c4.4-4 9.1-4.6 12.9-2-3.8.8-6.4 3-7.7 6.5z" fill="currentColor"/>` +
    `<path d="M33.2 23.4c5.6 1.7 8.5 5.5 8.2 10-2.8-2.7-6.1-3.6-9.8-2.8z" fill="currentColor"/>`,
  // A hood with a dark visor slit.
  veil:
    `<path d="M24 5C14.6 5 9 12.6 9 22v17.4c4 2.3 9.4 3.6 15 3.6s11-1.3 15-3.6V22C39 12.6 33.4 5 24 5z" fill="currentColor"/>` +
    `<path d="M13.4 21h21.2l-3 6.8H16.4z" fill="${INK_DARK}" opacity=".85"/>` +
    `<path d="M18 24.4h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
  // Three rockets in a staggered launch.
  salvo:
    `<path d="${missile(13.5, 13) + missile(24, 5) + missile(34.5, 13)}" fill="currentColor"/>` +
    `<path d="M13.5 38.6v4.4M24 30.6v6M34.5 38.6v4.4" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" opacity=".55"/>`,
  // A tower shield, half in shadow.
  bastion:
    `<path d="M24 4.5l16 5.6v12.4c0 10.5-7 18-16 21.5-9-3.5-16-11-16-21.5V10.1z" fill="currentColor"/>` +
    `<path d="M24 10.6v27.6c5.9-3 10.2-8.4 10.2-15.6V14.2z" fill="${INK_DARK}" opacity=".3"/>` +
    `<path d="M15.4 21.6h17.2" stroke="${INK_DARK}" stroke-opacity=".32" stroke-width="2.6"/>`,
  // A scanner sweep with a contact.
  trace:
    `<circle cx="24" cy="24" r="16.5" fill="none" stroke="currentColor" stroke-width="2.4" opacity=".45"/>` +
    `<circle cx="24" cy="24" r="9.5" fill="none" stroke="currentColor" stroke-width="2.4" opacity=".75"/>` +
    `<path d="M24 24l12.7-10.6A16.5 16.5 0 0 1 40.5 24z" fill="currentColor" opacity=".35"/>` +
    `<path d="M24 24l12.7-10.6" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>` +
    `<circle cx="24" cy="24" r="3" fill="currentColor"/><circle cx="31.6" cy="30.4" r="2.7" fill="currentColor"/>`,
};

/** Unknown legends: a plain helmet. */
const LEGEND_GENERIC =
  `<path d="M24 6c-8.3 0-14 6.2-14 14.5V27c0 2.2 1.2 3.9 3.2 4.9V40h21.6v-8.1c2-1 3.2-2.7 3.2-4.9v-6.5C38 12.2 32.3 6 24 6z" fill="currentColor"/>` +
  `<path d="M14.5 20h19v6.2h-19z" fill="${INK_DARK}" opacity=".5"/>`;

export const legendIcon = (legend: string, cls = 'br-ico br-glyph') => svg(LEGENDS[legend] ?? LEGEND_GENERIC, '0 0 48 48', cls);

/** Display name for a legend id. */
export const legendName = (legend: string) => (LEGENDS[legend] ? legend.toUpperCase() : 'LEGEND');

// ------------------------------------------------------------------ pings, feed and HUD glyphs

export const PING_PATH: Record<PingKind, string> = {
  // A diamond with a forward arrow.
  go: 'M12 1.5L22.5 12 12 22.5 1.5 12z M12 6.4l-5.2 5.2h3.4V17h3.6v-5.4h3.4z',
  // A reticle with ticks.
  enemy:
    'M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M12 7.2a4.8 4.8 0 1 1 0 9.6 4.8 4.8 0 0 1 0-9.6z' +
    'M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z M10.7 0h2.6v3.6h-2.6z M10.7 20.4h2.6V24h-2.6z M0 10.7h3.6v2.6H0z M20.4 10.7H24v2.6h-3.6z',
  // A cut gem.
  loot: 'M6.5 3h11l5 6.2L12 21.5 1.5 9.2z M8.3 9.2L12 16.3l3.7-7.1z',
  // An arrow into a crate.
  looting: 'M10.6 1h2.8v4.6h3.4L12 10.4 7.2 5.6h3.4z M2.5 11h19v10.5h-19z M5.5 14h13v2h-13z',
  // A half-lit shield.
  defend: 'M12 1.8l8.6 3.3v6.4c0 5.4-3.6 9.4-8.6 11.2-5-1.8-8.6-5.8-8.6-11.2V5.1z M12 5v14.6c3.3-1.6 5.4-4.5 5.4-8.2V7.1z',
  // A warning triangle.
  danger: 'M12 1.8L23.2 21.6H.8z M10.7 8.2h2.6v6.9h-2.6z M10.7 16.6h2.6v2.6h-2.6z',
};

export const PING_NAME: Record<PingKind, string> = {
  go: 'GO HERE',
  enemy: 'ENEMY',
  loot: 'LOOT',
  looting: 'LOOTING',
  defend: 'DEFEND',
  danger: 'DANGER',
};

export const pingIcon = (k: PingKind, cls = 'br-ico') => pathIcon(PING_PATH[k], cls);

export const FEED_PATH: Record<FeedKind | 'headshot', string> = {
  knock: 'M3.5 6.6L12 15.1l8.5-8.5-2.3-2.3L12 10.5 5.8 4.3z M4 18.2h16v2.6H4z',
  kill: 'M12 1.5L22.5 12 12 22.5 1.5 12z M8.5 7.1l3.5 3.5 3.5-3.5 1.4 1.4-3.5 3.5 3.5 3.5-1.4 1.4-3.5-3.5-3.5 3.5-1.4-1.4 3.5-3.5-3.5-3.5z',
  finish: 'M12 1.5L22.5 12 12 22.5 1.5 12z M13.4 5.2L7.8 13h3.6l-1.3 5.8 6.1-8.3h-3.9z',
  ring: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M12 4.6a7.4 7.4 0 1 1 0 14.8 7.4 7.4 0 0 1 0-14.8z M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6z',
  fall: 'M10.7 2.5h2.6v11.6l3.6-3.6 1.8 1.8L12 19 5.3 12.3l1.8-1.8 3.6 3.6z M3.5 20.4h17V23h-17z',
  bleed: 'M12 2.2c3.6 5.1 6.6 8.7 6.6 12.2a6.6 6.6 0 0 1-13.2 0c0-3.5 3-7.1 6.6-12.2z',
  headshot:
    'M12 2.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z M12 6.6a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8z M4 21.5c.6-3.6 3.8-5.4 8-5.4s7.4 1.8 8 5.4z',
};

export const feedIcon = (k: FeedKind | 'headshot', cls = 'br-ico') => pathIcon(FEED_PATH[k], cls);

export const GLYPH = {
  squads:
    'M12 4.4a3.3 3.3 0 1 0 0 6.6 3.3 3.3 0 0 0 0-6.6z M6.2 19.6c.3-3.7 2.6-6.1 5.8-6.1s5.5 2.4 5.8 6.1z' +
    'M4.6 6.8a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2z M19.4 6.8a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2z' +
    'M.4 17.8c.2-2.8 1.9-4.6 4.2-4.6.6 0 1.1.1 1.6.3-.9 1.2-1.4 2.6-1.6 4.3z M23.6 17.8c-.2-2.8-1.9-4.6-4.2-4.6-.6 0-1.1.1-1.6.3.9 1.2 1.4 2.6 1.6 4.3z',
  alive: 'M12 2.6a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4z M4.2 21.4c.4-4.8 3.5-7.9 7.8-7.9s7.4 3.1 7.8 7.9z',
  kills: PING_PATH.enemy,
  box: 'M2.5 7.4L12 3l9.5 4.4v9.2L12 21l-9.5-4.4z M12 5.5L6 8.2l6 2.8 6-2.8z M4.6 9.8v5.6l6.4 3v-5.7z',
  banner: 'M5 2h2.4v20H5z M8.6 3H20l-3 4.6 3 4.6H8.6z',
  ship: 'M12 1.5c.9 0 1.5 1 1.5 2.7v4.6l8.5 5v2.5l-8.5-2.6v4.4l2.4 1.8v2.1L12 21l-3.9 1.1V20l2.4-1.8v-4.4L2 16.3v-2.5l8.5-5V4.2c0-1.7.6-2.7 1.5-2.7z',
  chute:
    'M2 10.6a10 8.4 0 0 1 20 0z M3.2 11.6h1.7l6 5.8H9.2z M19.1 11.6h1.7l-6 5.8h-1.7z M11.1 11.6h1.8v5.8h-1.8z M9.4 18h5.2v4.6H9.4z',
  plus: 'M9.8 3h4.4v6.8H21v4.4h-6.8V21H9.8v-6.8H3V9.8h6.8z',
  x: 'M5.6 3.4L12 9.8l6.4-6.4 2.2 2.2-6.4 6.4 6.4 6.4-2.2 2.2-6.4-6.4-6.4 6.4-2.2-2.2 6.4-6.4-6.4-6.4z',
  arrow: 'M12 2.5l7.6 18.2L12 16.4l-7.6 4.3z',
  tri: 'M12 20.5L3.5 5.5h17z',
  up: 'M12 2.6l7.6 8.6H15V21H9v-9.8H4.4z',
  chev: 'M8.4 3.6L16.8 12l-8.4 8.4-2.3-2.3 6.1-6.1-6.1-6.1z',
  revive: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M10.6 6.4h2.8v4.2h4.2v2.8h-4.2v4.2h-2.8v-4.2H6.4v-2.8h4.2z',
  ring: FEED_PATH.ring,
  drop: FEED_PATH.bleed,
  close: 'M6.3 4.2L12 9.9l5.7-5.7 2.1 2.1-5.7 5.7 5.7 5.7-2.1 2.1-5.7-5.7-5.7 5.7-2.1-2.1 5.7-5.7-5.7-5.7z',
} as const;

export type GlyphId = keyof typeof GLYPH;

export const glyph = (g: GlyphId, cls = 'br-ico') => pathIcon(GLYPH[g], cls);
