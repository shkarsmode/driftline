import { defineSound, noise, noiseLayer, type Rand, toneLayer } from '../../audio/sfx';

/**
 * TRACE's synthesized sounds: a sonar sweep with a ringing tail for the pulse, a short
 * double chirp for contacts, a low warning for whoever got scanned, a growl and a heartbeat
 * for the hunt. Registered when the view module loads; played with sfx.play(name).
 */

/** Filtered noise whose band glides from f0 to f1 with a soft attack. */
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

/** A tone with a soft attack, gliding from f0 to f1. */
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

defineSound('traceScan', 1.4, (c, o, r) => {
  // A rising sweep, a sonar ping and its echoes.
  sweep(c, o, r, { f0: 500, f1: 3800, q: 2.2, attack: 0.05, len: 0.32, gain: 0.32 });
  toneLayer(c, o, { f0: 160, f1: 70, gain: 0.35, len: 0.16 });
  for (const [at, g] of [
    [0.04, 0.22],
    [0.3, 0.09],
    [0.56, 0.045],
    [0.82, 0.022],
  ]) {
    swell(c, o, { f0: 1760, f1: 1700, at, attack: 0.008, len: 0.42, gain: g });
    swell(c, o, { f0: 2640, f1: 2560, at: at + 0.004, attack: 0.008, len: 0.3, gain: g * 0.4 });
  }
});

defineSound('traceContact', 0.4, (c, o) => {
  swell(c, o, { type: 'triangle', f0: 1320, at: 0, attack: 0.004, len: 0.09, gain: 0.2 });
  swell(c, o, { type: 'triangle', f0: 1760, at: 0.1, attack: 0.004, len: 0.14, gain: 0.2 });
});

defineSound('traceScanned', 0.6, (c, o) => {
  swell(c, o, { type: 'square', f0: 330, at: 0, attack: 0.01, len: 0.16, gain: 0.07 });
  swell(c, o, { type: 'square', f0: 247, at: 0.18, attack: 0.01, len: 0.26, gain: 0.07 });
  swell(c, o, { f0: 1760, f1: 1700, at: 0, attack: 0.006, len: 0.3, gain: 0.08 });
});

defineSound('traceHuntStart', 1.6, (c, o, r) => {
  // A deep swell, a predator's growl of filtered noise, two heavy beats.
  swell(c, o, { type: 'sawtooth', f0: 55, f1: 82, attack: 0.3, len: 1.3, gain: 0.12 });
  sweep(c, o, r, { f0: 180, f1: 900, q: 3, attack: 0.35, len: 1.1, gain: 0.28 });
  for (const at of [0.05, 0.27]) {
    toneLayer(c, o, { f0: 90, f1: 42, gain: 0.6, len: 0.16, at });
    noiseLayer(c, o, r, { type: 'lowpass', freq: 300, gain: 0.3, len: 0.06, at });
  }
  sweep(c, o, r, { f0: 2000, f1: 6000, q: 1.5, at: 0.4, attack: 0.3, len: 0.9, gain: 0.08 });
});

defineSound('traceHuntEnd', 0.9, (c, o, r) => {
  sweep(c, o, r, { f0: 1600, f1: 220, q: 1.6, attack: 0.03, len: 0.7, gain: 0.22 });
  swell(c, o, { f0: 220, f1: 110, attack: 0.02, len: 0.6, gain: 0.16 });
});

defineSound('traceHeartbeat', 0.5, (c, o, r) => {
  toneLayer(c, o, { f0: 72, f1: 44, gain: 0.55, len: 0.12 });
  noiseLayer(c, o, r, { type: 'lowpass', freq: 180, gain: 0.25, len: 0.05 });
  toneLayer(c, o, { f0: 64, f1: 40, gain: 0.36, len: 0.12, at: 0.21 });
});
