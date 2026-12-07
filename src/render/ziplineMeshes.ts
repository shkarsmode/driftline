import {
  BoxGeometry,
  type BufferGeometry,
  CatmullRomCurve3,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  TubeGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ZiplineGun } from '../sim/abilities/ziplineGun';
import type { Zipline } from '../sim/movement/zipline';

const cableMat = new MeshStandardMaterial({ color: 0x1d2228, roughness: 0.45, metalness: 0.85 });
// Cables dissolve (ordered dither) within arm's reach of the camera, so a line overhead while
// riding reads as a thin line ahead instead of a dark wedge across the top of the view.
cableMat.onBeforeCompile = (sh) => {
  sh.vertexShader = sh.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
varying float vCamDist;`,
    )
    .replace(
      '#include <project_vertex>',
      `#include <project_vertex>
vCamDist = -mvPosition.z;`,
    );
  sh.fragmentShader = sh.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
varying float vCamDist;`,
    )
    .replace(
      'void main() {',
      `void main() {
  float keep = smoothstep(0.7, 2.2, vCamDist);
  if (keep < 1.0) {
    vec2 c = mod(floor(gl_FragCoord.xy), 4.0);
    float b = mod(c.x * 8.0 + c.y * 4.0 + c.x * c.y * 2.0, 16.0) / 16.0 + 0.03;
    if (b > keep) discard;
  }`,
    );
};
const anchorMat = new MeshStandardMaterial({ color: 0xff6b2c, roughness: 0.5, metalness: 0.3, emissive: 0x401204 });
const steelMat = new MeshStandardMaterial({ color: 0x3b4048, roughness: 0.35, metalness: 0.85 });
const glowMat = new MeshStandardMaterial({
  color: 0xffb02e,
  roughness: 0.4,
  metalness: 0.2,
  emissive: 0xff8a2c,
  emissiveIntensity: 1.2,
});
const UP = new Vector3(0, 1, 0);
const FWD = new Vector3(0, 0, 1);

/** The cable as a tube that follows the same sag the riders follow. */
function cableGeometry(line: Zipline, radius: number) {
  const n = line.vertical ? 2 : 16;
  const pts = Array.from({ length: n + 1 }, (_, i) => line.point(i / n));
  return new TubeGeometry(new CatmullRomCurve3(pts), line.vertical ? 1 : 32, radius, 6, false);
}

function cable(line: Zipline, radius: number) {
  const m = new Mesh(cableGeometry(line, radius), cableMat);
  m.castShadow = true;
  return m;
}

/**
 * The level's lines, which never change: a cable each and two orange anchor housings, with
 * every cable in one mesh and every housing in another (two draw calls for the whole map).
 */
export function buildZiplineMeshes(lines: Zipline[]): Group {
  const g = new Group();
  g.name = 'ziplines';
  if (!lines.length) return g;
  const anchor = new BoxGeometry(0.22, 0.3, 0.22);
  const cables = mergeGeometries(lines.map((l) => cableGeometry(l, 0.018)));
  const anchors = mergeGeometries(
    lines.flatMap((l) => [l.a, l.b].map((end) => anchor.clone().translate(end.x, end.y, end.z) as BufferGeometry)),
  );
  for (const [geo, mat] of [
    [cables, cableMat],
    [anchors, anchorMat],
  ] as const) {
    if (!geo) continue;
    const m = new Mesh(geo, mat);
    m.castShadow = true;
    g.add(m);
  }
  return g;
}

/**
 * Zipline gun line: a planted pole under the start anchor (the line starts above the player's
 * head) and a spike with a glowing collar where the anchor bit into the surface.
 */
export function buildGunLineMesh(line: Zipline, groundY: number): Group {
  const g = new Group();
  g.add(cable(line, 0.02));
  const poleH = Math.max(0.3, line.a.y - groundY);
  const pole = new Mesh(new CylinderGeometry(0.035, 0.05, poleH, 8), steelMat);
  pole.position.set(line.a.x, groundY + poleH / 2, line.a.z);
  const cap = new Mesh(new CylinderGeometry(0.07, 0.07, 0.12, 10), glowMat);
  cap.position.copy(line.a);
  const foot = new Mesh(new CylinderGeometry(0.22, 0.26, 0.08, 12), steelMat);
  foot.position.set(line.a.x, groundY + 0.04, line.a.z);
  const dir = line.b.clone().sub(line.a).normalize();
  const spike = new Mesh(new ConeGeometry(0.06, 0.32, 8), steelMat);
  spike.quaternion.setFromUnitVectors(UP, dir);
  spike.position.copy(line.b).addScaledVector(dir, 0.1);
  const collar = new Mesh(new CylinderGeometry(0.08, 0.08, 0.06, 10), glowMat);
  collar.quaternion.copy(spike.quaternion);
  collar.position.copy(line.b).addScaledVector(dir, -0.04);
  for (const m of [pole, cap, foot, spike, collar]) {
    m.castShadow = true;
    g.add(m);
  }
  return g;
}

/** The zipline gun's anchor dart in flight with its cable paying out, plus the lines it placed. */
export class ZiplineGunView {
  readonly root = new Group();
  private readonly dart = new Group();
  private readonly line: Mesh;
  private readonly placed = new Map<Zipline, Group>();
  private readonly q = new Quaternion();
  private readonly v = new Vector3();
  private readonly p = new Vector3();

  constructor() {
    const body = new Mesh(new ConeGeometry(0.07, 0.45, 8), steelMat);
    body.rotation.x = Math.PI / 2; // cone tip along +Z
    const ring = new Mesh(new CylinderGeometry(0.075, 0.075, 0.05, 10), glowMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.z = -0.12;
    this.dart.add(body, ring);
    this.line = new Mesh(new CylinderGeometry(1, 1, 1, 5, 1, true), cableMat);
    this.line.frustumCulled = false;
    this.root.add(this.dart, this.line);
    this.dart.visible = false;
    this.line.visible = false;
  }

  /** Keep the scene in step with the gun's lines. */
  sync(gun: ZiplineGun, groundY: (x: number, y: number, z: number) => number) {
    for (const l of gun.lines) {
      if (!this.placed.has(l)) {
        const mesh = buildGunLineMesh(l, groundY(l.a.x, l.a.y, l.a.z));
        this.placed.set(l, mesh);
        this.root.add(mesh);
      }
    }
    for (const [l, mesh] of this.placed) {
      if (!gun.lines.includes(l)) {
        this.root.remove(mesh);
        mesh.traverse((o) => (o as Mesh).geometry?.dispose());
        this.placed.delete(l);
      }
    }
  }

  update(gun: ZiplineGun, alpha: number, camPos: Vector3) {
    const flying = gun.state === 'flying';
    this.dart.visible = flying;
    this.line.visible = flying;
    if (!flying) return;
    this.p.copy(gun.prevProj).lerp(gun.proj, alpha);
    this.dart.position.copy(this.p);
    this.dart.quaternion.setFromUnitVectors(FWD, gun.dir);
    this.dart.scale.setScalar(Math.max(1, this.p.distanceTo(camPos) / 15));
    const d = this.v.copy(this.p).sub(gun.start);
    const len = d.length();
    if (len < 0.01) {
      this.line.visible = false;
      return;
    }
    d.divideScalar(len);
    const r = Math.max(0.012, this.p.distanceTo(camPos) * 0.0009);
    this.q.setFromUnitVectors(UP, d);
    this.line.quaternion.copy(this.q);
    this.line.position.copy(gun.start).addScaledVector(d, len / 2);
    this.line.scale.set(r, len, r);
  }
}
