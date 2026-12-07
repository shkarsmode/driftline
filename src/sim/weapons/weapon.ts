import { Vector3 } from 'three';
import { approach, clamp, DEG, lerp } from '../../core/math';
import { cycleTime, fireInterval, type Stance, type WeaponDef, WEAPONS, type WeaponId, zeroAngle } from './defs';
import { Recoil, rng } from './recoil';

/** One gun: its definition, tier and rounds. */
export class WeaponInstance {
  mag: number;
  /** Rounds outside the gun. Infinity in the lab; the inventory sets it in a match. */
  reserve: number;

  constructor(
    readonly def: WeaponDef,
    public tier = 0,
  ) {
    this.mag = this.magSize;
    this.reserve = def.fixedReserve ?? Infinity;
  }

  get magSize() {
    return this.def.mag[this.tier];
  }

  get reloadTac() {
    return this.def.reloadTac[this.tier];
  }

  get reloadEmpty() {
    return this.def.reloadEmpty[this.tier];
  }

  static of(id: WeaponId, tier = 0) {
    return new WeaponInstance(WEAPONS[id], tier);
  }
}

export type WeaponPhase = 'ready' | 'draw' | 'holster' | 'reload';

export type WeaponEvent =
  | { type: 'fire'; weapon: WeaponInstance; index: number; dir: Vector3; ads: number }
  | { type: 'dry'; weapon: WeaponInstance }
  | { type: 'reload'; weapon: WeaponInstance; empty: boolean; time: number }
  | { type: 'reloaded'; weapon: WeaponInstance }
  | { type: 'bolt'; weapon: WeaponInstance; time: number }
  | { type: 'draw'; weapon: WeaponInstance; time: number }
  | { type: 'holster'; weapon: WeaponInstance; time: number };

export interface WeaponInput {
  fireHeld: boolean;
  /** Trigger presses since the last tick. */
  firePresses: number;
  adsHeld: boolean;
  reload: boolean;
}

export interface WeaponContext {
  stance: Stance;
  sprinting: boolean;
  /** False while mantling, climbing or in other hands-busy states. */
  handsFree: boolean;
}

/** View angles the weapon reads and kicks (radians, pitch up and yaw left positive). */
export interface ViewAngles {
  yaw: number;
  pitch: number;
}

/** Time to bring a weapon up out of the sprint pose before it can fire [estimate]. */
export const sprintOutTime = (d: WeaponDef) => clamp(d.draw * 0.35, 0.15, 0.4);

/**
 * The player's guns: two slots, a holstered state, and one weapon state machine for the
 * active slot (draw, ready, reload, holster), ADS blend, spread with stance and bloom, fire
 * cadence (automatic, semi with a short click buffer, bolt action with a rechamber), and the
 * recoil spring. Pure simulation: rendering and sound read `events` and the public state.
 */
export class WeaponController {
  readonly slots: (WeaponInstance | null)[] = [null, null];
  /** Index of the drawn slot, or -1 when holstered. */
  active = -1;
  phase: WeaponPhase = 'ready';
  /** Seconds left in the current phase and its full length. */
  phaseLeft = 0;
  phaseTime = 0;
  /** Slot to draw once the holster finishes (-1 = stay holstered). */
  private pending = -1;
  private reloadEmptyFlag = false;
  /** ADS blend 0..1. */
  ads = 0;
  /** Current cone (full angle, degrees). */
  spread = 0;
  bloom = 0;
  /** 0 = weapon up, 1 = fully in the sprint pose. */
  sprintPose = 0;
  /** Bolt or trigger reset: the time the next shot is allowed. */
  nextFireAt = 0;
  /** Time the bolt finishes cycling (bolt weapons), for animation and scoped rechambers. */
  boltDoneAt = 0;
  private boltEventAt = -1;
  shotIndex = 0;
  lastShotAt = -1e9;
  /** Revolver sustained-fire factor 0..1. */
  sustain = 0;
  private semiBuffer = 0;
  private dryLatched = false;
  t = 0;
  readonly recoil = new Recoil();
  readonly events: WeaponEvent[] = [];
  /** True while the trigger or ADS wants the weapon up; movement uses it to stop sprinting. */
  blockSprint = false;
  rand: () => number;

  constructor(seed = 7) {
    this.rand = rng(seed);
  }

  get weapon(): WeaponInstance | null {
    return this.active >= 0 ? this.slots[this.active] : null;
  }

  get def(): WeaponDef | null {
    return this.weapon?.def ?? null;
  }

  /** Put a gun in a slot; equips it at once when nothing is drawn. */
  give(slot: number, w: WeaponInstance | null, draw = true) {
    this.slots[slot] = w;
    if (slot === this.active && !w) {
      this.active = -1;
      this.phase = 'ready';
    }
    if (draw && w && (this.active === -1 || this.active === slot)) {
      this.active = slot;
      this.beginDraw();
    }
  }

  /** Swap to a slot (or -1 to holster). Cancels a reload. */
  select(slot: number) {
    if (slot >= 0 && !this.slots[slot]) return;
    if (slot === this.active && this.phase !== 'holster') return;
    const w = this.weapon;
    this.recoil.reset();
    if (!w) {
      this.active = slot;
      if (slot >= 0) this.beginDraw();
      return;
    }
    this.pending = slot;
    if (this.phase === 'holster') return;
    this.phase = 'holster';
    this.phaseTime = this.phaseLeft = w.def.holster;
    this.events.push({ type: 'holster', weapon: w, time: w.def.holster });
  }

  /** Instantly ready the active weapon (lab resets, tests). */
  snapReady() {
    this.phase = 'ready';
    this.phaseLeft = 0;
    this.nextFireAt = this.t;
    this.boltDoneAt = this.t;
  }

  private beginDraw() {
    const w = this.weapon;
    if (!w) return;
    this.phase = 'draw';
    this.phaseTime = this.phaseLeft = w.def.draw;
    this.ads = 0;
    this.shotIndex = 0;
    this.events.push({ type: 'draw', weapon: w, time: w.def.draw });
  }

  private beginReload(): boolean {
    const w = this.weapon;
    if (!w || this.phase !== 'ready' || w.mag >= w.magSize || w.reserve <= 0) return false;
    this.reloadEmptyFlag = w.mag === 0;
    const time = this.reloadEmptyFlag ? w.reloadEmpty : w.reloadTac;
    this.phase = 'reload';
    this.phaseTime = this.phaseLeft = time;
    this.events.push({ type: 'reload', weapon: w, empty: this.reloadEmptyFlag, time });
    return true;
  }

  /** Spread target for a stance at an ADS blend, before bloom. */
  static stanceSpread(def: WeaponDef, stance: Stance, ads: number): number {
    const hip = def.hip[stance];
    const a = stance === 'air' ? def.ads.air : stance === 'crouch' ? def.ads.crouch : def.ads.stand;
    // Sprinting cannot be combined with ADS; walking ADS uses the standing value.
    return lerp(hip, a, ads);
  }

  /**
   * Advance one tick. `view` is kicked by the hard recoil; `shoot` receives each round's
   * direction (unit vector) and should spawn the projectile.
   */
  tick(dt: number, inp: WeaponInput, ctx: WeaponContext, view: ViewAngles, shoot: (dir: Vector3, w: WeaponInstance) => void) {
    this.t += dt;
    const now = this.t;
    const w = this.weapon;
    const def = w?.def ?? null;

    // Phase timers.
    if (this.phase !== 'ready') {
      this.phaseLeft -= dt;
      if (this.phaseLeft <= 0) {
        this.phaseLeft = 0;
        if (this.phase === 'holster') {
          this.active = this.pending;
          this.pending = -1;
          this.phase = 'ready';
          if (this.active >= 0) this.beginDraw();
        } else if (this.phase === 'reload' && w) {
          const need = w.magSize - w.mag;
          const take = Math.min(need, w.reserve);
          w.mag += take;
          w.reserve -= take;
          this.phase = 'ready';
          this.shotIndex = 0;
          this.events.push({ type: 'reloaded', weapon: w });
        } else {
          this.phase = 'ready';
          this.nextFireAt = Math.max(this.nextFireAt, now);
        }
      }
    }

    // Trigger presses are buffered briefly so a click just before the trigger resets still fires.
    if (inp.firePresses > 0) {
      this.semiBuffer = 0.12;
      this.dryLatched = false;
    } else this.semiBuffer = Math.max(0, this.semiBuffer - dt);

    // Sprint pose: firing or aiming needs the gun brought up first.
    this.blockSprint = !!def && ctx.handsFree && (inp.fireHeld || inp.adsHeld || now - this.lastShotAt < 0.15);
    const out = def ? sprintOutTime(def) : 0.2;
    this.sprintPose = approach(this.sprintPose, ctx.sprinting ? 1 : 0, dt / (ctx.sprinting ? 0.22 : out));

    if (inp.reload && def) this.beginReload();

    // ADS.
    const boltUnscoped = !!def?.unscopedRechamber && now < this.boltDoneAt;
    const adsAllowed =
      !!def && ctx.handsFree && !ctx.sprinting && (this.phase === 'ready' || this.phase === 'draw') && !boltUnscoped;
    if (def) {
      const want = inp.adsHeld && adsAllowed;
      this.ads = approach(this.ads, want ? 1 : 0, dt / (want ? def.adsIn : def.adsOut));
    } else this.ads = approach(this.ads, 0, dt / 0.2);

    // Spread: stance target plus bloom, smoothed.
    if (def) {
      this.bloom = Math.max(0, this.bloom - dt * 4);
      const target = WeaponController.stanceSpread(def, ctx.stance, this.ads) + this.bloom * (1 - this.ads);
      const rate = target > this.spread ? 14 : 7;
      this.spread += (target - this.spread) * (1 - Math.exp(-rate * dt));
    }
    this.sustain = Math.max(0, this.sustain - dt * 1.2);

    // Bolt cycling event for sound and animation, when the trigger interval has passed.
    if (w && def?.mode === 'bolt' && this.boltEventAt > 0 && now >= this.boltEventAt) {
      this.boltEventAt = -1;
      if (w.mag > 0) this.events.push({ type: 'bolt', weapon: w, time: def.rechamber ?? 0 });
    }

    // Fire.
    if (w && def && this.phase === 'ready') {
      const wants = def.mode === 'auto' ? inp.fireHeld || inp.firePresses > 0 : this.semiBuffer > 0;
      if (wants && w.mag <= 0) {
        if (!this.dryLatched && now >= this.nextFireAt) {
          this.dryLatched = true;
          this.events.push({ type: 'dry', weapon: w });
          this.beginReload();
        }
      } else if (wants && ctx.handsFree && this.sprintPose < 0.3 && now >= this.nextFireAt) {
        // Keep the exact cadence while the trigger stays down; restart it after a pause.
        const interval = def.mode === 'bolt' ? cycleTime(def) : fireInterval(def);
        const continuing = now - this.nextFireAt < dt * 1.5;
        this.nextFireAt = (continuing ? this.nextFireAt : now) + interval;
        this.fire(w, def, view, shoot);
        if (def.mode !== 'auto') this.semiBuffer = 0;
        if (w.mag === 0 && inp.fireHeld && def.mode === 'auto') this.beginReload();
      }
    }
    this.recoil.tick(dt, now, def);
  }

  private fire(w: WeaponInstance, def: WeaponDef, view: ViewAngles, shoot: (dir: Vector3, w: WeaponInstance) => void) {
    const now = this.t;
    // The pattern restarts after a short pause in fire.
    if (now - this.lastShotAt > Math.max(0.25, fireInterval(def) * 2.2)) this.shotIndex = 0;
    this.shotIndex++;
    if (def.recoil.sustainMax && now - this.lastShotAt < 0.6) this.sustain = Math.min(1, this.sustain + 0.34);
    this.lastShotAt = now;
    w.mag--;

    // Aim: view plus recoil punch, then a random point in the spread cone, then the zero.
    const yaw = view.yaw + this.recoil.yaw;
    const pitch = view.pitch + this.recoil.pitch + zeroAngle(def);
    const half = (this.spread * 0.5 * DEG) / 1;
    const r = half * Math.sqrt(this.rand());
    const a = this.rand() * Math.PI * 2;
    const dir = aimWithOffset(yaw, pitch, r * Math.cos(a), r * Math.sin(a), new Vector3());
    shoot(dir, w);
    this.events.push({ type: 'fire', weapon: w, index: this.shotIndex, dir, ads: this.ads });

    const hard = this.recoil.kick(def, this.shotIndex, this.ads, this.sustain, now, this.rand);
    view.pitch = clamp(view.pitch + hard.pitch, -89 * DEG, 89 * DEG);
    view.yaw += hard.yaw;
    this.bloom = Math.min(def.bloomMax, this.bloom + def.bloomPerShot);
    if (def.mode === 'bolt') {
      this.boltEventAt = now + fireInterval(def);
      this.boltDoneAt = now + cycleTime(def);
    }
  }

  /** Mover pose multiplier: weapon-drawn speed, or the holstered bonus. */
  poseScale(holsterScale: number) {
    return this.weapon && this.phase !== 'holster' ? 1 : holsterScale;
  }

  /** Mover speed multiplier from ADS (RESEARCH 5.5). */
  moveScale() {
    const def = this.def;
    return def ? lerp(1, def.adsMove, this.ads) : 1;
  }

  /** Fraction of the current phase that has elapsed. */
  get phaseProgress() {
    return this.phaseTime > 0 ? 1 - this.phaseLeft / this.phaseTime : 1;
  }
}

/**
 * Direction for view angles plus a small offset in the view plane (right, up), in radians.
 * Yaw 0 looks down -Z; pitch up positive.
 */
export function aimWithOffset(yaw: number, pitch: number, offRight: number, offUp: number, out: Vector3): Vector3 {
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  // Basis: forward f, right r, up u.
  const fx = -sy * cp;
  const fy = sp;
  const fz = -cy * cp;
  const rx = cy;
  const rz = -sy;
  const ux = sy * sp;
  const uy = cp;
  const uz = cy * sp;
  const tr = Math.tan(offRight);
  const tu = Math.tan(offUp);
  return out.set(fx + rx * tr + ux * tu, fy + uy * tu, fz + rz * tr + uz * tu).normalize();
}
