import { defineSound, noise, noiseLayer, type Rand, toneLayer } from '../../audio/sfx';

/**
 * BASTION's synthesized sounds: a hollow clank for the thrown canister, a rising hum and a
 * glassy bloom for the dome, bright energy pings when bullets stop on it, a quick electric
 * unfold for the gun shield and a crystalline shatter when it breaks, and a warm chord for the
 * field. Registered when the view module loads; played with sfx.play(name).
 */

/** A tone that swells in over `attack` and dies by `len`, gliding from f0 to f1. */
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

defineSound('bastionThrow', 0.45, (c, o, r) => {
  sweep(c, o, r, { f0: 900, f1: 2600, q: 1.2, attack: 0.05, len: 0.22, gain: 0.3 });
  toneLayer(c, o, { type: 'triangle', f0: 720, f1: 560, gain: 0.16, len: 0.1, at: 0.02 });
  noiseLayer(c, o, r, { type: 'bandpass', freq: 3200, q: 4, gain: 0.25, len: 0.02 });
});

defineSound('bastionDomeUp', 1.5, (c, o, r) => {
  // A thump as it hits the floor, a hum rising under a bloom of glassy partials.
  toneLayer(c, o, { f0: 130, f1: 60, gain: 0.55, len: 0.22 });
  noiseLayer(c, o, r, { type: 'lowpass', freq: 600, gain: 0.3, len: 0.1 });
  swell(c, o, { type: 'sawtooth', f0: 70, f1: 140, attack: 0.25, len: 1.1, gain: 0.07 });
  swell(c, o, { f0: 140, f1: 280, attack: 0.3, len: 1.2, gain: 0.22 });
  sweep(c, o, r, { f0: 300, f1: 5200, q: 1.6, attack: 0.35, len: 0.6, gain: 0.32 });
  for (const [f, at, g] of [
    [1046, 0.3, 0.09],
    [1568, 0.36, 0.07],
    [2093, 0.42, 0.05],
    [2637, 0.48, 0.035],
  ])
    swell(c, o, { f0: f, f1: f * 1.01, at, attack: 0.02, len: 0.9, gain: g });
});

defineSound('bastionDomeDown', 1.0, (c, o, r) => {
  swell(c, o, { f0: 280, f1: 90, attack: 0.04, len: 0.75, gain: 0.22 });
  sweep(c, o, r, { f0: 4800, f1: 400, q: 1.4, attack: 0.05, len: 0.7, gain: 0.3 });
  for (let i = 0; i < 6; i++)
    noiseLayer(c, o, r, { type: 'highpass', freq: 3500 + r() * 3000, gain: 0.1 + r() * 0.1, len: 0.02, at: 0.05 + r() * 0.5 });
});

defineSound('bastionDomeHit', 0.4, (c, o, r) => {
  // A bright energy ping with a short resonant ring.
  noiseLayer(c, o, r, { type: 'highpass', freq: 4200, gain: 0.35, len: 0.012 });
  toneLayer(c, o, { f0: 1480, f1: 1180, gain: 0.26, len: 0.16 });
  toneLayer(c, o, { f0: 2220, f1: 1900, gain: 0.12, len: 0.12 });
  toneLayer(c, o, { type: 'triangle', f0: 420, f1: 300, gain: 0.12, len: 0.08 });
});

defineSound('bastionShieldUp', 0.35, (c, o, r) => {
  sweep(c, o, r, { f0: 1200, f1: 4200, q: 2, attack: 0.03, len: 0.14, gain: 0.22 });
  swell(c, o, { type: 'triangle', f0: 520, f1: 780, attack: 0.02, len: 0.16, gain: 0.12 });
  noiseLayer(c, o, r, { type: 'bandpass', freq: 2600, q: 5, gain: 0.18, len: 0.015, at: 0.1 });
});

defineSound('bastionShieldHit', 0.3, (c, o, r) => {
  noiseLayer(c, o, r, { type: 'highpass', freq: 3800, gain: 0.3, len: 0.01 });
  toneLayer(c, o, { f0: 1240, f1: 1020, gain: 0.24, len: 0.1 });
  toneLayer(c, o, { f0: 1860, f1: 1610, gain: 0.1, len: 0.08 });
});

defineSound('bastionShieldBreak', 0.9, (c, o, r) => {
  noiseLayer(c, o, r, { type: 'highpass', freq: 2400, gain: 0.65, len: 0.3 });
  toneLayer(c, o, { type: 'triangle', f0: 1500, f1: 520, gain: 0.32, len: 0.4 });
  toneLayer(c, o, { f0: 220, f1: 70, gain: 0.4, len: 0.2 });
  for (let i = 0; i < 7; i++)
    toneLayer(c, o, { f0: 2400 + r() * 3200, gain: 0.05 + r() * 0.05, len: 0.05 + r() * 0.08, at: 0.03 + r() * 0.35 });
});

defineSound('bastionSanctumUp', 2.0, (c, o, r) => {
  // A soft landing, then a warm major chord swelling and a shimmer on top.
  toneLayer(c, o, { f0: 110, f1: 70, gain: 0.35, len: 0.18 });
  for (const [f, g] of [
    [261.6, 0.16],
    [329.6, 0.12],
    [392.0, 0.11],
    [523.3, 0.07],
  ])
    swell(c, o, { f0: f, f1: f * 1.004, at: 0.08, attack: 0.45, len: 1.8, gain: g });
  sweep(c, o, r, { f0: 2400, f1: 6000, q: 1.2, at: 0.2, attack: 0.5, len: 1.4, gain: 0.08 });
});

defineSound('bastionSanctumDown', 1.2, (c, o) => {
  for (const [f, g] of [
    [392.0, 0.1],
    [329.6, 0.09],
    [261.6, 0.1],
  ])
    swell(c, o, { f0: f, f1: f * 0.7, attack: 0.05, len: 1.0, gain: g });
});
