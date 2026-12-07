/**
 * TRACE's screen overlays: the HUNT vignette (green-tinted edges, the picture a little
 * desaturated, beating like a heart), the PULSE SCAN readout under the crosshair, and the
 * SCANNED warning any player gets when an enemy pulse finds them. Plain DOM in the HUD layer;
 * the styles are injected once.
 */

const CSS = `
.trace-hunt {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.45s;
  backdrop-filter: saturate(0.72) contrast(1.04);
}
.trace-hunt.on {
  opacity: 1;
}
.trace-hunt i {
  position: absolute;
  inset: -2%;
  background: radial-gradient(ellipse 72% 68% at 50% 50%, rgba(0, 0, 0, 0) 52%, rgba(98, 170, 40, 0.16) 72%, rgba(46, 96, 12, 0.5) 100%);
  will-change: opacity, transform;
}
.trace-readout {
  position: absolute;
  left: 50%;
  top: 58%;
  transform: translateX(-50%);
  text-align: center;
  font-family: var(--display);
  font-weight: 700;
  color: #9be15d;
  text-shadow: 0 0 8px rgba(155, 225, 93, 0.55), 0 1px 3px rgba(0, 0, 0, 0.85);
  opacity: 0;
  transition: opacity 0.3s;
  pointer-events: none;
}
.trace-readout.show {
  opacity: 1;
  transition: opacity 0.08s;
}
.trace-readout small {
  display: block;
  font-size: 11px;
  letter-spacing: 0.32em;
  opacity: 0.75;
}
.trace-readout b {
  display: block;
  font-size: 24px;
  letter-spacing: 0.14em;
}
.trace-readout.none b {
  color: #c9d6bf;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);
}
.trace-scanned {
  position: absolute;
  left: 50%;
  top: 25%;
  transform: translateX(-50%);
  padding: 4px 14px 3px;
  font-family: var(--display);
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 0.3em;
  color: #ffd2c4;
  background: linear-gradient(90deg, rgba(255, 75, 58, 0), rgba(255, 75, 58, 0.38), rgba(255, 75, 58, 0));
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.8);
  opacity: 0;
  transition: opacity 0.35s;
  pointer-events: none;
}
.trace-scanned.show {
  opacity: 1;
  transition: opacity 0.06s;
}
`;

function injectStyle() {
  if (typeof document === 'undefined' || document.getElementById('trace-legend-style')) return;
  const s = document.createElement('style');
  s.id = 'trace-legend-style';
  s.textContent = CSS;
  document.head.appendChild(s);
}

/** Seconds per heartbeat while hunting. */
export const BEAT = 0.82;

/** The heartbeat's shape over one beat (0..1): a strong beat and a softer one right after. */
export function beatShape(t: number): number {
  const a = t / 0.055;
  const b = (t - 0.21) / 0.065;
  return Math.exp(-a * a) + 0.65 * Math.exp(-b * b);
}

/** The HUNT vignette over the whole view. */
export class HuntVignette {
  private readonly el = document.createElement('div');
  private readonly glow = document.createElement('i');
  private on = false;
  /** The beat last written (in hundredths), so the styles are only touched when it moves. */
  private shown = -1;

  constructor(hud: HTMLElement) {
    injectStyle();
    this.el.className = 'trace-hunt';
    this.el.appendChild(this.glow);
    hud.prepend(this.el);
  }

  /** `beat` is the time since the hunt began (seconds); `left` the hunt time left. */
  update(hunting: boolean, beat: number, left: number) {
    if (hunting !== this.on) {
      this.on = hunting;
      this.el.classList.toggle('on', hunting);
    }
    if (!hunting) return;
    // Beats harder in the last seconds. Between beats the value rests, and nothing is written.
    const k = Math.round(Math.min(1, beatShape(beat % BEAT) * (left < 5 ? 1.35 : 1)) * 100);
    if (k === this.shown) return;
    this.shown = k;
    this.glow.style.opacity = (0.62 + 0.0038 * k).toFixed(3);
    this.glow.style.transform = `scale(${(1.02 - 0.0002 * k).toFixed(4)})`;
  }

  dispose() {
    this.el.remove();
  }
}

/** "PULSE SCAN / 2 ENEMIES" under the crosshair for a couple of seconds after each pulse. */
export class ScanReadout {
  private readonly el = document.createElement('div');
  private readonly line = document.createElement('b');
  private hideAt = 0;

  constructor(hud: HTMLElement) {
    injectStyle();
    this.el.className = 'trace-readout';
    const label = document.createElement('small');
    label.textContent = 'PULSE SCAN';
    this.el.append(label, this.line);
    hud.appendChild(this.el);
  }

  show(count: number, now: number) {
    this.line.textContent = count === 0 ? 'NO CONTACTS' : count === 1 ? '1 ENEMY' : `${count} ENEMIES`;
    this.el.classList.toggle('none', count === 0);
    this.el.classList.add('show');
    this.hideAt = now + 2.2;
  }

  update(now: number) {
    if (this.hideAt && now >= this.hideAt) {
      this.hideAt = 0;
      this.el.classList.remove('show');
    }
  }

  dispose() {
    this.el.remove();
  }
}

/** One SCANNED warning per HUD layer (any legend can be scanned). */
const warnings = new WeakMap<HTMLElement, { el: HTMLElement; timer: number }>();

/** Flash SCANNED on the local player's screen for a moment. */
export function warnScanned(hud: HTMLElement) {
  injectStyle();
  let w = warnings.get(hud);
  if (!w) {
    const el = document.createElement('div');
    el.className = 'trace-scanned';
    el.textContent = 'SCANNED';
    hud.appendChild(el);
    warnings.set(hud, (w = { el, timer: 0 }));
  }
  const rec = w;
  rec.el.classList.add('show');
  clearTimeout(rec.timer);
  rec.timer = window.setTimeout(() => rec.el.classList.remove('show'), 1600);
}
