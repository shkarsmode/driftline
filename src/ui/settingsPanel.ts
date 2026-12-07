import './front.css';
import { DEFAULT_BINDINGS, DEFAULT_SETTINGS, saveSettings, settings, type Settings } from '../core/settings';
import { actionLabel, assignBinding, bindingGroups, isDevAction, isReservedCode, keyName } from './bindings';

type TabId = 'gameplay' | 'video' | 'audio' | 'controls';

type Field = { key: keyof Settings; label: string; hint?: string } & (
  | { type: 'range'; min: number; max: number; step: number; fmt: (v: number) => string }
  | { type: 'select'; options: [string | number, string][] }
  | { type: 'toggle' }
);

interface Section {
  title: string;
  fields: Field[];
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** The same fields, labels and value formats as the lab menu, grouped by tab. */
const SECTIONS: Record<Exclude<TabId, 'controls'>, Section[]> = {
  gameplay: [
    {
      title: 'MOUSE',
      fields: [
        {
          key: 'sensitivity',
          label: 'Mouse sensitivity',
          hint: 'Hipfire, on the common 0.022 degrees per count scale',
          type: 'range',
          min: 0.2,
          max: 8,
          step: 0.05,
          fmt: (v) => v.toFixed(2),
        },
        {
          key: 'adsMultiplier',
          label: 'ADS sensitivity',
          hint: 'Multiplier on top of the zoom-ratio scaling while aiming',
          type: 'range',
          min: 0.3,
          max: 2,
          step: 0.05,
          fmt: (v) => `x${v.toFixed(2)}`,
        },
        {
          key: 'adsMode',
          label: 'Aim down sights',
          hint: 'Hold the button, or press once to toggle',
          type: 'select',
          options: [
            ['hold', 'Hold'],
            ['toggle', 'Toggle'],
          ],
        },
        { key: 'invertY', label: 'Invert look', hint: 'Moving the mouse up looks down', type: 'toggle' },
      ],
    },
    {
      title: 'CAMERA',
      fields: [
        {
          key: 'fov',
          label: 'Field of view',
          hint: 'Horizontal, on the 4:3 basis most competitive shooters use',
          type: 'range',
          min: 70,
          max: 110,
          step: 1,
          fmt: (v) => v.toFixed(0),
        },
        {
          key: 'fovAbilityScaling',
          label: 'Slide FOV change',
          hint: 'Widen the view in slides and on abilities',
          type: 'toggle',
        },
        {
          key: 'viewShake',
          label: 'Sprint view shake',
          hint: 'Head bob and tilt while sprinting',
          type: 'range',
          min: 0,
          max: 1,
          step: 0.05,
          fmt: pct,
        },
      ],
    },
    {
      title: 'MOVEMENT',
      fields: [
        {
          key: 'sprintMode',
          label: 'Sprint',
          hint: 'Hold, toggle, or sprint whenever moving forward',
          type: 'select',
          options: [
            ['hold', 'Hold'],
            ['toggle', 'Toggle'],
            ['auto', 'Auto sprint'],
          ],
        },
        {
          key: 'crouchMode',
          label: 'Crouch',
          hint: 'How the crouch key behaves',
          type: 'select',
          options: [
            ['hold', 'Hold'],
            ['toggle', 'Toggle'],
          ],
        },
      ],
    },
  ],
  video: [
    {
      title: 'DISPLAY',
      fields: [
        {
          key: 'quality',
          label: 'Quality preset',
          hint: 'Ultra draws ambient occlusion at full resolution',
          type: 'select',
          options: [
            ['low', 'Low'],
            ['medium', 'Medium'],
            ['high', 'High'],
            ['ultra', 'Ultra'],
          ],
        },
        {
          key: 'renderScale',
          label: 'Render scale',
          hint: 'Resolution of the 3D view against the window',
          type: 'range',
          min: 0.5,
          max: 1.5,
          step: 0.05,
          fmt: pct,
        },
        {
          key: 'fpsCap',
          label: 'Frame rate cap',
          hint: 'Display follows the monitor refresh rate',
          type: 'select',
          options: [
            [0, 'Display'],
            [30, '30'],
            [60, '60'],
            [144, '144'],
            [240, '240'],
          ],
        },
        {
          key: 'fullscreen',
          label: 'Fullscreen in play',
          hint: 'Goes fullscreen on deploy, so Ctrl+W and Ctrl+T reach the game instead of closing the tab',
          type: 'toggle',
        },
      ],
    },
    {
      title: 'EFFECTS',
      fields: [
        {
          key: 'shadows',
          label: 'Shadows',
          hint: 'Sun shadow detail',
          type: 'select',
          options: [
            ['off', 'Off'],
            ['low', 'Low'],
            ['high', 'High'],
          ],
        },
        { key: 'ambientOcclusion', label: 'Ambient occlusion', hint: 'Contact shadows in corners and creases', type: 'toggle' },
        { key: 'bloom', label: 'Bloom', hint: 'Glow around lights and bright highlights', type: 'toggle' },
      ],
    },
    {
      title: 'INTERFACE',
      fields: [{ key: 'showDevOverlay', label: 'Dev overlay', hint: 'Speed, state and timing readout', type: 'toggle' }],
    },
  ],
  audio: [
    {
      title: 'VOLUME',
      fields: [
        {
          key: 'masterVolume',
          label: 'Master volume',
          hint: 'Everything you hear',
          type: 'range',
          min: 0,
          max: 1,
          step: 0.01,
          fmt: pct,
        },
        {
          key: 'sfxVolume',
          label: 'Effects volume',
          hint: 'Weapons, movement, abilities and alerts',
          type: 'range',
          min: 0,
          max: 1,
          step: 0.01,
          fmt: pct,
        },
        {
          key: 'musicVolume',
          label: 'Music volume',
          hint: 'Menu and match music',
          type: 'range',
          min: 0,
          max: 1,
          step: 0.01,
          fmt: pct,
        },
      ],
    },
  ],
};

const TABS: [TabId, string][] = [
  ['gameplay', 'GAMEPLAY'],
  ['video', 'VIDEO'],
  ['audio', 'AUDIO'],
  ['controls', 'CONTROLS'],
];

const CLOSE_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6 L18 18 M18 6 L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';

/**
 * The settings overlay: GAMEPLAY, VIDEO, AUDIO and CONTROLS tabs over whatever is behind it (the
 * menu or a running match). Every change saves at once through saveSettings(), so listeners
 * registered with onSettingsChange apply it live. Keys pressed while it is open stay with the
 * panel (the game never sees them); Escape closes it, or cancels a rebind in progress. It never
 * requests or releases pointer lock.
 */
export class SettingsPanel {
  readonly el: HTMLElement;
  onClose?: () => void;
  private tab: TabId = 'gameplay';
  private readonly body: HTMLElement;
  private readonly note: HTMLElement;
  private readonly resetBtn: HTMLButtonElement;
  private listening: { action: string; slot: number } | null = null;
  private noteTimer = 0;
  private resetArmed = 0;
  /** Rows to highlight after the next controls render: action -> slot that changed. */
  private flash = new Map<string, number>();

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'sp';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-label', 'Settings');
    this.el.tabIndex = -1;
    this.el.innerHTML = `
      <div class="sp-scrim"></div>
      <div class="sp-panel">
        <header class="sp-head">
          <div class="sp-title">SETTINGS</div>
          <nav class="sp-tabs" role="tablist">${TABS.map(([id, name]) => `<button role="tab" data-tab="${id}">${name}</button>`).join('')}</nav>
          <button class="sp-close" aria-label="Close settings">${CLOSE_ICON}</button>
        </header>
        <div class="sp-body"></div>
        <footer class="sp-foot">
          <div class="sp-note"></div>
          <div class="sp-hint">SAVED AS YOU GO <kbd>ESC</kbd> CLOSE</div>
          <button class="sp-reset">RESET TO DEFAULTS</button>
        </footer>
      </div>`;
    parent.appendChild(this.el);
    this.body = this.el.querySelector('.sp-body')!;
    this.note = this.el.querySelector('.sp-note')!;
    this.resetBtn = this.el.querySelector('.sp-reset')!;

    for (const b of this.el.querySelectorAll<HTMLButtonElement>('.sp-tabs button'))
      b.addEventListener('click', () => this.setTab(b.dataset.tab as TabId));
    this.el.querySelector('.sp-close')!.addEventListener('click', () => this.close());
    this.el.querySelector('.sp-scrim')!.addEventListener('click', () => this.close());
    this.resetBtn.addEventListener('click', () => this.reset());
    // Clicks stay inside the overlay: nothing behind it (a game canvas) reacts or locks the pointer.
    for (const type of ['click', 'mousedown', 'pointerdown', 'dblclick', 'auxclick'])
      this.el.addEventListener(type, (e) => e.stopPropagation());
    this.el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
  }

  get isOpen(): boolean {
    return this.el.classList.contains('open');
  }

  open() {
    if (this.isOpen) return;
    this.el.classList.add('open');
    this.setNote('');
    this.render();
    window.addEventListener('keydown', this.onKey, true);
    window.addEventListener('mouseup', this.onMouseUp, true);
    this.el.focus({ preventScroll: true });
  }

  close() {
    if (!this.isOpen) return;
    this.stopListening();
    this.el.classList.remove('open');
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('mouseup', this.onMouseUp, true);
    this.onClose?.();
  }

  /** Open on a given tab ('gameplay', 'video', 'audio' or 'controls'). */
  openTab(tab: string) {
    if (TABS.some(([id]) => id === tab)) this.tab = tab as TabId;
    if (this.isOpen) this.render();
    else this.open();
  }

  private setTab(tab: TabId) {
    if (tab === this.tab) return;
    this.stopListening();
    this.tab = tab;
    this.setNote('');
    this.render();
    this.body.scrollTop = 0;
  }

  private render() {
    for (const b of this.el.querySelectorAll<HTMLButtonElement>('.sp-tabs button')) {
      const on = b.dataset.tab === this.tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    }
    this.disarmReset();
    if (this.tab === 'controls') this.renderControls();
    else this.renderFields(SECTIONS[this.tab]);
  }

  // ---------------------------------------------------------------- fields

  private renderFields(sections: Section[]) {
    this.body.innerHTML = sections
      .map(
        (s) =>
          `<section class="sp-sec"><h4>${s.title}</h4>${s.fields.map((f) => `<div class="sp-row" data-key="${f.key}"><div class="sp-lbl"><b>${f.label}</b>${f.hint ? `<span>${this.hint(f)}</span>` : ''}</div><div class="sp-ctl">${this.controlHtml(f)}</div></div>`).join('')}</section>`,
      )
      .join('');
    for (const s of sections) for (const f of s.fields) this.wire(f);
  }

  private hint(f: Field): string {
    if (f.key !== 'showDevOverlay') return f.hint ?? '';
    const key = settings.bindings.devOverlay?.[0];
    return key ? `${f.hint}, also on ${keyName(key)}` : (f.hint ?? '');
  }

  private controlHtml(f: Field): string {
    const v = settings[f.key] as unknown;
    if (f.type === 'range') {
      const n = Number(v);
      return `<div class="sp-range"><input type="range" min="${f.min}" max="${f.max}" step="${f.step}" value="${n}" aria-label="${f.label}" style="--p:${this.fillPct(f, n)}%"><output>${f.fmt(n)}</output></div>`;
    }
    if (f.type === 'select')
      return `<div class="sp-seg" role="radiogroup" aria-label="${f.label}">${f.options
        .map(
          ([val, txt]) =>
            `<button role="radio" data-v="${val}" class="${String(val) === String(v) ? 'on' : ''}" aria-checked="${String(val) === String(v)}">${txt}</button>`,
        )
        .join('')}</div>`;
    return `<button class="sp-toggle" aria-pressed="${!!v}" aria-label="${f.label}"><i></i><span>${v ? 'ON' : 'OFF'}</span></button>`;
  }

  private fillPct(f: Field & { type: 'range' }, n: number) {
    return (((n - f.min) / (f.max - f.min)) * 100).toFixed(1);
  }

  private wire(f: Field) {
    const row = this.body.querySelector<HTMLElement>(`.sp-row[data-key="${f.key}"]`);
    if (!row) return;
    const s = settings as unknown as Record<string, unknown>;
    if (f.type === 'range') {
      const input = row.querySelector('input')!;
      const out = row.querySelector('output')!;
      input.addEventListener('input', () => {
        const n = Number(input.value);
        s[f.key] = n;
        out.textContent = f.fmt(n);
        input.style.setProperty('--p', `${this.fillPct(f, n)}%`);
        saveSettings();
      });
    } else if (f.type === 'select') {
      for (const b of row.querySelectorAll<HTMLButtonElement>('.sp-seg button'))
        b.addEventListener('click', () => {
          const raw = b.dataset.v!;
          s[f.key] = typeof f.options[0][0] === 'number' ? Number(raw) : raw;
          for (const o of row.querySelectorAll<HTMLButtonElement>('.sp-seg button')) {
            o.classList.toggle('on', o === b);
            o.setAttribute('aria-checked', String(o === b));
          }
          saveSettings();
        });
    } else {
      const b = row.querySelector<HTMLButtonElement>('.sp-toggle')!;
      b.addEventListener('click', () => {
        const on = !s[f.key];
        s[f.key] = on;
        b.setAttribute('aria-pressed', String(on));
        b.querySelector('span')!.textContent = on ? 'ON' : 'OFF';
        saveSettings();
      });
    }
  }

  // ---------------------------------------------------------------- controls

  private renderControls() {
    const b = settings.bindings;
    const cell = (action: string, slot: number) => {
      const code = b[action]?.[slot];
      const listen = this.listening?.action === action && this.listening.slot === slot;
      const cls = ['sp-key', code ? '' : 'empty', listen ? 'listen' : '', this.flash.get(action) === slot ? 'changed' : '']
        .filter(Boolean)
        .join(' ');
      const text = listen ? 'PRESS A KEY' : code ? keyName(code) : slot === 0 ? 'UNBOUND' : '';
      return `<button class="${cls}" data-action="${action}" data-slot="${slot}" aria-label="${actionLabel(action)}, ${slot ? 'alternate' : 'primary'} key">${text}</button>`;
    };
    const groups = bindingGroups();
    this.body.innerHTML = `<div class="sp-binds">${groups
      .map(
        (g) =>
          `<section class="sp-sec"><h4>${g.title}</h4><div class="sp-bhead"><span></span><span>PRIMARY</span><span>ALTERNATE</span></div>${g.actions
            .map(
              (a) =>
                `<div class="sp-bind ${this.flash.has(a) ? 'flash' : ''}" data-action="${a}"><span>${actionLabel(a)}</span>${cell(a, 0)}${cell(a, 1)}</div>`,
            )
            .join('')}</section>`,
      )
      .join('')}</div>`;
    this.flash.clear();
    for (const k of this.body.querySelectorAll<HTMLButtonElement>('.sp-key'))
      k.addEventListener('click', () => {
        const action = k.dataset.action!;
        const slot = Number(k.dataset.slot);
        if (this.listening?.action === action && this.listening.slot === slot) this.stopListening();
        else this.startListening(action, slot);
      });
  }

  private startListening(action: string, slot: number) {
    this.stopListening();
    // The alternate of an action without a primary fills the primary.
    const have = settings.bindings[action]?.length ?? 0;
    this.listening = { action, slot: Math.min(slot, have) };
    this.renderControls();
    this.setNote(
      `Press a key or mouse button for <b>${actionLabel(action)}</b>. <kbd>ESC</kbd> cancels, <kbd>DEL</kbd> clears.`,
      0,
    );
    window.addEventListener('mousedown', this.onMouseDown, true);
    window.addEventListener('wheel', this.onWheel, { capture: true, passive: false });
  }

  private stopListening() {
    if (!this.listening) return;
    this.listening = null;
    window.removeEventListener('mousedown', this.onMouseDown, true);
    window.removeEventListener('wheel', this.onWheel, true);
    if (this.tab === 'controls' && this.isOpen) this.renderControls();
    this.setNote('');
  }

  private bind(code: string | null) {
    const l = this.listening;
    if (!l) return;
    const before = settings.bindings[l.action]?.[l.slot] ?? null;
    const res = assignBinding(settings.bindings, l.action, l.slot, code);
    this.stopListening();
    if (!res.changed) return;
    saveSettings();
    const me = actionLabel(l.action);
    this.flash.set(l.action, code === null ? -1 : Math.min(l.slot, settings.bindings[l.action].length - 1));
    let msg =
      code === null
        ? `<b>${me}</b>: ${before ? `${keyName(before)} cleared` : 'cleared'}.`
        : `<b>${me}</b> is on ${keyName(code)}.`;
    if (res.other && code) {
      const o = res.other;
      const other = actionLabel(o.action);
      this.flash.set(o.action, o.to ? settings.bindings[o.action].indexOf(o.to) : -1);
      if (o.to) msg = `${keyName(code)} was on <b>${other}</b>: swapped, ${other} is now on ${keyName(o.to)}.`;
      else {
        const left = settings.bindings[o.action];
        msg = `${keyName(code)} was on <b>${other}</b>: cleared there, ${other} ${left.length ? `keeps ${left.map(keyName).join(' and ')}` : 'is now unbound'}.`;
      }
    }
    this.renderControls();
    this.setNote(msg, 6000);
  }

  private onKey = (e: KeyboardEvent) => {
    if (!this.isOpen) return;
    if (this.listening) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') this.stopListening();
      else if (e.code === 'Delete') this.bind(null);
      else if (isReservedCode(settings.bindings, e.code))
        this.setNote(`${keyName(e.code)} is reserved. Press another key, or <kbd>ESC</kbd> to cancel.`, 0);
      else this.bind(e.code);
      return;
    }
    // Everything typed here belongs to the panel, never to the game behind it.
    e.stopImmediatePropagation();
    if (e.code === 'Escape') {
      e.preventDefault();
      this.close();
    }
  };

  private onMouseDown = (e: MouseEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    this.bind(`Mouse${e.button}`);
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.deltaY !== 0) this.bind(e.deltaY < 0 ? 'WheelUp' : 'WheelDown');
  };

  /** Side mouse buttons would navigate the page back or forward on release. */
  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 3 || e.button === 4) e.preventDefault();
  };

  // ---------------------------------------------------------------- footer

  private setNote(html: string, ms = 0) {
    clearTimeout(this.noteTimer);
    this.note.innerHTML = html;
    if (ms > 0) this.noteTimer = window.setTimeout(() => (this.note.innerHTML = ''), ms);
  }

  private disarmReset() {
    clearTimeout(this.resetArmed);
    this.resetArmed = 0;
    this.resetBtn.classList.remove('armed');
    this.resetBtn.textContent = 'RESET TO DEFAULTS';
  }

  /** Reset the current tab; the first click arms the button, the second within 3 s resets. */
  private reset() {
    if (!this.resetArmed) {
      this.resetBtn.classList.add('armed');
      this.resetBtn.textContent = `RESET ${TABS.find(([id]) => id === this.tab)![1]}?`;
      this.resetArmed = window.setTimeout(() => this.disarmReset(), 3000);
      return;
    }
    this.stopListening();
    const s = settings as unknown as Record<string, unknown>;
    if (this.tab === 'controls') {
      // In place, so anything holding settings.bindings keeps a live object.
      for (const a of Object.keys(settings.bindings)) if (!(a in DEFAULT_BINDINGS)) delete settings.bindings[a];
      for (const [a, codes] of Object.entries(DEFAULT_BINDINGS))
        if (!isDevAction(a) || !settings.bindings[a]) settings.bindings[a] = [...codes];
    } else {
      const d = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
      for (const sec of SECTIONS[this.tab]) for (const f of sec.fields) s[f.key] = d[f.key];
    }
    saveSettings();
    this.render();
    this.setNote(`${TABS.find(([id]) => id === this.tab)![1]} is back to the defaults.`, 4000);
  }
}
