import type { Vector3 } from 'three';
import { settings } from '../core/settings';
import type { WeaponId } from '../sim/weapons/defs';

/**
 * Procedural sound effects. Every sound is synthesized once into an AudioBuffer with an
 * OfflineAudioContext (a few variants each), then played back cheaply with a small pitch
 * spread. Nothing is sampled from other games; the recipes are layered noise, filters,
 * pitched sweeps and a soft clipper.
 */

const SR = 44100;

export type Rand = () => number;

function mulberry(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function noise(ctx: BaseAudioContext, seconds: number, r: Rand): AudioBuffer {
  const b = ctx.createBuffer(1, Math.max(1, Math.ceil(seconds * ctx.sampleRate)), ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1;
  return b;
}

/** Exponential decay envelope on a gain param: instant attack to `peak` at `t0`. */
export function decay(g: AudioParam, t0: number, peak: number, length: number, attack = 0.0008) {
  g.setValueAtTime(0.0001, 0);
  g.setValueAtTime(0.0001, t0);
  g.linearRampToValueAtTime(peak, t0 + attack);
  g.exponentialRampToValueAtTime(0.0001, t0 + attack + Math.max(0.005, length));
}

export function noiseLayer(
  ctx: OfflineAudioContext,
  out: AudioNode,
  r: Rand,
  o: { type: BiquadFilterType; freq: number; q?: number; at?: number; gain: number; len: number; attack?: number },
) {
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx, o.len + 0.05 + (o.at ?? 0), r);
  const f = ctx.createBiquadFilter();
  f.type = o.type;
  f.frequency.value = o.freq;
  f.Q.value = o.q ?? 0.7;
  const g = ctx.createGain();
  decay(g.gain, o.at ?? 0, o.gain, o.len, o.attack);
  src.connect(f).connect(g).connect(out);
  src.start(0);
}

export function toneLayer(
  ctx: OfflineAudioContext,
  out: AudioNode,
  o: { type?: OscillatorType; f0: number; f1?: number; at?: number; gain: number; len: number },
) {
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sine';
  const t0 = o.at ?? 0;
  osc.frequency.setValueAtTime(o.f0, t0);
  if (o.f1) osc.frequency.exponentialRampToValueAtTime(o.f1, t0 + o.len);
  const g = ctx.createGain();
  decay(g.gain, t0, o.gain, o.len, 0.0015);
  osc.connect(g).connect(out);
  osc.start(t0);
  osc.stop(t0 + o.len + 0.05);
}

export function softClip(ctx: BaseAudioContext, drive: number): WaveShaperNode {
  const ws = ctx.createWaveShaper();
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
  }
  ws.curve = curve;
  ws.oversample = '2x';
  return ws;
}

interface ShotProfile {
  len: number;
  crack: [number, number];
  body: [number, number, number, number];
  thump: [number, number, number, number];
  tail: [number, number, number];
  mech: [number, number, number];
  drive: number;
}

/** Per weapon: crack [hp Hz, gain], body [Hz, Q, decay, gain], thump [Hz from, to, decay, gain],
 * tail [lowpass Hz, decay, gain], mechanism [Hz, at s, gain], drive. */
const SHOTS: Record<WeaponId, ShotProfile> = {
  pike: {
    len: 0.9,
    crack: [3200, 0.9],
    body: [1150, 0.9, 0.07, 1.1],
    thump: [150, 55, 0.09, 0.9],
    tail: [1900, 0.5, 0.32],
    mech: [2600, 0.028, 0.18],
    drive: 2.2,
  },
  brute: {
    len: 1.0,
    crack: [2600, 0.85],
    body: [760, 0.8, 0.1, 1.25],
    thump: [120, 44, 0.13, 1.15],
    tail: [1450, 0.68, 0.38],
    mech: [1900, 0.04, 0.2],
    drive: 2.6,
  },
  wasp: {
    len: 0.7,
    crack: [3800, 0.7],
    body: [1550, 1.2, 0.05, 0.95],
    thump: [175, 70, 0.06, 0.7],
    tail: [2500, 0.34, 0.26],
    mech: [3300, 0.02, 0.16],
    drive: 2.0,
  },
  verdict: {
    len: 1.4,
    crack: [2400, 1.1],
    body: [640, 0.7, 0.14, 1.3],
    thump: [95, 36, 0.2, 1.35],
    tail: [1300, 1.0, 0.45],
    mech: [1500, 0.05, 0.12],
    drive: 3.0,
  },
  warden: {
    len: 1.9,
    crack: [2600, 1.25],
    body: [900, 0.6, 0.12, 1.2],
    thump: [85, 34, 0.22, 1.3],
    tail: [1650, 1.4, 0.5],
    mech: [1700, 0.06, 0.1],
    drive: 3.2,
  },
  goliath: {
    len: 2.4,
    crack: [2100, 1.3],
    body: [600, 0.6, 0.16, 1.4],
    thump: [62, 27, 0.32, 1.6],
    tail: [1250, 1.8, 0.6],
    mech: [1300, 0.07, 0.1],
    drive: 3.6,
  },
};

function shotRecipe(p: ShotProfile) {
  return (ctx: OfflineAudioContext, out: AudioNode, r: Rand) => {
    const v = (k: number) => k * (0.92 + r() * 0.16);
    const sum = ctx.createGain();
    sum.gain.value = 0.55;
    const clip = softClip(ctx, p.drive);
    sum.connect(clip).connect(out);
    noiseLayer(ctx, sum, r, { type: 'highpass', freq: v(p.crack[0]), gain: p.crack[1], len: 0.022 });
    noiseLayer(ctx, sum, r, { type: 'bandpass', freq: v(p.body[0]), q: p.body[1], gain: p.body[3], len: v(p.body[2]) });
    toneLayer(ctx, sum, { f0: v(p.thump[0]), f1: p.thump[1], gain: p.thump[3], len: v(p.thump[2]) });
    // Tail: the environment answering, with two soft slap-back echoes.
    const tail = ctx.createGain();
    tail.gain.value = 1;
    tail.connect(sum);
    noiseLayer(ctx, tail, r, {
      type: 'lowpass',
      freq: v(p.tail[0]),
      gain: p.tail[2],
      len: v(p.tail[1]),
      at: 0.006,
      attack: 0.012,
    });
    for (const [d, g] of [
      [0.085, 0.28],
      [0.2, 0.14],
    ] as const) {
      const dl = ctx.createDelay(1);
      dl.delayTime.value = d * (0.9 + r() * 0.2);
      const lg = ctx.createGain();
      lg.gain.value = g;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = p.tail[0] * 0.7;
      tail.connect(dl).connect(lp).connect(lg).connect(sum);
    }
    toneLayer(ctx, sum, { type: 'square', f0: v(p.mech[0]), gain: p.mech[2], len: 0.012, at: p.mech[1] });
  };
}

/** Draws one sound into an offline context: layers of filtered noise and tones into `out`. */
export type Recipe = (ctx: OfflineAudioContext, out: AudioNode, r: Rand) => void;

const UI: Record<string, { len: number; recipe: Recipe }> = {
  dry: { len: 0.08, recipe: (c, o, r) => noiseLayer(c, o, r, { type: 'bandpass', freq: 4200, q: 3, gain: 0.5, len: 0.012 }) },
  magOut: {
    len: 0.25,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'bandpass', freq: 2300, q: 2, gain: 0.5, len: 0.03 });
      toneLayer(c, o, { type: 'triangle', f0: 320, f1: 180, gain: 0.35, len: 0.06 });
      noiseLayer(c, o, r, { type: 'lowpass', freq: 900, gain: 0.25, len: 0.12, at: 0.03 });
    },
  },
  magIn: {
    len: 0.3,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'bandpass', freq: 1700, q: 2, gain: 0.45, len: 0.025 });
      noiseLayer(c, o, r, { type: 'bandpass', freq: 3100, q: 4, gain: 0.6, len: 0.02, at: 0.06 });
      toneLayer(c, o, { type: 'square', f0: 1400, gain: 0.12, len: 0.015, at: 0.06 });
    },
  },
  boltBack: {
    len: 0.3,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'bandpass', freq: 3500, q: 1.5, gain: 0.45, len: 0.08 });
      toneLayer(c, o, { type: 'square', f0: 900, gain: 0.12, len: 0.02 });
      noiseLayer(c, o, r, { type: 'bandpass', freq: 2600, q: 3, gain: 0.55, len: 0.03, at: 0.12 });
    },
  },
  draw: {
    len: 0.35,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'lowpass', freq: 1100, gain: 0.22, len: 0.16, attack: 0.04 });
      noiseLayer(c, o, r, { type: 'bandpass', freq: 2800, q: 3, gain: 0.35, len: 0.02, at: 0.18 });
    },
  },
  hitBody: {
    len: 0.12,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'bandpass', freq: 950, q: 1.2, gain: 0.7, len: 0.035 });
      toneLayer(c, o, { f0: 240, f1: 150, gain: 0.45, len: 0.05 });
    },
  },
  hitShield: {
    len: 0.2,
    recipe: (c, o, r) => {
      toneLayer(c, o, { f0: 1850, gain: 0.32, len: 0.08 });
      toneLayer(c, o, { f0: 2760, gain: 0.2, len: 0.06 });
      noiseLayer(c, o, r, { type: 'highpass', freq: 5000, gain: 0.35, len: 0.012 });
    },
  },
  hitHead: {
    len: 0.3,
    recipe: (c, o, r) => {
      toneLayer(c, o, { f0: 2350, gain: 0.45, len: 0.16 });
      toneLayer(c, o, { f0: 3530, gain: 0.25, len: 0.12 });
      noiseLayer(c, o, r, { type: 'highpass', freq: 4000, gain: 0.5, len: 0.015 });
    },
  },
  shieldBreak: {
    len: 0.6,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'highpass', freq: 2800, gain: 0.7, len: 0.25 });
      toneLayer(c, o, { type: 'triangle', f0: 1700, f1: 820, gain: 0.35, len: 0.35 });
      toneLayer(c, o, { f0: 2550, f1: 1300, gain: 0.18, len: 0.3, at: 0.02 });
    },
  },
  kill: {
    len: 0.7,
    recipe: (c, o, r) => {
      toneLayer(c, o, { f0: 95, f1: 50, gain: 0.8, len: 0.18 });
      noiseLayer(c, o, r, { type: 'bandpass', freq: 700, q: 1, gain: 0.5, len: 0.06 });
      toneLayer(c, o, { f0: 1250, gain: 0.25, len: 0.35, at: 0.05 });
      toneLayer(c, o, { f0: 1875, gain: 0.18, len: 0.3, at: 0.09 });
    },
  },
  // Footsteps by surface family: a heel thump and a little grit or ring.
  step_hard: {
    len: 0.14,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'lowpass', freq: 520, gain: 0.55, len: 0.05 });
      noiseLayer(c, o, r, { type: 'bandpass', freq: 2400, q: 1.4, gain: 0.22, len: 0.025, at: 0.012 });
    },
  },
  step_soft: {
    len: 0.16,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'lowpass', freq: 380, gain: 0.5, len: 0.07, attack: 0.006 });
      noiseLayer(c, o, r, { type: 'bandpass', freq: 1300, q: 0.8, gain: 0.16, len: 0.06, at: 0.01 });
    },
  },
  step_metal: {
    len: 0.22,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'lowpass', freq: 600, gain: 0.45, len: 0.04 });
      toneLayer(c, o, { type: 'triangle', f0: 410, gain: 0.12, len: 0.12 });
      toneLayer(c, o, { f0: 1230, gain: 0.06, len: 0.09 });
    },
  },
  step_wood: {
    len: 0.16,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'bandpass', freq: 380, q: 1.5, gain: 0.6, len: 0.06 });
      toneLayer(c, o, { type: 'triangle', f0: 190, f1: 140, gain: 0.18, len: 0.07 });
    },
  },
  land: {
    len: 0.4,
    recipe: (c, o, r) => {
      toneLayer(c, o, { f0: 95, f1: 42, gain: 0.7, len: 0.16 });
      noiseLayer(c, o, r, { type: 'lowpass', freq: 700, gain: 0.6, len: 0.12 });
      noiseLayer(c, o, r, { type: 'bandpass', freq: 2200, q: 1, gain: 0.15, len: 0.05, at: 0.02 });
    },
  },
  slide: {
    len: 0.7,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'bandpass', freq: 1500, q: 0.6, gain: 0.3, len: 0.55, attack: 0.05 });
      noiseLayer(c, o, r, { type: 'lowpass', freq: 300, gain: 0.25, len: 0.3 });
    },
  },
  mantle: {
    len: 0.3,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'bandpass', freq: 900, q: 1.2, gain: 0.45, len: 0.06 });
      noiseLayer(c, o, r, { type: 'lowpass', freq: 1400, gain: 0.25, len: 0.15, at: 0.05, attack: 0.03 });
    },
  },
  whoosh: {
    len: 0.9,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'bandpass', freq: 700, q: 0.7, gain: 0.5, len: 0.7, attack: 0.25 });
      noiseLayer(c, o, r, { type: 'highpass', freq: 3000, gain: 0.12, len: 0.5, attack: 0.2 });
    },
  },
  whiz: {
    len: 0.3,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'bandpass', freq: 2900, q: 4, gain: 0.7, len: 0.09, attack: 0.03 });
      toneLayer(c, o, { f0: 1500, f1: 900, gain: 0.12, len: 0.12 });
    },
  },
  pickup: {
    len: 0.4,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'bandpass', freq: 2600, q: 3, gain: 0.35, len: 0.02 });
      toneLayer(c, o, { f0: 880, gain: 0.16, len: 0.12, at: 0.02 });
      toneLayer(c, o, { f0: 1320, gain: 0.14, len: 0.18, at: 0.08 });
    },
  },
  ammo: {
    len: 0.3,
    recipe: (c, o, r) => {
      for (const at of [0, 0.045, 0.085, 0.13])
        noiseLayer(c, o, r, { type: 'bandpass', freq: 3600 + r() * 900, q: 5, gain: 0.32, len: 0.018, at });
    },
  },
  boxOpen: {
    len: 0.5,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'bandpass', freq: 1900, q: 3, gain: 0.45, len: 0.025 });
      toneLayer(c, o, { type: 'triangle', f0: 260, f1: 330, gain: 0.15, len: 0.3, at: 0.03 });
      noiseLayer(c, o, r, { type: 'lowpass', freq: 800, gain: 0.2, len: 0.25, at: 0.05, attack: 0.05 });
    },
  },
  knock: {
    len: 0.8,
    recipe: (c, o, r) => {
      toneLayer(c, o, { f0: 120, f1: 48, gain: 0.85, len: 0.3 });
      noiseLayer(c, o, r, { type: 'bandpass', freq: 560, q: 1, gain: 0.5, len: 0.1 });
      toneLayer(c, o, { type: 'triangle', f0: 980, f1: 620, gain: 0.2, len: 0.4, at: 0.04 });
    },
  },
  downed: {
    len: 1.3,
    recipe: (c, o, r) => {
      toneLayer(c, o, { f0: 70, f1: 32, gain: 0.8, len: 0.6 });
      noiseLayer(c, o, r, { type: 'lowpass', freq: 400, gain: 0.5, len: 0.35 });
      toneLayer(c, o, { type: 'triangle', f0: 330, f1: 160, gain: 0.18, len: 1.0, at: 0.05 });
    },
  },
  revive: {
    len: 0.8,
    recipe: (c, o) => {
      toneLayer(c, o, { f0: 520, gain: 0.2, len: 0.25 });
      toneLayer(c, o, { f0: 780, gain: 0.2, len: 0.3, at: 0.12 });
      toneLayer(c, o, { f0: 1040, gain: 0.18, len: 0.4, at: 0.24 });
    },
  },
  healStart: {
    len: 0.7,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'bandpass', freq: 3200, q: 1.5, gain: 0.25, len: 0.5, attack: 0.08 });
      toneLayer(c, o, { f0: 600, f1: 700, gain: 0.06, len: 0.5 });
    },
  },
  healDone: {
    len: 0.6,
    recipe: (c, o) => {
      toneLayer(c, o, { f0: 660, gain: 0.16, len: 0.2 });
      toneLayer(c, o, { f0: 990, gain: 0.16, len: 0.35, at: 0.09 });
    },
  },
  core: {
    len: 0.9,
    recipe: (c, o) => {
      toneLayer(c, o, { type: 'triangle', f0: 440, gain: 0.2, len: 0.25 });
      toneLayer(c, o, { type: 'triangle', f0: 660, gain: 0.2, len: 0.25, at: 0.1 });
      toneLayer(c, o, { type: 'triangle', f0: 880, gain: 0.22, len: 0.5, at: 0.2 });
    },
  },
  ping: {
    len: 0.35,
    recipe: (c, o) => {
      toneLayer(c, o, { f0: 1180, gain: 0.22, len: 0.09 });
      toneLayer(c, o, { f0: 1580, gain: 0.2, len: 0.16, at: 0.08 });
    },
  },
  pingEnemy: {
    len: 0.4,
    recipe: (c, o) => {
      for (const at of [0, 0.07, 0.14]) toneLayer(c, o, { type: 'square', f0: 1760, gain: 0.08, len: 0.05, at });
    },
  },
  ringAlarm: {
    len: 1.8,
    recipe: (c, o) => {
      toneLayer(c, o, { type: 'sawtooth', f0: 110, f1: 82, gain: 0.25, len: 1.4 });
      toneLayer(c, o, { f0: 440, f1: 330, gain: 0.12, len: 0.6 });
      toneLayer(c, o, { f0: 440, f1: 330, gain: 0.12, len: 0.6, at: 0.7 });
    },
  },
  jumpOut: {
    len: 1.2,
    recipe: (c, o, r) => {
      noiseLayer(c, o, r, { type: 'bandpass', freq: 500, q: 0.5, gain: 0.55, len: 1.0, attack: 0.15 });
      toneLayer(c, o, { f0: 180, f1: 90, gain: 0.2, len: 0.6 });
    },
  },
};

/** Surface family for footsteps. */
export function stepSound(surface: string): string {
  if (surface === 'metal') return 'step_metal';
  if (surface === 'wood') return 'step_wood';
  if (surface === 'dirt' || surface === 'grass' || surface === 'sand') return 'step_soft';
  return 'step_hard';
}

/** A continuous sound whose level (and filter, and position) follows the game. */
export interface LoopHandle {
  set(gain: number, o?: { freq?: number; at?: Vector3 }): void;
  stop(): void;
}

export type LoopKind = 'wind' | 'engine' | 'ring';

async function render(len: number, recipe: Recipe, seed: number): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil(len * SR), SR);
  const out = ctx.createGain();
  out.connect(ctx.destination);
  recipe(ctx, out, mulberry(seed));
  return ctx.startRendering();
}

export interface PlayOpts {
  gain?: number;
  /** Playback rate spread around 1. */
  spread?: number;
  /** World position for spatial playback; omit for first-person / UI sounds. */
  at?: Vector3;
}

export class Sfx {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private readonly buffers = new Map<string, AudioBuffer[]>();
  private building: Promise<void> | null = null;

  /** Create the audio context on a user gesture and synthesize the bank once. */
  unlock() {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext({ latencyHint: 'interactive' });
      } catch {
        return;
      }
      this.master = this.ctx.createGain();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.ratio.value = 4;
      comp.attack.value = 0.002;
      comp.release.value = 0.12;
      this.master.connect(comp).connect(this.ctx.destination);
      this.applyVolume();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    if (!this.building) this.building = this.build();
  }

  applyVolume() {
    if (this.master) this.master.gain.value = settings.masterVolume * settings.sfxVolume;
  }

  private async build() {
    const jobs: Promise<void>[] = [];
    for (const [id, p] of Object.entries(SHOTS)) {
      jobs.push(
        Promise.all([0, 1, 2].map((v) => render(p.len, shotRecipe(p), 101 + v * 17 + id.length * 3))).then((b) => {
          this.buffers.set(`shot:${id}`, b);
        }),
      );
    }
    for (const [name, u] of Object.entries(UI)) {
      jobs.push(
        Promise.all([0, 1].map((v) => render(u.len, u.recipe, 7 + v * 31))).then((b) => {
          this.buffers.set(name, b);
        }),
      );
    }
    await Promise.all(jobs);
  }

  /** Render a sound added after the bank was built (see defineSound). */
  define(name: string) {
    const u = UI[name];
    if (!this.building || !u) return;
    void Promise.all([0, 1].map((v) => render(u.len, u.recipe, 7 + v * 31))).then((b) => {
      this.buffers.set(name, b);
    });
  }

  setListener(pos: Vector3, fwd: Vector3, up: Vector3) {
    const l = this.ctx?.listener;
    if (!l) return;
    if (l.positionX) {
      const t = this.ctx!.currentTime;
      l.positionX.setTargetAtTime(pos.x, t, 0.01);
      l.positionY.setTargetAtTime(pos.y, t, 0.01);
      l.positionZ.setTargetAtTime(pos.z, t, 0.01);
      l.forwardX.setTargetAtTime(fwd.x, t, 0.01);
      l.forwardY.setTargetAtTime(fwd.y, t, 0.01);
      l.forwardZ.setTargetAtTime(fwd.z, t, 0.01);
      l.upX.setTargetAtTime(up.x, t, 0.01);
      l.upY.setTargetAtTime(up.y, t, 0.01);
      l.upZ.setTargetAtTime(up.z, t, 0.01);
    } else {
      (l as any).setPosition(pos.x, pos.y, pos.z);
      (l as any).setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z);
    }
  }

  play(name: string, o: PlayOpts = {}) {
    const ctx = this.ctx;
    const bank = this.buffers.get(name);
    if (!ctx || !bank || ctx.state !== 'running') return;
    const src = ctx.createBufferSource();
    src.buffer = bank[Math.floor(Math.random() * bank.length)];
    const spread = o.spread ?? 0.04;
    src.playbackRate.value = 1 + (Math.random() * 2 - 1) * spread;
    const g = ctx.createGain();
    g.gain.value = o.gain ?? 1;
    if (o.at) {
      const p = ctx.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = 3;
      p.rolloffFactor = 1.1;
      p.maxDistance = 600;
      p.positionX.value = o.at.x;
      p.positionY.value = o.at.y;
      p.positionZ.value = o.at.z;
      src.connect(g).connect(p).connect(this.master);
    } else {
      src.connect(g).connect(this.master);
    }
    src.start();
  }

  shot(id: WeaponId, at?: Vector3) {
    this.play(`shot:${id}`, { gain: at ? 1.4 : 0.85, spread: 0.035, at });
  }

  /**
   * A looping bed built live from white noise and oscillators, so it never seams:
   * wind for skydiving (filter follows speed), the dropship's engines (positional) and the
   * ring's drone while outside it.
   */
  loop(kind: LoopKind): LoopHandle | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    const src = ctx.createBufferSource();
    src.buffer = noise(ctx, 3, mulberry(kind.length * 977));
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    const out = ctx.createGain();
    out.gain.value = 0;
    let panner: PannerNode | null = null;
    const extra: AudioScheduledSourceNode[] = [];
    if (kind === 'wind') {
      filter.type = 'bandpass';
      filter.frequency.value = 600;
      filter.Q.value = 0.6;
      src.connect(filter).connect(out).connect(this.master);
    } else if (kind === 'engine') {
      filter.type = 'lowpass';
      filter.frequency.value = 220;
      panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 40;
      panner.rolloffFactor = 0.8;
      src.connect(filter).connect(out);
      for (const f of [46, 46.7, 92.5]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = f > 90 ? 0.05 : 0.12;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 260;
        osc.connect(lp).connect(g).connect(out);
        extra.push(osc);
      }
      out.connect(panner).connect(this.master);
    } else {
      filter.type = 'bandpass';
      filter.frequency.value = 140;
      filter.Q.value = 1.6;
      src.connect(filter).connect(out);
      const osc = ctx.createOscillator();
      osc.frequency.value = 64;
      const g = ctx.createGain();
      g.gain.value = 0.25;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 3.2;
      const depth = ctx.createGain();
      depth.gain.value = 0.15;
      lfo.connect(depth).connect(g.gain);
      osc.connect(g).connect(out);
      extra.push(osc, lfo);
      out.connect(this.master);
    }
    src.start();
    for (const e of extra) e.start();
    return {
      set: (gain, o) => {
        const t = ctx.currentTime;
        out.gain.setTargetAtTime(gain, t, 0.08);
        if (o?.freq) filter.frequency.setTargetAtTime(o.freq, t, 0.1);
        if (o?.at && panner) {
          panner.positionX.setTargetAtTime(o.at.x, t, 0.05);
          panner.positionY.setTargetAtTime(o.at.y, t, 0.05);
          panner.positionZ.setTargetAtTime(o.at.z, t, 0.05);
        }
      },
      stop: () => {
        out.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
        setTimeout(() => {
          src.stop();
          for (const e of extra) e.stop();
          out.disconnect();
        }, 600);
      },
    };
  }
}

export const sfx = new Sfx();

/**
 * Add a synthesized one-shot by name (legend kits register theirs when their module loads);
 * play it with sfx.play(name). Two variations are rendered, as for the built-in sounds.
 */
export function defineSound(name: string, len: number, recipe: Recipe) {
  UI[name] = { len, recipe };
  sfx.define(name);
}
