import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  Group,
  Matrix4,
  Mesh,
  Quaternion,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEG } from '../core/math';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { type LevelDef, type Prim, rockPoints, wedgeLocalPoints } from '../levels/types';
import { grayboxMaterial } from './materials';

function wedgeGeometry(size: [number, number, number]): BufferGeometry {
  const p = wedgeLocalPoints(size).map((a) => new Vector3(...a));
  // faces (counter-clockwise from outside)
  const tris: number[][] = [
    [0, 1, 2],
    [0, 2, 3], // bottom (-y)
    [0, 5, 1],
    [0, 4, 5], // slope (up, toward -z)
    [3, 2, 5],
    [3, 5, 4], // back (+z)
    [0, 3, 4], // left (-x)
    [1, 5, 2], // right (+x)
  ];
  const pos: number[] = [];
  for (const t of tris) for (const i of t) pos.push(p[i].x, p[i].y, p[i].z);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  // flat normals: compute per triangle
  const n = g.getAttribute('normal');
  for (let i = 0; i < pos.length / 9; i++) {
    const a = new Vector3(pos[i * 9], pos[i * 9 + 1], pos[i * 9 + 2]);
    const b = new Vector3(pos[i * 9 + 3], pos[i * 9 + 4], pos[i * 9 + 5]);
    const c = new Vector3(pos[i * 9 + 6], pos[i * 9 + 7], pos[i * 9 + 8]);
    const nn = b.sub(a).cross(c.sub(a)).normalize();
    for (let k = 0; k < 3; k++) n.setXYZ(i * 3 + k, nn.x, nn.y, nn.z);
  }
  g.setAttribute('uv', new Float32BufferAttribute(new Array((pos.length / 3) * 2).fill(0), 2));
  return g;
}

function primGeometry(prim: Prim): BufferGeometry {
  const m = new Matrix4();
  let g: BufferGeometry;
  if (prim.kind === 'box') {
    g = new BoxGeometry(prim.size[0], prim.size[1], prim.size[2]);
    const q = new Quaternion();
    if (prim.rot) q.setFromEuler(new Euler(prim.rot[0] * DEG, prim.rot[1] * DEG, prim.rot[2] * DEG));
    m.compose(new Vector3(...prim.center), q, new Vector3(1, 1, 1));
  } else if (prim.kind === 'wedge') {
    g = wedgeGeometry(prim.size);
    m.compose(
      new Vector3(...prim.center),
      new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (prim.rotY ?? 0) * DEG),
      new Vector3(1, 1, 1),
    );
  } else if (prim.kind === 'rock') {
    const pts = rockPoints(prim);
    const vs: Vector3[] = [];
    for (let i = 0; i < pts.length; i += 3) vs.push(new Vector3(pts[i], pts[i + 1], pts[i + 2]));
    g = new ConvexGeometry(vs);
    // Already in world space; merged meshes need every attribute the boxes have.
    g.setAttribute('uv', new Float32BufferAttribute(new Array(g.getAttribute('position').count * 2).fill(0), 2));
  } else {
    g = new CylinderGeometry(prim.radius, prim.radius, prim.height, prim.segments ?? 24);
    const q = new Quaternion();
    if (prim.rot) q.setFromEuler(new Euler(prim.rot[0] * DEG, prim.rot[1] * DEG, prim.rot[2] * DEG));
    m.compose(new Vector3(...prim.center), q, new Vector3(1, 1, 1));
  }
  g = g.index ? g.toNonIndexed() : g;
  g.applyMatrix4(m);
  return g;
}

export function labelSprite(text: string, size = 1): Sprite {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const font = 'bold 64px "Barlow Condensed", "Arial Narrow", sans-serif';
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 48;
  c.width = w;
  c.height = 96;
  g.font = font;
  g.fillStyle = 'rgba(12,14,18,0.72)';
  g.fillRect(0, 0, w, 96);
  g.fillStyle = '#f2b544';
  g.fillRect(0, 0, 8, 96);
  g.fillStyle = '#f4f4f0';
  g.textBaseline = 'middle';
  g.fillText(text, 28, 50);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  const s = new Sprite(new SpriteMaterial({ map: tex, depthWrite: false, fog: true }));
  s.scale.set((w / 96) * size, size, 1);
  return s;
}

/** Build merged meshes per material for the whole level (few draw calls). */
export function buildLevelMeshes(level: LevelDef): Group {
  const root = new Group();
  root.name = `level:${level.name}`;
  const byMat = new Map<string, BufferGeometry[]>();
  for (const prim of level.prims) {
    if (prim.invisible) continue;
    const key = prim.mat ?? 'floor';
    const list = byMat.get(key) ?? [];
    list.push(primGeometry(prim));
    byMat.set(key, list);
  }
  for (const [key, geos] of byMat) {
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new Mesh(merged, grayboxMaterial(key, level.style));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = key;
    root.add(mesh);
  }
  for (const l of level.labels ?? []) {
    const s = labelSprite(l.text, l.size ?? 0.8);
    s.position.set(...l.pos);
    root.add(s);
  }
  return root;
}
