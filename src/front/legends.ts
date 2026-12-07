import '../ui/front.css';
import { type AnimationAction, AnimationMixer, Box3, LoopOnce, LoopRepeat, Vector3 } from 'three';
import { devSave } from '../core/devSave';
import { onSettingsChange } from '../core/settings';
import { LEGEND_IDS, LEGENDS, type LegendId } from '../legends/roster';
import { Studio } from '../showroom/studio';
import { abilityRows, bootScreen, legendGlyph, loadFonts, savedLegend, saveLegend, urlLegend, useFrontScale } from './common';
import { idleClip, loadLegendModel, type LegendModel } from './legendModels';

interface Entry {
  model: LegendModel;
  mixer: AnimationMixer;
  action: AnimationAction | null;
}

/** Clips that play once and hand back to the idle. */
const ONE_SHOT = /jump|fire|land|throw|hit|death|emote/i;

const clipLabel = (name: string) => name.replace(/[_-]+/g, ' ').toUpperCase();

/**
 * The legend gallery (?mode=legends): each legend on the armory's turntable studio with its
 * role, tagline, bio, abilities and signature colors, and a button for every animation clip
 * its model has. ?legend=<id> opens a given legend; SELECT keeps it for the lobby.
 */
export async function startLegends(root: HTMLElement) {
  useFrontScale();
  const boot = bootScreen();
  await loadFonts();

  const canvas = document.createElement('canvas');
  root.appendChild(canvas);
  const studio = new Studio(canvas);
  // Studio defaults are tuned for half-meter guns; a 2 m figure wants a wider AO and a lower eye.
  studio.renderer.setAo(0.35, 0.6, 1.6);
  studio.defaultAzimuth = 22;
  studio.defaultElevation = 5;
  studio.spin = 0.22;
  onSettingsChange(() => studio.renderer.applySettings());

  const ui = document.createElement('div');
  ui.className = 'fe lg';
  ui.innerHTML = `
    <header class="lg-top">
      <a class="fe-back" href="?"><span aria-hidden="true">‹</span> MENU</a>
      <div class="lg-brand"><b>DRIFTLINE</b><span>LEGENDS</span></div>
    </header>
    <nav class="lg-list" aria-label="Legends">${LEGEND_IDS.map((id, i) => {
      const L = LEGENDS[id];
      return `<button class="lg-item" data-id="${id}" style="--c:${L.color};--d:${L.deep}"><span class="lg-item-n">0${i + 1}</span>${legendGlyph(id)}<b>${L.name}</b><em>${L.role}</em></button>`;
    }).join('')}</nav>
    <aside class="lg-card fe-panel">
      <div class="lg-tags"><span class="fe-chip lg-role"></span><span class="lg-swatch"><i class="a"></i><i class="b"></i><code></code></span></div>
      <h1 class="lg-name"></h1>
      <p class="lg-tagline"></p>
      <p class="lg-bio"></p>
      <div class="lg-abs"></div>
      <button class="lg-pick"></button>
    </aside>
    <div class="lg-anims"><span class="lg-anims-k">ANIMATIONS</span><div class="lg-clips"></div></div>
    <div class="lg-hint">DRAG TO ROTATE <i>·</i> SCROLL TO ZOOM <i>·</i> <kbd>↑</kbd><kbd>↓</kbd> LEGEND <i>·</i> <kbd>ESC</kbd> MENU</div>`;
  root.appendChild(ui);
  const $ = <T extends HTMLElement>(sel: string) => ui.querySelector(sel) as T;
  const list = $('.lg-list');
  const card = $('.lg-card');
  const clipsEl = $('.lg-clips');
  const anims = $('.lg-anims');

  const entries = new Map<LegendId, Promise<Entry>>();
  const entry = (id: LegendId) => {
    let p = entries.get(id);
    if (!p) {
      p = loadLegendModel(id).then((model) => ({ model, mixer: new AnimationMixer(model.root), action: null }));
      entries.set(id, p);
    }
    return p;
  };

  let current: LegendId = urlLegend() ?? savedLegend();
  let shown: Entry | null = null;

  function renderCard(id: LegendId) {
    const L = LEGENDS[id];
    ui.style.setProperty('--lc', L.color);
    ui.style.setProperty('--ld', L.deep);
    $('.lg-role').textContent = L.role;
    $('.lg-swatch .a').style.background = L.color;
    $('.lg-swatch .b').style.background = L.deep;
    $('.lg-swatch code').textContent = L.color.toUpperCase();
    $('.lg-name').textContent = L.name;
    $('.lg-tagline').textContent = L.tagline;
    $('.lg-bio').textContent = L.bio;
    $('.lg-abs').innerHTML = abilityRows(L);
    $('.lg-pick').innerHTML = `<b>SELECT ${L.name}</b><span>FOR THE LOBBY</span>`;
    for (const b of list.querySelectorAll<HTMLElement>('.lg-item')) b.classList.toggle('on', b.dataset.id === id);
    card.classList.remove('swap');
    void card.offsetWidth;
    card.classList.add('swap');
  }

  function renderClips(e: Entry) {
    // The idle first, the rest in file order.
    const idle = idleClip(e.model.clips);
    const clips = idle ? [idle, ...e.model.clips.filter((c) => c !== idle)] : e.model.clips;
    const playing = e.action?.getClip().name;
    clipsEl.innerHTML = clips.length
      ? clips
          .map((c) => `<button data-clip="${c.name}" class="${c.name === playing ? 'on' : ''}">${clipLabel(c.name)}</button>`)
          .join('')
      : '<span class="lg-none">NONE</span>';
    for (const b of clipsEl.querySelectorAll<HTMLButtonElement>('button'))
      b.addEventListener('click', () => {
        play(e, b.dataset.clip!);
        renderClips(e);
      });
  }

  function play(e: Entry, name: string, instant = false) {
    const clip = e.model.clips.find((c) => c.name === name);
    if (!clip) return;
    const next = e.mixer.clipAction(clip);
    const once = ONE_SHOT.test(name);
    next.reset();
    next.setLoop(once ? LoopOnce : LoopRepeat, Infinity);
    next.clampWhenFinished = once;
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.play();
    const prev = e.action;
    if (prev && prev !== next) {
      if (instant) prev.stop();
      else prev.crossFadeTo(next, 0.25, false);
    }
    e.action = next;
  }

  async function select(id: LegendId) {
    current = id;
    renderCard(id);
    history.replaceState(null, '', `?mode=legends&legend=${id}`);
    const e = await entry(id);
    if (current !== id || shown === e) return;
    if (!e.action) {
      const idle = idleClip(e.model.clips);
      if (idle) play(e, idle.name, true);
      e.mixer.update(0);
    }
    const obj = e.model.root;
    // A quick A, B, C leaves A sinking on the stage: clear everything but the one leaving now.
    for (const c of [...studio.stage.children]) if (c !== shown?.model.root) studio.stage.remove(c);
    obj.removeFromParent();
    obj.position.set(0, 0, 0);
    obj.rotation.set(0, 0, 0);
    obj.scale.setScalar(1);
    obj.updateMatrixWorld(true);
    const size = new Box3().setFromObject(obj).getSize(new Vector3());
    const radius = Math.max(0.12, size.length() / 2);
    studio.setAccent(LEGENDS[id].color);
    // The clip bar's height depends on the clip count; frame the legend in the space above it.
    renderClips(e);
    layout();
    // Feet on the podium: the center sits half the height up, in units of the bounding radius.
    studio.show(obj, { lift: size.y / 2 / radius, distance: 1.02 });
    shown = e;
    limitZoom();
  }

  /** Zoom a little only: from 70% to 125% of the framing distance. */
  function limitZoom() {
    const d = studio.camera.position.distanceTo(studio.controls.target);
    studio.controls.minDistance = d * 0.7;
    studio.controls.maxDistance = d * 1.25;
  }

  for (const b of list.querySelectorAll<HTMLElement>('.lg-item'))
    b.addEventListener('click', () => select(b.dataset.id as LegendId));
  $('.lg-pick').addEventListener('click', () => {
    saveLegend(current);
    location.href = '?';
  });

  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    const i = LEGEND_IDS.indexOf(current);
    if (e.code === 'ArrowDown' || e.code === 'ArrowRight') select(LEGEND_IDS[(i + 1) % LEGEND_IDS.length]);
    else if (e.code === 'ArrowUp' || e.code === 'ArrowLeft') select(LEGEND_IDS[(i + LEGEND_IDS.length - 1) % LEGEND_IDS.length]);
    else if (/^Digit[1-5]$/.test(e.code)) select(LEGEND_IDS[Number(e.code.slice(5)) - 1]);
    else if (e.code === 'Escape') location.href = '?';
    else return;
    e.preventDefault();
  });

  function layout() {
    const r = card.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    const a = anims.getBoundingClientRect();
    studio.rightInset = Math.max(0, window.innerWidth - r.left);
    studio.leftInset = Math.max(0, l.right);
    studio.bottomInset = Math.max(0, window.innerHeight - a.top + window.innerHeight * 0.03);
    studio.applyInsets();
    if (shown) limitZoom();
  }
  window.addEventListener('resize', layout);
  layout();

  await select(current);
  for (const id of LEGEND_IDS) void entry(id);
  boot.done();

  let last = performance.now();
  let paused = false;
  const step = (dt: number) => {
    shown?.mixer.update(dt);
    studio.update(dt);
    studio.render(dt);
  };
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!paused) step(dt);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // Mixer 'finished' fires for one-shot clips: hand back to the idle.
  const backToIdle = (e: Entry) => {
    const idle = idleClip(e.model.clips);
    if (idle && e.action?.getClip() !== idle) {
      play(e, idle.name);
      if (shown === e) renderClips(e);
    }
  };
  const hooked = new WeakSet<AnimationMixer>();
  const hook = (e: Entry) => {
    if (hooked.has(e.mixer)) return;
    hooked.add(e.mixer);
    e.mixer.addEventListener('finished', () => backToIdle(e));
  };
  for (const id of LEGEND_IDS) void entry(id).then(hook);

  (window as any).__legends = {
    studio,
    select,
    play: (name: string) => shown && (play(shown, name), renderClips(shown)),
    pause(on = true) {
      paused = on;
    },
    advance(seconds: number) {
      const n = Math.max(1, Math.round(seconds * 60));
      for (let i = 0; i < n; i++) step(1 / 60);
    },
    async capture(name: string) {
      const b = await studio.capture();
      return devSave(`docs/showcase/${name}.png`, b);
    },
  };
}
