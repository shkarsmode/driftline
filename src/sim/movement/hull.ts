import { Vector3 } from 'three';
import { MOVE_FILTER, PhysicsWorld, RAPIER } from '../physics';

/**
 * Swept collision for a character hull.
 *
 * The hull is a rounded cylinder: a flat bottom like a Source engine box hull (so you can
 * stand on ledge corners and the ground normal is the real face normal), but rotationally
 * symmetric and with a small rounded rim that rides over tiny seams instead of snagging.
 *
 * Positions passed in are FEET positions (bottom center of the hull).
 */
export const SKIN = 0.004;
const BORDER = 0.04;

export interface HullHit {
  distance: number;
  normal: Vector3;
  point: Vector3;
  collider: RAPIER.Collider | null;
}

export function makeHit(): HullHit {
  return { distance: 0, normal: new Vector3(), point: new Vector3(), collider: null };
}

const IDENT = { x: 0, y: 0, z: 0, w: 1 };

export class Hull {
  private shapes = new Map<number, RAPIER.RoundCylinder>();
  private readonly center = { x: 0, y: 0, z: 0 };
  private readonly vel = { x: 0, y: 0, z: 0 };
  private readonly tmp = new Vector3();
  filter = MOVE_FILTER;
  /** Optional collider to ignore (a character's own blocker). */
  exclude?: RAPIER.Collider;

  constructor(
    readonly phys: PhysicsWorld,
    readonly radius: number,
  ) {}

  shape(height: number): RAPIER.RoundCylinder {
    const key = Math.round(height * 1000);
    let s = this.shapes.get(key);
    if (!s) {
      s = new RAPIER.RoundCylinder(height / 2 - BORDER, this.radius - BORDER, BORDER);
      this.shapes.set(key, s);
    }
    return s;
  }

  private setCenter(feet: Vector3, height: number) {
    this.center.x = feet.x;
    this.center.y = feet.y + height / 2;
    this.center.z = feet.z;
  }

  /**
   * Sweep the hull from `feet` along unit `dir` up to `maxDist`.
   * On hit, fills `out` with the travel distance that keeps SKIN clearance and the surface normal.
   */
  cast(feet: Vector3, height: number, dir: Vector3, maxDist: number, out: HullHit): boolean {
    if (maxDist <= 0) return false;
    this.setCenter(feet, height);
    this.vel.x = dir.x;
    this.vel.y = dir.y;
    this.vel.z = dir.z;
    const hit = this.phys.world.castShape(
      this.center,
      IDENT,
      this.vel,
      this.shape(height),
      SKIN,
      maxDist,
      false,
      undefined,
      this.filter,
      this.exclude,
    );
    if (!hit) return false;
    out.distance = Math.max(0, hit.time_of_impact);
    out.normal.set(hit.normal1.x, hit.normal1.y, hit.normal1.z);
    if (out.normal.lengthSq() < 1e-8) out.normal.copy(dir).negate();
    else out.normal.normalize();
    out.point.set(hit.witness1.x, hit.witness1.y, hit.witness1.z);
    out.collider = hit.collider;
    return true;
  }

  overlaps(feet: Vector3, height: number, shrink = 0): boolean {
    this.setCenter(feet, height);
    let found = false;
    const shape =
      shrink > 0
        ? new RAPIER.RoundCylinder(height / 2 - BORDER - shrink, this.radius - BORDER - shrink, BORDER)
        : this.shape(height);
    this.phys.world.intersectionsWithShape(
      this.center,
      IDENT,
      shape,
      () => {
        found = true;
        return false;
      },
      undefined,
      this.filter,
      this.exclude,
    );
    return found;
  }

  /**
   * Push the hull out of any geometry it starts inside. Returns true if it moved.
   * Uses per-collider contact queries, iterated a few times for corners.
   */
  depenetrate(feet: Vector3, height: number, iterations = 4): boolean {
    let moved = false;
    const shape = this.shape(height);
    for (let it = 0; it < iterations; it++) {
      this.setCenter(feet, height);
      let worstDepth = 0;
      const push = this.tmp.set(0, 0, 0);
      this.phys.world.intersectionsWithShape(
        this.center,
        IDENT,
        shape,
        (c) => {
          const contact = c.contactShape(shape, this.center, IDENT, 0);
          if (contact && contact.distance < 0) {
            const depth = -contact.distance + SKIN * 2;
            push.x += contact.normal1.x * depth;
            push.y += contact.normal1.y * depth;
            push.z += contact.normal1.z * depth;
            worstDepth = Math.max(worstDepth, depth);
          }
          return true;
        },
        undefined,
        this.filter,
        this.exclude,
      );
      if (worstDepth <= 0) break;
      feet.add(push);
      moved = true;
    }
    return moved;
  }
}
