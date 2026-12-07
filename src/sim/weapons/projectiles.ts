import { Vector3 } from 'three';
import type { PhysicsWorld, SurfaceType } from '../physics';
import { type HitTarget, type HitZone, raycastTargets } from '../combat/hitbox';
import { BULLET_GRAVITY, type WeaponDef, zoneDamage } from './defs';

/**
 * Bullets are real projectiles (RESEARCH 5.7): muzzle speed, gravity as a multiple of the
 * 750 u/s^2 base, a small linear drag, and for snipers a hit radius that grows in flight.
 * Each tick a projectile sweeps the segment it travels against the level (Rapier ray)
 * and against character capsules; the nearest hit wins.
 */
export interface Projectile {
  id: number;
  alive: boolean;
  def: WeaponDef;
  owner: number;
  team: number;
  pos: Vector3;
  prev: Vector3;
  vel: Vector3;
  /** Where the shot left from, for the tracer and distance checks. */
  origin: Vector3;
  age: number;
  travelled: number;
  tracer: boolean;
}

export interface ProjectileHit {
  projectile: Projectile;
  /** 'shield': stopped by an ability barrier (a dome, a gun shield); `blocker` says which. */
  kind: 'world' | 'target' | 'shield';
  point: Vector3;
  normal: Vector3;
  /** Path length from the muzzle to the hit. */
  distance: number;
  time: number;
  surface: SurfaceType;
  target?: HitTarget;
  zone?: HitZone;
  /** Damage after the zone multiplier (before shields). */
  damage: number;
  /** The barrier that stopped it, for kind 'shield'. */
  blocker?: unknown;
}

/** Extra barriers bullets cannot pass (ability shields): where on the segment it stops, or null. */
export type ShotBlocker = (
  p: Projectile,
  from: Vector3,
  dir: Vector3,
  len: number,
) => { distance: number; normal: Vector3; blocker: unknown } | null;

export const MAX_FLIGHT_TIME = 3;
export const MAX_FLIGHT_DIST = 1500;

const seg = new Vector3();
const dir = new Vector3();

/** Hit radius at a flight time from a piecewise linear growth table. */
export function hitRadius(def: WeaponDef, age: number): number {
  const g = def.hitGrow;
  if (!g) return 0;
  if (age >= g[g.length - 1][0]) return g[g.length - 1][1];
  for (let i = 1; i < g.length; i++) {
    if (age <= g[i][0]) {
      const [t0, r0] = g[i - 1];
      const [t1, r1] = g[i];
      return r0 + ((r1 - r0) * (age - t0)) / Math.max(1e-6, t1 - t0);
    }
  }
  return 0;
}

export class Projectiles {
  readonly list: Projectile[] = [];
  readonly events: ProjectileHit[] = [];
  /** Projectiles spawned this tick (for tracers and sound). */
  readonly spawned: Projectile[] = [];
  /** Optional ability barriers, consulted after the level and before characters. */
  blocker: ShotBlocker | null = null;
  private nextId = 1;

  constructor(private readonly phys: PhysicsWorld | null) {}

  spawn(def: WeaponDef, origin: Vector3, direction: Vector3, owner: number, team: number, tracer = true): Projectile {
    let p = this.list.find((q) => !q.alive);
    if (!p) {
      p = {
        id: 0,
        alive: false,
        def,
        owner,
        team,
        pos: new Vector3(),
        prev: new Vector3(),
        vel: new Vector3(),
        origin: new Vector3(),
        age: 0,
        travelled: 0,
        tracer,
      };
      this.list.push(p);
    }
    p.id = this.nextId++;
    p.alive = true;
    p.def = def;
    p.owner = owner;
    p.team = team;
    p.pos.copy(origin);
    p.prev.copy(origin);
    p.origin.copy(origin);
    p.vel.copy(direction).normalize().multiplyScalar(def.speed);
    p.age = 0;
    p.travelled = 0;
    p.tracer = tracer;
    this.spawned.push(p);
    return p;
  }

  get active(): number {
    let n = 0;
    for (const p of this.list) if (p.alive) n++;
    return n;
  }

  tick(dt: number, targets: Iterable<HitTarget>) {
    for (const p of this.list) {
      if (!p.alive) continue;
      this.step(p, dt, targets);
    }
  }

  private step(p: Projectile, dt: number, targets: Iterable<HitTarget>) {
    const g = BULLET_GRAVITY * p.def.gravityScale;
    p.prev.copy(p.pos);
    // Exact constant-acceleration step, then drag on the new velocity.
    p.pos.x += p.vel.x * dt;
    p.pos.y += p.vel.y * dt - 0.5 * g * dt * dt;
    p.pos.z += p.vel.z * dt;
    p.vel.y -= g * dt;
    if (p.def.drag > 0) p.vel.multiplyScalar(Math.exp(-p.def.drag * dt));
    p.age += dt;

    seg.subVectors(p.pos, p.prev);
    const len = seg.length();
    if (len < 1e-9) return;
    dir.copy(seg).divideScalar(len);

    let bestDist = len;
    let hit: ProjectileHit | null = null;
    const world = this.phys?.raycast(p.prev, dir, len);
    if (world) {
      bestDist = world.distance;
      hit = {
        projectile: p,
        kind: 'world',
        point: world.point.clone(),
        normal: world.normal.clone(),
        distance: p.travelled + world.distance,
        time: p.age - dt + (dt * world.distance) / len,
        surface: world.info.surface,
        damage: 0,
      };
    }
    const shield = this.blocker?.(p, p.prev, dir, bestDist);
    if (shield && shield.distance < bestDist) {
      bestDist = shield.distance;
      hit = {
        projectile: p,
        kind: 'shield',
        point: p.prev.clone().addScaledVector(dir, shield.distance),
        normal: shield.normal.clone(),
        distance: p.travelled + shield.distance,
        time: p.age - dt + (dt * shield.distance) / len,
        surface: 'glass',
        damage: zoneDamage(p.def, 'body', p.travelled + shield.distance),
        blocker: shield.blocker,
      };
    }
    const th = raycastTargets(p.prev, dir, bestDist, targets, hitRadius(p.def, p.age), p.team);
    if (th) {
      const point = p.prev.clone().addScaledVector(dir, th.distance);
      const distance = p.travelled + th.distance;
      hit = {
        projectile: p,
        kind: 'target',
        point,
        normal: dir.clone().negate(),
        distance,
        time: p.age - dt + (dt * th.distance) / len,
        surface: 'metal',
        target: th.target,
        zone: th.zone,
        damage: zoneDamage(p.def, th.zone, distance),
      };
    }
    if (hit) {
      p.alive = false;
      p.pos.copy(hit.point);
      p.travelled = hit.distance;
      this.events.push(hit);
      return;
    }
    p.travelled += len;
    if (p.age > MAX_FLIGHT_TIME || p.travelled > MAX_FLIGHT_DIST) p.alive = false;
  }

  clear() {
    for (const p of this.list) p.alive = false;
    this.events.length = 0;
    this.spawned.length = 0;
  }
}
