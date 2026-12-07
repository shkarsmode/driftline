import { PerspectiveCamera } from 'three';
import { Island, SIZE } from '../../br/island';
import { CORE_CHARGE, HEAL_ORDER, type HealId, ITEMS, type ItemId, KD_SHIELD_HP, RARITY, slotsFor } from '../../br/items';
import { SHIELD_TIERS } from '../../sim/combat/health';
import { TIERS, WEAPON_ORDER, WEAPONS, type WeaponId } from '../../sim/weapons/defs';
import { BrHud } from './brHud';
import { clamp01, keyLabel, MINT, RING } from './dom';
import type {
  FeedKind,
  HudAction,
  HudFeedEntry,
  HudInventory,
  HudLootView,
  HudMarker,
  HudPing,
  HudPlayer,
  HudPrompt,
  HudResults,
  HudRing,
  HudSquadMember,
  HudState,
  HudWeaponSlot,
  PingKind,
  V3,
} from './hudState';

/**
 * ?mode=hud: the battle royale HUD on an animated mock match. No game and no WebGL: a painted
 * backdrop, a camera at the player's eye and a HudState the demo rewrites every frame (ring
 * countdown, incoming damage and healing, kill feed, a teammate going down and getting revived,
 * pings, death boxes). Replicas of the lab's crosshair, ability tiles and weapon panel sit in
 * their usual places so the layout can be checked against them.
 *
 * Keys: TAB inventory, M map, L death box, R results, K downed, J dropship (SPACE jumps), T next
 * teammate state, X spectate, H heal, B bright backdrop, ESC close. Drag the backdrop to turn.
 */

const COLOR = { me: '#f2b544', rook: '#4fc3f7', juno: '#d690ff' };
const BOTS = [
  'BRASK',
  'CORVEL',
  'DUNMORE',
  'EVERLY',
  'FENWICK',
  'GALLO',
  'HASKER',
  'IVERS',
  'KORDA',
  'LOWELL',
  'MERRIT',
  'NOVAK',
  'ORSINI',
  'PELL',
  'QUILL',
  'SOLANO',
  'TAVI',
  'UMBER',
];
const FEED_KINDS: FeedKind[] = ['knock', 'knock', 'knock', 'kill', 'kill', 'kill', 'finish', 'ring', 'fall', 'bleed'];
const SPAWN: [number, number] = [-140, 30];

/** Ring rounds: each closes from one entry to the next. */
const RINGS: { center: [number, number]; radius: number; damage: number }[] = [
  { center: [0, 0], radius: 520, damage: 2 },
  { center: [20, -10], radius: 330, damage: 3 },
  { center: [60, -40], radius: 200, damage: 5 },
  { center: [40, -60], radius: 110, damage: 10 },
  { center: [35, -70], radius: 50, damage: 20 },
];
const WAIT = 30;
const CLOSE = 20;
const ROUND = WAIT + CLOSE;
const RING_LOOP = (RINGS.length - 1) * ROUND + 20;

/** JUNO's scripted states, each with its length in seconds. */
const SCENES = ['alive', 'healing', 'downed', 'reviving', 'hurt', 'bleeding', 'dead', 'eliminated'] as const;
type Scene = (typeof SCENES)[number];
const SCENE_LEN: Record<Scene, number> = {
  alive: 7,
  healing: 6,
  downed: 10,
  reviving: 6,
  hurt: 6,
  bleeding: 5,
  dead: 8,
  eliminated: 6,
};

const pick = <T>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)];

function ringAt(t: number): HudRing {
  const i = Math.floor(t / ROUND);
  if (i >= RINGS.length - 1) {
    const last = RINGS[RINGS.length - 1];
    const c: [number, number] = [last.center[0], last.center[1]];
    return {
      round: RINGS.length - 1,
      rounds: RINGS.length - 1,
      phase: 'done',
      timeLeft: 0,
      center: c,
      radius: last.radius,
      next: { center: c, radius: last.radius },
      damage: last.damage,
    };
  }
  const local = t - i * ROUND;
  const a = RINGS[i];
  const b = RINGS[i + 1];
  const closing = local >= WAIT;
  const f = closing ? (local - WAIT) / CLOSE : 0;
  const mix = (x: number, y: number) => x + (y - x) * f;
  return {
    round: i + 1,
    rounds: RINGS.length - 1,
    phase: closing ? 'close' : 'wait',
    timeLeft: closing ? ROUND - local : WAIT - local,
    duration: closing ? CLOSE : WAIT,
    center: [mix(a.center[0], b.center[0]), mix(a.center[1], b.center[1])],
    radius: mix(a.radius, b.radius),
    next: { center: [b.center[0], b.center[1]], radius: b.radius },
    damage: b.damage,
  };
}

function weaponSlot(id: WeaponId, tier: number, mag: number): HudWeaponSlot {
  const w = WEAPONS[id];
  return { id, name: w.name, tier, mag, magSize: w.mag[tier], reserve: 0, ammo: w.ammo };
}

function lootBox(): HudLootView {
  const items: [ItemId, number, number?, boolean?][] = [
    ['w_verdict', 1, 3],
    ['shield3', 1, 0, true],
    ['kd2', 1],
    ['pack3', 1, 0, true],
    ['shieldpack', 2],
    ['patch', 4],
    ['stim', 2],
    ['ammo_heavy', 60],
    ['ammo_heavy', 34],
    ['ammo_sniper', 16],
  ];
  return {
    title: "CORVEL'S BOX",
    legend: 'salvo',
    items: items.map(([item, count, tier, upgrade], i) => ({ uid: i + 1, item, count, tier, upgrade })),
  };
}

function resultsFor(champion: boolean, time: number): HudResults {
  const match = Math.max(600, time);
  return {
    placement: champion ? 1 : 3,
    squads: 20,
    champion,
    time: match,
    squad: [
      { name: 'HALCYON', legend: 'tether', color: COLOR.me, kills: 6, damage: 1487, knocks: 7, revives: 1, survived: match },
      { name: 'ROOK', legend: 'bastion', color: COLOR.rook, kills: 3, damage: 902.4, knocks: 4, revives: 2, survived: match },
      // JUNO went down for good part way through, so she survived less than the match lasted.
      {
        name: 'JUNO',
        legend: 'trace',
        color: COLOR.juno,
        kills: 2,
        damage: 611,
        knocks: 2,
        revives: 0,
        survived: Math.round(match * 0.78),
      },
    ],
  };
}

const TILE_ICON =
  '<svg viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M8 32L30 10M22 9h9v9"/></svg>';
const ULT_ICON =
  '<svg viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 31L34 11M6 35v-8M3.5 35h5"/></svg>';

export async function startHudDemo(root: HTMLElement): Promise<void> {
  const boot = document.createElement('div');
  boot.className = 'boot';
  boot.innerHTML = '<div><div class="logo">DRIFTLINE</div><div class="bar"><i></i></div></div>';
  document.body.appendChild(boot);
  await Promise.all([
    document.fonts.load('700 16px "Barlow Condensed"'),
    document.fonts.load('600 16px "Barlow Condensed"'),
    document.fonts.load('italic 800 16px "Barlow Condensed"'),
    document.fonts.load('400 14px "Barlow"'),
  ]).catch(() => undefined);
  // Let the boot screen paint first. The timeout covers a background tab, where frames wait.
  await new Promise((r) => {
    requestAnimationFrame(r);
    setTimeout(r, 100);
  });
  const island = new Island(7);
  const ground = (x: number, z: number) => Math.max(0, island.heightAt(x, z));

  // Backdrop: a dark sky over dark ground with a band of far shapes that slides as the view turns.
  const bg = document.createElement('div');
  bg.style.cssText = 'position:absolute;inset:0;overflow:hidden;cursor:grab;touch-action:none';
  const far = document.createElement('div');
  far.style.cssText = 'position:absolute;left:0;right:0;top:41%;height:9%';
  bg.appendChild(far);
  root.appendChild(bg);
  let bright = false;
  const paintBackdrop = () => {
    bg.style.background = bright
      ? 'linear-gradient(180deg,#a9bccb 0%,#d9e0e2 44%,#e7e2d3 50%,#8f9172 50.2%,#5d6249 100%)'
      : 'linear-gradient(180deg,#1d2731 0%,#3a4954 42%,#56605e 50%,#2f3529 50.2%,#191d17 100%)';
    const ink = bright ? 'rgba(70,78,72,.55)' : 'rgba(10,13,12,.6)';
    far.style.background =
      `repeating-linear-gradient(90deg,transparent 0 230px,${ink} 230px 246px,transparent 246px 390px,` +
      `${ink} 390px 450px,transparent 450px 520px,${ink} 520px 528px,transparent 528px 760px)`;
    far.style.clipPath = 'polygon(0 100%,0 60%,100% 30%,100% 100%)';
  };
  paintBackdrop();

  // Replicas of the lab HUD (styles.css) for the layout check: crosshair, two ability tiles and
  // the weapon panel.
  const lab = document.createElement('div');
  lab.className = 'hud';
  lab.innerHTML =
    '<div class="crosshair"><i class="dot"></i></div>' +
    `<div class="ability" data-state="ready"><div class="tile"><div class="fill"></div>${TILE_ICON}<div class="cd"></div></div>` +
    '<div class="key">Q</div><div class="pips"><i class="full"></i><i class="full"></i></div><div class="name">GRAPPLE</div></div>' +
    `<div class="ability ult" data-state="cooldown" style="--p:.62"><div class="tile"><div class="fill"></div>${ULT_ICON}<div class="cd">38</div></div>` +
    '<div class="key">Z</div><div class="name">ZIPLINE GUN</div></div>' +
    `<div class="whud"><div class="wpanel" style="--tier:${TIERS[2].color}"><div class="wtop"><b class="wname">WASP</b>` +
    '<span class="wtier">RARE</span></div><div class="wammo"><b class="mag">17</b><span class="res">82</span></div>' +
    '<div class="wother">WARDEN</div></div></div>';
  root.appendChild(lab);

  // Under the HUD (z-index 6), so open panels cover the help line.
  const help = document.createElement('div');
  help.style.cssText =
    'position:absolute;left:50%;bottom:6px;transform:translateX(-50%);z-index:5;pointer-events:none;white-space:pre;' +
    'font:600 11px/1 "Barlow Condensed",sans-serif;letter-spacing:.14em;color:rgba(233,237,242,.55);text-shadow:0 1px 2px #000';
  help.textContent =
    'TAB INVENTORY   M MAP   L DEATH BOX   R RESULTS   K DOWNED   J DROPSHIP   T TEAMMATE   X SPECTATE   H HEAL   B BACKDROP   DRAG TO TURN';
  root.appendChild(help);
  const perf = document.createElement('div');
  perf.style.cssText =
    'position:absolute;right:8px;bottom:6px;z-index:5;pointer-events:none;white-space:pre;font:600 11px/1 "Barlow Condensed",sans-serif;' +
    'letter-spacing:.1em;color:rgba(233,237,242,.5);text-shadow:0 1px 2px #000';
  root.appendChild(perf);

  const hud = new BrHud(root, island);
  const cam = new PerspectiveCamera(70, 1, 0.1, 3000);
  cam.rotation.order = 'YXZ';

  // ---------------------------------------------------------------- mock match state
  const sy = ground(SPAWN[0], SPAWN[1]);
  const member = (id: number, name: string, legend: string, color: string, off: [number, number]): HudSquadMember => {
    const x = SPAWN[0] + off[0];
    const z = SPAWN[1] + off[1];
    return {
      id,
      name,
      legend,
      color,
      hp: 100,
      maxHp: 100,
      shield: 75,
      shieldMax: 75,
      shieldTier: 2,
      state: 'alive',
      pos: [x, ground(x, z), z],
      yaw: 0.3,
    };
  };
  const player: HudPlayer = {
    ...member(1, 'HALCYON', 'tether', COLOR.me, [0, 0]),
    coreCharge: 0.55,
    kdShieldTier: 2,
    inRing: false,
    kills: 2,
    damage: 412,
  };
  const rook = member(2, 'ROOK', 'bastion', COLOR.rook, [-13, -21]);
  const juno = member(3, 'JUNO', 'trace', COLOR.juno, [24, -44]);
  juno.shieldTier = 1;
  juno.shieldMax = juno.shield = 50;

  const inv: HudInventory = {
    capacity: slotsFor(2),
    slots: [
      { item: 'ammo_light', count: 60 },
      { item: 'ammo_light', count: 22 },
      { item: 'ammo_heavy', count: 45 },
      { item: 'ammo_sniper', count: 12 },
      { item: 'patch', count: 4 },
      { item: 'shieldpack', count: 2 },
      { item: 'stim', count: 3 },
      { item: 'fieldkit', count: 1 },
    ],
    shield: { level: 2, charge: 0, next: 0 },
    kdShield: 2,
    pack: 2,
    weapons: [weaponSlot('wasp', 2, 17), weaponSlot('warden', 3, 5)],
    active: 0,
    selectedHeal: 'patch',
    heals: { patch: 0, stim: 0, shieldpack: 0, fieldkit: 0, overhaul: 0 },
  };

  const st: HudState = {
    time: 0,
    phase: 'playing',
    squadsLeft: 17,
    playersAlive: 48,
    mapSize: SIZE,
    player,
    squad: [player, rook, juno],
    inventory: inv,
    ring: null,
    feed: [],
    pings: [],
    markers: [],
    prompt: null,
    lootView: null,
    results: null,
    panel: 'none',
    incoming: [],
  };

  /** Recompute what follows from the slots and equipment. */
  const syncInventory = () => {
    inv.capacity = slotsFor(inv.pack);
    for (const h of HEAL_ORDER) inv.heals[h] = 0;
    const ammo = { light: 0, heavy: 0, sniper: 0, special: 0 };
    for (const s of inv.slots) {
      const d = ITEMS[s.item];
      if (d.kind === 'heal') inv.heals[s.item as HealId] += s.count;
      if (d.ammo) ammo[d.ammo] += s.count;
    }
    for (const w of inv.weapons) if (w) w.reserve = w.ammo === 'special' ? 8 : ammo[w.ammo];
    const lvl = player.shieldTier;
    const next = CORE_CHARGE[lvl + 1] ?? Infinity;
    const base = CORE_CHARGE[lvl] ?? 0;
    inv.shield = {
      level: lvl,
      charge: Number.isFinite(next) ? base + player.coreCharge * (next - base) : base,
      next,
    };
    inv.kdShield = player.kdShieldTier;
    player.shieldMax = SHIELD_TIERS[lvl].max;
    player.shield = Math.min(player.shield, player.shieldMax);
  };
  syncInventory();

  const takeFromSlots = (item: ItemId, n: number) => {
    for (let i = inv.slots.length - 1; i >= 0 && n > 0; i--) {
      const s = inv.slots[i];
      if (s.item !== item) continue;
      const k = Math.min(n, s.count);
      s.count -= k;
      n -= k;
      if (s.count <= 0) inv.slots.splice(i, 1);
    }
  };
  const addToSlots = (item: ItemId, n: number): boolean => {
    const stack = ITEMS[item].stack;
    for (const s of inv.slots)
      if (s.item === item && s.count < stack) {
        const k = Math.min(n, stack - s.count);
        s.count += k;
        n -= k;
      }
    while (n > 0) {
      if (inv.slots.length >= inv.capacity) return false;
      const k = Math.min(n, stack);
      inv.slots.push({ item, count: k });
      n -= k;
    }
    return true;
  };

  // Banners.
  const banner = (title: string, sub?: string, color?: string) => {
    st.banner = { title, sub, color, age: 0 };
  };

  // Healing.
  let heal: { item: HealId; t: number } | null = null;
  let sinceHit = 10;
  const startHeal = (item: HealId) => {
    if (heal || player.state !== 'alive' || (inv.heals[item] ?? 0) <= 0) return;
    heal = { item, t: 0 };
  };

  // Incoming damage bursts.
  let nextBurst = 4;
  let burst: { from: V3; hits: number; t: number } | null = null;

  // Feed.
  let feedId = 0;
  let nextFeed = 1;
  let eliminations = 0;
  const addFeed = () => {
    const kind = pick(FEED_KINDS);
    const roll = Math.random();
    const ours = roll < 0.24;
    const lost = !ours && roll < 0.32;
    const killer = ours ? pick(['HALCYON', 'HALCYON', 'ROOK', 'JUNO']) : pick(BOTS);
    let victim = lost ? pick(['ROOK', 'JUNO']) : pick(BOTS);
    if (victim === killer) victim = BOTS[(BOTS.indexOf(victim) + 3) % BOTS.length];
    const e: HudFeedEntry = { id: ++feedId, time: st.time, kind, victim: { name: victim, squad: lost } };
    if (kind === 'knock' || kind === 'kill' || kind === 'finish') {
      e.killer = { name: killer, squad: ours };
      if (kind !== 'finish') {
        e.weapon = pick(WEAPON_ORDER);
        if (Math.random() < 0.25) e.headshot = true;
      }
      if (ours && killer === 'HALCYON' && kind !== 'knock') {
        player.kills++;
        player.damage += 140;
      }
    }
    st.feed.push(e);
    if (st.feed.length > 12) st.feed.shift();
    if (kind !== 'knock') {
      st.playersAlive = Math.max(6, st.playersAlive - 1);
      if (++eliminations % 3 === 0) st.squadsLeft = Math.max(3, st.squadsLeft - 1);
      if (st.playersAlive <= 6) {
        st.playersAlive = 48;
        st.squadsLeft = 17;
      }
    }
  };

  // Pings near the landing spot, each on its own clock (they fade out after 17 s).
  const pingDefs: {
    id: number;
    kind: PingKind;
    owner: string;
    color: string;
    label?: string;
    off: [number, number];
    phase: number;
  }[] = [
    { id: 1, kind: 'enemy', owner: 'ROOK', color: COLOR.rook, off: [38, -92], phase: 0 },
    { id: 2, kind: 'loot', owner: 'HALCYON', color: COLOR.me, label: 'SHIELD CORE LV3', off: [-26, -34], phase: 6 },
    { id: 3, kind: 'go', owner: 'JUNO', color: COLOR.juno, off: [18, 130], phase: 11 },
    { id: 4, kind: 'danger', owner: 'ROOK', color: COLOR.rook, off: [-125, -45], phase: 3 },
  ];
  const mapPings: HudPing[] = [];
  let mapPingId = 100;

  // Scripted sequences.
  let sceneIdx = 0;
  let sceneT = 0;
  let downT = -1;
  let kdHp = 0;
  /** Seconds since J: SHIP seconds aboard (SPACE jumps early), then FALL seconds of skydive. */
  let dropT = -1;
  const SHIP = 10;
  const FALL = 22;
  let spectating = false;
  let resultsMode = 0;
  let promptIdx = 0;
  let promptT = 0;
  let ringT = ROUND + 2; // start in round 2, waiting
  let lastRingKey = '';
  const shipDir: [number, number] = [0.86, -0.51];
  const shipFrom: [number, number] = [SPAWN[0] - shipDir[0] * 250, SPAWN[1] - shipDir[1] * 250];
  const shipTo: [number, number] = [SPAWN[0] + shipDir[0] * 900, SPAWN[1] + shipDir[1] * 900];

  // View.
  let yaw = 0.25;
  let pitch = 0;
  let autoTurn = 0;
  let dragX: number | null = null;
  bg.addEventListener('pointerdown', (e) => {
    dragX = e.clientX;
    bg.setPointerCapture(e.pointerId);
    bg.style.cursor = 'grabbing';
  });
  bg.addEventListener('pointermove', (e) => {
    if (dragX === null) return;
    yaw += (e.clientX - dragX) * 0.004;
    dragX = e.clientX;
    autoTurn = 6;
  });
  const endDrag = () => {
    dragX = null;
    bg.style.cursor = 'grab';
  };
  bg.addEventListener('pointerup', endDrag);
  bg.addEventListener('pointercancel', endDrag);

  const resetMatch = () => {
    st.results = null;
    resultsMode = 0;
    st.panel = 'none';
    downT = -1;
    dropT = -1;
    spectating = false;
    player.state = 'alive';
    player.hp = 100;
    player.shieldTier = 2;
    player.coreCharge = 0.55;
    player.shield = 75;
    player.kills = 2;
    player.damage = 412;
    inv.pack = 2;
    inv.weapons = [weaponSlot('wasp', 2, 17), weaponSlot('warden', 3, 5)];
    inv.slots = [
      { item: 'ammo_light', count: 60 },
      { item: 'ammo_light', count: 22 },
      { item: 'ammo_heavy', count: 45 },
      { item: 'ammo_sniper', count: 12 },
      { item: 'patch', count: 4 },
      { item: 'shieldpack', count: 2 },
      { item: 'stim', count: 3 },
      { item: 'fieldkit', count: 1 },
    ];
    player.kdShieldTier = 2;
    ringT = ROUND + 2;
    syncInventory();
  };

  hud.onAction = (a: HudAction) => {
    switch (a.type) {
      case 'close':
        st.panel = 'none';
        break;
      case 'take': {
        const lv = st.lootView;
        if (!lv) break;
        const i = lv.items.findIndex((x) => x.uid === a.uid);
        if (i < 0) break;
        const it = lv.items[i];
        const d = ITEMS[it.item];
        let ok = true;
        if (d.kind === 'weapon') {
          const slot = inv.active >= 0 ? inv.active : 0;
          inv.weapons[slot] = weaponSlot(d.weapon!, it.tier ?? 0, WEAPONS[d.weapon!].mag[it.tier ?? 0]);
        } else if (d.kind === 'shield') {
          player.shieldTier = d.level ?? 1;
          player.coreCharge = 0;
          player.shield = SHIELD_TIERS[player.shieldTier].max;
        } else if (d.kind === 'kdshield') player.kdShieldTier = d.level ?? 1;
        else if (d.kind === 'pack') inv.pack = d.level ?? 1;
        else ok = addToSlots(it.item, it.count);
        if (ok) lv.items.splice(i, 1);
        else banner('INVENTORY FULL', 'DROP SOMETHING FIRST', '#ff8a5c');
        syncInventory();
        break;
      }
      case 'drop': {
        const s = inv.slots[a.slot];
        if (!s) break;
        if (a.count !== undefined && a.count < s.count) s.count -= a.count;
        else inv.slots.splice(a.slot, 1);
        syncInventory();
        break;
      }
      case 'dropWeapon':
        inv.weapons[a.slot] = null;
        if (inv.active === a.slot) inv.active = inv.weapons[1 - a.slot] ? 1 - a.slot : -1;
        syncInventory();
        break;
      case 'dropEquip':
        if (a.which === 'shield') {
          player.shieldTier = 0;
          player.coreCharge = 0;
        } else if (a.which === 'kdShield') player.kdShieldTier = 0;
        else inv.pack = 0;
        syncInventory();
        break;
      case 'selectHeal':
        inv.selectedHeal = a.item;
        break;
      case 'useHeal':
        inv.selectedHeal = a.item;
        st.panel = 'none';
        startHeal(a.item);
        break;
      case 'mapPing': {
        const p: HudPing = {
          id: ++mapPingId,
          kind: 'go',
          owner: 'HALCYON',
          color: COLOR.me,
          pos: [a.x, ground(a.x, a.z) + 0.5, a.z],
          age: 0,
        };
        mapPings.push(p);
        if (mapPings.length > 3) mapPings.shift();
        break;
      }
      case 'playAgain':
        resetMatch();
        banner('NEW MATCH', 'DEMO RESET', COLOR.me);
        break;
      case 'toMenu':
        st.results = null;
        resultsMode = 0;
        banner('MAIN MENU', 'NOT PART OF THE DEMO', '#9aa6b4');
        break;
    }
  };

  const press = (code: string, shift = false) => {
    const toggle = (p: HudState['panel']) => {
      st.panel = st.panel === p ? 'none' : p;
    };
    switch (code) {
      case 'Tab':
        toggle('inventory');
        break;
      case 'KeyM':
        toggle('map');
        break;
      case 'KeyL':
        if (st.panel !== 'loot') st.lootView = lootBox();
        toggle('loot');
        break;
      case 'KeyR':
        resultsMode = (resultsMode + (shift ? 2 : 1)) % 3;
        break;
      case 'KeyK':
        if (downT >= 0) {
          downT = -1;
          player.state = 'alive';
          player.hp = 60;
        } else {
          downT = 0;
          kdHp = KD_SHIELD_HP[player.kdShieldTier] ?? 0;
          heal = null;
          banner('KNOCKED DOWN', 'BY KORDA WITH A BRUTE', '#ff6b5f');
        }
        break;
      case 'KeyJ':
        dropT = dropT >= 0 ? -1 : 0;
        if (dropT === 0) banner('YOU ARE THE JUMPMASTER', `PRESS ${keyLabel('jump', 'SPACE')} TO DROP THE SQUAD`, COLOR.me);
        else {
          player.state = 'alive';
          for (const m of [rook, juno]) m.state = 'alive';
        }
        break;
      case 'Space':
        if (dropT < 0 || dropT >= SHIP) return false;
        dropT = SHIP;
        break;
      case 'KeyT':
        sceneIdx = (sceneIdx + 1) % SCENES.length;
        sceneT = 0;
        break;
      case 'KeyX':
        spectating = !spectating;
        if (!spectating) player.state = 'alive';
        break;
      case 'KeyH':
        startHeal(inv.selectedHeal);
        break;
      case 'KeyB':
        bright = !bright;
        paintBackdrop();
        break;
      case 'Escape':
        if (st.panel !== 'none') st.panel = 'none';
        else resultsMode = 0;
        break;
      default:
        return false;
    }
    return true;
  };
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (press(e.code, e.shiftKey)) e.preventDefault();
  });

  // ---------------------------------------------------------------- per frame
  const tick = (dt: number) => {
    st.time += dt;
    const t = st.time;

    // View: a slow sweep unless the backdrop was dragged recently.
    if (autoTurn > 0) autoTurn -= dt;
    else yaw += Math.sin(t * 0.18) * 0.12 * dt;
    player.yaw = yaw;

    // Ring.
    ringT = (ringT + dt) % RING_LOOP;
    const ring = ringAt(ringT);
    st.ring = ring;
    const rk = `${ring.round}${ring.phase}`;
    if (rk !== lastRingKey) {
      if (lastRingKey) {
        if (ring.phase === 'close') banner('RING CLOSING', 'MOVE TO THE NEXT SAFE ZONE', RING);
        else if (ring.phase === 'done') banner('FINAL RING', 'NO MORE CLOSING', RING);
        else banner(`ROUND ${ring.round}`, `RING DAMAGE ${ring.damage} PER TICK`, COLOR.me);
      }
      lastRingKey = rk;
    }

    // Dropship and skydive.
    st.phase = 'playing';
    st.shipPath = undefined;
    player.altitude = undefined;
    player.fallSpeed = undefined;
    const shipAt = (u: number): [number, number] => [
      shipFrom[0] + (shipTo[0] - shipFrom[0]) * u,
      shipFrom[1] + (shipTo[1] - shipFrom[1]) * u,
    ];
    let px = SPAWN[0];
    let pz = SPAWN[1];
    let py = sy;
    if (dropT >= 0) {
      dropT += dt;
      const u = Math.min(1, dropT / 30);
      const ship = shipAt(u);
      st.shipPath = { from: shipFrom, to: shipTo, pos: ship };
      if (dropT < SHIP) {
        st.phase = 'dropship';
        player.state = 'dropship';
        player.altitude = 640;
        [px, pz] = ship;
        py = ground(px, pz) + 640;
      } else if (dropT < SHIP + FALL) {
        player.state = 'skydive';
        const f = (dropT - SHIP) / FALL;
        const jump = shipAt(SHIP / 30);
        const alt = 600 * (1 - f) ** 1.3;
        player.altitude = alt;
        player.fallSpeed = (1.3 * 600 * (1 - f) ** 0.3) / FALL;
        px = jump[0] + (SPAWN[0] - jump[0]) * f;
        pz = jump[1] + (SPAWN[1] - jump[1]) * f;
        py = ground(px, pz) + alt;
      } else {
        dropT = -1;
        player.state = 'alive';
      }
    }
    player.pos = [px, py, pz];
    for (const [m, off] of [
      [rook, [-13, -21]],
      [juno, [24, -44]],
    ] as [HudSquadMember, [number, number]][]) {
      const x = px + off[0] + Math.sin(t * 0.4 + m.id) * 2;
      const z = pz + off[1] + Math.cos(t * 0.3 + m.id) * 2;
      m.pos = [x, dropT >= 0 && dropT < SHIP + FALL ? py : ground(x, z), z];
      m.yaw = yaw + Math.sin(t * 0.2 + m.id) * 0.8;
    }

    // ROOK heals now and then.
    const rc = t % 24;
    rook.healing = rc > 16 && rc < 21 ? { item: 'shieldpack', progress: (rc - 16) / 5 } : undefined;
    rook.shield = rc < 12 ? 75 : rc < 16 ? 30 : rc < 21 ? 30 + (45 * (rc - 16)) / 5 : 75;
    rook.state = dropT >= 0 ? (dropT < SHIP ? 'dropship' : 'skydive') : 'alive';
    if (rook.state !== 'alive') rook.healing = undefined;

    // JUNO's scripted states.
    sceneT += dt;
    if (sceneT >= SCENE_LEN[SCENES[sceneIdx]]) {
      sceneT = 0;
      sceneIdx = (sceneIdx + 1) % SCENES.length;
    }
    const scene = SCENES[sceneIdx];
    const sf = sceneT / SCENE_LEN[scene];
    juno.healing = undefined;
    juno.bleed = undefined;
    juno.revive = undefined;
    juno.state = 'alive';
    juno.hp = 100;
    juno.shield = 50;
    player.reviving = undefined;
    switch (scene) {
      case 'healing':
        juno.hp = 40 + 60 * clamp01(sf * 1.2);
        juno.healing = sf < 0.85 ? { item: 'stim', progress: sf / 0.85 } : undefined;
        break;
      case 'downed':
        juno.state = 'downed';
        juno.hp = 0;
        juno.shield = 0;
        juno.bleed = 1 - sf * 0.45;
        break;
      case 'reviving':
        juno.state = 'downed';
        juno.hp = 0;
        juno.shield = 0;
        juno.bleed = 0.55;
        juno.revive = sf;
        if (player.state === 'alive') player.reviving = { name: 'JUNO', progress: sf };
        break;
      case 'hurt':
        juno.hp = 30;
        juno.shield = 0;
        break;
      case 'bleeding':
        juno.state = 'downed';
        juno.hp = 0;
        juno.shield = 0;
        juno.bleed = 0.5 * (1 - sf);
        break;
      case 'dead':
        juno.state = 'dead';
        juno.hp = 0;
        juno.shield = 0;
        break;
      case 'eliminated':
        juno.state = 'eliminated';
        juno.hp = 0;
        juno.shield = 0;
        break;
    }
    if (dropT >= 0) {
      juno.state = rook.state;
      juno.healing = juno.bleed = juno.revive = undefined;
      player.reviving = undefined;
    }

    // Player: downed sequence, spectating, or alive with damage and heals.
    player.bleed = undefined;
    player.revive = undefined;
    player.kdShieldUp = undefined;
    player.kdShieldHp = undefined;
    st.spectating = undefined;
    if (downT >= 0) {
      downT += dt;
      player.state = 'downed';
      player.bleed = clamp01(1 - downT / 45);
      player.hp = 100 * player.bleed;
      player.shield = 0;
      player.kdShieldUp = downT < 13;
      player.kdShieldHp = kdHp;
      player.reviving = undefined;
      if (downT > 20) player.revive = clamp01((downT - 20) / 6);
      if (downT >= 26) {
        downT = -1;
        player.state = 'alive';
        player.hp = 30;
        banner('BACK UP', 'ROOK REVIVED YOU', MINT);
      }
    } else if (spectating) {
      player.state = 'dead';
      player.hp = 0;
      player.shield = 0;
      player.reviving = undefined;
      st.spectating = 'ROOK';
    } else if (player.state === 'dead') player.state = 'alive';

    // Incoming fire: a burst of three hits every few seconds from somewhere around the player.
    sinceHit += dt;
    nextBurst -= dt;
    if (nextBurst <= 0 && !burst && (player.state === 'alive' || player.state === 'downed')) {
      const b = Math.random() * Math.PI * 2;
      const d = 40 + Math.random() * 50;
      burst = { from: [px + Math.sin(b) * d, py + 1, pz - Math.cos(b) * d], hits: 0, t: 0 };
      nextBurst = 7 + Math.random() * 4;
      // Restock heals that ran out so the demo keeps going.
      for (const h of ['patch', 'stim', 'shieldpack'] as HealId[]) if (!inv.heals[h]) addToSlots(h, 2);
      syncInventory();
    }
    if (burst) {
      burst.t += dt;
      while (burst.hits < 3 && burst.t >= burst.hits * 0.22) {
        burst.hits++;
        st.incoming.push({ from: burst.from, age: 0 });
        const dmg = 14 + Math.round(Math.random() * 8);
        sinceHit = 0;
        if (player.state === 'downed') kdHp = Math.max(0, kdHp - dmg * 3);
        else if (player.state === 'alive') {
          const s = Math.min(player.shield, dmg);
          player.shield -= s;
          player.hp = Math.max(12, player.hp - (dmg - s));
        }
      }
      if (burst.hits >= 3) {
        burst = null;
        // Returning fire charges the shield core.
        if (player.state === 'alive' && Number.isFinite(CORE_CHARGE[player.shieldTier + 1] ?? Infinity)) {
          player.coreCharge += 0.2;
          player.damage += 60;
          if (player.coreCharge >= 1) {
            player.shieldTier++;
            player.coreCharge = 0;
            const tier = SHIELD_TIERS[player.shieldTier];
            banner('SHIELD CORE EVOLVED', `${tier.name} · ${tier.max} SHIELD`, tier.color);
          }
          syncInventory();
        }
      }
    }
    for (const inc of st.incoming) inc.age += dt;
    while (st.incoming.length && st.incoming[0].age > 2) st.incoming.shift();

    // Heals: the auto heal after a quiet moment stands in for the player pressing the key.
    if (!heal && player.state === 'alive' && sinceHit > 2.2 && !player.reviving) {
      const missShield = player.shieldMax - player.shield;
      const pickHeal: HealId | null =
        player.hp < 70 && inv.heals.stim
          ? 'stim'
          : missShield >= 50 && inv.heals.shieldpack
            ? 'shieldpack'
            : missShield > 0 && inv.heals.patch
              ? 'patch'
              : player.hp < 100 && inv.heals.stim
                ? 'stim'
                : null;
      if (pickHeal) {
        inv.selectedHeal = pickHeal;
        startHeal(pickHeal);
      }
    }
    if (heal && player.state !== 'alive') heal = null;
    if (heal) {
      const def = ITEMS[heal.item].heal!;
      heal.t += dt;
      player.healing = { item: heal.item, progress: clamp01(heal.t / def.time) };
      if (heal.t >= def.time) {
        player.shield = Math.min(player.shieldMax, player.shield + def.shield);
        player.hp = Math.min(player.maxHp, player.hp + def.health);
        takeFromSlots(heal.item, 1);
        syncInventory();
        heal = null;
      }
    }
    if (!heal) player.healing = undefined;

    // Ring damage state.
    const outside = Math.hypot(px - ring.center[0], pz - ring.center[1]) > ring.radius;
    player.inRing = outside && player.state === 'alive';

    // Feed.
    nextFeed -= dt;
    if (nextFeed <= 0) {
      addFeed();
      nextFeed = 1.6 + Math.random() * 2.6;
    }

    // Pings and markers.
    st.pings.length = 0;
    for (const p of pingDefs) {
      const age = (t + p.phase) % 26;
      if (age >= 20) continue;
      const x = SPAWN[0] + p.off[0];
      const z = SPAWN[1] + p.off[1];
      st.pings.push({
        id: p.id,
        kind: p.kind,
        owner: p.owner,
        color: p.color,
        label: p.label,
        pos: [x, ground(x, z) + 0.5, z],
        age,
      });
    }
    for (let i = mapPings.length - 1; i >= 0; i--) {
      mapPings[i].age += dt;
      if (mapPings[i].age >= 20) mapPings.splice(i, 1);
    }
    st.pings.push(...mapPings);
    const box = (id: number, dx: number, dz: number, label: string): HudMarker => {
      const x = SPAWN[0] + dx;
      const z = SPAWN[1] + dz;
      return { id, kind: 'deathbox', pos: [x, ground(x, z), z], label };
    };
    st.markers = [box(1, 14, -18, 'CORVEL'), box(2, -50, -75, 'EVERLY'), box(3, 70, 20, 'PELL')];
    if (juno.state === 'dead')
      st.markers.push({ id: 9, kind: 'banner', pos: [juno.pos[0], juno.pos[1], juno.pos[2]], color: COLOR.juno, label: 'JUNO' });

    // Prompt under the crosshair.
    const interact = keyLabel('interact', 'E');
    let prompt: HudPrompt | null = null;
    if (player.state === 'alive' && dropT < 0) {
      if (scene === 'downed') prompt = { key: interact, text: 'REVIVE JUNO', sub: 'HOLD' };
      else if (scene === 'reviving')
        prompt = { key: interact, text: 'REVIVING JUNO', sub: 'KEEP HOLDING', hold: sf, color: MINT };
      else if (scene === 'dead')
        prompt = { key: interact, text: "PICK UP JUNO'S BANNER", sub: 'BRING THEM BACK AT A BEACON', color: COLOR.juno };
      else {
        promptT += dt;
        if (promptT > 4.5) {
          promptT = 0;
          promptIdx = (promptIdx + 1) % 5;
        }
        const tier = RARITY[2];
        prompt = [
          { key: interact, text: 'PICK UP WASP', sub: `${tier.name} · LIGHT ROUNDS`, color: tier.color },
          { key: interact, text: 'OPEN DEATH BOX', sub: "CORVEL'S BOX" },
          { key: interact, text: 'SWAP SHIELD CORE LV3', sub: `${RARITY[3].name} · 100 SHIELD`, color: RARITY[3].color },
          { key: interact, text: 'PICK UP HEAVY ROUNDS', sub: '20 ROUNDS', color: RARITY[1].color },
          null,
        ][promptIdx];
      }
    }
    st.prompt = prompt;

    // Results and the banner clock.
    st.results = resultsMode ? resultsFor(resultsMode === 2, t) : null;
    if (st.results) st.phase = 'ended';
    if (st.banner) {
      st.banner.age += dt;
      if (st.banner.age > 4.3) st.banner = undefined;
    }
    if (st.panel === 'loot' && !st.lootView) st.panel = 'none';
    if (st.panel !== 'loot') st.lootView = null;

    // Camera at the player's eye; the backdrop band follows the view.
    cam.position.set(px, py + 1.6, pz);
    cam.rotation.set(pitch, yaw, 0);
  };

  // ---------------------------------------------------------------- loop
  const times: number[] = [];
  let perfT = 0;
  let last = performance.now();
  let firstFrame = true;
  const step = (now: number) => {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    const w = root.clientWidth || window.innerWidth;
    const h = root.clientHeight || window.innerHeight;
    if (Math.abs(cam.aspect - w / h) > 1e-4) {
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    }
    tick(dt);
    const hfov = 2 * Math.atan(Math.tan((cam.fov * Math.PI) / 360) * cam.aspect);
    far.style.backgroundPosition = `${((yaw * w) / hfov).toFixed(1)}px 0`;

    const t0 = performance.now();
    hud.update(st, cam, w, h, dt);
    const ms = performance.now() - t0;
    times.push(ms);
    if (times.length > 240) times.shift();
    perfT += dt;
    if (perfT > 0.5) {
      perfT = 0;
      let sum = 0;
      let max = 0;
      for (const v of times) {
        sum += v;
        max = Math.max(max, v);
      }
      perf.textContent = `HUD UPDATE ${(sum / times.length).toFixed(3)} MS AVG  ${max.toFixed(2)} MS MAX`;
    }
    if (firstFrame) {
      firstFrame = false;
      boot.classList.add('done');
      setTimeout(() => boot.remove(), 600);
    }
  };
  const loop = (now: number) => {
    step(now);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  // For poking at the demo from the console. `frame(dt)` runs one frame by hand, for a hidden tab.
  (window as unknown as { __brHudDemo: unknown }).__brHudDemo = {
    hud,
    state: st,
    cam,
    tick,
    press,
    times,
    frame: (dt = 1 / 60) => step(last + dt * 1000),
    setYaw: (v: number) => {
      yaw = v;
      autoTurn = 1e9;
    },
    setPitch: (v: number) => {
      pitch = v;
    },
  };
}
