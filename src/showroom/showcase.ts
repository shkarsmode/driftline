/**
 * Development showcase (?mode=showcase): a scrolling gallery of how DRIFTLINE was built, from
 * the screenshots the game saves into docs/showcase (window.__driftline.capture) and the grapple
 * trajectory charts the tests write into docs/telemetry/grapple. Vite bundles the images, so the
 * page works in the production build too; an entry whose image does not exist is left out.
 */

// Work-in-progress shots (names starting with an underscore) stay out of the build.
const shots = import.meta.glob(['../../docs/showcase/**/*.png', '!../../docs/showcase/**/_*', '!../../docs/showcase/_*/**'], {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;
const charts = import.meta.glob('../../docs/telemetry/grapple/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

interface Entry {
  /** Path under docs/showcase, or 'chart:' and a file in docs/telemetry/grapple. */
  img: string;
  title: string;
  text: string;
  wide?: boolean;
}

interface Section {
  id: string;
  title: string;
  lead: string;
  entries: Entry[];
}

const SECTIONS: Section[] = [
  {
    id: 'movement',
    title: 'Movement Lab',
    lead: 'A source-style momentum controller at a fixed 120 Hz, tuned against the research document, with a training course to feel it out.',
    entries: [
      {
        img: 'lab-01-slide-hop-trail.png',
        title: 'Slide-hop trail',
        text: 'The speed trail (F2) colors the path by speed: slides, slide-jumps and air strafing keep momentum through the course.',
        wide: true,
      },
      {
        img: 'lab-02-grapple-park.png',
        title: 'Grapple park',
        text: 'Anchors at every height for the grapple: reel in, swing round a beam, jump as the hook bites to launch.',
      },
      {
        img: 'lab-03-dev-overlay.png',
        title: 'Dev overlay',
        text: 'F1 shows speed, movement state, inputs, timers and the last events, so a tuning change can be checked frame by frame.',
      },
    ],
  },
  {
    id: 'grapple',
    title: 'Grapple physics',
    lead: 'The grapple is simulated, not animated: a pull that ramps up, a rope length limit that turns into a swing, and a jump that keeps the rope. The tests fly each scenario through the real mover and plot it.',
    entries: [
      {
        img: 'chart:rooftop-20m-side.svg',
        title: 'Onto a 20 m roof',
        text: 'Side view of the path, with the rope drawn every few frames.',
      },
      {
        img: 'chart:rooftop-20m-speed.svg',
        title: 'Speed on the way up',
        text: 'Speed over time: the pull ramps up, then the release.',
      },
      {
        img: 'chart:beam-swing-side.svg',
        title: 'Swing under a beam',
        text: 'Hooking a beam overhead at speed turns the pull into a pendulum.',
      },
      {
        img: 'chart:slingshot-side.svg',
        title: 'Slingshot',
        text: 'Hooked to the ground ahead, a jump as it bites keeps the rope: the yank throws the robot up and over the anchor.',
      },
      { img: 'chart:wall-12m-side.svg', title: 'Up a 12 m wall', text: 'Straight up a wall, with the mantle at the top.' },
      {
        img: 'chart:slingshot-speed.svg',
        title: 'Slingshot speed',
        text: 'The jump meets the yank at about 19 m/s, sags over the top of the arc and builds again past the anchor; the rope lets go near 17 m/s.',
      },
    ],
  },
  {
    id: 'armory',
    title: 'Armory',
    lead: 'Six original guns modeled in Blender by script, with PBR materials, a viewmodel and a world model each. The Armory turns them on a stand next to their live stats.',
    entries: [
      { img: 'armory/lineup.png', title: 'The lineup', text: 'PIKE, BRUTE, WASP, VERDICT, WARDEN and GOLIATH.', wide: true },
      { img: 'armory/pike.png', title: 'PIKE', text: 'Light carbine: fast, flat, easy to hold on target.' },
      { img: 'armory/brute.png', title: 'BRUTE', text: 'Heavy rifle: hits hard, kicks harder.' },
      { img: 'armory/wasp.png', title: 'WASP', text: 'Twin-feed SMG for close range.' },
      { img: 'armory/verdict.png', title: 'VERDICT', text: 'Heavy revolver that rewards headshots.' },
      { img: 'armory/warden.png', title: 'WARDEN', text: 'Bolt-action rifle that resettles on the bolt.' },
      { img: 'armory/goliath.png', title: 'GOLIATH', text: 'Anti-materiel rifle: four shots, no refills.' },
    ],
  },
  {
    id: 'island',
    title: 'TIDEBREAK',
    lead: 'A compact island about a kilometer across: eight points of interest joined by roads and ziplines, with high ground, cover and long sight lines between them.',
    entries: [
      {
        img: 'island-01-vista.png',
        title: 'Across the island',
        text: 'From over SALTWORKS: RELAY in the middle, TURBINE RIDGE on the far coast.',
        wide: true,
      },
      {
        img: 'island-02-oldtown.png',
        title: 'OLD TOWN',
        text: 'Houses with stairs to every floor and the roofs, a market and parked cars for cover.',
      },
      {
        img: 'island-03-harbor.png',
        title: 'HARBOR',
        text: 'Container stacks under a gantry crane, with a zipline to its deck.',
      },
      {
        img: 'island-04-dam.png',
        title: 'THE DAM',
        text: 'High-tier loot on the crest and in a gallery that runs through the wall.',
      },
    ],
  },
  {
    id: 'br',
    title: 'Battle royale',
    lead: 'Duos against bot squads: dropship, skydive, loot, knockdowns and revives, death boxes, the ring, pings and the kill feed.',
    entries: [
      {
        img: 'br-01-dropship.png',
        title: 'The drop',
        text: 'The ship flies a random line over the island; jump when you like.',
        wide: true,
      },
      { img: 'br-02-skydive.png', title: 'Skydive', text: 'Dive to land first, glide to land far.' },
      { img: 'br-03-fight.png', title: 'Fight', text: 'Hit markers, damage numbers and shield breaks on the HUD.' },
      { img: 'br-04-map.png', title: 'Full map', text: 'The ring, the next circle, your squad and pings.' },
      { img: 'br-05-inventory.png', title: 'Inventory', text: 'Weapon slots, equipment and a backpack of stacks.' },
      { img: 'br-06-deathbox.png', title: 'Death box', text: 'Everything a fallen player carried, sorted by rarity.' },
      { img: 'br-07-downed.png', title: 'Downed', text: 'Crawl, raise the knockdown shield, wait for a revive.' },
      { img: 'br-08-results.png', title: 'Champions', text: 'The results screen with the squad and its numbers.' },
    ],
  },
  {
    id: 'legends',
    title: 'Legends',
    lead: 'Five original legends with a passive, a tactical and an ultimate each. Bots use them too.',
    entries: [
      {
        img: 'legends/lineup.png',
        title: 'The roster',
        text: 'TETHER, VEIL, SALVO, BASTION and TRACE: original robots, each built by a Python script in Blender.',
        wide: true,
      },
      {
        img: 'front/gallery.png',
        title: 'Legend gallery',
        text: 'Each legend on a turntable with its bio, its kit and every animation clip (?mode=legends).',
        wide: true,
      },
      {
        img: 'legends/tether-hero.png',
        title: 'TETHER',
        text: 'A rigging robot with a claw launcher on the forearm and a zipline gun.',
      },
      {
        img: 'legends/tether-turnaround.png',
        title: 'Turnaround',
        text: 'Modeled, rigged and animated in Blender by script, then exported as one GLB.',
      },
      {
        img: 'legends/tether-poses.png',
        title: 'Animation clips',
        text: 'Idle, run, slide, jump, grapple fire, zipline hang and the knocked crawl.',
      },
      {
        img: 'legends/tether-fp-arms.png',
        title: 'First-person arms',
        text: 'Separate arms solved with two-bone IK onto the grips of whatever gun is out.',
      },
      { img: 'legends/veil-hero.png', title: 'VEIL', text: 'Phase step and a two-way rift.' },
      {
        img: 'legends/veil-phase.png',
        title: 'Phase step',
        text: 'For 1.6 s bullets pass straight through and VEIL runs 35% faster, but cannot shoot.',
      },
      {
        img: 'legends/veil-rift.png',
        title: 'Rift',
        text: 'Two ends up to 70 m of path apart that anyone on foot can walk through for a minute.',
      },
      { img: 'legends/salvo-hero.png', title: 'SALVO', text: 'Smoke canisters and a creeping barrage.' },
      {
        img: 'legends/salvo-smoke.png',
        title: 'Smoke launcher',
        text: 'Two charges, each a canister that bursts into a 14 m wall of smoke bots cannot see through.',
      },
      {
        img: 'legends/salvo-barrage.png',
        title: 'Barrage',
        text: 'A thrown marker calls 24 shells that walk across an 18 m circle in six rows.',
      },
      {
        img: 'legends/bastion-hero.png',
        title: 'BASTION',
        text: 'A gun shield, a bullet-proof dome and a field that restores shields.',
      },
      {
        img: 'legends/bastion-gunshield.png',
        title: 'Gun shield',
        text: 'A shield in front of the gun while aiming down sights.',
      },
      { img: 'legends/bastion-dome.png', title: 'Dome', text: 'Stops bullets both ways; people walk through it.' },
      {
        img: 'legends/bastion-sanctum.png',
        title: 'Sanctum',
        text: 'A wide field that restores the shields of teammates inside and speeds up their revives.',
      },
      { img: 'legends/trace-hero.png', title: 'TRACE', text: 'Footprints, a pulse scan and the hunt.' },
      {
        img: 'legends/trace-scan.png',
        title: 'Pulse scan',
        text: 'A 70 m cone that shows the enemies inside it through walls to the whole squad.',
      },
      { img: 'legends/trace-spoor.png', title: 'Spoor', text: 'Fresh enemy footprints, fading over time.' },
    ],
  },
  {
    id: 'interface',
    title: 'Interface',
    lead: 'A custom HUD and menus built in plain DOM and CSS: original icons, every state on one page in the HUD demo.',
    entries: [
      {
        img: 'front/menu.png',
        title: 'Main menu',
        text: 'The lobby: your legend on a pad, its kit, the mode and DEPLOY.',
        wide: true,
      },
      {
        img: 'front/picker-veil.png',
        title: 'Legend select',
        text: 'Pick a legend from the cards; the lobby, colors and kit follow.',
      },
      {
        img: 'front/settings-controls.png',
        title: 'Settings',
        text: 'Mouse, field of view, every key, graphics presets and audio.',
      },
      {
        img: 'front/hud-demo.png',
        title: 'HUD demo',
        text: 'The match HUD on a scripted mock match: ring, feed, squad, pings, prompts (?mode=hud).',
      },
    ],
  },
];

const MODES: [string, string][] = [
  ['PLAY DUOS', '?mode=br'],
  ['MOVEMENT LAB', '?mode=lab'],
  ['FREE ROAM', '?mode=island'],
  ['ARMORY', '?mode=armory'],
  ['HUD DEMO', '?mode=hud'],
];

const FACTS: [string, string][] = [
  ['120 Hz', 'fixed simulation step'],
  ['5', 'legends'],
  ['6', 'guns'],
  ['8', 'points of interest'],
  ['20', 'players per match'],
  ['0', 'third-party game assets'],
];

const CSS = `
.sc { position: fixed; inset: 0; overflow-y: auto; background: radial-gradient(1200px 600px at 70% -10%, #1b2633 0%, #0b0f14 60%); user-select: text; }
.sc-wrap { max-width: 1240px; margin: 0 auto; padding: 48px 32px 96px; }
.sc-top { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; flex-wrap: wrap; }
.sc-logo { font: 800 italic 64px/0.9 var(--display); letter-spacing: 0.02em; }
.sc-logo span { color: var(--accent); }
.sc-sub { font: 600 15px var(--display); letter-spacing: 0.32em; color: var(--ink-dim); margin-top: 10px; }
.sc-modes { display: flex; gap: 8px; flex-wrap: wrap; }
.sc-modes a { font: 700 14px var(--display); letter-spacing: 0.12em; color: var(--ink); text-decoration: none; padding: 10px 14px; border: 1px solid var(--line); background: var(--panel); clip-path: polygon(8px 0, 100% 0, calc(100% - 8px) 100%, 0 100%); }
.sc-modes a:first-child { background: var(--accent); color: #140a04; border-color: transparent; }
.sc-modes a:hover { border-color: var(--accent); }
.sc-facts { display: grid; grid-template-columns: repeat(6, 1fr); gap: 1px; margin: 36px 0 12px; background: var(--line); border: 1px solid var(--line); }
.sc-facts div { background: #0e141b; padding: 16px 18px; }
.sc-facts b { display: block; font: 700 30px var(--display); color: var(--accent-2); }
.sc-facts span { font: 600 12px var(--display); letter-spacing: 0.16em; color: var(--ink-dim); text-transform: uppercase; }
.sc-nav { position: sticky; top: 0; z-index: 2; display: flex; gap: 18px; padding: 14px 0; margin-bottom: 8px; background: linear-gradient(#0b0f14 70%, transparent); }
.sc-nav a { font: 600 13px var(--display); letter-spacing: 0.18em; color: var(--ink-dim); text-decoration: none; text-transform: uppercase; }
.sc-nav a:hover { color: var(--ink); }
.sc-sec { padding-top: 36px; }
.sc-sec h2 { font: 700 34px var(--display); letter-spacing: 0.04em; margin: 0 0 6px; text-transform: uppercase; }
.sc-sec h2::before { content: ''; display: inline-block; width: 10px; height: 26px; margin-right: 12px; background: var(--accent); transform: skewX(-14deg); vertical-align: -2px; }
.sc-lead { color: var(--ink-dim); max-width: 760px; line-height: 1.55; margin: 0 0 20px; }
.sc-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
.sc-card { margin: 0; background: #0f161e; border: 1px solid var(--line); overflow: hidden; cursor: zoom-in; transition: border-color 0.15s, transform 0.15s; }
.sc-card:hover { border-color: rgba(255, 107, 44, 0.6); transform: translateY(-2px); }
.sc-card.wide { grid-column: span 2; grid-row: span 2; }
.sc-card img { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: cover; background: #0b0f14; }
.sc-card.chart img { object-fit: contain; background: #f7f8fa; }
.sc-card.wide img { aspect-ratio: auto; height: calc(100% - 64px); min-height: 280px; }
.sc-card figcaption { padding: 10px 12px 12px; font-size: 13px; line-height: 1.45; color: var(--ink-dim); }
.sc-card figcaption b { display: block; font: 700 15px var(--display); letter-spacing: 0.08em; color: var(--ink); text-transform: uppercase; margin-bottom: 2px; }
.sc-foot { margin-top: 64px; padding-top: 20px; border-top: 1px solid var(--line); color: var(--ink-faint); font-size: 13px; line-height: 1.6; }
.sc-box { position: fixed; inset: 0; z-index: 10; display: none; align-items: center; justify-content: center; flex-direction: column; gap: 12px; background: rgba(4, 6, 9, 0.92); cursor: zoom-out; padding: 32px; }
.sc-box.on { display: flex; }
.sc-box img { max-width: 100%; max-height: calc(100% - 48px); box-shadow: 0 20px 80px rgba(0, 0, 0, 0.6); }
.sc-box.chart img { background: #f7f8fa; }
.sc-box p { margin: 0; color: var(--ink-dim); font: 600 15px var(--display); letter-spacing: 0.1em; text-transform: uppercase; }
@media (max-width: 900px) { .sc-grid { grid-template-columns: repeat(2, 1fr); } .sc-facts { grid-template-columns: repeat(3, 1fr); } .sc-logo { font-size: 48px; } }
`;

function resolve(img: string): string | undefined {
  if (img.startsWith('chart:')) return charts[`../../docs/telemetry/grapple/${img.slice(6)}`];
  return shots[`../../docs/showcase/${img}`];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function startShowcase(root: HTMLElement) {
  document.title = 'DRIFTLINE - Development showcase';
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const sections = SECTIONS.map((s) => ({ ...s, entries: s.entries.filter((e) => resolve(e.img)) })).filter(
    (s) => s.entries.length > 0,
  );
  const base = import.meta.env.BASE_URL;
  const el = document.createElement('div');
  el.className = 'sc';
  el.innerHTML = `
    <div class="sc-wrap">
      <header class="sc-top">
        <div>
          <div class="sc-logo">DRIFT<span>LINE</span></div>
          <div class="sc-sub">DEVELOPMENT SHOWCASE</div>
        </div>
        <nav class="sc-modes">${MODES.map(([t, q]) => `<a href="${base}${q}">${t}</a>`).join('')}</nav>
      </header>
      <div class="sc-facts">${FACTS.map(([n, t]) => `<div><b>${n}</b><span>${t}</span></div>`).join('')}</div>
      <nav class="sc-nav">${sections.map((s) => `<a href="#${s.id}">${esc(s.title)}</a>`).join('')}</nav>
      ${sections
        .map(
          (s) => `
        <section class="sc-sec" id="${s.id}">
          <h2>${esc(s.title)}</h2>
          <p class="sc-lead">${esc(s.lead)}</p>
          <div class="sc-grid">${s.entries
            .map(
              (e) => `
            <figure class="sc-card${e.wide ? ' wide' : ''}${e.img.startsWith('chart:') ? ' chart' : ''}" data-src="${resolve(e.img)}" data-title="${esc(e.title)}">
              <img src="${resolve(e.img)}" alt="${esc(e.title)}" loading="lazy" />
              <figcaption><b>${esc(e.title)}</b>${esc(e.text)}</figcaption>
            </figure>`,
            )
            .join('')}</div>
        </section>`,
        )
        .join('')}
      <footer class="sc-foot">
        DRIFTLINE is an original game: its legends, weapons, island, models, sounds and interface were made for it.
        It is not affiliated with or endorsed by any existing game or publisher. Every screenshot here is from the game itself.
      </footer>
    </div>
    <div class="sc-box"><img alt="" /><p></p></div>`;
  root.appendChild(el);

  const box = el.querySelector<HTMLDivElement>('.sc-box')!;
  const boxImg = box.querySelector('img')!;
  const boxTitle = box.querySelector('p')!;
  el.addEventListener('click', (ev) => {
    const card = (ev.target as HTMLElement).closest<HTMLElement>('.sc-card');
    if (card) {
      boxImg.src = card.dataset.src!;
      boxTitle.textContent = card.dataset.title ?? '';
      box.classList.toggle('chart', card.classList.contains('chart'));
      box.classList.add('on');
    } else if ((ev.target as HTMLElement).closest('.sc-box')) box.classList.remove('on');
  });
  addEventListener('keydown', (ev) => {
    if (ev.code === 'Escape') box.classList.remove('on');
  });
}
