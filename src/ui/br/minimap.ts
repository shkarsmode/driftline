import type { PerspectiveCamera } from 'three';
import { type Island, POIS, SIZE } from '../../br/island';
import { ACCENT, Att, Bar, DEG, el, Flag, fmtClock, RED, RING, Txt, Vis } from './dom';
import type { HudState } from './hudState';
import { GLYPH, glyph, PING_PATH } from './icons';
import { renderIslandMap } from './islandMap';

/**
 * Minimap, top left: about 160 m of the island around the player, rotated so the view always
 * points up (the arrow and view cone are a static overlay). The canvas is redrawn at most 30
 * times a second: map image, ring (outside tinted, next ring dashed), dropship route, POI names
 * kept upright, death boxes, pings and teammates (pinned to the edge when out of range) and the
 * north marker. Ring info sits underneath.
 */

const MINI = 196; // CSS px at the reference scale
const VIEW = 160; // meters across
const PPM = MINI / VIEW;
const C = MINI / 2;
const REACH = C - 9; // icons pin to this square when out of range
export const MAP_RES = 2048;
const SEA_FILL = '#0f2433';
const RING_TINT = 'rgba(255, 79, 115, 0.24)';
const MAP_SHADE = 'rgba(8, 14, 20, 0.22)';

/** View cone path for a horizontal FOV in degrees. */
function cone(deg: number): string {
  const a = (Math.min(170, Math.max(20, deg)) * DEG) / 2;
  const r = 86;
  const x = r * Math.sin(a);
  const y = r * Math.cos(a);
  return `M${C} ${C}L${(C - x).toFixed(1)} ${(C - y).toFixed(1)}A${r} ${r} 0 0 1 ${(C + x).toFixed(1)} ${(C - y).toFixed(1)}Z`;
}

export class Minimap {
  readonly el: HTMLElement;
  private readonly cv: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly map: HTMLCanvasElement;
  private readonly ipm: number;
  private readonly cone: Att;
  private coneDeg = 0;
  private backing = 0;
  private acc = 1;
  private readonly shapes: Record<string, Path2D> = {};

  private readonly info: Vis;
  private readonly closing: Flag;
  private readonly round: Txt;
  private readonly rounds: Txt;
  private readonly label: Txt;
  private readonly time: Txt;
  private readonly bar: Bar;
  private readonly dmg: Txt;
  private readonly safe: Vis;
  private readonly safeOut: Flag;
  private readonly safeLabel: Txt;
  private readonly safeDist: Txt;
  private phaseKey = '';
  private phaseLen = 1;

  constructor(parent: HTMLElement, island: Island) {
    this.el = el('div', 'br-mm', parent);
    const box = el('div', 'br-mini', this.el);
    this.cv = el('canvas', '', box);
    this.ctx = this.cv.getContext('2d')!;
    this.map = renderIslandMap(island, MAP_RES, false);
    this.ipm = this.map.width / SIZE;
    box.insertAdjacentHTML(
      'beforeend',
      `<svg class="br-mini-over" viewBox="0 0 ${MINI} ${MINI}" aria-hidden="true">` +
        `<defs><radialGradient id="br-cone-g" cx="${C}" cy="${C}" r="86" gradientUnits="userSpaceOnUse">` +
        `<stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>` +
        `<path class="cone" d=""/>` +
        `<path class="me" d="${GLYPH.arrow}" transform="translate(${C - 8} ${C - 9}) scale(.68)"/>` +
        `<path class="frame" d="M12 .5H${MINI - 0.5}V${MINI - 12}L${MINI - 12} ${MINI - 0.5}H.5V12z"/></svg>`,
    );
    this.cone = new Att(box.querySelector('.cone')!, 'd');

    const ring = el('div', 'br-ring', this.el);
    this.info = new Vis(ring);
    this.closing = new Flag(ring, 'closing');
    const top = el('div', 'br-ring-top', ring);
    const r1 = el('span', 'br-ring-round', top, `<i>${glyph('ring')}</i>ROUND `);
    this.round = new Txt(el('b', '', r1));
    this.rounds = new Txt(el('em', '', r1));
    const d1 = el('span', 'br-ring-dmg', top, `<i>${glyph('drop')}</i>`);
    this.dmg = new Txt(el('b', '', d1));
    el('em', '', d1, ' / TICK');
    const mid = el('div', 'br-ring-mid', ring);
    this.label = new Txt(el('span', 'br-ring-lbl', mid));
    this.time = new Txt(el('b', 'br-ring-time', mid));
    this.bar = new Bar(el('b', '', el('div', 'br-ring-bar', ring)));
    const safe = el('div', 'br-ring-safe', ring);
    this.safe = new Vis(safe);
    this.safeOut = new Flag(safe, 'out');
    this.safeLabel = new Txt(el('span', '', safe));
    this.safeDist = new Txt(el('b', '', safe));

    for (const [k, d] of Object.entries({ ...PING_PATH, ...GLYPH })) this.shapes[k] = new Path2D(d);
  }

  /** Match the canvas backing store to the on-screen size. */
  resize(scale: number, dpr: number) {
    const b = Math.max(64, Math.round(MINI * scale * dpr));
    if (b === this.backing) return;
    this.backing = b;
    this.cv.width = this.cv.height = b;
    this.acc = 1;
  }

  update(st: HudState, cam: PerspectiveCamera, dt: number) {
    const hfov = (2 * Math.atan(Math.tan((cam.fov * DEG) / 2) * cam.aspect)) / DEG;
    const q = Math.round(hfov);
    if (q !== this.coneDeg) {
      this.coneDeg = q;
      this.cone.set(cone(q));
    }
    this.acc += dt;
    if (this.acc >= 1 / 30 - 1e-4) {
      this.acc = 0;
      this.draw(st);
    }
    this.ringInfo(st);
  }

  private ringInfo(st: HudState) {
    const r = st.ring;
    this.info.set(!!r);
    if (!r) return;
    const key = `${r.round}|${r.phase}`;
    if (key !== this.phaseKey) {
      this.phaseKey = key;
      this.phaseLen = Math.max(1, r.timeLeft);
    } else if (r.timeLeft > this.phaseLen) this.phaseLen = r.timeLeft;
    const len = r.duration && r.duration > 0 ? r.duration : this.phaseLen;
    this.round.set(r.round);
    this.rounds.set(`/${r.rounds}`);
    this.dmg.set(r.damage);
    this.label.set(r.phase === 'wait' ? 'RING CLOSES IN' : r.phase === 'close' ? 'RING CLOSING' : 'FINAL RING');
    this.time.set(r.phase === 'done' ? '' : fmtClock(r.timeLeft));
    this.bar.set(r.phase === 'done' ? 1 : 1 - r.timeLeft / len);
    this.closing.set(r.phase === 'close');

    // Distance to safety: to the current ring when outside it, else to the next one.
    const p = st.player.pos;
    const outNow = Math.hypot(p[0] - r.center[0], p[2] - r.center[1]) - r.radius;
    const outNext = Math.hypot(p[0] - r.next.center[0], p[2] - r.next.center[1]) - r.next.radius;
    const alive = st.player.state !== 'dead' && st.player.state !== 'eliminated';
    const show = alive && r.phase !== 'done' && st.phase === 'playing' && (outNow > 0 || outNext > 0);
    this.safe.set(show);
    if (!show) return;
    const now = outNow > 0;
    this.safeOut.set(now);
    this.safeLabel.set(now ? 'OUTSIDE THE RING' : 'NEXT RING');
    this.safeDist.set(`${Math.ceil(now ? outNow : outNext)} M`);
  }

  private icon(shape: string, x: number, y: number, size: number, fill: string, rot = 0, alpha = 1) {
    const ctx = this.ctx;
    const s = size / 24;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);
    ctx.scale(s, s);
    ctx.translate(-12, -12);
    ctx.lineWidth = 3.2 / s;
    ctx.strokeStyle = 'rgba(8, 10, 14, 0.85)';
    ctx.stroke(this.shapes[shape]);
    ctx.fillStyle = fill;
    ctx.fill(this.shapes[shape], 'evenodd');
    ctx.restore();
  }

  private draw(st: HudState) {
    const ctx = this.ctx;
    const k = this.backing / MINI;
    const p = st.player;
    const px = p.pos[0];
    const pz = p.pos[2];
    const yaw = p.yaw;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    // World (x, z) to minimap pixels: rotate by the yaw so the view points up.
    const sx = (x: number, z: number) => C + ((x - px) * cos - (z - pz) * sin) * PPM;
    const sy = (x: number, z: number) => C + ((x - px) * sin + (z - pz) * cos) * PPM;

    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.fillStyle = SEA_FILL;
    ctx.fillRect(0, 0, MINI, MINI);

    ctx.save();
    ctx.translate(C, C);
    ctx.rotate(yaw);
    ctx.scale(PPM, PPM);
    ctx.translate(-px, -pz);
    // Only the part of the map image under the rotated view.
    const reach = VIEW * 0.75;
    const half = SIZE / 2;
    const x0 = Math.max(-half, px - reach);
    const x1 = Math.min(half, px + reach);
    const z0 = Math.max(-half, pz - reach);
    const z1 = Math.min(half, pz + reach);
    if (x1 > x0 && z1 > z0) {
      ctx.imageSmoothingQuality = 'medium';
      const i = this.ipm;
      ctx.drawImage(this.map, (x0 + half) * i, (z0 + half) * i, (x1 - x0) * i, (z1 - z0) * i, x0, z0, x1 - x0, z1 - z0);
      // A little darker than the full map so the white icons stand out.
      ctx.fillStyle = MAP_SHADE;
      ctx.fillRect(x0, z0, x1 - x0, z1 - z0);
    }
    const ring = st.ring;
    if (ring) {
      const [cx, cz] = ring.center;
      ctx.beginPath();
      ctx.rect(px - reach, pz - reach, reach * 2, reach * 2);
      ctx.moveTo(cx + ring.radius, cz);
      ctx.arc(cx, cz, ring.radius, 0, Math.PI * 2);
      ctx.fillStyle = RING_TINT;
      ctx.fill('evenodd');
      ctx.beginPath();
      ctx.arc(cx, cz, ring.radius, 0, Math.PI * 2);
      ctx.lineWidth = 2.2 / PPM;
      ctx.strokeStyle = RING;
      ctx.stroke();
      if (ring.phase !== 'done') {
        ctx.beginPath();
        ctx.arc(ring.next.center[0], ring.next.center[1], ring.next.radius, 0, Math.PI * 2);
        ctx.setLineDash([5 / PPM, 4 / PPM]);
        ctx.lineWidth = 1.6 / PPM;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    const ship = st.shipPath;
    if (ship && st.phase === 'dropship') {
      ctx.beginPath();
      ctx.moveTo(ship.from[0], ship.from[1]);
      ctx.lineTo(ship.to[0], ship.to[1]);
      ctx.setLineDash([4 / PPM, 4 / PPM]);
      ctx.lineWidth = 1.6 / PPM;
      ctx.strokeStyle = ACCENT;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    // Upright labels and icons in screen space.
    ctx.font = '600 10px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.letterSpacing = '1px';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const poi of POIS) {
      const x = sx(poi.x, poi.z);
      const y = sy(poi.x, poi.z);
      if (x < -40 || x > MINI + 40 || y < -8 || y > MINI + 8) continue;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(8, 11, 15, 0.8)';
      ctx.strokeText(poi.name, x, y);
      ctx.fillStyle = 'rgba(246, 242, 232, 0.92)';
      ctx.fillText(poi.name, x, y);
    }
    for (const m of st.markers) {
      if (m.kind === 'teammate') continue;
      const x = sx(m.pos[0], m.pos[2]);
      const y = sy(m.pos[0], m.pos[2]);
      if (x < -6 || x > MINI + 6 || y < -6 || y > MINI + 6) continue;
      if (m.kind === 'deathbox') this.icon('box', x, y, 11, '#d9dee4');
      else if (m.kind === 'banner') this.icon('banner', x, y, 11, m.color ?? ACCENT);
      else if (m.kind === 'downed') this.icon('plus', x, y, 10, RED);
      else this.icon('loot', x, y, 10, m.color ?? '#d9dee4');
    }
    if (ship && st.phase === 'dropship') {
      const x = sx(ship.pos[0], ship.pos[1]);
      const y = sy(ship.pos[0], ship.pos[1]);
      const dir = Math.atan2(ship.to[0] - ship.from[0], -(ship.to[1] - ship.from[1])) + yaw;
      if (x > -10 && x < MINI + 10 && y > -10 && y < MINI + 10) this.icon('ship', x, y, 16, ACCENT, dir);
    }
    for (const g of st.pings) {
      const [x, y] = this.pin(sx(g.pos[0], g.pos[2]), sy(g.pos[0], g.pos[2]));
      const a = g.age > 17 ? Math.max(0, (20 - g.age) / 3) : 1;
      this.icon(g.kind, x, y, 13, g.color, 0, a);
    }
    for (const m of st.squad) {
      if (m.id === p.id || m.state === 'eliminated') continue;
      const [x, y] = this.pin(sx(m.pos[0], m.pos[2]), sy(m.pos[0], m.pos[2]));
      if (m.state === 'downed') this.icon('plus', x, y, 12, RED);
      else if (m.state === 'dead') this.icon('x', x, y, 11, '#8a9099');
      else this.icon('arrow', x, y, 13, m.color, yaw - m.yaw);
    }
    // North on the rim.
    const [nx, ny] = this.pin(C + Math.sin(yaw) * 400, C - Math.cos(yaw) * 400, 10);
    ctx.beginPath();
    ctx.arc(nx, ny, 7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(8, 10, 14, 0.82)';
    ctx.fill();
    ctx.font = '700 10px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.letterSpacing = '0px';
    ctx.fillStyle = ACCENT;
    ctx.fillText('N', nx, ny + 0.5);
  }

  /** Keep a point inside the minimap square, pinning it to the rim along its direction. */
  private pin(x: number, y: number, inset = 0): [number, number] {
    const dx = x - C;
    const dy = y - C;
    const lim = REACH - inset;
    const m = Math.max(Math.abs(dx), Math.abs(dy));
    if (m <= lim) return [x, y];
    return [C + (dx / m) * lim, C + (dy / m) * lim];
  }
}
