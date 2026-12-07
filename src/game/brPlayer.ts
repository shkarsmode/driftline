import { Vector3 } from 'three';
import type { Input } from '../core/input';
import { DEG } from '../core/math';
import type { HealId } from '../br/items';
import type { DeathBox, GroundItem } from '../br/loot';
import type { Controller, Intent, Match } from '../br/match';
import { REVIVE_RANGE, type Soldier } from '../br/soldier';
import type { Grapple } from '../sim/abilities/grapple';
import type { ZiplineGun } from '../sim/abilities/ziplineGun';
import type { ZiplineRider } from '../sim/movement/zipline';
import type { PlayerCombat } from './combat';
import type { PlayerInput } from './playerInput';

/** What the player would interact with by pressing (or holding) the use key. */
export type Focus =
  | { kind: 'revive'; soldier: Soldier }
  | { kind: 'item'; item: GroundItem }
  | { kind: 'box'; box: DeathBox }
  | { kind: 'zipline' };

export type Panel = 'none' | 'inventory' | 'map' | 'loot';

/** Item reach from the feet (the match allows 3.2 m). */
const REACH = 3.0;

const near: GroundItem[] = [];
const tmpDir = new Vector3();
const tmpTo = new Vector3();

/**
 * The player in a match: mouse and keys become the soldier's intent each tick, and its
 * weapons run through PlayerCombat (viewmodel, recoil, sounds, weapon HUD). Also owns the
 * use-key targeting (revive a teammate, take an item, open a death box, ride a zipline), the
 * quick heal and the panels. TETHER's abilities (grapple and zipline gun) run here, tied to the
 * camera; every other legend's kit runs in the match from the intent's tactical and ultimate.
 */
export class PlayerController implements Controller {
  focus: Focus | null = null;
  panel: Panel = 'none';
  /** The death box open in the loot panel. */
  box: DeathBox | null = null;
  /** Seconds the use key has been held on the current revive target. */
  holdUse = 0;
  /** A heal asked for from the HUD (inventory panel) to start next tick. */
  pendingHeal: HealId | null = null;
  /** Fire presses read this tick, handed to the weapons. */
  private firePresses = 0;
  /** The panel open state changed: the game locks or frees the pointer. */
  onPanel?: (panel: Panel) => void;
  /** Called when the jump key leaves the ship, a pickup fails, and so on. */
  onToast?: (text: string) => void;

  constructor(
    readonly input: Input,
    readonly look: PlayerInput,
    readonly combat: PlayerCombat,
    readonly grapple: Grapple,
    readonly rider: ZiplineRider,
    readonly zipGun: ZiplineGun,
    /** The player's legend: TETHER's kit runs here, the others through the match. */
    readonly legend: string = 'tether',
  ) {}

  get tether() {
    return this.legend === 'tether';
  }

  setPanel(p: Panel) {
    if (this.panel === p) return;
    this.panel = p;
    if (p !== 'loot') this.box = null;
    this.onPanel?.(p);
  }

  think(s: Soldier, m: Match, dt: number, it: Intent) {
    const inp = this.input;
    const cmd = this.look.build(s.mover, dt);
    Object.assign(it.move, cmd);
    // Tab and M toggle their panels from the key event itself (brGame), which may re-lock the
    // pointer; here the presses are only drained so they never leak into a later tick.
    inp.consumePressed('inventory');
    inp.consumePressed('map');
    if (this.box && (!m.loot.boxes.includes(this.box) || this.box.pos.distanceTo(s.mover.pos) > REACH + 0.6))
      this.setPanel('none');

    const tactical = inp.consumePressed('tactical') > 0;
    const ultimate = inp.consumePressed('ultimate') > 0;
    this.firePresses = inp.consumePressed('fire');
    const usePresses = inp.consumePressed('interact');
    const healPresses = inp.consumePressed('heal');

    if (s.state === 'dropship') {
      it.jump = cmd.jump;
      this.focus = null;
      return;
    }
    if (s.state === 'skydive') {
      this.focus = null;
      return;
    }
    if (s.state === 'downed') {
      // Crawl; hold fire or aim to raise the down shield.
      it.kdUp = inp.down('fire') || inp.down('ads');
      this.focus = null;
      this.holdUse = 0;
      this.cancelAbilities();
      return;
    }
    if (s.state !== 'alive') return;

    this.focus = this.findFocus(s, m);
    const f = this.focus;
    // Use key: revive is a hold, items and boxes a press; a zipline is the mover's own use.
    if (f?.kind === 'revive' && inp.down('interact')) {
      it.revive = f.soldier.id;
      this.holdUse += dt;
      cmd.use = false;
      it.move.use = false;
    } else this.holdUse = 0;
    if (usePresses > 0 && f && f.kind !== 'zipline' && f.kind !== 'revive') {
      if (f.kind === 'item') it.take = f.item.uid;
      else {
        this.box = f.box;
        this.setPanel('loot');
      }
      it.move.use = false;
    }
    // Quick heal (H) or a heal picked in the backpack.
    if (healPresses > 0 || this.pendingHeal) {
      const h = this.pendingHeal ?? this.quickHeal(s);
      this.pendingHeal = null;
      if (!h) this.onToast?.('NOTHING TO HEAL WITH');
      else if (!s.canHeal(h)) this.onToast?.(s.health.hp >= s.health.maxHp ? 'HEALTH FULL' : 'SHIELD FULL');
      else it.heal = h;
    }
    // Shooting or switching weapons cancels a heal (the match cancels on intent).
    if (s.healing && (this.firePresses > 0 || inp.peekPressed('weapon1') || inp.peekPressed('weapon2'))) {
      it.slot = Math.max(0, s.wc.active);
      this.firePresses = 0;
    }

    const eye = s.eye;
    const aim = s.aimDir(tmpDir);
    const busy = !!s.healing || !!s.reviving;
    if (!this.tether) {
      // Every other legend: the match runs the kit from the intent.
      it.tactical = tactical && !busy;
      it.ultimate = ultimate && !busy;
      this.rider.update(it.move, eye, aim);
      return;
    }
    // TETHER: grapple on the tactical key (fire or crouch drops it), zipline gun on the ultimate.
    if (tactical && !busy) this.grapple.activate(eye, aim);
    if (this.firePresses > 0 && this.grapple.state !== 'idle') {
      this.grapple.cancel();
      this.firePresses = 0;
    }
    if (cmd.crouchPressed && this.grapple.attached) this.grapple.cancel();
    if (this.rider.update(it.move, eye, aim) && this.grapple.state !== 'idle') this.grapple.cancel();
    if (ultimate && !busy) this.zipGun.fire(eye, aim);
  }

  weapons(s: Soldier, m: Match, dt: number, it: Intent) {
    // The match empties the intent's slot to -1 while the hands are busy (heal, revive, knocked).
    const busy = it.slot === -1;
    this.combat.handsBusy = busy || s.phased > 0 || this.grapple.state !== 'idle';
    this.combat.tick(dt, s.mover, busy ? 0 : this.firePresses, m.time);
  }

  /** Drop the grapple and leave any zipline (knocked, dead, landed in the ship...). */
  cancelAbilities() {
    if (this.grapple.state !== 'idle') this.grapple.cancel();
    if (this.rider.riding) this.rider.exit('drop');
  }

  /** The heal the quick-use key picks: the selected one if it helps, else the best that does. */
  quickHeal(s: Soldier): HealId | null {
    const sel = s.inv.selectedHeal;
    if (s.inv.count(sel) > 0 && s.canHeal(sel)) return sel;
    const h = s.health;
    return s.inv.pickHeal(h.hp, h.maxHp, h.shield, h.shieldMax);
  }

  /** Revive a downed teammate in reach, else the item or box the view points at, else a zipline. */
  private findFocus(s: Soldier, m: Match): Focus | null {
    const p = s.mover.pos;
    for (const o of m.teammates(s))
      if (o.downed && (!o.revivedBy || o.revivedBy === s) && o.mover.pos.distanceTo(p) < REVIVE_RANGE)
        return { kind: 'revive', soldier: o };
    const eye = s.eye;
    const aim = s.aimDir(tmpDir);
    let best: Focus | null = null;
    let bestScore = -Infinity;
    const consider = (pos: Vector3, lift: number, f: Focus) => {
      if (pos.distanceTo(p) > REACH) return;
      const to = tmpTo
        .copy(pos)
        .setY(pos.y + lift)
        .sub(eye);
      const d = to.length();
      const c = to.divideScalar(d || 1).dot(aim);
      // Pointed at (within about 20 degrees), or right at the feet and roughly ahead.
      if (c < Math.cos(20 * DEG) && !(d < 2 && c > Math.cos(70 * DEG))) return;
      const score = c * 4 - d * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = f;
      }
    };
    m.loot.near(p, REACH + 0.5, near);
    for (const g of near) consider(g.pos, 0.12, { kind: 'item', item: g });
    for (const b of m.loot.boxes) if (b.items.length) consider(b.pos, 0.45, { kind: 'box', box: b });
    if (best) return best;
    if (!this.rider.riding && this.rider.canMount() && this.rider.findUsable(eye)) return { kind: 'zipline' };
    return null;
  }
}
