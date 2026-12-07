import { defineSound, noise, noiseLayer, type Rand, softClip, toneLayer } from '../../audio/sfx';

/**
 * SALVO's synthesized sounds: the launcher's thump, the smoke's pop and long hiss, the
 * marker's beep, the incoming whistle, a heavy explosion (near and far) and DRIVE's heartbeat.
 * Registered when the view module loads; played with sfx.play(name).
 */

/** A tone whose level rises toward the end and then cuts off (a shell falling closer). */
function whistle(ctx: OfflineAudioContext, out: AudioNode, r: Rand, len: number) {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(2300, 0);
  osc.frequency.exponentialRampToValueAtTime(720, len);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, 0);
  g.gain.exponentialRampToValueAtTime(0.05, len * 0.3);
  g.gain.exponentialRampToValueAtTime(0.28, len * 0.94);
  g.gain.exponentialRampToValueAtTime(0.0001, len + 0.04);
  osc.connect(g).connect(out);
  osc.start(0);
  osc.stop(len + 0.1);
  // Air rushing past, following the same pitch fall.
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx, len + 0.2, r);
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = 3;
  f.frequency.setValueAtTime(3200, 0);
  f.frequency.exponentialRampToValueAtTime(900, len);
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.0001, 0);
  ng.gain.exponentialRampToValueAtTime(0.06, len * 0.3);
  ng.gain.exponentialRampToValueAtTime(0.3, len * 0.94);
  ng.gain.exponentialRampToValueAtTime(0.0001, len + 0.04);
  src.connect(f).connect(ng).connect(out);
  src.start(0);
}

defineSound('salvoLaunch', 0.8, (c, o, r) => {
  toneLayer(c, o, { f0: 160, f1: 55, gain: 0.9, len: 0.16 });
  noiseLayer(c, o, r, { type: 'bandpass', freq: 1100, q: 0.8, gain: 0.6, len: 0.07 });
  noiseLayer(c, o, r, { type: 'highpass', freq: 3000, gain: 0.18, len: 0.45, at: 0.02, attack: 0.03 });
  toneLayer(c, o, { type: 'square', f0: 2400, gain: 0.06, len: 0.012, at: 0.05 });
});

defineSound('salvoSmokePop', 2.6, (c, o, r) => {
  noiseLayer(c, o, r, { type: 'bandpass', freq: 900, q: 0.9, gain: 0.7, len: 0.05 });
  toneLayer(c, o, { f0: 120, f1: 60, gain: 0.5, len: 0.12 });
  noiseLayer(c, o, r, { type: 'bandpass', freq: 2300, q: 0.5, gain: 0.32, len: 2.3, at: 0.02, attack: 0.08 });
  noiseLayer(c, o, r, { type: 'lowpass', freq: 420, gain: 0.22, len: 1.2, at: 0.02, attack: 0.05 });
});

defineSound('salvoMarker', 0.7, (c, o, r) => {
  noiseLayer(c, o, r, { type: 'bandpass', freq: 700, q: 0.7, gain: 0.3, len: 0.28, attack: 0.06 });
  toneLayer(c, o, { type: 'square', f0: 1800, gain: 0.06, len: 0.01, at: 0.02 });
  toneLayer(c, o, { f0: 1760, gain: 0.2, len: 0.12, at: 0.26 });
});

defineSound('salvoBeep', 0.25, (c, o) => {
  toneLayer(c, o, { f0: 2093, gain: 0.25, len: 0.1 });
  toneLayer(c, o, { f0: 4186, gain: 0.05, len: 0.06 });
});

defineSound('salvoWhistle', 1.05, (c, o, r) => whistle(c, o, r, 0.9));

defineSound('salvoBoom', 3.0, (c, o, r) => {
  const sum = c.createGain();
  sum.gain.value = 0.6;
  sum.connect(softClip(c, 3.2)).connect(o);
  noiseLayer(c, sum, r, { type: 'highpass', freq: 1800, gain: 1.0, len: 0.045 });
  toneLayer(c, sum, { f0: 85, f1: 28, gain: 1.4, len: 0.55 });
  noiseLayer(c, sum, r, { type: 'lowpass', freq: 1100, gain: 1.2, len: 0.45 });
  noiseLayer(c, sum, r, { type: 'bandpass', freq: 400, q: 0.7, gain: 0.8, len: 0.9, attack: 0.005 });
  noiseLayer(c, sum, r, { type: 'lowpass', freq: 260, gain: 0.8, len: 2.4, at: 0.04, attack: 0.08 });
  // Debris pattering down.
  for (let i = 0; i < 10; i++)
    noiseLayer(c, sum, r, {
      type: 'bandpass',
      freq: 2000 + r() * 2000,
      q: 3,
      gain: 0.06 + r() * 0.08,
      len: 0.02,
      at: 0.15 + r() * 1.05,
    });
});

defineSound('salvoBoomFar', 3.6, (c, o, r) => {
  const sum = c.createGain();
  sum.gain.value = 0.7;
  sum.connect(softClip(c, 2.2)).connect(o);
  toneLayer(c, sum, { f0: 60, f1: 25, gain: 1.1, len: 0.8 });
  noiseLayer(c, sum, r, { type: 'lowpass', freq: 500, gain: 1.0, len: 0.7, attack: 0.01 });
  noiseLayer(c, sum, r, { type: 'lowpass', freq: 180, gain: 0.9, len: 3.2, at: 0.05, attack: 0.15 });
  noiseLayer(c, sum, r, { type: 'lowpass', freq: 300, gain: 0.35, len: 1.2, at: 0.38, attack: 0.04 });
});

defineSound('salvoDrive', 0.5, (c, o, r) => {
  toneLayer(c, o, { f0: 72, f1: 48, gain: 0.7, len: 0.09 });
  toneLayer(c, o, { f0: 68, f1: 46, gain: 0.5, len: 0.09, at: 0.16 });
  noiseLayer(c, o, r, { type: 'bandpass', freq: 1400, q: 0.6, gain: 0.08, len: 0.25, attack: 0.05 });
});
