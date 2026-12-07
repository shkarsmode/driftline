import { defineSound, noise, noiseLayer, type Rand, toneLayer } from '../../audio/sfx';

/**
 * VEIL's synthesized sounds: airy sweeps and glassy chimes for phasing, a deep hum for the
 * rift, a soft bell for the tremor warning. Registered when the view module loads; played
 * with sfx.play(name).
 */

/** A band of noise whose center sweeps from f0 to f1, rising over `attack` then dying by `len`. */
function sweep(
  ctx: OfflineAudioContext,
  out: AudioNode,
  r: Rand,
  o: { f0: number; f1: number; q?: number; at?: number; attack: number; len: number; gain: number },
) {
  const t0 = o.at ?? 0;
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx, t0 + o.len + 0.1, r);
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = o.q ?? 1;
  f.frequency.setValueAtTime(o.f0, t0);
  f.frequency.exponentialRampToValueAtTime(o.f1, t0 + o.len);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, 0);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(o.gain, t0 + o.attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.len);
  src.connect(f).connect(g).connect(out);
  src.start(0);
}

/** A tone with a soft attack (a swell or a bell), gliding from f0 to f1. */
function swell(
  ctx: OfflineAudioContext,
  out: AudioNode,
  o: { type?: OscillatorType; f0: number; f1?: number; at?: number; attack: number; len: number; gain: number },
) {
  const t0 = o.at ?? 0;
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.f0, t0);
  if (o.f1) osc.frequency.exponentialRampToValueAtTime(o.f1, t0 + o.len);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, 0);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(o.gain, t0 + o.attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.len);
  osc.connect(g).connect(out);
  osc.start(t0);
  osc.stop(t0 + o.len + 0.05);
}

defineSound('veilPhaseIn', 0.9, (c, o, r) => {
  sweep(c, o, r, { f0: 450, f1: 4200, q: 1.3, attack: 0.14, len: 0.5, gain: 0.5 });
  toneLayer(c, o, { f0: 220, f1: 70, gain: 0.32, len: 0.24 });
  swell(c, o, { f0: 1320, f1: 1400, attack: 0.02, len: 0.6, gain: 0.12 });
  swell(c, o, { f0: 1980, f1: 2100, at: 0.03, attack: 0.02, len: 0.5, gain: 0.08 });
  swell(c, o, { f0: 2640, f1: 2800, at: 0.06, attack: 0.02, len: 0.42, gain: 0.05 });
});

defineSound('veilPhaseOut', 0.8, (c, o, r) => {
  sweep(c, o, r, { f0: 3600, f1: 520, q: 1.1, attack: 0.02, len: 0.38, gain: 0.45 });
  noiseLayer(c, o, r, { type: 'highpass', freq: 2200, gain: 0.25, len: 0.025 });
  swell(c, o, { f0: 1760, f1: 1320, attack: 0.01, len: 0.45, gain: 0.1 });
  swell(c, o, { f0: 1175, f1: 880, at: 0.02, attack: 0.01, len: 0.5, gain: 0.08 });
});

defineSound('veilRiftStart', 1.1, (c, o, r) => {
  swell(c, o, { f0: 110, f1: 220, attack: 0.3, len: 0.95, gain: 0.25 });
  sweep(c, o, r, { f0: 300, f1: 1400, q: 0.9, attack: 0.25, len: 0.7, gain: 0.3 });
  swell(c, o, { f0: 880, attack: 0.01, len: 0.7, gain: 0.08 });
  swell(c, o, { f0: 1320, at: 0.08, attack: 0.01, len: 0.6, gain: 0.06 });
});

defineSound('veilRiftOpen', 2.3, (c, o, r) => {
  swell(c, o, { f0: 55, attack: 0.25, len: 2.0, gain: 0.42 });
  swell(c, o, { f0: 110, attack: 0.3, len: 1.8, gain: 0.2 });
  swell(c, o, { f0: 165, attack: 0.35, len: 1.5, gain: 0.1 });
  sweep(c, o, r, { f0: 200, f1: 2600, q: 0.8, attack: 0.28, len: 0.8, gain: 0.35 });
  swell(c, o, { f0: 1046.5, at: 0.22, attack: 0.008, len: 1.6, gain: 0.12 });
  swell(c, o, { f0: 1568, at: 0.26, attack: 0.008, len: 1.3, gain: 0.09 });
  swell(c, o, { f0: 2093, at: 0.3, attack: 0.008, len: 1.0, gain: 0.06 });
});

defineSound('veilRiftPass', 0.9, (c, o, r) => {
  sweep(c, o, r, { f0: 2600, f1: 260, q: 0.9, attack: 0.03, len: 0.55, gain: 0.55 });
  toneLayer(c, o, { f0: 700, f1: 140, gain: 0.22, len: 0.4 });
  swell(c, o, { f0: 1568, f1: 1760, attack: 0.01, len: 0.35, gain: 0.07 });
});

defineSound('veilRiftClose', 1.1, (c, o, r) => {
  swell(c, o, { f0: 330, f1: 55, attack: 0.05, len: 0.85, gain: 0.3 });
  sweep(c, o, r, { f0: 1800, f1: 150, q: 0.9, attack: 0.04, len: 0.65, gain: 0.35 });
});

defineSound('veilTremor', 1.3, (c, o) => {
  // A soft bell: two partials a fifth apart and a low hum under them.
  swell(c, o, { f0: 1318.5, attack: 0.008, len: 1.05, gain: 0.2 });
  swell(c, o, { f0: 1975.5, at: 0.11, attack: 0.008, len: 0.95, gain: 0.14 });
  swell(c, o, { type: 'triangle', f0: 659.3, attack: 0.02, len: 0.75, gain: 0.05 });
});
