import {
  AdditiveBlending,
  BoxGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  ShaderMaterial,
  type Vector3,
} from 'three';
import type { Dropship } from '../br/dropship';
import type { Ring } from '../br/ring';

/**
 * The ring wall: an open cylinder around the safe area, a translucent orange curtain with
 * slow vertical streaks, brighter at the base and fading out high up so it reads from both
 * sides without hiding the sky.
 */
export class RingView {
  readonly mesh: Mesh;
  private readonly mat: ShaderMaterial;
  private static readonly HEIGHT = 520;

  constructor() {
    this.mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      blending: AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uColor: { value: new Color('#ff6a2b') }, uRadius: { value: 600 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorld;
        void main() {
          vUv = uv;
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uColor;
        uniform float uRadius;
        varying vec2 vUv;
        varying vec3 vWorld;
        float h(float x) { return fract(sin(x * 91.7) * 43758.5); }
        void main() {
          // Broad, soft streaks (about one every 14 m around) drifting upward over a tinted haze.
          float around = vUv.x * 6.2831 * uRadius / 14.0;
          float id = floor(around);
          float streak = smoothstep(0.5, 0.0, abs(fract(around) - 0.5)) * (0.35 + 0.65 * h(id));
          float flow = fract(vUv.y * 2.0 - uTime * (0.04 + 0.06 * h(id + 3.0)));
          float band = smoothstep(0.0, 0.3, flow) * smoothstep(1.0, 0.55, flow);
          float base = 0.11 + 0.16 * streak * band;
          // Strong near the ground, gone by about 60% of the height; far walls stay faint.
          float fade = smoothstep(0.62, 0.04, vUv.y) * (0.55 + 0.45 * smoothstep(0.0, 0.03, vUv.y));
          float d = distance(vWorld, cameraPosition);
          fade *= 1.0 - 0.7 * smoothstep(80.0, 600.0, d);
          gl_FragColor = vec4(uColor * base * fade * 1.5, base * fade);
        }`,
    });
    this.mesh = new Mesh(new CylinderGeometry(1, 1, RingView.HEIGHT, 160, 1, true), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  update(ring: Ring, dt: number) {
    const c = ring.now;
    this.mesh.visible = c.r > 0.5;
    this.mesh.position.set(c.x, RingView.HEIGHT / 2 - 40, c.z);
    this.mesh.scale.set(c.r, 1, c.r);
    this.mat.uniforms.uTime.value += dt;
    this.mat.uniforms.uRadius.value = Math.max(1, c.r);
  }
}

/** The dropship: an original heavy lifter with four engine pods, flying the pass. */
export class ShipView {
  readonly root = new Group();
  private readonly glow: MeshBasicMaterial;

  constructor() {
    const hull = new MeshStandardMaterial({ color: '#cfd4da', roughness: 0.4, metalness: 0.5 });
    const dark = new MeshStandardMaterial({ color: '#2a2f37', roughness: 0.6, metalness: 0.4 });
    const accent = new MeshStandardMaterial({ color: '#f2b544', roughness: 0.5, metalness: 0.3 });
    this.glow = new MeshBasicMaterial({
      color: '#7fd4ff',
      transparent: true,
      opacity: 0.9,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    const add = (m: Mesh, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.castShadow = true;
      this.root.add(m);
      return m;
    };
    // Built along -Z (forward), 46 m long.
    add(new Mesh(new CapsuleGeometry(4.2, 34, 6, 16), hull), 0, 0, 0, Math.PI / 2);
    add(new Mesh(new BoxGeometry(9.5, 3, 12), hull), 0, -2.6, 4);
    add(new Mesh(new BoxGeometry(5, 1.4, 6), dark), 0, 2.2, -16);
    add(new Mesh(new BoxGeometry(40, 0.9, 7), hull), 0, 1.2, 2);
    add(new Mesh(new BoxGeometry(40.2, 0.3, 1.2), accent), 0, 1.75, -1.2);
    add(new Mesh(new BoxGeometry(1, 7, 6), hull), 0, 5, 18);
    add(new Mesh(new BoxGeometry(14, 0.7, 4), hull), 0, 2, 19);
    for (const x of [-15, -8, 8, 15]) {
      add(new Mesh(new CylinderGeometry(1.5, 1.7, 7, 16), dark), x, 0.3, 3, Math.PI / 2);
      add(new Mesh(new CylinderGeometry(1.25, 1.25, 0.3, 16), this.glow), x, 0.3, 6.6, Math.PI / 2);
    }
    // Open ramp at the back, where everyone jumps from.
    add(new Mesh(new BoxGeometry(6, 0.4, 7), dark), 0, -3.6, 18.5, 0.45);
  }

  update(ship: Dropship, cam: Vector3, t: number) {
    this.root.visible = !ship.done || ship.t < ship.duration + 6;
    // Keep flying straight on past the end of the pass for a moment.
    const extra = Math.max(0, ship.t - ship.duration) * ship.vel.length();
    this.root.position.copy(ship.pos).addScaledVector(ship.dir, extra);
    this.root.position.y += 6;
    this.root.rotation.set(0, Math.atan2(-ship.dir.x, -ship.dir.z), Math.sin(t * 0.7) * 0.02);
    this.glow.opacity = 0.75 + 0.2 * Math.sin(t * 13);
    void cam;
  }
}
