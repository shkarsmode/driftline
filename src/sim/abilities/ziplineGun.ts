import { Vector3 } from 'three';
import { G_DYNAMIC, G_NOGRAPPLE, G_WORLD, groups, type PhysicsWorld } from '../physics';
import type { Mover } from '../movement/mover';
import { Zipline, ZIPLINE, type ZiplineRider } from '../movement/zipline';
import { Charges } from './charges';

const u = (units: number) => units * 0.0254;

/**
 * The robot legend's ultimate: fire an anchor that strings a fast zipline from where you stand
 * to where it lands. Numbers from docs/RESEARCH.md section 4.8.
 */
export const ZIPGUN = {
  projectileSpeed: u(2600),
  minLength: u(700),
  maxLength: u(8000),
  /** Riders go 66% faster than on a normal line: 1000 u/s, with the fast-line accel scales. */
  speedScale: 1000 / 600,
  accelScale: 0.7,
  jumpOnScale: 0.8,
  verticalExit: u(800),
  detachDist: u(100),
  chargeTime: 120,
  /** Lines alive at once; firing another removes the oldest [estimate]. */
  maxLines: 2,
  /** The start anchor's cable leaves this high above the player's feet, in reach of the eye [estimate]. */
  startHeight: 2.5,
};
export type ZiplineGunParams = typeof ZIPGUN;

export type ZiplineGunEvent =
  | { type: 'fire' }
  | { type: 'placed'; line: Zipline }
  | { type: 'removed'; line: Zipline }
  | { type: 'fail'; reason: 'tooClose' | 'tooFar' }
  | { type: 'denied' };

const FILTER = groups(0xffff, G_WORLD | G_DYNAMIC | G_NOGRAPPLE);

export class ZiplineGun {
  state: 'idle' | 'flying' = 'idle';
  readonly proj = new Vector3();
  readonly prevProj = new Vector3();
  readonly dir = new Vector3();
  /** Where the cable starts (above the spot the player fired from). */
  readonly start = new Vector3();
  travel = 0;
  readonly charges: Charges;
  readonly lines: Zipline[] = [];
  readonly events: ZiplineGunEvent[] = [];

  constructor(
    readonly phys: PhysicsWorld,
    readonly mover: Mover,
    readonly rider: ZiplineRider,
    readonly p: ZiplineGunParams = { ...ZIPGUN },
  ) {
    this.charges = new Charges(1, p.chargeTime);
  }

  fire(eye: Vector3, aimDir: Vector3): boolean {
    if (this.state !== 'idle') return false;
    if (!this.charges.consume()) {
      this.events.push({ type: 'denied' });
      return false;
    }
    const m = this.mover;
    this.state = 'flying';
    this.dir.copy(aimDir).normalize();
    this.proj.copy(eye);
    this.prevProj.copy(eye);
    this.travel = 0;
    this.start.set(m.pos.x, m.pos.y + this.p.startHeight, m.pos.z);
    this.events.push({ type: 'fire' });
    return true;
  }

  tick(dt: number) {
    this.charges.tick(dt);
    this.prevProj.copy(this.proj);
    if (this.state !== 'flying') return;
    const p = this.p;
    const step = Math.min(p.projectileSpeed * dt, p.maxLength - this.travel);
    const hit = this.phys.raycast(this.proj, this.dir, step, FILTER);
    if (hit) {
      this.proj.copy(hit.point);
      this.land(hit.point, hit.normal);
      return;
    }
    this.proj.addScaledVector(this.dir, step);
    this.travel += step;
    if (this.travel >= p.maxLength - 1e-4) this.fail('tooFar');
  }

  private land(point: Vector3, normal: Vector3) {
    const p = this.p;
    // The far anchor sits a hand's width off the surface so riders stop short of it.
    const end = point.clone().addScaledVector(normal, 0.12);
    const len = end.distanceTo(this.start);
    if (len < p.minLength) {
      this.fail('tooClose');
      return;
    }
    const line = new Zipline(
      this.start,
      end,
      false,
      {
        speedScale: p.speedScale,
        accelScale: p.accelScale,
        jumpOnScale: p.jumpOnScale,
        verticalExit: p.verticalExit,
        detachDist: p.detachDist,
      },
      ZIPLINE,
    );
    this.lines.push(line);
    this.rider.lines.push(line);
    while (this.lines.length > p.maxLines) this.remove(this.lines[0]);
    this.state = 'idle';
    this.events.push({ type: 'placed', line });
  }

  remove(line: Zipline) {
    const i = this.lines.indexOf(line);
    if (i < 0) return;
    this.lines.splice(i, 1);
    const j = this.rider.lines.indexOf(line);
    if (j >= 0) this.rider.lines.splice(j, 1);
    if (this.rider.line === line) this.rider.exit('blocked');
    this.events.push({ type: 'removed', line });
  }

  private fail(reason: 'tooClose' | 'tooFar') {
    this.state = 'idle';
    this.charges.refill();
    this.events.push({ type: 'fail', reason });
  }

  /** Remove every line and refill (teleports, lab resets). */
  reset() {
    while (this.lines.length) this.remove(this.lines[0]);
    this.state = 'idle';
    this.charges.refill();
    this.events.length = 0;
  }
}
