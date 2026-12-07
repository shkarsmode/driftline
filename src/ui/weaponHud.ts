import { type PerspectiveCamera, Vector3 } from 'three';
import { DEG } from '../core/math';
import { SHIELD_TIERS } from '../sim/combat/health';
import { AMMO_COLORS, TIERS } from '../sim/weapons/defs';
import type { WeaponController } from '../sim/weapons/weapon';

interface DamageNumber {
  el: HTMLElement;
  target: number;
  value: number;
  pos: Vector3;
  age: number;
  life: number;
  crit: boolean;
}

const AMMO_ICON: Record<string, string> = {
  light: '<svg viewBox="0 0 12 20"><path d="M3 19V8l3-6 3 6v11z"/></svg>',
  heavy: '<svg viewBox="0 0 14 20"><path d="M2 19V9l5-7 5 7v10z"/></svg>',
  sniper: '<svg viewBox="0 0 12 22"><path d="M3.5 21V9L6 1l2.5 8v12z"/></svg>',
  special: '<svg viewBox="0 0 16 22"><path d="M3 21V10L8 1l5 9v11z"/><path d="M3 15h10" stroke="#000" stroke-width="1.5"/></svg>',
};

/**
 * Weapon HUD: ammo panel (bottom right), a crosshair whose gap is the real spread cone at
 * the current FOV, hit markers (head and kill variants), floating damage numbers in the
 * shield color that stack per target, a reload ring and the scope overlay for magnified sights.
 */
export class WeaponHud {
  readonly el: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly magEl: HTMLElement;
  private readonly resEl: HTMLElement;
  private readonly nameEl: HTMLElement;
  private readonly tierEl: HTMLElement;
  private readonly ammoEl: HTMLElement;
  private readonly otherEl: HTMLElement;
  private readonly spreadEl: HTMLElement;
  private readonly hitEl: HTMLElement;
  private readonly ringEl: HTMLElement;
  private readonly scopeEl: HTMLElement;
  private readonly numbersEl: HTMLElement;
  private readonly numbers: DamageNumber[] = [];
  private hitT = 0;
  private key = '';
  private readonly v = new Vector3();

  constructor(parent: HTMLElement, crosshair: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'whud';
    this.el.innerHTML = `
      <div class="wpanel">
        <div class="wtop"><span class="ammo-ico"></span><b class="wname"></b><span class="wtier"></span></div>
        <div class="wammo"><b class="mag">0</b><span class="res"></span></div>
        <div class="wother"></div>
      </div>
      <div class="scope"><svg viewBox="-100 -100 200 200" preserveAspectRatio="xMidYMid slice">
        <defs><mask id="scopeHole"><rect x="-400" y="-400" width="800" height="800" fill="#fff"/><circle r="47" fill="#000"/></mask></defs>
        <rect x="-400" y="-400" width="800" height="800" fill="#05070a" mask="url(#scopeHole)"/>
        <circle r="47" fill="none" stroke="#000" stroke-width="2.4" opacity="0.8"/>
        <g class="reticle" stroke="#0c0d0e" stroke-width="0.35" fill="none">
          <path d="M-47 0H-3M3 0H47M0 3V47"/>
          <path d="M-47 0H-30M30 0H47" stroke-width="1.4"/><path d="M0 30V47" stroke-width="1.4"/>
          <path d="M-1.2 6h2.4M-1.8 12h3.6M-1.2 18h2.4M-1.8 24h3.6" stroke-width="0.3"/>
        </g>
        <circle class="reticle-dot" r="0.55" fill="#ff4a1c"/>
      </svg></div>
      <div class="dmgnums"></div>`;
    parent.appendChild(this.el);
    this.panel = this.el.querySelector('.wpanel')!;
    this.magEl = this.el.querySelector('.mag')!;
    this.resEl = this.el.querySelector('.res')!;
    this.nameEl = this.el.querySelector('.wname')!;
    this.tierEl = this.el.querySelector('.wtier')!;
    this.ammoEl = this.el.querySelector('.ammo-ico')!;
    this.otherEl = this.el.querySelector('.wother')!;
    this.scopeEl = this.el.querySelector('.scope')!;
    this.numbersEl = this.el.querySelector('.dmgnums')!;
    // Crosshair parts live inside the existing crosshair element.
    this.spreadEl = document.createElement('div');
    this.spreadEl.className = 'spread';
    this.spreadEl.innerHTML = '<i class="l"></i><i class="r"></i><i class="t"></i><i class="b"></i>';
    this.hitEl = document.createElement('div');
    this.hitEl.className = 'hitmark';
    this.hitEl.innerHTML = '<i></i><i></i><i></i><i></i>';
    this.ringEl = document.createElement('div');
    this.ringEl.className = 'reload-ring';
    crosshair.append(this.spreadEl, this.hitEl, this.ringEl);
  }

  /** Hit marker: `kind` picks the color and shape. */
  hit(kind: 'body' | 'head' | 'shield' | 'kill') {
    this.hitEl.dataset.kind = kind;
    this.hitEl.classList.remove('on');
    void this.hitEl.offsetWidth;
    this.hitEl.classList.add('on');
    this.hitT = kind === 'kill' ? 0.4 : 0.16;
  }

  /** Floating damage that stacks per target while hits keep landing. */
  damage(target: number, value: number, at: Vector3, color: string, crit: boolean) {
    let n = this.numbers.find((d) => d.target === target && d.age < 0.9);
    if (!n) {
      const el = document.createElement('div');
      el.className = 'dmg';
      this.numbersEl.appendChild(el);
      n = { el, target, value: 0, pos: new Vector3(), age: 0, life: 1.1, crit: false };
      this.numbers.push(n);
    }
    n.value += value;
    n.pos.copy(at);
    n.age = 0;
    n.crit = n.crit || crit;
    n.el.textContent = Math.round(n.value).toString();
    n.el.style.color = color;
    n.el.classList.toggle('crit', crit);
    n.el.classList.remove('pop');
    void n.el.offsetWidth;
    n.el.classList.add('pop');
  }

  update(dt: number, wc: WeaponController, cam: PerspectiveCamera, width: number, height: number, show: boolean) {
    const w = wc.weapon;
    this.el.style.display = show ? '' : 'none';
    this.spreadEl.style.display = show && w ? '' : 'none';
    const def = w?.def;
    // Panel.
    if (w && def) {
      const other = wc.slots.find((s, i) => s && i !== wc.active);
      const res = w.reserve === Infinity ? '&infin;' : String(w.reserve);
      const key = `${def.id}|${w.tier}|${w.mag}|${res}|${other?.def.id ?? ''}|${wc.phase}`;
      if (key !== this.key) {
        this.key = key;
        this.nameEl.textContent = def.name;
        this.tierEl.textContent = TIERS[w.tier].name;
        this.panel.style.setProperty('--tier', TIERS[w.tier].color);
        this.ammoEl.innerHTML = AMMO_ICON[def.ammo];
        this.ammoEl.style.color = AMMO_COLORS[def.ammo];
        this.magEl.textContent = String(w.mag);
        this.resEl.innerHTML = res;
        const low = w.mag <= Math.ceil(w.magSize * 0.25);
        this.panel.dataset.ammo = w.mag === 0 ? 'empty' : low ? 'low' : 'ok';
        this.otherEl.textContent = other ? other.def.name : '';
      }
      this.panel.style.display = '';
    } else {
      this.panel.style.display = 'none';
      this.key = '';
    }

    // Crosshair gap = half the cone projected at the current vertical FOV.
    if (def) {
      const half = (wc.spread * 0.5 * DEG) / 1;
      const px = (Math.tan(half) / Math.tan((cam.fov * DEG) / 2)) * (height / 2);
      const gap = Math.max(3, px);
      this.spreadEl.style.setProperty('--gap', `${gap.toFixed(1)}px`);
      const fade = Math.max(0, 1 - wc.ads * 2.2) * (1 - wc.sprintPose * 0.8);
      this.spreadEl.style.opacity = fade.toFixed(3);
    }
    // Reload ring.
    if (wc.phase === 'reload') {
      this.ringEl.style.display = '';
      this.ringEl.style.setProperty('--p', wc.phaseProgress.toFixed(3));
    } else this.ringEl.style.display = 'none';
    // Scope.
    const scoped = !!def && (def.sight === 'scope4' || def.sight === 'scope6') && wc.ads > 0.94;
    this.scopeEl.classList.toggle('on', scoped && show);

    // Hit marker timer.
    if (this.hitT > 0) {
      this.hitT -= dt;
      if (this.hitT <= 0) this.hitEl.classList.remove('on');
    }

    // Damage numbers follow their world point and drift up.
    for (let i = this.numbers.length - 1; i >= 0; i--) {
      const n = this.numbers[i];
      n.age += dt;
      if (n.age >= n.life) {
        n.el.remove();
        this.numbers.splice(i, 1);
        continue;
      }
      this.v.copy(n.pos).project(cam);
      const visible = this.v.z < 1 && Math.abs(this.v.x) < 1.2 && Math.abs(this.v.y) < 1.2;
      const x = (this.v.x * 0.5 + 0.5) * width + 18;
      const y = (-this.v.y * 0.5 + 0.5) * height - 14 - n.age * 26;
      n.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      n.el.style.opacity = visible ? String(Math.min(1, (n.life - n.age) / 0.3)) : '0';
    }
  }
}

/** Shield tier color, or warm white for health damage. */
export function damageColor(tier: number, onShield: boolean): string {
  return onShield ? SHIELD_TIERS[tier].color : '#f4f1ea';
}
