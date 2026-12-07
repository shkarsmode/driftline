import { Matrix4, type PerspectiveCamera } from 'three';
import { Arc, bearingTo, deltaDeg, el, Flag, MINT, RED, Sty, Txt, Vis, yawBearing } from './dom';
import type { HudState, V3 } from './hudState';
import { GLYPH, PING_NAME, PING_PATH, pathIcon } from './icons';

/**
 * Markers drawn over the 3D view: teammate name tags with distance, downed teammates (red
 * cross, bleed-out ring), pings (icon, label, distance, pinger's color), death boxes and the
 * other world markers. Teammates and pings stay on screen, pinned to the edges with an arrow when
 * they are off view or behind the camera; the rest hide. Also the incoming damage arcs.
 */

type Look = 'mate' | 'down' | 'ping' | 'box' | 'banner' | 'loot' | 'cross' | 'friend';

interface Proj {
  x: number;
  y: number;
  /** In front of the camera and inside the safe frame. */
  on: boolean;
  /** Arrow angle in degrees for pinned markers. */
  ang: number;
}

class Marker {
  readonly el: HTMLElement;
  private readonly xf: Sty;
  private readonly op: Sty;
  private readonly edge: Flag;
  private readonly arrow: Sty;
  private label!: Txt;
  private dist!: Txt;
  private distVis!: Vis;
  private ring: Arc | null = null;
  private ringColor: Sty | null = null;
  private lastD = -1;
  key = '';
  seen = 0;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-wm', parent);
    this.xf = new Sty(this.el, 'transform');
    this.op = new Sty(this.el, 'opacity');
    this.edge = new Flag(this.el, 'edge');
    this.arrow = new Sty(el('i', 'br-wm-arrow', this.el, pathIcon(GLYPH.chev)), 'transform');
  }

  look(key: string, look: Look, color: string, icon = '') {
    this.key = key;
    const ico =
      look === 'mate' || look === 'friend'
        ? pathIcon(GLYPH.tri)
        : look === 'down' || look === 'cross'
          ? `<svg class="br-wm-ring" viewBox="-15 -15 30 30"><circle class="bg" r="12.5"/><circle class="fg" r="12.5" pathLength="100"/></svg>${pathIcon(GLYPH.plus)}`
          : look === 'box'
            ? pathIcon(GLYPH.box)
            : look === 'banner'
              ? pathIcon(GLYPH.banner)
              : look === 'loot'
                ? pathIcon(PING_PATH.loot)
                : icon;
    const old = this.el.querySelector('.br-wm-in');
    old?.remove();
    const inner = el('div', `br-wm-in br-wm-${look}`, this.el);
    this.el.style.color = color;
    // Stacking order: squad tags over pings over everything else (see br.css).
    this.el.dataset.k = look;
    el('div', 'br-wm-ico', inner, ico);
    const txt = el('div', 'br-wm-txt', inner);
    this.label = new Txt(el('b', '', txt));
    this.dist = new Txt(el('span', '', txt));
    this.distVis = new Vis(txt.lastElementChild!);
    this.lastD = -1;
    const fg = inner.querySelector('.br-wm-ring .fg') as SVGElement | null;
    this.ring = fg ? new Arc(fg) : null;
    this.ringColor = fg ? new Sty(fg, 'stroke') : null;
  }

  set(label: string, d: number, showDist: boolean) {
    this.label.set(label);
    this.distVis.set(showDist);
    const rd = Math.round(d);
    if (showDist && rd !== this.lastD) {
      this.lastD = rd;
      this.dist.set(`${rd} M`);
    }
  }

  progress(f: number, color: string) {
    this.ring?.set(f);
    this.ringColor?.set(color);
  }

  place(p: Proj, alpha: number, s: number) {
    this.xf.set(`translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0)`);
    this.edge.set(!p.on);
    if (!p.on) this.arrow.set(`rotate(${p.ang.toFixed(0)}deg) scale(${s.toFixed(3)})`);
    this.op.set(alpha >= 0.99 ? '1' : alpha.toFixed(2));
  }
}

export class WorldMarkers {
  readonly el: HTMLElement;
  private readonly items = new Map<string, Marker>();
  private readonly m = new Matrix4();
  private readonly pr: Proj = { x: 0, y: 0, on: false, ang: 0 };
  /** Screen spots taken by squad tags, pings and pinned markers this frame, as x, y pairs. */
  private readonly spots: number[] = [];
  private frame = 0;
  private w = 1;
  private h = 1;
  private s = 1;
  /** The safe frame: clear of the compass, the bottom row of panels and the screen edges. */
  private left = 0;
  private right = 1;
  private top = 0;
  private bottom = 1;
  private front = false;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-world', parent);
  }

  /** Top of the safe frame at x: lower in the corners that hold the minimap and the kill feed. */
  private topAt(x: number): number {
    const s = this.s;
    return x < 250 * s ? 345 * s : x > this.w - 500 * s ? 215 * s : this.top;
  }

  /**
   * Project a world point. Returns false when it is behind the camera or off screen and
   * `pin` is not set; with `pin` the point is moved onto the safe frame along its direction.
   */
  private project(x: number, y: number, z: number, pin: boolean): boolean {
    const e = this.m.elements;
    const cx = e[0] * x + e[4] * y + e[8] * z + e[12];
    const cy = e[1] * x + e[5] * y + e[9] * z + e[13];
    const cw = e[3] * x + e[7] * y + e[11] * z + e[15];
    const w = this.w;
    const h = this.h;
    const pr = this.pr;
    this.front = cw > 0.05;
    if (this.front) {
      pr.x = (cx / cw + 1) * 0.5 * w;
      pr.y = (1 - cy / cw) * 0.5 * h;
      pr.on = true;
      if (pr.x >= this.left && pr.x <= this.right && pr.y >= this.topAt(pr.x) && pr.y <= this.bottom) return true;
      // Unpinned markers may use the whole screen, not just the safe frame.
      if (!pin) return pr.x >= 0 && pr.x <= w && pr.y >= 0 && pr.y <= h;
    } else if (!pin) return false;
    // Pin to the frame. The clip-space direction is right for points behind the camera too.
    let dx = cx * w;
    let dy = -cy * h;
    if (!this.front && Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1;
    const ox = w / 2;
    const oy = h / 2;
    const tx = dx > 0 ? (this.right - ox) / dx : dx < 0 ? (this.left - ox) / dx : Infinity;
    const ty = dy > 0 ? (this.bottom - oy) / dy : dy < 0 ? (this.top - oy) / dy : Infinity;
    const t = Math.min(tx, ty);
    pr.x = ox + dx * t;
    pr.y = Math.max(oy + dy * t, this.topAt(pr.x));
    pr.ang = (Math.atan2(dy, dx) * 180) / Math.PI;
    pr.on = false;
    return true;
  }

  /** Whether a spot taken this frame lies within rx, ry of (x, y). */
  private crowded(x: number, y: number, rx: number, ry: number): boolean {
    const sp = this.spots;
    for (let i = 0; i < sp.length; i += 2) if (Math.abs(sp[i] - x) < rx && Math.abs(sp[i + 1] - y) < ry) return true;
    return false;
  }

  /**
   * Take the spot of the marker just projected. A pinned marker that would cover another
   * pinned one slides along its edge first, so markers in similar directions do not stack.
   */
  private claim() {
    const pr = this.pr;
    const s = this.s;
    if (!pr.on) {
      const side = Math.abs(pr.x - this.left) < 1 || Math.abs(pr.x - this.right) < 1;
      const ox = pr.x;
      const oy = pr.y;
      // Try one step along the edge each way, then two.
      for (let i = 0; i < 4 && this.crowded(pr.x, pr.y, 44 * s, 48 * s); i++) {
        const step = ((i >> 1) + 1) * (i & 1 ? -1 : 1);
        if (side) pr.y = Math.min(this.bottom, Math.max(this.topAt(pr.x), oy + step * 52 * s));
        else pr.x = Math.min(this.right, Math.max(this.left, ox + step * 60 * s));
      }
    }
    this.spots.push(pr.x, pr.y);
  }

  private get(id: string): Marker {
    let mk = this.items.get(id);
    if (!mk) {
      mk = new Marker(this.el);
      this.items.set(id, mk);
    }
    mk.seen = this.frame;
    return mk;
  }

  update(st: HudState, cam: PerspectiveCamera, w: number, h: number, s: number) {
    this.frame++;
    this.w = w;
    this.h = h;
    this.s = s;
    this.left = 70 * s;
    this.right = w - 70 * s;
    this.top = 120 * s;
    this.bottom = h - 205 * s;
    this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const me = st.player;
    const [px, py, pz] = me.pos;
    const dist = (p: V3) => Math.hypot(p[0] - px, p[1] - py, p[2] - pz);
    const cx = w / 2;
    const cy = h / 2;
    const near = 70 * s;
    /** Fade markers that sit right on the crosshair so they never hide a target. */
    const aim = (pr: Proj) => (pr.on && Math.abs(pr.x - cx) < near && Math.abs(pr.y - cy) < near ? 0.45 : 1);
    this.spots.length = 0;

    for (const m of st.squad) {
      if (m.id === me.id || m.state === 'dead' || m.state === 'eliminated' || m.state === 'dropship') continue;
      if (!this.project(m.pos[0], m.pos[1] + 2, m.pos[2], true)) continue;
      const down = m.state === 'downed';
      const id = `m${m.id}`;
      const mk = this.get(id);
      const key = (down ? 'down' : 'mate') + m.color;
      if (mk.key !== key) mk.look(key, down ? 'down' : 'mate', down ? RED : m.color);
      mk.set(m.name, dist(m.pos), true);
      if (down) mk.progress(m.revive ?? m.bleed ?? 1, m.revive !== undefined ? MINT : RED);
      this.claim();
      mk.place(this.pr, aim(this.pr), s);
    }

    for (const g of st.pings) {
      if (!this.project(g.pos[0], g.pos[1], g.pos[2], true)) continue;
      const mk = this.get(`p${g.id}`);
      const key = `ping${g.kind}${g.color}`;
      if (mk.key !== key) mk.look(key, 'ping', g.color, pathIcon(PING_PATH[g.kind]));
      mk.set(g.label ?? PING_NAME[g.kind], dist(g.pos), true);
      const fade = g.age > 17 ? Math.max(0, (20 - g.age) / 3) : 1;
      this.claim();
      mk.place(this.pr, fade * aim(this.pr), s);
    }

    for (const k of st.markers) {
      // Squad members already have tags; skip markers sitting on one of them.
      if (k.kind === 'teammate' || k.kind === 'downed') {
        let dup = false;
        for (const m of st.squad) if (Math.abs(m.pos[0] - k.pos[0]) < 1.5 && Math.abs(m.pos[2] - k.pos[2]) < 1.5) dup = true;
        if (dup) continue;
      }
      const d = dist(k.pos);
      const far = k.kind === 'deathbox' || k.kind === 'loot' ? 120 : 400;
      if (d > far) continue;
      const lift = k.kind === 'teammate' ? 2 : k.kind === 'downed' ? 1 : 0.7;
      const pin = k.kind === 'teammate';
      if (!this.project(k.pos[0], k.pos[1] + lift, k.pos[2], pin)) continue;
      const look: Look =
        k.kind === 'deathbox'
          ? 'box'
          : k.kind === 'banner'
            ? 'banner'
            : k.kind === 'loot'
              ? 'loot'
              : k.kind === 'downed'
                ? 'cross'
                : 'friend';
      const color = k.color ?? (look === 'cross' ? RED : look === 'box' ? '#e3e7ec' : '#f2b544');
      const mk = this.get(`k${k.id}`);
      const key = look + color;
      if (mk.key !== key) mk.look(key, look, color);
      // On screen, a marker under a squad tag or a ping steps back (faint, no text) so the name
      // above it stays readable. Pinned ones slide along the edge instead.
      let under = false;
      if (this.pr.on) under = this.crowded(this.pr.x, this.pr.y, 50 * s, 40 * s);
      else this.claim();
      const near = !under && (look !== 'box' || d < 40);
      mk.set(near ? (k.label ?? '') : '', d, near);
      if (look === 'cross') mk.progress(1, RED);
      const fade = far === 120 ? Math.min(1, (far - d) / 40) : 1;
      mk.place(this.pr, fade * aim(this.pr) * (under ? 0.3 : 1), s);
    }

    for (const [id, mk] of this.items)
      if (mk.seen !== this.frame) {
        mk.el.remove();
        this.items.delete(id);
      }
  }

  clear() {
    for (const mk of this.items.values()) mk.el.remove();
    this.items.clear();
  }
}

const ARC_LIFE = 1.6;

/** Red arcs around the crosshair pointing toward recent attackers. */
export class DamageArcs {
  readonly el: HTMLElement;
  private readonly arcs: { rot: Sty; op: Sty; vis: Vis }[] = [];

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-dmg', parent);
    const R = 150;
    const a = (22 * Math.PI) / 180;
    const ox = (R + 5) * Math.sin(a);
    const oy = -(R + 5) * Math.cos(a);
    const ix = (R - 4) * Math.sin(a);
    const iy = -(R - 4) * Math.cos(a);
    const d =
      `M${-ox.toFixed(1)} ${oy.toFixed(1)}A${R + 5} ${R + 5} 0 0 1 ${ox.toFixed(1)} ${oy.toFixed(1)}` +
      `L${ix.toFixed(1)} ${iy.toFixed(1)}A${R - 4} ${R - 4} 0 0 0 ${-ix.toFixed(1)} ${iy.toFixed(1)}Z` +
      `M-9 ${-R - 6}L0 ${-R - 16}L9 ${-R - 6}Z`;
    for (let i = 0; i < 6; i++) {
      const w = el(
        'div',
        'br-dmg-arc br-off',
        this.el,
        `<svg viewBox="-70 ${-R - 20} 140 40" aria-hidden="true"><path d="${d}"/></svg>`,
      );
      this.arcs.push({ rot: new Sty(w, 'transform'), op: new Sty(w, 'opacity'), vis: new Vis(w) });
    }
  }

  update(st: HudState) {
    const p = st.player;
    const heading = yawBearing(p.yaw);
    let k = 0;
    for (const inc of st.incoming) {
      if (inc.age >= ARC_LIFE || k >= this.arcs.length) continue;
      const rel = deltaDeg(bearingTo(p.pos[0], p.pos[2], inc.from[0], inc.from[2]), heading);
      const arc = this.arcs[k++];
      arc.rot.set(`rotate(${rel.toFixed(1)}deg)`);
      const f = 1 - inc.age / ARC_LIFE;
      arc.op.set((f * f * (3 - 2 * f)).toFixed(2));
      arc.vis.set(true);
    }
    for (; k < this.arcs.length; k++) this.arcs[k].vis.set(false);
  }
}
