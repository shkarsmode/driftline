import type { SurfaceType } from '../sim/physics';

export type V3 = [number, number, number];

interface PrimBase {
  /** Visual material key (see render/materials). */
  mat?: string;
  surface?: SurfaceType;
  grapple?: boolean;
  tag?: string;
  /** Visual only, no collider. */
  noCollide?: boolean;
  /** Collider only, invisible. */
  invisible?: boolean;
}

/** Axis-aligned box before rotation; rot is XYZ Euler in degrees. */
export interface BoxPrim extends PrimBase {
  kind: 'box';
  center: V3;
  size: V3;
  rot?: V3;
}

/**
 * Wedge (ramp): footprint size[0] wide (X) by size[2] long (Z), rising to size[1] at +Z.
 * center is the center of its bounding box; rotY spins it around Y in degrees.
 */
export interface WedgePrim extends PrimBase {
  kind: 'wedge';
  center: V3;
  size: V3;
  rotY?: number;
}

export interface CylinderPrim extends PrimBase {
  kind: 'cylinder';
  center: V3;
  radius: number;
  height: number;
  rot?: V3;
  segments?: number;
}

export type Prim = BoxPrim | WedgePrim | CylinderPrim;

export interface ZiplineDef {
  a: V3;
  b: V3;
  /** Vertical ziplines carry you straight up/down. */
  vertical?: boolean;
}

export interface LevelDef {
  name: string;
  prims: Prim[];
  ziplines: ZiplineDef[];
  spawn: { pos: V3; yaw: number };
  /** Named teleports for the lab menu. */
  stations?: { name: string; pos: V3; yaw: number }[];
  /** Floating labels in the world. */
  labels?: { text: string; pos: V3; size?: number; rotY?: number }[];
}

/** Wedge vertices in local space (before rotation), bottom first. */
export function wedgeLocalPoints(size: V3): number[][] {
  const [w, h, l] = size;
  const x = w / 2;
  const z = l / 2;
  const y0 = -h / 2;
  const y1 = h / 2;
  return [
    [-x, y0, -z],
    [x, y0, -z],
    [x, y0, z],
    [-x, y0, z],
    [-x, y1, z],
    [x, y1, z],
  ];
}
