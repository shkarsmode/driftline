import { Color, PerspectiveCamera, Scene, Vector3 } from 'three';
import { type LoopHandle, sfx, stepSound } from '../audio/sfx';
import { BotBrain, PARTNER, PERSONALITIES } from '../ai/brain';
import { ITEMS } from '../br/items';
import { Match, TEAM_COLORS } from '../br/match';
import type { Soldier } from '../br/soldier';
import { devSave, stamp } from '../core/devSave';
import { Input } from '../core/input';
import { FixedLoop } from '../core/loop';
import { DEG } from '../core/math';
import { onSettingsChange, settings } from '../core/settings';
import { attachKits, isLegendId, LEGEND_IDS, LEGENDS as LEGEND_INFO, type LegendId } from '../legends';
import { DEFAULT_ENV, Environment } from '../render/environment';
import { GrappleView } from '../render/grappleView';
import { type LegendViewCtx, LegendVisuals } from '../render/legends';
import { LootView } from '../render/lootView';
import { RingView, ShipView } from '../render/matchViews';
import { Renderer } from '../render/renderer';
import { SoldierFx } from '../render/soldierFx';
import { SoldierView } from '../render/soldierView';
import { buildZiplineMeshes, ZiplineGunView } from '../render/ziplineMeshes';
import { Grapple } from '../sim/abilities/grapple';
import { GRAPPLE } from '../sim/abilities/grappleParams';
import { ZiplineGun } from '../sim/abilities/ziplineGun';
import { SHIELD_TIERS } from '../sim/combat/health';
import { Zipline, ZiplineRider } from '../sim/movement/zipline';
import { DEFAULT_MOVE } from '../sim/movement/params';
import { G_WORLD, groups, initPhysics, PhysicsWorld } from '../sim/physics';
import { Projectiles } from '../sim/weapons/projectiles';
import { ABILITY_ICONS } from '../ui/legendIcons';
import { SettingsPanel } from '../ui/settingsPanel';
import '../ui/front.css';
import type { BrHud as BrHudT } from '../ui/br/brHud';
import type { HudPing, HudResults, PingKind } from '../ui/br/hudState';
import { PlayerController, type Panel } from './brPlayer';
import { buildHudState, type HudExtras } from './brHudState';
import { CameraRig } from './cameraRig';
import { PlayerCombat } from './combat';
import { PlayerInput } from './playerInput';

const HZ = 120;

/** Original callsigns for the lobby. */
const CALLSIGNS = [
  'KESTREL',
  'MOTH',
  'RIVET',
  'SABLE',
  'QUILL',
  'DRAKE',
  'NOMAD',
  'VANTA',
  'ORBIT',
  'PYRE',
  'CINDER',
  'HALCYON',
  'JUNO',
  'LATCH',
  'MERIT',
  'OSPREY',
  'RUNE',
  'TALLOW',
  'WISP',
  'ZEPHYR',
  'BRISK',
  'FLINT',
];
/** Accent colors for the other squads' robots. */
const SQUAD_ACCENTS = [
  '#e05a4f',
  '#9b6cff',
  '#3fc98a',
  '#ff8a3d',
  '#e64fa0',
  '#c9d34a',
  '#4fd1d9',
  '#d9a066',
  '#7f8cff',
  '#b0b8c4',
];

export interface BrOptions {
  seed?: number;
  teams?: number;
  /** The player's legend (else the `legend` URL param, the last pick, or TETHER). */
  legend?: LegendId;
}

/** Duos battle royale on TIDEBREAK: the player and an AI teammate against nine bot squads. */
export async function startBr(root: HTMLElement, opts: BrOptions = {}) {
  const params = new URLSearchParams(location.search);
  const seed = opts.seed ?? (Number(params.get('seed')) || 1 + Math.floor(Math.random() * 99999));
  const teams = opts.teams ?? (Number(params.get('teams')) || 10);
  const stored = (() => {
    try {
      return localStorage.getItem('driftline.legend');
    } catch {
      return null;
    }
  })();
  const urlLegend = params.get('legend');
  const legend: LegendId = opts.legend ?? (isLegendId(urlLegend) ? urlLegend : isLegendId(stored) ? stored : 'tether');
  const info = LEGEND_INFO[legend];

  const boot = document.createElement('div');
  boot.className = 'boot';
  boot.innerHTML = '<div><div class="logo">DRIFTLINE</div><div class="bar"><i></i></div></div>';
  document.body.appendChild(boot);
  await Promise.all([
    initPhysics(),
    document.fonts.load('700 64px "Barlow Condensed"'),
    document.fonts.load('600 16px "Barlow Condensed"'),
    document.fonts.load('400 14px "Barlow"'),
  ]);
  const [{ makeIslandWorld, addIslandPhysics }, hudMod, nav] = await Promise.all([
    import('../br/islandWorld'),
    // The match still runs (without its HUD) if the HUD module fails to load.
    import('../ui/br/brHud').catch((err) => {
      console.error('Battle royale HUD unavailable', err);
      return null;
    }),
    // Bot navigation: baked offline (npm run bake:nav). Without it bots walk straight and steer round walls.
    import('../ai/nav')
      .then(({ Nav }) => Nav.load(`${import.meta.env.BASE_URL}nav/tidebreak.bin`))
      .catch((err) => {
        console.warn('Navmesh unavailable, bots walk without it', err);
        return null;
      }),
  ]);

  // World.
  const world = makeIslandWorld();
  const phys = new PhysicsWorld(-DEFAULT_MOVE.gravity, 1 / HZ);
  addIslandPhysics(phys, world);
  const canvas = document.createElement('canvas');
  canvas.tabIndex = 0;
  root.appendChild(canvas);
  const scene = new Scene();
  const camera = new PerspectiveCamera(70, 1, 0.05, 6000);
  const renderer = new Renderer(canvas, scene, camera);
  const env = new Environment(scene, renderer.gl, {
    ...DEFAULT_ENV,
    fogDensity: 0.00065,
    shadowExtent: 90,
    elevation: 34,
    azimuth: 230,
  });
  scene.add(world.meshes);
  const lines = world.level.ziplines.map((z) => new Zipline(new Vector3(...z.a), new Vector3(...z.b), !!z.vertical));
  scene.add(buildZiplineMeshes(lines));

  const input = new Input(canvas);
  const look = new PlayerInput(input);
  const rig = new CameraRig(camera);

  // Player HUD layers: weapon HUD (crosshair, ammo, hit markers) under the battle royale HUD.
  const hudEl = document.createElement('div');
  hudEl.className = 'hud';
  hudEl.innerHTML = `<div class="crosshair"><i class="dot"></i><i class="range"></i></div>
    <div class="ability" data-state="ready" style="--legend:${info.color}"><div class="tile"><div class="fill"></div>${ABILITY_ICONS[legend].tactical}<div class="cd"></div></div>
      <div class="key">Q</div><div class="pips"></div><div class="name">${info.tactical.name}</div></div>
    <div class="ability ult" data-state="ready" style="--legend:${info.color}"><div class="tile"><div class="fill"></div>${ABILITY_ICONS[legend].ultimate}<div class="cd"></div></div>
      <div class="key">Z</div><div class="name">${info.ultimate.name}</div></div>
    <div class="toast"></div>`;
  root.appendChild(hudEl);
  const crosshairEl = hudEl.querySelector('.crosshair') as HTMLElement;
  const rangeEl = hudEl.querySelector('.crosshair .range') as HTMLElement;
  const abilityEl = hudEl.querySelector('.ability') as HTMLElement;
  const abilityFill = hudEl.querySelector('.ability .fill') as HTMLElement;
  const abilityCd = hudEl.querySelector('.ability .cd') as HTMLElement;
  const abilityPips = hudEl.querySelector('.ability .pips') as HTMLElement;
  const ultEl = hudEl.querySelector('.ability.ult') as HTMLElement;
  const ultFill = hudEl.querySelector('.ability.ult .fill') as HTMLElement;
  const ultCd = hudEl.querySelector('.ability.ult .cd') as HTMLElement;
  const toastEl = hudEl.querySelector('.toast') as HTMLElement;
  let toastTimer = 0;
  const toast = (text: string, secs = 1.4) => {
    toastEl.textContent = text;
    toastEl.classList.add('show');
    toastTimer = secs;
  };

  // The match: the player's weapons and every bot's bullets share one projectile world.
  const projectiles = new Projectiles(phys);
  const combat = new PlayerCombat(phys, scene, input, look, hudEl, crosshairEl, projectiles);
  renderer.setViewmodel(combat.vm.scene, combat.vm.camera);
  combat.viewmodel.setArms(legend);
  // The teammate never plays the player's legend; everyone else is spread over all five.
  const mateLegend = LEGEND_IDS[(LEGEND_IDS.indexOf(legend) + 1 + (seed % 4)) % LEGEND_IDS.length];
  const roster = Array.from({ length: teams * 2 }, (_, i) => ({
    name: i === 0 ? 'YOU' : CALLSIGNS[(i * 7 + seed) % CALLSIGNS.length],
    legend: i === 0 ? legend : i === 1 ? mateLegend : LEGEND_IDS[(i + seed) % LEGEND_IDS.length],
  }));
  const match: Match = new Match(
    phys,
    world.island,
    world.map.loot,
    { seed, teams, teamSize: 2, roster },
    combat.wc,
    projectiles,
  );
  attachKits(match);
  const me = match.soldier(1)!;
  const mate = match.soldier(2)!;
  combat.onShot = (eye, _dir, w) => match.noise(me, eye, w.def.id);

  // TETHER's kit: grapple, zipline gun, and the map's ziplines.
  const rider = new ZiplineRider(me.mover, [...lines]);
  const zipGun = new ZiplineGun(phys, me.mover, rider);
  const zipGunView = new ZiplineGunView();
  scene.add(zipGunView.root);
  const grapple = new Grapple(phys, me.mover, {
    ...GRAPPLE,
    model: settings.grappleModel,
    cooldownMode: settings.grappleCooldown,
  });
  const grappleView = new GrappleView();
  scene.add(grappleView.root);
  const DOWN = new Vector3(0, -1, 0);
  const groundBelow = (x: number, y: number, z: number) => {
    const hit = phys.raycast(new Vector3(x, y, z), DOWN, 60, groups(0xffff, G_WORLD));
    return hit ? hit.point.y : y - 3;
  };

  const pc = new PlayerController(input, look, combat, grapple, rider, zipGun, legend);
  pc.onToast = (t) => toast(t, 1);
  match.controllers.set(me.id, pc);
  const mateBrain = new BotBrain(PARTNER, seed * 13 + 2, me, nav);
  match.controllers.set(mate.id, mateBrain);
  for (const s of match.soldiers)
    if (s.id > 2)
      match.controllers.set(
        s.id,
        new BotBrain(PERSONALITIES[(s.id + seed) % PERSONALITIES.length], seed * 7919 + s.id, null, nav),
      );

  // Views.
  const views = new Map<number, SoldierView>();
  const soldierFx = new Map<number, SoldierFx>();
  for (const s of match.soldiers) {
    const accent = s.team === me.team ? TEAM_COLORS[s.id === me.id ? 0 : 1] : SQUAD_ACCENTS[(s.team - 2) % SQUAD_ACCENTS.length];
    const v = new SoldierView(s, accent);
    views.set(s.id, v);
    soldierFx.set(s.id, new SoldierFx(v.root));
    scene.add(v.root);
  }
  // Legend ability visuals (effects, kit looks, the player's overlay) and camera shake.
  let trauma = 0;
  const legendCtx = {
    scene,
    camera,
    match,
    me,
    hud: hudEl,
    fx: combat.fx,
    shake: (amount: number) => {
      trauma = Math.min(1, trauma + amount);
    },
    firstPerson: false as boolean,
    alpha: 0,
    time: 0,
  } satisfies LegendViewCtx;
  const legendVisuals = new LegendVisuals(match.soldiers, legendCtx);
  const lootView = new LootView(match.loot);
  scene.add(lootView.root);
  const ringView = new RingView();
  scene.add(ringView.mesh);
  const shipView = new ShipView();
  scene.add(shipView.root);

  // HUD.
  const hud: Pick<BrHudT, 'el' | 'onAction' | 'update'> = hudMod
    ? new hudMod.BrHud(root, world.island)
    : { el: document.createElement('div'), onAction: () => {}, update: () => {} };
  const pings: HudPing[] = [];
  let pingId = 1;
  let banner: HudExtras['banner'];
  let results: HudResults | null = null;
  const showBanner = (title: string, sub?: string, color?: string) => (banner = { title, sub, color, age: 0 });
  const addPing = (kind: PingKind, pos: Vector3, owner: Soldier, label?: string) => {
    // One ping of each kind per owner, newest wins.
    const i = pings.findIndex((p) => p.owner === owner.name && p.kind === kind);
    if (i >= 0) pings.splice(i, 1);
    pings.push({
      id: pingId++,
      kind,
      pos: [pos.x, pos.y, pos.z],
      owner: owner.name,
      color: TEAM_COLORS[owner.id === me.id ? 0 : 1],
      label,
      age: 0,
    });
    sfx.play(kind === 'enemy' ? 'pingEnemy' : 'ping', { gain: 0.6 });
  };

  // Pointer lock, panels and pause.
  let started = false;
  let paused = false;
  const overlay = document.createElement('div');
  overlay.className = 'br-overlay';
  root.appendChild(overlay);
  const showOverlay = (html: string | null) => {
    overlay.innerHTML = html ?? '';
    overlay.classList.toggle('on', !!html);
  };
  const startCard = `<div class="br-card"><div class="br-logo">DRIFTLINE</div><div class="br-mode">DUOS - TIDEBREAK</div>
    <div class="br-legend" style="--legend:${info.color}"><b>${info.name}</b><span>${info.tactical.name} (Q) - ${info.ultimate.name} (Z)</span></div>
    <div class="br-keys"><span><kbd>SPACE</kbd> jump from the ship</span><span><kbd>E</kbd> take / open / hold to revive</span>
    <span><kbd>H</kbd> heal</span><span><kbd>TAB</kbd> backpack</span><span><kbd>M</kbd> map</span><span><kbd>MMB</kbd> ping</span></div>
    <button class="br-go">CLICK TO DEPLOY</button></div>`;
  const pauseCard = `<div class="br-card"><div class="br-mode">PAUSED</div><button class="br-go">RESUME</button>
    <button class="br-set">SETTINGS</button><a class="br-leave" href="?">LEAVE MATCH</a></div>`;
  // The menu's settings panel over the pause card; changes apply live (see onSettingsChange below).
  const settingsPanel = new SettingsPanel(root);
  settingsPanel.el.style.setProperty('--fe-accent', info.color);
  showOverlay(startCard);
  overlay.addEventListener('click', (e) => {
    const el = e.target as HTMLElement;
    if (el.closest('.br-leave')) return;
    if (el.closest('.br-set')) return settingsPanel.open();
    sfx.unlock();
    input.lock();
  });
  canvas.addEventListener('click', () => {
    sfx.unlock();
    if (!input.locked && pc.panel === 'none' && !results) input.lock();
  });
  const setPanel = (p: Panel) => {
    pc.setPanel(p);
  };
  pc.onPanel = (p) => {
    if (p === 'none') {
      if (!results) input.lock();
    } else input.unlock();
  };
  input.onLockChange = (locked) => {
    if (locked) {
      started = true;
      paused = false;
      showOverlay(null);
      if (pc.panel !== 'none') pc.setPanel('none');
    } else if (pc.panel === 'none' && !results && started) {
      paused = true;
      showOverlay(pauseCard);
    }
  };
  // Panels toggle from the key event itself so the pointer can be locked again on close.
  input.onKeyDown = (code, e) => {
    const is = (a: string) => settings.bindings[a]?.includes(code);
    if (e.repeat || !started || results) return;
    if (is('inventory')) {
      e.preventDefault();
      setPanel(pc.panel === 'inventory' || pc.panel === 'loot' ? 'none' : 'inventory');
    } else if (is('map')) setPanel(pc.panel === 'map' ? 'none' : 'map');
    else if (code === 'Escape' && pc.panel !== 'none') setPanel('none');
    else if (code === 'F9') capture(`docs/showcase/br-${stamp()}.png`);
  };
  hud.onAction = (a) => {
    switch (a.type) {
      case 'take': {
        const ok = match.take(me, a.uid);
        if (!ok) toast('CANNOT TAKE THAT', 1);
        break;
      }
      case 'drop':
        match.dropSlot(me, a.slot, a.count);
        break;
      case 'dropWeapon':
        match.dropWeapon(me, a.slot);
        break;
      case 'dropEquip':
        toast('EQUIPMENT STAYS ON', 1);
        break;
      case 'selectHeal':
        me.inv.selectedHeal = a.item;
        break;
      case 'useHeal':
        pc.pendingHeal = a.item;
        setPanel('none');
        break;
      case 'close':
        setPanel('none');
        break;
      case 'mapPing':
        addPing('go', new Vector3(a.x, world.island.heightAt(a.x, a.z) + 1, a.z), me);
        break;
      case 'playAgain':
        location.reload();
        break;
      case 'toMenu':
        location.href = '?';
        break;
    }
  };

  const makeResults = (): HudResults => {
    const team = match.team(me.team);
    return {
      placement: team.placement || 1,
      squads: match.teams.length,
      champion: match.winner === team,
      time: match.time,
      squad: team.members.map((s, i) => ({
        name: s.name,
        legend: s.legend,
        color: TEAM_COLORS[i % TEAM_COLORS.length],
        kills: s.stats.kills,
        damage: Math.round(s.stats.damage),
        knocks: s.stats.knocks,
        revives: s.stats.revives,
        survived: s.stats.diedAt >= 0 ? s.stats.diedAt : match.time,
      })),
    };
  };
  const finish = () => {
    if (results) return;
    results = makeResults();
    pc.setPanel('none');
    input.unlock();
  };

  // Simulation.
  const tmp = new Vector3();
  const tmp2 = new Vector3();
  const muzzle = new Vector3();
  const hand = new Vector3();
  let mateSawAt = -99;
  /** Right hand for the grapple rope, from the eye and the view yaw. */
  const handFrom = (eye: Vector3, out: Vector3) => {
    const sy = Math.sin(look.yaw);
    const cy = Math.cos(look.yaw);
    return out.set(eye.x + cy * 0.18 - sy * 0.3, eye.y - 0.22, eye.z - sy * 0.18 - cy * 0.3);
  };

  const ping = () => {
    if (me.state !== 'alive') return;
    const eye = me.eye;
    const dir = me.aimDir(tmp);
    // An enemy near the line of sight (within about 3 degrees), else the point looked at.
    let best: Soldier | null = null;
    let bestC = Math.cos(3 * DEG);
    for (const s of match.soldiers) {
      if (s.team === me.team || !s.alive) continue;
      const to = tmp2
        .copy(s.mover.pos)
        .setY(s.mover.pos.y + 1.2)
        .sub(eye);
      const d = to.length();
      const c = to.divideScalar(d).dot(dir);
      if (c > bestC && d < 400 && !phys.raycast(eye, to, d - 0.5, groups(0xffff, G_WORLD))) {
        bestC = c;
        best = s;
      }
    }
    if (best) {
      addPing('enemy', tmp.copy(best.mover.pos).setY(best.mover.pos.y + 1.8), me, 'ENEMY');
      return;
    }
    const hit = phys.raycast(eye, dir, 600, groups(0xffff, G_WORLD));
    if (!hit) return;
    const items = match.loot.near(hit.point, 1.6, []);
    if (items.length) {
      const g = items[0];
      addPing('loot', g.pos, me, ITEMS[g.stack.item].name);
    } else addPing('go', hit.point, me);
  };

  const simTick = (dt: number) => {
    if (input.consumePressed('ping') > 0) ping();
    match.tick(dt);
    // TETHER's abilities run after the movers, as in the lab.
    if (me.state === 'alive') {
      grapple.tick(dt, handFrom(me.eye, hand));
      if (grapple.attached && rider.riding) rider.exit('drop');
      zipGun.tick(dt);
      for (const e of zipGun.events) {
        if (e.type === 'fail') toast(e.reason === 'tooClose' ? 'TOO CLOSE' : 'NO ANCHOR POINT', 1);
        if (e.type === 'denied') toast('ULTIMATE CHARGING', 0.7);
        if (e.type === 'placed' || e.type === 'removed') zipGunView.sync(zipGun, groundBelow);
      }
      for (const e of grapple.events)
        if (e.type === 'denied') toast(grapple.charges.lockout > 0 ? 'GRAPPLE LOCKED' : 'GRAPPLE RECHARGING', 0.7);
    } else pc.cancelAbilities();
    zipGun.events.length = 0;
    grapple.events.length = 0;
    rider.events.length = 0;

    for (const e of match.events) {
      switch (e.type) {
        case 'shot':
          if (e.soldier !== me) {
            // Muzzle in front of the bot's right shoulder.
            const s = e.soldier;
            const sy = Math.sin(s.yaw);
            const cy = Math.cos(s.yaw);
            muzzle.set(e.origin.x + cy * 0.2 - sy * 0.75, e.origin.y - 0.12, e.origin.z - sy * 0.2 - cy * 0.75);
            combat.fx.shot(e.projectile, muzzle, e.origin);
            sfx.shot(e.weapon, e.origin);
          }
          break;
        case 'impact': {
          const h = e.hit;
          combat.fx.impact(
            h.point,
            h.normal,
            h.surface,
            tmp.copy(h.projectile.vel).normalize(),
            h.projectile.def.cls === 'sniper',
            // A dome or a gun shield has no surface to mark.
            h.kind !== 'shield',
          );
          break;
        }
        case 'hit':
          if (e.zone === 'ring') break;
          if (e.attacker === me) combat.showHit(e.target.id, e.res, e.point, e.dir, e.zone === 'head', e.zone === 'kd');
          else if (e.target !== me)
            combat.fx.hitTarget(e.point, e.dir, new Color(e.res.shield > 0 ? SHIELD_TIERS[e.res.tier].color : '#ff9a4d'), false);
          else sfx.play(e.res.shield > 0 ? 'hitShield' : 'hitBody', { gain: 0.35, spread: 0.15 });
          break;
        case 'knock':
          if (e.target === me) {
            pc.cancelAbilities();
            showBanner('KNOCKED DOWN', 'HOLD FIRE TO RAISE YOUR DOWN SHIELD', '#ff5a4f');
            sfx.play('downed', { gain: 0.8 });
          } else if (e.attacker === me) {
            showBanner(`KNOCKED ${e.target.name}`, undefined, '#ffd37a');
            sfx.play('knock', { gain: 0.8 });
          }
          break;
        case 'death':
          if (e.target === me) {
            pc.cancelAbilities();
            if (mate.alive) showBanner('YOU WERE ELIMINATED', `SPECTATING ${mate.name}`, '#ff5a4f');
          } else if (e.attacker === me) sfx.play('kill', { gain: 0.8 });
          break;
        case 'revive':
          if (e.target === me) showBanner('REVIVED', `BY ${e.by.name}`, '#7dffa8');
          if (e.target === me || e.by === me) sfx.play('revive', { gain: 0.6 });
          break;
        case 'ring':
          if (e.phase === 'close') {
            showBanner('RING CLOSING', 'MOVE TO THE SAFE ZONE', '#ff7a3d');
            sfx.play('ringAlarm', { gain: 0.5 });
          } else if (e.phase === 'wait' && e.round > 0) showBanner('RING STOPPED', `ROUND ${e.round + 1}`, '#ffd37a');
          break;
        case 'core':
          if (e.soldier === me) {
            showBanner(`SHIELD CORE LV${e.level}`, 'CHARGED BY DAMAGE', SHIELD_TIERS[e.level]?.color);
            sfx.play('core', { gain: 0.6 });
          }
          break;
        case 'jump':
          if (e.soldier === me) {
            look.reset(look.yaw, -20 * DEG);
            showBanner('JUMPED', 'LOOK DOWN TO DIVE', '#cfe8ff');
            sfx.play('jumpOut', { gain: 0.7 });
          }
          break;
        case 'land':
          if (e.soldier === me) look.reset(look.yaw, 0);
          break;
        case 'take':
          if (e.soldier === me) sfx.play(ITEMS[e.stack.item].kind === 'ammo' ? 'ammo' : 'pickup', { gain: 0.5, spread: 0.08 });
          break;
        case 'ability':
          // Third-person bodies play the cast (the player's own body is hidden in first person).
          if (e.slot !== 'passive') views.get(e.soldier.id)?.cast(e.slot);
          break;
        case 'heal':
          if (e.soldier === me) sfx.play('healDone', { gain: 0.5 });
          break;
        case 'teamOut':
          if (e.team.id === me.team) finish();
          break;
        case 'end':
          finish();
          break;
      }
    }
    legendVisuals.onEvents(match.events, legendCtx);
    // The teammate calls out enemies it spots.
    const t = mateBrain.target;
    if (t?.visible && mate.alive && match.time - mateSawAt > 12) {
      mateSawAt = match.time;
      addPing('enemy', tmp.copy(t.s.mover.pos).setY(t.s.mover.pos.y + 1.8), mate, 'ENEMY');
    }
    if (me.state === 'alive' || me.state === 'downed') rig.onTick(me.mover);
    tickSounds();
    input.endTick();
  };

  // Sounds that follow the world: footsteps and landings, bullets passing close, a heal
  // starting, and the looping beds (skydive wind, the ship's engines, the ring's drone).
  const whizzed = new Set<number>();
  const head = new Vector3();
  const seg = new Vector3();
  let wasHealing = false;
  let wind: LoopHandle | null = null;
  let engine: LoopHandle | null = null;
  let drone: LoopHandle | null = null;
  const tickSounds = () => {
    const ear = camera.position;
    for (const s of match.soldiers) {
      if (s.state !== 'alive' && s.state !== 'downed') continue;
      const mine = s === me;
      const d = mine ? 0 : s.mover.pos.distanceTo(ear);
      if (d > 50) continue;
      for (const ev of s.mover.events) {
        const at = mine ? undefined : s.mover.pos;
        if (ev.type === 'footstep')
          sfx.play(stepSound(ev.surface), { gain: (mine ? 0.32 : 0.9) * Math.min(1, ev.speed / 6 + 0.3), at, spread: 0.08 });
        else if (ev.type === 'land' && ev.impact > 2.5)
          sfx.play('land', { gain: Math.min(1, ev.impact / 10) * (mine ? 0.7 : 1), at });
        else if (ev.type === 'slideStart') sfx.play('slide', { gain: mine ? 0.45 : 0.8, at });
        else if (ev.type === 'mantle') sfx.play('mantle', { gain: mine ? 0.5 : 0.8, at });
      }
    }
    // Enemy bullets passing within 2.5 m of the head crack by.
    if (me.alive) {
      head.copy(me.eye);
      for (const p of projectiles.list) {
        if (!p.alive || p.team === me.team || whizzed.has(p.id)) continue;
        seg.subVectors(p.pos, p.prev);
        const len2 = seg.lengthSq();
        if (len2 < 1e-6) continue;
        const t = Math.max(0, Math.min(1, tmp.subVectors(head, p.prev).dot(seg) / len2));
        const closest = tmp2.copy(p.prev).addScaledVector(seg, t);
        if (closest.distanceTo(head) < 2.5) {
          whizzed.add(p.id);
          sfx.play('whiz', { gain: 0.8, at: closest, spread: 0.15 });
        }
      }
      if (whizzed.size > 200) whizzed.clear();
    }
    if (!!me.healing !== wasHealing) {
      wasHealing = !!me.healing;
      if (wasHealing) sfx.play('healStart', { gain: 0.5 });
    }
    // Beds start once audio is unlocked.
    if (sfx.ctx && !wind) {
      wind = sfx.loop('wind');
      engine = sfx.loop('engine');
      drone = sfx.loop('ring');
    }
    const fall = me.state === 'skydive' ? me.mover.vel.length() : 0;
    wind?.set(me.state === 'skydive' ? Math.min(0.7, 0.15 + fall / 60) : 0, { freq: 300 + fall * 28 });
    engine?.set(match.ship.done ? 0 : 1.2, { at: match.ship.pos });
    drone?.set(me.inRing && me.alive ? 0.45 : 0);
  };

  // Rendering.
  const camTarget = new Vector3();
  const viewDir = (yaw: number, pitch: number, out: Vector3) =>
    out.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  /** Third-person camera behind a point, looking along a view direction. */
  const chase = (pos: Vector3, yaw: number, pitch: number, dist: number, lift: number) => {
    const d = viewDir(yaw, pitch, tmp);
    camera.position.copy(pos).addScaledVector(d, -dist);
    camera.position.y += lift;
    const g = world.island.heightAt(camera.position.x, camera.position.z) + 0.5;
    if (camera.position.y < g) camera.position.y = g;
    camTarget.copy(pos).addScaledVector(d, 20);
    camera.lookAt(camTarget);
  };
  let firstPerson = false;
  let freeCam: { pos: Vector3; yaw: number; pitch: number } | null = null;
  let hideUi = false;
  let captureRequest: string | null = null;
  const capture = (path: string) => (captureRequest = path);
  let spectating: string | undefined;

  const renderFrame = (alpha: number, frameDt: number) => {
    const state = me.state;
    firstPerson = (state === 'alive' || state === 'downed') && !freeCam;
    spectating = undefined;
    if (freeCam) {
      camera.position.copy(freeCam.pos);
      camera.rotation.set(freeCam.pitch * DEG, freeCam.yaw * DEG, 0, 'YXZ');
    } else if (state === 'dropship') {
      // Orbit the ship with the mouse.
      const pitch = Math.min(-8 * DEG, look.pitch);
      chase(match.ship.pos, look.yaw, pitch, 46, 6);
    } else if (state === 'skydive') {
      tmp2.lerpVectors(me.mover.prevPos, me.mover.pos, alpha);
      tmp2.y += 1.1;
      chase(tmp2, look.yaw, look.pitch * 0.6 - 12 * DEG, 6.5, 1.2);
    } else if (state === 'dead') {
      const target = mate.alive || mate.state === 'skydive' ? mate : null;
      if (target) {
        spectating = target.name;
        tmp2.lerpVectors(target.mover.prevPos, target.mover.pos, alpha);
        tmp2.y += 1.7;
        chase(tmp2, target.yaw, target.pitch * 0.5, 4.2, 0.5);
      } else {
        // Slow orbit around where the squad fell.
        const a = match.time * 0.05;
        tmp2.copy(me.mover.pos);
        camera.position.set(tmp2.x + Math.cos(a) * 30, tmp2.y + 16, tmp2.z + Math.sin(a) * 30);
        camera.lookAt(tmp2);
      }
    } else {
      combat.beforeCamera(alpha, rig);
      rig.update(me.mover, look, alpha, frameDt);
    }
    if (trauma > 0) {
      const k = trauma * trauma;
      camera.rotateX((Math.random() * 2 - 1) * 0.014 * k);
      camera.rotateY((Math.random() * 2 - 1) * 0.014 * k);
      camera.rotateZ((Math.random() * 2 - 1) * 0.01 * k);
      trauma = Math.max(0, trauma - frameDt * 1.6);
    }
    camera.updateMatrixWorld();

    // Robots: everyone in the world; the player's own only when seen from outside.
    for (const v of views.values()) v.update(alpha, frameDt, v.soldier !== me || !firstPerson, camera);
    // Ability looks: out of phase, and enemies revealed to the squad drawn through walls.
    for (const s of match.soldiers)
      soldierFx
        .get(s.id)!
        .update(s.phased > 0, s.team !== me.team && s.alive && s.revealedTo(me.team, match.time) ? '#ff4b3a' : null);
    legendCtx.firstPerson = firstPerson;
    legendCtx.alpha = alpha;
    legendCtx.time = performance.now() / 1000;
    legendVisuals.update(match.effects, match.soldiers, frameDt, legendCtx);
    lootView.focus = pc.focus?.kind === 'item' ? pc.focus.item.uid : -1;
    lootView.update(camera.position, frameDt);
    ringView.mesh.visible = match.ship.doorsOpen;
    ringView.update(match.ring, frameDt);
    shipView.update(match.ship, camera.position, match.time);
    // Grapple rope from the arm's launcher (or just under the view), zipline gun lines.
    combat.viewmodel.grappleOut = grapple.state !== 'idle';
    if (!combat.viewmodel.ropeWorld(camera, hand)) camera.localToWorld(hand.set(0.2, -0.33, -0.3));
    grappleView.update(grapple, hand, camera.position, alpha, frameDt);
    zipGunView.update(zipGun, alpha, camera.position);
    combat.viewmodel.visible = firstPerson && state === 'alive';
    const showHud = !hideUi;
    combat.render(frameDt, alpha, camera, me.mover, env.sunDir, showHud && firstPerson, renderer.width, renderer.height);
    crosshairEl.style.display = firstPerson && state === 'alive' && pc.panel === 'none' ? '' : 'none';
    updateAbilityHud(showHud && firstPerson && state === 'alive');
    env.follow(camera.position);

    // Pings age out; the banner fades.
    for (let i = pings.length - 1; i >= 0; i--) {
      pings[i].age += frameDt;
      if (pings[i].age > 20) pings.splice(i, 1);
    }
    if (banner) {
      banner.age += frameDt;
      if (banner.age > 4) banner = undefined;
    }
    if (toastTimer > 0) {
      toastTimer -= frameDt;
      if (toastTimer <= 0) toastEl.classList.remove('show');
    }
    hud.el.style.display = hideUi ? 'none' : '';
    hud.update(
      buildHudState(match, me, pc, { pings, banner, results, spectating }),
      camera,
      renderer.width,
      renderer.height,
      frameDt,
    );
    renderer.render(frameDt);
    if (captureRequest) {
      const path = captureRequest;
      captureRequest = null;
      canvas.toBlob((b) => {
        if (b) devSave(path, b).catch(() => toast('CAPTURE FAILED', 2));
      }, 'image/png');
    }
  };

  let hudKey = '';
  function updateAbilityHud(show: boolean) {
    abilityEl.style.display = ultEl.style.display = show ? '' : 'none';
    if (!show) return;
    const kit = me.kit;
    if (legend !== 'tether' && kit) {
      // Any other legend: straight from its kit's charge states.
      const t = kit.tactical;
      const st = t.active >= 0 ? 'active' : t.charges > 0 ? 'ready' : 'cooldown';
      const cd = t.charges === 0 ? Math.ceil(t.cooldownLeft).toString() : '';
      abilityFill.style.setProperty('--p', (t.active >= 0 ? t.active : t.charges > 0 ? 1 : t.progress).toFixed(3));
      const key = `${st}|${t.charges}|${t.maxCharges}|${cd}`;
      if (key !== hudKey) {
        hudKey = key;
        abilityEl.dataset.state = st;
        abilityCd.textContent = cd;
        abilityPips.innerHTML =
          t.maxCharges > 1
            ? Array.from({ length: t.maxCharges }, (_, i) => `<i class="${i < t.charges ? 'full' : ''}"></i>`).join('')
            : '';
      }
      rangeEl.classList.remove('on');
      const u = kit.ultimate;
      ultEl.dataset.state = u.active >= 0 ? 'active' : u.charges > 0 ? 'ready' : 'cooldown';
      ultFill.style.setProperty('--p', (u.active >= 0 ? u.active : u.charges > 0 ? 1 : u.progress).toFixed(3));
      ultCd.textContent = u.charges > 0 || u.active >= 0 ? '' : `${Math.floor(u.progress * 100)}%`;
      return;
    }
    const ch = grapple.charges;
    const st = grapple.state !== 'idle' ? 'active' : ch.ready ? 'ready' : 'cooldown';
    const cd = ch.count === 0 && ch.pending < 1000 ? Math.ceil(ch.pending).toString() : '';
    abilityFill.style.setProperty('--p', (ch.count > 0 ? 1 : ch.progress).toFixed(3));
    const key = `${st}|${ch.count}|${ch.max}|${cd}`;
    if (key !== hudKey) {
      hudKey = key;
      abilityEl.dataset.state = st;
      abilityCd.textContent = cd;
      abilityPips.innerHTML = Array.from({ length: ch.max }, (_, i) => `<i class="${i < ch.count ? 'full' : ''}"></i>`).join('');
    }
    let inRange = false;
    if (grapple.state === 'idle' && ch.ready) {
      const hit = grapple.probe(me.eye, me.aimDir(tmp));
      inRange = !!hit && hit.ok;
    }
    rangeEl.classList.toggle('on', inRange);
    const uc = zipGun.charges;
    ultEl.dataset.state = zipGun.state !== 'idle' ? 'active' : uc.ready ? 'ready' : 'cooldown';
    ultFill.style.setProperty('--p', (uc.count > 0 ? 1 : uc.progress).toFixed(3));
    ultCd.textContent = uc.count > 0 ? '' : `${Math.floor(uc.progress * 100)}%`;
  }

  const loop = new FixedLoop(
    HZ,
    (dt) => {
      if (!started || paused || automationPaused) {
        input.endTick();
        return;
      }
      simTick(dt);
    },
    (alpha, frameDt) => {
      if (!automationPaused) renderFrame(alpha, frameDt);
    },
  );
  let automationPaused = false;
  loop.beforeTicks = () => {
    if (me.state !== 'dead') look.look();
    else input.consumeMouse();
    // The player's view angles are the mouse's.
    me.yaw = look.yaw;
    me.pitch = look.pitch;
  };
  loop.fpsCap = settings.fpsCap;
  // Settings changed from a menu (the pause screen's settings panel): apply them live.
  onSettingsChange(() => {
    input.rebuildBindings();
    renderer.applySettings();
    env.applySettings();
    sfx.applyVolume();
    loop.fpsCap = settings.fpsCap;
  });
  loop.start();
  boot.classList.add('done');
  setTimeout(() => boot.remove(), 600);

  // Automation hooks for playtests and captures.
  (window as any).__driftline = {
    match,
    me,
    mate,
    pc,
    combat,
    look,
    renderer,
    env,
    scene,
    camera,
    views,
    /** Start without the pointer lock (automation). */
    start() {
      started = true;
      paused = false;
      showOverlay(null);
    },
    pause(on = true) {
      automationPaused = on;
    },
    /**
     * Step the simulation by `seconds` right now (works while paused), then draw one frame. The
     * frame ages banners, pings and animations by the same time, so the HUD matches the match.
     */
    advance(seconds: number) {
      const n = Math.max(1, Math.round(seconds * HZ));
      for (let i = 0; i < n; i++) simTick(1 / HZ);
      renderFrame(1, n / HZ);
    },
    setView(yawDeg: number, pitchDeg = 0) {
      look.yaw = yawDeg * DEG;
      look.pitch = pitchDeg * DEG;
      me.yaw = look.yaw;
      me.pitch = look.pitch;
    },
    freeCam(x: number | null, y = 0, z = 0, yawDeg = 0, pitchDeg = 0) {
      freeCam = x === null ? null : { pos: new Vector3(x, y, z), yaw: yawDeg, pitch: pitchDeg };
    },
    hideUi(hide = true) {
      hideUi = hide;
      hudEl.style.display = hide ? 'none' : '';
    },
    capture(name: string) {
      capture(`docs/showcase/${name}.png`);
    },
    panel(p: Panel) {
      pc.setPanel(p);
    },
  };
}
