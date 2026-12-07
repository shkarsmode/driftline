import { Vector3 } from 'three';
import type { BotSituation, Effect, Kit } from '../br/abilities';
import type { Intent, Match } from '../br/match';
import type { Soldier } from '../br/soldier';
import { Charge } from './common';
import { LEGENDS } from './roster';
import { spoorOf } from './traceSpoor';

export { SPOOR, SpoorStore, spoorIfAny, spoorOf } from './traceSpoor';

const INFO = LEGENDS.trace;
const DEG = Math.PI / 180;

/** PULSE SCAN: a cone in front of TRACE; enemies inside show through walls for a while. */
export const SCAN = {
  range: 70,
  /** Half the cone's opening angle. */
  halfAngle: 30 * DEG,
  /** Seconds the enemies found stay revealed to the squad. */
  reveal: 4,
  /** Seconds the sweep stays in the world (views). */
  sweep: 1.2,
  /** Seconds the wavefront takes to reach full range (views; the reveal itself is instant). */
  reach: 0.55,
} as const;

/** HUNT: faster, every enemy near shown through walls, and the scan recharging fast. */
export const HUNT = {
  time: 25,
  speed: 1.25,
  range: 60,
  /** Reveals are refreshed this often and last a little longer than that. */
  refresh: 0.2,
  reveal: 0.45,
  /** Pulse Scan recharge rate while hunting. */
  scanRate: 4,
} as const;

const COS_HALF = Math.cos(SCAN.halfAngle);
const tmp = new Vector3();

/** One pulse: where it left from, along which direction, and whom it found (views read it). */
export class ScanEffect implements Effect {
  readonly kind = 'scan';
  readonly pos = new Vector3();
  readonly dir = new Vector3();
  /** Enemies the pulse found, and how far from the apex each one was. */
  readonly found: Soldier[] = [];
  readonly dist: number[] = [];

  constructor(
    readonly id: number,
    readonly owner: Soldier,
    readonly team: number,
    readonly born: number,
    from: Vector3,
    dir: Vector3,
  ) {
    this.pos.copy(from);
    this.dir.copy(dir);
  }

  tick(m: Match): boolean {
    return m.time - this.born < SCAN.sweep;
  }
}

/** Is `target` (its center) inside the scan cone from `eye` along unit `dir`? Returns the distance or -1. */
export function inScanCone(eye: Vector3, dir: Vector3, target: Soldier): number {
  const p = target.mover.pos;
  const tx = p.x - eye.x;
  const ty = p.y + (target.downed ? 0.4 : 1.0) - eye.y;
  const tz = p.z - eye.z;
  const d = Math.hypot(tx, ty, tz);
  if (d > SCAN.range) return -1;
  if (d < 1.5) return d;
  // A body is about half a meter wide: let the cone catch an edge of it.
  const c = (tx * dir.x + ty * dir.y + tz * dir.z) / d;
  const slack = Math.atan(0.45 / d);
  return c >= Math.cos(SCAN.halfAngle + slack) || c >= COS_HALF ? d : -1;
}

/**
 * TRACE: PULSE SCAN (tactical), HUNT (ultimate), SPOOR (passive). The kit samples the match's
 * footprint store while it runs, so any TRACE in a match keeps everyone's tracks recorded.
 */
export class TraceKit implements Kit {
  readonly legend = 'trace';
  readonly tactical = new Charge(INFO.tactical.cooldown ?? 25, INFO.tactical.charges ?? 1);
  readonly ultimate = new Charge(INFO.ultimate.cooldown ?? 140, 1, 0.35);
  /** Seconds of HUNT left (0 when not hunting). */
  huntLeft = 0;
  private huntRefreshAt = 0;
  /** The last pulse: when and how many enemies it found. */
  lastScanAt = -99;
  lastScanFound = 0;
  lastScan: ScanEffect | null = null;
  /** Pulses fired and enemies found in all of them (stats and tests). */
  scans = 0;
  foundTotal = 0;

  private readonly botAim = new Vector3();
  private botAimSet = false;
  private botNext = 0;
  private trackCheckAt = 0;
  private roamScanAt = 0;
  private readonly dir = new Vector3();

  get hunting() {
    return this.huntLeft > 0;
  }

  tick(s: Soldier, m: Match, dt: number, it: Intent) {
    this.tactical.tick(dt, this.huntLeft > 0 ? HUNT.scanRate : 1);
    // The ultimate starts charging again once the hunt is over.
    if (this.huntLeft <= 0) this.ultimate.tick(dt);
    if (it.ultimate && s.state === 'alive' && this.huntLeft <= 0 && this.ultimate.use()) this.startHunt(s, m);
    if (it.tactical && s.state === 'alive' && this.tactical.use()) this.scan(s, m);
    if (this.huntLeft > 0) {
      s.speedMul *= HUNT.speed;
      if (m.time >= this.huntRefreshAt) {
        this.huntRefreshAt = m.time + HUNT.refresh;
        this.revealNear(s, m);
      }
      this.huntLeft = Math.max(0, this.huntLeft - dt);
      if (this.huntLeft <= 0) this.endHunt(s, m);
    }
    this.ultimate.active = this.huntLeft > 0 ? this.huntLeft / HUNT.time : -1;
    this.botAimSet = false;
  }

  post(_s: Soldier, m: Match) {
    spoorOf(m).sample(m);
  }

  interrupt(s: Soldier, m: Match) {
    if (this.huntLeft > 0) this.endHunt(s, m);
  }

  /** Fire a pulse along the view (or a bot's chosen direction): reveal every enemy in the cone. */
  scan(s: Soldier, m: Match) {
    const eye = s.eye;
    const dir = this.botAimSet ? this.dir.copy(this.botAim) : s.aimDir(this.dir);
    const e = new ScanEffect(m.nextEffectId(), s, s.team, m.time, eye, dir);
    for (const o of m.soldiers) {
      if (o.team === s.team || !o.alive) continue;
      const d = inScanCone(eye, dir, o);
      if (d < 0) continue;
      m.reveal(o, s.team, SCAN.reveal);
      e.found.push(o);
      e.dist.push(d);
    }
    m.addEffect(e);
    this.lastScan = e;
    this.lastScanAt = m.time;
    this.lastScanFound = e.found.length;
    this.scans++;
    this.foundTotal += e.found.length;
    m.events.push({ type: 'ability', soldier: s, slot: 'tactical', name: INFO.tactical.name });
    // The count rides on the cue for the HUD readout (the kit event has no value field of its own).
    const cue = { type: 'kit' as const, soldier: s, name: 'scanPulse', pos: eye.clone(), count: e.found.length };
    m.events.push(cue);
  }

  private startHunt(s: Soldier, m: Match) {
    this.huntLeft = HUNT.time;
    this.huntRefreshAt = m.time;
    m.events.push({ type: 'ability', soldier: s, slot: 'ultimate', name: INFO.ultimate.name });
    m.events.push({ type: 'kit', soldier: s, name: 'huntStart', pos: s.mover.pos.clone() });
  }

  private endHunt(s: Soldier, m: Match) {
    this.huntLeft = 0;
    this.ultimate.active = -1;
    m.events.push({ type: 'kit', soldier: s, name: 'huntEnd', pos: s.mover.pos.clone() });
  }

  /** Every enemy within HUNT.range shows to the squad (short reveals, refreshed). */
  private revealNear(s: Soldier, m: Match) {
    const p = s.mover.pos;
    const r2 = HUNT.range * HUNT.range;
    for (const o of m.soldiers) {
      if (o.team === s.team || !o.alive) continue;
      if (o.mover.pos.distanceToSquared(p) <= r2) m.reveal(o, s.team, HUNT.reveal);
    }
  }

  /**
   * Bots: the hunt when a fight starts close; a pulse at a target they lost sight of, along
   * fresh enemy tracks close by, or now and then toward enemies they know are around.
   */
  botUse(s: Soldier, m: Match, sit: BotSituation, it: Intent) {
    if (m.time < this.botNext || s.state !== 'alive') return;
    this.botNext = m.time + 0.35;
    if (this.ultimate.ready && this.huntLeft <= 0 && sit.target && sit.targetVisible && sit.targetDist < HUNT.range) {
      it.ultimate = true;
      return;
    }
    if (!this.tactical.ready) return;
    let aim: Vector3 | null = null;
    if (sit.goal === 'fight' && sit.target && !sit.targetVisible && sit.targetPos && sit.targetDist < SCAN.range) {
      aim = tmp.copy(sit.targetPos).setY(sit.targetPos.y + 1);
    } else if (!sit.targetVisible && m.time >= this.trackCheckAt) {
      this.trackCheckAt = m.time + 1.5;
      const st = spoorOf(m);
      const k = st.freshest(s.mover.pos, 25, s.team, 12, m.time);
      // Look the way they went.
      if (k >= 0) aim = tmp.set(st.x[k] + st.dx[k] * 15, st.y[k] + 1, st.z[k] + st.dz[k] * 15);
    }
    if (!aim && sit.goal !== 'fight' && sit.target && sit.targetPos && sit.targetDist < 90 && m.time >= this.roamScanAt) {
      this.roamScanAt = m.time + 10;
      aim = tmp.copy(sit.targetPos).setY(sit.targetPos.y + 1);
    }
    if (!aim) return;
    this.botAim.subVectors(aim, s.eye).normalize();
    this.botAimSet = true;
    it.tactical = true;
  }
}

export const makeTraceKit = (_s: Soldier, _m: Match): Kit => new TraceKit();
