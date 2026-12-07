import { settings } from '../core/settings';
import { SIZE } from '../br/island';
import { CORE_CHARGE, ITEMS, itemColor, RARITY, weaponRarity } from '../br/items';
import type { GroundItem } from '../br/loot';
import { type Match, TEAM_COLORS } from '../br/match';
import { RING_ROUNDS } from '../br/ring';
import { REVIVE_TIME, type Soldier } from '../br/soldier';
import { WEAPONS } from '../sim/weapons/defs';
import type { WeaponInstance } from '../sim/weapons/weapon';
import type {
  HudInventory,
  HudLootView,
  HudMarker,
  HudPing,
  HudPlayer,
  HudPrompt,
  HudResults,
  HudSquadMember,
  HudState,
  HudWeaponSlot,
  V3,
} from '../ui/br/hudState';
import type { PlayerController } from './brPlayer';

/** Things the game keeps outside the match that the HUD shows. */
export interface HudExtras {
  pings: HudPing[];
  banner?: { title: string; sub?: string; color?: string; age: number };
  results: HudResults | null;
  spectating?: string;
}

/** A binding's first key as the HUD shows it: 'E', 'SPACE', 'LMB'. */
export function keyName(action: string): string {
  const code = settings.bindings[action]?.[0];
  if (!code) return '?';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const named: Record<string, string> = {
    Mouse0: 'LMB',
    Mouse1: 'MMB',
    Mouse2: 'RMB',
    Space: 'SPACE',
    ShiftLeft: 'SHIFT',
    ControlLeft: 'CTRL',
    Tab: 'TAB',
  };
  return named[code] ?? code.toUpperCase();
}

const v3 = (p: { x: number; y: number; z: number }): V3 => [p.x, p.y, p.z];

function member(s: Soldier, color: string, eliminated: boolean): HudSquadMember {
  const h = s.health;
  return {
    id: s.id,
    name: s.name,
    legend: s.legend,
    color,
    hp: Math.max(0, h.hp),
    maxHp: h.maxHp,
    shield: h.shield,
    shieldMax: h.shieldMax,
    shieldTier: s.inv.shieldLevel,
    state: s.state === 'dead' && eliminated ? 'eliminated' : s.state,
    bleed: s.state === 'downed' && s.bleedMax > 0 ? Math.max(0, s.bleedLeft / s.bleedMax) : undefined,
    revive: s.revivedBy ? Math.min(1, s.reviveT / REVIVE_TIME) : undefined,
    healing: s.healing ? { item: s.healing.item, progress: Math.min(1, s.healing.t / s.healing.time) } : undefined,
    pos: v3(s.mover.pos),
    yaw: s.yaw,
  };
}

function weaponSlot(w: WeaponInstance | null): HudWeaponSlot | null {
  if (!w) return null;
  return {
    id: w.def.id,
    name: w.def.name,
    tier: w.tier,
    mag: w.mag,
    magSize: w.magSize,
    reserve: Number.isFinite(w.reserve) ? w.reserve : 0,
    ammo: WEAPONS[w.def.id].ammo,
  };
}

function inventory(s: Soldier): HudInventory {
  const inv = s.inv;
  const level = inv.shieldLevel;
  return {
    capacity: inv.capacity,
    slots: inv.slots.map((st) => ({ item: st.item, count: st.count })),
    shield: { level, charge: inv.charge, next: CORE_CHARGE[Math.min(CORE_CHARGE.length - 1, level + 1)] },
    kdShield: inv.kdLevel,
    pack: inv.packLevel,
    weapons: [weaponSlot(s.wc.slots[0]), weaponSlot(s.wc.slots[1])],
    active: s.wc.active,
    selectedHeal: inv.selectedHeal,
    heals: inv.heals(),
  };
}

/** Would this ground item be an upgrade for the soldier (shown green in prompts and boxes)? */
export function isUpgrade(s: Soldier, g: GroundItem): boolean {
  const def = ITEMS[g.stack.item];
  switch (def.kind) {
    case 'shield':
      return (def.level ?? 0) > s.inv.shieldLevel;
    case 'kdshield':
      return (def.level ?? 0) > s.inv.kdLevel;
    case 'pack':
      return (def.level ?? 0) > s.inv.packLevel;
    case 'weapon': {
      const held = s.wc.slots.find((w) => w?.def.id === def.weapon);
      return !!held && (g.stack.tier ?? 0) > held.tier;
    }
    default:
      return false;
  }
}

function prompt(m: Match, me: Soldier, pc: PlayerController): HudPrompt | null {
  // The dropship panel has its own JUMP button.
  if (me.state === 'dropship') return null;
  // The downed panel says what to do, with the key.
  if (me.state === 'downed') return null;
  const f = pc.focus;
  if (!f || me.state !== 'alive') return null;
  switch (f.kind) {
    case 'revive':
      return {
        key: keyName('interact'),
        text: `REVIVE ${f.soldier.name}`,
        sub: 'HOLD',
        hold: f.soldier.revivedBy === me ? Math.min(1, f.soldier.reviveT / REVIVE_TIME) : 0,
      };
    case 'item': {
      const st = f.item.stack;
      const def = ITEMS[st.item];
      const tier = st.tier ?? 0;
      const rarity = RARITY[def.kind === 'weapon' ? weaponRarity(tier) : def.rarity];
      const count = st.count > 1 ? ` x${st.count}` : '';
      return {
        key: keyName('interact'),
        text: `${def.name}${count}`,
        sub: isUpgrade(me, f.item) ? `${rarity.name} - UPGRADE` : rarity.name,
        color: itemColor(st.item, tier),
      };
    }
    case 'box':
      return { key: keyName('interact'), text: 'OPEN DEATH BOX', sub: f.box.name };
    case 'zipline':
      return { key: keyName('interact'), text: 'RIDE ZIPLINE' };
  }
}

function lootView(me: Soldier, pc: PlayerController): HudLootView | null {
  const b = pc.box;
  if (pc.panel !== 'loot' || !b) return null;
  return {
    title: b.name,
    legend: b.legend,
    items: b.items.map((g) => ({
      uid: g.uid,
      item: g.stack.item,
      count: g.stack.count,
      tier: g.stack.tier,
      upgrade: isUpgrade(me, g),
    })),
  };
}

/** The HUD's snapshot of the match from the player's side. */
export function buildHudState(m: Match, me: Soldier, pc: PlayerController, x: HudExtras): HudState {
  const team = m.team(me.team);
  const out = team.placement > 0;
  const squad = team.members.map((s, i) => member(s, TEAM_COLORS[i % TEAM_COLORS.length], out));
  const meIdx = team.members.indexOf(me);
  const player: HudPlayer = {
    ...squad[meIdx],
    coreCharge: me.inv.chargeProgress(),
    kdShieldTier: me.inv.kdLevel,
    kdShieldHp: me.state === 'downed' ? me.kdHp : undefined,
    kdShieldUp: me.state === 'downed' ? me.kdUp : undefined,
    reviving: me.reviving ? { name: me.reviving.name, progress: Math.min(1, me.reviving.reviveT / REVIVE_TIME) } : undefined,
    inRing: me.inRing,
    kills: me.stats.kills,
    damage: Math.round(me.stats.damage),
    altitude:
      me.state === 'skydive'
        ? me.skydive.altitude
        : me.state === 'dropship'
          ? m.ship.pos.y - m.island.heightAt(m.ship.pos.x, m.ship.pos.z)
          : undefined,
    fallSpeed: me.state === 'skydive' ? me.mover.vel.length() : undefined,
  };
  const r = m.ring;
  const ringState = m.ship.doorsOpen
    ? {
        round: r.round,
        rounds: RING_ROUNDS.length,
        phase: r.phase,
        timeLeft: r.timeLeft,
        duration: r.phase === 'wait' ? r.current.wait : r.phase === 'close' ? r.current.close : 0,
        center: [r.now.x, r.now.z] as [number, number],
        radius: r.now.r,
        next: { center: [r.to.x, r.to.z] as [number, number], radius: r.to.r },
        damage: r.damage,
      }
    : null;
  const markers: HudMarker[] = [];
  for (const s of team.members) {
    if (s === me || s.state === 'dropship' || s.state === 'dead') continue;
    markers.push({
      id: s.id,
      kind: s.downed ? 'downed' : 'teammate',
      pos: [s.mover.pos.x, s.mover.pos.y + (s.downed ? 1.1 : 2.15), s.mover.pos.z],
      color: TEAM_COLORS[team.members.indexOf(s) % TEAM_COLORS.length],
      label: s.name,
    });
  }
  for (const b of m.loot.boxes)
    if (b.team === me.team)
      markers.push({ id: 10000 + b.id, kind: 'deathbox', pos: [b.pos.x, b.pos.y + 1, b.pos.z], label: b.name });
  return {
    time: m.time,
    phase: m.phase,
    squadsLeft: m.squadsLeft,
    playersAlive: m.playersAlive,
    mapSize: SIZE,
    player,
    squad: [squad[meIdx], ...squad.filter((_, i) => i !== meIdx)],
    inventory: inventory(me),
    ring: ringState,
    shipPath:
      me.state === 'dropship' || m.phase === 'dropship'
        ? {
            from: [m.ship.from.x, m.ship.from.z],
            to: [m.ship.to.x, m.ship.to.z],
            pos: [m.ship.pos.x, m.ship.pos.z],
            doors: m.ship.doorsOpen,
          }
        : undefined,
    feed: m.feed.slice(-8).map((f) => ({
      id: f.id,
      time: f.time,
      kind: f.kind,
      killer: f.killer ? { name: f.killer.name, squad: f.killer.team === me.team } : undefined,
      victim: { name: f.victim.name, squad: f.victim.team === me.team },
      weapon: f.weapon,
      headshot: f.headshot,
    })),
    pings: x.pings,
    markers,
    prompt: prompt(m, me, pc),
    banner: x.banner,
    lootView: lootView(me, pc),
    results: x.results,
    panel: pc.panel,
    incoming: me.incoming.filter((i) => m.time - i.at < 2).map((i) => ({ from: v3(i.from), age: m.time - i.at })),
    spectating: x.spectating,
  };
}
