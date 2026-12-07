import { Euler, Quaternion, Vector3 } from 'three';
import type { Prim, V3, ZiplineDef } from '../levels/types';
import { rng } from '../sim/weapons/recoil';
import { distToPolyline, GORGE, type Island, type Poi, POIS, QUARRY_PIT, ROADS, roadDistance } from './island';

/** Floor to floor height, wall and slab thickness, and the openings, in meters. */
export const FLOOR_H = 3.6;
const WALL_T = 0.3;
const SLAB_T = 0.3;
const DOOR_W = 1.6;
const DOOR_H = 2.55;
const WIN_W = 1.7;
const WIN_LO = 1.05;
const WIN_HI = 2.35;
const DEG = Math.PI / 180;

export interface LootSpot {
  pos: V3;
  /** 0 normal, 1 good, 2 high tier. */
  tier: number;
}

export interface MapChunk {
  name: string;
  prims: Prim[];
}

/** A placement frame: origin on the ground and a yaw in degrees (+z local is the front). */
export class Frame {
  constructor(
    readonly x: number,
    readonly y: number,
    readonly z: number,
    readonly yaw = 0,
  ) {}

  /** Local to world. */
  p(lx: number, ly: number, lz: number): V3 {
    const r = this.yaw * DEG;
    const c = Math.cos(r);
    const s = Math.sin(r);
    return [this.x + lx * c + lz * s, this.y + ly, this.z - lx * s + lz * c];
  }

  child(lx: number, ly: number, lz: number, dyaw = 0): Frame {
    const [x, y, z] = this.p(lx, ly, lz);
    return new Frame(x, y, z, this.yaw + dyaw);
  }
}

const UP = new Vector3(0, 1, 0);
const tmpQ = new Quaternion();
const tmpQ2 = new Quaternion();
const tmpE = new Euler();

/** Collects primitives, loot spots and ziplines for the island, grouped into named chunks. */
export class MapBuilder {
  readonly chunks: MapChunk[] = [];
  readonly loot: LootSpot[] = [];
  readonly ziplines: ZiplineDef[] = [];
  readonly labels: { text: string; pos: V3; size?: number }[] = [];
  private cur: MapChunk;
  /** Loot tier of the area being built. */
  tier = 0;

  constructor(readonly island: Island) {
    this.cur = { name: 'misc', prims: [] };
    this.chunks.push(this.cur);
  }

  chunk(name: string) {
    let c = this.chunks.find((k) => k.name === name);
    if (!c) {
      c = { name, prims: [] };
      this.chunks.push(c);
    }
    this.cur = c;
  }

  add(p: Prim) {
    this.cur.prims.push(p);
  }

  /** Box centered at a local point; `tilt` is an extra local rotation in degrees (x, y, z). */
  box(
    f: Frame,
    lx: number,
    ly: number,
    lz: number,
    sx: number,
    sy: number,
    sz: number,
    mat: string,
    tilt?: V3,
    extra?: Partial<Prim>,
  ) {
    if (sx <= 0.01 || sy <= 0.01 || sz <= 0.01) return;
    let rot: V3 = [0, f.yaw, 0];
    if (tilt) {
      tmpQ.setFromAxisAngle(UP, f.yaw * DEG);
      tmpQ2.setFromEuler(tmpE.set(tilt[0] * DEG, tilt[1] * DEG, tilt[2] * DEG, 'YXZ'));
      tmpQ.multiply(tmpQ2);
      tmpE.setFromQuaternion(tmpQ, 'XYZ');
      rot = [tmpE.x / DEG, tmpE.y / DEG, tmpE.z / DEG];
    }
    this.add({ kind: 'box', center: f.p(lx, ly, lz), size: [sx, sy, sz], rot, mat, ...(extra as object) } as Prim);
  }

  /** Ramp rising toward local +z by default; `dir` turns it (degrees, local). */
  ramp(f: Frame, lx: number, ly: number, lz: number, w: number, h: number, len: number, dir: number, mat = 'floor') {
    this.add({ kind: 'wedge', center: f.p(lx, ly + h / 2, lz), size: [w, h, len], rotY: f.yaw + dir, mat });
  }

  cyl(f: Frame, lx: number, ly: number, lz: number, r: number, h: number, mat: string, segments = 20, extra?: Partial<Prim>) {
    this.add({
      kind: 'cylinder',
      center: f.p(lx, ly + h / 2, lz),
      radius: r,
      height: h,
      mat,
      segments,
      ...(extra as object),
    } as Prim);
  }

  rock(x: number, z: number, sx: number, sy: number, sz: number, seed: number, rotY = 0, sink = 0.35) {
    const y = this.island.heightAt(x, z) + sy * (1 - sink) - sy * 0.3;
    this.add({ kind: 'rock', center: [x, y, z], size: [sx, sy, sz], rotY, seed, mat: 'rock', surface: 'rock' });
  }

  lootAt(f: Frame, lx: number, ly: number, lz: number, bonus = 0) {
    this.loot.push({ pos: f.p(lx, ly + 0.05, lz), tier: Math.min(2, this.tier + bonus) });
  }

  zip(a: V3, b: V3, vertical = false) {
    this.ziplines.push({ a, b, vertical });
  }

  /** A frame on the terrain at (x, z), at the highest ground under a footprint radius. */
  ground(x: number, z: number, yaw = 0, footprint = 0): Frame {
    let y = this.island.heightAt(x, z);
    if (footprint > 0)
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [0.7, 0.7],
        [-0.7, 0.7],
        [0.7, -0.7],
        [-0.7, -0.7],
      ])
        y = Math.max(y, this.island.heightAt(x + dx * footprint, z + dz * footprint));
    return new Frame(x, y, z, yaw);
  }

  // ---------------------------------------------------------------- walls and buildings

  /**
   * A straight wall from local (x0, z) to (x1, z) along x, or along z when `alongZ`, from y0 up
   * `h`, with openings cut out (position along the wall, width, bottom, top).
   */
  wall(
    f: Frame,
    a0: number,
    a1: number,
    c: number,
    y0: number,
    h: number,
    openings: { at: number; w: number; lo: number; hi: number }[],
    mat: string,
    alongZ = false,
    t = WALL_T,
  ) {
    const piece = (s0: number, s1: number, yy0: number, yy1: number) => {
      if (s1 - s0 < 0.02 || yy1 - yy0 < 0.02) return;
      const mid = (s0 + s1) / 2;
      const len = s1 - s0;
      if (alongZ) this.box(f, c, (yy0 + yy1) / 2, mid, t, yy1 - yy0, len, mat);
      else this.box(f, mid, (yy0 + yy1) / 2, c, len, yy1 - yy0, t, mat);
    };
    const ops = [...openings].sort((p, q) => p.at - q.at);
    let s = a0;
    for (const o of ops) {
      const o0 = Math.max(a0, o.at - o.w / 2);
      const o1 = Math.min(a1, o.at + o.w / 2);
      if (o1 <= o0) continue;
      piece(s, o0, y0, y0 + h);
      if (o.lo > 0) piece(o0, o1, y0, y0 + o.lo);
      if (o.hi < h) piece(o0, o1, y0 + o.hi, y0 + h);
      s = o1;
    }
    piece(s, a1, y0, y0 + h);
  }

  /** Floor slab inside x0..x1, z0..z1 at top height y, with an optional rectangular hole. */
  slab(
    f: Frame,
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    y: number,
    mat: string,
    hole?: [number, number, number, number],
  ) {
    const put = (a0: number, a1: number, b0: number, b1: number) => {
      if (a1 - a0 < 0.05 || b1 - b0 < 0.05) return;
      this.box(f, (a0 + a1) / 2, y - SLAB_T / 2, (b0 + b1) / 2, a1 - a0, SLAB_T, b1 - b0, mat);
    };
    if (!hole) return put(x0, x1, z0, z1);
    const [hx0, hx1, hz0, hz1] = hole;
    put(x0, x1, hz1, z1);
    put(x0, x1, z0, hz0);
    put(x0, hx0, hz0, hz1);
    put(hx1, x1, hz0, hz1);
  }

  /** Window and door layout for one side of a building. */
  private openings(len: number, door: boolean, groundFloor: boolean, rnd: () => number, doorAt = 0) {
    const ops: { at: number; w: number; lo: number; hi: number }[] = [];
    if (door) ops.push({ at: doorAt, w: DOOR_W, lo: 0, hi: DOOR_H });
    const n = Math.floor((len - 1.6) / 3.6);
    for (let i = 0; i < n; i++) {
      const at = -len / 2 + ((i + 0.5) * len) / n;
      if (ops.some((o) => Math.abs(o.at - at) < (o.w + WIN_W) / 2 + 0.5)) continue;
      if (rnd() < (groundFloor ? 0.25 : 0.15)) continue;
      ops.push({ at, w: WIN_W, lo: WIN_LO, hi: WIN_HI });
    }
    return ops;
  }

  /**
   * A house or office: `floors` stories with doors, windows, an inner stair along the back wall
   * and an optional stair onto a walled roof. Loot spots go on every floor.
   */
  house(
    f: Frame,
    w: number,
    d: number,
    floors: number,
    opts: { wall?: string; trim?: string; roof?: boolean; doors?: ('front' | 'back' | 'left' | 'right')[]; seed?: number } = {},
  ) {
    const rnd = rng(opts.seed ?? Math.floor((f.x * 13 + f.z * 7) * 100));
    const wallMat = opts.wall ?? 'wall';
    const trim = opts.trim ?? 'dark';
    const doors = opts.doors ?? ['front'];
    const roofAccess = opts.roof ?? floors > 1;
    const hx = w / 2;
    const hz = d / 2;
    // Foundation reaching into the ground so slopes never show a gap.
    this.box(f, 0, -0.6, 0, w + 0.4, 1.4, d + 0.4, 'concrete');
    const stairW = 1.3;
    const stairLen = Math.min(5.2, w - 2 * WALL_T - 1.6);
    const sx0 = -hx + WALL_T + 0.3;
    const sz = -hz + WALL_T + stairW / 2 + 0.05;
    const levels = floors + (roofAccess ? 1 : 0);
    for (let fl = 0; fl < floors; fl++) {
      const y0 = fl * FLOOR_H;
      const g = fl === 0;
      const sideLenX = w;
      const sideLenZ = d - 2 * WALL_T;
      this.wall(f, -hx, hx, hz - WALL_T / 2, y0, FLOOR_H, this.openings(sideLenX, g && doors.includes('front'), g, rnd), wallMat);
      this.wall(
        f,
        -hx,
        hx,
        -hz + WALL_T / 2,
        y0,
        FLOOR_H,
        this.openings(sideLenX, g && doors.includes('back'), g, rnd, hx * 0.4),
        wallMat,
      );
      this.wall(
        f,
        -hz + WALL_T,
        hz - WALL_T,
        -hx + WALL_T / 2,
        y0,
        FLOOR_H,
        this.openings(sideLenZ, g && doors.includes('left'), g, rnd),
        wallMat,
        true,
      );
      this.wall(
        f,
        -hz + WALL_T,
        hz - WALL_T,
        hx - WALL_T / 2,
        y0,
        FLOOR_H,
        this.openings(sideLenZ, g && doors.includes('right'), g, rnd),
        wallMat,
        true,
      );
      // Trim band at the floor line.
      if (fl > 0) {
        this.box(f, 0, y0, hz + 0.05, w + 0.1, 0.28, 0.12, trim);
        this.box(f, 0, y0, -hz - 0.05, w + 0.1, 0.28, 0.12, trim);
        this.box(f, -hx - 0.05, y0, 0, 0.12, 0.28, d + 0.1, trim);
        this.box(f, hx + 0.05, y0, 0, 0.12, 0.28, d + 0.1, trim);
      }
      // Stair up to the next level (floor above, or the roof).
      const hasStair = fl + 1 < levels && stairLen > 3;
      if (hasStair) this.ramp(f, sx0 + stairLen / 2, y0, sz, stairW, FLOOR_H, stairLen, 90, 'dark');
      // Slab above this floor, with the stairwell open.
      const top = y0 + FLOOR_H;
      const hole: [number, number, number, number] | undefined = hasStair
        ? [sx0 - 0.1, sx0 + stairLen + 0.2, sz - stairW / 2 - 0.1, sz + stairW / 2 + 0.15]
        : undefined;
      if (fl + 1 < floors) this.slab(f, -hx + WALL_T, hx - WALL_T, -hz + WALL_T, hz - WALL_T, top, 'floor', hole);
      else {
        // Roof slab over the walls.
        this.slab(
          f,
          -hx - 0.15,
          hx + 0.15,
          -hz - 0.15,
          hz + 0.15,
          top + SLAB_T,
          roofAccess ? 'floor' : 'dark',
          roofAccess ? hole : undefined,
        );
        if (roofAccess) {
          const ph = 1.0;
          this.box(f, 0, top + SLAB_T + ph / 2, hz + 0.05, w + 0.3, ph, 0.25, trim);
          this.box(f, 0, top + SLAB_T + ph / 2, -hz - 0.05, w + 0.3, ph, 0.25, trim);
          this.box(f, -hx - 0.05, top + SLAB_T + ph / 2, 0, 0.25, ph, d + 0.3, trim);
          this.box(f, hx + 0.05, top + SLAB_T + ph / 2, 0, 0.25, ph, d + 0.3, trim);
          this.lootAt(f, hx - 1.2, top + SLAB_T, hz - 1.2, 1);
        } else {
          // A gable roof (two wedges meeting at a ridge along x): walkable at about 28 degrees.
          const hd = d / 2 + 0.45;
          const rh = hd * 0.53;
          this.ramp(f, 0, top + SLAB_T, -hd / 2, w + 0.7, rh, hd, 0, 'dark');
          this.ramp(f, 0, top + SLAB_T, hd / 2, w + 0.7, rh, hd, 180, 'dark');
        }
      }
      // Loot on this floor, away from the stair.
      this.lootAt(f, hx - 1.3, y0, hz - 1.3);
      if (w * d > 70) this.lootAt(f, -hx + 1.4, y0, hz - 1.4);
    }
  }

  /** A parked car: body, cabin and wheels. Solid, a good piece of waist-high cover. */
  vehicle(f: Frame, lx: number, lz: number, yaw: number, color: string) {
    const c = f.child(lx, 0, lz, yaw);
    this.box(c, 0, 0.72, 0, 1.9, 0.78, 4.3, color);
    this.box(c, 0, 1.42, 0.35, 1.72, 0.66, 2.3, 'dark');
    this.box(c, 0, 0.55, -2.18, 1.8, 0.3, 0.12, 'dark');
    for (const [wx, wz] of [
      [-0.88, -1.35],
      [0.88, -1.35],
      [-0.88, 1.35],
      [0.88, 1.35],
    ])
      this.cyl(c, wx, 0, wz, 0.36, 0.3, 'dark', 10, {
        center: c.p(wx, 0.36, wz),
        rot: [0, c.yaw, 90],
        noCollide: true,
      } as Partial<Prim>);
  }

  /** A one-room shed with a door and a gable roof. */
  shed(f: Frame, w: number, d: number, wall: string, seed: number) {
    this.house(f, w, d, 1, { wall, trim: 'dark', doors: ['front'], roof: false, seed });
  }

  /** A tall hall with big doors, a mezzanine along the back and crates for cover. */
  warehouse(f: Frame, w: number, d: number, h: number, opts: { wall?: string; seed?: number } = {}) {
    const rnd = rng(opts.seed ?? 3);
    const wallMat = opts.wall ?? 'metal';
    const hx = w / 2;
    const hz = d / 2;
    this.box(f, 0, -0.6, 0, w + 0.4, 1.4, d + 0.4, 'concrete');
    const big = { w: 4.6, lo: 0, hi: 4.6 };
    const high = (len: number) => {
      const ops: { at: number; w: number; lo: number; hi: number }[] = [];
      for (let a = -len / 2 + 3; a < len / 2 - 2; a += 4.5) ops.push({ at: a, w: 2.4, lo: h - 2.3, hi: h - 0.9 });
      return ops;
    };
    this.wall(f, -hx, hx, hz - WALL_T / 2, 0, h, [{ at: 0, ...big }, ...high(w).filter((o) => Math.abs(o.at) > 3.5)], wallMat);
    this.wall(
      f,
      -hx,
      hx,
      -hz + WALL_T / 2,
      0,
      h,
      [{ at: hx * 0.45, ...big }, ...high(w).filter((o) => Math.abs(o.at - hx * 0.45) > 3.5)],
      wallMat,
    );
    this.wall(
      f,
      -hz + WALL_T,
      hz - WALL_T,
      -hx + WALL_T / 2,
      0,
      h,
      [{ at: 0, w: DOOR_W, lo: 0, hi: DOOR_H }, ...high(d)],
      wallMat,
      true,
    );
    this.wall(f, -hz + WALL_T, hz - WALL_T, hx - WALL_T / 2, 0, h, high(d), wallMat, true);
    this.slab(f, -hx - 0.2, hx + 0.2, -hz - 0.2, hz + 0.2, h + SLAB_T, 'dark');
    // Mezzanine along the back wall with a stair and a railing.
    const mz = 3.8;
    const my = FLOOR_H;
    this.slab(f, -hx + WALL_T, hx - WALL_T - 6.2, -hz + WALL_T, -hz + WALL_T + mz, my, 'metal');
    this.box(
      f,
      (-hx + WALL_T + hx - WALL_T - 6.2) / 2,
      my + 0.5,
      -hz + WALL_T + mz - 0.05,
      w - 2 * WALL_T - 6.2,
      1.0,
      0.1,
      'yellow',
    );
    this.ramp(f, hx - WALL_T - 6.2 + 2.6, 0, -hz + WALL_T + 0.8, 1.4, my, 5.2, -90, 'dark');
    this.lootAt(f, -hx + 2, my, -hz + 2.2, 1);
    this.lootAt(f, hx - 3.4, my, -hz + 2.2);
    // Crates and pallets on the floor.
    const crates = Math.floor((w * d) / 60);
    for (let i = 0; i < crates; i++) {
      const cx = (rnd() - 0.5) * (w - 6);
      const cz = -hz + mz + 2 + rnd() * (d - mz - 5);
      if (Math.abs(cx) < 3 && cz > hz - 6) continue;
      const s = 1.2 + rnd() * 0.6;
      const stack = rnd() < 0.35 ? 2 : 1;
      for (let k = 0; k < stack; k++) this.box(f, cx, s / 2 + k * s, cz, s, s, s, rnd() < 0.5 ? 'wood' : 'orange');
      if (rnd() < 0.5) this.lootAt(f, cx + s / 2 + 0.6, 0, cz);
    }
    this.lootAt(f, 0, 0, 0);
  }

  /** A shipping container, optionally open at one end, standing on `y`. */
  container(f: Frame, lx: number, y: number, lz: number, yaw: number, mat: string, open = false) {
    const c = f.child(lx, 0, lz, yaw);
    const L = 6.06;
    const H = 2.6;
    const W = 2.44;
    if (!open) {
      this.box(c, 0, y + H / 2, 0, W, H, L, mat);
      this.box(c, 0, y + H - 0.05, 0, W + 0.06, 0.1, L + 0.06, 'dark');
      return;
    }
    const t = 0.08;
    this.box(c, 0, y + t / 2, 0, W, t, L, 'dark');
    this.box(c, 0, y + H - t / 2, 0, W, t, L, mat);
    this.box(c, -W / 2 + t / 2, y + H / 2, 0, t, H, L, mat);
    this.box(c, W / 2 - t / 2, y + H / 2, 0, t, H, L, mat);
    this.box(c, 0, y + H / 2, -L / 2 + t / 2, W, H, t, mat);
    this.lootAt(c, 0, y + t, 0.5);
  }

  /** A lattice tower: four legs, platforms at the given heights with railings, a zipline up one side. */
  tower(f: Frame, h: number, size: number, platforms: number[], mat = 'metal') {
    const s = size / 2;
    for (const [px, pz] of [
      [-s, -s],
      [s, -s],
      [-s, s],
      [s, s],
    ])
      this.box(f, px, h / 2, pz, 0.45, h, 0.45, mat);
    for (let y = 6; y < h; y += 6)
      for (const side of [-s, s]) {
        this.box(f, 0, y, side, size, 0.22, 0.22, mat);
        this.box(f, side, y, 0, 0.22, 0.22, size, mat);
      }
    for (const py of platforms) {
      const ps = size + 2.2;
      this.box(f, 0, py - 0.15, 0, ps, 0.3, ps, 'floor');
      this.box(f, 0, py + 0.55, ps / 2, ps, 1.1, 0.12, 'yellow');
      this.box(f, 0, py + 0.55, -ps / 2, ps, 1.1, 0.12, 'yellow');
      this.box(f, ps / 2, py + 0.55, 1.4, 0.12, 1.1, ps - 2.8, 'yellow');
      this.box(f, -ps / 2, py + 0.55, 0, 0.12, 1.1, ps, 'yellow');
      this.lootAt(f, -ps / 2 + 1, py, -ps / 2 + 1, 1);
    }
    const top = platforms[platforms.length - 1];
    const zx = size / 2 + 1.6;
    this.zip(f.p(zx, 0.2, 0), f.p(zx, top + 1.6, 0), true);
  }

  /** A three-blade wind turbine on a ridge with a vertical zipline to the nacelle deck. */
  turbine(f: Frame, h: number, bladeYaw: number) {
    this.cyl(f, 0, -2, 0, 2.6, 2.6, 'concrete', 24);
    this.cyl(f, 0, 0, 0, 1.9, h * 0.5, 'white', 20);
    this.cyl(f, 0, h * 0.5, 0, 1.5, h * 0.5, 'white', 20);
    // Nacelle with a walkable deck and rails.
    const n = f.child(0, h, 0, bladeYaw);
    this.box(n, 0, 1.4, -1.2, 3.6, 2.8, 9, 'white');
    this.box(n, 0, 2.95, -1.2, 3.8, 0.3, 9.2, 'floor');
    this.box(n, 1.85, 3.6, -1.2, 0.1, 1.0, 9.2, 'red');
    this.box(n, -1.85, 3.6, -1.2, 0.1, 1.0, 9.2, 'red');
    // Hub and blades (visual only: they would make the turbine a deathtrap).
    this.cyl(n, 0, 0.6, 3.6, 1.1, 1.6, 'red', 16, { rot: [90 as number, 0, 0] } as Partial<Prim>);
    for (let i = 0; i < 3; i++) {
      const a = (i * 120 + 15) * DEG;
      const len = 20;
      const bx = Math.sin(a) * (len / 2 + 0.8);
      const by = Math.cos(a) * (len / 2 + 0.8);
      this.box(n, bx, 1.4 + by, 4.6, 0.9, len, 0.3, 'white', [0, 0, -i * 120 - 15], { noCollide: true } as Partial<Prim>);
    }
    this.lootAt(n, 0, 3.1, -4, 2);
    this.zip(f.p(2.6, 0.2, 0), f.p(2.6, h + 3.6, 0), true);
  }

  /** A walled yard: low walls around a rectangle with gaps. */
  fence(f: Frame, w: number, d: number, h = 1.2, mat = 'dark', gaps = 2) {
    const hx = w / 2;
    const hz = d / 2;
    const ops = (len: number) =>
      Array.from({ length: gaps }, (_, i) => ({ at: -len / 2 + ((i + 1) * len) / (gaps + 1), w: 3, lo: 0, hi: h }));
    this.wall(f, -hx, hx, hz, 0, h, ops(w), mat, false, 0.25);
    this.wall(f, -hx, hx, -hz, 0, h, ops(w), mat, false, 0.25);
    this.wall(f, -hz, hz, -hx, 0, h, [], mat, true, 0.25);
    this.wall(f, -hz, hz, hx, 0, h, ops(d).slice(0, 1), mat, true, 0.25);
  }

  /** A broad-leaf or pine tree: trunk collides, canopy does not. */
  tree(x: number, z: number, seed: number) {
    const r = rng(seed);
    const y = this.island.heightAt(x, z);
    const h = 6 + r() * 6;
    const pine = r() < 0.45;
    this.add({
      kind: 'cylinder',
      center: [x, y + h * 0.35, z],
      radius: 0.28 + r() * 0.12,
      height: h * 0.7 + 1,
      mat: 'trunk',
      segments: 7,
      surface: 'wood',
    });
    const leaf = r() < 0.3 ? 'leafDry' : 'leaf';
    if (pine) {
      for (let i = 0; i < 3; i++) {
        const s = (3 - i) * 1.25 + r() * 0.5;
        this.add({
          kind: 'rock',
          center: [x, y + h * 0.45 + i * h * 0.17, z],
          size: [s, h * 0.16, s],
          seed: seed * 7 + i,
          rotY: r() * 360,
          mat: leaf,
          noCollide: true,
        });
      }
    } else {
      const s = 2.4 + r() * 1.6;
      this.add({
        kind: 'rock',
        center: [x, y + h * 0.72, z],
        size: [s, s * 0.8, s],
        seed,
        rotY: r() * 360,
        mat: leaf,
        noCollide: true,
      });
      this.add({
        kind: 'rock',
        center: [x + s * 0.4, y + h * 0.62, z - s * 0.3],
        size: [s * 0.7, s * 0.6, s * 0.7],
        seed: seed + 1,
        mat: leaf,
        noCollide: true,
      });
    }
  }
}

// ------------------------------------------------------------------ points of interest

function harbor(b: MapBuilder, p: Poi) {
  const f = new Frame(p.x, p.pad!, p.z, 35);
  // Quay and a long pier out to sea on piles.
  b.box(f, 0, -1, 40, 120, 2.6, 14, 'concrete');
  b.box(f, -30, -0.1, 78, 10, 0.8, 64, 'wood');
  for (let z = 50; z <= 108; z += 8) {
    b.cyl(f, -34.2, -7, z, 0.5, 7, 'trunk', 8);
    b.cyl(f, -25.8, -7, z, 0.5, 7, 'trunk', 8);
  }
  b.lootAt(f, -30, 0.3, 104, 1);
  // Container yard.
  const mats = ['orange', 'blue', 'red', 'teal', 'yellow', 'green'];
  let k = 0;
  for (let row = 0; row < 4; row++)
    for (let col = 0; col < 5; col++) {
      if ((row + col) % 4 === 3) continue;
      const lx = -10 + col * 7.2;
      const lz = -6 + row * 4.2;
      const mat = mats[k++ % mats.length];
      b.container(f, lx, 0, lz, 0, mat, (row * 5 + col) % 3 === 0);
      if ((row * 7 + col) % 3 === 1) b.container(f, lx, 2.6, lz, 0, mats[(k + 2) % mats.length]);
    }
  // Gantry crane over the yard with a zipline from the beam.
  const g = f.child(4, 0, 2, 0);
  for (const sx of [-17, 17]) for (const sz of [-12, 12]) b.box(g, sx, 11, sz, 1.2, 22, 1.2, 'yellow');
  b.box(g, 0, 22.6, -12, 36, 1.4, 1.6, 'yellow');
  b.box(g, 0, 22.6, 12, 36, 1.4, 1.6, 'yellow');
  b.box(g, 0, 23.4, 0, 36, 0.3, 25.6, 'floor');
  b.lootAt(g, 0, 23.6, 0, 2);
  b.zip(g.p(-17.6, 0.2, 13.4), g.p(-17.6, 23.8, 13.4), true);
  b.zip(g.p(17, 24.4, -12.8), f.p(-48, 3.4, -30));
  // Warehouse and the harbor office.
  b.warehouse(f.child(-42, 0, -14, 0), 22, 16, 8, { seed: 11 });
  b.house(f.child(40, 0, -22, 180), 11, 9, 2, { wall: 'white', trim: 'blue', doors: ['front', 'left'], seed: 5 });
  b.house(f.child(46, 0, 8, -90), 8, 8, 1, { wall: 'wall', trim: 'dark', doors: ['front'], seed: 9 });
  b.fence(f.child(4, 0, -4, 0), 52, 30, 1.1, 'concrete', 3);
}

function saltworks(b: MapBuilder, p: Poi) {
  const f = new Frame(p.x, p.pad!, p.z, -8);
  // Evaporation pans: shallow basins with low walls in a grid.
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 3; j++) {
      const c = f.child(-36 + i * 19, 0, -12 + j * 17, 0);
      b.wall(c, -8.5, 8.5, 7.5, 0, 0.7, [], 'white', false, 0.4);
      b.wall(c, -8.5, 8.5, -7.5, 0, 0.7, [], 'white', false, 0.4);
      b.wall(c, -7.3, 7.3, -8.5, 0, 0.7, [], 'white', true, 0.4);
      b.wall(c, -7.3, 7.3, 8.5, 0, 0.7, [], 'white', true, 0.4);
      b.box(c, 0, 0.05, 0, 16.6, 0.1, 14.6, 'white');
      if ((i + j) % 2 === 0) b.rock(c.x + 2, c.z - 1, 2.2, 1.4, 2.6, i * 10 + j + 400);
    }
  // Processing hall and pump houses.
  b.warehouse(f.child(10, 0, -38, 180), 26, 18, 9, { wall: 'white', seed: 21 });
  b.house(f.child(-30, 0, -38, 180), 9, 8, 2, { wall: 'blue', trim: 'white', doors: ['front', 'back'], seed: 22 });
  b.house(f.child(48, 0, 30, -90), 8, 7, 1, { wall: 'white', trim: 'teal', seed: 23 });
  // Brine tanks on stands with a catwalk between them.
  for (let i = 0; i < 3; i++) {
    const t = f.child(40, 0, -14 + i * 11, 0);
    b.cyl(t, 0, 0, 0, 4, 9, 'white', 24);
    b.cyl(t, 0, 9, 0, 3.4, 0.6, 'teal', 24);
    b.lootAt(t, 0, 9.6, 0, i === 1 ? 1 : 0);
  }
  b.box(f, 40, 9.3, -3, 1.6, 0.25, 22, 'metal');
  b.ramp(f, 45.5, 0, 13, 1.5, 9.3, 13, 180, 'metal');
}

function oldtown(b: MapBuilder, p: Poi) {
  const f = new Frame(p.x, p.pad!, p.z, 12);
  const r = rng(77);
  const walls = ['wall', 'white', 'concrete', 'wall'];
  const trims = ['red', 'blue', 'teal', 'dark', 'orange'];
  let i = 0;
  for (let gx = -1; gx <= 1; gx++)
    for (let gz = -1; gz <= 1; gz++) {
      if (gx === 0 && gz === 0) continue;
      const w = 9 + Math.floor(r() * 4);
      const d = 8 + Math.floor(r() * 3);
      const floors = r() < 0.55 ? 2 : 1;
      const yaw = gz === 1 ? 180 : gz === -1 ? 0 : gx === 1 ? -90 : 90;
      const doors: ('front' | 'back' | 'left' | 'right')[] = r() < 0.5 ? ['front', 'back'] : ['front', 'left'];
      b.house(f.child(gx * 27 + (r() - 0.5) * 4, 0, gz * 26 + (r() - 0.5) * 4, yaw), w, d, floors, {
        wall: walls[i % walls.length],
        trim: trims[i % trims.length],
        doors,
        roof: floors === 2,
        seed: 100 + i,
      });
      i++;
    }
  // A three-story inn on the square and a fountain.
  b.house(f.child(0, 0, 0, 0), 12, 10, 3, {
    wall: 'concrete',
    trim: 'red',
    doors: ['front', 'back', 'left'],
    roof: true,
    seed: 140,
  });
  const sq = f.child(0, 0, 14, 0);
  b.cyl(sq, 0, 0, 0, 3.2, 0.8, 'concrete', 20);
  b.cyl(sq, 0, 0.8, 0, 0.6, 1.6, 'concrete', 12);
  // Garden walls and market stalls for cover.
  for (let k = 0; k < 7; k++) {
    const a = r() * Math.PI * 2;
    const rr = 12 + r() * 40;
    const c = f.child(Math.cos(a) * rr, 0, Math.sin(a) * rr, r() * 180);
    b.box(c, 0, 0.6, 0, 4 + r() * 4, 1.2, 0.45, 'concrete');
  }
  for (let k = 0; k < 4; k++) {
    const c = f.child(-8 + k * 5.5, 0, 22, 0);
    b.box(c, 0, 0.5, 0, 3, 1, 1.6, 'wood');
    b.box(c, 0, 2.4, 0, 3.4, 0.12, 2.2, trims[k % trims.length]);
    for (const sx of [-1.5, 1.5]) b.box(c, sx, 1.2, -0.9, 0.12, 2.4, 0.12, 'trunk');
    b.lootAt(c, 0, 1.0, 0);
  }
  // Cars left in the streets between the blocks.
  const cars = ['red', 'blue', 'white', 'teal', 'yellow', 'orange'];
  const spots: [number, number, number][] = [
    [-13, -38, 0],
    [14, -6, 90],
    [-14, 9, 100],
    [13, 36, 180],
    [36, 13, 85],
    [-37, -14, 270],
    [3, -14, 75],
  ];
  spots.forEach(([x, z, yaw], k) => b.vehicle(f, x, z, yaw + (r() - 0.5) * 24, cars[k % cars.length]));
  // Sheds and garages on the outskirts.
  const sheds: [number, number, number][] = [
    [-50, -30, 90],
    [50, 32, -90],
    [-30, 52, 180],
    [32, -52, 0],
    [52, -24, -90],
  ];
  sheds.forEach(([x, z, yaw], k) => {
    b.shed(f.child(x, 0, z, yaw), 5 + (k % 2), 4.4, k % 2 ? 'wood' : 'wall', 160 + k);
  });
  // Low walls closing off a few back yards.
  for (const [x, z, yaw, len] of [
    [-27, -40, 0, 12],
    [27, 40, 0, 12],
    [40, -27, 90, 10],
    [-40, 27, 90, 10],
  ] as [number, number, number, number][])
    b.box(f.child(x, 0, z, yaw), 0, 0.7, 0, len, 1.4, 0.4, 'concrete');
}

function relay(b: MapBuilder, p: Poi) {
  const f = new Frame(p.x, p.pad!, p.z, -20);
  // The main mast: 42 m lattice with three decks.
  b.tower(f.child(0, 0, 0, 0), 42, 4, [12, 24, 36]);
  // Control building, two stories with a roof.
  b.house(f.child(-22, 0, 10, 90), 14, 11, 2, {
    wall: 'white',
    trim: 'orange',
    doors: ['front', 'back', 'right'],
    roof: true,
    seed: 201,
  });
  // Dish on a pedestal.
  const dsh = f.child(22, 0, -12, 0);
  b.cyl(dsh, 0, 0, 0, 1.4, 6, 'concrete', 16);
  b.cyl(dsh, 0, 6.5, 0, 6, 0.6, 'white', 32, { rot: [55, 0, 0] } as Partial<Prim>);
  b.lootAt(dsh, 0, 0, 3, 1);
  // Generator sheds and fences.
  b.house(f.child(20, 0, 18, 180), 7, 6, 1, { wall: 'metal', trim: 'yellow', seed: 202 });
  b.house(f.child(-6, 0, -24, 0), 8, 6, 1, { wall: 'metal', trim: 'yellow', doors: ['front', 'back'], seed: 203 });
  b.fence(f, 70, 62, 1.3, 'dark', 3);
  for (let k = 0; k < 6; k++) {
    const c = f.child(-14 + (k % 3) * 9, 0, -10 + Math.floor(k / 3) * 22, k * 25);
    b.box(c, 0, 0.75, 0, 2.4, 1.5, 1.2, k % 2 ? 'orange' : 'metal');
  }
  // Long lines out to the hills.
  b.zip(f.child(0, 0, 0, 0).p(-3, 36.8, 0), [p.x - 95, b.island.heightAt(p.x - 95, p.z + 30) + 2.2, p.z + 30]);
}

function turbines(b: MapBuilder, p: Poi) {
  const along: [number, number][] = [
    [p.x - 58, p.z - 52],
    [p.x, p.z],
    [p.x + 62, p.z + 40],
  ];
  along.forEach(([x, z], i) => {
    b.turbine(b.ground(x, z, 0, 3), 44 + i * 3, 30 + i * 20);
  });
  // Substation yard and a maintenance block between two turbines.
  const f = b.ground(p.x + 22, p.z - 26, 35, 10);
  b.house(f.child(0, 0, 0, 0), 12, 9, 2, { wall: 'concrete', trim: 'yellow', doors: ['front', 'back'], roof: true, seed: 301 });
  const y = b.ground(p.x - 24, p.z + 24, 35, 14);
  b.fence(y, 30, 22, 2.2, 'metal', 2);
  for (let k = 0; k < 4; k++) {
    b.box(y, -9 + k * 6, 1.6, -3, 3.4, 3.2, 3, 'dark');
    b.cyl(y, -9 + k * 6, 3.2, -3, 0.5, 1.6, 'white', 8);
    b.lootAt(y, -9 + k * 6, 0, 2.5, k % 2);
  }
  // Ridge-to-ridge zipline between the outer turbines' decks.
  const [a, c] = [along[0], along[2]];
  b.zip([a[0] + 6, b.island.heightAt(a[0], a[1]) + 48, a[1]], [c[0] - 6, b.island.heightAt(c[0], c[1]) + 46, c[1]]);
}

function dam(b: MapBuilder, p: Poi) {
  // Across the gorge where the polyline passes the point of interest.
  const q = distToPolyline(p.x, p.z, GORGE);
  void q;
  const yaw = 9; // gorge runs roughly north-south here; the wall spans east-west
  const span = 96;
  const ends = [-span / 2, span / 2].map((lx) => {
    const r = yaw * DEG;
    return b.island.heightAt(p.x + lx * Math.cos(r), p.z - lx * Math.sin(r));
  });
  const crest = Math.max(ends[0], ends[1]) + 1.2;
  const base = Math.min(...[-20, -10, 0, 10, 20].map((o) => b.island.heightAt(p.x + o, p.z))) - 2;
  const f = new Frame(p.x, base, p.z, yaw);
  const H = crest - base;
  const T = 9;
  // Wall body in two leaves around an inner gallery, so the dam can be crossed inside too.
  const gy = Math.max(4, H * 0.45);
  b.box(f, 0, gy / 2, 0, span, gy, T, 'concrete');
  b.box(f, 0, gy + 1.6 + (H - gy - 1.6) / 2 + 1.4, 0, span, H - gy - 3, T, 'concrete');
  // Gallery: floor at gy, 3 m tall, with walls toward the faces and doors at both ends.
  b.box(f, 0, gy + 1.5, T / 2 - 1.2, span, 3, 2.4, 'concrete');
  b.box(f, 0, gy + 1.5, -T / 2 + 1.2, span, 3, 2.4, 'concrete');
  for (let lx = -36; lx <= 36; lx += 18) b.lootAt(f, lx, gy, 0, 1);
  // Downstream face windows into the gallery (cut by placing the outer leaf in pieces).
  // Crest road with parapets and a control house.
  b.box(f, 0, H + 0.5, T / 2 + 0.2, span, 1.0, 0.4, 'yellow');
  b.box(f, 0, H + 0.5, -T / 2 - 0.2, span, 1.0, 0.4, 'yellow');
  b.house(f.child(14, H, 0, 0), 8, 6, 1, { wall: 'white', trim: 'teal', doors: ['left', 'right'], seed: 401 });
  b.lootAt(f, -20, H, 1.5, 2);
  // Stairs from the crest down into the gallery at both ends.
  b.ramp(f, -span / 2 + 8, gy, -0.2, 2.6, H - gy - 0.1, 9, 90, 'dark');
  b.ramp(f, span / 2 - 8, gy, -0.2, 2.6, H - gy - 0.1, 9, -90, 'dark');
  // Spillway piers below.
  for (let k = -2; k <= 2; k++) b.box(f, k * 12, 2, -T / 2 - 4, 3, 4, 8, 'concrete');
  b.zip(f.p(0, H + 1.6, T / 2 + 1.5), f.p(0, 0.8, T / 2 + 34));
}

function quarry(b: MapBuilder, p: Poi) {
  const q = QUARRY_PIT;
  const padY = p.pad!;
  // Ramps between terraces down the west side of the pit.
  for (let k = 0; k < 3; k++) {
    const rr = q.r * (0.85 - k * 0.22);
    const x = q.x - rr;
    const z = q.z + 6;
    const y = padY - (k + 1) * q.step;
    b.ramp(new Frame(x, y, z, 0), 0, 0, 0, 4, q.step, 9, 90 + (k % 2) * 180, 'concrete');
  }
  // Crusher building on the rim and a conveyor down into the pit.
  const f = new Frame(p.x - 30, padY, p.z - 40, -30);
  b.house(f, 12, 10, 3, { wall: 'orange', trim: 'dark', doors: ['front', 'back'], roof: true, seed: 501 });
  const conv = new Frame(p.x - 10, padY, p.z - 20, 30);
  b.box(conv, 0, 4, 10, 2, 0.4, 26, 'metal', [17, 0, 0]);
  for (let s = 0; s < 4; s++) b.box(conv, 0, 2 + s * 1.6, s * 6, 0.4, 4 + s * 3, 0.4, 'yellow');
  // Big machines in the pit and on the rim for cover.
  const pitY = padY - q.depth;
  const bottom = new Frame(q.x + 6, pitY, q.z + 4, 20);
  b.box(bottom, 0, 2, 0, 5, 4, 9, 'yellow');
  b.box(bottom, 0, 4.6, -2, 3.6, 1.6, 3.4, 'dark');
  b.lootAt(bottom, 3.5, 0, 4, 1);
  b.lootAt(bottom, -4, 0, -4, 2);
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * Math.PI * 2;
    const rr = q.r * (0.3 + (k % 3) * 0.2);
    b.rock(q.x + Math.cos(a) * rr, q.z + Math.sin(a) * rr, 2 + (k % 3), 1.6 + (k % 2), 2.4, 600 + k);
  }
  b.warehouse(new Frame(p.x + 40, padY, p.z - 50, 10), 18, 14, 8, { wall: 'metal', seed: 502 });
  b.house(new Frame(p.x - 52, padY, p.z + 22, 80), 9, 7, 1, { wall: 'white', trim: 'orange', seed: 503 });
}

function greenhouses(b: MapBuilder, p: Poi) {
  const f = new Frame(p.x, p.pad!, p.z, 4);
  // Four long glass-house frames with planting beds.
  for (let i = 0; i < 4; i++) {
    const g = f.child(-27 + i * 14, 0, -4, 0);
    const L = 32;
    for (let z = -L / 2; z <= L / 2; z += 4) for (const sx of [-5, 5]) b.box(g, sx, 2.5, z, 0.18, 5, 0.18, 'white');
    for (let z = -L / 2; z <= L / 2; z += 4) b.box(g, 0, 5.4, z, 10.4, 0.18, 0.18, 'white');
    b.box(g, -5, 5, 0, 0.2, 0.2, L, 'white');
    b.box(g, 5, 5, 0, 0.2, 0.2, L, 'white');
    b.box(g, 0, 6.2, 0, 0.2, 0.2, L, 'white');
    for (const bx of [-2.6, 2.6]) b.box(g, bx, 0.4, 0, 2.2, 0.8, L - 4, 'wood');
    b.lootAt(g, 0, 0, -8);
    b.lootAt(g, 0, 0, 9, i === 2 ? 1 : 0);
  }
  // Barn, farmhouse, silos and a water tower.
  b.warehouse(f.child(36, 0, -20, -90), 20, 14, 8, { wall: 'red', seed: 601 });
  b.house(f.child(-48, 0, 22, 90), 11, 9, 2, { wall: 'white', trim: 'green', doors: ['front', 'back'], roof: true, seed: 602 });
  for (let k = 0; k < 2; k++) {
    const s = f.child(36 + k * 8, 0, 14, 0);
    b.cyl(s, 0, 0, 0, 3, 15, 'metal', 20);
    b.cyl(s, 0, 15, 0, 3.3, 0.5, 'dark', 20);
  }
  b.zip(f.child(36, 0, 14, 0).p(3.4, 0.2, 0), f.child(36, 0, 14, 0).p(3.4, 15.8, 0), true);
  b.lootAt(f.child(36, 0, 14, 0), 0, 15.5, 0, 1);
  const wt = f.child(-34, 0, -30, 0);
  b.tower(wt, 16, 3, [16]);
  b.cyl(wt, 0, 16, 0, 3.4, 4.5, 'teal', 20);
}

/** Small cabins along the routes between points of interest. */
function scatter(b: MapBuilder) {
  const r = rng(909);
  let placed = 0;
  for (let tries = 0; tries < 600 && placed < 26; tries++) {
    const x = (r() - 0.5) * 760;
    const z = (r() - 0.5) * 760;
    if (!b.island.isLand(x, z, 30)) continue;
    if (POIS.some((p) => Math.hypot(x - p.x, z - p.z) < p.r + 45)) continue;
    if (distToPolyline(x, z, GORGE).d < 40) continue;
    if (b.island.flatness(x, z) < 0.93) continue;
    const yaw = Math.floor(r() * 4) * 90 + (r() - 0.5) * 30;
    const f = b.ground(x, z, yaw, 5);
    const kind = r();
    b.tier = 0;
    if (kind < 0.55)
      b.house(f, 7 + Math.floor(r() * 3), 6 + Math.floor(r() * 2), 1, {
        wall: r() < 0.5 ? 'wood' : 'wall',
        trim: 'dark',
        doors: ['front', 'back'],
        seed: 1000 + placed,
      });
    else if (kind < 0.8) {
      b.container(f, 0, -0.1, 0, 0, ['orange', 'blue', 'teal'][placed % 3], true);
      b.box(f, 3.6, 0.6, 2, 1.2, 1.2, 1.2, 'wood');
    } else {
      // Watch platform.
      for (const [px, pz] of [
        [-1.6, -1.6],
        [1.6, -1.6],
        [-1.6, 1.6],
        [1.6, 1.6],
      ])
        b.box(f, px, 3, pz, 0.3, 6, 0.3, 'trunk');
      b.box(f, 0, 6, 0, 4.4, 0.3, 4.4, 'wood');
      b.box(f, 0, 6.6, 2.15, 4.4, 1, 0.1, 'wood');
      b.ramp(f, 0, -0.2, -5.6, 1.2, 6.2, 8, 180, 'wood');
      b.lootAt(f, 0, 6.15, 0, 1);
    }
    placed++;
  }
  // Abandoned cars along the roads: cover on the open ground between points of interest.
  const colors = ['red', 'blue', 'white', 'teal', 'yellow'];
  for (let k = 0; k < ROADS.length * 2; k++) {
    const road = ROADS[k % ROADS.length];
    const i = 2 + Math.floor(r() * (road.length - 4));
    const [ax, az] = road[i];
    const [bx, bz] = road[i + 1];
    const t = r();
    const x = ax + (bx - ax) * t + (r() - 0.5) * 3;
    const z = az + (bz - az) * t + (r() - 0.5) * 3;
    if (POIS.some((p) => Math.hypot(x - p.x, z - p.z) < p.r + 10)) continue;
    const yaw = (Math.atan2(-(bx - ax), -(bz - az)) * 180) / Math.PI + (r() - 0.5) * 50;
    b.vehicle(b.ground(x, z, 0, 2.2), 0, 0, yaw, colors[k % colors.length]);
  }
  // Boulders and trees, denser on the hills, away from structures.
  b.chunk('nature');
  let rocks = 0;
  let trees = 0;
  for (let tries = 0; tries < 12000 && (rocks < 170 || trees < 420); tries++) {
    const x = (r() - 0.5) * 860;
    const z = (r() - 0.5) * 860;
    if (!b.island.isLand(x, z, 4)) continue;
    if (POIS.some((p) => Math.hypot(x - p.x, z - p.z) < p.r + 12)) continue;
    const g = distToPolyline(x, z, GORGE);
    if (g.d < 16) continue;
    if (roadDistance(x, z) < 5) continue;
    const fl = b.island.flatness(x, z);
    if (rocks < 170 && (fl < 0.9 || r() < 0.2)) {
      const s = 1.2 + r() * 2.8;
      b.rock(x, z, s * (1 + r() * 0.6), s * (0.6 + r() * 0.5), s, 2000 + rocks, r() * 360);
      rocks++;
    } else if (trees < 420 && fl > 0.88 && r() < 0.08 + 0.92 * b.island.forest(x, z)) {
      // Woods where the forest field says so, a lone tree in the meadows now and then.
      b.tree(x, z, 3000 + trees);
      trees++;
    }
  }
}

export interface IslandMap {
  chunks: MapChunk[];
  loot: LootSpot[];
  ziplines: ZiplineDef[];
  labels: { text: string; pos: V3; size?: number }[];
}

/** Every structure, loot spot and zipline on the island. */
export function buildIslandMap(island: Island): IslandMap {
  const b = new MapBuilder(island);
  const builders: Record<Poi['id'], (b: MapBuilder, p: Poi) => void> = {
    harbor,
    saltworks,
    oldtown,
    relay,
    turbines,
    dam,
    quarry,
    greenhouses,
  };
  for (const p of POIS) {
    b.chunk(p.id);
    b.tier = p.tier;
    builders[p.id](b, p);
  }
  b.chunk('wild');
  scatter(b);
  return { chunks: b.chunks.filter((c) => c.prims.length), loot: b.loot, ziplines: b.ziplines, labels: b.labels };
}
