import { cycleTime, type WeaponId, WEAPONS } from './defs';
import { type WeaponContext, WeaponController, WeaponInstance } from './weapon';

const STAND: WeaponContext = { stance: 'stand', sprinting: false, handsFree: true };

export interface SprayShot {
  /** Aim offset when the shot left, degrees: x right, y up (view plus recoil punch). */
  x: number;
  y: number;
  t: number;
}

/**
 * Fire a full magazine from a standing, aiming player who does not pull down, through the real
 * weapon controller (same pattern, randomness, punch spring and recovery as in the game), and
 * return where each shot was aimed relative to the first. Semi and bolt weapons are fired at
 * their fastest cycle. Deterministic for a given seed.
 */
export function simulateSpray(id: WeaponId, tier = 3, seed = 11, shots?: number): SprayShot[] {
  const def = WEAPONS[id];
  const wc = new WeaponController(seed);
  const w = WeaponInstance.of(id, tier);
  wc.give(0, w);
  wc.snapReady();
  wc.ads = 1;
  const total = Math.min(shots ?? w.mag, w.mag);
  const dt = 1 / 120;
  const view = { yaw: 0, pitch: 0 };
  const out: SprayShot[] = [];
  const auto = def.mode === 'auto';
  const cycle = cycleTime(def);
  let nextPress = 0;
  const limit = (total + 2) * (cycle + 0.2) + 1;
  while (out.length < total && wc.t < limit) {
    const presses = !auto && wc.t >= nextPress ? 1 : 0;
    if (presses) nextPress = wc.t + cycle + dt;
    // A shot aims with the view and punch as they stand when the tick starts: the kick lands
    // after the bullet leaves and the punch spring moves at the end of the tick.
    const aimYaw = view.yaw + wc.recoil.yaw;
    const aimPitch = view.pitch + wc.recoil.pitch;
    wc.tick(dt, { fireHeld: auto, firePresses: presses, adsHeld: true, reload: false }, STAND, view, () => {});
    for (const e of wc.events) {
      // View angles: pitch up and yaw left are positive; plot x to the right.
      if (e.type === 'fire') out.push({ x: (-aimYaw * 180) / Math.PI, y: (aimPitch * 180) / Math.PI, t: wc.t });
    }
    wc.events.length = 0;
  }
  return out;
}
