/**
 * Fixed-timestep simulation loop with render interpolation.
 *
 * The simulation always advances in exact `1 / hz` steps, so movement physics is
 * identical at 60, 144 or 240 rendered frames per second. Rendering receives
 * `alpha` (0..1), the fraction of a tick that has elapsed since the last
 * simulated state, and interpolates between the previous and current state.
 */
export class FixedLoop {
  readonly dt: number;
  tick = 0;
  /** Optional frame limiter for testing (0 = uncapped, follows display refresh). */
  fpsCap = 0;
  maxTicksPerFrame = 12;
  /** Runs at the start of every frame, before any tick (apply mouse look here). */
  beforeTicks?: (frameDt: number) => void;
  private acc = 0;
  private last = 0;
  private lastPresented = 0;
  private running = false;
  private raf = 0;

  constructor(
    readonly hz: number,
    private readonly onTick: (dt: number) => void,
    private readonly onFrame: (alpha: number, frameDt: number) => void,
  ) {
    this.dt = 1 / hz;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.lastPresented = this.last;
    this.raf = requestAnimationFrame(this.frame);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /** Advance the simulation by `frameDt` seconds and return the interpolation alpha. */
  advance(frameDt: number): number {
    this.acc += Math.min(frameDt, 0.25);
    let n = 0;
    while (this.acc >= this.dt && n < this.maxTicksPerFrame) {
      this.onTick(this.dt);
      this.acc -= this.dt;
      this.tick++;
      n++;
    }
    if (n >= this.maxTicksPerFrame) this.acc = 0;
    return this.acc / this.dt;
  }

  private frame = (now: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    if (this.fpsCap > 0) {
      const minInterval = 1000 / this.fpsCap;
      if (now - this.lastPresented < minInterval - 0.5) return;
      this.lastPresented = now;
    }
    const frameDt = (now - this.last) / 1000;
    this.last = now;
    this.beforeTicks?.(frameDt);
    const alpha = this.advance(frameDt);
    this.onFrame(alpha, frameDt);
  };
}
