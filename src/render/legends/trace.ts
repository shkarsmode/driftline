import { sfx } from '../../audio/sfx';
import type { MatchEvent } from '../../br/match';
import { HUNT, type ScanEffect, TraceKit } from '../../legends/trace';
import { BEAT, HuntVignette, ScanReadout, warnScanned } from './traceHud';
import { ScanView } from './traceScan';
import './traceSounds';
import { SpoorView } from './traceTracks';
import type { LegendViewCtx, LegendViews, PlayerOverlay } from './types';

/**
 * What the local TRACE sees on top of the world: enemy footprints, the scan readout after
 * each pulse (with a chirp when it found someone), and the hunt's vignette and heartbeat.
 */
class TraceOverlay implements PlayerOverlay {
  private readonly spoor: SpoorView;
  private readonly vignette: HuntVignette;
  private readonly readout: ScanReadout;
  private scanSeen = -99;
  private contactAt = -1;
  private beats = -1;

  constructor(ctx: LegendViewCtx) {
    this.spoor = new SpoorView(ctx);
    this.vignette = new HuntVignette(ctx.hud);
    this.readout = new ScanReadout(ctx.hud);
  }

  update(_dt: number, ctx: LegendViewCtx) {
    this.spoor.update(ctx);
    const k = ctx.me.kit;
    if (!(k instanceof TraceKit)) return;
    const now = ctx.match.time;
    if (k.lastScanAt !== this.scanSeen) {
      this.scanSeen = k.lastScanAt;
      if (now - k.lastScanAt < 0.5) {
        this.readout.show(k.lastScanFound, now);
        this.contactAt = k.lastScanFound > 0 ? k.lastScanAt + 0.3 : -1;
      }
    }
    if (this.contactAt >= 0 && now >= this.contactAt) {
      this.contactAt = -1;
      sfx.play('traceContact', { gain: 0.4, spread: 0.02 });
    }
    this.readout.update(now);
    const hunting = k.hunting && ctx.me.state === 'alive';
    const since = HUNT.time - k.huntLeft;
    this.vignette.update(hunting, since, k.huntLeft);
    // A heartbeat on every beat of the vignette.
    const beat = hunting ? Math.floor(since / BEAT) : -1;
    if (beat !== this.beats) {
      this.beats = beat;
      if (beat >= 0) sfx.play('traceHeartbeat', { gain: k.huntLeft < 5 ? 0.42 : 0.3, spread: 0.01 });
    }
  }

  dispose() {
    this.spoor.dispose();
    this.vignette.dispose();
    this.readout.dispose();
  }
}

function onEvent(e: MatchEvent, ctx: LegendViewCtx) {
  if (e.type !== 'kit' || e.soldier.legend !== 'trace') return;
  const s = e.soldier;
  const mine = s === ctx.me;
  const p = e.pos ?? s.eye;
  const near = ctx.camera.position.distanceToSquared(p) < 100 * 100;
  switch (e.name) {
    case 'scanPulse': {
      if (mine) sfx.play('traceScan', { gain: 0.5, spread: 0.02 });
      else if (near) sfx.play('traceScan', { at: p, gain: 1.1, spread: 0.02 });
      // Whoever the pulse found hears and sees it.
      const k = s.kit;
      if (s.team !== ctx.me.team && k instanceof TraceKit && k.lastScan?.found.includes(ctx.me)) {
        warnScanned(ctx.hud);
        sfx.play('traceScanned', { gain: 0.5 });
      }
      break;
    }
    case 'huntStart':
      if (mine) {
        sfx.play('traceHuntStart', { gain: 0.6 });
        ctx.shake(0.12);
      } else if (near) sfx.play('traceHuntStart', { at: p, gain: 1.1 });
      break;
    case 'huntEnd':
      if (mine) sfx.play('traceHuntEnd', { gain: 0.45 });
      break;
  }
}

/** TRACE's visuals: the pulse's wavefront and pings, the player's footprints and hunt overlay, sounds. */
export const TRACE_VIEWS: LegendViews = {
  effects: { scan: (e, ctx) => new ScanView(e as ScanEffect, ctx) },
  overlay: (ctx) => new TraceOverlay(ctx),
  onEvent,
};
