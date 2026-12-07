import {
  CircleGeometry,
  Color,
  DirectionalLight,
  FogExp2,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  PMREMGenerator,
  Scene,
  Vector3,
  type WebGLRenderer,
} from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { settings } from '../core/settings';

export interface EnvOptions {
  elevation: number;
  azimuth: number;
  turbidity: number;
  rayleigh: number;
  fogDensity: number;
  fogColor: string;
  sunIntensity: number;
  sunColor: string;
  shadowExtent: number;
  /** Multiplier on sky radiance so the sky sits at a believable level next to sunlit ground. */
  skyScale: number;
  /** Highest channel value the sky may output (keeps the sun disc from flooding the bloom). */
  skyLimit: number;
  envIntensity: number;
  /** Average albedo of the ground, used for the bounce light baked into the environment map. */
  groundAlbedo: [number, number, number];
  cloudCoverage: number;
}

export const DEFAULT_ENV: EnvOptions = {
  elevation: 38,
  azimuth: 215,
  turbidity: 6,
  rayleigh: 1.4,
  fogDensity: 0.0022,
  fogColor: '#b9c9d8',
  sunIntensity: 4.0,
  sunColor: '#fff1dc',
  shadowExtent: 70,
  skyScale: 0.35,
  skyLimit: 4.0,
  envIntensity: 1.0,
  groundAlbedo: [0.36, 0.34, 0.31],
  cloudCoverage: 0.35,
};

/** Give a Sky a radiance multiplier and a hue-preserving limit. */
function scalableSky(sky: Sky, scale: number, limit: number) {
  const m = sky.material;
  m.uniforms.skyScale = { value: scale };
  m.uniforms.skyLimit = { value: limit };
  m.fragmentShader = m.fragmentShader
    .replace(
      'uniform float showSunDisc;',
      `uniform float showSunDisc;
      uniform float skyScale;
      uniform float skyLimit;
      vec3 limitSky(vec3 c) { float mx = max(c.r, max(c.g, c.b)); return c * min(1.0, skyLimit / max(mx, 1e-4)); }`,
    )
    .replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( limitSky( texColor * skyScale ), 1.0 );');
  m.needsUpdate = true;
}

function makeSky(opts: EnvOptions, sunDir: Vector3) {
  const sky = new Sky();
  sky.scale.setScalar(4500);
  const u = sky.material.uniforms;
  u.turbidity.value = opts.turbidity;
  u.rayleigh.value = opts.rayleigh;
  u.mieCoefficient.value = 0.004;
  u.mieDirectionalG.value = 0.82;
  u.sunPosition.value.copy(sunDir);
  if (u.cloudCoverage) u.cloudCoverage.value = opts.cloudCoverage;
  scalableSky(sky, opts.skyScale, opts.skyLimit);
  return sky;
}

/**
 * Daylight: physically based sky with clouds, image-based light baked from that same sky
 * over a ground that bounces the sun (so shaded walls are lit from below, as outdoors),
 * a warm key light with soft shadows that follow the camera, and exponential haze.
 */
export class Environment {
  readonly sky: Sky;
  readonly sun: DirectionalLight;
  readonly sunDir = new Vector3();
  private readonly target = new Vector3();

  constructor(
    readonly scene: Scene,
    renderer: WebGLRenderer,
    readonly opts: EnvOptions = DEFAULT_ENV,
  ) {
    const phi = MathUtils.degToRad(90 - opts.elevation);
    const theta = MathUtils.degToRad(opts.azimuth);
    this.sunDir.setFromSphericalCoords(1, phi, theta);

    this.sky = makeSky(opts, this.sunDir);
    scene.add(this.sky);

    // Image-based lighting: the same sky over a ground disc whose radiance is the sunlit ground.
    const pmrem = new PMREMGenerator(renderer);
    const envScene = new Scene();
    envScene.add(makeSky(opts, this.sunDir));
    const sunE = opts.sunIntensity * Math.max(0, this.sunDir.y);
    const skyE = 0.9; // rough sky irradiance on the ground at this sky scale
    const sc = new Color(opts.sunColor);
    const ground = new Color(
      (opts.groundAlbedo[0] * (sunE * sc.r + skyE)) / Math.PI,
      (opts.groundAlbedo[1] * (sunE * sc.g + skyE)) / Math.PI,
      (opts.groundAlbedo[2] * (sunE * sc.b + skyE)) / Math.PI,
    );
    const disc = new Mesh(new CircleGeometry(3000, 48), new MeshBasicMaterial({ color: ground, fog: false }));
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = -2;
    envScene.add(disc);
    const rt = pmrem.fromScene(envScene, 0.02);
    scene.environment = rt.texture;
    scene.environmentIntensity = opts.envIntensity;
    pmrem.dispose();

    this.sun = new DirectionalLight(new Color(opts.sunColor), opts.sunIntensity);
    this.sun.castShadow = true;
    const sh = this.sun.shadow;
    sh.mapSize.setScalar(Environment.shadowSize());
    const e = opts.shadowExtent;
    sh.camera.left = -e;
    sh.camera.right = e;
    sh.camera.top = e;
    sh.camera.bottom = -e;
    sh.camera.near = 1;
    sh.camera.far = 400;
    sh.bias = -0.00025;
    sh.normalBias = 0.035;
    sh.radius = 2.5;
    scene.add(this.sun);
    scene.add(this.sun.target);

    scene.fog = new FogExp2(new Color(opts.fogColor), opts.fogDensity);
  }

  /**
   * Shadow map size for the current settings. The map's size dominates the frame cost (4096
   * took about 3.4 ms more than 2048 at 1600x900 on the reference machine), so 4096 is for
   * the ultra preset only.
   */
  static shadowSize(): number {
    if (settings.shadows === 'low') return 1024;
    return settings.quality === 'ultra' ? 4096 : 2048;
  }

  /** Re-apply settings that live here (shadow resolution). */
  applySettings() {
    const sh = this.sun.shadow;
    const size = Environment.shadowSize();
    if (sh.mapSize.x !== size) {
      sh.mapSize.setScalar(size);
      sh.map?.dispose();
      (sh as { map: unknown }).map = null;
    }
  }

  /** Keep the shadow frustum centered on the viewer, snapped to texels to avoid shimmering. */
  follow(pos: Vector3) {
    const sh = this.sun.shadow;
    const texel = (this.opts.shadowExtent * 2) / sh.mapSize.x;
    this.target.set(Math.round(pos.x / texel) * texel, Math.round(pos.y / texel) * texel, Math.round(pos.z / texel) * texel);
    this.sun.target.position.copy(this.target);
    this.sun.position.copy(this.target).addScaledVector(this.sunDir, 180);
    this.sun.target.updateMatrixWorld();
  }
}
