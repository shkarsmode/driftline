import { Vector3 } from 'three';
import { DEG, saturate } from '../../core/math';
import type { ExternalControl, MoveCmd, Mover } from './mover';

const u = (units: number) => units * 0.0254;

/**
 * Zipline tuning from the reference game's player settings (docs/RESEARCH.md, section 4.6).
 * Lines marked [estimate] are our reading where the data has a key but no documented use.
 */
export const ZIPLINE = {
  speed: u(600),
  accel: u(400),
  /** Acceleration when the rider grabbed the line in the air [meaning estimate]. */
  accelJumpOn: u(1000),
  /** Jump-off: a push along the view on top of the ride velocity, plus a normal jump [estimate]. */
  jumpOffSpeed: u(400),
  jumpOffDamp: 1,
  /** Leaving at the end of a line: exactly this speed along the end segment. */
  endExitSpeed: u(600),
  maxVerticalExit: u(1500),
  mountTime: 0.5,
  /** The view glides onto the line over this long, and exits are possible after it [estimate]. */
  mountBlend: 0.2,
  reuseCooldown: 0.4,
  useRange: u(120),
  /** A press of the use key this long before a line comes into reach still grabs it. */
  useBuffer: 0.2,
  /** Riders let go this far before an anchor [estimate: the reference default of 350 u suits its tall poles]. */
  detachDist: 1.0,
  rollStrength: 0.7,
  rollMaxDeg: 25,
  rollViewMinDeg: 30,
  rollViewMaxDeg: 50,
  /** View offset from the grip: 16 u back and 6 u to the right, in the travel frame. */
  viewBack: u(16),
  viewRight: u(6),
  /** The grip sits this far above the eye. */
  gripAboveEye: 0.42,
  /** Vertical lines: horizontal distance from the cable to the eye. */
  verticalStandOff: 0.45,
};
export type ZiplineParams = typeof ZIPLINE;

/** Per-line overrides (the zipline gun's lines are faster). */
export interface ZiplineMods {
  speedScale?: number;
  /**
   * Scale on the time to reach line speed (normal lines: 1.5 s, or 0.6 s when grabbed in the air).
   * The data has accel x0.7 / jump-on x0.8 for fast lines; read literally as accel multipliers a
   * 1000 u/s line would need 3.6 s to get up to speed, so we read them as ramp-time scales [estimate].
   */
  accelScale?: number;
  jumpOnScale?: number;
  verticalExit?: number;
  detachDist?: number;
}

/** One cable: a chord with a little sag, parameterized by s from 0 (end a) to 1 (end b). */
export class Zipline {
  readonly a: Vector3;
  readonly b: Vector3;
  readonly length: number;
  readonly sag: number;
  readonly speed: number;
  readonly accel: number;
  readonly accelJumpOn: number;
  readonly verticalExit: number;
  readonly detachDist: number;
  private readonly chord = new Vector3();

  constructor(
    a: Vector3,
    b: Vector3,
    readonly vertical = false,
    mods: ZiplineMods = {},
    p: ZiplineParams = ZIPLINE,
  ) {
    this.a = a.clone();
    this.b = b.clone();
    this.chord.copy(b).sub(a);
    this.length = this.chord.length();
    this.sag = vertical ? 0 : Math.min(0.6, this.length * 0.006);
    this.speed = p.speed * (mods.speedScale ?? 1);
    this.accel = this.speed / ((p.speed / p.accel) * (mods.accelScale ?? 1));
    this.accelJumpOn = this.speed / ((p.speed / p.accelJumpOn) * (mods.jumpOnScale ?? 1));
    this.verticalExit = mods.verticalExit ?? p.maxVerticalExit;
    this.detachDist = mods.detachDist ?? p.detachDist;
  }

  point(s: number, out = new Vector3()) {
    out.copy(this.a).addScaledVector(this.chord, s);
    out.y -= this.sag * 4 * s * (1 - s);
    return out;
  }

  /** d(point)/ds, not normalized. */
  derivative(s: number, out = new Vector3()) {
    out.copy(this.chord);
    out.y -= this.sag * 4 * (1 - 2 * s);
    return out;
  }

  tangent(s: number, out = new Vector3()) {
    return this.derivative(s, out).normalize();
  }

  /** Parameter of the point on the cable closest to p (chord projection, then one Newton step). */
  closest(p: Vector3): number {
    const L2 = this.length * this.length;
    if (L2 < 1e-8) return 0;
    let s = saturate((this.chord.x * (p.x - this.a.x) + this.chord.y * (p.y - this.a.y) + this.chord.z * (p.z - this.a.z)) / L2);
    if (this.sag > 0) {
      const q = this.point(s, tmpA);
      const d = this.derivative(s, tmpB);
      const g = (q.x - p.x) * d.x + (q.y - p.y) * d.y + (q.z - p.z) * d.z;
      s = saturate(s - g / d.lengthSq());
    }
    return s;
  }

  /** Remaining cable length from s to the end the rider is heading for. */
  remaining(s: number, dirSign: number) {
    return (dirSign > 0 ? 1 - s : s) * this.length;
  }
}

const tmpA = new Vector3();
const tmpB = new Vector3();

export type ZiplineEvent =
  { type: 'mount'; line: Zipline; speed: number } | { type: 'exit'; kind: 'jump' | 'drop' | 'end' | 'blocked'; speed: number };

/**
 * Riding a zipline, as an external controller of the mover. Mount with the use key within
 * reach; you travel the way you look (vertical lines prefer up). Speed converges to the line
 * speed at 400 u/s² (1000 when you grabbed it in the air), then jump, crouch or the end of the
 * line lets you go. Speeds and timings are the reference game's.
 */
export class ZiplineRider implements ExternalControl {
  readonly kind = 'zipline' as const;
  line: Zipline | null = null;
  s = 0;
  dirSign = 1;
  speed = 0;
  /** Seconds since the mount. */
  time = 0;
  jumpedOn = false;
  lastExitAt = -10;
  /** Suggested camera roll in degrees (cosmetic). */
  roll = 0;
  readonly events: ZiplineEvent[] = [];
  private lastUsePressAt = -10;
  private prevUse = false;
  private readonly from = new Vector3();
  private readonly standOff = new Vector3();
  private readonly v1 = new Vector3();
  private readonly v2 = new Vector3();
  private readonly v3 = new Vector3();

  constructor(
    readonly mover: Mover,
    readonly lines: Zipline[] = [],
    readonly p: ZiplineParams = ZIPLINE,
  ) {}

  get riding() {
    return this.line !== null;
  }

  /** The closest line within reach of the eye, if any. */
  findUsable(eye: Vector3): { line: Zipline; s: number; dist: number } | null {
    let best: { line: Zipline; s: number; dist: number } | null = null;
    for (const line of this.lines) {
      const s = line.closest(eye);
      const d = line.point(s, this.v1).distanceTo(eye);
      if (d <= this.p.useRange && (!best || d < best.dist)) best = { line, s, dist: d };
    }
    return best;
  }

  canMount() {
    const m = this.mover;
    return !this.line && !m.control && m.state !== 'mantle' && m.t - this.lastExitAt >= this.p.reuseCooldown;
  }

  /**
   * Call once per tick before Mover.tick with the use key state, the eye and the view direction.
   * Returns true when the player grabbed a line this tick.
   */
  update(cmd: MoveCmd, eye: Vector3, viewDir: Vector3): boolean {
    const m = this.mover;
    // Something else took the mover (teleport, respawn): the ride is over.
    if (this.line && m.control !== this) {
      this.line = null;
      this.roll = 0;
      this.lastExitAt = m.t;
    }
    if (cmd.use && !this.prevUse) this.lastUsePressAt = m.t;
    this.prevUse = cmd.use;
    if (m.t - this.lastUsePressAt > this.p.useBuffer || !this.canMount()) return false;
    const hit = this.findUsable(eye);
    if (!hit) return false;
    if (!this.mount(hit.line, hit.s, viewDir)) return false;
    this.lastUsePressAt = -10;
    return true;
  }

  mount(line: Zipline, s: number, viewDir: Vector3): boolean {
    const m = this.mover;
    const p = this.p;
    const tan = line.tangent(s, this.v1);
    let sign: number;
    if (line.vertical) {
      const up = tan.y >= 0 ? 1 : -1;
      sign = viewDir.y < -0.7 ? -up : up; // prefer up unless looking well down
    } else {
      const d = viewDir.dot(tan);
      if (Math.abs(d) > 0.08) sign = d > 0 ? 1 : -1;
      else sign = m.vel.dot(tan) >= 0 ? 1 : -1;
    }
    if (line.remaining(s, sign) <= line.detachDist + 0.25) return false;
    // Never start with the feet below where they are now: slide the grip up the line first.
    const feetAt = (q: number) => line.point(q, this.v3).y - p.gripAboveEye - m.p.eyeStand;
    for (let i = 0; i < 80 && feetAt(s) < m.pos.y - 0.02; i++) {
      const next = s + sign * (0.2 / Math.max(line.length, 0.2));
      if (line.remaining(next, sign) <= line.detachDist + 0.25 || feetAt(next) <= feetAt(s)) break;
      s = next;
    }
    this.line = line;
    this.s = s;
    this.dirSign = sign;
    this.speed = Math.max(0, m.vel.dot(tan) * sign);
    this.time = 0;
    this.jumpedOn = !m.onGround;
    this.from.copy(m.pos);
    if (line.vertical) {
      // Hang on the side of the cable the player came from.
      const c = line.point(s, this.v2);
      this.standOff.set(m.pos.x - c.x, 0, m.pos.z - c.z);
      if (this.standOff.lengthSq() < 1e-4) this.standOff.set(-viewDir.x, 0, -viewDir.z);
      if (this.standOff.lengthSq() < 1e-4) this.standOff.set(0, 0, 1);
      this.standOff.normalize();
    }
    m.control = this;
    m.state = 'zipline';
    m.onGround = false;
    m.resetFall();
    this.events.push({ type: 'mount', line, speed: this.speed });
    return true;
  }

  tick(m: Mover, cmd: MoveCmd, dt: number) {
    const line = this.line;
    if (!line) {
      m.control = null;
      return;
    }
    const p = this.p;
    this.time += dt;

    if (this.time >= p.mountBlend) {
      if (cmd.jump) return this.exit('jump', cmd);
      if (cmd.crouchPressed) return this.exit('drop', cmd);
    }

    const accel = this.jumpedOn ? line.accelJumpOn : line.accel;
    if (this.speed < line.speed) this.speed = Math.min(line.speed, this.speed + accel * dt);
    else if (this.speed > line.speed) this.speed = Math.max(line.speed, this.speed - accel * dt);

    const ds = (this.speed / Math.max(1e-6, line.derivative(this.s, this.v1).length())) * dt;
    this.s = saturate(this.s + this.dirSign * ds);
    if (line.remaining(this.s, this.dirSign) <= line.detachDist) return this.exit('end', cmd);

    // Place the hull so the eye hangs under the grip, offset back and right in the travel frame.
    const tan = line.tangent(this.s, this.v1).multiplyScalar(this.dirSign);
    const eye = line.point(this.s, this.v2);
    if (line.vertical) {
      eye.addScaledVector(this.standOff, p.verticalStandOff);
      eye.y -= p.gripAboveEye;
    } else {
      const fx = tan.x;
      const fz = tan.z;
      const fl = Math.hypot(fx, fz) || 1;
      eye.x += (-fx / fl) * p.viewBack + (-fz / fl) * p.viewRight;
      eye.z += (-fz / fl) * p.viewBack + (fx / fl) * p.viewRight;
      eye.y -= p.gripAboveEye;
    }
    const target = eye;
    target.y -= m.p.eyeStand;
    const k = saturate(this.time / p.mountBlend);
    const e = k * k * (3 - 2 * k);
    m.pos.copy(this.from).lerp(target, e);
    m.vel.copy(tan).multiplyScalar(this.speed);
    this.roll = this.cameraRoll(cmd.yaw, tan);
  }

  /** Let go: jump, crouch, end of the line, or something else took over. */
  exit(kind: 'jump' | 'drop' | 'end' | 'blocked', cmd?: MoveCmd) {
    const m = this.mover;
    const line = this.line;
    const p = this.p;
    if (!line) return;
    const tan = line.tangent(this.s, this.v1).multiplyScalar(this.dirSign);
    if (kind === 'end') {
      m.vel.copy(tan).multiplyScalar(p.endExitSpeed);
      if (m.vel.y > line.verticalExit) m.vel.y = line.verticalExit;
    } else if (kind === 'jump') {
      const ride = this.v2.copy(tan).multiplyScalar(this.speed * p.jumpOffDamp);
      const yaw = cmd ? cmd.yaw : 0;
      const vx = ride.x - Math.sin(yaw) * p.jumpOffSpeed;
      const vz = ride.z - Math.cos(yaw) * p.jumpOffSpeed;
      const cap = Math.max(Math.hypot(ride.x, ride.z), p.jumpOffSpeed);
      const hs = Math.hypot(vx, vz);
      const k = hs > cap ? cap / hs : 1;
      m.vel.set(vx * k, Math.max(ride.y, 0) + m.jumpSpeed(), vz * k);
    } else {
      m.vel.copy(tan).multiplyScalar(this.speed);
    }
    this.line = null;
    this.roll = 0;
    this.lastExitAt = m.t;
    m.control = null;
    m.state = 'air';
    m.onGround = false;
    m.resetFall();
    this.events.push({ type: 'exit', kind, speed: m.vel.length() });
  }

  /** Roll toward the line when looking well off the travel direction (30 to 50 degrees). */
  private cameraRoll(viewYaw: number, tan: Vector3) {
    const p = this.p;
    const hl = Math.hypot(tan.x, tan.z);
    if (hl < 0.2) return 0;
    const fx = -Math.sin(viewYaw);
    const fz = -Math.cos(viewYaw);
    const cos = (fx * tan.x + fz * tan.z) / hl;
    const ang = Math.acos(Math.max(-1, Math.min(1, cos))) / DEG;
    const k = saturate((ang - p.rollViewMinDeg) / (p.rollViewMaxDeg - p.rollViewMinDeg));
    const side = Math.sign(fx * tan.z - fz * tan.x);
    return -side * p.rollMaxDeg * p.rollStrength * k;
  }
}
