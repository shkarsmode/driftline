/**
 * The ring (RESEARCH 5.6), scaled from the reference schedule to a 10-duo match on an
 * island about 850 m across: the same six rounds, the same damage per 1.5 s tick (a
 * percent of max health that skips shields), waits and closes shortened so a match runs
 * about 11 minutes after the drop. Each next circle lies inside the current one, its
 * center biased toward land.
 */

export interface RingRound {
  /** Seconds before the shrink starts, and seconds the shrink takes. */
  wait: number;
  close: number;
  /** Radius when this round's shrink ends. */
  radius: number;
  /** Health lost per tick outside the ring during this round. */
  damage: number;
}

export const RING_TICK = 1.5;
export const RING_START_RADIUS = 640;

export const RING_ROUNDS: RingRound[] = [
  { wait: 75, close: 90, radius: 330, damage: 3 },
  { wait: 70, close: 50, radius: 200, damage: 4 },
  { wait: 60, close: 40, radius: 115, damage: 10 },
  { wait: 50, close: 35, radius: 60, damage: 15 },
  { wait: 40, close: 30, radius: 25, damage: 20 },
  { wait: 30, close: 45, radius: 0, damage: 25 },
];

export interface Circle {
  x: number;
  z: number;
  r: number;
}

export class Ring {
  /** Round index 0..5; the damage of round i applies from its wait onward. */
  round = 0;
  phase: 'wait' | 'close' | 'done' = 'wait';
  /** Seconds into the current phase. */
  t = 0;
  /** The circle now, where this round's shrink starts, and where it ends. */
  readonly now: Circle;
  readonly from: Circle;
  readonly to: Circle;

  constructor(
    private readonly rand: () => number,
    /** Is a point good ground for a ring center (on land, not in the sea)? */
    private readonly goodCenter: (x: number, z: number) => boolean,
    readonly rounds: RingRound[] = RING_ROUNDS,
    start: Circle = { x: 0, z: 0, r: RING_START_RADIUS },
  ) {
    this.now = { ...start };
    this.from = { ...start };
    this.to = this.pickNext(start, rounds[0].radius);
  }

  get current(): RingRound {
    return this.rounds[Math.min(this.round, this.rounds.length - 1)];
  }

  /** Seconds left in the current phase. */
  get timeLeft(): number {
    if (this.phase === 'done') return 0;
    return Math.max(0, (this.phase === 'wait' ? this.current.wait : this.current.close) - this.t);
  }

  /** Damage per tick outside the ring right now. */
  get damage(): number {
    return this.current.damage;
  }

  outside(x: number, z: number): boolean {
    return Math.hypot(x - this.now.x, z - this.now.z) > this.now.r;
  }

  /** Distance from a point to the safe area (0 inside). */
  distanceOutside(x: number, z: number): number {
    return Math.max(0, Math.hypot(x - this.now.x, z - this.now.z) - this.now.r);
  }

  tick(dt: number) {
    if (this.phase === 'done') return;
    this.t += dt;
    const r = this.current;
    if (this.phase === 'wait') {
      if (this.t >= r.wait) {
        this.phase = 'close';
        this.t -= r.wait;
      }
    }
    if (this.phase === 'close') {
      const k = Math.min(1, this.t / r.close);
      // Linear shrink of the radius, the center sliding along with it.
      this.now.x = this.from.x + (this.to.x - this.from.x) * k;
      this.now.z = this.from.z + (this.to.z - this.from.z) * k;
      this.now.r = this.from.r + (this.to.r - this.from.r) * k;
      if (k >= 1) {
        this.t -= r.close;
        if (this.round + 1 >= this.rounds.length) {
          this.phase = 'done';
          return;
        }
        this.round++;
        this.phase = 'wait';
        Object.assign(this.from, this.to);
        Object.assign(this.to, this.pickNext(this.from, this.current.radius));
      }
    }
  }

  /** A circle of radius r inside `outer`, its center on good ground when possible. */
  private pickNext(outer: Circle, r: number): Circle {
    const slack = Math.max(0, outer.r - r);
    let best: Circle | null = null;
    for (let i = 0; i < 40; i++) {
      const a = this.rand() * Math.PI * 2;
      const d = Math.sqrt(this.rand()) * slack;
      const x = outer.x + Math.cos(a) * d;
      const z = outer.z + Math.sin(a) * d;
      best = { x, z, r };
      if (this.goodCenter(x, z)) break;
    }
    return best ?? { x: outer.x, z: outer.z, r };
  }
}
