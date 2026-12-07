import { type Island, POIS, SIZE } from '../../br/island';
import { ACCENT, Att, el, esc, fmtClock, keyLabel, RED, RING, Sty, Txt, Vis, yawBearing } from './dom';
import type { HudAction, HudSquadMember, HudState } from './hudState';
import { GLYPH, glyph, legendIcon, pathIcon, PING_PATH } from './icons';
import { renderIslandMap } from './islandMap';
import { MAP_RES } from './minimap';

/**
 * Full map panel ('map'): the whole island north-up with a lettered grid, POI names, the ring
 * (outside tinted) and the next ring, the dropship route and ship, squad arrows, pings and death
 * boxes. A click places a map ping. Static parts are built once; markers move by transform.
 */

const MAP = 720; // map square, CSS px at the reference scale
const K = MAP / SIZE;
const HALF = SIZE / 2;
const GRID = 10;
const COLS = 'ABCDEFGHIJ';
const toPx = (v: number) => (v + HALF) * K;
const r1 = (v: number) => (Math.round(v * 2) / 2).toString();

class Pin {
  readonly el: HTMLElement;
  private readonly xf: Sty;
  key = '';
  seen = 0;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-pin', parent);
    this.xf = new Sty(this.el, 'transform');
  }

  /** True when the pin needs new content for this key. */
  stale(key: string) {
    return key !== this.key;
  }

  look(key: string, cls: string, html: string, color: string) {
    this.key = key;
    this.el.className = `br-pin ${cls}`;
    this.el.innerHTML = html;
    this.el.style.color = color;
  }

  at(x: number, z: number, rotDeg = 0) {
    this.xf.set(`translate(${toPx(x).toFixed(1)}px,${toPx(z).toFixed(1)}px)${rotDeg ? ` rotate(${rotDeg.toFixed(0)}deg)` : ''}`);
  }
}

const stateText = (m: HudSquadMember) =>
  m.state === 'downed'
    ? m.revive !== undefined
      ? 'REVIVING'
      : 'DOWNED'
    : m.state === 'dead'
      ? 'KILLED'
      : m.state === 'eliminated'
        ? 'ELIMINATED'
        : m.state === 'dropship'
          ? 'DROPSHIP'
          : m.state === 'skydive'
            ? 'SKYDIVING'
            : '';

export class FullMap {
  readonly el: HTMLElement;
  private readonly cv: HTMLCanvasElement;
  private readonly base: HTMLCanvasElement;
  private backing = 0;
  private readonly marks: HTMLElement;
  private readonly pins = new Map<string, Pin>();
  private frame = 0;
  private readonly tint: Att;
  private readonly ringVis: Vis;
  private readonly ring: Att[];
  private readonly next: Att[];
  private readonly nextVis: Vis;
  private readonly route: Att[];
  private readonly routeVis: Vis;
  private readonly keyRoute: Vis;
  private readonly headRound: Txt;
  private readonly headLabel: Txt;
  private readonly headTime: Txt;
  private readonly headVis: Vis;
  private readonly squad: HTMLElement;
  private squadKey = '';
  private readonly cursor: Txt;

  constructor(parent: HTMLElement, island: Island, emit: (a: HudAction) => void) {
    this.el = el('div', 'br-pnl br-map br-off', parent);
    const inner = el('div', 'br-pnl-in br-map-in', this.el);

    const head = el('div', 'br-map-head', inner);
    el('div', 'br-map-title', head, '<b>TIDEBREAK</b><span>ISLAND MAP</span>');
    const ringHead = el('div', 'br-map-ringhead', head);
    this.headVis = new Vis(ringHead);
    el('i', '', ringHead, glyph('ring'));
    el('span', '', ringHead, 'ROUND ');
    this.headRound = new Txt(el('b', '', ringHead));
    this.headLabel = new Txt(el('span', 'lbl', ringHead));
    this.headTime = new Txt(el('b', 'time', ringHead));
    const close = el('button', 'br-x', head, `<span>CLOSE</span><kbd>${keyLabel('map', 'M')}</kbd>`);
    close.addEventListener('click', () => emit({ type: 'close' }));

    const body = el('div', 'br-map-body', inner);
    const frame = el('div', 'br-map-frame', body);
    let cols = '';
    let rows = '';
    for (let i = 0; i < GRID; i++) {
      cols += `<span style="left:${((i + 0.5) * MAP) / GRID}px">${COLS[i]}</span>`;
      rows += `<span style="top:${((i + 0.5) * MAP) / GRID}px">${i + 1}</span>`;
    }
    el('div', 'br-map-cols', frame, cols);
    el('div', 'br-map-rows', frame, rows);
    const sq = el('div', 'br-map-sq', frame);
    this.cv = el('canvas', '', sq);
    this.base = renderIslandMap(island, MAP_RES, false);

    let grid = '';
    for (let i = 1; i < GRID; i++) {
      const v = -HALF + (i * SIZE) / GRID;
      grid += `M${v} ${-HALF}V${HALF}M${-HALF} ${v}H${HALF}`;
    }
    sq.insertAdjacentHTML(
      'beforeend',
      `<svg class="br-map-svg" viewBox="${-HALF} ${-HALF} ${SIZE} ${SIZE}" aria-hidden="true">` +
        `<path class="grid" d="${grid}"/>` +
        `<path class="tint" fill-rule="evenodd" d=""/>` +
        `<circle class="ring" cx="0" cy="0" r="0"/>` +
        `<circle class="next" cx="0" cy="0" r="0"/>` +
        `<line class="route" x1="0" y1="0" x2="0" y2="0"/></svg>`,
    );
    const q = <T extends Element>(s: string) => sq.querySelector(s) as T;
    this.tint = new Att(q('.tint'), 'd');
    const ringEl = q<SVGCircleElement>('.ring');
    const nextEl = q<SVGCircleElement>('.next');
    const routeEl = q<SVGLineElement>('.route');
    this.ringVis = new Vis(ringEl);
    this.nextVis = new Vis(nextEl);
    this.routeVis = new Vis(routeEl);
    this.ring = ['cx', 'cy', 'r'].map((a) => new Att(ringEl, a));
    this.next = ['cx', 'cy', 'r'].map((a) => new Att(nextEl, a));
    this.route = ['x1', 'y1', 'x2', 'y2'].map((a) => new Att(routeEl, a));

    let pois = '';
    for (const p of POIS)
      pois +=
        `<div class="br-map-poi${p.tier >= 2 ? ' hi' : ''}" style="transform:translate(${toPx(p.x).toFixed(1)}px,${toPx(p.z).toFixed(1)}px)">` +
        `<span>${p.tier >= 2 ? `<i>${pathIcon(PING_PATH.loot)}</i>` : ''}${esc(p.name)}</span></div>`;
    el('div', 'br-map-pois', sq, pois);
    this.marks = el('div', 'br-map-marks', sq);
    const fx = el('div', 'br-map-fx', sq);

    sq.addEventListener('click', (e) => {
      const r = sq.getBoundingClientRect();
      const u = (e.clientX - r.left) / r.width;
      const v = (e.clientY - r.top) / r.height;
      if (u < 0 || u > 1 || v < 0 || v > 1) return;
      emit({ type: 'mapPing', x: u * SIZE - HALF, z: v * SIZE - HALF });
      const ripple = el('i', 'br-map-ripple', fx, '<b></b>');
      ripple.style.transform = `translate(${(u * MAP).toFixed(1)}px,${(v * MAP).toFixed(1)}px)`;
      ripple.addEventListener('animationend', () => ripple.remove());
    });
    sq.addEventListener('mousemove', (e) => {
      const r = sq.getBoundingClientRect();
      const u = Math.min(GRID - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * GRID)));
      const v = Math.min(GRID - 1, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * GRID)));
      this.cursor.set(`${COLS[u]}${v + 1}`);
    });
    sq.addEventListener('mouseleave', () => this.cursor.set('-'));

    const side = el('div', 'br-map-side', body);
    el('h4', '', side, 'SQUAD');
    this.squad = el('div', 'br-map-squad', side);
    el('h4', '', side, 'MAP KEY');
    const key = el('div', 'br-map-key', side);
    el('div', '', key, '<i class="k-ring"></i>RING');
    el('div', '', key, '<i class="k-next"></i>NEXT RING');
    el('div', '', key, `<i class="k-ico" style="color:#d9dee4">${glyph('box')}</i>DEATH BOX`);
    el('div', '', key, `<i class="k-ico" style="color:${ACCENT}">${pathIcon(PING_PATH.go)}</i>PING`);
    el('div', '', key, `<i class="k-ico hi">${pathIcon(PING_PATH.loot)}</i>HIGH TIER LOOT`);
    this.keyRoute = new Vis(el('div', '', key, `<i class="k-ico" style="color:${ACCENT}">${glyph('ship')}</i>DROPSHIP ROUTE`));
    const cur = el('div', 'br-map-cursor', side, '<span>GRID</span>');
    this.cursor = new Txt(el('b', '', cur));
    this.cursor.set('-');
    el('div', 'br-map-hint', side, '<b>CLICK</b><span>PLACE A PING</span>');
  }

  /** Redraw the base image into the canvas at the on-screen resolution. */
  resize(scale: number, dpr: number) {
    const b = Math.max(128, Math.round(MAP * scale * dpr));
    if (b === this.backing) return;
    this.backing = b;
    this.cv.width = this.cv.height = b;
    const ctx = this.cv.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.base, 0, 0, b, b);
  }

  update(st: HudState) {
    this.frame++;
    const ring = st.ring;
    this.headVis.set(!!ring);
    this.ringVis.set(!!ring);
    this.nextVis.set(!!ring && ring.phase !== 'done');
    if (ring) {
      const [cx, cz] = ring.center;
      const r = ring.radius;
      this.headRound.set(`${ring.round}/${ring.rounds}`);
      this.headLabel.set(ring.phase === 'wait' ? 'RING CLOSES IN' : ring.phase === 'close' ? 'RING CLOSING' : 'FINAL RING');
      this.headTime.set(ring.phase === 'done' ? '' : fmtClock(ring.timeLeft));
      const c = [r1(cx), r1(cz), r1(r)];
      this.ring.forEach((a, i) => a.set(c[i]));
      this.tint.set(
        `M${-HALF - 50} ${-HALF - 50}H${HALF + 50}V${HALF + 50}H${-HALF - 50}z` +
          `M${r1(cx + r)} ${r1(cz)}A${r1(r)} ${r1(r)} 0 1 0 ${r1(cx - r)} ${r1(cz)}A${r1(r)} ${r1(r)} 0 1 0 ${r1(cx + r)} ${r1(cz)}z`,
      );
      const n = [r1(ring.next.center[0]), r1(ring.next.center[1]), r1(ring.next.radius)];
      this.next.forEach((a, i) => a.set(n[i]));
    } else this.tint.set('');

    const ship = st.shipPath;
    const showShip = !!ship && st.phase === 'dropship';
    this.routeVis.set(showShip);
    this.keyRoute.set(showShip);
    if (ship && showShip) {
      const v = [ship.from[0], ship.from[1], ship.to[0], ship.to[1]].map(r1);
      this.route.forEach((a, i) => a.set(v[i]));
      const p = this.pin('ship');
      if (p.stale('ship')) p.look('ship', 'br-pin-ship', pathIcon(GLYPH.ship), ACCENT);
      const dir = (Math.atan2(ship.to[0] - ship.from[0], -(ship.to[1] - ship.from[1])) * 180) / Math.PI;
      p.at(ship.pos[0], ship.pos[1], dir);
    }

    for (const m of st.markers) {
      if (m.kind === 'teammate' || m.kind === 'downed') continue;
      const id = `k${m.id}`;
      const p = this.pin(id);
      const color = m.kind === 'deathbox' ? '#d9dee4' : (m.color ?? ACCENT);
      const key = m.kind + color;
      if (p.stale(key))
        p.look(
          key,
          `br-pin-${m.kind}`,
          pathIcon(m.kind === 'deathbox' ? GLYPH.box : m.kind === 'banner' ? GLYPH.banner : PING_PATH.loot),
          color,
        );
      p.at(m.pos[0], m.pos[2]);
    }
    for (const g of st.pings) {
      const p = this.pin(`p${g.id}`);
      const key = g.kind + g.color;
      if (p.stale(key)) p.look(key, 'br-pin-ping', pathIcon(PING_PATH[g.kind]), g.color);
      p.at(g.pos[0], g.pos[2]);
    }
    const me = st.player;
    for (const m of st.squad) {
      if (m.state === 'eliminated') continue;
      const self = m.id === me.id;
      const p = this.pin(self ? 'me' : `m${m.id}`);
      const shape = m.state === 'downed' ? 'plus' : m.state === 'dead' ? 'x' : 'arrow';
      const color = m.state === 'downed' ? RED : m.state === 'dead' ? '#8a9099' : m.color;
      const key = shape + color + (self ? 'me' : '');
      if (p.stale(key)) p.look(key, self ? 'br-pin-me' : 'br-pin-mate', pathIcon(GLYPH[shape]), color);
      p.at(m.pos[0], m.pos[2], shape === 'arrow' ? yawBearing(m.yaw) : 0);
    }
    for (const [id, p] of this.pins)
      if (p.seen !== this.frame) {
        p.el.remove();
        this.pins.delete(id);
      }

    let sk = '';
    for (const m of st.squad) sk += `${m.id}:${m.name}:${m.color}:${m.legend}:${stateText(m)}|`;
    if (sk !== this.squadKey) {
      this.squadKey = sk;
      this.squad.innerHTML = st.squad
        .map(
          (m) =>
            `<div class="br-map-mate${m.state === 'dead' || m.state === 'eliminated' ? ' gone' : ''}" style="--pc:${m.color}">` +
            `<i>${legendIcon(m.legend)}</i><b>${esc(m.name)}</b><span>${m.id === me.id ? 'YOU' : stateText(m)}</span></div>`,
        )
        .join('');
    }
  }

  private pin(id: string): Pin {
    let p = this.pins.get(id);
    if (!p) {
      p = new Pin(this.marks);
      this.pins.set(id, p);
    }
    p.seen = this.frame;
    return p;
  }
}
