import {
  AdditiveBlending,
  AgXToneMapping,
  AnimationMixer,
  BackSide,
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Fog,
  Group,
  HemisphereLight,
  type Material,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Points,
  PointsMaterial,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import { onSettingsChange, settings } from '../core/settings';
import { LEGENDS, type LegendId } from '../legends/roster';
import { idleClip, loadLegendModel, type LegendModel } from './legendModels';

/**
 * The menu's 3D backdrop: the selected legend on a landing pad on a high deck at dusk, the sea
 * far below and TIDEBREAK's ridge of wind turbines in the haze. One plain render pass (MSAA,
 * AgX tone mapping, one small shadow map), no post effects, pixel ratio capped at 1.5.
 */

const SUN_DIR = new Vector3(0.62, 0.09, -0.78).normalize();
const SEA_Y = -55;
const PAD_TOP = 0.172;
/** Camera aim: the middle of the pad-to-head box. */
const TARGET = new Vector3(0, 1.08, 0);
/** The legend turns a little toward the menu on the left. */
const BASE_YAW = -0.32;

export interface Insets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Shown {
  id: LegendId;
  model: LegendModel;
  holder: Group;
  mixer: AnimationMixer;
}

/** A soft round sprite: white center fading to transparent. */
function radialTexture(size = 128, falloff = 1): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35 * falloff, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return new CanvasTexture(c);
}

/** Deck markings: concentric guide rings, a dashed ring and radial ticks around the pad. */
function deckTexture(): CanvasTexture {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1a2029';
  g.fillRect(0, 0, S, S);
  // Brushed plates: faint rings of slightly different tone.
  for (let r = 40; r < 512; r += 18) {
    g.strokeStyle = `rgba(255,255,255,${0.012 + ((r * 7) % 5) * 0.004})`;
    g.lineWidth = 9;
    g.beginPath();
    g.arc(S / 2, S / 2, r, 0, Math.PI * 2);
    g.stroke();
  }
  const m = 512 / 18; // pixels per meter (the deck is 18 m in radius)
  const ring = (rm: number, w: number, a: number, dash: number[] = []) => {
    g.setLineDash(dash);
    g.strokeStyle = `rgba(255,255,255,${a})`;
    g.lineWidth = w;
    g.beginPath();
    g.arc(S / 2, S / 2, rm * m, 0, Math.PI * 2);
    g.stroke();
  };
  ring(1.45, 3, 0.2);
  ring(2.3, 2, 0.12, [14, 10]);
  ring(4.2, 2, 0.09);
  ring(7.5, 3, 0.07);
  g.setLineDash([]);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const r0 = (i % 6 === 0 ? 2.6 : 2.85) * m;
    const r1 = 3.4 * m;
    g.strokeStyle = `rgba(255,255,255,${i % 6 === 0 ? 0.22 : 0.1})`;
    g.lineWidth = i % 6 === 0 ? 5 : 3;
    g.beginPath();
    g.moveTo(S / 2 + Math.cos(a) * r0, S / 2 + Math.sin(a) * r0);
    g.lineTo(S / 2 + Math.cos(a) * r1, S / 2 + Math.sin(a) * r1);
    g.stroke();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Alpha for the deck: solid in the middle, gone at the rim, so the deck floats in the haze. */
function fadeTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, '#fff');
  grad.addColorStop(0.45, '#fff');
  grad.addColorStop(1, '#000');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  return new CanvasTexture(c);
}

/**
 * The swap beam: an open cylinder of light, bright at the base and gone at the top, strongest
 * where it faces the camera so its sides melt into the air instead of drawing hard edges.
 */
function beamMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    uniforms: { color: { value: new Color('#ff6b2c') }, opacity: { value: 0 } },
    vertexShader: /* glsl */ `
      varying float vY;
      varying float vFacing;
      void main() {
        vY = uv.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vFacing = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      uniform float opacity;
      varying float vY;
      varying float vFacing;
      void main() {
        float a = pow(vFacing, 2.2) * (0.25 * pow(1.0 - vY, 0.6) + 0.75 * pow(1.0 - vY, 3.0));
        gl_FragColor = vec4(color, a * opacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

function skyMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: {
      zenith: { value: new Color('#0c1230') },
      upper: { value: new Color('#3a3b6e') },
      horizon: { value: new Color('#f08d62') },
      below: { value: new Color('#121624') },
      sunColor: { value: new Color('#ffad6b') },
      sunDir: { value: SUN_DIR },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 zenith; uniform vec3 upper; uniform vec3 horizon; uniform vec3 below;
      uniform vec3 sunColor; uniform vec3 sunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;
        float s = max(dot(d, sunDir), 0.0);
        // The horizon is warm toward the sun and cools to violet away from it.
        vec3 h = mix(upper * 1.35, horizon, 0.35 + 0.65 * pow(s, 2.0));
        vec3 c = mix(h, upper, smoothstep(0.0, 0.3, y));
        c = mix(c, zenith, smoothstep(0.25, 0.9, y));
        c = mix(c, below, smoothstep(0.0, 0.08, -y));
        c += sunColor * (0.25 * pow(s, 5.0) + 0.55 * pow(s, 40.0));
        c += sunColor * 3.0 * smoothstep(0.99955, 0.9998, s);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// Small value noise for the distant island's silhouette.
const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
function vnoise(x: number, y: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = x - xi;
  const v = y - yi;
  const su = u * u * (3 - 2 * u);
  const sv = v * v * (3 - 2 * v);
  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
}
function fbm(x: number, y: number) {
  let s = 0;
  let a = 0.5;
  let f = 1;
  for (let i = 0; i < 4; i++) {
    s += a * vnoise(x * f, y * f);
    f *= 2.03;
    a *= 0.5;
  }
  return s;
}

/** Height of the far island above the sea at island-local (x, z). */
function islandHeight(x: number, z: number) {
  const nx = x / 700;
  const nz = z / 210;
  const r = Math.sqrt(nx * nx + nz * nz) + (fbm(x / 260, z / 260) - 0.5) * 0.4;
  const mask = 1 - MathUtils.smoothstep(r, 0.5, 1);
  const ridge = Math.exp(-(((z + 30 - 0.1 * x) / 70) ** 2)) * 55;
  return mask * (10 + 70 * fbm(x / 200 + 3, z / 200 + 7) ** 1.7 + ridge) - 4;
}

export class Lobby {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(30, 1, 0.1, 5000);
  /** Frames rendered over the last second. */
  fps = 0;
  private readonly stage = new Group();
  private readonly cache = new Map<LegendId, Promise<Shown>>();
  private current: Shown | null = null;
  private outgoing: { s: Shown; t: number } | null = null;
  private wanted: LegendId | null = null;
  private incomingT = 1;
  private readonly accent = new Color('#ff6b2c');
  private readonly accentTarget = new Color('#ff6b2c');
  private readonly ringMat = new MeshBasicMaterial({ color: '#ff6b2c' });
  private readonly innerRingMat = new MeshBasicMaterial({ color: '#ff6b2c', transparent: true, opacity: 0.5 });
  private readonly poolMat: MeshBasicMaterial;
  private readonly haloMat: MeshBasicMaterial;
  private readonly beamMat: ShaderMaterial;
  private readonly beam: Mesh;
  private readonly legendRim: DirectionalLight;
  private readonly key: DirectionalLight;
  private readonly dust: Points;
  private readonly dustBase: Float32Array;
  private readonly rotors: Group[] = [];
  private readonly beacons: MeshBasicMaterial[] = [];
  private insets: Insets = { left: 0, right: 0, top: 0, bottom: 0 };
  private width = 1;
  private height = 1;
  private dist = 7;
  private time = 0;
  private flash = 0;
  private yaw = BASE_YAW;
  private dragging = false;
  private dragX = 0;
  private sinceDrag = 99;
  private readonly mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  private raf = 0;
  private last = 0;
  private frames = 0;
  private fpsT = 0;
  private readonly offSettings: () => void;

  constructor(readonly canvas: HTMLCanvasElement) {
    const r = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    r.outputColorSpace = SRGBColorSpace;
    r.toneMapping = AgXToneMapping;
    r.toneMappingExposure = 1.08;
    r.shadowMap.enabled = settings.shadows !== 'off';
    r.shadowMap.type = PCFShadowMap;
    this.renderer = r;

    const sky = new Mesh(new SphereGeometry(3000, 48, 24), skyMaterial());
    this.scene.add(sky);
    // Image-based light from the same sky over a dark sea.
    const env = new Scene();
    env.add(new Mesh(new SphereGeometry(100, 32, 16), skyMaterial()));
    const seaGlow = new Mesh(new CircleGeometry(100, 32), new MeshBasicMaterial({ color: '#1a1c26' }));
    seaGlow.rotation.x = -Math.PI / 2;
    seaGlow.position.y = -6;
    env.add(seaGlow);
    const pmrem = new PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(env, 0.04).texture;
    this.scene.environmentIntensity = 0.6;
    pmrem.dispose();
    this.scene.fog = new Fog('#6c5a78', 80, 1900);

    // Lights: warm key from the front left (the one shadow), the low sun behind on the right,
    // a rim in the legend's color from behind on the left and a cool fill.
    this.scene.add(new HemisphereLight('#7f8fc4', '#2a1f1f', 0.5));
    this.key = new DirectionalLight('#ffe4cc', 2.1);
    this.key.position.set(-2.6, 4.6, 3.4);
    this.key.target.position.copy(TARGET);
    this.key.castShadow = true;
    const sh = this.key.shadow;
    sh.mapSize.set(1024, 1024);
    sh.camera.left = -1.7;
    sh.camera.right = 1.7;
    sh.camera.top = 2.4;
    sh.camera.bottom = -1.4;
    sh.camera.near = 0.5;
    sh.camera.far = 14;
    sh.bias = -0.0004;
    sh.normalBias = 0.02;
    sh.radius = 3;
    const sun = new DirectionalLight('#ff9d62', 2.4);
    sun.position
      .copy(SUN_DIR)
      .multiplyScalar(10)
      .add(new Vector3(0, 1.5, 0));
    this.legendRim = new DirectionalLight('#ff6b2c', 2.2);
    this.legendRim.position.set(-3.2, 2.6, -3.4);
    const fill = new DirectionalLight('#8ea4ff', 0.4);
    fill.position.set(3, 1, 3);
    this.scene.add(this.key, this.key.target, sun, this.legendRim, fill);

    this.buildDeck();
    this.buildSeaAndIsland();

    // Soft glows: a pool of the legend's color on the deck, a halo behind it, the swap beam.
    const soft = radialTexture();
    this.poolMat = new MeshBasicMaterial({
      map: soft,
      color: '#ff6b2c',
      transparent: true,
      opacity: 0.32,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    const pool = new Mesh(new CircleGeometry(2.7, 48), this.poolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.006;
    this.haloMat = new MeshBasicMaterial({
      map: radialTexture(128, 1.4),
      color: '#ff6b2c',
      transparent: true,
      opacity: 0.16,
      blending: AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const halo = new Mesh(new PlaneGeometry(8, 8), this.haloMat);
    halo.position.set(0.3, 1.5, -4.5);
    this.beamMat = beamMaterial();
    this.beam = new Mesh(new CylinderGeometry(0.98, 0.98, 3.4, 48, 1, true), this.beamMat);
    this.beam.position.y = PAD_TOP + 1.7;
    this.beam.visible = false;
    this.scene.add(pool, halo, this.beam);

    // Dust drifting through the light.
    const n = 240;
    this.dustBase = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      this.dustBase[i * 3] = (hash(i, 1) - 0.5) * 10;
      this.dustBase[i * 3 + 1] = hash(i, 2) * 4.2;
      this.dustBase[i * 3 + 2] = (hash(i, 3) - 0.65) * 9;
    }
    const dg = new BufferGeometry();
    dg.setAttribute('position', new BufferAttribute(this.dustBase.slice(), 3));
    this.dust = new Points(
      dg,
      new PointsMaterial({
        size: 0.028,
        map: soft,
        color: '#ffd8b0',
        transparent: true,
        opacity: 0.6,
        blending: AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.dust.frustumCulled = false;
    this.scene.add(this.dust);

    this.stage.position.y = PAD_TOP;
    this.stage.rotation.y = BASE_YAW;
    this.scene.add(this.stage);

    this.offSettings = onSettingsChange(() => this.applySettings());
    window.addEventListener('resize', this.resize);
    canvas.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    this.resize();
  }

  private buildDeck() {
    const deckMat = new MeshStandardMaterial({
      map: deckTexture(),
      alphaMap: fadeTexture(),
      transparent: true,
      roughness: 0.55,
      metalness: 0.45,
    });
    const deck = new Mesh(new CircleGeometry(18, 96), deckMat);
    deck.rotation.x = -Math.PI / 2;
    deck.receiveShadow = true;
    this.scene.add(deck);

    const pad = new Group();
    const base = new Mesh(
      new CylinderGeometry(1.05, 1.18, 0.16, 72),
      new MeshStandardMaterial({ color: '#161b23', roughness: 0.38, metalness: 0.65 }),
    );
    base.position.y = 0.08;
    const top = new Mesh(
      new CylinderGeometry(0.97, 0.97, 0.012, 72),
      new MeshStandardMaterial({ color: '#232a35', roughness: 0.55, metalness: 0.4 }),
    );
    top.position.y = 0.166;
    for (const m of [base, top]) {
      m.castShadow = false;
      m.receiveShadow = true;
    }
    const ring = new Mesh(new TorusGeometry(1.005, 0.014, 8, 160), this.ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.163;
    const inner = new Mesh(new TorusGeometry(0.74, 0.006, 6, 128), this.innerRingMat);
    inner.rotation.x = Math.PI / 2;
    inner.position.y = 0.173;
    pad.add(base, top, ring, inner);
    this.scene.add(pad);
  }

  private buildSeaAndIsland() {
    const sea = new Mesh(
      new PlaneGeometry(9000, 9000),
      new MeshStandardMaterial({ color: '#0c1722', roughness: 0.14, metalness: 0.1 }),
    );
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = SEA_Y;
    this.scene.add(sea);

    const g = new PlaneGeometry(1500, 520, 150, 52);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position as BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, islandHeight(p.getX(i), p.getZ(i)));
    g.computeVertexNormals();
    const island = new Group();
    island.position.set(-160, SEA_Y, -950);
    island.rotation.y = 0.12;
    island.add(new Mesh(g, new MeshStandardMaterial({ color: '#2a3340', roughness: 0.95 })));

    // TIDEBREAK's turbine ridge, turning slowly, with blinking beacons.
    const towerGeo = new CylinderGeometry(1.1, 2, 70, 10);
    towerGeo.translate(0, 35, 0);
    const bladeGeo = new BoxGeometry(2.2, 31, 0.6);
    bladeGeo.translate(0, 15.5, 0);
    const white = new MeshStandardMaterial({ color: '#d3d8de', roughness: 0.6 });
    for (const x of [-330, -210, -95, 25, 140, 255]) {
      const z = 0.1 * x - 30;
      const y = islandHeight(x, z) - 2;
      const t = new Group();
      t.position.set(x, y, z);
      t.add(new Mesh(towerGeo, white));
      const nacelle = new Mesh(new BoxGeometry(3.6, 3.6, 9), white);
      nacelle.position.set(0, 71, -1);
      t.add(nacelle);
      const rotor = new Group();
      rotor.position.set(0, 71, 3.8);
      for (let b = 0; b < 3; b++) {
        const blade = new Mesh(bladeGeo, white);
        blade.rotation.z = (b * Math.PI * 2) / 3;
        rotor.add(blade);
      }
      rotor.rotation.z = hash(x, 9) * Math.PI;
      t.add(rotor);
      this.rotors.push(rotor);
      const beaconMat = new MeshBasicMaterial({ color: '#ff3b30', transparent: true, fog: false });
      const beacon = new Mesh(new SphereGeometry(1.4, 8, 6), beaconMat);
      beacon.position.set(0, 73.6, -1);
      t.add(beacon);
      this.beacons.push(beaconMat);
      island.add(t);
    }
    this.scene.add(island);
  }

  /** Show a legend: the pad recolors at once, the model swaps in when it has loaded. */
  async show(id: LegendId) {
    this.wanted = id;
    this.accentTarget.set(LEGENDS[id].color);
    const s = await this.get(id);
    if (this.wanted !== id || this.current === s) return;
    if (this.outgoing) this.stage.remove(this.outgoing.s.holder);
    this.outgoing = this.current ? { s: this.current, t: 0 } : null;
    this.current = s;
    s.holder.position.set(0, 0, 0);
    s.holder.scale.setScalar(1);
    s.holder.visible = !this.outgoing;
    this.stage.add(s.holder);
    this.incomingT = 0;
    this.flash = 1;
  }

  /** Load (once) and prepare a legend. */
  private get(id: LegendId): Promise<Shown> {
    let p = this.cache.get(id);
    if (!p) {
      p = loadLegendModel(id).then((model) => {
        const mixer = new AnimationMixer(model.root);
        const idle = idleClip(model.clips);
        if (idle) mixer.clipAction(idle).play();
        mixer.update(0);
        // Stand on the pad: the lowest point of the posed model at y = 0.
        model.root.updateMatrixWorld(true);
        const box = new Box3().setFromObject(model.root);
        if (Number.isFinite(box.min.y)) model.root.position.y -= box.min.y;
        const holder = new Group();
        holder.add(model.root);
        return { id, model, holder, mixer };
      });
      this.cache.set(id, p);
    }
    return p;
  }

  /** Warm the cache so switching legends is instant. */
  preload(ids: readonly LegendId[]) {
    for (const id of ids) void this.get(id);
  }

  /** Screen space taken by the UI; the legend is framed in the rest. */
  setInsets(insets: Insets) {
    this.insets = insets;
    this.frame();
  }

  start() {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  dispose() {
    this.stop();
    this.offSettings();
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    this.renderer.dispose();
  }

  private applySettings() {
    const on = settings.shadows !== 'off';
    if (this.renderer.shadowMap.enabled !== on) {
      this.renderer.shadowMap.enabled = on;
      this.scene.traverse((o) => {
        const m = (o as Mesh).material as Material | Material[] | undefined;
        if (m) for (const x of Array.isArray(m) ? m : [m]) x.needsUpdate = true;
      });
    }
  }

  private resize = () => {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.width = w;
    this.height = h;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.frame();
  };

  /** Fit the pad-to-head box into the free part of the screen and center it there. */
  private frame() {
    const w = this.width;
    const h = this.height;
    const { left, right, top, bottom } = this.insets;
    const freeW = Math.max(160, w - left - right);
    const freeH = Math.max(160, h - top - bottom);
    const tanV = Math.tan(MathUtils.degToRad(this.camera.fov / 2));
    // 2.25 m of height into 84% of the free height, 1.6 m of width into 80% of the free width.
    const byH = 2.25 / (2 * tanV * 0.84 * (freeH / h));
    const byW = 1.6 / (2 * tanV * this.camera.aspect * 0.8 * (freeW / w));
    this.dist = Math.max(byH, byW);
    this.camera.setViewOffset(w, h, (right - left) / 2, (bottom - top) / 2, w, h);
    this.camera.updateProjectionMatrix();
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.dragging = true;
    this.dragX = e.clientX;
  };

  private onMove = (e: PointerEvent) => {
    this.mouse.tx = (e.clientX / window.innerWidth) * 2 - 1;
    this.mouse.ty = (e.clientY / window.innerHeight) * 2 - 1;
    if (!this.dragging) return;
    this.yaw += (e.clientX - this.dragX) * 0.009;
    this.dragX = e.clientX;
    this.sinceDrag = 0;
  };

  private onUp = () => {
    this.dragging = false;
  };

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.frames++;
    this.fpsT += dt;
    if (this.fpsT >= 1) {
      this.fps = Math.round(this.frames / this.fpsT);
      this.frames = 0;
      this.fpsT = 0;
    }
    this.update(dt);
    this.renderer.render(this.scene, this.camera);
  };

  /** Advance everything by dt seconds (also used to step frames by hand for captures). */
  update(dt: number) {
    this.time += dt;
    const t = this.time;

    // Accent color follows the selected legend.
    const k = 1 - Math.exp(-6 * dt);
    this.accent.lerp(this.accentTarget, k);
    this.flash = Math.max(0, this.flash - dt * 1.6);
    const boost = 1 + this.flash * 2.2;
    this.ringMat.color.copy(this.accent).multiplyScalar(2.4 * boost);
    this.innerRingMat.color.copy(this.accent).multiplyScalar(1.4);
    this.poolMat.color.copy(this.accent);
    this.poolMat.opacity = 0.26 + 0.05 * Math.sin(t * 1.7) + this.flash * 0.4;
    this.haloMat.color.copy(this.accent);
    this.legendRim.color.copy(this.accent);
    this.beamMat.uniforms.color.value.copy(this.accent);

    // Swap: the old legend sinks into the pad, the new one rises in a beam.
    if (this.outgoing) {
      const o = this.outgoing;
      o.t += dt / 0.28;
      const e = Math.min(1, o.t);
      o.s.holder.position.y = -e * e * 0.7;
      o.s.holder.scale.setScalar(1 - e * 0.25);
      if (e >= 1) {
        this.stage.remove(o.s.holder);
        o.s.holder.position.set(0, 0, 0);
        o.s.holder.scale.setScalar(1);
        this.outgoing = null;
      }
    }
    const cur = this.current;
    if (cur && this.incomingT < 1) {
      this.incomingT = Math.min(1, this.incomingT + dt / 0.55);
      const e = 1 - Math.pow(1 - this.incomingT, 3);
      cur.holder.visible = !this.outgoing || this.incomingT > 0.3;
      cur.holder.position.y = -(1 - e) * 0.45;
      cur.holder.scale.setScalar(0.92 + 0.08 * e);
    }
    const beamT = this.incomingT;
    this.beam.visible = beamT < 1;
    if (this.beam.visible) {
      this.beamMat.uniforms.opacity.value = Math.sin(Math.min(1, beamT * 1.4) * Math.PI) * 1.1;
      this.beam.scale.set(1, 0.4 + 0.6 * Math.min(1, beamT * 1.6), 1);
      this.beam.position.y = PAD_TOP + 1.7 * this.beam.scale.y;
    }
    cur?.mixer.update(dt);
    this.outgoing?.s.mixer.update(dt);

    // Drag turns the legend; it settles back to its pose a moment after release.
    this.sinceDrag += dt;
    if (!this.dragging && this.sinceDrag > 1.2) this.yaw += (BASE_YAW - this.yaw) * (1 - Math.exp(-1.6 * dt));
    this.stage.rotation.y = this.yaw;

    // Slow camera drift plus a touch of mouse parallax.
    const m = this.mouse;
    m.x += (m.tx - m.x) * (1 - Math.exp(-2.5 * dt));
    m.y += (m.ty - m.y) * (1 - Math.exp(-2.5 * dt));
    const az = 0.07 * Math.sin(t * 0.083) + 0.03 * Math.sin(t * 0.21) - m.x * 0.05;
    const el = 0.055 + 0.012 * Math.sin(t * 0.11) + m.y * 0.02;
    const d = this.dist * (1 + 0.015 * Math.sin(t * 0.07));
    this.camera.position.set(
      TARGET.x + Math.sin(az) * Math.cos(el) * d,
      TARGET.y + Math.sin(el) * d,
      TARGET.z + Math.cos(az) * Math.cos(el) * d,
    );
    this.camera.lookAt(TARGET);

    // Turbines and beacons far away; dust drifting up through the light.
    for (const [i, rotor] of this.rotors.entries()) rotor.rotation.z += dt * (0.32 + 0.05 * i);
    for (const [i, b] of this.beacons.entries()) b.opacity = (t + i * 0.37) % 2.2 < 0.35 ? 1 : 0.08;
    const pos = this.dust.geometry.attributes.position as BufferAttribute;
    const arr = pos.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const ph = i * 0.37;
      arr[i] = this.dustBase[i] + Math.sin(t * 0.13 + ph) * 0.35;
      arr[i + 1] = (this.dustBase[i + 1] + t * 0.06) % 4.2;
      arr[i + 2] = this.dustBase[i + 2] + Math.cos(t * 0.11 + ph) * 0.3;
    }
    pos.needsUpdate = true;
  }

  /** Render one frame now (for captures with the loop stopped). */
  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
