import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three';
import type { ZiplineDef } from '../levels/types';

const cableMat = new MeshStandardMaterial({ color: 0x1d2228, roughness: 0.45, metalness: 0.85 });
const anchorMat = new MeshStandardMaterial({ color: 0xff6b2c, roughness: 0.5, metalness: 0.3, emissive: 0x401204 });
const UP = new Vector3(0, 1, 0);

/** Graybox zipline visuals: a steel cable with a little sag and two anchor housings. */
export function buildZiplineMeshes(lines: ZiplineDef[]): Group {
  const g = new Group();
  g.name = 'ziplines';
  for (const z of lines) {
    const a = new Vector3(...z.a);
    const b = new Vector3(...z.b);
    const len = a.distanceTo(b);
    const sag = z.vertical ? 0 : Math.min(0.6, len * 0.006);
    const segs = z.vertical ? 1 : 12;
    let prev = a.clone();
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const p = a.clone().lerp(b, t);
      p.y -= sag * 4 * t * (1 - t);
      const d = p.clone().sub(prev);
      const l = d.length();
      const m = new Mesh(new CylinderGeometry(0.018, 0.018, l, 6), cableMat);
      m.position.copy(prev).addScaledVector(d, 0.5);
      m.quaternion.copy(new Quaternion().setFromUnitVectors(UP, d.normalize()));
      m.castShadow = true;
      g.add(m);
      prev = p;
    }
    for (const end of [a, b]) {
      const h = new Mesh(new BoxGeometry(0.22, 0.3, 0.22), anchorMat);
      h.position.copy(end);
      h.castShadow = true;
      g.add(h);
    }
  }
  return g;
}
