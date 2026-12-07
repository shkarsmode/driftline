import { Vector3 } from 'three';
import type { BotSituation, Effect, Kit } from '../br/abilities';
import type { Intent, Match } from '../br/match';
import type { Soldier } from '../br/soldier';
import { Charge, clearLine, WORLD_RAY } from './common';
import { LEGENDS } from './roster';

const INFO = LEGENDS.veil;
const DEG = Math.PI / 180;

/** PHASE STEP: seconds out of phase and the speed while out. */
export const PHASE = {
  duration: 1.6,
  speed: 1.35,
};

/** RIFT: how far and how long it stretches, how long it stays open, and its triggers. */
export const RIFT = {
  /** Longest recorded path, meters, and longest stretch, seconds. */
  maxPath: 70,
  maxStretch: 20,
  /** Seconds the rift stays open once both ends are down. */
  life: 60,
  /** Run speed while stretching. */
  stretchSpeed: 1.3,
  /** Step within this of an end (horizontally) to go through. */
  radius: 1.0,
  /** Feet between this far below and above an end's anchor count as at the end. */
  below: 0.9,
  above: 1.9,
  /** Seconds before the same soldier can use this rift again. */
  cooldown: 1.5,
  /** Spacing of the recorded trail points, meters, and how many it keeps. */
  sample: 0.75,
  maxPoints: 160,
  /** Ends closer than this fizzle (the charge comes back). */
  minSpan: 4,
  /** An end snaps to the ground this far below the feet. */
  snap: 2.5,
};

/** TREMOR: an unseen enemy aiming at VEIL. */
export const TREMOR = {
  range: 60,
  /** Their aim within this of VEIL's chest... */
  aim: 4 * DEG,
  /** ...while they are more than this off where VEIL looks. */
  view: 55 * DEG,
  /** Once per enemy per this many seconds. */
  repeat: 6,
  /** Seconds between checks. */
  interval: 0.1,
};

const DOWN = new Vector3(0, -1, 0);
const tmpA = new Vector3();
const tmpB = new Vector3();
const tmpC = new Vector3();
const tmpD = new Vector3();

/** Soldiers stretching a rift right now (they do not go through rifts until it is down). */
const stretching = new WeakSet<Soldier>();

/** The ground just below a point (within `drop` meters), else the point itself. */
function groundBelow(m: Match, p: Vector3, out: Vector3, drop = RIFT.snap): Vector3 {
  const o = tmpD.set(p.x, p.y + 0.3, p.z);
  const hit = m.phys.raycast(o, DOWN, drop + 0.3, WORLD_RAY);
  return out.set(p.x, hit ? hit.point.y : p.y, p.z);
}

/** Is a soldier standing at a rift end (feet within the trigger)? */
function atEnd(s: Soldier, end: Vector3): boolean {
  const p = s.mover.pos;
  const dy = p.y - end.y;
  if (dy < -RIFT.below || dy > RIFT.above) return false;
  const dx = p.x - end.x;
  const dz = p.z - end.z;
  return dx * dx + dz * dz <= RIFT.radius * RIFT.radius;
}

/** Can this soldier go through a rift right now (standing, on foot, not stretching one)? */
function canPass(s: Soldier): boolean {
  return s.state === 'alive' && !s.mover.control && !stretching.has(s);
}

/**
 * A rift: two ends joined by the path VEIL ran between them. While stretching, end A is down
 * and the trail is recorded behind her; once end B is down it stays open for RIFT.life
 * seconds and anyone standing on foot who steps into either end comes out of the other,
 * keeping their speed and view.
 */
export class RiftEffect implements Effect {
  readonly kind = 'rift';
  /** End A (the effect's anchor). */
  readonly pos = new Vector3();
  /** End B; follows VEIL's feet while stretching. */
  readonly b = new Vector3();
  state: 'stretch' | 'open' | 'closed' = 'stretch';
  /** Recorded path from A toward B: x, y, z of each point at the feet. */
  readonly trail = new Float32Array(RIFT.maxPoints * 3);
  points = 0;
  /** Bumped whenever the trail changes (views rebuild their thread). */
  version = 0;
  /** Meters run and seconds spent stretching. */
  pathLen = 0;
  stretchT = 0;
  /** Match time it opened (-1 while stretching). */
  openedAt = -1;
  /** Last match time someone stepped in at end A (0) and end B (1), and passes so far. */
  readonly passAt: [number, number] = [-99, -99];
  passes = 0;
  /** Per soldier: match time it may pass again, and whether it still stands in an end it came out of. */
  private readonly until = new Map<number, number>();
  private readonly inside = new Set<number>();

  constructor(
    readonly id: number,
    readonly owner: Soldier,
    readonly born: number,
    at: Vector3,
  ) {
    this.pos.copy(at);
    this.b.copy(at);
    this.addPoint(at);
  }

  get team() {
    return this.owner.team;
  }

  /** End A. */
  get a(): Vector3 {
    return this.pos;
  }

  /** Match time it closes (Infinity while stretching). */
  get closesAt(): number {
    return this.openedAt < 0 ? Infinity : this.openedAt + RIFT.life;
  }

  /** Share of the stretch budget used, 0..1 (path or time, whichever is further along). */
  get stretchUsed(): number {
    return Math.min(1, Math.max(this.pathLen / RIFT.maxPath, this.stretchT / RIFT.maxStretch));
  }

  addPoint(p: Vector3) {
    if (this.points >= RIFT.maxPoints) {
      // Full: keep the newest end exact by moving the last point.
      this.points--;
    }
    const i = this.points * 3;
    this.trail[i] = p.x;
    this.trail[i + 1] = p.y;
    this.trail[i + 2] = p.z;
    this.points++;
    this.version++;
  }

  /** The last recorded point. */
  lastPoint(out: Vector3): Vector3 {
    const i = (this.points - 1) * 3;
    return out.set(this.trail[i], this.trail[i + 1], this.trail[i + 2]);
  }

  /** Both ends are down: open for business. Whoever already stands in an end must step out first. */
  open(m: Match) {
    this.state = 'open';
    this.openedAt = m.time;
    for (const s of m.soldiers) if (canPass(s) && (atEnd(s, this.pos) || atEnd(s, this.b))) this.inside.add(s.id);
  }

  tick(m: Match, _dt: number): boolean {
    if (this.state === 'closed') return false;
    if (this.state === 'stretch') return true;
    if (m.time >= this.closesAt) {
      this.state = 'closed';
      m.events.push({ type: 'kit', soldier: this.owner, name: 'riftClose', pos: this.pos.clone() });
      return false;
    }
    for (const s of m.soldiers) {
      const ok = canPass(s);
      const inA = ok && atEnd(s, this.pos);
      const inB = ok && !inA && atEnd(s, this.b);
      if (this.inside.has(s.id)) {
        // Came out here: free to use it again once out of both ends.
        if (!inA && !inB) this.inside.delete(s.id);
        continue;
      }
      if (!inA && !inB) continue;
      if ((this.until.get(s.id) ?? -1) > m.time) continue;
      this.pass(m, s, inA ? 0 : 1);
    }
    return true;
  }

  private pass(m: Match, s: Soldier, from: 0 | 1) {
    const mv = s.mover;
    const to = from === 0 ? this.b : this.pos;
    const was = mv.pos.clone();
    // Keep the run and the view: only the place changes.
    const vel = tmpA.copy(mv.vel);
    mv.teleport(tmpB.copy(to).setY(to.y + 0.05));
    mv.vel.copy(vel);
    this.inside.add(s.id);
    this.until.set(s.id, m.time + RIFT.cooldown);
    this.passAt[from] = m.time;
    this.passes++;
    m.events.push({ type: 'teleport', soldier: s, from: was, to: mv.pos.clone() });
  }
}

/**
 * VEIL: PHASE STEP (tactical), RIFT (ultimate), TREMOR (passive).
 *
 * Phase Step takes her out of phase for PHASE.duration seconds: bullets pass through, no
 * damage but the ring's, 35% faster, no shooting (the match vetoes fire). Its recharge starts
 * when she is back in phase.
 *
 * Rift: the first press drops end A at her feet and she runs 30% faster while the path is
 * recorded; a second press (or RIFT.maxPath meters, or RIFT.maxStretch seconds) drops end B.
 * Knocked while stretching, the rift collapses. The recharge starts once it is open.
 *
 * Tremor (the local player only): a kit event 'tremor' when an enemy she cannot see aims at
 * her, at most once per enemy every TREMOR.repeat seconds.
 */
export class VeilKit implements Kit {
  readonly legend = 'veil';
  readonly tactical = new Charge(INFO.tactical.cooldown ?? 18, INFO.tactical.charges ?? 1);
  readonly ultimate = new Charge(INFO.ultimate.cooldown ?? 120, 1, 0.35);
  /** The rift being stretched, or null. */
  rift: RiftEffect | null = null;
  /** Run the tremor check (the player's VEIL; bots ignore it). */
  tremorOn: boolean;
  /** Recent tremor warnings, newest last: who aimed, from where, and when (match time). */
  readonly tremors: { from: Soldier; pos: Vector3; at: number }[] = [];
  private wasPhased = false;
  private readonly lastPos = new Vector3();
  private tremorNext = 0;
  private readonly tremorAt = new Map<number, number>();
  private botNext = 0;

  constructor(s: Soldier) {
    this.tremorOn = !s.isBot;
  }

  tick(s: Soldier, m: Match, dt: number, it: Intent) {
    // Phase Step: the match counts s.phased down; the kit starts it and notices it ending.
    if (this.wasPhased && s.phased <= 0) this.cue(s, m, 'phaseOut');
    if (it.tactical && s.state === 'alive' && s.phased <= 0 && this.tactical.use()) {
      s.phased = PHASE.duration;
      m.events.push({ type: 'ability', soldier: s, slot: 'tactical', name: INFO.tactical.name });
      this.cue(s, m, 'phaseIn');
    }
    this.wasPhased = s.phased > 0;
    if (s.phased > 0) {
      s.speedMul *= PHASE.speed;
      this.tactical.active = Math.min(1, s.phased / PHASE.duration);
    } else {
      this.tactical.active = -1;
      this.tactical.tick(dt);
    }

    // Rift.
    if (it.ultimate && s.state === 'alive') {
      if (this.rift) this.finishRift(s, m);
      else if (this.ultimate.use()) this.startRift(s, m);
    }
    const r = this.rift;
    if (r) {
      r.stretchT += dt;
      s.speedMul *= RIFT.stretchSpeed;
      if (r.stretchT >= RIFT.maxStretch) this.finishRift(s, m);
    }
    if (this.rift) this.ultimate.active = Math.max(0, 1 - this.rift.stretchUsed);
    else {
      this.ultimate.active = -1;
      this.ultimate.tick(dt);
    }

    if (this.tremorOn && s.state === 'alive' && m.time >= this.tremorNext) {
      this.tremorNext = m.time + TREMOR.interval;
      this.tremor(s, m);
    }
  }

  /** After moving: record the rift's path. */
  post(s: Soldier, m: Match, _dt: number) {
    const r = this.rift;
    if (!r) return;
    const p = s.mover.pos;
    const step = p.distanceTo(this.lastPos);
    this.lastPos.copy(p);
    // A jump of meters in one tick is a teleport, not running: it does not count.
    if (step < 4) r.pathLen += step;
    r.b.copy(p);
    if (p.distanceTo(r.lastPoint(tmpA)) >= RIFT.sample) r.addPoint(p);
    if (r.pathLen >= RIFT.maxPath) this.finishRift(s, m);
  }

  interrupt(s: Soldier, m: Match) {
    const r = this.rift;
    if (r) {
      // Knocked while stretching: the rift collapses.
      r.state = 'closed';
      this.rift = null;
      stretching.delete(s);
      m.events.push({ type: 'kit', soldier: s, name: 'riftCollapse', pos: r.pos.clone() });
    }
    if (s.phased > 0 || this.wasPhased) {
      s.phased = 0;
      this.cue(s, m, 'phaseOut');
    }
    this.wasPhased = false;
    this.tactical.active = -1;
    this.ultimate.active = -1;
  }

  botUse(s: Soldier, m: Match, sit: BotSituation, it: Intent) {
    const now = m.time;
    if (now < this.botNext) return;
    const p = s.mover.pos;
    const destDist = sit.dest ? Math.hypot(sit.dest.x - p.x, sit.dest.z - p.z) : 0;
    // Phase: badly hurt and still taking fire from someone in sight, or caught crossing open ground.
    if (this.tactical.ready && s.phased <= 0) {
      const cornered = sit.health < 0.45 && sit.sinceHurt < 1 && sit.targetVisible;
      const crossing = sit.sinceHurt < 0.8 && sit.goal !== 'fight' && destDist > 12;
      if (cornered || crossing) {
        it.tactical = true;
        this.botNext = now + 1;
        return;
      }
    }
    // Rift on long ring rotations: start it, drop the far end after about 50 m.
    const r = this.rift;
    if (r) {
      if (r.pathLen >= 50 || (sit.goal !== 'ring' && r.pathLen > 12)) {
        it.ultimate = true;
        this.botNext = now + 1;
      }
      return;
    }
    if (this.ultimate.ready && sit.goal === 'ring' && destDist > 60 && s.mover.onGround && s.phased <= 0) {
      it.ultimate = true;
      this.botNext = now + 1;
    }
  }

  private startRift(s: Soldier, m: Match) {
    const at = groundBelow(m, s.mover.pos, tmpA);
    const r = new RiftEffect(m.nextEffectId(), s, m.time, at);
    this.rift = r;
    stretching.add(s);
    this.lastPos.copy(s.mover.pos);
    m.addEffect(r);
    m.events.push({ type: 'ability', soldier: s, slot: 'ultimate', name: INFO.ultimate.name });
    m.events.push({ type: 'kit', soldier: s, name: 'riftStart', pos: at.clone() });
  }

  /** Drop end B where she stands: the rift opens (or fizzles if the ends are too close). */
  private finishRift(s: Soldier, m: Match) {
    const r = this.rift;
    if (!r) return;
    this.rift = null;
    stretching.delete(s);
    groundBelow(m, s.mover.pos, r.b);
    if (r.lastPoint(tmpA).distanceTo(r.b) > 0.05) r.addPoint(r.b);
    if (r.pos.distanceTo(r.b) < RIFT.minSpan) {
      r.state = 'closed';
      this.ultimate.refund();
      m.events.push({ type: 'kit', soldier: s, name: 'riftFizzle', pos: r.b.clone() });
      return;
    }
    r.open(m);
    m.events.push({ type: 'kit', soldier: s, name: 'riftOpen', pos: r.b.clone() });
  }

  /** An enemy within range aims at her chest from outside her view, with a clear line. */
  private tremor(s: Soldier, m: Match) {
    const chest = tmpA.copy(s.mover.pos).setY(s.mover.pos.y + 1.2);
    const look = s.aimDir(tmpB);
    const myEye = s.eye;
    const ex = myEye.x;
    const ey = myEye.y;
    const ez = myEye.z;
    const aimCos = Math.cos(TREMOR.aim);
    const viewCos = Math.cos(TREMOR.view);
    for (const o of m.soldiers) {
      if (o.team === s.team || o.state !== 'alive') continue;
      const eye = o.eye;
      const to = tmpC.subVectors(chest, eye);
      const d = to.length();
      if (d > TREMOR.range || d < 1) continue;
      to.divideScalar(d);
      const aim = o.aimDir(tmpD);
      if (aim.dot(to) < aimCos) continue;
      // Where the enemy is, seen from her eye, against where she looks.
      const bx = eye.x - ex;
      const by = eye.y - ey;
      const bz = eye.z - ez;
      const bl = Math.hypot(bx, by, bz) || 1;
      if ((bx * look.x + by * look.y + bz * look.z) / bl > viewCos) continue;
      if ((this.tremorAt.get(o.id) ?? -99) > m.time - TREMOR.repeat) continue;
      const from = eye.clone();
      if (!clearLine(m, from, chest)) continue;
      this.tremorAt.set(o.id, m.time);
      this.tremors.push({ from: o, pos: from, at: m.time });
      if (this.tremors.length > 6) this.tremors.shift();
      m.events.push({ type: 'kit', soldier: s, name: 'tremor', pos: from });
    }
  }

  private cue(s: Soldier, m: Match, name: string) {
    m.events.push({ type: 'kit', soldier: s, name, pos: s.mover.pos.clone() });
  }
}

export const makeVeilKit = (s: Soldier, _m: Match): Kit => new VeilKit(s);
