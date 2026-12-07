import { Color, type InterleavedBufferAttribute, type Object3D } from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { MoveCmd, MoveEvent, Mover } from '../sim/movement/mover';

/** One simulation tick of movement data. */
export interface Sample {
  t: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  state: string;
  ground: boolean;
  crouch: boolean;
  sprint: boolean;
  fwd: number;
  side: number;
  yaw: number;
  pitch: number;
}

export interface Recording {
  name: string;
  hz: number;
  startedAt: string;
  samples: Sample[];
  events: { t: number; e: MoveEvent }[];
  summary: Record<string, number>;
}

const SPEED_COLORS: [number, Color][] = [
  [0, new Color('#3b82f6')],
  [5.2, new Color('#22c55e')],
  [7.6, new Color('#eab308')],
  [10.2, new Color('#f97316')],
  [14, new Color('#ef4444')],
  [22, new Color('#e879f9')],
];

export function speedColor(speed: number, out: Color) {
  for (let i = 1; i < SPEED_COLORS.length; i++) {
    const [s1, c1] = SPEED_COLORS[i];
    if (speed <= s1) {
      const [s0, c0] = SPEED_COLORS[i - 1];
      return out.copy(c0).lerp(c1, (speed - s0) / (s1 - s0));
    }
  }
  return out.copy(SPEED_COLORS[SPEED_COLORS.length - 1][1]);
}

/**
 * Movement telemetry: a rolling history for the speed graph, a colored world-space trail
 * (blue walk, green sprint, yellow slide speeds, red and violet beyond), and full
 * recordings that can be saved as JSON and compared between builds.
 */
export class Telemetry {
  /** Rolling horizontal speed history for the graph (m/s), one entry per tick. */
  readonly history: Float32Array;
  readonly historyV: Float32Array;
  historyHead = 0;
  peakSpeed = 0;
  recording: Recording | null = null;
  readonly trail: Line2;
  private readonly trailGeo = new LineGeometry();
  private trailDirty = 0;
  private readonly trailPos: Float32Array;
  private readonly trailCol: Float32Array;
  private trailCount = 0;
  private readonly trailMax: number;
  private readonly c = new Color();
  trailEnabled = false;

  constructor(
    readonly hz: number,
    historySeconds = 6,
    trailSeconds = 25,
  ) {
    this.history = new Float32Array(Math.round(hz * historySeconds));
    this.historyV = new Float32Array(this.history.length);
    this.trailMax = Math.round(hz * trailSeconds);
    this.trailPos = new Float32Array(this.trailMax * 3);
    this.trailCol = new Float32Array(this.trailMax * 3);
    // Allocate the fat-line buffers once at full capacity; syncs rewrite them in place.
    this.trailGeo.setPositions(new Float32Array(this.trailMax * 3));
    this.trailGeo.setColors(new Float32Array(this.trailMax * 3));
    this.trailGeo.instanceCount = 0;
    const mat = new LineMaterial({ vertexColors: true, linewidth: 3.5, worldUnits: false, transparent: true, opacity: 0.95 });
    this.trail = new Line2(this.trailGeo, mat);
    this.trail.frustumCulled = false;
    this.trail.renderOrder = 5;
    this.trail.visible = false;
  }

  /** Fat lines need the viewport size in pixels. */
  setResolution(w: number, h: number) {
    const r = (this.trail.material as LineMaterial).resolution;
    if (r.x !== w || r.y !== h) r.set(w, h);
  }

  attach(parent: Object3D) {
    parent.add(this.trail);
  }

  setTrail(on: boolean) {
    this.trailEnabled = on;
    this.trail.visible = on;
    if (!on) this.clearTrail();
  }

  clearTrail() {
    this.trailCount = 0;
    this.trail.visible = false;
  }

  /** Push the trail samples to the GPU (throttled, the fat-line geometry is rebuilt each time). */
  private syncTrail() {
    const n = this.trailCount;
    if (n < 2) return;
    const g = this.trailGeo;
    const pBuf = (g.attributes.instanceStart as InterleavedBufferAttribute).data;
    const cBuf = (g.attributes.instanceColorStart as InterleavedBufferAttribute).data;
    const P = pBuf.array as Float32Array;
    const C = cBuf.array as Float32Array;
    for (let i = 0; i < n - 1; i++) {
      P.set(this.trailPos.subarray(i * 3, i * 3 + 6), i * 6);
      C.set(this.trailCol.subarray(i * 3, i * 3 + 6), i * 6);
    }
    pBuf.needsUpdate = true;
    cBuf.needsUpdate = true;
    g.instanceCount = n - 1;
    this.trail.visible = this.trailEnabled;
  }

  tick(m: Mover, cmd: MoveCmd) {
    const hs = m.hSpeed();
    this.history[this.historyHead] = hs;
    this.historyV[this.historyHead] = m.vel.y;
    this.historyHead = (this.historyHead + 1) % this.history.length;
    if (hs > this.peakSpeed) this.peakSpeed = hs;

    if (this.trailEnabled) {
      if (this.trailCount >= this.trailMax) {
        const drop = Math.floor(this.trailMax / 4) * 3;
        this.trailPos.copyWithin(0, drop);
        this.trailCol.copyWithin(0, drop);
        this.trailCount -= drop / 3;
      }
      const i = this.trailCount * 3;
      this.trailPos[i] = m.pos.x;
      this.trailPos[i + 1] = m.pos.y + 0.06;
      this.trailPos[i + 2] = m.pos.z;
      speedColor(hs, this.c);
      this.trailCol[i] = this.c.r;
      this.trailCol[i + 1] = this.c.g;
      this.trailCol[i + 2] = this.c.b;
      this.trailCount++;
      if (++this.trailDirty >= 4) {
        this.trailDirty = 0;
        this.syncTrail();
      }
    }

    const r = this.recording;
    if (r) {
      r.samples.push({
        t: +m.t.toFixed(5),
        x: +m.pos.x.toFixed(4),
        y: +m.pos.y.toFixed(4),
        z: +m.pos.z.toFixed(4),
        vx: +m.vel.x.toFixed(4),
        vy: +m.vel.y.toFixed(4),
        vz: +m.vel.z.toFixed(4),
        state: m.state,
        ground: m.onGround,
        crouch: m.crouched,
        sprint: m.sprinting,
        fwd: cmd.fwd,
        side: cmd.side,
        yaw: +cmd.yaw.toFixed(4),
        pitch: +cmd.pitch.toFixed(4),
      });
      for (const e of m.events) if (e.type !== 'footstep') r.events.push({ t: +m.t.toFixed(5), e });
    }
  }

  startRecording(name: string) {
    this.recording = { name, hz: this.hz, startedAt: new Date().toISOString(), samples: [], events: [], summary: {} };
  }

  stopRecording(): Recording | null {
    const r = this.recording;
    this.recording = null;
    if (!r || r.samples.length < 2) return r;
    let dist = 0;
    let peak = 0;
    let sum = 0;
    for (let i = 1; i < r.samples.length; i++) {
      const a = r.samples[i - 1];
      const b = r.samples[i];
      dist += Math.hypot(b.x - a.x, b.z - a.z);
      const hs = Math.hypot(b.vx, b.vz);
      peak = Math.max(peak, hs);
      sum += hs;
    }
    const dur = r.samples[r.samples.length - 1].t - r.samples[0].t;
    r.summary = {
      durationS: +dur.toFixed(3),
      horizontalDistanceM: +dist.toFixed(3),
      avgHorizontalSpeedMs: +(sum / (r.samples.length - 1)).toFixed(3),
      peakHorizontalSpeedMs: +peak.toFixed(3),
      jumps: r.events.filter((x) => x.e.type === 'jump').length,
      slides: r.events.filter((x) => x.e.type === 'slideStart').length,
    };
    return r;
  }
}
