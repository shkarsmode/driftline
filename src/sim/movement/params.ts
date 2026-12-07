/**
 * Movement tuning in meters and seconds.
 *
 * Values follow the datamined player settings of the reference game (see docs/RESEARCH.md),
 * converted with 1 unit = 1 inch = 0.0254 m. `u(x)` marks a value that was read in units.
 * Where the data has no key, the value is a documented estimate tuned by feel.
 */
export interface MoveParams {
  // Hull
  radius: number;
  standHeight: number;
  crouchHeight: number;
  eyeStand: number;
  eyeCrouch: number;
  crouchCameraTime: number;
  stepHeight: number;
  minWalkNormal: number;

  // Gravity and jump
  gravity: number;
  jumpHeight: number;
  slideJumpHeight: number;
  /** Coyote time: you can still jump this long after running off a ledge. */
  jumpGrace: number;
  /** Jump fatigue: height fraction for an immediate re-jump, recovering over the window. */
  jumpFatigueFrac: number;
  jumpFatigueMin: number;
  jumpFatigueMax: number;
  groundEscapeSpeed: number;

  // Ground (weapon-drawn pose speeds; holstering multiplies by holsterScale)
  walkSpeed: number;
  sprintSpeed: number;
  crouchSpeed: number;
  holsterScale: number;
  lowSpeed: number;
  lowAccel: number;
  walkAccel: number;
  sprintAccel: number;
  crouchAccel: number;
  decel: number;
  sprintMaxAngleDeg: number;

  // Air
  airSpeedCap: number;
  airAccel: number;
  lurchFullTime: number;
  lurchFadeTime: number;
  lurchStrength: number;
  /** Max velocity change per lurch, as a fraction of sprint speed. */
  lurchMaxFrac: number;
  lurchCutoffSpeed: number;

  // Slide
  slideStartSpeed: number;
  slideStartSpeedLanding: number;
  slideBoost: number;
  slideBoostCap: number;
  slideBoostCooldown: number;
  slideDecel: number;
  slideWantStopDecel: number;
  slideAccel: number;
  slideSteerSpeed: number;
  slideGravityScale: number;
  slideEndSpeed: number;
  slideStandMaxSpeed: number;
  slideJumpMaxSpeed: number;
  slideMaxSpeed: number;
  slideStepLossPerMeter: number;
  slipSpeed: number;

  // Landing
  hardLandMin: number;
  hardLandMax: number;
  hardLandDuration: number;
  hardLandMinScale: number;
  hardLandNoSprintFrac: number;

  // Mantle and climb
  mantleMinHeight: number;
  mantleMaxHeight: number;
  mantleCooldown: number;
  mantleExitSpeed: number;
  mantleMaxAngleDeg: number;
  superglideWindowEnd: number;
  /** Crouch must follow the mantle jump within this much simulation time (not one frame). */
  superglideCrouchWindow: number;
  superglideSpeed: number;
  climbSpeedStart: number;
  climbSpeedEnd: number;
  climbDecel: number;
  climbHeight: number;
  climbFinalHop: number;
  climbSideSpeed: number;
  wallKickUp: number;
  wallKickOut: number;
  wallKickAlong: number;
}

const u = (units: number) => units * 0.0254;

export const DEFAULT_MOVE: MoveParams = {
  radius: u(16),
  standHeight: u(72),
  crouchHeight: u(47),
  eyeStand: u(60),
  eyeCrouch: u(32),
  crouchCameraTime: 0.2,
  stepHeight: u(22),
  minWalkNormal: 0.7,

  gravity: u(750),
  jumpHeight: u(56),
  slideJumpHeight: u(50),
  jumpGrace: 0.2,
  jumpFatigueFrac: 0.3,
  jumpFatigueMin: 0.15,
  jumpFatigueMax: 0.75,
  groundEscapeSpeed: u(140),

  walkSpeed: u(173.5),
  sprintSpeed: u(260),
  crouchSpeed: u(80),
  holsterScale: 1.15,
  lowSpeed: u(120),
  lowAccel: u(2500),
  walkAccel: u(450),
  sprintAccel: u(100),
  crouchAccel: u(2500),
  decel: u(1250),
  sprintMaxAngleDeg: 50,

  airSpeedCap: u(60),
  airAccel: u(500),
  lurchFullTime: 0.2,
  lurchFadeTime: 0.5,
  lurchStrength: 0.7,
  lurchMaxFrac: 0.7,
  lurchCutoffSpeed: u(1100),

  slideStartSpeed: u(200),
  slideStartSpeedLanding: u(90),
  slideBoost: u(150),
  slideBoostCap: u(400),
  slideBoostCooldown: 2.0,
  slideDecel: u(100),
  slideWantStopDecel: u(400),
  slideAccel: u(50),
  slideSteerSpeed: u(120), // [estimate] not in the research and unused by mover.ts; steering is slideAccel
  slideGravityScale: 1,
  slideEndSpeed: u(125),
  slideStandMaxSpeed: u(350),
  slideJumpMaxSpeed: u(350),
  slideMaxSpeed: 40, // [estimate] safety clamp, not from research (no slide cap in the data)
  slideStepLossPerMeter: 10,
  slipSpeed: u(150),

  hardLandMin: u(300),
  hardLandMax: u(800),
  hardLandDuration: 1.0,
  hardLandMinScale: 0.25, // [estimate] softened from the datamined 0.0 for a browser game
  hardLandNoSprintFrac: 0.7,

  mantleMinHeight: 0.3,
  mantleMaxHeight: u(80),
  mantleCooldown: 0.25,
  mantleExitSpeed: u(260),
  mantleMaxAngleDeg: 50,
  superglideWindowEnd: 0.15,
  // [estimate] the one-frame window of a 60 FPS player (RESEARCH 2.9, 7.4): 16.7 ms = two ticks.
  superglideCrouchWindow: 1 / 60,
  superglideSpeed: u(400),
  climbSpeedStart: u(200),
  climbSpeedEnd: u(50),
  climbDecel: u(300),
  climbHeight: u(100),
  climbFinalHop: u(28),
  climbSideSpeed: u(100),
  wallKickUp: u(240),
  wallKickOut: u(188),
  wallKickAlong: u(75),
};
