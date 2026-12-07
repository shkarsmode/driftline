import { AdditiveBlending, type Material, Mesh, MeshBasicMaterial, type Object3D, SkinnedMesh } from 'three';

/** Out of phase: a faint additive ghost of the body. */
const PHASE_MAT = new MeshBasicMaterial({
  color: '#b48cff',
  transparent: true,
  opacity: 0.22,
  depthWrite: false,
  blending: AdditiveBlending,
});
const xrayCache = new Map<string, MeshBasicMaterial>();
function xrayMat(color: string) {
  let m = xrayCache.get(color);
  if (!m) {
    m = new MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false });
    xrayCache.set(color, m);
  }
  return m;
}

/**
 * Ability looks on any character model: a phase ghost (swaps every mesh's material while
 * out of phase) and an x-ray silhouette drawn through walls while revealed by a scan. Works on
 * the procedural robot and on loaded legend models alike, since it only walks the meshes.
 */
export class SoldierFx {
  private phased = false;
  private xray: string | null = null;
  private readonly originals = new Map<Mesh, Material | Material[]>();
  private readonly ghosts: Mesh[] = [];

  constructor(private readonly root: Object3D) {}

  /** Call every frame with the soldier's current state. */
  update(phase: boolean, reveal: string | null) {
    if (phase !== this.phased) {
      this.phased = phase;
      if (phase) {
        this.root.traverse((o) => {
          const m = o as Mesh;
          if (!m.isMesh || this.ghosts.includes(m)) return;
          this.originals.set(m, m.material);
          m.material = PHASE_MAT;
          m.castShadow = false;
        });
      } else {
        for (const [m, mat] of this.originals) {
          m.material = mat;
          m.castShadow = true;
        }
        this.originals.clear();
      }
    }
    if (reveal !== this.xray) {
      for (const g of this.ghosts) g.removeFromParent();
      this.ghosts.length = 0;
      this.xray = reveal;
      if (reveal) {
        const meshes: Mesh[] = [];
        this.root.traverse((o) => {
          if ((o as Mesh).isMesh && this.shown(o)) meshes.push(o as Mesh);
        });
        for (const m of meshes) {
          // A skinned body needs a skinned ghost on the same skeleton, or it would show the rest pose.
          const skinned = m as SkinnedMesh;
          let g: Mesh;
          if (skinned.isSkinnedMesh) {
            const sg = new SkinnedMesh(m.geometry, xrayMat(reveal));
            sg.bind(skinned.skeleton, skinned.bindMatrix);
            sg.bindMode = skinned.bindMode;
            g = sg;
          } else g = new Mesh(m.geometry, xrayMat(reveal));
          g.renderOrder = 990;
          g.castShadow = false;
          g.frustumCulled = false;
          m.add(g);
          this.ghosts.push(g);
        }
      }
    }
  }

  /** Drawn at all: the mesh and every parent up to the root are visible. */
  private shown(o: Object3D): boolean {
    for (let p: Object3D | null = o; p && p !== this.root; p = p.parent) if (!p.visible) return false;
    return true;
  }

  dispose() {
    this.update(false, null);
  }
}
