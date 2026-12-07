import { Color, Vector3 } from 'three';
import { sfx } from '../../audio/sfx';
import type { MatchEvent } from '../../br/match';
import { DomeEffect, GunShield, type SanctumEffect } from '../../legends/bastion';
import { DomeView } from './bastionDome';
import { SanctumView } from './bastionSanctum';
import { GunShieldView } from './bastionShield';
import './bastionSounds';
import type { LegendViewCtx, LegendViews } from './types';

const SPARK = new Color('#8cc8ff');
const dir = new Vector3();
const at = new Vector3();
/** Bullets on a dome can come in a stream: one ping per this many seconds (page time) is plenty. */
const HIT_GAP = 0.05;
let lastHitSound = 0;

/** Where the local player hears from: a sound this far away or more is not worth playing. */
function near(ctx: LegendViewCtx, p: Vector3, r: number) {
  return ctx.camera.position.distanceToSquared(p) < r * r;
}

function onEvent(e: MatchEvent, ctx: LegendViewCtx) {
  if (e.type === 'impact') {
    // Bullets stopped on a dome or a gun shield: blue sparks and a ping.
    const h = e.hit;
    if (h.kind !== 'shield' || !(h.blocker instanceof DomeEffect || h.blocker instanceof GunShield)) return;
    dir.copy(h.projectile.vel).normalize();
    ctx.fx.hitTarget(h.point, dir, SPARK, false);
    if (ctx.time - lastHitSound < HIT_GAP || !near(ctx, h.point, 60)) return;
    lastHitSound = ctx.time;
    const mine = h.blocker instanceof GunShield && h.blocker.owner === ctx.me;
    if (h.blocker instanceof GunShield)
      sfx.play('bastionShieldHit', mine ? { gain: 0.45, spread: 0.08 } : { at: h.point, gain: 1, spread: 0.08 });
    else sfx.play('bastionDomeHit', { at: h.point, gain: 0.9, spread: 0.1 });
    return;
  }
  if (e.type === 'ability') {
    if (e.soldier.legend !== 'bastion') return;
    if (e.soldier === ctx.me) sfx.play('bastionThrow', { gain: 0.45 });
    else if (near(ctx, e.soldier.mover.pos, 50)) sfx.play('bastionThrow', { at: e.soldier.eye, gain: 0.9 });
    return;
  }
  if (e.type !== 'kit' || e.soldier.legend !== 'bastion') return;
  const p = e.pos ?? e.soldier.mover.pos;
  switch (e.name) {
    case 'domeUp': {
      if (near(ctx, p, 120)) sfx.play('bastionDomeUp', { at: at.copy(p).setY(p.y + 1), gain: 1.3, spread: 0.03 });
      const d = ctx.camera.position.distanceTo(p);
      if (d < 9) ctx.shake(0.22 * (1 - d / 9));
      break;
    }
    case 'domeDown':
      if (near(ctx, p, 80)) sfx.play('bastionDomeDown', { at: at.copy(p).setY(p.y + 1.5), gain: 1, spread: 0.03 });
      break;
    case 'sanctumUp': {
      if (near(ctx, p, 120)) sfx.play('bastionSanctumUp', { at: at.copy(p).setY(p.y + 1), gain: 1.3, spread: 0.02 });
      const d = ctx.camera.position.distanceTo(p);
      if (d < 10) ctx.shake(0.12 * (1 - d / 10));
      break;
    }
    case 'sanctumDown':
      if (near(ctx, p, 80)) sfx.play('bastionSanctumDown', { at: at.copy(p).setY(p.y + 1), gain: 0.9, spread: 0.02 });
      break;
    case 'gunShieldBreak':
      if (e.soldier === ctx.me) {
        sfx.play('bastionShieldBreak', { gain: 0.6 });
        ctx.shake(0.18);
      } else if (near(ctx, p, 80)) sfx.play('bastionShieldBreak', { at: p, gain: 1.1 });
      ctx.fx.hitTarget(p, dir.set(0, 0, 0), SPARK, true);
      break;
  }
}

/** BASTION's visuals: the dome and the field, the gun shield on every BASTION, sounds and shakes. */
export const BASTION_VIEWS: LegendViews = {
  effects: {
    dome: (e, ctx) => new DomeView(e as DomeEffect, ctx),
    sanctum: (e, ctx) => new SanctumView(e as SanctumEffect, ctx),
  },
  kit: (s, ctx) => new GunShieldView(s, ctx),
  onEvent,
};
