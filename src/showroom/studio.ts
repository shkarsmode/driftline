import {
  BackSide,
  Box3,
  BoxGeometry,
  DoubleSide,
  PlaneGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  ShadowMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Renderer } from '../render/renderer';

/** Vertical gradient backdrop with a soft glow behind the stage. */
function backdrop(): Mesh {
  const mat = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new Color('#1a2431') },
      mid: { value: new Color('#0e141c') },
      bottom: { value: new Color('#06080b') },
      glow: { value: new Color('#2a3a4f') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; uniform vec3 glow;
      varying vec3 vDir;
      void main() {
        float y = vDir.y;
        vec3 c = y > 0.0 ? mix(mid, top, smoothstep(0.0, 0.7, y)) : mix(mid, bottom, smoothstep(0.0, 0.35, -y));
        // A wide glow on the horizon behind the stage, toward -Z.
        float g = pow(max(0.0, dot(normalize(vec3(vDir.x, vDir.y * 2.2, vDir.z)), vec3(0.0, 0.05, -1.0))), 6.0);
        c += glow * g * 0.9;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const m = new Mesh(new SphereGeometry(60, 48, 24), mat);
  m.renderOrder = -10;
  return m;
}

/**
 * Image-based light for product shots: a dark room with three softboxes (a big key above the
 * front left, a tall strip on the right, a cool strip behind), so metal and gloss show crisp
 * highlights against black instead of mirroring a bright room.
 */
function studioEnvironment(): Scene {
  const env = new Scene();
  const room = new Mesh(new BoxGeometry(24, 12, 24), new MeshBasicMaterial({ color: '#161a20', side: BackSide }));
  room.position.y = 3;
  env.add(room);
  const floor = new Mesh(new PlaneGeometry(24, 24), new MeshBasicMaterial({ color: '#16191e' }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -2.9;
  env.add(floor);
  const box = (w: number, h: number, color: string, scale: number, pos: [number, number, number]) => {
    const m = new Mesh(
      new PlaneGeometry(w, h),
      new MeshBasicMaterial({ color: new Color(color).multiplyScalar(scale), side: DoubleSide }),
    );
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    env.add(m);
  };
  // Key softbox overhead front left, a white bounce card low in front, a tall strip on the
  // right, a cool strip behind and a broad dim card overhead so chrome reads as bright metal.
  box(10, 6, '#fff4e8', 4.2, [-5, 7, 6]);
  box(14, 4, '#d9dee6', 0.9, [2, -1, 10]);
  box(2, 8, '#eef4ff', 3.2, [9, 1.5, 1]);
  box(10, 1.4, '#a8d0ff', 2.6, [0, 4, -10]);
  box(12, 12, '#c8d0da', 0.45, [0, 9, 0]);
  return env;
}

/** A floor disc that fades out at the rim so the stage floats in the backdrop. */
function floorDisc(radius: number): Mesh {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const tex = new CanvasTexture(c);
  const m = new Mesh(
    new CircleGeometry(radius, 64),
    new MeshStandardMaterial({ color: '#141b24', roughness: 0.55, metalness: 0.2, alphaMap: tex, transparent: true }),
  );
  m.rotation.x = -Math.PI / 2;
  m.receiveShadow = true;
  return m;
}

export interface ShowOptions {
  /** Hover height of the model's center above the podium, in model radii. */
  lift?: number;
  /** Extra framing distance multiplier. */
  distance?: number;
}

/**
 * A photo studio for one object at a time: gradient backdrop, a podium with a glowing rim,
 * key, rim and fill lights over a neutral room environment, an orbit camera that frames the
 * object's bounds and a slow turntable. The same post chain as the game (AO, bloom, AgX).
 */
export class Studio {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(30, 1, 0.01, 200);
  readonly renderer: Renderer;
  readonly controls: OrbitControls;
  /** The turntable: the shown object sits in here. */
  readonly stage = new Group();
  readonly key: DirectionalLight;
  readonly rim: DirectionalLight;
  readonly fill: DirectionalLight;
  private readonly podium: Group;
  private readonly ringMat: MeshBasicMaterial;
  private readonly shadowCatcher: Mesh;
  private current: Object3D | null = null;
  private outgoing: { obj: Object3D; t: number } | null = null;
  private incomingT = 1;
  private radius = 0.5;
  private readonly center = new Vector3();
  /** Turntable speed, radians per second. */
  spin = 0.32;
  /** Seconds after the last drag before the turntable resumes. */
  private idle = 0;
  /** Pixels on the right covered by UI; the projection shifts so the object centers in the rest. */
  rightInset = 0;
  leftInset = 0;
  /** Pixels at the bottom covered by UI; the object is framed in the space above. */
  bottomInset = 0;
  /** Default camera angle around the object, degrees. */
  defaultAzimuth = 34;
  defaultElevation = 17;
  private distanceScale = 1;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas, this.scene, this.camera);
    this.renderer.setAo(0.12, 0.35, 1.6);
    this.renderer.setBloom(0.35, 0.9);
    const gl = this.renderer.gl;
    gl.shadowMap.enabled = true;

    const pmrem = new PMREMGenerator(gl);
    this.scene.environment = pmrem.fromScene(studioEnvironment(), 0.02).texture;
    this.scene.environmentIntensity = 0.9;
    pmrem.dispose();
    this.scene.add(backdrop());

    // Key: warm, high and to the front left, with soft shadows on the podium.
    this.key = new DirectionalLight('#fff1e0', 2.6);
    this.key.position.set(-2.2, 3.4, 2.4);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.bias = -0.0002;
    this.key.shadow.normalBias = 0.01;
    this.key.shadow.radius = 4;
    // Rim: cool, from behind on the right, to cut the silhouette out of the dark backdrop.
    this.rim = new DirectionalLight('#9cc8ff', 3.2);
    this.rim.position.set(2.6, 1.6, -3);
    // Fill: low and soft from the right front.
    this.fill = new DirectionalLight('#c9d6e6', 0.6);
    this.fill.position.set(3, 0.6, 2.2);
    this.scene.add(this.key, this.rim, this.fill, new HemisphereLight('#3a4a5e', '#0a0d11', 0.35));

    // Podium: a dark puck, a glowing rim ring in the accent color and a soft floor.
    this.podium = new Group();
    const puck = new Mesh(
      new CylinderGeometry(1, 1.04, 0.12, 96, 1),
      new MeshStandardMaterial({ color: '#141a22', roughness: 0.55, metalness: 0.3 }),
    );
    puck.position.y = -0.06;
    puck.receiveShadow = true;
    const top = new Mesh(
      new CylinderGeometry(0.94, 0.94, 0.004, 96, 1),
      new MeshStandardMaterial({ color: '#2a3340', roughness: 0.62, metalness: 0.25 }),
    );
    top.position.y = 0.002;
    top.receiveShadow = true;
    this.ringMat = new MeshBasicMaterial({ color: new Color('#ff6b2c').multiplyScalar(1.4), toneMapped: true });
    const ring = new Mesh(new TorusGeometry(1.03, 0.0045, 6, 160), this.ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -0.004;
    this.shadowCatcher = new Mesh(new CircleGeometry(0.94, 64), new ShadowMaterial({ opacity: 0.5 }));
    this.shadowCatcher.rotation.x = -Math.PI / 2;
    this.shadowCatcher.position.y = 0.005;
    this.shadowCatcher.receiveShadow = true;
    const floor = floorDisc(6);
    floor.position.y = -0.12;
    this.podium.add(puck, top, ring, this.shadowCatcher, floor);
    this.scene.add(this.podium, this.stage);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minPolarAngle = 0.25;
    this.controls.maxPolarAngle = 1.72;
    this.controls.rotateSpeed = 0.7;
    this.controls.zoomSpeed = 0.8;
    this.controls.addEventListener('start', () => (this.idle = -1));
    this.controls.addEventListener('end', () => (this.idle = 0));

    window.addEventListener('resize', () => this.applyInsets());
    this.applyInsets();
  }

  setAccent(color: string) {
    this.ringMat.color.set(color).multiplyScalar(1.4);
  }

  /** Shift the projection so the object centers in the part of the screen not under UI. */
  applyInsets() {
    const w = this.renderer.width;
    const h = this.renderer.height;
    const shift = (this.rightInset - this.leftInset) / 2;
    const shiftY = this.bottomInset / 2;
    if (Math.abs(shift) < 1 && shiftY < 1) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, shift, shiftY, w, h);
    this.camera.updateProjectionMatrix();
    if (this.current) this.refit(false);
  }

  /** Distance that fits the object's bounding sphere into the free part of the screen. */
  private fitDistance(): number {
    const w = this.renderer.width;
    const h = this.renderer.height;
    // Half angles of the free part of the screen (the whole screen is fov / 2 high).
    const screenHalfV = (this.camera.fov * Math.PI) / 360;
    const halfV = Math.atan(Math.tan(screenHalfV) * (Math.max(200, h - this.bottomInset) / h));
    const freeW = Math.max(200, w - this.leftInset - this.rightInset);
    const halfH = Math.atan(Math.tan(screenHalfV) * (freeW / h));
    return (this.radius / Math.sin(Math.min(halfV, halfH * 0.94))) * this.distanceScale;
  }

  /** Re-aim at the object; keep the user's orbit direction unless `reset` asks for the default. */
  private refit(reset: boolean) {
    const dist = this.fitDistance();
    this.controls.target.copy(this.center);
    const off = this.camera.position.clone().sub(this.controls.target);
    if (reset || off.lengthSq() < 1e-6) {
      const az = (this.defaultAzimuth * Math.PI) / 180;
      const el = (this.defaultElevation * Math.PI) / 180;
      off.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    }
    off.setLength(dist);
    this.camera.position.copy(this.center).add(off);
    this.camera.near = Math.max(0.005, dist * 0.02);
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = dist * 0.4;
    this.controls.maxDistance = dist * 1.8;
    this.controls.update();
  }

  /**
   * Put an object on the stage. The podium scales to the object, the camera reframes, the old
   * object sinks away while the new one rises in.
   */
  show(obj: Object3D, opts: ShowOptions = {}) {
    if (this.current) this.outgoing = { obj: this.current, t: 0 };
    this.current = obj;
    this.incomingT = 0;
    obj.updateMatrixWorld(true);
    const box = new Box3().setFromObject(obj);
    const size = box.getSize(new Vector3());
    const c = box.getCenter(new Vector3());
    this.radius = Math.max(0.12, size.length() / 2);
    // Center the object on the turntable axis, lifted above the podium.
    const lift = (opts.lift ?? 0.75) * this.radius;
    obj.position.sub(c).add(new Vector3(0, lift + size.y * 0.0, 0));
    obj.userData.baseY = obj.position.y;
    this.stage.add(obj);
    this.center.set(0, lift, 0);
    // Podium sized to the object.
    const pr = this.radius * 0.82;
    this.podium.scale.set(pr, pr, pr);
    // Shadow frustum around the stage.
    const sh = this.key.shadow.camera;
    const e = this.radius * 1.6;
    sh.left = -e;
    sh.right = e;
    sh.top = e;
    sh.bottom = -e;
    sh.near = 0.1;
    sh.far = 20;
    sh.updateProjectionMatrix();
    const dir = this.key.position.clone().normalize();
    this.key.position.copy(dir.multiplyScalar(6));
    this.key.target.position.set(0, 0, 0);
    // Frame: fit the bounding sphere into the free part of the screen.
    this.distanceScale = opts.distance ?? 1;
    this.refit(false);
  }

  /** Set the camera to a named angle around the current object (for captures). */
  setView(azimuthDeg: number, elevationDeg: number, distanceScale = 1) {
    const dist = this.fitDistance() * distanceScale;
    const az = (azimuthDeg * Math.PI) / 180;
    const el = (elevationDeg * Math.PI) / 180;
    this.camera.position.set(
      this.center.x + Math.sin(az) * Math.cos(el) * dist,
      this.center.y + Math.sin(el) * dist,
      this.center.z + Math.cos(az) * Math.cos(el) * dist,
    );
    this.controls.target.copy(this.center);
    this.controls.update();
  }

  update(dt: number) {
    // Turntable, paused while the user drags and for a moment after.
    if (this.idle >= 0) this.idle += dt;
    const spinK = this.idle < 0 ? 0 : Math.min(1, Math.max(0, (this.idle - 2.5) / 1.5));
    this.stage.rotation.y += this.spin * spinK * dt;

    if (this.outgoing) {
      const o = this.outgoing;
      o.t += dt / 0.28;
      const k = Math.min(1, o.t);
      o.obj.position.y = (o.obj.userData.baseY ?? 0) - k * k * this.radius * 0.9;
      o.obj.scale.setScalar(1 - k * 0.35);
      if (k >= 1) {
        this.stage.remove(o.obj);
        this.outgoing = null;
      }
    }
    if (this.current && this.incomingT < 1) {
      this.incomingT = Math.min(1, this.incomingT + dt / 0.45);
      const k = 1 - Math.pow(1 - this.incomingT, 3);
      const obj = this.current;
      obj.visible = !this.outgoing || this.incomingT > 0.25;
      obj.position.y = (obj.userData.baseY ?? 0) - (1 - k) * this.radius * 0.6;
      obj.scale.setScalar(0.85 + 0.15 * k);
    }
    this.controls.update(dt);
  }

  render(dt: number) {
    this.renderer.render(dt);
  }

  /** Render one frame and return it as a PNG. */
  capture(): Promise<Blob> {
    this.render(0);
    return new Promise((res, rej) => this.canvas.toBlob((b) => (b ? res(b) : rej(new Error('no image'))), 'image/png'));
  }
}
