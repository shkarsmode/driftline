/**
 * Grapple tuning. Values come from the reference game's datamined player settings and
 * weapon scripts (see docs/RESEARCH.md, section "Grapple"); `u()` converts engine units
 * (inches) to meters. Lines marked [estimate] are our reading of a key whose exact use
 * is not documented.
 */
const u = (units: number) => units * 0.0254;

export type GrappleModel = 'pull' | 'rope';
export type GrappleCooldownMode = 'charges' | 'distance';

export const GRAPPLE = {
  /** Which pull model runs: the datamined speed-limited pull, or a rope pendulum prototype. */
  model: 'pull' as GrappleModel,

  // Hook projectile
  maxLength: u(850),
  hookSpeed: u(2000), // 3000 before a 33% cut [derived]
  retractSpeed: u(6000),
  /** Missed hooks lock the ability this long after retracting [estimate]. */
  missLockout: 0.5,

  // Attach
  keepHorizontalFrac: 1.0,
  keepVerticalFrac: 0.4,
  attachImpulse: u(350),
  attachImpulseOffGround: u(50), // [estimate] small lift-off pop when attached from the ground
  attachVerticalBoost: u(200), // this legend's override (base value 0)
  pullDelay: 0.2,

  // Pull
  accel: u(1500),
  rampMin: u(50),
  rampMax: u(800),
  rampTime: 1.5,
  decel: u(425),
  dontFightGravity: true,
  letGravityHelpCos: 0.8,
  gravityFracMin: 0.25,
  gravityFracMax: 0.7,
  pushUnderGravity: 2,
  lift: u(25),
  airSpeedMax: u(420),
  airAccel: u(650),

  // Jump on the rope: it never lets go (crouch, fire or the tactical key do).
  /**
   * A jump this soon after the hook bit on the ground is a full jump on top of the attach pop
   * [estimate]. Wide enough for a press that waits to feel the yank first.
   */
  groundJumpWindow: 0.5,
  /** Later, the one jump left in the air: this much up, never past the max [datamined, meaning estimate]. */
  jumpVerticalBoost: u(200),
  jumpVerticalMaxSpeed: u(200),

  // Release
  detachLengthMin: u(33),
  detachLengthMax: u(50),
  impactVerticalBoost: u(300),
  impactVerticalMaxSpeed: u(300),
  lowSpeed: u(250),
  lowSpeedAirTime: 1.5,
  lowSpeedWallTime: 1.2,
  lowSpeedGroundTime: 0.7,
  awaySpeed: u(500),
  detachSpeedLoss: u(300),
  detachSpeedLossMin: u(460),
  swingReleaseAngleDeg: 90,
  reactivateDebounce: 0.5,
  /** Safety cap: the reference game tracks a grapple for 5 s at most. */
  maxDuration: 5,

  // Camera
  rollMaxDeg: 20,
  rollViewAngleMaxDeg: 65,
  rollDistanceMax: u(150),

  // Rope prototype (model 'rope')
  ropeReelMin: u(50),
  ropeReelMax: u(800),
  ropeReelTime: 1.5,

  // Cooldown
  cooldownMode: 'charges' as GrappleCooldownMode,
  charges: 2,
  chargeTime: 20,
  /** Distance mode: clamp(10 + 30 * (d - 300) / 4200, 10, 30) s over the 2D path length d in u. */
  distanceMinCooldown: 10,
  distanceMaxCooldown: 30,
  /** Seconds added over the distanceMin..distanceMax span (before the clamp). */
  distanceCooldownGain: 30,
  distanceMin: u(300),
  distanceMax: u(4500),
  distanceTrackSpeed: u(500),
  distanceTrackMaxTime: 5,
};

export type GrappleParams = typeof GRAPPLE;
