import type { LegendId } from '../legends/roster';
import { HOOK_ICON, ZIPGUN_ICON } from './abilityIcons';

/**
 * Ability icons for every legend (original line art): 64 x 64 viewBox, drawn in currentColor so
 * a tile tints them by state, bold enough to read at 40 px. TETHER's tactical and ultimate are
 * the HOOK_ICON and ZIPGUN_ICON tiles the lab HUD already uses (40 x 40 viewBox, same weight).
 */

const icon = (inner: string) =>
  `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

/** A running figure, head at the origin, moving to +x (for PHASE STEP). */
const RUNNER =
  '<circle cx="0" cy="0" r="5.2" fill="currentColor" stroke="none"/>' +
  '<path d="M-2.5 8.5 L-7.5 20 M-7.5 20 L1 26.5 L-1 36 M-7.5 20 L-13.5 28.5 L-21.5 30 M-3 10.5 L4.5 14.5 L9 9.5 M-3 10.5 L-10.5 13 L-13.5 7"/>';

// ------------------------------------------------------------------ TETHER

/** LINEWALKER: a trolley on a cable, trailing speed lines. */
const LINEWALKER = icon(
  '<path d="M4 13 L60 37" stroke-width="3.5"/>' +
    '<rect x="-9" y="-5.2" width="18" height="10.4" rx="3.2" transform="translate(37 27.1) rotate(23.2)" fill="currentColor" stroke="none"/>' +
    '<path d="M37 31 L29.5 49 H44.5 Z" stroke-width="4"/>' +
    '<path d="M9 33 L20 37.7 M11 43 L21.5 47.5" stroke-width="3.5" opacity=".6"/>',
);

// ------------------------------------------------------------------ VEIL

/** TREMOR: a head and shoulders, ripples toward an unseen reticle. */
const TREMOR = icon(
  '<circle cx="21" cy="40" r="7.2" fill="currentColor" stroke="none"/>' +
    '<path d="M6.5 61 C7.5 52 13 50 21 50 C29 50 34.5 52 35.5 61 Z" fill="currentColor" stroke="none"/>' +
    '<path d="M34.5 36.4 A14 14 0 0 0 24.6 26.5" stroke-width="4"/>' +
    '<path d="M42.5 35.4 A22 22 0 0 0 25.6 18.5" stroke-width="4" opacity=".6"/>' +
    '<circle cx="50.5" cy="13" r="7.5" stroke-width="3.5"/>' +
    '<circle cx="50.5" cy="13" r="2.3" fill="currentColor" stroke="none"/>',
);

/** PHASE STEP: a runner slipping forward out of two fading afterimages. */
const PHASE_STEP = icon(
  `<g transform="translate(25 16)" opacity=".2">${RUNNER}</g>` +
    `<g transform="translate(35 15)" opacity=".45">${RUNNER}</g>` +
    `<g transform="translate(47 14)">${RUNNER}</g>`,
);

/** RIFT: two portals joined by a dotted path. */
const RIFT = icon(
  '<ellipse cx="13" cy="39" rx="6.5" ry="14" fill="currentColor" fill-opacity=".22"/>' +
    '<ellipse cx="51" cy="25" rx="6.5" ry="14" fill="currentColor" fill-opacity=".22"/>' +
    '<path d="M20 31 C26 15 36 9 43.5 14" stroke-dasharray="0.1 7.4"/>' +
    '<path d="M37.5 10.5 L44 14.5 L38.5 20" stroke-width="3.8"/>',
);

// ------------------------------------------------------------------ SALVO

/** DRIVE: a hit marker driving a double chevron. */
const DRIVE = icon(
  '<path d="M6.5 23.5 L11 28 M23.5 23.5 L19 28 M6.5 40.5 L11 36 M23.5 40.5 L19 36" stroke-width="4"/>' +
    '<path d="M30 16.5 L45.5 32 L30 47.5" stroke-width="6"/>' +
    '<path d="M42.5 16.5 L58 32 L42.5 47.5" stroke-width="6" opacity=".6"/>',
);

/** SMOKE LAUNCHER: a canister on its arc into a wall of smoke. */
const SMOKE_LAUNCHER = icon(
  '<path d="M5 59 Q8 47 15 40" stroke-dasharray="0.1 6.6" stroke-width="4"/>' +
    '<rect x="-7.5" y="-4.6" width="15" height="9.2" rx="3" transform="translate(21 33.5) rotate(-40)" fill="currentColor" stroke="none"/>' +
    '<g fill="currentColor" stroke="none"><circle cx="46" cy="37" r="10"/><circle cx="56" cy="31.5" r="6.5"/>' +
    '<circle cx="37.5" cy="43" r="7"/><circle cx="54" cy="44.5" r="7"/><circle cx="44" cy="26" r="7.5"/></g>',
);

/** BARRAGE: shells falling onto a marked area. */
const shell = (x: number, y: number) =>
  `<path d="M${x - 4.2} ${y - 10} H${x + 4.2} V${y + 2.5} L${x} ${y + 9} L${x - 4.2} ${y + 2.5} Z"/>`;
const BARRAGE = icon(
  `<g fill="currentColor" stroke="none">${shell(17, 24)}${shell(33, 30)}${shell(49, 18)}</g>` +
    '<path d="M17 4.5 V10 M33 8.5 V16 M49 0 V4" stroke-width="3.5" opacity=".55"/>' +
    '<ellipse cx="33" cy="54" rx="25" ry="6.5" stroke-width="3.8"/>',
);

// ------------------------------------------------------------------ BASTION

/** GUN SHIELD: a rifle behind a curved shield plate. */
const GUN_SHIELD = icon(
  '<g fill="currentColor" stroke="none"><rect x="9" y="28" width="23" height="7.5" rx="1.2"/><rect x="31" y="29.6" width="8" height="4"/>' +
    '<path d="M2.5 28.5 H10.5 V36 L6 39.5 H2.5 Z"/><path d="M16.5 35 H22.5 L20.5 44.5 H14.5 Z"/><path d="M24.5 35 H30 L29.5 43.5 H24 Z"/>' +
    '<rect x="17" y="24.5" width="8" height="3.5"/></g>' +
    '<path d="M45 6 C57.5 17 57.5 47 45 58" stroke-width="6"/>' +
    '<path d="M44.5 15 C50 24 50 40 44.5 49" stroke-width="3" opacity=".5"/>',
);

/** BULWARK DOME: a faceted dome on the ground. */
const BULWARK_DOME = icon(
  '<path d="M10 50 A22 22 0 0 1 54 50 Z" fill="currentColor" fill-opacity=".18" stroke="none"/>' +
    '<path d="M32 28 C24.5 32 21 41 21.5 50 M32 28 C39.5 32 43 41 42.5 50 M12.5 40 C24 36 40 36 51.5 40" stroke-width="3" opacity=".6"/>' +
    '<path d="M10 50 A22 22 0 0 1 54 50"/>' +
    '<path d="M4 50 H60" stroke-width="4"/>',
);

/** SANCTUM: a field on the ground with a restoring shield crest above it. */
const SANCTUM = icon(
  '<ellipse cx="32" cy="51" rx="27" ry="8.5" stroke-width="4"/>' +
    '<ellipse cx="32" cy="51" rx="13" ry="3.8" stroke-width="3" opacity=".55"/>' +
    '<path d="M32 5 L45.5 10.5 V20.5 C45.5 29 40 34.5 32 38 C24 34.5 18.5 29 18.5 20.5 V10.5 Z" stroke-width="4"/>' +
    '<path d="M32 14 V29.5 M24.5 21.8 H39.5" stroke-width="4"/>',
);

// ------------------------------------------------------------------ TRACE

/** SPOOR: a stride of two boot prints (sole and heel), the older one fading. */
const BOOT_PRINT =
  '<path d="M-7 -5 C-8 -12.5 -4.5 -17 0.5 -17 C5.5 -17 8 -12.5 7 -5 C6.4 -0.5 3.6 2 0 2 C-3.6 2 -6.4 -0.5 -7 -5 Z"/>' +
  '<path d="M-5.2 6.4 C-2 5 2 5 5.2 6.4 V10.5 C5.2 14 3 16 0 16 C-3 16 -5.2 14 -5.2 10.5 Z"/>';
const SPOOR = icon(
  `<g fill="currentColor" stroke="none"><g transform="translate(20 41) rotate(-12)" opacity=".5">${BOOT_PRINT}</g>` +
    `<g transform="translate(42 21) rotate(10) scale(-1 1)">${BOOT_PRINT}</g></g>` +
    '<path d="M55 41 L58.5 44.5 M50 45.5 L51.5 50 M58 33.5 L62 33.5" stroke-width="3.2" opacity=".6"/>',
);

/** PULSE SCAN: a scan wedge thrown forward from the wrist unit, two contacts inside. */
const contact = (x: number, y: number) => `<path d="M${x} ${y - 4.6} L${x + 4.6} ${y} L${x} ${y + 4.6} L${x - 4.6} ${y} Z"/>`;
const PULSE_SCAN = icon(
  '<path d="M11 32 L55.5 10.5 A49.4 49.4 0 0 1 55.5 53.5 Z" fill="currentColor" fill-opacity=".2" stroke="none"/>' +
    '<path d="M11 32 L55.5 10.5 M11 32 L55.5 53.5" stroke-width="3" opacity=".55"/>' +
    '<path d="M39 18.5 A31 31 0 0 1 39 45.5" stroke-width="3" opacity=".5"/>' +
    '<path d="M55.5 10.5 A49.4 49.4 0 0 1 55.5 53.5"/>' +
    `<g fill="currentColor" stroke="none"><rect x="2.5" y="23.5" width="10.5" height="17" rx="2.6"/>${contact(46, 26)}${contact(31, 37)}</g>`,
);

/** HUNT: an eye with a reticle for a pupil. */
const HUNT = icon(
  '<path d="M4 32 C13 18.5 22 13.5 32 13.5 C42 13.5 51 18.5 60 32 C51 45.5 42 50.5 32 50.5 C22 50.5 13 45.5 4 32 Z" stroke-width="4.2"/>' +
    '<circle cx="32" cy="32" r="9.5" stroke-width="4"/>' +
    '<circle cx="32" cy="32" r="3.2" fill="currentColor" stroke="none"/>' +
    '<path d="M32 3 V8.5 M32 55.5 V61" stroke-width="4"/>',
);

export const ABILITY_ICONS: Record<LegendId, { passive: string; tactical: string; ultimate: string }> = {
  tether: { passive: LINEWALKER, tactical: HOOK_ICON, ultimate: ZIPGUN_ICON },
  veil: { passive: TREMOR, tactical: PHASE_STEP, ultimate: RIFT },
  salvo: { passive: DRIVE, tactical: SMOKE_LAUNCHER, ultimate: BARRAGE },
  bastion: { passive: GUN_SHIELD, tactical: BULWARK_DOME, ultimate: SANCTUM },
  trace: { passive: SPOOR, tactical: PULSE_SCAN, ultimate: HUNT },
};
