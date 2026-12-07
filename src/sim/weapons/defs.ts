import { fromUnits } from '../../core/math';

/**
 * Weapon definitions. Six original weapons, each tuned on one researched archetype
 * (docs/RESEARCH.md 5.4, 5.5, 5.7 and the decisions in 6.5). Distances are meters,
 * times seconds, angles degrees. Spread values are full cone angles.
 */

export type WeaponId = 'pike' | 'brute' | 'wasp' | 'verdict' | 'warden' | 'goliath';
export type WeaponClass = 'ar' | 'smg' | 'pistol' | 'sniper';
export type AmmoType = 'light' | 'heavy' | 'sniper' | 'special';
export type FireMode = 'auto' | 'semi' | 'bolt';
export type Stance = 'stand' | 'walk' | 'sprint' | 'crouch' | 'air';
export type Sight = 'iron' | 'holo' | 'scope4' | 'scope6';

export type SpreadTable = Record<Stance, number>;

export interface RecoilDef {
  /**
   * Cumulative aim offset after N bullets in pattern units (x right, y up); entry 0 is (0, 0).
   * Weapons without a pattern use pitchKick / yawKick for every shot.
   */
  pattern?: [number, number][];
  pitchSoft: number;
  pitchHard: number;
  yawSoft: number;
  yawHard: number;
  /** Per-shot kick in pattern units for single-shot weapons. Yaw is signed (negative = left). */
  pitchKick?: number;
  yawKick?: number;
  /** Random extra per shot in pattern units: pitch, yaw. */
  random: [number, number];
  /** Degrees per pattern unit. The data has no unit conversion; tuned by feel (RESEARCH 6.5). */
  degPerUnit: number;
  /** Kick multiplier from the hip. */
  hipScale: number;
  /** Sustained fire grows the kick up to this factor (revolver, RESEARCH 5.7). */
  sustainMax?: number;
  /** Soft recoil recovery: delay after the last shot and exponential rate. */
  recoverDelay: number;
  recoverRate: number;
}

export interface WeaponDef {
  id: WeaponId;
  name: string;
  /** Short role line for the Armory and HUD. */
  role: string;
  cls: WeaponClass;
  ammo: AmmoType;
  mode: FireMode;
  /** Body damage per bullet and the zone multipliers. */
  damage: number;
  headMult: number;
  limbMult: number;
  /** Past this distance a head hit counts as a body hit. */
  headMaxDist: number;
  /** Rounds per minute for automatics; for bolt weapons, the trigger rate before the rechamber. */
  rpm: number;
  /** Bolt action: extra time after the trigger interval before the next shot. */
  rechamber?: number;
  /** The bolt cannot cycle while scoped: a shot drops the scope until the bolt is back. */
  unscopedRechamber?: boolean;
  /** Magazine by tier (base, common, rare, epic). */
  mag: [number, number, number, number];
  /** Rounds outside the gun for weapons with a fixed supply (no ammo pickups). */
  fixedReserve?: number;
  reloadTac: [number, number, number, number];
  reloadEmpty: [number, number, number, number];
  /** Muzzle speed, m/s. */
  speed: number;
  /** Bullet gravity as a multiple of the 750 u/s^2 base. */
  gravityScale: number;
  /** Linear drag coefficient per second [estimate: unit of the data value unverified]. */
  drag: number;
  /** The sights are zeroed so the bullet crosses the sight line at this distance. */
  zero: number;
  /** Projectile hit radius growth for snipers: [time s, radius m]. */
  hitGrow?: [number, number][];
  adsIn: number;
  adsOut: number;
  adsMove: number;
  draw: number;
  holster: number;
  sight: Sight;
  /** Zoomed FOV on the 4:3 basis (RESEARCH 3.3). */
  zoomFov: number;
  hip: SpreadTable;
  ads: { stand: number; crouch: number; air: number };
  /** Hipfire bloom per shot and its cap, degrees [estimate]. */
  bloomPerShot: number;
  bloomMax: number;
  recoil: RecoilDef;
}

export const BULLET_GRAVITY = fromUnits(750);

/** Attachment level stand-ins: a weapon's tier sets its magazine and reload. */
export const TIERS = [
  { name: 'BASIC', color: '#a3a9b1' },
  { name: 'COMMON', color: '#e8ecef' },
  { name: 'RARE', color: '#3d9bff' },
  { name: 'EPIC', color: '#b25cff' },
] as const;

export const AMMO_COLORS: Record<AmmoType, string> = {
  light: '#e0a447',
  heavy: '#3fb59a',
  sniper: '#5a63d8',
  special: '#e4572e',
};

/**
 * Per-bullet cumulative pattern through checkpoints at bullet counts, with Catmull-Rom
 * between them [derived]. `zigzag` adds an alternating sideways step every shot.
 */
export function buildPattern(points: [number, number, number][], length: number, zigzag = 0): [number, number][] {
  const pts = [[0, 0, 0] as [number, number, number], ...points];
  const out: [number, number][] = [];
  const at = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  for (let n = 0; n <= length; n++) {
    let seg = 0;
    while (seg < pts.length - 2 && n > pts[seg + 1][0]) seg++;
    const p0 = at(seg - 1);
    const p1 = at(seg);
    const p2 = at(seg + 1);
    const p3 = at(seg + 2);
    let x: number;
    let y: number;
    if (n >= pts[pts.length - 1][0]) {
      // Past the last checkpoint: keep drifting at the average rate of the last segment.
      const a = pts[pts.length - 2];
      const b = pts[pts.length - 1];
      const k = (n - b[0]) / Math.max(1, b[0] - a[0]);
      x = b[1] + (b[1] - a[1]) * k * 0.5;
      y = b[2] + (b[2] - a[2]) * k * 0.5;
    } else {
      const span = p2[0] - p1[0];
      const t = span > 0 ? (n - p1[0]) / span : 0;
      // Non-uniform knots: scale the neighbour tangents to this segment's length.
      const m1x = ((p2[1] - p0[1]) / Math.max(1e-6, p2[0] - p0[0])) * span;
      const m1y = ((p2[2] - p0[2]) / Math.max(1e-6, p2[0] - p0[0])) * span;
      const m2x = ((p3[1] - p1[1]) / Math.max(1e-6, p3[0] - p1[0])) * span;
      const m2y = ((p3[2] - p1[2]) / Math.max(1e-6, p3[0] - p1[0])) * span;
      const t2 = t * t;
      const t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1;
      const h10 = t3 - 2 * t2 + t;
      const h01 = -2 * t3 + 3 * t2;
      const h11 = t3 - t2;
      x = h00 * p1[1] + h10 * m1x + h01 * p2[1] + h11 * m2x;
      y = h00 * p1[2] + h10 * m1y + h01 * p2[2] + h11 * m2y;
    }
    if (zigzag && n > 0) x += (n % 2 === 1 ? 1 : -1) * zigzag;
    out.push([x, y]);
  }
  return out;
}

const AR_HIP: SpreadTable = { stand: 6.5, walk: 8.5, sprint: 9.5, crouch: 5, air: 9.5 };
const SNIPER_HIP: SpreadTable = { stand: 8, walk: 10, sprint: 11, crouch: 6, air: 10 };

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  pike: {
    id: 'pike',
    name: 'PIKE',
    role: 'Light carbine. Fast, flat, easy to hold on target.',
    cls: 'ar',
    ammo: 'light',
    mode: 'auto',
    damage: 15,
    headMult: 1.3,
    limbMult: 0.75,
    headMaxDist: 300,
    rpm: 810,
    mag: [21, 23, 28, 31],
    reloadTac: [2.4, 2.32, 2.24, 2.16],
    reloadEmpty: [3.2, 3.09, 2.99, 2.88],
    speed: fromUnits(29000),
    gravityScale: 1.3,
    drag: 0.0025,
    zero: 50,
    adsIn: 0.27,
    adsOut: 0.23,
    adsMove: 0.5,
    draw: 0.6,
    holster: 0.55,
    sight: 'iron',
    zoomFov: 55,
    hip: AR_HIP,
    ads: { stand: 0, crouch: 0, air: 6 },
    bloomPerShot: 0.2,
    bloomMax: 1.6,
    recoil: {
      pattern: buildPattern(
        [
          [5, 0.63, 2.69],
          [10, 1.35, 3.31],
          [15, 0.4, 4.16],
          [20, 0.3, 4.66],
          [25, 1.31, 4.61],
          [28, 1.29, 4.94],
        ],
        40,
      ),
      pitchSoft: 2.325,
      pitchHard: 0.35,
      yawSoft: 0.725,
      yawHard: 0.35,
      random: [0.12, 0.1],
      degPerUnit: 0.34,
      hipScale: 1.15,
      recoverDelay: 0.11,
      recoverRate: 5.5,
    },
  },
  brute: {
    id: 'brute',
    name: 'BRUTE',
    role: 'Heavy rifle. Hits hard, kicks harder, sways wide.',
    cls: 'ar',
    ammo: 'heavy',
    mode: 'auto',
    damage: 20,
    headMult: 1.3,
    limbMult: 0.75,
    headMaxDist: 300,
    rpm: 600,
    mag: [19, 23, 27, 29],
    reloadTac: [2.4, 2.32, 2.24, 2.16],
    reloadEmpty: [3.1, 3.0, 2.89, 2.79],
    speed: fromUnits(24000),
    gravityScale: 1.3,
    drag: 0.0025,
    zero: 50,
    adsIn: 0.27,
    adsOut: 0.23,
    adsMove: 0.5,
    draw: 0.6,
    holster: 0.55,
    sight: 'iron',
    zoomFov: 55,
    hip: AR_HIP,
    ads: { stand: 0, crouch: 0, air: 6 },
    bloomPerShot: 0.25,
    bloomMax: 2,
    recoil: {
      pattern: buildPattern(
        [
          [2, -0.2, 1.35],
          [5, -0.79, 2.29],
          [10, -0.09, 2.86],
          [15, -0.97, 3.5],
          [20, -1.81, 4.65],
          [25, -1.26, 5.41],
          [30, -0.48, 6.26],
        ],
        40,
      ),
      pitchSoft: 2.0,
      pitchHard: 0.45,
      yawSoft: 3.0,
      yawHard: 0.35,
      random: [0.15, 0.2],
      degPerUnit: 0.34,
      hipScale: 1.33,
      recoverDelay: 0.13,
      recoverRate: 5,
    },
  },
  wasp: {
    id: 'wasp',
    name: 'WASP',
    role: 'Twin-feed SMG. Close range, zig-zag climb.',
    cls: 'smg',
    ammo: 'light',
    mode: 'auto',
    damage: 18,
    headMult: 1.25,
    limbMult: 0.8,
    headMaxDist: 38,
    rpm: 600,
    mag: [18, 20, 22, 26],
    reloadTac: [1.9, 1.84, 1.77, 1.71],
    reloadEmpty: [2.2, 2.1, 2.08, 2.01],
    speed: fromUnits(19000),
    gravityScale: 1.2,
    drag: 0.0025,
    zero: 35,
    adsIn: 0.22,
    adsOut: 0.2,
    adsMove: 0.75,
    draw: 0.35,
    holster: 0.3,
    sight: 'iron',
    zoomFov: 60,
    hip: { stand: 2, walk: 3, sprint: 5, crouch: 1.6, air: 7 },
    ads: { stand: 0.35, crouch: 0.25, air: 5 },
    bloomPerShot: 0.12,
    bloomMax: 1,
    recoil: {
      pattern: buildPattern(
        [
          [5, -0.37, 3.25],
          [10, 1.12, 5.72],
          [15, 0.87, 7.25],
          [20, 0.43, 8.57],
          [25, -1.24, 9.2],
          [26, -0.9, 9.48],
        ],
        34,
        0.16,
      ),
      pitchSoft: 1.6,
      pitchHard: 0.35,
      yawSoft: 0.8,
      yawHard: 0.2,
      random: [0.2, 0.15],
      degPerUnit: 0.3,
      hipScale: 1.1,
      recoverDelay: 0.11,
      recoverRate: 6,
    },
  },
  verdict: {
    id: 'verdict',
    name: 'VERDICT',
    role: 'Heavy revolver. Five big rounds, reward for headshots.',
    cls: 'pistol',
    ammo: 'heavy',
    mode: 'semi',
    damage: 45,
    headMult: 1.5,
    limbMult: 0.9,
    headMaxDist: fromUnits(10000),
    rpm: 168,
    mag: [5, 6, 7, 8],
    reloadTac: [2.1, 2.1, 2.1, 2.1],
    reloadEmpty: [2.1, 2.1, 2.1, 2.1],
    speed: fromUnits(18000),
    gravityScale: 1.0,
    drag: 0.0025,
    zero: 35,
    adsIn: 0.18,
    adsOut: 0.16,
    adsMove: 1,
    draw: 0.4,
    holster: 0.36,
    sight: 'iron',
    zoomFov: 60,
    hip: { stand: 2.4, walk: 3, sprint: 4, crouch: 1.5, air: 6 },
    ads: { stand: 0, crouch: 0, air: 5 },
    bloomPerShot: 0.5,
    bloomMax: 1.5,
    recoil: {
      pitchSoft: 0.88,
      pitchHard: 0.12,
      yawSoft: 0.85,
      yawHard: 0.15,
      pitchKick: 4.4,
      yawKick: -0.6,
      random: [0.8, 0.5],
      degPerUnit: 0.5,
      hipScale: 1.1,
      sustainMax: 2,
      recoverDelay: 0.05,
      recoverRate: 7,
    },
  },
  warden: {
    id: 'warden',
    name: 'WARDEN',
    role: 'Bolt-action rifle. One kick per shot, resettles on the bolt.',
    cls: 'sniper',
    ammo: 'sniper',
    mode: 'bolt',
    damage: 70,
    headMult: 1.8,
    limbMult: 0.9,
    headMaxDist: 750,
    rpm: 3.1 * 60,
    rechamber: 1.6,
    mag: [4, 5, 6, 7],
    reloadTac: [3.0, 2.9, 2.8, 2.7],
    reloadEmpty: [4.0, 3.87, 3.73, 3.6],
    speed: fromUnits(31000),
    gravityScale: 1.4,
    drag: 0,
    zero: 50,
    hitGrow: [
      [0, 0],
      [0.127, fromUnits(0.33)],
      [0.254, fromUnits(1.25)],
      [0.381, fromUnits(2)],
    ],
    adsIn: 0.31,
    adsOut: 0.28,
    adsMove: 0.35,
    draw: 1.0,
    holster: 0.7,
    sight: 'scope4',
    zoomFov: 19.858299,
    hip: SNIPER_HIP,
    ads: { stand: 0, crouch: 0, air: 6 },
    bloomPerShot: 0,
    bloomMax: 0,
    recoil: {
      pitchSoft: 0.85,
      pitchHard: 0.15,
      yawSoft: 0.85,
      yawHard: 0.15,
      pitchKick: 1.35,
      yawKick: 0.75,
      random: [0.35, 0.35],
      degPerUnit: 2,
      hipScale: 1,
      recoverDelay: 0.08,
      recoverRate: 4.5,
    },
  },
  goliath: {
    id: 'goliath',
    name: 'GOLIATH',
    role: '.50 anti-materiel rifle. Four shots, no refills.',
    cls: 'sniper',
    ammo: 'special',
    mode: 'bolt',
    damage: 150,
    headMult: 1.4,
    limbMult: 0.8,
    headMaxDist: 750,
    rpm: 1.2 * 60,
    rechamber: 1.6,
    unscopedRechamber: true,
    mag: [4, 4, 4, 4],
    fixedReserve: 8,
    reloadTac: [3.2, 3.2, 3.2, 3.2],
    reloadEmpty: [4.3, 4.3, 4.3, 4.3],
    speed: fromUnits(29500),
    gravityScale: 1.4,
    drag: 0.0033,
    zero: 50,
    hitGrow: [
      [0, 0],
      [0.133, fromUnits(0.33)],
      [0.267, fromUnits(1.25)],
      [0.4, fromUnits(2)],
    ],
    adsIn: 0.58,
    adsOut: 0.55,
    adsMove: 0.35,
    draw: 1.2,
    holster: 0.8,
    sight: 'scope6',
    zoomFov: 13.3128,
    hip: SNIPER_HIP,
    ads: { stand: 0, crouch: 0, air: 6 },
    bloomPerShot: 0,
    bloomMax: 0,
    recoil: {
      pitchSoft: 0.85,
      pitchHard: 0.15,
      yawSoft: 0.85,
      yawHard: 0.15,
      pitchKick: 1.61,
      yawKick: 1.05,
      random: [1.12, 1.14],
      degPerUnit: 2.4,
      hipScale: 1,
      recoverDelay: 0.1,
      recoverRate: 3.5,
    },
  },
};

export const WEAPON_ORDER: WeaponId[] = ['pike', 'brute', 'wasp', 'verdict', 'warden', 'goliath'];

/** Seconds between trigger pulls (automatics: between rounds). */
export const fireInterval = (d: WeaponDef) => 60 / d.rpm;
/** Full cycle between two shots including the bolt. */
export const cycleTime = (d: WeaponDef) => fireInterval(d) + (d.rechamber ?? 0);

/**
 * Damage for a zone hit at a distance, before shields (RESEARCH 5.4). Rounded to whole points,
 * which reproduces the reference head and leg numbers (15 x 1.3 = 19.5 -> 20, 15 x 0.75 -> 11).
 */
export function zoneDamage(d: WeaponDef, zone: 'head' | 'body' | 'legs', distance: number): number {
  if (zone === 'head' && distance <= d.headMaxDist) return Math.round(d.damage * d.headMult);
  if (zone === 'legs') return Math.round(d.damage * d.limbMult);
  return d.damage;
}

/** Time to kill a target with `ehp` effective health if every round lands, ignoring reloads. */
export function timeToKill(d: WeaponDef, ehp = 200, zone: 'head' | 'body' = 'body'): number {
  const dmg = zoneDamage(d, zone, 0);
  const shots = Math.ceil(ehp / dmg - 1e-9);
  return (shots - 1) * cycleTime(d);
}

/** Muzzle pitch above the sight line that makes the trajectory cross it at the zero distance. */
export function zeroAngle(d: WeaponDef): number {
  const g = BULLET_GRAVITY * d.gravityScale;
  const t = d.zero / d.speed;
  return Math.atan2(0.5 * g * t * t, d.zero);
}
