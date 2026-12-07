import { Vector3 } from 'three';
import { SEA } from './island';
import { clamp, lerp } from '../core/math';
import type { ExternalControl, Mover, MoveCmd } from '../sim/movement/mover';
import { G_WORLD, groups } from '../sim/physics';

/**
 * Skydiving from the dropship (RESEARCH 6.5: top speed 35.6 m/s, glide distance about
 * 1.4 x drop height + 100 m). Pitch sets the dive: looking down falls fast with little
 * forward speed, looking level glides. Close to the ground the jets kick in and slow the
 * fall, then the mover takes over again on touchdown without a hard landing.
 */
export const SKYDIVE = {
  /** Vertical speed gliding level and diving straight down (m/s). */
  glideFall: 9,
  diveFall: 35.6,
  /** Forward speed gliding level and diving. */
  glideSpeed: 19,
  diveSpeed: 7,
  /** Pitch where the dive is full (degrees below level). */
  fullDivePitch: 70,
  strafeSpeed: 8,
  /** How quickly velocity follows the stick (1/s). */
  response: 1.6,
  /** Height above ground where the landing jets fire, the fall speed they hold, and the drift. */
  deployHeight: 38,
  landFall: 7,
  landSpeed: 9,
};

const DOWN = new Vector3(0, -1, 0);

export class Skydive implements ExternalControl {
  readonly kind = 'skydive' as const;
  /** Height above the ground under the diver, updated every tick (for the HUD). */
  altitude = 999;
  /** Landing jets are on. */
  deployed = false;
  landed = false;
  private readonly want = new Vector3();
  private readonly probe = new Vector3();
  /** Seconds the diver has not been coming down (wedged on something steep). */
  private stall = 0;

  constructor(private readonly m: Mover) {}

  /** Start falling from a point with the ship's velocity. */
  start(pos: Vector3, vel: Vector3) {
    this.m.teleport(pos);
    this.m.vel.copy(vel);
    this.m.control = this;
    this.m.state = 'skydive';
    this.deployed = false;
    this.landed = false;
    this.stall = 0;
  }

  tick(m: Mover, cmd: MoveCmd, dt: number) {
    const p = SKYDIVE;
    // Altitude above whatever is below, from the bottom of the hull.
    this.probe.copy(m.pos).setY(m.pos.y + 0.5);
    const hit = m.phys.raycast(this.probe, DOWN, 3000, groups(0xffff, G_WORLD));
    this.altitude = hit ? hit.distance - 0.5 : 999;
    if (this.altitude < p.deployHeight) this.deployed = true;

    const fwdX = -Math.sin(cmd.yaw);
    const fwdZ = -Math.cos(cmd.yaw);
    const rightX = Math.cos(cmd.yaw);
    const rightZ = -Math.sin(cmd.yaw);
    let fall: number;
    let speed: number;
    if (this.deployed) {
      fall = p.landFall;
      speed = p.landSpeed * clamp(cmd.fwd, 0, 1);
    } else {
      // Dive amount from the view pitch, only while pushing forward; letting go floats.
      const dive = clamp((-cmd.pitch * 180) / Math.PI / p.fullDivePitch, 0, 1);
      const push = clamp(cmd.fwd, 0, 1);
      fall = lerp(p.glideFall, p.diveFall, dive * push + 0.15 * (1 - push) * dive);
      speed = lerp(p.glideSpeed, p.diveSpeed, dive) * push;
    }
    const side = clamp(cmd.side, -1, 1) * p.strafeSpeed;
    this.want.set(fwdX * speed + rightX * side, -fall, fwdZ * speed + rightZ * side);
    const k = 1 - Math.exp(-p.response * dt * (this.deployed ? 2.5 : 1));
    m.vel.x += (this.want.x - m.vel.x) * k;
    m.vel.z += (this.want.z - m.vel.z) * k;
    m.vel.y += (this.want.y - m.vel.y) * Math.min(1, k * 1.6);
    const y0 = m.pos.y;
    m.slideMove(dt, false);
    m.resetFall();
    this.stall = y0 - m.pos.y < fall * dt * 0.2 ? this.stall + dt : 0;
    // Touchdown: a short probe under the feet finds walkable ground, the sea, or the diver
    // has stopped coming down (wedged on a steep roof or a ledge). Down a cliff face the jets
    // keep the descent slow (gravity would slide a soldier off it into the sea).
    this.probe.copy(m.pos).setY(m.pos.y + 0.1);
    const ground = m.phys.raycast(this.probe, DOWN, 0.25, groups(0xffff, G_WORLD));
    if ((ground && ground.normal.y > 0.6) || m.pos.y < SEA + 0.2 || this.stall > 0.3) {
      this.landed = true;
      m.control = null;
      m.state = 'air';
      m.vel.y = Math.max(m.vel.y, -2);
      m.resetFall();
    }
  }
}
