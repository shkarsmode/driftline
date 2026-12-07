/**
 * The DRIFTLINE legends: names, roles, colors and ability texts. Plain data shared by the
 * menus, the legend gallery, the HUD and the match. Every legend and ability here is an
 * original design for this project.
 */

export type LegendId = 'tether' | 'veil' | 'salvo' | 'bastion' | 'trace';

export const LEGEND_IDS: readonly LegendId[] = ['tether', 'veil', 'salvo', 'bastion', 'trace'];

export interface AbilityInfo {
  name: string;
  /** What it does, one or two short sentences. */
  desc: string;
  /** Recharge in seconds (tactical and ultimate). */
  cooldown?: number;
  charges?: number;
}

export interface LegendInfo {
  id: LegendId;
  name: string;
  role: 'SKIRMISHER' | 'ASSAULT' | 'CONTROLLER' | 'RECON';
  tagline: string;
  bio: string;
  /** Signature color for cards, ability tiles and portraits. */
  color: string;
  /** Darker partner color for gradients. */
  deep: string;
  passive: AbilityInfo;
  tactical: AbilityInfo;
  ultimate: AbilityInfo;
}

export const LEGENDS: Record<LegendId, LegendInfo> = {
  tether: {
    id: 'tether',
    name: 'TETHER',
    role: 'SKIRMISHER',
    tagline: 'Every line is a way out.',
    bio: 'A rigging robot built to string cable between cliff stations. It found that a hook and a fast line also make the best escape plan on the island.',
    color: '#ff6b2c',
    deep: '#7a2a0c',
    passive: { name: 'LINEWALKER', desc: 'Ziplines carry you 25% faster.' },
    tactical: {
      name: 'GRAPPLE',
      desc: 'Fire a claw and reel yourself in. Jump at the end for a slingshot.',
      cooldown: 20,
      charges: 2,
    },
    ultimate: { name: 'ZIPLINE GUN', desc: 'String a fast zipline from where you stand to where you aim.', cooldown: 90 },
  },
  veil: {
    id: 'veil',
    name: 'VEIL',
    role: 'SKIRMISHER',
    tagline: 'Gone before the shot lands.',
    bio: 'A courier who learned to fold a step sideways out of the world. She uses it to stay out of trouble, and to pull her squad out of it.',
    color: '#9b6bff',
    deep: '#3a1f7a',
    passive: { name: 'TREMOR', desc: 'A soft chime warns you when an unseen enemy aims at you.' },
    tactical: {
      name: 'PHASE STEP',
      desc: 'Slip out of phase for 1.6 s: untouchable and quicker, but unable to shoot.',
      cooldown: 18,
    },
    ultimate: {
      name: 'RIFT',
      desc: 'Run up to 70 m to stretch a rift. For 60 s anyone can step in at one end and out at the other.',
      cooldown: 120,
    },
  },
  salvo: {
    id: 'salvo',
    name: 'SALVO',
    role: 'ASSAULT',
    tagline: 'Cover first. Then the sky falls.',
    bio: 'A retired artillery spotter with a shoulder launcher and no patience. Smoke to move, shells to make the other squad move.',
    color: '#ff4f5e',
    deep: '#6e1420',
    passive: { name: 'DRIVE', desc: 'Taking fire makes you 30% faster for 2 s.' },
    tactical: {
      name: 'SMOKE LAUNCHER',
      desc: 'Fire a canister that bursts into a wall of smoke on impact.',
      cooldown: 30,
      charges: 2,
    },
    ultimate: {
      name: 'BARRAGE',
      desc: 'Throw a marker: after a short delay, shells walk across the area around it.',
      cooldown: 150,
    },
  },
  bastion: {
    id: 'bastion',
    name: 'BASTION',
    role: 'CONTROLLER',
    tagline: 'Hold the line. Hold it longer.',
    bio: 'A shipyard welder who bolted a field generator to her arm. Where she plants her feet, the squad gets a wall and a moment to breathe.',
    color: '#4fa8ff',
    deep: '#123a66',
    passive: { name: 'GUN SHIELD', desc: 'Aiming down sights raises a 50 HP shield in front of you.' },
    tactical: { name: 'BULWARK DOME', desc: 'Throw a dome that stops bullets both ways for 12 s.', cooldown: 30 },
    ultimate: {
      name: 'SANCTUM',
      desc: 'Drop a wide field that restores shields and speeds up revives inside it for 15 s.',
      cooldown: 150,
    },
  },
  trace: {
    id: 'trace',
    name: 'TRACE',
    role: 'RECON',
    tagline: 'Nobody walks this island without leaving a mark.',
    bio: 'A ranger who mapped the island trail by trail. A wrist scanner and a good eye show where everyone has been, and where they are now.',
    color: '#9be15d',
    deep: '#2f5a14',
    passive: { name: 'SPOOR', desc: 'You see glowing footprints enemies left in the last 40 s.' },
    tactical: { name: 'PULSE SCAN', desc: 'Sweep a 70 m cone: enemies inside show through walls for 4 s.', cooldown: 25 },
    ultimate: {
      name: 'HUNT',
      desc: 'For 25 s you move faster, see every enemy within 60 m through walls, and your scan recharges fast.',
      cooldown: 140,
    },
  },
};

export const isLegendId = (v: unknown): v is LegendId => typeof v === 'string' && (LEGEND_IDS as string[]).includes(v);
