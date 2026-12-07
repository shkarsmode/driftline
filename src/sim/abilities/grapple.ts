import { Vector3 } from 'three';
import { DEG, saturate, yawForward, yawRight } from '../../core/math';
import { G_DYNAMIC, G_NOGRAPPLE, G_WORLD, groups, type PhysicsWorld } from '../physics';
import type { MoveCmd, MoveHook, Mover } from '../movement/mover';
import { makeHit } from '../movement/hull';
import { Charges } from './charges';
import { GRAPPLE, type GrappleParams } from './grappleParams';

export type GrappleState = 'idle' | 'firing' | 'attached' | 'retracting';
export type ReleaseReason = 'arrive' | 'cancel' | 'lowSpeed' | 'away' | 'swing' | 'timeout' | 'blocked';

export type GrappleEvent =
  | { type: 'fire' }
  | { type: 'attach'; point: Vector3; distance: number }
  | { type: 'miss' }
  | { type: 'denied' }
  | { type: 'release'; reason: ReleaseReason; speed: number }
  | { type: 'retracted' };

/** Grapple hits level geometry and props, never surfaces flagged as not grappleable. */
const HOOK_FILTER = groups(0xffff, G_WORLD | G_DYNAMIC | G_NOGRAPPLE);

/**
 * Grappling hook.
 *
 * The hook is a fast projectile (about 51 m/s) with a 21.6 m range. On attach the player keeps
 * all horizontal and 40% of vertical velocity, gets an impulse toward the anchor and an
 * upward boost, then after 0.2 s is pulled toward a point just above the anchor: acceleration
 * is high (38 m/s^2) but the speed toward the anchor is capped by a limit that ramps from
 * 1.3 to 20.3 m/s over 1.5 s, while sideways velocity bleeds off and gravity is partly on.
 * That speed-limited pull (not a spring) is what makes short grapples snappy and long ones a
 * building yank. Release rules decide how momentum carries out of it. Jumping does not let go:
 * a jump as the hook bites on a ground grapple lifts the player off the friction and the yank
 * throws them far; crouch, fire or the tactical key let go.
 *
 * A second model, 'rope', is a reeling pendulum kept for comparison in the lab.
 * Runs inside Mover.tick as a MoveHook, so it is frame-rate independent like everything else.
 */
export class Grapple implements MoveHook {
  state: GrappleState = 'idle';
  readonly hookPos = new Vector3();
  readonly prevHookPos = new Vector3();
  readonly hookDir = new Vector3();
  readonly anchor = new Vector3();
  readonly anchorNormal = new Vector3();
  hookTravel = 0;
  attachedAt = -10;
  firedAt = -10;
  charges: Charges;
  readonly events: GrappleEvent[] = [];
  /** Suggested camera roll in degrees (cosmetic). */
  roll = 0;
  /** Distance from the hull center to the pull target, while attached. */
  distance = 0;
  lastRelease: ReleaseReason | null = null;

  private lowSpeedTime = 0;
  private readonly attachRope = new Vector3();
  private ropeLength = 0;
  private tracking = false;
  private trackDist = 0;
  private trackStart = 0;
  private readonly trackLast = new Vector3();
  private readonly target = new Vector3();
  private readonly center = new Vector3();
  private readonly dir = new Vector3();
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  /** The one jump a grapple allows has been used. */
  private jumped = false;
  /** The hook bit while the player stood on the ground. */
  private groundAttach = false;

  constructor(
    readonly phys: PhysicsWorld,
    readonly mover: Mover,
    public p: GrappleParams = { ...GRAPPLE },
  ) {
    this.charges = new Charges(p.cooldownMode === 'charges' ? p.charges : 1, p.chargeTime);
    mover.hooks.push(this);
  }

  /** Change tuning at runtime (lab menu). Drops the rope; a cooldown mode change refills. */
  setParams(over: Partial<GrappleParams>) {
    const modeChanged = over.cooldownMode !== undefined && over.cooldownMode !== this.p.cooldownMode;
    this.release('cancel');
    this.p = { ...this.p, ...over };
    if (modeChanged) {
      this.charges = new Charges(this.p.cooldownMode === 'charges' ? this.p.charges : 1, this.p.chargeTime);
      this.tracking = false;
    }
  }

  /** Back to a fresh state with full charges (teleports and respawns). */
  reset(handPos: Vector3) {
    this.state = 'idle';
    this.hookPos.copy(handPos);
    this.prevHookPos.copy(handPos);
    this.charges.refill();
    this.tracking = false;
    this.jumped = false;
    this.lastRelease = null;
    this.events.length = 0;
  }

  /** Seconds since the hook attached (0 when not attached). */
  attachedFor() {
    return this.state === 'attached' ? this.mover.t - this.attachedAt : 0;
  }

  get attached() {
    return this.state === 'attached';
  }

  /** Where the rope ends now: the hook head in flight, the anchor once attached. */
  ropeEnd(out: Vector3) {
    return out.copy(this.state === 'attached' ? this.anchor : this.hookPos);
  }

  /** First grappleable hit along a view ray within range (for the crosshair). */
  probe(eye: Vector3, dir: Vector3): { distance: number; ok: boolean } | null {
    const hit = this.phys.raycast(eye, dir, this.p.maxLength, HOOK_FILTER);
    if (!hit) return null;
    return { distance: hit.distance, ok: hit.info.grapple !== false };
  }

  /**
   * The tactical key. Fires when idle; once attached, a press after the debounce releases.
   * Returns true if a hook was fired.
   */
  activate(eye: Vector3, aimDir: Vector3): boolean {
    const m = this.mover;
    if (this.state === 'attached') {
      if (m.t - this.attachedAt >= this.p.reactivateDebounce) this.release('cancel');
      return false;
    }
    if (this.state !== 'idle') return false;
    if (!this.charges.ready) {
      this.events.push({ type: 'denied' });
      return false;
    }
    this.charges.consume(this.p.cooldownMode === 'charges' ? this.p.chargeTime : 9999);
    this.state = 'firing';
    this.hookPos.copy(eye);
    this.prevHookPos.copy(eye);
    this.hookDir.copy(aimDir).normalize();
    this.hookTravel = 0;
    this.firedAt = m.t;
    this.lastRelease = null;
    this.events.push({ type: 'fire' });
    if (this.p.cooldownMode === 'distance') this.startTracking();
    return true;
  }

  /** Crouch, fire or a stun: drop the rope (or call the hook back). */
  cancel() {
    if (this.state === 'attached') this.release('cancel');
    else if (this.state === 'firing') this.state = 'retracting';
  }

  // ------------------------------------------------------------------ per tick

  /** Hook flight, retraction, cooldowns. Call once per tick after Mover.tick. */
  tick(dt: number, handPos: Vector3) {
    const p = this.p;
    this.prevHookPos.copy(this.hookPos);
    this.charges.tick(dt);
    if (this.tracking) this.track();

    if (this.state === 'firing') {
      const remaining = p.maxLength - this.hookTravel;
      const step = Math.min(p.hookSpeed * dt, remaining);
      const hit = this.phys.raycast(this.hookPos, this.hookDir, step, HOOK_FILTER);
      if (hit) {
        this.hookPos.copy(hit.point);
        if (hit.info.grapple === false) {
          this.miss();
        } else {
          this.attach(hit.point, hit.normal);
        }
      } else {
        this.hookPos.addScaledVector(this.hookDir, step);
        this.hookTravel += step;
        if (this.hookTravel >= p.maxLength - 1e-4) this.miss();
      }
    } else if (this.state === 'retracting') {
      const to = this.tmp.copy(handPos).sub(this.hookPos);
      const d = to.length();
      const step = p.retractSpeed * dt;
      if (d <= step) {
        this.hookPos.copy(handPos);
        this.state = 'idle';
        this.events.push({ type: 'retracted' });
      } else {
        this.hookPos.addScaledVector(to, step / d);
      }
    } else if (this.state === 'idle') {
      this.hookPos.copy(handPos);
    }
  }

  // ------------------------------------------------------------------ physics (MoveHook)

  preIntegrate(m: Mover, cmd: MoveCmd, dt: number) {
    if (this.state !== 'attached') return;
    const p = this.p;
    m.climbBlocked = true;
    m.mantleBlocked = true;

    if (cmd.jump) this.jumpOnRope(m);

    this.computeDir(m);
    const tA = m.t - this.attachedAt;

    if (p.model === 'pull') {
      if (tA >= p.pullDelay) {
        const ramp = p.rampMin + (p.rampMax - p.rampMin) * saturate(tA / p.rampTime);
        const vt = m.vel.dot(this.dir);
        if (vt < ramp) m.vel.addScaledVector(this.dir, Math.min(p.accel * dt, ramp - vt));
        // Bleed off velocity that does not point at the anchor.
        const vt2 = m.vel.dot(this.dir);
        const perp = this.tmp.copy(m.vel).addScaledVector(this.dir, -Math.max(vt2, 0));
        if (p.dontFightGravity && perp.y < 0 && this.dir.y > -p.letGravityHelpCos) perp.y = 0;
        const pl = perp.length();
        if (pl > 1e-6) m.vel.addScaledVector(perp, -Math.min(1, (p.decel * dt) / pl));
        // Gravity: lighter when pulled upward [estimate on the min/max mapping].
        let g = p.gravityFracMax + (p.gravityFracMin - p.gravityFracMax) * saturate(this.dir.y);
        if (cmd.fwd > 0 && this.lookingUnder(cmd)) g = Math.min(1, g * p.pushUnderGravity);
        m.gravityScale = g;
      }
    } else {
      // Rope prototype: reel in at the same ramped speed, full gravity, constraint after the move.
      // The reel takes up slack at once, so the rope never goes slack and snaps taut later.
      const reel = p.ropeReelMin + (p.ropeReelMax - p.ropeReelMin) * saturate(tA / p.ropeReelTime);
      this.ropeLength = Math.min(this.ropeLength, this.distance);
      if (tA >= p.pullDelay) this.ropeLength = Math.max(p.detachLengthMax, this.ropeLength - reel * dt);
    }

    // Air control while hanging on the rope.
    if (!m.onGround && (cmd.fwd || cmd.side)) {
      const f = yawForward(cmd.yaw, this.tmp);
      const r = yawRight(cmd.yaw, this.tmp2);
      const wish = f.multiplyScalar(cmd.fwd).addScaledVector(r, cmd.side);
      wish.y = 0;
      const wl = wish.length();
      if (wl > 1e-6) {
        wish.divideScalar(wl);
        const cur = m.vel.dot(wish);
        const add = Math.min(p.airAccel * dt, p.airSpeedMax - cur);
        if (add > 0) m.vel.addScaledVector(wish, add);
      }
    }
  }

  postIntegrate(m: Mover, _cmd: MoveCmd, dt: number) {
    if (this.state !== 'attached') return;
    const p = this.p;
    this.computeDir(m);

    if (p.model === 'rope' && this.distance > this.ropeLength) {
      // Pull back onto the rope sphere (through the collision hull) and drop outward speed.
      const excess = this.distance - this.ropeLength;
      const hit = m.hull.cast(m.pos, m.height(), this.dir, excess, this.tmpHit);
      m.pos.addScaledVector(this.dir, hit ? Math.max(0, this.tmpHit.distance - 0.004) : excess);
      const out = -m.vel.dot(this.dir);
      if (out > 0) m.vel.addScaledVector(this.dir, out);
      this.computeDir(m);
    }

    const speed = m.vel.length();
    const tA = m.t - this.attachedAt;

    // Arrival near the anchor: pop up to clear the ledge.
    const arriveDist = p.detachLengthMin + (p.detachLengthMax - p.detachLengthMin) * saturate(speed / p.rampMax);
    if (this.distance <= arriveDist) {
      const vy = m.vel.y;
      if (vy < p.impactVerticalMaxSpeed) m.vel.y = Math.min(vy + p.impactVerticalBoost, p.impactVerticalMaxSpeed);
      this.release('arrive');
      return;
    }
    // Swung more than 90 degrees around the anchor: let go, keep momentum.
    if (this.attachRope.dot(this.dir) < Math.cos(p.swingReleaseAngleDeg * DEG)) {
      this.release('swing');
      return;
    }
    // Moving away from the anchor fast (the rope prototype's constraint already stops that).
    if (p.model === 'pull' && tA > p.pullDelay && -m.vel.dot(this.dir) > p.awaySpeed) {
      this.release('away');
      return;
    }
    // Stuck: slow for too long (shorter on the ground, a bit shorter on walls).
    if (speed < p.lowSpeed && tA > p.pullDelay) {
      this.lowSpeedTime += dt;
      const limit = m.onGround ? p.lowSpeedGroundTime : m.wallContact ? p.lowSpeedWallTime : p.lowSpeedAirTime;
      if (this.lowSpeedTime >= limit) {
        this.release('lowSpeed');
        return;
      }
    } else {
      this.lowSpeedTime = 0;
    }
    if (tA > p.maxDuration) this.release('timeout');
  }

  private readonly tmpHit = makeHit();

  // ------------------------------------------------------------------ helpers

  private attach(point: Vector3, normal: Vector3) {
    const p = this.p;
    const m = this.mover;
    this.state = 'attached';
    this.anchor.copy(point);
    this.anchorNormal.copy(normal);
    this.attachedAt = m.t;
    this.lowSpeedTime = 0;
    this.jumped = false;
    this.groundAttach = m.onGround;
    if (m.state === 'climb') m.state = 'air';
    // Attach impulse.
    m.vel.x *= p.keepHorizontalFrac;
    m.vel.z *= p.keepHorizontalFrac;
    m.vel.y *= p.keepVerticalFrac;
    this.computeDir(m);
    m.vel.addScaledVector(this.dir, p.attachImpulse);
    m.vel.y += p.attachVerticalBoost;
    if (m.onGround) m.vel.y += p.attachImpulseOffGround;
    this.attachRope.copy(this.dir);
    this.ropeLength = this.distance;
    m.resetFall();
    this.events.push({ type: 'attach', point: this.anchor.clone(), distance: this.distance });
  }

  private miss() {
    this.state = 'retracting';
    // A missed hook gives the charge back after a short lockout [estimate].
    if (this.p.cooldownMode === 'charges') {
      this.charges.count = Math.min(this.charges.max, this.charges.count + 1);
      if (this.charges.count >= this.charges.max) this.charges.pending = 0;
    } else {
      this.charges.refill();
      this.tracking = false;
    }
    this.charges.lockout = this.p.missLockout;
    this.events.push({ type: 'miss' });
  }

  /**
   * A jump keeps the rope. Off the ground (the mover has just jumped) or right after the hook
   * bit there, it is a full jump: the attach pop has only just lifted the player, so the jump
   * stacks on it and the pull keeps building speed in the air instead of fighting friction.
   * Later in the air, the one jump left is a small hop.
   */
  private jumpOnRope(m: Mover) {
    const p = this.p;
    if (this.jumped) return;
    this.jumped = true;
    if (m.events.some((e) => e.type === 'jump')) return;
    if (this.groundAttach && m.t - this.attachedAt <= p.groundJumpWindow) {
      m.vel.y = Math.max(m.vel.y, 0) + m.jumpSpeed();
      m.events.push({ type: 'jump', fromSlide: false, height: m.p.jumpHeight });
    } else if (m.vel.y < p.jumpVerticalMaxSpeed) {
      m.vel.y = Math.min(m.vel.y + p.jumpVerticalBoost, p.jumpVerticalMaxSpeed);
    }
  }

  release(reason: ReleaseReason) {
    if (this.state !== 'attached') return;
    const p = this.p;
    const m = this.mover;
    if (reason === 'arrive' || reason === 'away') {
      // Lose some speed on release, never dropping below the floor value. Letting go by hand
      // (crouch, fire, the tactical key) keeps it all: that is how a launch is cut loose.
      const s = m.vel.length();
      if (s > p.detachSpeedLossMin) {
        const ns = Math.max(p.detachSpeedLossMin, s - p.detachSpeedLoss);
        m.vel.multiplyScalar(ns / s);
      }
    }
    this.state = 'retracting';
    this.hookPos.copy(this.anchor);
    this.lastRelease = reason;
    this.roll = 0;
    m.resetFall();
    this.events.push({ type: 'release', reason, speed: m.vel.length() });
  }

  private computeDir(m: Mover) {
    this.center.copy(m.pos);
    this.center.y += m.height() * 0.5;
    this.target.copy(this.anchor);
    this.target.y += this.p.lift;
    this.dir.copy(this.target).sub(this.center);
    this.distance = this.dir.length();
    if (this.distance > 1e-6) this.dir.divideScalar(this.distance);
  }

  /** Looking below the anchor while pushing forward lets gravity swing the player under it. */
  private lookingUnder(cmd: MoveCmd) {
    const anchorPitch = Math.asin(Math.max(-1, Math.min(1, this.dir.y)));
    return cmd.pitch < anchorPitch - 10 * DEG;
  }

  /** Cosmetic camera roll toward the side the rope pulls, as in the reference game. */
  cameraRoll(viewYaw: number): number {
    if (this.state !== 'attached') return 0;
    const p = this.p;
    const fx = -Math.sin(viewYaw);
    const fz = -Math.cos(viewYaw);
    const hx = this.dir.x;
    const hz = this.dir.z;
    const hl = Math.hypot(hx, hz);
    if (hl < 1e-4) return 0;
    const cos = (fx * hx + fz * hz) / hl;
    const cross = fx * hz - fz * hx; // sign: rope to the right of the view is negative
    const ang = Math.acos(Math.max(-1, Math.min(1, cos)));
    const k = saturate(ang / (p.rollViewAngleMaxDeg * DEG)) * saturate(this.distance / p.rollDistanceMax);
    return -Math.sign(cross) * p.rollMaxDeg * k;
  }

  // ------------------------------------------------------------------ distance cooldown

  private startTracking() {
    this.tracking = true;
    this.trackDist = 0;
    this.trackStart = this.mover.t;
    this.trackLast.copy(this.mover.pos);
  }

  private track() {
    const m = this.mover;
    const p = this.p;
    this.trackDist += Math.hypot(m.pos.x - this.trackLast.x, m.pos.z - this.trackLast.z);
    this.trackLast.copy(m.pos);
    const busy = this.state === 'firing' || this.state === 'attached' || m.vel.length() > p.distanceTrackSpeed;
    if (!busy || m.t - this.trackStart > p.distanceTrackMaxTime || m.control) {
      this.tracking = false;
      const k = (this.trackDist - p.distanceMin) / (p.distanceMax - p.distanceMin);
      const cd = p.distanceMinCooldown + p.distanceCooldownGain * k;
      this.charges.setPending(Math.min(p.distanceMaxCooldown, Math.max(p.distanceMinCooldown, cd)));
    }
  }
}
