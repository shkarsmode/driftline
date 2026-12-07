import { RAD, toUnits } from '../core/math';
import type { Input } from '../core/input';
import type { MoveEvent, Mover } from '../sim/movement/mover';
import type { Telemetry } from '../game/telemetry';
import type { PlayerInput } from '../game/playerInput';

const GRAPH_REFS: [number, string, string][] = [
  [toMs(173.5), 'walk', '#60a5fa'],
  [toMs(299), 'sprint', '#4ade80'],
  [toMs(400), 'slide cap', '#facc15'],
  [toMs(800), 'grapple cap', '#ff6b2c'],
];

function toMs(u: number) {
  return u * 0.0254;
}

function fmtEvent(e: MoveEvent): string | null {
  switch (e.type) {
    case 'jump':
      return e.fromSlide ? `slide jump` : 'jump';
    case 'land':
      return `land ${e.impact.toFixed(1)} m/s${e.hard > 0 ? ` hard ${(e.hard * 100).toFixed(0)}%` : ''}`;
    case 'slideStart':
      return `slide ${e.boosted ? 'boost ' : ''}${e.speed.toFixed(2)} m/s`;
    case 'slideEnd':
      return 'slide end';
    case 'mantle':
      return `mantle ${e.height.toFixed(2)} m`;
    case 'climb':
      return 'wall climb';
    case 'wallKick':
      return 'wall kick';
    case 'superglide':
      return `SUPERGLIDE ${e.speed.toFixed(2)} m/s`;
    case 'lurch':
      return e.delta > 0.05 ? `lurch ${e.delta.toFixed(2)} m/s` : null;
    default:
      return null;
  }
}

/**
 * Developer overlay: speeds in m/s, km/h and engine units, acceleration, heading, state,
 * slope, slide boost cooldown, frame timing, a 6 second speed graph, the event log and a
 * live key display (useful for checking tap-strafes and superglide timing).
 */
export class DevOverlay {
  readonly root: HTMLDivElement;
  private readonly text: HTMLDivElement;
  private readonly graph: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private readonly log: HTMLDivElement;
  private readonly keys: HTMLDivElement;
  private readonly frameTimes = new Float32Array(240);
  private frameHead = 0;
  private textTimer = 0;
  private readonly events: { t: number; s: string }[] = [];
  visible = true;
  status = '';
  /** Extra rows (HTML) supplied by the game layer, e.g. ability state. */
  extra = '';

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'dev-overlay';
    this.root.innerHTML = `
      <div class="dev-title"><b>DRIFTLINE</b> MOVEMENT LAB <span>F1</span></div>
      <div class="dev-text"></div>
      <canvas class="dev-graph" width="300" height="96"></canvas>
      <div class="dev-keys"></div>
      <div class="dev-log"></div>
      <div class="dev-help">F2 trail &nbsp; F3 record &nbsp; F4 reset &nbsp; F9 capture &nbsp; Esc menu</div>`;
    parent.appendChild(this.root);
    this.text = this.root.querySelector('.dev-text')!;
    this.graph = this.root.querySelector('.dev-graph')!;
    this.g = this.graph.getContext('2d')!;
    this.log = this.root.querySelector('.dev-log')!;
    this.keys = this.root.querySelector('.dev-keys')!;
  }

  setVisible(v: boolean) {
    this.visible = v;
    this.root.style.display = v ? '' : 'none';
  }

  /** Collect events every tick. */
  onTick(m: Mover) {
    for (const e of m.events) {
      const s = fmtEvent(e);
      if (s) this.note(m.t, s);
    }
  }

  /** Add a line to the event log (abilities and other game events). */
  note(t: number, s: string) {
    this.events.unshift({ t, s });
    if (this.events.length > 7) this.events.pop();
  }

  frame(frameDt: number, m: Mover, tel: Telemetry, look: PlayerInput, input: Input, ticksHz: number) {
    this.frameTimes[this.frameHead] = frameDt;
    this.frameHead = (this.frameHead + 1) % this.frameTimes.length;
    if (!this.visible) return;
    this.drawGraph(tel);
    this.textTimer -= frameDt;
    if (this.textTimer > 0) return;
    this.textTimer = 1 / 15;

    const hs = m.hSpeed();
    const n = tel.history.length;
    const back = Math.round(ticksHz * 0.1);
    const prev = tel.history[(tel.historyHead - 1 - back + n * 2) % n];
    const accel = (hs - prev) / 0.1;
    const heading = ((Math.round(Math.atan2(-m.vel.x, -m.vel.z) * RAD) % 360) + 360) % 360;
    let rel = (Math.atan2(-m.vel.x, -m.vel.z) - look.yaw) * RAD;
    rel = ((((rel + 180) % 360) + 360) % 360) - 180;
    const slope = Math.acos(Math.min(1, m.groundNormal.y)) * RAD;
    const boost = Math.max(0, m.slideBoostReadyAt - m.t);

    // frame stats
    let sum = 0;
    let cnt = 0;
    const sorted: number[] = [];
    for (const f of this.frameTimes) {
      if (f > 0) {
        sum += f;
        cnt++;
        sorted.push(f);
      }
    }
    sorted.sort((a, b) => b - a);
    const avg = cnt ? sum / cnt : 0;
    const low1 = sorted.length ? sorted[Math.max(0, Math.floor(sorted.length * 0.01))] : 0;

    const flags = [
      `<i class="st st-${m.state}">${m.state.toUpperCase()}</i>`,
      m.onGround ? '<i class="on">GROUND</i>' : '<i>AIR</i>',
      m.crouched ? '<i class="on">CROUCH</i>' : '',
      m.sprinting ? '<i class="on">SPRINT</i>' : '',
      m.landStunTime > 0 ? `<i class="warn">LAND SLOW ${(m.landScale() * 100).toFixed(0)}%</i>` : '',
    ].join('');

    this.text.innerHTML = `
      <div class="row big"><span>SPEED</span><b>${hs.toFixed(2)}</b><em>m/s</em><b>${(hs * 3.6).toFixed(1)}</b><em>km/h</em><b>${toUnits(hs).toFixed(0)}</b><em>u/s</em></div>
      <div class="row"><span>VERT</span><b>${signed(m.vel.y)}</b><em>m/s</em><span>ACCEL</span><b>${signed(accel, 1)}</b><em>m/s²</em></div>
      <div class="row"><span>HEADING</span><b>${heading.toFixed(0)}°</b><span>VEL VS VIEW</span><b>${hs > 0.2 ? signed(rel, 0) + '°' : '-'}</b></div>
      <div class="row flags">${flags}</div>
      <div class="row"><span>SLOPE</span><b>${m.onGround ? slope.toFixed(1) + '°' : '-'}</b><span>SURFACE</span><b>${m.onGround ? (m.groundInfo?.surface ?? '-') : '-'}</b></div>
      <div class="row"><span>SLIDE BOOST</span><b class="${boost > 0 ? 'warn' : 'ok'}">${boost > 0 ? boost.toFixed(1) + ' s' : 'READY'}</b><span>PEAK</span><b>${tel.peakSpeed.toFixed(2)}</b><em>m/s</em></div>
      <div class="row"><span>POS</span><b class="small">${m.pos.x.toFixed(1)} ${m.pos.y.toFixed(1)} ${m.pos.z.toFixed(1)}</b><span>YAW</span><b>${(look.yaw * RAD).toFixed(0)}</b><span>PITCH</span><b>${(look.pitch * RAD).toFixed(0)}</b></div>
      <div class="row"><span>FPS</span><b>${avg ? (1 / avg).toFixed(0) : '-'}</b><span>1% LOW</span><b>${low1 ? (1 / low1).toFixed(0) : '-'}</b><span>FRAME</span><b>${(avg * 1000).toFixed(2)}</b><em>ms</em><span>SIM</span><b>${ticksHz}</b><em>Hz</em></div>
      ${this.extra}
      ${this.status ? `<div class="row status">${this.status}</div>` : ''}`;

    this.log.innerHTML = this.events
      .map(
        (e) =>
          `<div class="${e.s.startsWith('SUPER') || e.s.startsWith('grapple') ? 'hl' : ''}"><span>${(m.t - e.t).toFixed(1)}s</span>${e.s}</div>`,
      )
      .join('');

    const k = (label: string, on: boolean) => `<i class="${on ? 'on' : ''}">${label}</i>`;
    this.keys.innerHTML =
      k('W', input.down('forward')) +
      k('A', input.down('left')) +
      k('S', input.down('back')) +
      k('D', input.down('right')) +
      k('JUMP', input.down('jump')) +
      k('CROUCH', input.down('crouch') || m.crouched) +
      k('SPRINT', input.down('sprint') || m.sprinting);
  }

  private drawGraph(tel: Telemetry) {
    const c = this.g;
    const w = this.graph.width;
    const h = this.graph.height;
    // Scale up when the last 6 s went past 16 m/s (grapple pulls reach 20 m/s).
    let peak = 0;
    for (const v of tel.history) if (v > peak) peak = v;
    const max = peak > 15.5 ? 24 : 16;
    c.clearRect(0, 0, w, h);
    c.fillStyle = 'rgba(8,12,18,0.55)';
    c.fillRect(0, 0, w, h);
    c.font = '600 10px "Barlow Condensed", sans-serif';
    for (const [v, name, col] of GRAPH_REFS) {
      if (v > max) continue;
      const y = h - (v / max) * h;
      c.strokeStyle = col;
      c.globalAlpha = 0.45;
      c.setLineDash([3, 3]);
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
      c.setLineDash([]);
      c.globalAlpha = 0.8;
      c.fillStyle = col;
      c.textAlign = 'right';
      c.fillText(name, w - 4, y - 2);
    }
    c.textAlign = 'left';
    c.globalAlpha = 1;
    const n = tel.history.length;
    // vertical speed (thin)
    c.strokeStyle = 'rgba(148,163,184,0.55)';
    c.lineWidth = 1;
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const v = tel.historyV[(tel.historyHead + i) % n];
      const x = (i / (n - 1)) * w;
      const y = h * 0.5 - (v / 20) * h * 0.5;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.stroke();
    // horizontal speed
    c.strokeStyle = '#ff8a3d';
    c.lineWidth = 2;
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const v = tel.history[(tel.historyHead + i) % n];
      const x = (i / (n - 1)) * w;
      const y = h - (Math.min(v, max) / max) * h;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.stroke();
  }
}

function signed(v: number, digits = 2) {
  return (v >= 0 ? '+' : '') + v.toFixed(digits);
}
