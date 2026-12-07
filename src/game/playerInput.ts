import { DEG } from '../core/math';
import type { Input } from '../core/input';
import { settings } from '../core/settings';
import { emptyCmd, type MoveCmd, type Mover } from '../sim/movement/mover';

/** Degrees per mouse count at sensitivity 1, the convention shared by Source-family shooters. */
export const YAW_PER_COUNT = 0.022;

/**
 * Turns raw input into a movement command once per simulation tick and keeps the view angles.
 *
 * Look is applied every rendered frame (lowest latency); the tick reads whatever angles are
 * current when it runs. Sprint and crouch support hold, toggle and auto modes. A crouch tap
 * shorter than one tick still produces one tick of crouch, which keeps frame-perfect tech
 * (superglide) possible at any frame rate.
 */
export class PlayerInput {
  yaw = 0;
  pitch = 0;
  /** Accumulated yaw change this tick, for sprint tilt. */
  yawRate = 0;
  readonly cmd: MoveCmd = emptyCmd();
  private sprintLatched = false;
  private crouchLatched = false;
  private prevCrouch = false;
  private lastYaw = 0;
  /** ADS or other zoom scale on sensitivity, set by the weapon layer. */
  zoomSensScale = 1;

  constructor(private readonly input: Input) {}

  /** Apply mouse motion. Call once per rendered frame. */
  look() {
    const [dx, dy] = this.input.consumeMouse();
    const k = YAW_PER_COUNT * settings.sensitivity * this.zoomSensScale * DEG;
    this.yaw -= dx * k;
    this.pitch -= dy * k * (settings.invertY ? -1 : 1);
    const lim = 89 * DEG;
    if (this.pitch > lim) this.pitch = lim;
    if (this.pitch < -lim) this.pitch = -lim;
  }

  /** Build the command for this tick. */
  build(m: Mover, dt: number): MoveCmd {
    const inp = this.input;
    const c = this.cmd;
    c.fwd = (inp.down('forward') ? 1 : 0) - (inp.down('back') ? 1 : 0);
    c.side = (inp.down('right') ? 1 : 0) - (inp.down('left') ? 1 : 0);
    c.yaw = this.yaw;
    c.pitch = this.pitch;

    const jumps = inp.consumePressed('jump');
    c.jump = jumps > 0;
    c.jumpHeld = inp.down('jump') || c.jump;

    // Crouch: the hold key always works as hold; the toggle key always toggles.
    const holdPresses = inp.consumePressed('crouch');
    const togglePresses = inp.consumePressed('crouchToggle');
    if (togglePresses % 2 === 1) this.crouchLatched = !this.crouchLatched;
    let crouch: boolean;
    if (settings.crouchMode === 'toggle') {
      if (holdPresses % 2 === 1) this.crouchLatched = !this.crouchLatched;
      crouch = this.crouchLatched;
    } else {
      crouch = inp.down('crouch') || holdPresses > 0 || this.crouchLatched;
      if (holdPresses > 0) this.crouchLatched = false;
    }
    // Jumping out of a toggled crouch or slide stands the player up, as players expect.
    if (c.jump && this.crouchLatched && m.state !== 'air') this.crouchLatched = false;
    c.crouchPressed = crouch && (!this.prevCrouch || holdPresses > 0 || togglePresses > 0);
    c.crouch = crouch;
    this.prevCrouch = crouch;

    // Sprint
    const sprintPresses = inp.consumePressed('sprint');
    if (settings.sprintMode === 'toggle') {
      if (sprintPresses % 2 === 1) this.sprintLatched = !this.sprintLatched;
      if (c.fwd <= 0) this.sprintLatched = false;
      c.sprint = this.sprintLatched;
    } else if (settings.sprintMode === 'auto') {
      c.sprint = c.fwd > 0;
    } else {
      c.sprint = inp.down('sprint');
    }
    if (crouch && settings.sprintMode === 'toggle') this.sprintLatched = false;

    c.use = inp.down('interact');
    this.yawRate = (this.yaw - this.lastYaw) / dt;
    this.lastYaw = this.yaw;
    return c;
  }

  /** Clear latched toggles, for teleports and respawns. */
  reset(yaw: number, pitch = 0) {
    this.yaw = yaw;
    this.lastYaw = yaw;
    this.pitch = pitch;
    this.sprintLatched = false;
    this.crouchLatched = false;
    this.prevCrouch = false;
  }
}
