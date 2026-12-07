import { Vector3 } from 'three';

/**
 * The dropship: a straight pass over the island at a fixed height, on a random heading
 * through a point near the middle. Everyone rides it until they jump; at the end of the
 * line anyone still aboard is pushed out.
 */
export const SHIP = {
  /** Height above sea level (RESEARCH 6.5 scales the reference 560 to 700 m to the island). */
  altitude: 240,
  speed: 36,
  /** Half length of the pass, from the island center out. */
  reach: 640,
  /** Jumping opens this many seconds after launch. */
  doorsOpen: 3,
};

export class Dropship {
  readonly from = new Vector3();
  readonly to = new Vector3();
  readonly pos = new Vector3();
  readonly vel = new Vector3();
  readonly dir = new Vector3();
  t = 0;
  readonly duration: number;
  done = false;

  constructor(rand: () => number) {
    const heading = rand() * Math.PI * 2;
    const ox = (rand() - 0.5) * 260;
    const oz = (rand() - 0.5) * 260;
    this.dir.set(Math.cos(heading), 0, Math.sin(heading));
    this.from.set(ox - this.dir.x * SHIP.reach, SHIP.altitude, oz - this.dir.z * SHIP.reach);
    this.to.set(ox + this.dir.x * SHIP.reach, SHIP.altitude, oz + this.dir.z * SHIP.reach);
    this.duration = (2 * SHIP.reach) / SHIP.speed;
    this.vel.copy(this.dir).multiplyScalar(SHIP.speed);
    this.pos.copy(this.from);
  }

  get doorsOpen() {
    return this.t >= SHIP.doorsOpen;
  }

  /** 0..1 along the pass. */
  get progress() {
    return Math.min(1, this.t / this.duration);
  }

  tick(dt: number) {
    if (this.done) return;
    this.t += dt;
    this.pos.lerpVectors(this.from, this.to, this.progress);
    if (this.t >= this.duration) this.done = true;
  }

  /** The time along the pass that comes closest to (x, z), and that distance. */
  closest(x: number, z: number): { t: number; dist: number } {
    const dx = x - this.from.x;
    const dz = z - this.from.z;
    const along = Math.max(0, Math.min(2 * SHIP.reach, dx * this.dir.x + dz * this.dir.z));
    const px = this.from.x + this.dir.x * along;
    const pz = this.from.z + this.dir.z * along;
    return { t: along / SHIP.speed, dist: Math.hypot(x - px, z - pz) };
  }
}
