import { Euler, type PerspectiveCamera, Vector3 } from 'three';
import { approach, clamp, DEG, fromUnits, lerp, saturate } from '../core/math';
import { settings, verticalFovFrom43 } from '../core/settings';
import type { Mover } from '../sim/movement/mover';
import type { PlayerInput } from './playerInput';

/**
 * First-person camera on top of the simulation.
 *
 * Reference behavior (datamined player settings): slide FOV x1.1 eased in and out over
 * 0.25 s, slide view roll up to 15 degrees when looking sideways (full at 400 u/s, rising at
 * 5 deg/s, falling at 2.5 deg/s), sprint eye drop of 6 units with up to 2 degrees of tilt,
 * a landing view kick that scales with fall distance, and no sprint FOV punch.
 * Everything here is cosmetic: it never feeds back into the simulation.
 */
export class CameraRig {
  readonly eye = new Vector3();
  /** Extra roll and FOV requests from abilities (grapple, zipline). */
  abilityRoll = 0;
  /** Weapon recoil punch added to the view (radians, pitch up and yaw left positive). */
  punchPitch = 0;
  punchYaw = 0;
  abilityFovScale = 1;
  /** ADS zoom: 4:3-basis FOV to blend to, and blend factor. */
  zoomFov43 = 0;
  zoomBlend = 0;

  private slideFov = 0; // 0..1 blend
  private slideRoll = 0; // degrees
  private sprintDrop = 0; // 0..1
  private sprintTilt = 0; // degrees
  private landOffset = 0; // m, spring
  private landVel = 0;
  private landPitch = 0; // degrees, spring
  private landPitchVel = 0;
  private bobPhase = 0;
  private bobAmp = 0;
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly tmp = new Vector3();

  constructor(readonly camera: PerspectiveCamera) {}

  /** Feed simulation events (landing) once per tick. */
  onTick(m: Mover) {
    for (const e of m.events) {
      if (e.type === 'land') {
        // viewkickFallDist 10..70 u, scale up to 12 (treated as units of eye travel).
        const fallU = e.impact / 0.0254;
        const k = saturate((fallU - 10) / 60);
        if (k > 0) {
          this.landVel -= fromUnits(12) * 6 * (0.35 + 0.65 * k);
          this.landPitchVel -= 14 * k;
        }
      }
    }
  }

  /** Update and place the camera. `alpha` is the interpolation factor between ticks. */
  update(m: Mover, look: PlayerInput, alpha: number, dt: number) {
    const cam = this.camera;
    // Interpolated eye.
    this.eye.lerpVectors(m.prevPos, m.pos, alpha);
    this.eye.y += lerp(m.prevEyeHeight, m.eyeHeight, alpha);

    const hs = m.hSpeed();

    // Slide FOV and roll.
    const sliding = m.state === 'slide';
    this.slideFov = approach(this.slideFov, sliding ? 1 : 0, dt / 0.25);
    let rollTarget = 0;
    if (sliding && hs > 0.1) {
      // Roll toward the side the view is turned relative to the slide direction.
      const vyaw = Math.atan2(-m.vel.x, -m.vel.z);
      const rel = Math.sin(look.yaw - vyaw);
      rollTarget = 15 * rel * saturate(hs / fromUnits(400));
    }
    // Rates read as exponential smoothing constants (time constants 0.2 s in, 0.4 s out).
    const rate = Math.abs(rollTarget) > Math.abs(this.slideRoll) ? 5 : 2.5;
    this.slideRoll += (rollTarget - this.slideRoll) * (1 - Math.exp(-rate * dt));

    // Sprint drop and tilt (scaled by the view shake setting).
    const shake = settings.viewShake;
    this.sprintDrop = approach(this.sprintDrop, m.sprinting && m.onGround ? 1 : 0, dt / (m.sprinting ? 0.35 : 0.15));
    const tiltTarget = m.sprinting ? clamp(-look.yawRate * 0.6, -2, 2) * shake : 0;
    this.sprintTilt = approach(this.sprintTilt, tiltTarget, 12 * dt);

    // Head bob while sprinting on the ground: tied to distance travelled, very small.
    const bobTarget = m.onGround && m.state === 'ground' ? saturate((hs - 3) / 4) * shake : 0;
    this.bobAmp = approach(this.bobAmp, bobTarget, dt * 4);
    this.bobPhase += (hs * dt * Math.PI) / 1.9;

    // Landing spring (critically damped), sub-stepped so long frames stay stable.
    let rest = Math.min(dt, 0.1);
    while (rest > 1e-6) {
      const h = Math.min(rest, 1 / 240);
      rest -= h;
      const w = 18;
      this.landVel += (-w * w * this.landOffset - 2 * w * this.landVel) * h;
      this.landOffset += this.landVel * h;
      const wp = 16;
      this.landPitchVel += (-wp * wp * this.landPitch - 2 * wp * this.landPitchVel) * h;
      this.landPitch += this.landPitchVel * h;
    }

    this.eye.y +=
      this.landOffset - fromUnits(6) * this.sprintDrop * 0.5 + Math.abs(Math.sin(this.bobPhase)) * 0.018 * this.bobAmp;

    const roll = this.slideRoll + this.sprintTilt + this.abilityRoll + Math.sin(this.bobPhase) * 0.35 * this.bobAmp;
    this.euler.set(look.pitch + this.punchPitch + this.landPitch * DEG, look.yaw + this.punchYaw, -roll * DEG, 'YXZ');
    cam.quaternion.setFromEuler(this.euler);
    cam.position.copy(this.eye);

    // FOV: 4:3 basis slider, Hor+ on wider screens. Slide scales the tangent by 1.1.
    let fov43 = settings.fov;
    if (this.zoomBlend > 0 && this.zoomFov43 > 0) fov43 = lerp(fov43, this.zoomFov43, this.zoomBlend);
    let scale = 1 + 0.1 * smootherstep(this.slideFov);
    scale *= this.abilityFovScale;
    if (!settings.fovAbilityScaling) scale = 1;
    const half = Math.atan(Math.tan((fov43 * DEG) / 2) * scale);
    const v = verticalFovFrom43((half * 2) / DEG);
    if (Math.abs(cam.fov - v) > 1e-4) {
      cam.fov = v;
      cam.updateProjectionMatrix();
    }
  }

  forward(out = this.tmp) {
    return out.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
  }
}

function smootherstep(t: number) {
  return t * t * (3 - 2 * t);
}
