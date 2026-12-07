import { Color, Group, type Object3D, type PerspectiveCamera, type Scene, Vector3 } from 'three';
import { sfx } from '../audio/sfx';
import type { Input } from '../core/input';
import { DEG, lerp } from '../core/math';
import { settings } from '../core/settings';
import { labelSprite } from '../render/levelMeshes';
import { loadGun } from '../render/gunAssets';
import { Viewmodel } from '../render/viewmodel';
import { WeaponFx } from '../render/weaponFx';
import { type DamageResult, SHIELD_TIERS } from '../sim/combat/health';
import type { HitTarget } from '../sim/combat/hitbox';
import type { Mover } from '../sim/movement/mover';
import { DEFAULT_MOVE } from '../sim/movement/params';
import { G_WORLD, groups, type PhysicsWorld } from '../sim/physics';
import { WEAPON_ORDER, type Stance, type WeaponId } from '../sim/weapons/defs';
import { Projectiles } from '../sim/weapons/projectiles';
import { type WeaponContext, WeaponController, type WeaponEvent, WeaponInstance } from '../sim/weapons/weapon';
import { damageColor, WeaponHud } from '../ui/weaponHud';
import type { CameraRig } from './cameraRig';
import type { PlayerInput } from './playerInput';
import type { Dummy } from './targetRange';

const PLAYER_ID = 1;
const PLAYER_TEAM = 1;

interface RackItem {
  id: WeaponId;
  pos: Vector3;
  root: Group;
}

/** Sounds scheduled on the simulation clock (reload steps). */
interface Pending {
  at: number;
  name: string;
  gen: number;
}

/**
 * The player's weapons wired to the world: input, the weapon state machine, projectiles,
 * damage to targets, the viewmodel, world effects, sound and the weapon HUD. The lab and
 * the match both drive it once per simulation tick and once per rendered frame.
 */
export class PlayerCombat {
  readonly wc = new WeaponController(11);
  readonly projectiles: Projectiles;
  readonly viewmodel: Viewmodel;
  readonly fx = new WeaponFx();
  readonly hud: WeaponHud;
  targets: HitTarget[] = [];
  dummies: Dummy[] = [];
  private readonly rack: RackItem[] = [];
  private readonly rackRoot = new Group();
  private rackFocus: RackItem | null = null;
  private adsLatched = false;
  private pending: Pending[] = [];
  private reloadGen = 0;
  private readonly eye = new Vector3();
  private readonly muzzle = new Vector3();
  private readonly tmp = new Vector3();
  private readonly sunProbe = new Vector3();
  private shadeTimer = 0;
  private inShade = false;
  private lastLookYaw = 0;
  private lastLookPitch = 0;
  /** True while the grapple or other abilities occupy the hands. */
  handsBusy = false;
  /** Scripted input for automated playtests (OR'd with the real buttons). */
  forceFire = false;
  forceAds = false;
  forceReload = false;
  private mainCam: PerspectiveCamera | null = null;
  private prevForceFire = false;
  /** Shots fired and hits landed, for the dev overlay. */
  stats = { shots: 0, hits: 0, heads: 0, damage: 0 };
  /** Called for every shot the player fires (the match hears it). */
  onShot?: (eye: Vector3, dir: Vector3, w: WeaponInstance) => void;

  /** False in a match: the match owns the shared projectiles and resolves their hits. */
  readonly ownsProjectiles: boolean;

  constructor(
    readonly phys: PhysicsWorld,
    readonly scene: Scene,
    readonly input: Input,
    readonly look: PlayerInput,
    hudRoot: HTMLElement,
    crosshair: HTMLElement,
    projectiles?: Projectiles,
  ) {
    this.projectiles = projectiles ?? new Projectiles(phys);
    this.ownsProjectiles = !projectiles;
    this.viewmodel = new Viewmodel(scene.environment);
    scene.add(this.fx.root, this.rackRoot);
    this.hud = new WeaponHud(hudRoot, crosshair);
  }

  /** Default lab loadout. */
  equipDefault(a: WeaponId = 'pike', b: WeaponId = 'wasp', tier = settings.labWeaponTier) {
    this.wc.give(0, WeaponInstance.of(a, tier), false);
    this.wc.give(1, WeaponInstance.of(b, tier), false);
    this.wc.active = -1;
    this.wc.select(0);
  }

  /** Weapons laid out on a bench top, muzzles along -X, for E to take. */
  buildRack(center: Vector3, spacing = 1.75) {
    WEAPON_ORDER.forEach((id, i) => {
      const pos = new Vector3(center.x + (i - (WEAPON_ORDER.length - 1) / 2) * spacing, center.y, center.z);
      const root = new Group();
      root.position.copy(pos);
      this.rackRoot.add(root);
      loadGun(id, 'world').then((parts) => {
        // Lying on its right side, muzzle toward -X.
        parts.root.rotation.set(0, Math.PI / 2, Math.PI / 2, 'YXZ');
        parts.root.position.set(0.15, 0.04, 0);
        root.add(parts.root);
      });
      const label = labelSprite(id.toUpperCase(), 0.32);
      label.position.set(0, 0.55, 0);
      root.add(label);
      this.rack.push({ id, pos, root });
    });
  }

  private stance(m: Mover): Stance {
    if (m.sprinting) return 'sprint';
    if (!m.onGround && m.state !== 'zipline') return 'air';
    if (m.crouched || m.state === 'slide') return 'crouch';
    return m.hSpeed() > 1 ? 'walk' : 'stand';
  }

  /**
   * One simulation tick, before the mover runs: reads weapon input and sets the mover's pose,
   * ADS slow and sprint block. Returns true if the use key was spent on the bench.
   */
  tick(dt: number, m: Mover, firePresses: number, now: number): boolean {
    const inp = this.input;
    const wc = this.wc;
    // A scripted trigger pull counts as a press on its first tick (semi-auto and bolt guns).
    if (this.forceFire && !this.prevForceFire) firePresses++;
    this.prevForceFire = this.forceFire;
    // Slots.
    if (inp.consumePressed('weapon1') > 0) wc.select(0);
    if (inp.consumePressed('weapon2') > 0) wc.select(1);
    if (inp.consumePressed('holster') > 0) wc.select(-1);
    // Bench pickup.
    let usedUse = false;
    if (this.rackFocus && inp.peekPressed('interact')) {
      inp.consumePressed('interact');
      usedUse = true;
      this.take(this.rackFocus.id);
    }
    // ADS hold or toggle.
    const adsPresses = inp.consumePressed('ads');
    if (settings.adsMode === 'toggle') {
      if (adsPresses % 2 === 1) this.adsLatched = !this.adsLatched;
      if (m.sprinting && adsPresses === 0) this.adsLatched = false;
    }
    const adsHeld = (settings.adsMode === 'toggle' ? this.adsLatched : inp.down('ads')) || this.forceAds;
    const handsFree = !this.handsBusy && m.state !== 'mantle' && m.state !== 'climb' && m.state !== 'knocked';
    const ctx: WeaponContext = { stance: this.stance(m), sprinting: m.sprinting, handsFree };
    this.eye.copy(m.pos).setY(m.pos.y + m.eyeHeight);
    wc.tick(
      dt,
      {
        fireHeld: (inp.down('fire') || this.forceFire) && !this.handsBusy,
        firePresses: this.handsBusy ? 0 : firePresses,
        adsHeld,
        reload: inp.consumePressed('reload') > 0 || this.forceReload,
      },
      ctx,
      this.look,
      (dir, w) => {
        const p = this.projectiles.spawn(w.def, this.eye, dir, PLAYER_ID, PLAYER_TEAM, true);
        const mz = this.mainCam ? this.viewmodel.muzzleWorld(this.mainCam, this.muzzle) : null;
        this.fx.shot(p, mz ? this.muzzle : null, this.eye);
        this.stats.shots++;
        this.onShot?.(this.eye, dir, w);
      },
    );
    this.forceReload = false;
    for (const e of wc.events) this.onWeaponEvent(e, now);
    wc.events.length = 0;
    // Movement coupling.
    m.poseScale = wc.poseScale(DEFAULT_MOVE.holsterScale);
    m.speedScale = wc.moveScale();
    m.sprintBlocked = wc.blockSprint;
    // Sensitivity follows the zoom ratio on the 4:3 basis while aiming.
    const def = wc.def;
    if (def) {
      const ratio = Math.tan((def.zoomFov * DEG) / 2) / Math.tan((settings.fov * DEG) / 2);
      this.look.zoomSensScale = lerp(1, ratio * settings.adsMultiplier, wc.ads);
    } else this.look.zoomSensScale = 1;

    // Targets and bullets (in a match the match does this for everyone's bullets).
    if (this.ownsProjectiles) {
      for (const d of this.dummies) d.tick(dt, now);
      this.projectiles.tick(dt, this.targets);
      this.projectiles.spawned.length = 0;
      for (const h of this.projectiles.events) {
        const dir = this.tmp.copy(h.projectile.vel).normalize();
        if (h.kind === 'world') {
          this.fx.impact(h.point, h.normal, h.surface, dir, h.projectile.def.cls === 'sniper');
          continue;
        }
        const dummy = this.dummies.find((d) => d === h.target);
        if (!dummy) continue;
        const res = dummy.health.damage(h.damage);
        dummy.onDamage(now);
        this.showHit(dummy.id, res, h.point, dir, h.zone === 'head');
      }
      this.projectiles.events.length = 0;
    }
    // Scheduled reload sounds.
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      if (p.gen !== this.reloadGen) {
        this.pending.splice(i, 1);
        continue;
      }
      if (now >= p.at) {
        sfx.play(p.name, { gain: 0.55 });
        this.pending.splice(i, 1);
      }
    }
    return usedUse;
  }

  /** Feedback for a hit the player landed: damage number, hit marker, sparks and the hit sound. */
  showHit(targetId: number, res: DamageResult, point: Vector3, dir: Vector3, head: boolean, kdShield = false) {
    const dealt = res.shield + res.health;
    this.stats.hits++;
    if (head) this.stats.heads++;
    this.stats.damage += dealt;
    const color = kdShield ? '#9fb3c8' : damageColor(res.tier, res.shield > 0);
    this.hud.damage(targetId, dealt, point, color, head);
    this.hud.hit(res.killed ? 'kill' : head ? 'head' : 'body');
    this.fx.hitTarget(
      point,
      dir,
      new Color(kdShield ? '#9fb3c8' : res.shield > 0 ? SHIELD_TIERS[res.tier].color : '#ff9a4d'),
      head,
    );
    if (res.killed) sfx.play('kill', { gain: 0.9 });
    else if (res.broke) sfx.play('shieldBreak', { gain: 0.9 });
    else if (head) sfx.play('hitHead', { gain: 0.7 });
    else sfx.play(res.shield > 0 || kdShield ? 'hitShield' : 'hitBody', { gain: 0.6 });
  }

  private onWeaponEvent(e: WeaponEvent, now: number) {
    this.viewmodel.onEvent(e);
    switch (e.type) {
      case 'fire':
        sfx.shot(e.weapon.def.id);
        break;
      case 'dry':
        sfx.play('dry', { gain: 0.6 });
        break;
      case 'reload':
        this.reloadGen++;
        this.pending.push({ at: now + e.time * 0.18, name: 'magOut', gen: this.reloadGen });
        this.pending.push({ at: now + e.time * 0.62, name: 'magIn', gen: this.reloadGen });
        if (e.empty) this.pending.push({ at: now + e.time * 0.86, name: 'boltBack', gen: this.reloadGen });
        break;
      case 'bolt':
        sfx.play('boltBack', { gain: 0.6 });
        break;
      case 'draw':
        this.reloadGen++;
        sfx.play('draw', { gain: 0.5 });
        this.viewmodel.setWeapon(e.weapon.def.id);
        break;
      case 'holster':
        this.reloadGen++;
        break;
    }
  }

  /** Take a bench weapon into the active slot (or the empty one). */
  take(id: WeaponId) {
    const wc = this.wc;
    const tier = settings.labWeaponTier;
    let slot = wc.active;
    if (slot < 0) slot = wc.slots[0] ? (wc.slots[1] ? 0 : 1) : 0;
    else if (!wc.slots[1 - slot]) slot = 1 - slot;
    const w = WeaponInstance.of(id, tier);
    wc.slots[slot] = w;
    wc.active = -1;
    wc.phase = 'ready';
    wc.select(slot);
  }

  /** Lab reset: full mags, dummies back up, decals cleared. */
  resetRange() {
    for (const s of this.wc.slots) if (s) s.mag = s.magSize;
    for (const d of this.dummies) {
      d.health.reset();
      d.alive = true;
    }
    this.fx.clearDecals();
    this.stats = { shots: 0, hits: 0, heads: 0, damage: 0 };
  }

  /** Per rendered frame, before the camera rig runs: recoil punch and ADS zoom. */
  beforeCamera(alpha: number, rig: CameraRig) {
    const wc = this.wc;
    rig.punchPitch = lerp(wc.recoil.prevPitch, wc.recoil.pitch, alpha);
    rig.punchYaw = lerp(wc.recoil.prevYaw, wc.recoil.yaw, alpha);
    rig.zoomFov43 = wc.def?.zoomFov ?? 0;
    rig.zoomBlend = wc.ads * wc.ads * (3 - 2 * wc.ads);
  }

  /** Per rendered frame, after the camera rig has placed the camera. */
  render(dt: number, alpha: number, cam: PerspectiveCamera, m: Mover, sunDir: Vector3, showHud: boolean, w: number, h: number) {
    const wc = this.wc;
    this.mainCam = cam;

    // Shade probe toward the sun a few times a second for the viewmodel light.
    this.shadeTimer -= dt;
    if (this.shadeTimer <= 0) {
      this.shadeTimer = 0.12;
      this.sunProbe.copy(cam.position);
      this.inShade = !!this.phys.raycast(this.sunProbe, sunDir, 120, groups(0xffff, G_WORLD));
    }
    const lookRateYaw = (this.look.yaw - this.lastLookYaw) / Math.max(1e-4, dt);
    const lookRatePitch = (this.look.pitch - this.lastLookPitch) / Math.max(1e-4, dt);
    this.lastLookYaw = this.look.yaw;
    this.lastLookPitch = this.look.pitch;
    this.viewmodel.update(dt, cam, wc, m, lookRateYaw, lookRatePitch, sunDir, this.inShade);
    this.fx.update(dt, alpha);
    for (const d of this.dummies) d.render(dt, cam);
    this.hud.update(dt, wc, cam, w, h, showHud);

    // Bench focus: nearest weapon within reach that the view points at.
    this.rackFocus = null;
    const fwd = this.tmp.set(0, 0, -1).applyQuaternion(cam.quaternion);
    let best = Math.cos(14 * DEG);
    for (const r of this.rack) {
      const to = r.pos.clone().sub(cam.position);
      const dist = to.length();
      if (dist > 2.8) continue;
      const c = to.normalize().dot(fwd);
      if (c > best) {
        best = c;
        this.rackFocus = r;
      }
    }
    for (const r of this.rack) {
      const s = r === this.rackFocus ? 1.08 : 1;
      r.root.scale.setScalar(s);
    }
    sfx.setListener(cam.position, fwd, this.tmp.set(0, 1, 0).applyQuaternion(cam.quaternion));
  }

  /** Name of the bench weapon in focus, for the use prompt. */
  get focusName(): string | null {
    return this.rackFocus ? this.rackFocus.id.toUpperCase() : null;
  }

  /** The viewmodel scene and camera for the renderer. */
  get vm(): { scene: Scene; camera: PerspectiveCamera; muzzle: Object3D | null } {
    return { scene: this.viewmodel.scene, camera: this.viewmodel.camera, muzzle: this.viewmodel.muzzle };
  }
}
