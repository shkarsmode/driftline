import { Vector3 } from 'three';
import { clipVelocity, DEG, yawForward, yawRight } from '../../core/math';
import type { ColliderInfo, PhysicsWorld } from '../physics';
import { Hull, makeHit, SKIN } from './hull';
import { DEFAULT_MOVE, type MoveParams } from './params';

/**
 * Character movement.
 *
 * A kinematic controller built the way the reference game's engine family does it:
 * clip-plane collide-and-slide with step up and stay-on-ground, then the momentum layer on
 * top: linear pose acceleration with a slow sprint wind-up, a slide that is a one-time boost
 * on a 2 s cooldown with slope gravity, slide jumps, lurch on new key presses (which is what
 * makes tap-strafing possible), wall climb and wall kick, mantle and the superglide timing,
 * and hooks for the grapple and zipline.
 *
 * The same class drives the player and every bot. It never touches the DOM or renderer, so
 * the headless tests run exactly the code the game runs.
 */

export type MoveState = 'ground' | 'slide' | 'air' | 'mantle' | 'climb' | 'zipline' | 'knocked' | 'skydive';

export interface MoveCmd {
  fwd: number;
  side: number;
  yaw: number;
  pitch: number;
  jump: boolean;
  jumpHeld: boolean;
  crouch: boolean;
  crouchPressed: boolean;
  sprint: boolean;
  use: boolean;
}

export function emptyCmd(): MoveCmd {
  return {
    fwd: 0,
    side: 0,
    yaw: 0,
    pitch: 0,
    jump: false,
    jumpHeld: false,
    crouch: false,
    crouchPressed: false,
    sprint: false,
    use: false,
  };
}

export type MoveEvent =
  | { type: 'jump'; fromSlide: boolean; height: number }
  | { type: 'land'; impact: number; hard: number; surface: string }
  | { type: 'slideStart'; boosted: boolean; speed: number }
  | { type: 'slideEnd' }
  | { type: 'mantle'; height: number }
  | { type: 'climb' }
  | { type: 'wallKick' }
  | { type: 'superglide'; speed: number }
  | { type: 'footstep'; surface: string; speed: number }
  | { type: 'lurch'; delta: number };

/** Takes over movement completely for a while (zipline riding). */
export interface ExternalControl {
  readonly kind: MoveState;
  tick(m: Mover, cmd: MoveCmd, dt: number): void;
}

/** Force providers (grapple) acting on velocity during normal physics. */
export interface MoveHook {
  preIntegrate?(m: Mover, cmd: MoveCmd, dt: number): void;
  postIntegrate?(m: Mover, cmd: MoveCmd, dt: number): void;
}

interface MantleRun {
  from: Vector3;
  to: Vector3;
  t: number;
  duration: number;
  riseFrac: number;
  fwd: Vector3;
  height: number;
}

const UP = new Vector3(0, 1, 0);
const DOWN = new Vector3(0, -1, 0);

export class Mover {
  readonly hull: Hull;
  readonly pos = new Vector3();
  readonly vel = new Vector3();
  readonly prevPos = new Vector3();
  state: MoveState = 'air';
  crouched = false;
  onGround = false;
  readonly groundNormal = new Vector3(0, 1, 0);
  groundInfo: ColliderInfo | null = null;
  t = 0;
  tickIndex = 0;
  peakY = 0;
  leftGroundAt = -10;
  lastJumpAt = -10;
  lastLandAt = -10;
  private jumpedSinceGround = false;
  slideBoostReadyAt = 0;
  slideTime = 0;
  climbUsed = false;
  readonly climbNormal = new Vector3();
  private climbStartY = 0;
  private climbClimbed = 0;
  private climbSpeed = 0;
  private lastMantleAt = -10;
  /** Hard landing: remaining time and strength. */
  landStunTime = 0;
  landStunStrength = 0;
  /** Pose multiplier: 1 with a weapon out, holsterScale when holstered. */
  poseScale = 1;
  /** Other speed multipliers: ADS, healing, abilities. */
  speedScale = 1;
  /** Multiplier on gravity this tick (grapple sets it). */
  gravityScale = 1;
  sprintBlocked = false;
  sprinting = false;
  /** Lurch disabled until next landing (after a superglide). */
  lurchSuppressed = false;
  eyeHeight: number;
  prevEyeHeight: number;
  events: MoveEvent[] = [];
  hooks: MoveHook[] = [];
  control: ExternalControl | null = null;
  frictionScale = 1;
  /** Touched a steep surface (wall) during this tick's move, and its normal. */
  wallContact = false;
  readonly wallNormal = new Vector3();
  /** Set by abilities for one tick to forbid starting a wall climb. */
  climbBlocked = false;
  /** Set by abilities for one tick to forbid starting a mantle (a grapple pull pops over ledges itself). */
  mantleBlocked = false;
  private prevKeys = 0;
  private stepAccum = 0;
  private mantleRun: MantleRun | null = null;
  private mantleJumpTick = -10;
  private readonly mantleFwd = new Vector3();

  private readonly hit = makeHit();
  private readonly hit2 = makeHit();
  private readonly v1 = new Vector3();
  private readonly v2 = new Vector3();
  private readonly v3 = new Vector3();
  private readonly wishDir = new Vector3();
  private wishMag = 0;
  private readonly planes = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  private readonly original = new Vector3();
  private readonly primal = new Vector3();
  private readonly startPos = new Vector3();
  private readonly startVel = new Vector3();
  private readonly downPos = new Vector3();
  private readonly downVel = new Vector3();

  constructor(
    readonly phys: PhysicsWorld,
    readonly p: MoveParams = { ...DEFAULT_MOVE },
  ) {
    this.hull = new Hull(phys, p.radius);
    this.eyeHeight = p.eyeStand;
    this.prevEyeHeight = p.eyeStand;
  }

  height() {
    return this.crouched ? this.p.crouchHeight : this.p.standHeight;
  }
  hSpeed() {
    return Math.hypot(this.vel.x, this.vel.z);
  }
  jumpSpeed(height = this.p.jumpHeight) {
    return Math.sqrt(2 * this.p.gravity * height);
  }
  /** Current hard-landing speed multiplier. */
  landScale() {
    if (this.landStunTime <= 0) return 1;
    const p = this.p;
    const k = this.landStunTime / p.hardLandDuration;
    return 1 - this.landStunStrength * (1 - p.hardLandMinScale) * k * k;
  }

  teleport(pos: Vector3) {
    this.pos.copy(pos);
    this.prevPos.copy(pos);
    this.vel.set(0, 0, 0);
    this.state = 'air';
    this.onGround = false;
    this.control = null;
    this.mantleRun = null;
    this.landStunTime = 0;
    this.peakY = pos.y;
  }

  /** Called by abilities that should not end in a hard landing (grapple, zipline). */
  resetFall() {
    this.peakY = this.pos.y;
  }

  // ------------------------------------------------------------------ tick

  tick(cmd: MoveCmd, dt: number) {
    this.events.length = 0;
    this.prevPos.copy(this.pos);
    this.prevEyeHeight = this.eyeHeight;
    this.t += dt;
    this.tickIndex++;
    this.gravityScale = 1;
    this.frictionScale = 1;
    this.wallContact = false;
    this.climbBlocked = false;
    this.mantleBlocked = false;
    if (this.landStunTime > 0) this.landStunTime = Math.max(0, this.landStunTime - dt);

    if (this.control) {
      // Riding a line is not running: the gun stays up.
      this.sprinting = false;
      this.control.tick(this, cmd, dt);
      if (this.control) this.state = this.control.kind;
    } else if (this.state === 'mantle') {
      this.tickMantle(cmd, dt);
    } else if (this.state === 'climb') {
      this.tickClimb(cmd, dt);
    } else {
      this.hull.depenetrate(this.pos, this.height());
      this.tickPhysics(cmd, dt);
    }
    this.prevKeys = keyMask(cmd);
    this.updateEye(dt);
  }

  private tickPhysics(cmd: MoveCmd, dt: number) {
    const p = this.p;
    this.updateCrouch(cmd);
    this.categorize(cmd, dt);
    this.computeWish(cmd);
    // Sprint is a running pose, worked out on the ground. A slide ends it (startSlide), and in
    // the air the trigger or the sights do, so the gun comes up mid-jump.
    if (!this.onGround && this.sprintBlocked) this.sprinting = false;

    // Superglide: crouch shortly after (not with) a jump out of the end of a mantle. The window
    // is simulation time, so it does not shrink at high frame rates (RESEARCH 7.4).
    const sinceMantleJump = this.tickIndex - this.mantleJumpTick;
    if (cmd.crouchPressed && sinceMantleJump >= 1 && sinceMantleJump * dt <= p.superglideCrouchWindow + 1e-6 && !this.onGround)
      this.doSuperglide(cmd);

    if (cmd.jump && this.canJump()) this.doJump(cmd);

    for (const h of this.hooks) h.preIntegrate?.(this, cmd, dt);

    if (this.onGround) {
      if (this.state === 'slide') this.slidePhysics(cmd, dt);
      else this.groundPhysics(cmd, dt);
    } else {
      this.vel.y -= p.gravity * this.gravityScale * dt * 0.5;
      this.airPhysics(cmd, dt);
    }

    const wasGround = this.onGround;
    if (this.onGround) this.groundMove(dt);
    else this.slideMove(dt, false);

    if (!wasGround) this.vel.y -= p.gravity * this.gravityScale * dt * 0.5;
    this.categorize(cmd, dt);

    for (const h of this.hooks) h.postIntegrate?.(this, cmd, dt);

    if (!this.onGround) {
      if (this.pos.y > this.peakY) this.peakY = this.pos.y;
      if (this.state === 'air' && !this.control) this.tryWallActions(cmd);
    } else {
      this.footsteps(dt);
    }
  }

  // ------------------------------------------------------------------ input helpers

  private computeWish(cmd: MoveCmd) {
    const f = yawForward(cmd.yaw, this.v1);
    const r = yawRight(cmd.yaw, this.v2);
    this.wishDir.set(0, 0, 0).addScaledVector(f, cmd.fwd).addScaledVector(r, cmd.side);
    const len = this.wishDir.length();
    this.wishMag = Math.min(1, len);
    if (len > 1e-6) this.wishDir.divideScalar(len);
  }

  /** Pose target speed for the current input and stance (no slide). */
  targetSpeed(cmd: MoveCmd): number {
    const p = this.p;
    const fwd = yawForward(cmd.yaw, this.v3);
    const angle = this.wishMag > 0 ? Math.acos(Math.max(-1, Math.min(1, fwd.dot(this.wishDir)))) : Math.PI;
    // Sprint is blocked for the first 70% of the slowdown, scaled by its strength, so a soft
    // landing never blocks sprint longer than a full one (RESEARCH 7.4).
    const landNoSprint =
      p.hardLandDuration - this.landStunTime < p.hardLandDuration * p.hardLandNoSprintFrac * this.landStunStrength;
    this.sprinting =
      !this.crouched && cmd.sprint && cmd.fwd > 0 && angle <= p.sprintMaxAngleDeg * DEG && !this.sprintBlocked && !landNoSprint;
    let s = this.crouched ? p.crouchSpeed : this.sprinting ? p.sprintSpeed : p.walkSpeed;
    s *= this.poseScale * this.speedScale * this.landScale();
    return s;
  }

  private wishOnGround(out: Vector3): Vector3 {
    out.copy(this.wishDir);
    if (this.onGround) {
      const n = this.groundNormal;
      out.addScaledVector(n, -out.dot(n));
      const l = out.length();
      if (l > 1e-6) out.divideScalar(l);
    }
    return out;
  }

  private canJump(): boolean {
    if (this.state === 'knocked') return false;
    if (this.onGround) return true;
    // Coyote time after running off an edge (not after a jump).
    return this.state === 'air' && !this.jumpedSinceGround && this.t - this.leftGroundAt <= this.p.jumpGrace && this.vel.y <= 0.5;
  }

  // ------------------------------------------------------------------ ground

  /**
   * Linear pose acceleration: separate rates below lowSpeed, up to walk speed and up to
   * sprint speed (the slow sprint wind-up), and a hard deceleration. Velocity across the
   * wish direction is removed at the deceleration rate, which keeps turns responsive.
   */
  private groundPhysics(cmd: MoveCmd, dt: number) {
    const p = this.p;
    const speed = this.vel.length();
    if (this.state !== 'knocked' && cmd.crouchPressed && speed >= p.slideStartSpeed) {
      this.startSlide();
      this.slidePhysics(cmd, dt);
      return;
    }
    if (this.state !== 'knocked') this.state = 'ground';
    const target = (this.state === 'knocked' ? p.crouchSpeed * 0.55 : this.targetSpeed(cmd)) * this.wishMag;
    const decel = p.decel * this.frictionScale * dt;
    if (target <= 1e-4) {
      if (speed > 1e-6) this.vel.multiplyScalar(Math.max(0, speed - decel) / speed);
      return;
    }
    const dir = this.wishOnGround(this.v1);
    let vPar = this.vel.dot(dir);
    const perp = this.v2.copy(this.vel).addScaledVector(dir, -vPar);
    const perpLen = perp.length();
    if (perpLen > 1e-6) perp.multiplyScalar(Math.max(0, perpLen - decel) / perpLen);
    if (vPar < target) {
      const s = this.poseScale;
      const rate = this.crouched
        ? p.crouchAccel
        : vPar < p.lowSpeed * s
          ? p.lowAccel
          : vPar < p.walkSpeed * s * this.speedScale
            ? p.walkAccel
            : p.sprintAccel;
      vPar = Math.min(target, vPar + rate * dt);
    } else {
      vPar = Math.max(target, vPar - decel);
    }
    this.vel.copy(perp).addScaledVector(dir, vPar);
  }

  private startSlide() {
    const p = this.p;
    this.state = 'slide';
    this.crouched = true;
    // The gun comes up out of the sprint pose: sliding is a firing stance.
    this.sprinting = false;
    this.slideTime = 0;
    let boosted = false;
    const speed = this.vel.length();
    if (this.t >= this.slideBoostReadyAt && speed < p.slideBoostCap) {
      const ns = Math.min(speed + p.slideBoost, p.slideBoostCap);
      if (speed > 1e-4) this.vel.multiplyScalar(ns / speed);
      this.slideBoostReadyAt = this.t + p.slideBoostCooldown;
      boosted = true;
    }
    this.events.push({ type: 'slideStart', boosted, speed: this.vel.length() });
  }

  private slidePhysics(cmd: MoveCmd, dt: number) {
    const p = this.p;
    this.slideTime += dt;
    const n = this.groundNormal;
    // Gravity along the slope.
    const g = p.gravity * p.slideGravityScale;
    const gt = this.v1.set(n.x * n.y * g, -g + n.y * n.y * g, n.z * n.y * g);
    this.vel.addScaledVector(gt, dt);
    // Linear kinetic friction; harder when the player pulls back.
    const speed = this.vel.length();
    if (speed > 1e-5) {
      const rate = cmd.fwd < 0 ? p.slideWantStopDecel : p.slideDecel;
      const ns = Math.max(0, speed - rate * this.frictionScale * dt);
      this.vel.multiplyScalar(ns / speed);
    }
    // Weak steering: rotate toward the input without adding speed.
    const s1 = this.vel.length();
    if (this.wishMag > 0 && s1 > 1e-3) {
      const wish = this.wishOnGround(this.v2);
      const vdir = this.v3.copy(this.vel).divideScalar(s1);
      const lateral = wish.addScaledVector(vdir, -wish.dot(vdir));
      const ll = lateral.length();
      if (ll > 1e-4) {
        this.vel.addScaledVector(lateral, (p.slideAccel * dt) / ll);
        this.vel.setLength(s1);
      }
    }
    if (s1 > p.slideMaxSpeed) this.vel.setLength(p.slideMaxSpeed);

    const accelerating = gt.length() > p.slideDecel && gt.dot(this.vel) > 0;
    if (!cmd.crouch) {
      // Standing up out of a slide clamps speed, then pose deceleration takes over.
      const s = this.vel.length();
      if (s > p.slideStandMaxSpeed) this.vel.setLength(p.slideStandMaxSpeed);
      this.events.push({ type: 'slideEnd' });
      this.state = 'ground';
    } else if (this.vel.length() < p.slideEndSpeed && !accelerating) {
      this.events.push({ type: 'slideEnd' });
      this.state = 'ground';
    }
  }

  private doJump(cmd: MoveCmd) {
    const p = this.p;
    const fromSlide = this.state === 'slide';
    // Jump fatigue: re-jumping very quickly gives a lower jump.
    const since = this.t - this.lastJumpAt;
    const k = Math.min(1, Math.max(0, (since - p.jumpFatigueMin) / (p.jumpFatigueMax - p.jumpFatigueMin)));
    const frac = p.jumpFatigueFrac + (1 - p.jumpFatigueFrac) * k;
    const height = (fromSlide ? p.slideJumpHeight : p.jumpHeight) * frac;
    if (fromSlide) {
      // Speed that came from the slide boost is capped; extra speed (slopes, grapple) carries.
      const hs = this.hSpeed();
      const cap = hs <= p.slideBoostCap ? Math.min(hs, p.slideJumpMaxSpeed) : hs - (p.slideBoostCap - p.slideJumpMaxSpeed);
      if (hs > 1e-4) {
        this.vel.x *= cap / hs;
        this.vel.z *= cap / hs;
      }
    }
    this.vel.y = Math.max(this.vel.y, 0) + this.jumpSpeed(height);
    if (this.crouched && !cmd.crouch) this.tryStand();
    this.onGround = false;
    this.state = 'air';
    this.lastJumpAt = this.t;
    this.leftGroundAt = this.t;
    this.jumpedSinceGround = true;
    this.peakY = this.pos.y;
    this.climbUsed = false;
    this.events.push({ type: 'jump', fromSlide, height });
  }

  private doSuperglide(cmd: MoveCmd) {
    const p = this.p;
    const f = yawForward(cmd.yaw, this.v1);
    const hs = Math.max(this.hSpeed(), p.superglideSpeed);
    this.vel.x = f.x * hs;
    this.vel.z = f.z * hs;
    this.mantleJumpTick = -10;
    this.lurchSuppressed = true;
    this.events.push({ type: 'superglide', speed: hs });
  }

  // ------------------------------------------------------------------ air

  private airPhysics(cmd: MoveCmd, dt: number) {
    const p = this.p;
    // Lurch: every newly pressed direction key early in a jump pulls momentum toward it.
    const keys = keyMask(cmd);
    const newKeys = keys & ~this.prevKeys;
    const sinceJump = this.t - this.lastJumpAt;
    if (newKeys && this.wishMag > 0 && sinceJump <= p.lurchFadeTime && !this.lurchSuppressed) this.applyLurch(sinceJump);
    if (this.wishMag <= 0) return;
    const cap = p.airSpeedCap * this.wishMag;
    const cur = this.vel.dot(this.wishDir);
    const add = cap - cur;
    if (add <= 0) return;
    this.vel.addScaledVector(this.wishDir, Math.min(p.airAccel * dt, add));
  }

  private applyLurch(sinceJump: number) {
    const p = this.p;
    const hs = this.hSpeed();
    if (hs < 0.25 || hs > p.lurchCutoffSpeed) return;
    const fade = sinceJump <= p.lurchFullTime ? 1 : 1 - (sinceJump - p.lurchFullTime) / (p.lurchFadeTime - p.lurchFullTime);
    const s = p.lurchStrength * Math.max(0, fade);
    const dx = (this.wishDir.x * hs - this.vel.x) * s;
    const dz = (this.wishDir.z * hs - this.vel.z) * s;
    const dl = Math.hypot(dx, dz);
    if (dl < 1e-4) return;
    const maxDelta = p.lurchMaxFrac * p.sprintSpeed * this.poseScale;
    const k = dl > maxDelta ? maxDelta / dl : 1;
    this.vel.x += dx * k;
    this.vel.z += dz * k;
    this.events.push({ type: 'lurch', delta: dl * k });
  }

  // ------------------------------------------------------------------ crouch

  private tryStand(): boolean {
    const p = this.p;
    if (!this.crouched) return true;
    if (this.onGround) {
      if (!this.hull.overlaps(this.pos, p.standHeight)) {
        this.crouched = false;
        return true;
      }
      return false;
    }
    const dh = p.standHeight - p.crouchHeight;
    this.v1.copy(this.pos);
    this.v1.y -= dh;
    if (!this.hull.overlaps(this.v1, p.standHeight)) {
      this.pos.y -= dh;
      this.prevPos.y -= dh;
      this.eyeHeight += dh;
      this.prevEyeHeight += dh;
      this.crouched = false;
      return true;
    }
    if (!this.hull.overlaps(this.pos, p.standHeight)) {
      this.crouched = false;
      return true;
    }
    return false;
  }

  private updateCrouch(cmd: MoveCmd) {
    const p = this.p;
    const want = cmd.crouch || this.state === 'slide' || this.state === 'knocked';
    if (want && !this.crouched) {
      this.crouched = true;
      if (!this.onGround) {
        // In the air, crouching pulls the legs up: the head stays put.
        const dh = p.standHeight - p.crouchHeight;
        const lift = this.hull.cast(this.pos, p.crouchHeight, UP, dh, this.hit) ? Math.max(0, this.hit.distance - SKIN) : dh;
        this.pos.y += lift;
        this.prevPos.y += lift;
        this.eyeHeight -= lift;
        this.prevEyeHeight -= lift;
      }
    } else if (!want && this.crouched) {
      this.tryStand();
    }
  }

  private updateEye(dt: number) {
    const p = this.p;
    const target = this.crouched ? p.eyeCrouch : p.eyeStand;
    const rate = 3 / Math.max(0.01, p.crouchCameraTime);
    this.eyeHeight += (target - this.eyeHeight) * (1 - Math.exp(-rate * dt));
  }

  // ------------------------------------------------------------------ ground detection

  private categorize(cmd: MoveCmd, dt: number) {
    const p = this.p;
    const wasGround = this.onGround;
    if (this.vel.y > p.groundEscapeSpeed) {
      if (wasGround) this.leaveGround();
      return;
    }
    const hs = this.hSpeed();
    let snap = 0.03;
    if (wasGround) {
      snap = Math.max(0.08, hs * dt * 1.25);
      if (hs < p.sprintSpeed * 1.3) snap = Math.max(snap, p.stepHeight);
    }
    if (this.hull.cast(this.pos, this.height(), DOWN, snap, this.hit) && this.hit.normal.y >= p.minWalkNormal) {
      this.pos.y -= this.hit.distance - SKIN;
      this.groundNormal.copy(this.hit.normal);
      this.groundInfo = this.hit.collider ? this.phys.infoOf(this.hit.collider) : null;
      if (!wasGround) this.land(cmd);
      this.onGround = true;
      const vn = this.vel.dot(this.groundNormal);
      if (vn < 0) this.vel.addScaledVector(this.groundNormal, -vn);
    } else if (wasGround) {
      this.leaveGround();
    } else {
      this.onGround = false;
    }
  }

  private leaveGround() {
    this.onGround = false;
    if (this.state === 'ground' || this.state === 'slide') this.state = 'air';
    this.leftGroundAt = this.t;
    this.peakY = this.pos.y;
  }

  private land(cmd: MoveCmd) {
    const p = this.p;
    const impact = Math.max(0, -this.vel.y);
    const fall = this.peakY - this.pos.y;
    this.lastLandAt = this.t;
    this.climbUsed = false;
    this.jumpedSinceGround = false;
    this.lurchSuppressed = false;
    this.mantleJumpTick = -10;
    this.onGround = true;
    const surface = this.groundInfo?.surface ?? 'concrete';
    let hard = 0;
    if (fall > p.hardLandMin) {
      hard = Math.min(1, (fall - p.hardLandMin) / (p.hardLandMax - p.hardLandMin));
      hard = Math.max(hard, 0.2);
      this.landStunTime = p.hardLandDuration;
      this.landStunStrength = hard;
    }
    this.events.push({ type: 'land', impact, hard, surface });
    if (this.state === 'air') this.state = 'ground';
    // Holding crouch on touchdown turns the landing into a slide.
    const along = this.v1.copy(this.vel);
    along.addScaledVector(this.hit.normal, -along.dot(this.hit.normal));
    if (cmd.crouch && along.length() >= p.slideStartSpeedLanding && this.state !== 'knocked') {
      this.vel.copy(along);
      this.groundNormal.copy(this.hit.normal);
      this.startSlide();
    }
  }

  // ------------------------------------------------------------------ integration

  /**
   * Collide-and-slide (Quake / Source TryPlayerMove). While grounded, walkable surfaces
   * redirect velocity without losing speed; steep ones act as vertical walls.
   * Returns true if a blocking surface was hit.
   */
  slideMove(dt: number, grounded: boolean): boolean {
    const p = this.p;
    const h = this.height();
    let timeLeft = dt;
    let numPlanes = 0;
    let blocked = false;
    this.original.copy(this.vel);
    this.primal.copy(this.vel);
    const dir = this.v1;
    for (let bump = 0; bump < 5; bump++) {
      const speed = this.vel.length();
      if (speed < 1e-6 || timeLeft <= 1e-7) break;
      dir.copy(this.vel).divideScalar(speed);
      const dist = speed * timeLeft;
      if (!this.hull.cast(this.pos, h, dir, dist, this.hit)) {
        this.pos.addScaledVector(this.vel, timeLeft);
        break;
      }
      const travelled = this.hit.distance;
      this.pos.addScaledVector(dir, travelled);
      // Keep a 2x skin gap so sliding parallel to this surface does not register it again.
      this.pos.addScaledVector(this.hit.normal, SKIN);
      timeLeft *= 1 - travelled / dist;
      if (travelled > 1e-4) {
        numPlanes = 0;
        this.original.copy(this.vel);
      }
      const n = this.hit.normal;
      if (grounded && n.y >= p.minWalkNormal) {
        const s = this.vel.length();
        clipVelocity(this.vel, n, 1);
        const l = this.vel.length();
        if (l > 1e-6) this.vel.multiplyScalar(s / l);
        this.original.copy(this.vel);
        continue;
      }
      blocked = true;
      if (Math.abs(n.y) < p.minWalkNormal) {
        this.wallContact = true;
        this.wallNormal.copy(n);
      }
      const pn = this.v2.copy(n);
      if (grounded && pn.y < p.minWalkNormal) {
        pn.y = 0;
        if (pn.lengthSq() < 1e-8) pn.copy(n);
        pn.normalize();
      }
      if (numPlanes >= this.planes.length) {
        this.vel.set(0, 0, 0);
        break;
      }
      this.planes[numPlanes++].copy(pn);
      let found = false;
      for (let i = 0; i < numPlanes; i++) {
        this.v3.copy(this.original);
        clipVelocity(this.v3, this.planes[i], 1);
        let ok = true;
        for (let j = 0; j < numPlanes; j++) {
          if (j !== i && this.v3.dot(this.planes[j]) < 0) {
            ok = false;
            break;
          }
        }
        if (ok) {
          this.vel.copy(this.v3);
          found = true;
          break;
        }
      }
      if (!found) {
        if (numPlanes === 2) {
          const crease = this.v3.crossVectors(this.planes[0], this.planes[1]).normalize();
          this.vel.copy(crease).multiplyScalar(crease.dot(this.vel));
        } else {
          this.vel.set(0, 0, 0);
          break;
        }
      }
      if (this.vel.dot(this.primal) <= 0) {
        this.vel.set(0, 0, 0);
        break;
      }
    }
    return blocked;
  }

  /** Ground movement with step up: try flat, try stepped, keep whichever went further. */
  private groundMove(dt: number) {
    const p = this.p;
    if (this.vel.lengthSq() < 1e-10) return;
    const h = this.height();
    this.startPos.copy(this.pos);
    this.startVel.copy(this.vel);
    const blocked = this.slideMove(dt, true);
    if (!blocked) return;
    this.downPos.copy(this.pos);
    this.downVel.copy(this.vel);

    this.pos.copy(this.startPos);
    const hsStart = Math.hypot(this.startVel.x, this.startVel.z);
    const speed3 = this.startVel.length();
    this.vel.set(this.startVel.x, 0, this.startVel.z);
    if (hsStart > 1e-6) this.vel.multiplyScalar(speed3 / hsStart);
    let up = p.stepHeight;
    if (this.hull.cast(this.pos, h, UP, up, this.hit2)) up = Math.max(0, this.hit2.distance - SKIN);
    this.pos.y += up;
    this.slideMove(dt, false);
    let landed = false;
    if (this.hull.cast(this.pos, h, DOWN, up + 0.02, this.hit2) && this.hit2.normal.y >= p.minWalkNormal) {
      this.pos.y -= this.hit2.distance - SKIN;
      landed = true;
    }
    const dDown = Math.hypot(this.downPos.x - this.startPos.x, this.downPos.z - this.startPos.z);
    const dUp = Math.hypot(this.pos.x - this.startPos.x, this.pos.z - this.startPos.z);
    const rise = this.pos.y - this.startPos.y;
    if (!landed || dUp <= dDown + 1e-4 || rise > p.stepHeight + 0.01) {
      this.pos.copy(this.downPos);
      this.vel.copy(this.downVel);
      return;
    }
    this.groundNormal.copy(this.hit2.normal);
    this.vel.y = 0;
    if (this.state === 'slide' && rise > 0.01) {
      // Sliding up a step costs speed proportional to the step height.
      const s = this.vel.length();
      if (s > 1e-4) this.vel.setLength(Math.max(0, s - rise * p.slideStepLossPerMeter));
    }
  }

  private footsteps(dt: number) {
    if (this.state === 'slide') {
      this.stepAccum = 0;
      return;
    }
    const hs = this.hSpeed();
    if (hs < 0.8) return;
    this.stepAccum += hs * dt;
    const stride = this.sprinting ? 1.9 : this.crouched ? 0.9 : 1.45;
    if (this.stepAccum >= stride) {
      this.stepAccum -= stride;
      this.events.push({ type: 'footstep', surface: this.groundInfo?.surface ?? 'concrete', speed: hs });
    }
  }

  // ------------------------------------------------------------------ climb and mantle

  private tryWallActions(cmd: MoveCmd) {
    const p = this.p;
    if (cmd.fwd <= 0 || this.mantleBlocked) return;
    if (this.t - this.lastMantleAt < p.mantleCooldown) return;
    const fwd = yawForward(cmd.yaw, this.mantleFwd);
    if (!this.hull.cast(this.pos, this.height(), fwd, 0.15, this.hit)) return;
    const n = this.hit.normal;
    if (Math.abs(n.y) > 0.35) return;
    const nh = this.v1.set(n.x, 0, n.z).normalize();
    const facing = -nh.dot(fwd);
    if (facing < Math.cos(p.mantleMaxAngleDeg * DEG)) return;
    const wallDist = this.hit.distance;
    const wallN = this.v2.copy(nh);
    if (this.tryMantle(wallN, wallDist)) return;
    if (!this.climbUsed && !this.climbBlocked && this.vel.y > -3.0) this.startClimb(wallN);
  }

  /** Look for a ledge beyond a wall whose horizontal normal is `wallN`. */
  private tryMantle(wallN: Vector3, wallDist: number): boolean {
    const p = this.p;
    const into = new Vector3(-wallN.x, 0, -wallN.z);
    const probeDist = p.radius + wallDist + 0.12;
    const px = this.pos.x + into.x * probeDist;
    const pz = this.pos.z + into.z * probeDist;
    const top = this.pos.y + p.mantleMaxHeight + 0.05;
    const span = p.mantleMaxHeight + 0.05 - p.mantleMinHeight;
    const r = this.phys.raycast(this.v3.set(px, top, pz), DOWN, span, this.hull.filter);
    if (!r || r.normal.y < p.minWalkNormal) return false;
    const ledgeY = r.point.y;
    const height = ledgeY - this.pos.y;
    if (height < p.mantleMinHeight || height > p.mantleMaxHeight) return false;
    const reach = wallDist + p.radius * 2 + 0.06;
    const to = new Vector3(this.pos.x + into.x * reach, ledgeY + SKIN * 2, this.pos.z + into.z * reach);
    if (this.hull.overlaps(to, p.crouchHeight)) return false;
    const column = new Vector3(this.pos.x, ledgeY + SKIN * 2, this.pos.z);
    if (this.hull.overlaps(column, p.crouchHeight)) return false;
    // Datamined mantle animation lengths by how far the ledge is above the player.
    const duration = height > 1.5 ? 0.7 : height > 1.0 ? 0.6 : height > 0.55 ? 0.5 : 0.35;
    this.mantleRun = { from: this.pos.clone(), to, t: 0, duration, riseFrac: 0.6, fwd: into, height };
    this.crouched = true;
    this.state = 'mantle';
    this.onGround = false;
    this.lastMantleAt = this.t;
    this.events.push({ type: 'mantle', height });
    return true;
  }

  private tickMantle(cmd: MoveCmd, dt: number) {
    const m = this.mantleRun;
    const p = this.p;
    if (!m) {
      this.state = 'air';
      return;
    }
    m.t += dt;
    const k = Math.min(1, m.t / m.duration);
    const ease = (x: number) => 1 - (1 - x) * (1 - x);
    if (k < m.riseFrac) {
      const a = ease(k / m.riseFrac);
      this.pos.set(m.from.x, m.from.y + (m.to.y - m.from.y) * a, m.from.z);
    } else {
      const a = ease((k - m.riseFrac) / (1 - m.riseFrac));
      this.pos.set(m.from.x + (m.to.x - m.from.x) * a, m.to.y, m.from.z + (m.to.z - m.from.z) * a);
    }
    this.vel.copy(this.pos).sub(this.prevPos).divideScalar(dt);
    const remaining = m.duration - m.t;
    // Jumping in the last moments of a mantle hops off the ledge; a crouch within
    // superglideCrouchWindow after it turns that hop into a superglide.
    if (cmd.jump && remaining <= p.superglideWindowEnd && k >= m.riseFrac) {
      const f = yawForward(cmd.yaw, this.v1);
      this.mantleRun = null;
      this.pos.y = Math.max(this.pos.y, m.to.y);
      this.vel.set(f.x * p.mantleExitSpeed, this.jumpSpeed(), f.z * p.mantleExitSpeed);
      this.state = 'air';
      this.onGround = false;
      this.mantleJumpTick = this.tickIndex;
      this.lastJumpAt = this.t;
      this.leftGroundAt = this.t;
      this.jumpedSinceGround = true;
      this.peakY = this.pos.y;
      if (!cmd.crouch) this.crouched = !!this.hull.overlaps(this.pos, p.standHeight);
      this.events.push({ type: 'jump', fromSlide: false, height: p.jumpHeight });
      return;
    }
    if (k >= 1) {
      this.mantleRun = null;
      this.state = 'ground';
      this.onGround = true;
      this.groundNormal.set(0, 1, 0);
      this.vel.set(m.fwd.x * p.mantleExitSpeed, 0, m.fwd.z * p.mantleExitSpeed);
      this.lastLandAt = this.t;
      this.jumpedSinceGround = false;
      this.peakY = this.pos.y;
      if (!cmd.crouch) this.tryStand();
    }
  }

  private startClimb(wallN: Vector3) {
    const p = this.p;
    this.state = 'climb';
    this.climbUsed = true;
    this.climbNormal.copy(wallN);
    this.climbStartY = this.pos.y;
    this.climbClimbed = 0;
    this.climbSpeed = Math.max(p.climbSpeedStart, this.vel.y);
    this.vel.x = 0;
    this.vel.z = 0;
    this.events.push({ type: 'climb' });
  }

  private tickClimb(cmd: MoveCmd, dt: number) {
    const p = this.p;
    if (cmd.jump) {
      // Wall kick: push off the wall. Climbing for a moment then jumping is the wall bounce.
      const f = yawForward(cmd.yaw, this.v1);
      this.computeWish(cmd);
      this.vel.set(this.climbNormal.x * p.wallKickOut, p.wallKickUp, this.climbNormal.z * p.wallKickOut);
      if (this.wishMag > 0) this.vel.addScaledVector(this.wishDir, p.wallKickAlong);
      else this.vel.addScaledVector(f, p.wallKickAlong);
      this.state = 'air';
      this.lastJumpAt = this.t;
      this.jumpedSinceGround = true;
      this.events.push({ type: 'wallKick' });
      return;
    }
    if (cmd.fwd <= 0) {
      this.state = 'air';
      this.vel.y = Math.min(this.vel.y, 1.0);
      return;
    }
    // Speed eases from climbSpeedStart to climbSpeedEnd, until climbHeight is gained.
    this.climbSpeed = Math.max(p.climbSpeedEnd, this.climbSpeed - p.climbDecel * dt);
    const r = yawRight(cmd.yaw, this.v1);
    const side = cmd.side * p.climbSideSpeed;
    this.vel.set(-this.climbNormal.x * 0.8 + r.x * side, this.climbSpeed, -this.climbNormal.z * 0.8 + r.z * side);
    const y0 = this.pos.y;
    this.slideMove(dt, false);
    this.climbClimbed += Math.max(0, this.pos.y - y0);
    if (this.pos.y - y0 < this.climbSpeed * dt * 0.3) {
      this.state = 'air';
      return;
    }
    const into = this.v2.copy(this.climbNormal).negate();
    const onWall = this.hull.cast(this.pos, this.height(), into, 0.12, this.hit);
    if (onWall) {
      if (this.tryMantle(this.climbNormal, this.hit.distance)) return;
    } else if (this.tryMantle(this.climbNormal, 0.06)) {
      return;
    }
    if (this.climbClimbed >= p.climbHeight || !onWall) {
      // The climb runs out with a final hop; a ledge in reach is mantled on the way up.
      this.vel.set(0, this.jumpSpeed(p.climbFinalHop), 0);
      this.state = 'air';
      this.climbStartY = this.pos.y;
    }
  }
}

function keyMask(cmd: MoveCmd): number {
  return (cmd.fwd > 0 ? 1 : 0) | (cmd.fwd < 0 ? 2 : 0) | (cmd.side > 0 ? 4 : 0) | (cmd.side < 0 ? 8 : 0);
}
