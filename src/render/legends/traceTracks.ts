import {
  CustomBlending,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  Vector3,
} from 'three';
import { SPOOR, spoorIfAny } from '../../legends/trace';
import { TRACE_GREEN, TRACE_HOT } from './traceScan';
import type { LegendViewCtx } from './types';

/** Prints drawn at most, how far from the player they show, and how often the list is rebuilt. */
const MAX = 640;
const RANGE = 40;
const REBUILD = 0.12;
/** The print (width, length) and the quad around it that also holds its glow, in meters. */
const PRINT_W = 0.19;
const PRINT_L = 0.38;
const QUAD_W = 0.5;
const QUAD_L = 0.7;

const VERT = /* glsl */ `
  attribute vec3 aPos;
  attribute vec4 aDir;
  attribute vec2 aMeta;
  uniform float uNow;
  varying vec2 vUv;
  varying float vAge;
  varying float vSide;
  void main() {
    // Lay the quad on the ground: along the way walked, tilted to the floor's slope.
    vec3 up = vec3(aDir.z, sqrt(max(0.0, 1.0 - aDir.z * aDir.z - aDir.w * aDir.w)), aDir.w);
    vec3 fwd = vec3(aDir.x, 0.0, aDir.y);
    fwd = normalize(fwd - up * dot(fwd, up));
    vec3 right = cross(fwd, up);
    // Far prints grow a little so a trail still reads at range.
    float k = clamp(distance(cameraPosition, aPos) / 18.0, 1.0, 1.8);
    vec3 c = aPos + right * (aMeta.y * 0.12 * k) + up * 0.035;
    vec3 w = c + (right * (position.x * ${QUAD_W.toFixed(3)}) + fwd * (position.y * ${QUAD_L.toFixed(3)})) * k;
    vUv = position.xy * 2.0;
    vAge = uNow - aMeta.x;
    vSide = aMeta.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }`;

const FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform float uTime;
  uniform float uLife;
  varying vec2 vUv;
  varying float vAge;
  varying float vSide;
  void main() {
    // A boot print in print space (it spans about -1..1): the sole and, apart from it, the
    // heel, mirrored per foot.
    vec2 p = vUv * vec2(${(QUAD_W / PRINT_W).toFixed(4)}, ${(QUAD_L / PRINT_L).toFixed(4)});
    p.x *= vSide;
    float sole = length((p - vec2(0.06, 0.34)) / vec2(0.9, 0.6));
    float heel = length((p - vec2(0.0, -0.68)) / vec2(0.64, 0.3));
    float d = min(sole, heel);
    // A soft glow around the print.
    float halo = exp(-max(d - 0.9, 0.0) * 1.4) * (1.0 - smoothstep(0.45, 1.0, length(vUv)));
    if (d > 1.0 && halo < 0.02) discard;
    float shape = 1.0 - smoothstep(0.84, 1.0, d);
    float rim = smoothstep(0.52, 0.88, d) * shape;
    float tread = step(0.62, fract(p.y * 3.2 + abs(p.x) * 0.9)) * shape * (1.0 - rim);
    // Fresh prints burn hot; older ones settle to green and fade near the end of their life.
    // A shimmer runs along the trail toward the freshest print, the way to go.
    float age = clamp(vAge / uLife, 0.0, 1.0);
    float fade = 1.0 - pow(age, 1.6);
    float fresh = exp(-vAge * 0.25);
    float pulse = 0.85 + 0.15 * sin(uTime * 4.0 + vAge * 1.5);
    vec3 col = uColor * ((shape * 0.38 + tread * 0.3 + rim * 1.1) * pulse + halo * 0.25)
      + uHot * (rim * 0.6 + shape * 0.2) * fresh;
    // Premultiplied: the ground darkens under the print, so it reads on a bright floor too.
    gl_FragColor = vec4(col * fade, shape * 0.65 * fade);
  }`;

/**
 * SPOOR for the local TRACE: enemy footprints within RANGE meters, glowing on the ground
 * along the way they walked, brightest when fresh and fading over their life. One instanced
 * draw; the list is rebuilt from the match's footprint store a few times a second (only when
 * it changed or the player moved), and the fading happens in the shader.
 */
export class SpoorView {
  private readonly geo = new InstancedBufferGeometry();
  private readonly mat: ShaderMaterial;
  private readonly mesh: Mesh;
  private readonly pos = new InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
  private readonly dir = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private readonly meta = new InstancedBufferAttribute(new Float32Array(MAX * 2), 2);
  private readonly attrs = [this.pos, this.dir, this.meta];
  private builtAt = -1;
  private builtVersion = -1;
  private readonly builtFrom = new Vector3(1e9, 0, 0);
  /** Prints drawn right now (tests and the readout). */
  count = 0;

  constructor(ctx: LegendViewCtx) {
    this.geo.setAttribute('position', new Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    for (const a of this.attrs) a.setUsage(DynamicDrawUsage);
    this.geo.setAttribute('aPos', this.pos);
    this.geo.setAttribute('aDir', this.dir);
    this.geo.setAttribute('aMeta', this.meta);
    this.geo.instanceCount = 0;
    this.mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      uniforms: {
        uColor: { value: TRACE_GREEN },
        uHot: { value: TRACE_HOT },
        uNow: { value: 0 },
        uTime: { value: 0 },
        uLife: { value: SPOOR.life },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
    });
    this.mesh = new Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    ctx.scene.add(this.mesh);
  }

  update(ctx: LegendViewCtx) {
    const m = ctx.match;
    const st = spoorIfAny(m);
    const me = ctx.me;
    this.mesh.visible = !!st && me.state !== 'dead';
    if (!st) return;
    this.mat.uniforms.uNow.value = m.time;
    this.mat.uniforms.uTime.value = ctx.time;
    const at = me.mover.pos;
    const moved = this.builtFrom.distanceToSquared(at) > 4;
    if (m.time - this.builtAt < REBUILD || (st.version === this.builtVersion && !moved)) return;
    this.builtAt = m.time;
    this.builtVersion = st.version;
    this.builtFrom.copy(at);
    const team = me.team;
    const r2 = RANGE * RANGE;
    const oldest = m.time - SPOOR.life;
    const P = this.pos.array as Float32Array;
    const D = this.dir.array as Float32Array;
    const M = this.meta.array as Float32Array;
    let n = 0;
    // Newest first through the ring, until the prints get too old.
    let k = st.head;
    for (let i = 0; i < st.size && n < MAX; i++) {
      k = k === 0 ? SPOOR.cap - 1 : k - 1;
      if (st.t[k] < oldest) break;
      if (st.team[k] === team) continue;
      const ex = st.x[k] - at.x;
      const ez = st.z[k] - at.z;
      if (ex * ex + ez * ez > r2 || Math.abs(st.y[k] - at.y) > 12) continue;
      P[n * 3] = st.x[k];
      P[n * 3 + 1] = st.y[k];
      P[n * 3 + 2] = st.z[k];
      D[n * 4] = st.dx[k];
      D[n * 4 + 1] = st.dz[k];
      D[n * 4 + 2] = st.nx[k];
      D[n * 4 + 3] = st.nz[k];
      M[n * 2] = st.t[k];
      M[n * 2 + 1] = st.side[k];
      n++;
    }
    this.count = n;
    this.geo.instanceCount = n;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = true;
    }
  }

  dispose() {
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}
