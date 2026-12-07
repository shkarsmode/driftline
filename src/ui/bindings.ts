import { DEFAULT_BINDINGS } from '../core/settings';

/**
 * Key binding helpers shared by the settings panel and the menus: readable key names, action
 * labels and groups, and the rebinding rule (one key, one action: a key taken from another
 * action is swapped for the old key or cleared). Pure functions, no DOM.
 */

/** Short names for codes whose `KeyboardEvent.code` is not readable as is. */
const KEY_NAMES: Record<string, string> = {
  Space: 'SPACE',
  Tab: 'TAB',
  Escape: 'ESC',
  Enter: 'ENTER',
  NumpadEnter: 'NUM ENTER',
  Backspace: 'BACKSPACE',
  Delete: 'DEL',
  Insert: 'INS',
  Home: 'HOME',
  End: 'END',
  PageUp: 'PG UP',
  PageDown: 'PG DN',
  CapsLock: 'CAPS',
  ShiftLeft: 'SHIFT',
  ShiftRight: 'R SHIFT',
  ControlLeft: 'CTRL',
  ControlRight: 'R CTRL',
  AltLeft: 'ALT',
  AltRight: 'R ALT',
  ArrowUp: 'UP',
  ArrowDown: 'DOWN',
  ArrowLeft: 'LEFT',
  ArrowRight: 'RIGHT',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  IntlBackslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  NumpadAdd: 'NUM +',
  NumpadSubtract: 'NUM -',
  NumpadMultiply: 'NUM *',
  NumpadDivide: 'NUM /',
  NumpadDecimal: 'NUM .',
  Mouse0: 'LMB',
  Mouse1: 'MMB',
  Mouse2: 'RMB',
  Mouse3: 'M4',
  Mouse4: 'M5',
  WheelUp: 'WHEEL UP',
  WheelDown: 'WHEEL DOWN',
};

/** A readable name for a `KeyboardEvent.code` or one of the game's mouse codes ('Mouse0', 'WheelUp'). */
export function keyName(code: string): string {
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return `NUM ${code.slice(6)}`;
  if (/^Mouse\d+$/.test(code)) return `M${Number(code.slice(5)) + 1}`;
  return code.toUpperCase();
}

/** The key names bound to an action, primary first ('' when unbound). */
export function actionKeys(bindings: Record<string, string[]>, action: string): string[] {
  return (bindings[action] ?? []).map(keyName);
}

export const ACTION_LABELS: Record<string, string> = {
  forward: 'Move forward',
  back: 'Move back',
  left: 'Strafe left',
  right: 'Strafe right',
  jump: 'Jump',
  sprint: 'Sprint',
  crouch: 'Crouch, slide when sprinting',
  crouchToggle: 'Crouch toggle',
  tactical: 'Tactical ability',
  ultimate: 'Ultimate ability',
  fire: 'Fire',
  ads: 'Aim down sights',
  reload: 'Reload',
  weapon1: 'Weapon slot 1',
  weapon2: 'Weapon slot 2',
  holster: 'Holster',
  cycleWeapon: 'Cycle weapons',
  melee: 'Melee',
  inspect: 'Inspect weapon',
  interact: 'Interact, pick up',
  heal: 'Heal',
  inventory: 'Backpack',
  map: 'Map',
  ping: 'Ping',
};

/** Label for an action, also for actions added later ('cycleWeapon' -> 'Cycle weapon'). */
export function actionLabel(action: string): string {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  const words = action.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Developer actions (F1 to F4, F9) are not rebindable from the menus. */
export const isDevAction = (action: string) => action.startsWith('dev');

const GROUPS: { title: string; actions: string[] }[] = [
  { title: 'MOVEMENT', actions: ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'crouch', 'crouchToggle'] },
  {
    title: 'COMBAT',
    actions: ['fire', 'ads', 'reload', 'weapon1', 'weapon2', 'holster', 'cycleWeapon', 'melee', 'inspect'],
  },
  { title: 'ABILITIES', actions: ['tactical', 'ultimate'] },
  { title: 'ITEMS AND SQUAD', actions: ['interact', 'heal', 'inventory', 'map', 'ping'] },
];

/**
 * Every rebindable action in DEFAULT_BINDINGS, grouped for display. Actions added to the
 * defaults later land in OTHER, so nothing bindable is ever hidden.
 */
export function bindingGroups(): { title: string; actions: string[] }[] {
  const known = new Set(GROUPS.flatMap((g) => g.actions));
  const all = Object.keys(DEFAULT_BINDINGS).filter((a) => !isDevAction(a));
  const out = GROUPS.map((g) => ({ title: g.title, actions: g.actions.filter((a) => a in DEFAULT_BINDINGS) }));
  const other = all.filter((a) => !known.has(a));
  if (other.length) out.push({ title: 'OTHER', actions: other });
  return out.filter((g) => g.actions.length > 0);
}

/** Keys the menus never bind: Escape cancels, the OS and browser keys, and the developer keys. */
const ALWAYS_RESERVED = new Set([
  'Escape',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'ContextMenu',
  'F5',
  'F11',
  'F12',
  'PrintScreen',
]);

export function isReservedCode(bindings: Record<string, string[]>, code: string): boolean {
  if (ALWAYS_RESERVED.has(code)) return true;
  return Object.entries(bindings).some(([a, codes]) => isDevAction(a) && codes.includes(code));
}

export interface RebindResult {
  /** False when nothing changed (the key was already there). */
  changed: boolean;
  /** Another action that held the key: it got our old key (`to`) or lost it (`to` null). */
  other?: { action: string; code: string; to: string | null };
}

/**
 * Put `code` into slot `slot` (0 primary, 1 alternate) of `action`, or clear that slot when
 * `code` is null. A key belongs to one action only: if another action holds it, that action
 * takes our old key in its place (a swap), or loses the key when we had none. Arrays stay
 * compact, so binding the alternate of an unbound action fills its primary.
 */
export function assignBinding(
  bindings: Record<string, string[]>,
  action: string,
  slot: number,
  code: string | null,
): RebindResult {
  const list = [...(bindings[action] ?? [])];
  const old = list[slot] ?? null;
  if (code === null) {
    if (old === null) return { changed: false };
    list.splice(slot, 1);
    bindings[action] = list;
    return { changed: true };
  }
  if (old === code) return { changed: false };
  const dup = list.indexOf(code);
  // Already our other key and this slot is empty: nothing to do.
  if (dup >= 0 && old === null) return { changed: false };
  let result: RebindResult = { changed: true };
  for (const [other, codes] of Object.entries(bindings)) {
    if (other === action || !codes.includes(code)) continue;
    const next = [...codes];
    const i = next.indexOf(code);
    if (old !== null && dup < 0 && !next.includes(old)) {
      next[i] = old;
      result = { changed: true, other: { action: other, code, to: old } };
    } else {
      next.splice(i, 1);
      result = { changed: true, other: { action: other, code, to: null } };
    }
    bindings[other] = next;
  }
  if (dup >= 0) {
    // The key is our other slot: the two slots trade places.
    list[dup] = old as string;
    list[slot] = code;
  } else if (old !== null) list[slot] = code;
  else list.push(code);
  bindings[action] = list;
  return result;
}
