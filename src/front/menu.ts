import '../ui/front.css';
import { onSettingsChange } from '../core/settings';
import { LEGEND_IDS, LEGENDS, type LegendId } from '../legends/roster';
import { SettingsPanel } from '../ui/settingsPanel';
import {
  abilityRows,
  bootScreen,
  controlsReference,
  legendGlyph,
  loadFonts,
  savedLegend,
  saveLegend,
  urlLegend,
  useFrontScale,
} from './common';
import { Lobby } from './lobby';

const GEAR_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="6.6"/><path d="M12 2.4v2.8M12 18.8v2.8M2.4 12h2.8M18.8 12h2.8M5.2 5.2l2 2M16.8 16.8l2 2M5.2 18.8l2-2M16.8 7.2l2-2"/></svg>';

/**
 * The main menu: the lobby with the selected legend on its pad, navigation to every mode, the
 * legend picker with the three abilities, the DUOS - TIDEBREAK mode card and DEPLOY, which
 * starts the battle royale as the chosen legend (?mode=br&legend=<id>). The choice is
 * remembered in localStorage['driftline.legend']. ?legend=<id> preselects a legend and
 * ?settings=<tab> opens the settings on a tab.
 */
export async function startMenu(root: HTMLElement) {
  useFrontScale();
  const boot = bootScreen();
  await loadFonts();

  const canvas = document.createElement('canvas');
  root.appendChild(canvas);
  const lobby = new Lobby(canvas);

  const cards = LEGEND_IDS.map((id, i) => {
    const L = LEGENDS[id];
    return `<button class="mn-card" data-id="${id}" role="option" style="--c:${L.color};--d:${L.deep}" aria-label="${L.name}, ${L.role}">
      <span class="mn-card-n">${i + 1}</span>
      <span class="mn-card-art">${legendGlyph(id)}</span>
      <span class="mn-card-name">${L.name}</span>
      <span class="mn-card-role">${L.role}</span>
    </button>`;
  }).join('');

  const ui = document.createElement('div');
  ui.className = 'fe mn';
  ui.innerHTML = `
    <header class="mn-top">
      <a class="fe-logo" href="?" aria-label="DRIFTLINE">DRIFTLINE</a>
      <nav class="mn-nav" aria-label="Modes">
        <a href="?" class="on" aria-current="page">PLAY</a>
        <a href="?mode=legends" data-nav="legends">LEGENDS</a>
        <a href="?mode=armory">ARMORY</a>
        <a href="?mode=lab">MOVEMENT LAB</a>
        <a href="?mode=island">FREE ROAM</a>
      </nav>
      <button class="mn-gear">${GEAR_ICON}<span>SETTINGS</span></button>
    </header>
    <section class="mn-legend fe-panel" aria-live="polite">
      <div class="mn-kicker"><span>LEGEND</span><i class="mn-count"></i></div>
      <h1 class="mn-name"></h1>
      <div class="mn-role"><span class="fe-chip"></span><em></em></div>
      <div class="mn-abs"></div>
      <a class="mn-more" href="?mode=legends">BIO AND ANIMATIONS <span aria-hidden="true">›</span></a>
    </section>
    <div class="mn-strip" role="listbox" aria-label="Legends">${cards}</div>
    <aside class="mn-play">
      <div class="mn-mode fe-panel">
        <div class="mn-mode-k">MODE</div>
        <div class="mn-mode-n">DUOS - TIDEBREAK</div>
        <p>You and an AI teammate against nine bot squads.</p>
        <div class="mn-tags"><span>10 SQUADS</span><span>2 PER SQUAD</span><span>LAST SQUAD STANDING</span></div>
      </div>
      <button class="mn-deploy"><span class="mn-deploy-k">READY</span><b>DEPLOY</b><span class="mn-deploy-as"></span></button>
    </aside>
    <footer class="mn-keys" aria-label="Controls"></footer>`;
  root.appendChild(ui);
  const $ = <T extends HTMLElement>(sel: string) => ui.querySelector(sel) as T;
  const panel = $('.mn-legend');
  const strip = $('.mn-strip');
  const play = $('.mn-play');
  const top = $('.mn-top');
  const keys = $('.mn-keys');

  const settingsPanel = new SettingsPanel(root);
  $('.mn-gear').addEventListener('click', () => settingsPanel.open());
  settingsPanel.onClose = () => $('.mn-gear').focus({ preventScroll: true });

  let current: LegendId = urlLegend() ?? savedLegend();

  function select(id: LegendId) {
    const changed = id !== current;
    current = id;
    saveLegend(id);
    const L = LEGENDS[id];
    for (const el of [ui, settingsPanel.el]) {
      el.style.setProperty('--lc', L.color);
      el.style.setProperty('--ld', L.deep);
    }
    settingsPanel.el.style.setProperty('--fe-accent', L.color);
    $('.mn-count').textContent =
      `${String(LEGEND_IDS.indexOf(id) + 1).padStart(2, '0')} / ${String(LEGEND_IDS.length).padStart(2, '0')}`;
    $('.mn-name').textContent = L.name;
    $('.mn-role .fe-chip').textContent = L.role;
    $('.mn-role em').textContent = L.tagline;
    $('.mn-abs').innerHTML = abilityRows(L);
    $<HTMLAnchorElement>('.mn-more').href = `?mode=legends&legend=${id}`;
    $<HTMLAnchorElement>('[data-nav="legends"]').href = `?mode=legends&legend=${id}`;
    $('.mn-deploy-as').textContent = `AS ${L.name}`;
    for (const c of strip.querySelectorAll<HTMLElement>('.mn-card')) {
      const on = c.dataset.id === id;
      c.classList.toggle('on', on);
      c.setAttribute('aria-selected', String(on));
    }
    if (changed) {
      // Replay the panel's entrance.
      panel.classList.remove('swap');
      void panel.offsetWidth;
      panel.classList.add('swap');
    }
    void lobby.show(id);
  }

  for (const c of strip.querySelectorAll<HTMLElement>('.mn-card'))
    c.addEventListener('click', () => select(c.dataset.id as LegendId));

  const deploy = () => {
    saveLegend(current);
    location.href = `?mode=br&legend=${current}`;
  };
  $('.mn-deploy').addEventListener('click', deploy);

  window.addEventListener('keydown', (e) => {
    if (settingsPanel.isOpen || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    const i = LEGEND_IDS.indexOf(current);
    if (/^Digit[1-5]$/.test(e.code)) select(LEGEND_IDS[Number(e.code.slice(5)) - 1]);
    else if (e.code === 'ArrowRight') select(LEGEND_IDS[(i + 1) % LEGEND_IDS.length]);
    else if (e.code === 'ArrowLeft') select(LEGEND_IDS[(i + LEGEND_IDS.length - 1) % LEGEND_IDS.length]);
  });

  const renderKeys = () => {
    keys.innerHTML = controlsReference();
    $('.mn-abs').innerHTML = abilityRows(LEGENDS[current]);
  };
  onSettingsChange(renderKeys);

  // Frame the legend in the screen space the panels leave free.
  const layout = () => {
    const p = panel.getBoundingClientRect();
    const s = strip.getBoundingClientRect();
    const r = play.getBoundingClientRect();
    const t = top.getBoundingClientRect();
    lobby.setInsets({
      left: p.right,
      right: Math.max(0, window.innerWidth - r.left),
      top: t.bottom,
      bottom: Math.max(0, window.innerHeight - s.top),
    });
  };
  window.addEventListener('resize', layout);
  new ResizeObserver(layout).observe(panel);

  select(current);
  renderKeys();
  layout();
  lobby.preload(LEGEND_IDS);
  await lobby.show(current);
  lobby.start();
  boot.done();

  const tab = new URLSearchParams(location.search).get('settings');
  if (tab !== null) settingsPanel.openTab(tab || 'gameplay');

  (window as any).__menu = { lobby, select, settings: settingsPanel, deploy };
}
