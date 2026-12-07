import { bearingTo, deltaDeg, el, Flag, RED, RING, Sty, Txt, Vis, wrapDeg, yawBearing } from './dom';
import type { HudState, PingKind } from './hudState';
import { GLYPH, PING_PATH, pathIcon } from './icons';

/**
 * Heading strip, top center: ticks every 5 degrees, numbers every 15, cardinal letters every
 * 45, the bearing under the center caret, and markers for teammates, pings and the next ring at
 * their bearing. The strip is one SVG built once and slid with a transform.
 */

const PX = 4; // pixels per degree
const WIDTH = 560;
const HALF = WIDTH / 2;
/** Markers past this offset pin to the edge of the strip. */
const EDGE = HALF - 22;
const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function stripSvg(): string {
  let minor = '';
  let major = '';
  let card = '';
  let text = '';
  // -180..540 so any heading has a full window on both sides without wrapping.
  for (let d = -180; d <= 540; d += 5) {
    const x = (d + 180) * PX;
    const n = wrapDeg(d);
    if (n % 45 === 0) {
      card += `M${x} 0v11`;
      text += `<text x="${x}" y="27" class="c${n === 0 ? ' n' : ''}">${CARD[n / 45]}</text>`;
    } else if (n % 15 === 0) {
      major += `M${x} 0v7`;
      text += `<text x="${x}" y="25">${n}</text>`;
    } else minor += `M${x} 0v4`;
  }
  const w = 720 * PX;
  return (
    `<svg width="${w}" height="32" viewBox="0 0 ${w} 32" aria-hidden="true">` +
    `<path class="mi" d="${minor}"/><path class="ma" d="${major}"/><path class="ca" d="${card}"/>${text}</svg>`
  );
}

type MarkKind = PingKind | 'mate' | 'down' | 'ring';

function markHtml(kind: MarkKind): string {
  if (kind === 'mate') return pathIcon(GLYPH.tri);
  if (kind === 'down') return pathIcon(GLYPH.plus);
  if (kind === 'ring') return pathIcon(GLYPH.ring);
  return pathIcon(PING_PATH[kind]);
}

class Mark {
  private readonly el: HTMLElement;
  private readonly x: Sty;
  private readonly vis: Vis;
  private readonly edge: Flag;
  private key = '';

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-cm br-off', parent);
    this.x = new Sty(this.el, 'transform');
    this.vis = new Vis(this.el);
    this.edge = new Flag(this.el, 'edge');
  }

  show(kind: MarkKind, color: string, rel: number) {
    const key = kind + color;
    if (key !== this.key) {
      this.key = key;
      this.el.innerHTML = markHtml(kind);
      this.el.style.color = color;
      this.el.dataset.kind = kind;
    }
    const off = rel * PX;
    const pinned = off > EDGE || off < -EDGE;
    this.x.set(`translateX(${(pinned ? Math.sign(off) * EDGE : off).toFixed(1)}px)`);
    this.edge.set(pinned);
    this.vis.set(true);
  }

  hide() {
    this.vis.set(false);
  }
}

export class Compass {
  readonly el: HTMLElement;
  private readonly slide: Sty;
  private readonly bearing: Txt;
  private readonly marks: Mark[] = [];

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-compass', parent);
    const win = el('div', 'br-compass-win', this.el);
    const strip = el('div', 'br-compass-strip', win, stripSvg());
    this.slide = new Sty(strip, 'transform');
    const layer = el('div', 'br-compass-marks', this.el);
    for (let i = 0; i < 12; i++) this.marks.push(new Mark(layer));
    el('div', 'br-compass-caret', this.el);
    this.bearing = new Txt(el('div', 'br-compass-brg', this.el));
  }

  update(st: HudState) {
    const p = st.player;
    const heading = yawBearing(p.yaw);
    this.slide.set(`translateX(${(HALF - (heading + 180) * PX).toFixed(1)}px)`);
    this.bearing.set(String(Math.round(heading) % 360).padStart(3, '0'));

    const px = p.pos[0];
    const pz = p.pos[2];
    const marks = this.marks;
    let k = 0;
    for (const m of st.squad) {
      if (k >= marks.length) break;
      if (m.id === p.id || m.state === 'dead' || m.state === 'eliminated' || m.state === 'dropship') continue;
      const down = m.state === 'downed';
      marks[k++].show(down ? 'down' : 'mate', down ? RED : m.color, deltaDeg(bearingTo(px, pz, m.pos[0], m.pos[2]), heading));
    }
    for (const g of st.pings) {
      if (k >= marks.length) break;
      marks[k++].show(g.kind, g.color, deltaDeg(bearingTo(px, pz, g.pos[0], g.pos[2]), heading));
    }
    // The next safe zone, while the player is outside it.
    const r = st.ring;
    if (r && r.phase !== 'done' && k < marks.length) {
      const [cx, cz] = r.next.center;
      const dx = px - cx;
      const dz = pz - cz;
      if (dx * dx + dz * dz > r.next.radius * r.next.radius)
        marks[k++].show('ring', RING, deltaDeg(bearingTo(px, pz, cx, cz), heading));
    }
    for (; k < marks.length; k++) marks[k].hide();
  }
}
