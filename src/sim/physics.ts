import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';

export { RAPIER };

let ready: Promise<void> | null = null;
/** Rapier ships as WASM; it must be initialized once before any world is created. */
export function initPhysics(): Promise<void> {
  if (!ready) ready = RAPIER.init();
  return ready;
}

/** Collision group membership bits. */
export const G_WORLD = 1 << 0; // static level geometry
export const G_DYNAMIC = 1 << 1; // physics props, death boxes
export const G_HITBOX = 1 << 2; // character hitboxes (queries only)
export const G_BLOCKER = 1 << 3; // ability shields: block bullets, not movement
export const G_TRIGGER = 1 << 4;
export const G_RAGDOLL = 1 << 5;
export const G_NOGRAPPLE = 1 << 6;

/** Pack membership and filter into a Rapier InteractionGroups value. */
export const groups = (member: number, filter: number) => (((member & 0xffff) << 16) | (filter & 0xffff)) >>> 0;

/** What a movement hull collides with. */
export const MOVE_FILTER = groups(0xffff, G_WORLD | G_DYNAMIC);
/** What bullets and the grapple hook hit. */
export const SHOT_FILTER = groups(0xffff, G_WORLD | G_DYNAMIC | G_BLOCKER);

export type SurfaceType = 'concrete' | 'metal' | 'dirt' | 'grass' | 'wood' | 'rock' | 'sand' | 'glass';

export interface ColliderInfo {
  surface: SurfaceType;
  /** False for surfaces the grapple cannot attach to (glass, energy fields). */
  grapple: boolean;
  tag?: string;
  owner?: unknown;
}

export interface RayHit {
  distance: number;
  point: Vector3;
  normal: Vector3;
  collider: RAPIER.Collider;
  info: ColliderInfo;
}

const DEFAULT_INFO: ColliderInfo = { surface: 'concrete', grapple: true };

export class PhysicsWorld {
  readonly world: RAPIER.World;
  readonly info = new Map<number, ColliderInfo>();
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
  private readonly hit: RayHit = {
    distance: 0,
    point: new Vector3(),
    normal: new Vector3(),
    collider: null as unknown as RAPIER.Collider,
    info: DEFAULT_INFO,
  };

  constructor(
    gravity = -9.81,
    readonly timestep = 1 / 120,
  ) {
    this.world = new RAPIER.World({ x: 0, y: gravity, z: 0 });
    this.world.timestep = timestep;
  }

  private register(desc: RAPIER.ColliderDesc, info?: Partial<ColliderInfo>, member = G_WORLD, body?: RAPIER.RigidBody) {
    desc.setCollisionGroups(groups(member, 0xffff));
    desc.setFriction(0.6);
    const c = this.world.createCollider(desc, body);
    this.info.set(c.handle, { ...DEFAULT_INFO, ...info });
    return c;
  }

  addBox(center: Vector3, half: Vector3, quat?: Quaternion, info?: Partial<ColliderInfo>, member = G_WORLD) {
    const d = RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z).setTranslation(center.x, center.y, center.z);
    if (quat) d.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });
    return this.register(d, info, member);
  }

  addConvexHull(points: Float32Array, info?: Partial<ColliderInfo>, member = G_WORLD) {
    const d = RAPIER.ColliderDesc.convexHull(points);
    if (!d) throw new Error('convex hull failed');
    return this.register(d, info, member);
  }

  addTrimesh(vertices: Float32Array, indices: Uint32Array, info?: Partial<ColliderInfo>, member = G_WORLD) {
    const d = RAPIER.ColliderDesc.trimesh(vertices, indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES);
    return this.register(d, info, member);
  }

  /** Heightfield: heights is column-major (nrows+1)*(ncols+1); scale is total size. Centered on `center`. */
  addHeightfield(
    nrows: number,
    ncols: number,
    heights: Float32Array,
    scale: Vector3,
    center: Vector3,
    info?: Partial<ColliderInfo>,
  ) {
    const d = RAPIER.ColliderDesc.heightfield(nrows, ncols, heights, { x: scale.x, y: scale.y, z: scale.z }).setTranslation(
      center.x,
      center.y,
      center.z,
    );
    return this.register(d, info, G_WORLD);
  }

  addCylinder(
    center: Vector3,
    halfHeight: number,
    radius: number,
    quat?: Quaternion,
    info?: Partial<ColliderInfo>,
    member = G_WORLD,
  ) {
    const d = RAPIER.ColliderDesc.cylinder(halfHeight, radius).setTranslation(center.x, center.y, center.z);
    if (quat) d.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });
    return this.register(d, info, member);
  }

  remove(c: RAPIER.Collider) {
    this.info.delete(c.handle);
    this.world.removeCollider(c, true);
  }

  infoOf(c: RAPIER.Collider): ColliderInfo {
    return this.info.get(c.handle) ?? DEFAULT_INFO;
  }

  step() {
    this.world.step();
  }

  /**
   * Raycast against the world. Returns a shared hit object (copy it if you keep it).
   */
  raycast(origin: Vector3, dir: Vector3, maxDist: number, filter = SHOT_FILTER, exclude?: RAPIER.Collider): RayHit | null {
    this.ray.origin = { x: origin.x, y: origin.y, z: origin.z };
    this.ray.dir = { x: dir.x, y: dir.y, z: dir.z };
    const r = this.world.castRayAndGetNormal(this.ray, maxDist, true, undefined, filter, exclude);
    if (!r) return null;
    const h = this.hit;
    h.distance = r.timeOfImpact;
    h.point.copy(origin).addScaledVector(dir, r.timeOfImpact);
    h.normal.set(r.normal.x, r.normal.y, r.normal.z);
    h.collider = r.collider;
    h.info = this.infoOf(r.collider);
    return h;
  }
}
