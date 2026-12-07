import { settings } from '../../core/settings';

/**
 * Small helpers for the battle royale HUD. Every node is built once; the writers below remember
 * the last value they wrote, so a frame where nothing changed touches no DOM at all.
 */

export const RAD = 180 / Math.PI;
export const DEG = Math.PI / 180;

/** HUD palette shared by the components (CSS has the same values as custom properties). */
export const ACCENT = '#f2b544';
export const RING = '#ff4f73';
export const RED = '#ff4b4b';
export const MINT = '#57e3a4';

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = '',
  parent?: Element | null,
  html?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  if (parent) parent.appendChild(e);
  return e;
}

/** Escape text that goes into innerHTML (player names come from the network one day). */
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Text content, written only when it changes. */
export class Txt {
  private v: string | number | undefined;
  constructor(readonly el: Element) {}
  set(v: string | number) {
    if (v === this.v) return;
    this.v = v;
    this.el.textContent = String(v);
  }
}

/** One inline style property, written only when it changes. */
export class Sty {
  private v: string | undefined;
  constructor(
    readonly el: HTMLElement | SVGElement,
    readonly prop: string,
  ) {}
  set(v: string) {
    if (v === this.v) return;
    this.v = v;
    this.el.style.setProperty(this.prop, v);
  }
}

/** A class toggle, written only when it changes. */
export class Flag {
  private v: boolean | undefined;
  constructor(
    readonly el: Element,
    readonly cls: string,
  ) {}
  set(on: boolean) {
    if (on === this.v) return;
    this.v = on;
    this.el.classList.toggle(this.cls, on);
  }
}

/** Shown or hidden (the br-off class), written only when it changes. */
export class Vis {
  private v: boolean | undefined;
  constructor(readonly el: Element) {}
  set(on: boolean) {
    if (on === this.v) return;
    this.v = on;
    this.el.classList.toggle('br-off', !on);
  }
  get on() {
    return this.v === true;
  }
}

/** An attribute, written only when it changes. */
export class Att {
  private v: string | undefined;
  constructor(
    readonly el: Element,
    readonly name: string,
  ) {}
  set(v: string) {
    if (v === this.v) return;
    this.v = v;
    this.el.setAttribute(this.name, v);
  }
}

/** A fill bar (transform scaleX, or scaleY), rounded so tiny changes do not rewrite it. */
export class Bar {
  private v = -1;
  constructor(
    readonly el: HTMLElement | SVGElement,
    readonly vertical = false,
  ) {}
  set(f: number) {
    const q = Math.round(clamp01(f) * 1000);
    if (q === this.v) return;
    this.v = q;
    this.el.style.transform = `${this.vertical ? 'scaleY' : 'scaleX'}(${q / 1000})`;
  }
}

/** A circular progress stroke on an SVG circle with pathLength="100". */
export class Arc {
  private v = -1;
  constructor(readonly el: SVGElement) {}
  set(f: number) {
    const q = Math.round(clamp01(f) * 400) / 4;
    if (q === this.v) return;
    this.v = q;
    this.el.style.strokeDashoffset = String(100 - q);
  }
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** m:ss, rounded up so a timer reads 0:00 only when it is done. */
export function fmtClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec - 1e-6));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

export const wrapDeg = (d: number) => ((d % 360) + 360) % 360;
/** Compass bearing in degrees (0 north, 90 east) of a view yaw (0 faces -Z, positive turns left). */
export const yawBearing = (yaw: number) => wrapDeg(-yaw * RAD);
/** Bearing from one ground point to another (x east, z south). */
export const bearingTo = (x0: number, z0: number, x1: number, z1: number) => wrapDeg(Math.atan2(x1 - x0, z0 - z1) * RAD);
/** Smallest signed difference a - b in degrees, in (-180, 180]. */
export function deltaDeg(a: number, b: number): number {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

const KEY_NAMES: Record<string, string> = {
  Space: 'SPACE',
  Tab: 'TAB',
  Escape: 'ESC',
  Enter: 'ENTER',
  ShiftLeft: 'SHIFT',
  ShiftRight: 'SHIFT',
  ControlLeft: 'CTRL',
  ControlRight: 'CTRL',
  AltLeft: 'ALT',
  AltRight: 'ALT',
  Mouse0: 'LMB',
  Mouse1: 'MMB',
  Mouse2: 'RMB',
  Mouse3: 'M4',
  Mouse4: 'M5',
};

/** The key bound to an action, as a short label ('E', 'SPACE', 'TAB'). */
export function keyLabel(action: string, fallback = ''): string {
  const code = settings.bindings[action]?.[0];
  if (!code) return fallback;
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code.toUpperCase();
}
