import { saveSettings, settings, type Settings } from '../core/settings';

export interface Station {
  name: string;
  hint?: string;
}

type Field =
  | { key: keyof Settings; label: string; type: 'range'; min: number; max: number; step: number; fmt?: (v: number) => string }
  | { key: keyof Settings; label: string; type: 'select'; options: [string | number, string][] }
  | { key: keyof Settings; label: string; type: 'toggle' };

const FIELDS: Field[] = [
  { key: 'sensitivity', label: 'Mouse sensitivity', type: 'range', min: 0.2, max: 8, step: 0.05, fmt: (v) => v.toFixed(2) },
  { key: 'fov', label: 'Field of view', type: 'range', min: 70, max: 110, step: 1, fmt: (v) => v.toFixed(0) },
  { key: 'invertY', label: 'Invert look', type: 'toggle' },
  {
    key: 'adsMultiplier',
    label: 'ADS sensitivity',
    type: 'range',
    min: 0.3,
    max: 2,
    step: 0.05,
    fmt: (v) => `x${v.toFixed(2)}`,
  },
  {
    key: 'adsMode',
    label: 'Aim down sights',
    type: 'select',
    options: [
      ['hold', 'Hold'],
      ['toggle', 'Toggle'],
    ],
  },
  {
    key: 'sprintMode',
    label: 'Sprint',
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
    type: 'select',
    options: [
      ['hold', 'Hold'],
      ['toggle', 'Toggle'],
    ],
  },
  {
    key: 'viewShake',
    label: 'Sprint view shake',
    type: 'range',
    min: 0,
    max: 1,
    step: 0.05,
    fmt: (v) => `${Math.round(v * 100)}%`,
  },
  { key: 'fovAbilityScaling', label: 'Slide FOV change', type: 'toggle' },
  {
    key: 'grappleModel',
    label: 'Grapple model',
    type: 'select',
    options: [
      ['pull', 'Pull (datamined)'],
      ['rope', 'Rope (prototype)'],
    ],
  },
  { key: 'labFastCooldowns', label: 'Fast ability recharge (lab)', type: 'toggle' },
  {
    key: 'labWeaponTier',
    label: 'Bench weapon tier',
    type: 'select',
    options: [
      [0, 'Basic'],
      [1, 'Common'],
      [2, 'Rare'],
      [3, 'Epic'],
    ],
  },
  {
    key: 'grappleCooldown',
    label: 'Grapple cooldown',
    type: 'select',
    options: [
      ['charges', '2 charges, 20 s'],
      ['distance', 'By distance, 10 to 30 s'],
    ],
  },
  {
    key: 'quality',
    label: 'Quality preset',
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
    type: 'range',
    min: 0.5,
    max: 1.5,
    step: 0.05,
    fmt: (v) => `${Math.round(v * 100)}%`,
  },
  {
    key: 'shadows',
    label: 'Shadows',
    type: 'select',
    options: [
      ['off', 'Off'],
      ['low', 'Low'],
      ['high', 'High'],
    ],
  },
  { key: 'ambientOcclusion', label: 'Ambient occlusion', type: 'toggle' },
  { key: 'bloom', label: 'Bloom', type: 'toggle' },
  {
    key: 'fpsCap',
    label: 'Frame rate cap',
    type: 'select',
    options: [
      [0, 'Display'],
      [30, '30'],
      [60, '60'],
      [144, '144'],
      [240, '240'],
    ],
  },
];

const CONTROLS: [string, string][] = [
  ['WASD', 'Move'],
  ['Shift', 'Sprint'],
  ['Space', 'Jump, wall climb, wall kick'],
  ['Ctrl / C', 'Crouch, slide when sprinting'],
  ['Space then Ctrl', 'Superglide at the top of a mantle'],
  ['Q', 'Grapple; Space as it bites launches; Q again, Ctrl or fire lets go'],
  ['E', 'Grab a zipline; Space or Ctrl lets go'],
  ['Z', 'Zipline gun: string a fast line to where you aim'],
  ['Mouse 1 / Mouse 2', 'Fire / aim down sights'],
  ['R', 'Reload (faster with rounds left)'],
  ['1 / 2 / 3', 'Weapon slots / holster'],
  ['E at the bench', 'Take a weapon at the bench tier'],
  ['F1', 'Dev overlay'],
  ['F2', 'Speed trail'],
  ['F3', 'Record telemetry'],
  ['F4', 'Back to station'],
  ['F9', 'Capture frame'],
];

/**
 * Pause screen for the lab: station picker, controls and the settings that matter for movement.
 * Shown whenever the pointer is not locked.
 */
export class LabMenu {
  readonly root: HTMLDivElement;
  onPlay?: (station: number | null) => void;
  onSettings?: () => void;
  private selected = 0;

  constructor(
    parent: HTMLElement,
    private readonly stations: Station[],
  ) {
    this.root = document.createElement('div');
    this.root.className = 'menu';
    parent.appendChild(this.root);
    this.render();
  }

  show() {
    this.root.classList.add('open');
  }

  hide() {
    this.root.classList.remove('open');
  }

  get isOpen() {
    return this.root.classList.contains('open');
  }

  private render() {
    const st = this.stations
      .map(
        (s, i) => `<button class="station ${i === this.selected ? 'sel' : ''}" data-i="${i}">
          <span class="idx">${String(i + 1).padStart(2, '0')}</span><span class="nm">${s.name}</span>${s.hint ? `<span class="ht">${s.hint}</span>` : ''}</button>`,
      )
      .join('');
    const fields = FIELDS.map((f) => this.fieldHtml(f)).join('');
    const controls = CONTROLS.map(([k, v]) => `<div class="ctl"><kbd>${k}</kbd><span>${v}</span></div>`).join('');
    this.root.innerHTML = `
      <div class="menu-bg"></div>
      <div class="menu-inner">
        <header class="menu-head">
          <div class="brand"><span class="logo">DRIFTLINE</span><span class="sub">MOVEMENT LAB</span><a class="menu-link" href="?">← MENU</a><a class="menu-link" href="?mode=armory" style="margin-left:8px">ARMORY →</a></div>
          <p class="tag">Momentum movement test ground. Every value is measured live in the overlay.</p>
        </header>
        <section class="col stations"><h3>Stations</h3>${st}</section>
        <section class="col settings"><h3>Settings</h3>${fields}</section>
        <section class="col controls"><h3>Controls</h3>${controls}</section>
        <button class="play">CLICK TO PLAY</button>
      </div>`;
    this.root.querySelector('.play')!.addEventListener('click', () => this.onPlay?.(null));
    this.root.querySelectorAll<HTMLButtonElement>('.station').forEach((b) =>
      b.addEventListener('click', () => {
        this.selected = Number(b.dataset.i);
        this.root.querySelectorAll('.station').forEach((x) => x.classList.remove('sel'));
        b.classList.add('sel');
        this.onPlay?.(this.selected);
      }),
    );
    this.root.querySelectorAll<HTMLElement>('[data-key]').forEach((el) => this.bindField(el));
  }

  private fieldHtml(f: Field): string {
    const v = settings[f.key] as unknown;
    if (f.type === 'range') {
      const n = Number(v);
      return `<label class="field"><span>${f.label}</span><input data-key="${f.key}" type="range" min="${f.min}" max="${f.max}" step="${f.step}" value="${n}"><output>${f.fmt ? f.fmt(n) : n}</output></label>`;
    }
    if (f.type === 'select') {
      const opts = f.options
        .map(([val, txt]) => `<option value="${val}" ${String(val) === String(v) ? 'selected' : ''}>${txt}</option>`)
        .join('');
      return `<label class="field"><span>${f.label}</span><select data-key="${f.key}">${opts}</select></label>`;
    }
    return `<label class="field"><span>${f.label}</span><input data-key="${f.key}" type="checkbox" ${v ? 'checked' : ''}><i class="sw"></i></label>`;
  }

  private bindField(el: HTMLElement) {
    const key = el.dataset.key as keyof Settings;
    const f = FIELDS.find((x) => x.key === key)!;
    const apply = () => {
      const s = settings as unknown as Record<string, unknown>;
      if (f.type === 'range') {
        const n = Number((el as HTMLInputElement).value);
        s[key] = n;
        const out = el.parentElement!.querySelector('output');
        if (out) out.textContent = f.fmt ? f.fmt(n) : String(n);
      } else if (f.type === 'select') {
        const raw = (el as HTMLSelectElement).value;
        s[key] = typeof f.options[0][0] === 'number' ? Number(raw) : raw;
      } else {
        s[key] = (el as HTMLInputElement).checked;
      }
      saveSettings();
      this.onSettings?.();
    };
    el.addEventListener('input', apply);
    el.addEventListener('change', apply);
  }
}
