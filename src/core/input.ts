import { settings } from './settings';

/**
 * Keys taken from the browser while the game is fullscreen. With Ctrl held (crouch), W, T and N
 * would close the tab or open new ones before the page ever saw them. Escape, Tab (Alt+Tab)
 * and the F keys stay with the browser and the system.
 */
const LOCKED_KEYS = [
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => `Key${c}`),
  ...'0123456789'.split('').map((c) => `Digit${c}`),
  'Space',
  'ControlLeft',
  'ControlRight',
  'ShiftLeft',
  'ShiftRight',
];

/** Fullscreen with the keyboard locked (Keyboard Lock only works in fullscreen). */
function enterFullscreen() {
  const root = document.documentElement;
  if (document.fullscreenElement || !root.requestFullscreen) return;
  root
    .requestFullscreen({ navigationUI: 'hide' })
    .then(() => (navigator as any).keyboard?.lock?.(LOCKED_KEYS))
    .catch(() => {
      /* refused: play goes on in the window, where leaving asks first */
    });
}

/**
 * Raw input collection. Key and button presses are latched as counters so a press
 * that happens between two simulation ticks is never lost, no matter the frame rate.
 * Mouse motion is accumulated and consumed once per rendered frame for minimum latency.
 * Mouse wheel binds generate a press plus a one-tick "pulse" hold, which is how
 * scroll-wheel jump binds behave in competitive shooters.
 */
export class Input {
  private held = new Set<string>();
  private pulses = new Set<string>();
  private pressCounts = new Map<string, number>();
  private releaseCounts = new Map<string, number>();
  mouseDX = 0;
  mouseDY = 0;
  locked = false;
  enabled = true;
  private toggles = new Map<string, boolean>();
  private codeToActions = new Map<string, string[]>();
  onLockChange?: (locked: boolean) => void;
  /** Raw key listener for UI (menus, dev keys) that bypasses action mapping. */
  onKeyDown?: (code: string, e: KeyboardEvent) => void;

  constructor(private readonly element: HTMLElement) {
    this.rebuildBindings();
    window.addEventListener('keydown', this.keyDown);
    window.addEventListener('keyup', this.keyUp);
    element.addEventListener('mousedown', this.mouseDown);
    window.addEventListener('mouseup', this.mouseUp);
    window.addEventListener('mousemove', this.mouseMove);
    window.addEventListener('wheel', this.wheel, { passive: false });
    window.addEventListener('blur', this.clearAll);
    window.addEventListener('beforeunload', this.beforeUnload);
    document.addEventListener('pointerlockchange', this.lockChange);
    element.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  rebuildBindings() {
    this.codeToActions.clear();
    for (const [action, codes] of Object.entries(settings.bindings)) {
      for (const code of codes) {
        const list = this.codeToActions.get(code) ?? [];
        list.push(action);
        this.codeToActions.set(code, list);
      }
    }
  }

  /** Take the pointer (and, if the setting is on, the screen). Call from a click. */
  async lock() {
    if (this.locked) return;
    const el = this.element as any;
    // The pointer is asked for first, while the click still counts as a user gesture.
    let request: Promise<void> | undefined;
    try {
      // unadjustedMovement gives raw counts (no OS acceleration) where supported.
      request = el.requestPointerLock({ unadjustedMovement: true });
    } catch (e) {
      request = Promise.reject(e);
    }
    if (settings.fullscreen) enterFullscreen();
    try {
      await request;
    } catch {
      try {
        await el.requestPointerLock();
      } catch {
        /* user gesture required */
      }
    }
  }

  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** True while the action is physically held (or pulsed by a wheel bind this tick). */
  down(action: string): boolean {
    if (!this.enabled) return false;
    const codes = settings.bindings[action];
    if (!codes) return false;
    for (const c of codes) if (this.held.has(c) || this.pulses.has(c)) return true;
    return false;
  }

  /** Number of presses since last consumed. Consuming resets the counter. */
  consumePressed(action: string): number {
    const n = this.pressCounts.get(action) ?? 0;
    if (n) this.pressCounts.set(action, 0);
    return this.enabled ? n : 0;
  }

  peekPressed(action: string): boolean {
    return (this.pressCounts.get(action) ?? 0) > 0;
  }

  consumeReleased(action: string): number {
    const n = this.releaseCounts.get(action) ?? 0;
    if (n) this.releaseCounts.set(action, 0);
    return n;
  }

  /** Toggle helper for toggle-style binds (crouch toggle, sprint toggle). */
  toggled(name: string): boolean {
    return this.toggles.get(name) ?? false;
  }
  setToggle(name: string, v: boolean) {
    this.toggles.set(name, v);
  }

  /** Call once per simulation tick after the tick has read its input. */
  endTick() {
    this.pulses.clear();
  }

  consumeMouse(): [number, number] {
    const d: [number, number] = [this.mouseDX, this.mouseDY];
    this.mouseDX = 0;
    this.mouseDY = 0;
    return d;
  }

  private press(code: string) {
    const actions = this.codeToActions.get(code);
    if (!actions) return;
    for (const a of actions) this.pressCounts.set(a, (this.pressCounts.get(a) ?? 0) + 1);
  }

  private release(code: string) {
    const actions = this.codeToActions.get(code);
    if (!actions) return;
    for (const a of actions) this.releaseCounts.set(a, (this.releaseCounts.get(a) ?? 0) + 1);
  }

  private keyDown = (e: KeyboardEvent) => {
    this.onKeyDown?.(e.code, e);
    if (e.code === 'Tab' || e.code.startsWith('F') || e.code === 'Space') {
      if (this.locked || e.code === 'Tab') e.preventDefault();
    }
    if (e.ctrlKey && this.locked) e.preventDefault();
    if (e.repeat) return;
    this.held.add(e.code);
    this.press(e.code);
  };

  private keyUp = (e: KeyboardEvent) => {
    this.held.delete(e.code);
    this.release(e.code);
  };

  private mouseDown = (e: MouseEvent) => {
    const code = `Mouse${e.button}`;
    this.held.add(code);
    this.press(code);
  };

  private mouseUp = (e: MouseEvent) => {
    const code = `Mouse${e.button}`;
    this.held.delete(code);
    this.release(code);
  };

  private mouseMove = (e: MouseEvent) => {
    if (!this.locked) return;
    this.mouseDX += e.movementX;
    this.mouseDY += e.movementY;
  };

  private wheel = (e: WheelEvent) => {
    if (!this.locked) return;
    e.preventDefault();
    const code = e.deltaY > 0 ? 'WheelDown' : 'WheelUp';
    this.pulses.add(code);
    this.press(code);
    this.release(code);
  };

  /** While playing, leaving asks first, so a stray Ctrl+W in a window shows a prompt instead of closing the game. */
  private beforeUnload = (e: BeforeUnloadEvent) => {
    if (!this.locked) return;
    e.preventDefault();
    e.returnValue = '';
  };

  private lockChange = () => {
    this.locked = document.pointerLockElement === this.element;
    if (!this.locked) this.clearAll();
    this.onLockChange?.(this.locked);
  };

  private clearAll = () => {
    for (const code of this.held) this.release(code);
    this.held.clear();
    this.pulses.clear();
  };
}
