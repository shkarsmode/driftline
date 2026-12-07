import type { Vector3 } from 'three';
import type { Match } from '../br/match';

/** SPOOR: footprints every soldier leaves while walking, kept for a while for TRACE to read. */
export const SPOOR = {
  /** Seconds a footprint stays readable. */
  life: 40,
  /** Most footprints kept in a match (the oldest go first). */
  cap: 4096,
  /** Meters between prints (left and right feet alternate). */
  stride: 1.0,
  /** Seconds between samples of everyone's position. */
  sample: 1 / 20,
  /** A jump in position longer than this is a teleport, not a walk. */
  teleport: 8,
} as const;

interface Foot {
  x: number;
  y: number;
  z: number;
  side: number;
  /** On the ground at the last sample (the trail continues from x, y, z). */
  down: boolean;
}

/**
 * Every soldier's footprints in one match: a time-ordered ring of SPOOR.cap prints with
 * position, the direction of travel, the ground normal, the time, the team and which foot.
 * Filled a few times a second while any TRACE is in the match (its kit samples it);
 * prints older than SPOOR.life are dropped. Plain typed arrays, so reading it is cheap.
 */
export class SpoorStore {
  readonly x = new Float32Array(SPOOR.cap);
  readonly y = new Float32Array(SPOOR.cap);
  readonly z = new Float32Array(SPOOR.cap);
  /** Unit direction of travel on the ground plane. */
  readonly dx = new Float32Array(SPOOR.cap);
  readonly dz = new Float32Array(SPOOR.cap);
  /** Ground normal (x, z; y is what makes it unit length). */
  readonly nx = new Float32Array(SPOOR.cap);
  readonly nz = new Float32Array(SPOOR.cap);
  /** Match time it was left. */
  readonly t = new Float64Array(SPOOR.cap);
  readonly team = new Int16Array(SPOOR.cap);
  readonly who = new Int16Array(SPOOR.cap);
  /** -1 left foot, 1 right foot. */
  readonly side = new Int8Array(SPOOR.cap);
  /** Next slot to write, and how many prints are live (the newest `size` before `head`). */
  head = 0;
  size = 0;
  /** Bumps on every change (views rebuild from it). */
  version = 0;
  /** Prints recorded since the match began. */
  total = 0;
  private nextSample = -1;
  private readonly feet = new Map<number, Foot>();

  /** Slot of the i-th newest live print (0 = newest). */
  index(i: number): number {
    return (this.head - 1 - i + SPOOR.cap * 2) % SPOOR.cap;
  }

  /** Sample everyone (call every tick; it runs a few times a second). */
  sample(m: Match) {
    const now = m.time;
    if (now < this.nextSample) return;
    this.nextSample = now + SPOOR.sample - 1e-9;
    this.expire(now);
    for (const s of m.soldiers) {
      let f = this.feet.get(s.id);
      if (!f) this.feet.set(s.id, (f = { x: 0, y: 0, z: 0, side: 1, down: false }));
      const mv = s.mover;
      const walking = s.state === 'alive' && mv.onGround && mv.state !== 'zipline' && mv.state !== 'slide' && s.phased <= 0;
      if (!walking) {
        f.down = false;
        continue;
      }
      const p = mv.pos;
      if (!f.down) {
        // Touched down (landed, stood up, stopped sliding): the trail starts here.
        f.x = p.x;
        f.y = p.y;
        f.z = p.z;
        f.down = true;
        continue;
      }
      const ex = p.x - f.x;
      const ez = p.z - f.z;
      let d = Math.hypot(ex, ez);
      if (d > SPOOR.teleport) {
        f.x = p.x;
        f.y = p.y;
        f.z = p.z;
        continue;
      }
      if (d < SPOOR.stride) continue;
      const ux = ex / d;
      const uz = ez / d;
      const n = mv.groundNormal;
      // Lay prints along the way walked since the last one, a stride apart.
      while (d >= SPOOR.stride) {
        const k = SPOOR.stride / d;
        f.x += ux * SPOOR.stride;
        f.z += uz * SPOOR.stride;
        f.y += (p.y - f.y) * k;
        d -= SPOOR.stride;
        f.side = -f.side;
        this.push(f.x, f.y, f.z, ux, uz, n.x, n.z, now, s.team, s.id, f.side);
      }
    }
  }

  private push(
    x: number,
    y: number,
    z: number,
    dx: number,
    dz: number,
    nx: number,
    nz: number,
    t: number,
    team: number,
    who: number,
    side: number,
  ) {
    const i = this.head;
    this.x[i] = x;
    this.y[i] = y;
    this.z[i] = z;
    this.dx[i] = dx;
    this.dz[i] = dz;
    this.nx[i] = nx;
    this.nz[i] = nz;
    this.t[i] = t;
    this.team[i] = team;
    this.who[i] = who;
    this.side[i] = side;
    this.head = (i + 1) % SPOOR.cap;
    if (this.size < SPOOR.cap) this.size++;
    this.total++;
    this.version++;
  }

  /** Drop prints older than SPOOR.life. */
  expire(now: number) {
    const before = this.size;
    while (this.size > 0 && now - this.t[this.index(this.size - 1)] > SPOOR.life) this.size--;
    if (this.size !== before) this.version++;
  }

  /**
   * The newest print within `radius` of `p` left by someone not on `team` in the last
   * `maxAge` seconds, or -1. Newest first, so it stops early.
   */
  freshest(p: Vector3, radius: number, team: number, maxAge: number, now: number): number {
    const r2 = radius * radius;
    for (let i = 0; i < this.size; i++) {
      const k = this.index(i);
      if (now - this.t[k] > maxAge) break;
      if (this.team[k] === team) continue;
      const ex = this.x[k] - p.x;
      const ez = this.z[k] - p.z;
      if (ex * ex + ez * ez <= r2 && Math.abs(this.y[k] - p.y) < 6) return k;
    }
    return -1;
  }

  /** Live prints left by anyone not on `team` (tests and stats). */
  countFor(team: number): number {
    let n = 0;
    for (let i = 0; i < this.size; i++) if (this.team[this.index(i)] !== team) n++;
    return n;
  }
}

const STORES = new WeakMap<Match, SpoorStore>();

/** The footprint store of a match (made on first use). */
export function spoorOf(m: Match): SpoorStore {
  let s = STORES.get(m);
  if (!s) STORES.set(m, (s = new SpoorStore()));
  return s;
}

/** The store if anything has made one (views that should not start it). */
export function spoorIfAny(m: Match): SpoorStore | undefined {
  return STORES.get(m);
}
