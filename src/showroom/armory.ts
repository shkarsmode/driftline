import { Box3, Group, type Object3D, Vector3 } from 'three';
import { devSave } from '../core/devSave';
import { type GunParts, loadGun } from '../render/gunAssets';
import { SHIELD_TIERS } from '../sim/combat/health';
import {
  AMMO_COLORS,
  cycleTime,
  TIERS,
  WEAPON_ORDER,
  type WeaponDef,
  type WeaponId,
  WEAPONS,
  zoneDamage,
} from '../sim/weapons/defs';
import { simulateSpray } from '../sim/weapons/spray';
import { Studio } from './studio';

const CLASS_NAME: Record<WeaponDef['cls'], string> = {
  ar: 'ASSAULT RIFLE',
  smg: 'SMG',
  pistol: 'PISTOL',
  sniper: 'SNIPER RIFLE',
};
const MODE_NAME: Record<WeaponDef['mode'], string> = { auto: 'FULL AUTO', semi: 'SEMI AUTO', bolt: 'BOLT ACTION' };
const SIGHT_NAME: Record<WeaponDef['sight'], string> = {
  iron: 'IRON SIGHTS',
  holo: 'HOLO SIGHT',
  scope4: '4X SCOPE',
  scope6: '6X SCOPE',
};

/**
 * Where each named part travels in the field-strip view: a direction in model space
 * (x right, y up, +z toward the stock) times the gun's bounding radius.
 */
const STRIP: Record<string, [number, number, number]> = {
  mag: [0, -0.3, 0.03],
  bolt: [0, 0.08, 0.2],
  trigger: [0, -0.1, 0],
  hammer: [0, 0.14, 0.12],
  cylinder: [-0.24, -0.14, 0],
  ejector: [-0.24, -0.14, -0.16],
  barrel: [0, 0, -0.22],
  scope: [0, 0.22, 0],
};
const PART_LABEL: Record<string, string> = {
  mag: 'MAGAZINE',
  bolt: 'BOLT',
  trigger: 'TRIGGER',
  hammer: 'HAMMER',
  cylinder: 'CYLINDER',
  ejector: 'EJECTOR',
  barrel: 'BARREL',
  scope: 'OPTIC',
};

const fmt = (v: number, d = 0) => v.toFixed(d);

/** Rounds per minute including the bolt: what the trigger can actually deliver. */
const effectiveRpm = (d: WeaponDef) => 60 / cycleTime(d);

interface StatRow {
  label: string;
  value: string;
  sub?: string;
  /** 0..1 bar fill against the other five weapons. */
  norm: number;
}

function spanOf(values: number[]) {
  return { min: Math.min(...values), max: Math.max(...values) };
}

/** Bar fill: higher is better unless `invert`; never empty so the row still reads as a bar. */
function norm(v: number, all: number[], invert = false, log = false) {
  const f = (x: number) => (log ? Math.log(x) : x);
  const { min, max } = spanOf(all.map(f));
  const k = max > min ? (f(v) - min) / (max - min) : 1;
  return 0.06 + 0.94 * (invert ? 1 - k : k);
}

function statRows(def: WeaponDef, tier: number): StatRow[] {
  const all = WEAPON_ORDER.map((id) => WEAPONS[id]);
  const dps = (d: WeaponDef) => d.damage / cycleTime(d);
  const head = zoneDamage(def, 'head', 0);
  const legs = zoneDamage(def, 'legs', 0);
  const mag = def.mag[tier];
  return [
    {
      label: 'DAMAGE',
      value: fmt(def.damage),
      sub: `HEAD ${head} · LEGS ${legs}`,
      norm: norm(
        def.damage,
        all.map((d) => d.damage),
        false,
        true,
      ),
    },
    {
      label: 'FIRE RATE',
      value: fmt(effectiveRpm(def)),
      sub: 'RPM',
      norm: norm(effectiveRpm(def), all.map(effectiveRpm), false, true),
    },
    {
      label: 'DAMAGE / SEC',
      value: fmt(dps(def)),
      sub: 'BODY',
      norm: norm(dps(def), all.map(dps)),
    },
    {
      label: 'MAGAZINE',
      value: fmt(mag),
      sub: def.fixedReserve ? `+${def.fixedReserve} SPARE, NO REFILLS` : 'ROUNDS',
      norm: norm(
        mag,
        all.map((d) => d.mag[tier]),
        false,
        true,
      ),
    },
    {
      label: 'RELOAD',
      value: `${fmt(def.reloadTac[tier], 2)}`,
      sub: `EMPTY ${fmt(def.reloadEmpty[tier], 2)} S`,
      norm: norm(
        def.reloadTac[tier],
        all.map((d) => d.reloadTac[tier]),
        true,
      ),
    },
    {
      label: 'VELOCITY',
      value: fmt(def.speed),
      sub: 'M/S',
      norm: norm(
        def.speed,
        all.map((d) => d.speed),
      ),
    },
    {
      label: 'AIM TIME',
      value: fmt(def.adsIn * 1000),
      sub: `MS · MOVE ${fmt(def.adsMove * 100)}%`,
      norm: norm(
        def.adsIn,
        all.map((d) => d.adsIn),
        true,
      ),
    },
  ];
}

interface TtkRow {
  tier: number;
  ehp: number;
  shots: number;
  time: number;
  reloads: number;
}

/** Time to kill with every round landing, counting the reloads a magazine forces. */
function ttk(def: WeaponDef, tier: number, ehp: number, zone: 'body' | 'head'): Omit<TtkRow, 'tier' | 'ehp'> {
  const dmg = zoneDamage(def, zone, 0);
  const shots = Math.ceil(ehp / dmg - 1e-9);
  const mag = def.mag[tier];
  const reloads = Math.floor((shots - 1) / mag);
  return { shots, reloads, time: (shots - 1) * cycleTime(def) + reloads * def.reloadTac[tier] };
}

function sprayPath(id: WeaponId, tier: number): string {
  const shots = simulateSpray(id, tier, 17);
  const xs = shots.map((s) => s.x);
  const ys = shots.map((s) => s.y);
  // A view at least 4 x 6 degrees, centered on the spray's horizontal middle.
  const minX = Math.min(-2, ...xs) - 0.6;
  const maxX = Math.max(2, ...xs) + 0.6;
  const minY = -0.8;
  const maxY = Math.max(5, ...ys) + 0.8;
  const W = 200;
  const H = 220;
  const sx = W / (maxX - minX);
  const sy = H / (maxY - minY);
  const s = Math.min(sx, sy);
  const cx = W / 2 - ((minX + maxX) / 2) * s;
  const px = (x: number) => cx + x * s;
  const py = (y: number) => H - 14 - (y - minY) * s;
  let grid = '';
  for (let g = Math.ceil((0 - cx) / s); g <= Math.floor((W - cx) / s); g++)
    grid += `<line x1="${px(g).toFixed(1)}" y1="0" x2="${px(g).toFixed(1)}" y2="${H}" class="${g === 0 ? 'axis' : ''}"/>`;
  for (let g = Math.ceil(minY); g <= Math.floor(maxY + 2); g++) {
    const y = py(g);
    if (y < 0 || y > H) continue;
    grid += `<line x1="0" y1="${y.toFixed(1)}" x2="${W}" y2="${y.toFixed(1)}" class="${g === 0 ? 'axis' : ''}"/>`;
  }
  const pts = shots.map((p) => `${px(p.x).toFixed(1)},${py(p.y).toFixed(1)}`).join(' ');
  const dots = shots
    .map(
      (p, i) =>
        `<circle cx="${px(p.x).toFixed(1)}" cy="${py(p.y).toFixed(1)}" r="${i === 0 ? 4 : 2.6}" class="${i === 0 ? 'first' : ''}"><title>Shot ${i + 1}: ${p.x.toFixed(2)}° right, ${p.y.toFixed(2)}° up</title></circle>`,
    )
    .join('');
  const last = shots[shots.length - 1];
  const label = `<text x="${Math.min(W - 4, px(last.x) + 8).toFixed(1)}" y="${Math.max(12, py(last.y) - 6).toFixed(1)}" class="lbl">${shots.length}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Recoil of a full magazine without pull-down"><g class="grid">${grid}</g><polyline points="${pts}" class="path"/>${dots}${label}</svg>`;
}

/** The Armory: every weapon on a turntable with its numbers, recoil and a field strip. */
export async function startArmory(root: HTMLElement) {
  const boot = document.createElement('div');
  boot.className = 'boot';
  boot.innerHTML = '<div><div class="logo">DRIFTLINE</div><div class="bar"><i></i></div></div>';
  document.body.appendChild(boot);
  await Promise.all([document.fonts.load('700 64px "Barlow Condensed"'), document.fonts.load('400 14px "Barlow"')]);

  const canvas = document.createElement('canvas');
  root.appendChild(canvas);
  const studio = new Studio(canvas);

  const ui = document.createElement('div');
  ui.className = 'armory';
  ui.innerHTML = `
    <header class="ar-top">
      <div style="display:flex;gap:20px"><a class="ar-back" href="?">← MENU</a><a class="ar-back" href="?mode=lab">MOVEMENT LAB</a></div>
      <div class="ar-brand"><b>DRIFTLINE</b><span>ARMORY</span></div>
    </header>
    <nav class="ar-list"></nav>
    <aside class="ar-card">
      <div class="ar-head">
        <div class="ar-tags"></div>
        <h1 class="ar-name"></h1>
        <p class="ar-role"></p>
      </div>
      <div class="ar-tiers"></div>
      <div class="ar-stats"></div>
      <section class="ar-block">
        <div class="ar-block-h"><span>TIME TO KILL</span><div class="ar-seg"><button data-z="body" class="on">BODY</button><button data-z="head">HEAD</button></div></div>
        <div class="ar-ttk"></div>
        <p class="ar-note">All hits land. 100 health plus the shield; reloads counted.</p>
      </section>
      <section class="ar-block ar-recoil">
        <div class="ar-block-h"><span>RECOIL</span><em>FULL MAGAZINE · AIMING · NO PULL-DOWN · GRID 1°</em></div>
        <div class="ar-spray"></div>
      </section>
    </aside>
    <div class="ar-actions">
      <button class="ar-strip">FIELD STRIP <kbd>F</kbd></button>
      <a class="ar-try" href="#">TRY IN THE RANGE</a>
    </div>
    <div class="ar-callouts"></div>
    <div class="ar-hint">DRAG TO ORBIT · SCROLL TO ZOOM · <kbd>←</kbd><kbd>→</kbd> WEAPON · <kbd>1</kbd>-<kbd>4</kbd> TIER</div>`;
  root.appendChild(ui);
  const $ = <T extends HTMLElement>(sel: string) => ui.querySelector(sel) as T;
  const list = $('.ar-list');
  const card = $('.ar-card');
  const callouts = $('.ar-callouts');

  let current: WeaponId = 'pike';
  let tier = 3;
  let zone: 'body' | 'head' = 'body';
  let stripOn = false;
  let stripK = 0;
  const models = new Map<WeaponId, Promise<GunParts>>();
  const getModel = (id: WeaponId) => {
    let p = models.get(id);
    if (!p) {
      p = loadGun(id, 'fp');
      models.set(id, p);
    }
    return p;
  };
  let parts: GunParts | null = null;
  const partHome = new Map<Object3D, Vector3>();

  for (const [i, id] of WEAPON_ORDER.entries()) {
    const d = WEAPONS[id];
    const b = document.createElement('button');
    b.className = 'ar-item';
    b.dataset.id = id;
    b.style.setProperty('--ammo', AMMO_COLORS[d.ammo]);
    b.innerHTML = `<span class="n">0${i + 1}</span><b>${d.name}</b><em>${CLASS_NAME[d.cls]}</em><i></i>`;
    b.onclick = () => select(id);
    list.appendChild(b);
  }
  const tierBox = $('.ar-tiers');
  for (const [i, t] of TIERS.entries()) {
    const b = document.createElement('button');
    b.style.setProperty('--tier', t.color);
    b.textContent = t.name;
    b.onclick = () => setTier(i);
    tierBox.appendChild(b);
  }
  for (const b of ui.querySelectorAll<HTMLButtonElement>('.ar-seg button'))
    b.onclick = () => {
      zone = b.dataset.z as 'body' | 'head';
      for (const o of ui.querySelectorAll('.ar-seg button')) o.classList.toggle('on', o === b);
      renderCard();
    };
  $('.ar-strip').onclick = () => setStrip(!stripOn);

  function renderCard() {
    const def = WEAPONS[current];
    const ammo = AMMO_COLORS[def.ammo];
    card.style.setProperty('--ammo', ammo);
    card.style.setProperty('--tier', TIERS[tier].color);
    $('.ar-tags').innerHTML = [
      `<span class="ammo">${def.ammo.toUpperCase()} AMMO</span>`,
      `<span>${CLASS_NAME[def.cls]}</span>`,
      `<span>${MODE_NAME[def.mode]}</span>`,
      `<span>${SIGHT_NAME[def.sight]}</span>`,
    ].join('');
    $('.ar-name').textContent = def.name;
    $('.ar-role').textContent = def.role;
    for (const [i, b] of [...tierBox.children].entries()) b.classList.toggle('on', i === tier);
    $('.ar-stats').innerHTML = statRows(def, tier)
      .map(
        (r) =>
          `<div class="ar-stat"><span class="l">${r.label}</span><b>${r.value}</b><em>${r.sub ?? ''}</em><div class="bar"><i style="width:${(r.norm * 100).toFixed(1)}%"></i></div></div>`,
      )
      .join('');
    // Time to kill against each shield level; bars share one scale across all six weapons.
    const levels = [1, 2, 3, 4];
    const worst = Math.max(
      ...WEAPON_ORDER.flatMap((id) => levels.map((l) => ttk(WEAPONS[id], tier, 100 + SHIELD_TIERS[l].max, zone).time)),
    );
    $('.ar-ttk').innerHTML = levels
      .map((l) => {
        const s = SHIELD_TIERS[l];
        const ehp = 100 + s.max;
        const r = ttk(def, tier, ehp, zone);
        const w = Math.max(2, (r.time / worst) * 100);
        const reload = r.reloads ? `<em class="rl">+${r.reloads} RELOAD</em>` : '';
        return `<div class="ar-ttk-row" style="--shield:${s.color}"><span class="sh">${s.name.replace('LEVEL ', 'LV ')}<small>${ehp}</small></span><div class="bar"><i style="width:${w.toFixed(1)}%"></i></div><b>${r.time.toFixed(2)}<small>S</small></b><span class="hits">${r.shots} HITS${reload}</span></div>`;
      })
      .join('');
    $('.ar-spray').innerHTML = sprayPath(current, tier);
    const tryLink = $<HTMLAnchorElement>('.ar-try');
    tryLink.href = `?mode=lab&weapon=${current}&tier=${tier}`;
    for (const b of list.children) b.classList.toggle('on', (b as HTMLElement).dataset.id === current);
  }

  async function select(id: WeaponId) {
    current = id;
    renderCard();
    studio.setAccent(AMMO_COLORS[WEAPONS[id].ammo]);
    const p = await getModel(id);
    if (current !== id) return;
    parts = p;
    partHome.clear();
    // Home positions are stored once per model: a cached model may come back stripped.
    p.root.traverse((o) => {
      if (!STRIP[o.name]) return;
      if (!o.userData.home) o.userData.home = o.position.clone();
      o.position.copy(o.userData.home);
      partHome.set(o, o.userData.home);
    });
    p.root.updateMatrixWorld(true);
    gunRadius = new Box3().setFromObject(p.root).getSize(new Vector3()).length() / 2;
    p.root.position.set(0, 0, 0);
    p.root.rotation.set(0, 0, 0);
    p.root.scale.setScalar(1);
    // Show the gun side-on to the default camera: muzzle to the left.
    const holder = p.root.parent?.userData.armoryHolder ? p.root.parent : null;
    const pivot = holder ?? new Group();
    if (!holder) {
      pivot.userData.armoryHolder = true;
      pivot.add(p.root);
      p.root.rotation.y = Math.PI / 2;
    }
    pivot.position.set(0, 0, 0);
    pivot.scale.setScalar(1);
    studio.show(pivot, { lift: WEAPONS[id].cls === 'pistol' ? 0.5 : 0.36 });
    stripK = stripOn ? 1 : 0;
    applyStrip();
    // Warm the neighbours so switching is instant.
    for (const n of WEAPON_ORDER) void getModel(n);
  }

  function setTier(t: number) {
    tier = Math.max(0, Math.min(3, t));
    renderCard();
  }

  function setStrip(on: boolean) {
    stripOn = on;
    $('.ar-strip').classList.toggle('on', on);
  }

  let gunRadius = 0.4;
  function applyStrip() {
    const e = stripK * stripK * (3 - 2 * stripK) * gunRadius;
    for (const [o, home] of partHome) {
      const d = STRIP[o.name];
      o.position.set(home.x + d[0] * e, home.y + d[1] * e, home.z + d[2] * e);
    }
    // Lift the gun as it opens so dropped parts stay above the podium.
    if (parts) parts.root.position.y = 0.2 * e;
  }

  // Callouts for stripped parts: labels that follow the parts on screen.
  const calloutEls = new Map<string, HTMLElement>();
  const tmp = new Vector3();
  function updateCallouts() {
    const visible = stripK > 0.6 && parts;
    callouts.style.opacity = visible ? String(Math.min(1, (stripK - 0.6) / 0.3)) : '0';
    if (!visible) return;
    const w = studio.renderer.width;
    const h = studio.renderer.height;
    const seen = new Set<string>();
    for (const [o] of partHome) {
      const name = o.name;
      seen.add(name);
      let el = calloutEls.get(name);
      if (!el) {
        el = document.createElement('div');
        el.className = 'ar-callout';
        callouts.appendChild(el);
        calloutEls.set(name, el);
      }
      let text = PART_LABEL[name] ?? name.toUpperCase();
      if (name === 'mag') text += ` · ${WEAPONS[current].mag[tier]}`;
      if (name === 'cylinder') text += ` · ${WEAPONS[current].mag[tier]}`;
      el.textContent = text;
      o.getWorldPosition(tmp);
      tmp.project(studio.camera);
      const behind = tmp.z > 1;
      el.style.display = behind ? 'none' : '';
      el.style.transform = `translate(${((tmp.x * 0.5 + 0.5) * w).toFixed(1)}px, ${((-tmp.y * 0.5 + 0.5) * h).toFixed(1)}px)`;
    }
    for (const [name, el] of calloutEls) if (!seen.has(name)) el.style.display = 'none';
  }

  const actions = $('.ar-actions');
  const layout = () => {
    const r = card.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    studio.rightInset = r.width + 24;
    studio.leftInset = l.right > 0 ? l.right : 0;
    studio.applyInsets();
    actions.style.left = `${studio.leftInset + 16}px`;
    actions.style.right = `${studio.rightInset + 16}px`;
  };
  window.addEventListener('resize', layout);
  layout();

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const i = WEAPON_ORDER.indexOf(current);
    if (e.code === 'ArrowRight' || e.code === 'ArrowDown') select(WEAPON_ORDER[(i + 1) % WEAPON_ORDER.length]);
    else if (e.code === 'ArrowLeft' || e.code === 'ArrowUp')
      select(WEAPON_ORDER[(i + WEAPON_ORDER.length - 1) % WEAPON_ORDER.length]);
    else if (e.code === 'KeyF') setStrip(!stripOn);
    else if (/^Digit[1-4]$/.test(e.code)) setTier(Number(e.code.slice(5)) - 1);
  });

  const params = new URLSearchParams(location.search);
  const start = params.get('weapon') as WeaponId | null;
  await select(start && WEAPONS[start] ? start : 'pike');
  boot.classList.add('done');
  setTimeout(() => boot.remove(), 700);

  let last = performance.now();
  let paused = false;
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!paused) step(dt);
    requestAnimationFrame(frame);
  };
  const step = (dt: number) => {
    const target = stripOn ? 1 : 0;
    if (stripK !== target) {
      stripK = target > stripK ? Math.min(1, stripK + dt / 0.6) : Math.max(0, stripK - dt / 0.45);
      applyStrip();
    }
    studio.update(dt);
    studio.render(dt);
    updateCallouts();
  };
  requestAnimationFrame(frame);

  (window as any).__armory = {
    studio,
    select,
    setTier,
    setStrip,
    /** Stop the clock and step it by hand (for captures from a hidden tab). */
    pause(on = true) {
      paused = on;
    },
    advance(seconds: number) {
      const n = Math.max(1, Math.round(seconds * 60));
      for (let i = 0; i < n; i++) step(1 / 60);
    },
    view(az: number, el: number, dist = 1) {
      studio.setView(az, el, dist);
    },
    async capture(name: string) {
      const b = await studio.capture();
      return devSave(`docs/showcase/${name}.png`, b);
    },
  };
}
