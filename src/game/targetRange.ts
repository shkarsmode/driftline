import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  type Camera,
  SphereGeometry,
  Vector3,
} from 'three';
import { type Capsule, type HitTarget, humanoidCapsules } from '../sim/combat/hitbox';
import { Health, SHIELD_TIERS } from '../sim/combat/health';

let nextId = 1000;

const bodyMat = new MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.55, metalness: 0.35 });
const darkMat = new MeshStandardMaterial({ color: 0x2c3036, roughness: 0.6, metalness: 0.4 });
const accentMat = new MeshStandardMaterial({ color: 0xff7a2e, roughness: 0.5, metalness: 0.1 });

export interface DummyOptions {
  /** Shield tier 0..4. */
  tier?: number;
  /** Strafe back and forth along the dummy's right axis: half width (m) and speed (m/s). */
  strafe?: { half: number; speed: number; jitter?: boolean };
  respawn?: number;
}

/**
 * Training bot for the firing range: the standard humanoid hitboxes, 100 health plus a shield
 * core, a floating shield and health bar, a hit flash, a fall-over on death and a respawn.
 * Some bots strafe like a player (left-right with random reversals).
 */
export class Dummy implements HitTarget {
  readonly id = nextId++;
  team = 99;
  alive = true;
  readonly center = new Vector3();
  readonly radius = 1.2;
  readonly capsules: Capsule[] = [];
  readonly health: Health;
  readonly root = new Group();
  private readonly body = new Group();
  private readonly bars = new Group();
  private shieldFill!: Mesh;
  private healthFill!: Mesh;
  private shieldBack!: Mesh;
  private readonly flashMat: MeshStandardMaterial;
  private flash = 0;
  private deadFor = 0;
  private strafeX = 0;
  private strafeDir = 1;
  private nextFlip = 0;
  readonly feet = new Vector3();
  private readonly home = new Vector3();
  readonly vel = new Vector3();
  lastHitAt = -1e9;

  constructor(
    pos: Vector3,
    readonly yaw: number,
    readonly opts: DummyOptions = {},
  ) {
    this.health = new Health(opts.tier ?? 3);
    this.home.copy(pos);
    this.feet.copy(pos);
    this.flashMat = bodyMat.clone();
    this.build();
    this.root.position.copy(pos);
    this.root.rotation.y = yaw;
    this.refresh();
  }

  private build() {
    const add = (m: Mesh, x: number, y: number, z = 0) => {
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      this.body.add(m);
      return m;
    };
    // Torso and pelvis.
    add(new Mesh(new CapsuleGeometry(0.2, 0.26, 6, 14), this.flashMat), 0, 1.3).scale.set(1.25, 1, 0.75);
    add(new Mesh(new CapsuleGeometry(0.17, 0.1, 6, 12), darkMat), 0, 0.98).scale.set(1.1, 1, 0.8);
    // Chest plate stripe.
    add(new Mesh(new BoxGeometry(0.34, 0.05, 0.04), accentMat), 0, 1.38, 0.15);
    // Head with a visor band.
    add(new Mesh(new SphereGeometry(0.12, 18, 14), this.flashMat), 0, 1.66).scale.set(1, 1.08, 1);
    const visor = add(
      new Mesh(new BoxGeometry(0.2, 0.045, 0.06), new MeshBasicMaterial({ color: new Color(2.2, 1.2, 0.4) })),
      0,
      1.68,
      0.095,
    );
    visor.castShadow = false;
    // Arms hanging, legs.
    for (const s of [-1, 1]) {
      add(new Mesh(new CapsuleGeometry(0.06, 0.42, 4, 10), darkMat), s * 0.3, 1.2).rotation.z = s * 0.12;
      add(new Mesh(new CapsuleGeometry(0.085, 0.6, 4, 10), this.flashMat), s * 0.11, 0.48);
    }
    // Base stand.
    add(new Mesh(new CylinderGeometry(0.3, 0.34, 0.06, 20), darkMat), 0, 0.03);
    this.root.add(this.body);

    // Bars: shield on top, health below, always facing the camera.
    const back = new Mesh(
      new PlaneGeometry(0.74, 0.13),
      new MeshBasicMaterial({ color: 0x0b0d10, transparent: true, opacity: 0.6 }),
    );
    this.shieldBack = back;
    this.shieldFill = new Mesh(new PlaneGeometry(0.7, 0.045), new MeshBasicMaterial({ color: 0xffffff }));
    this.healthFill = new Mesh(new PlaneGeometry(0.7, 0.035), new MeshBasicMaterial({ color: 0xf2f2f2 }));
    this.shieldFill.position.set(0, 0.025, 0.001);
    this.healthFill.position.set(0, -0.03, 0.001);
    this.bars.add(back, this.shieldFill, this.healthFill);
    this.bars.position.set(0, 2.05, 0);
    this.root.add(this.bars);
  }

  /** Recompute hitboxes from the current position. */
  private refresh() {
    humanoidCapsules(this.capsules, this.feet, this.yaw);
    this.center.set(this.feet.x, this.feet.y + 0.95, this.feet.z);
  }

  /** Bars and fills follow the health state. */
  private updateBars() {
    const h = this.health;
    const sk = h.shieldMax > 0 ? h.shield / h.shieldMax : 0;
    this.shieldFill.visible = h.shieldMax > 0 && sk > 0;
    this.shieldFill.scale.x = Math.max(0.001, sk);
    this.shieldFill.position.x = -0.35 * (1 - sk);
    (this.shieldFill.material as MeshBasicMaterial).color.set(SHIELD_TIERS[h.tier].color);
    const hk = h.hp / h.maxHp;
    this.healthFill.scale.x = Math.max(0.001, hk);
    this.healthFill.position.x = -0.35 * (1 - hk);
    this.shieldBack.visible = true;
  }

  onDamage(now: number) {
    this.flash = 1;
    this.lastHitAt = now;
    if (!this.health.alive && this.alive) {
      this.alive = false;
      this.deadFor = 0;
    }
  }

  tick(dt: number, now: number) {
    if (!this.alive) {
      this.deadFor += dt;
      if (this.deadFor > (this.opts.respawn ?? 2.5)) {
        this.alive = true;
        this.health.reset();
      }
    } else if (this.opts.strafe) {
      const st = this.opts.strafe;
      if (st.jitter && now >= this.nextFlip) {
        this.strafeDir = Math.random() < 0.5 ? -1 : 1;
        this.nextFlip = now + 0.25 + Math.random() * 0.7;
      }
      this.strafeX += this.strafeDir * st.speed * dt;
      if (this.strafeX > st.half) {
        this.strafeX = st.half;
        this.strafeDir = -1;
      } else if (this.strafeX < -st.half) {
        this.strafeX = -st.half;
        this.strafeDir = 1;
      }
      const rx = Math.cos(this.yaw);
      const rz = -Math.sin(this.yaw);
      const prevX = this.feet.x;
      const prevZ = this.feet.z;
      this.feet.set(this.home.x + rx * this.strafeX, this.home.y, this.home.z + rz * this.strafeX);
      this.vel.set((this.feet.x - prevX) / dt, 0, (this.feet.z - prevZ) / dt);
    }
    this.refresh();
  }

  /** Per rendered frame. */
  render(dt: number, cam: Camera) {
    this.root.position.copy(this.feet);
    // Fall back on death, stand back up on respawn.
    const fall = this.alive ? 0 : Math.min(1, this.deadFor / 0.35);
    const target = -fall * 1.45;
    this.body.rotation.x += (target - this.body.rotation.x) * (1 - Math.exp(-(this.alive ? 10 : 18) * dt));
    this.flash = Math.max(0, this.flash - dt * 6);
    this.flashMat.emissive.setRGB(this.flash * 1.4, this.flash * 0.6, this.flash * 0.25);
    this.bars.visible = this.alive;
    this.bars.quaternion.copy(cam.quaternion);
    // Undo the root's yaw so the billboard uses the camera's world rotation.
    this.bars.quaternion.premultiply(this.root.quaternion.clone().invert());
    this.updateBars();
  }
}

/** Dummies for the lab's firing range: a distance lane, strafers, and a shield-tier row. */
export function buildRange(origin: Vector3): Dummy[] {
  const out: Dummy[] = [];
  // Distance lane down -Z from the firing line at `origin`.
  const lane: [number, number][] = [
    [10, -8],
    [20, 7],
    [35, -3],
    [50, 4],
    [75, -6],
    [100, 6],
    [150, -1],
    [200, 3],
    [300, 0],
  ];
  for (const [d, x] of lane) out.push(new Dummy(new Vector3(origin.x + x, origin.y, origin.z - d), 0, { tier: 3 }));
  // Strafers at 15 and 40 m.
  out.push(
    new Dummy(new Vector3(origin.x - 16, origin.y, origin.z - 15), 0, {
      tier: 3,
      strafe: { half: 3.5, speed: 4.6, jitter: true },
    }),
  );
  out.push(new Dummy(new Vector3(origin.x + 16, origin.y, origin.z - 40), 0, { tier: 3, strafe: { half: 6, speed: 5.3 } }));
  // Shield tiers side by side at 12 m.
  for (let t = 0; t <= 4; t++) out.push(new Dummy(new Vector3(origin.x - 22 + t * 2.2, origin.y, origin.z - 12), 0, { tier: t }));
  return out;
}
