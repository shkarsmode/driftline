import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  HueSaturationEffect,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import {
  HalfFloatType,
  NoToneMapping,
  PCFShadowMap,
  type PerspectiveCamera,
  type Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three';
import { settings } from '../core/settings';

/**
 * Renderer and post-processing chain: scene, ground-truth-ish AO (N8AO), bloom kept subtle,
 * SMAA, AgX tone mapping and a light vignette. A viewmodel scene can be drawn on top
 * (cleared depth) before the effects so weapons get the same grading as the world.
 */
export class Renderer {
  readonly gl: WebGLRenderer;
  readonly composer: EffectComposer;
  private renderPass: RenderPass;
  private aoPass: N8AOPostPass;
  private effectPass: EffectPass;
  private bloom: BloomEffect;
  readonly tone: ToneMappingEffect;
  private viewmodel?: { scene: Scene; camera: PerspectiveCamera };
  width = 1;
  height = 1;
  /** Frames since the sun's shadow map was last drawn (high to draw it on the next frame). */
  private shadowAge = 99;

  constructor(
    readonly canvas: HTMLCanvasElement,
    public scene: Scene,
    public camera: PerspectiveCamera,
  ) {
    this.gl = new WebGLRenderer({
      canvas,
      antialias: false,
      stencil: false,
      depth: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.gl.outputColorSpace = SRGBColorSpace;
    this.gl.toneMapping = NoToneMapping;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = PCFShadowMap;
    this.gl.autoClear = false;

    this.composer = new EffectComposer(this.gl, { frameBufferType: HalfFloatType });
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.aoPass = new N8AOPostPass(scene, camera, 1, 1);
    this.aoPass.configuration.aoRadius = 1.6;
    this.aoPass.configuration.distanceFalloff = 0.6;
    this.aoPass.configuration.intensity = 2.2;
    this.aoPass.configuration.halfRes = true;
    this.aoPass.configuration.gammaCorrection = false;
    // N8AO turns on its transparency mode when it sees any transparent material. That mode
    // draws the scene twice more and walks it five times a frame (about 60 extra draw calls in
    // a busy street) to keep AO off glows and smoke, a difference that is hard to see.
    (this.aoPass as unknown as { autoDetectTransparency: boolean }).autoDetectTransparency = false;
    this.aoPass.configuration.transparencyAware = false;
    this.composer.addPass(this.aoPass);

    // Bloom only for genuinely bright pixels (sun glints, emissives), not a veil over the frame.
    this.bloom = new BloomEffect({
      intensity: 0.25,
      luminanceThreshold: 1.0,
      luminanceSmoothing: 0.3,
      mipmapBlur: true,
      radius: 0.55,
    });
    const smaa = new SMAAEffect({ preset: SMAAPreset.HIGH });
    this.tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
    const tone = this.tone;
    const vignette = new VignetteEffect({ offset: 0.32, darkness: 0.38 });
    // AgX is gentle and slightly desaturating; a small saturation lift restores color punch.
    const grade = new HueSaturationEffect({ saturation: 0.14 });
    this.effectPass = new EffectPass(camera, this.bloom, smaa, tone, grade, vignette);
    this.composer.addPass(this.effectPass);

    this.applySettings();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  setScene(scene: Scene, camera: PerspectiveCamera) {
    this.scene = scene;
    this.camera = camera;
    this.renderPass.mainScene = scene;
    this.renderPass.mainCamera = camera;
    (this.aoPass as any).scene = scene;
    (this.aoPass as any).camera = camera;
    this.effectPass.mainCamera = camera;
  }

  setViewmodel(scene: Scene, camera: PerspectiveCamera) {
    this.viewmodel = { scene, camera };
  }

  /** AO scale for scenes far from world scale (the Armory shows half-meter guns up close). */
  setAo(radius: number, falloff: number, intensity: number) {
    const c = this.aoPass.configuration;
    c.aoRadius = radius;
    c.distanceFalloff = falloff;
    c.intensity = intensity;
  }

  /** Bloom strength, 0 to switch it off. */
  setBloom(intensity: number, threshold = 1.0) {
    this.bloom.intensity = intensity;
    this.bloom.luminanceMaterial.threshold = threshold;
  }

  applySettings() {
    const s = settings;
    this.gl.shadowMap.enabled = s.shadows !== 'off';
    // AO is the other big cost: off on low, fewer samples on medium, full resolution on ultra.
    this.aoPass.enabled = s.ambientOcclusion && s.quality !== 'low';
    this.aoPass.setQualityMode(s.quality === 'ultra' ? 'High' : s.quality === 'high' ? 'Medium' : 'Performance');
    this.aoPass.configuration.halfRes = s.quality !== 'ultra';
    this.bloom.blendMode.opacity.value = s.bloom ? 1 : 0;
    this.shadowAge = 99;
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * settings.renderScale;
    const w = Math.max(1, Math.floor(this.canvas.clientWidth || window.innerWidth));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight || window.innerHeight));
    this.width = w;
    this.height = h;
    this.gl.setPixelRatio(dpr);
    this.gl.setSize(w, h, false);
    this.composer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.viewmodel) {
      this.viewmodel.camera.aspect = w / h;
      this.viewmodel.camera.updateProjectionMatrix();
    }
  }

  render(dt: number) {
    if (this.viewmodel) {
      // Draw the viewmodel into the composer's input buffer after the world pass.
      const vm = this.viewmodel;
      const rp = this.renderPass as any;
      if (!rp.__vmHooked) {
        rp.__vmHooked = true;
        const original = rp.render.bind(rp);
        rp.render = (renderer: WebGLRenderer, inputBuffer: any, outputBuffer: any, d: number, stencil: boolean) => {
          original(renderer, inputBuffer, outputBuffer, d, stencil);
          const target = rp.renderToScreen ? null : inputBuffer;
          renderer.setRenderTarget(target);
          renderer.clearDepth();
          const bg = vm.scene.background;
          vm.scene.background = null;
          renderer.render(vm.scene, vm.camera);
          vm.scene.background = bg;
        };
      }
    }
    // Above 90 FPS the sun's shadow map is redrawn every other frame: in a busy street it is a
    // sixth of the frame's CPU time, and a shadow one frame late (8 ms at 120 FPS) does not show.
    // The map and the matrix that samples it are updated together, so the two always match.
    const shadows = this.gl.shadowMap;
    shadows.autoUpdate = false;
    if (dt > 1 / 90 || ++this.shadowAge >= 2) {
      shadows.needsUpdate = true;
      this.shadowAge = 0;
    }
    this.composer.render(dt);
  }
}
