import type { Kit } from '../br/abilities';
import type { Match } from '../br/match';
import type { Soldier } from '../br/soldier';
import { makeBastionKit } from './bastion';
import { isLegendId, type LegendId } from './roster';
import { makeSalvoKit } from './salvo';
import { makeTraceKit } from './trace';
import { makeVeilKit } from './veil';

/** Kit factories by legend. TETHER has none here: its grapple and zipline gun run in the player controller. */
const KITS: Partial<Record<LegendId, (s: Soldier, m: Match) => Kit>> = {
  veil: makeVeilKit,
  salvo: makeSalvoKit,
  bastion: makeBastionKit,
  trace: makeTraceKit,
};

/** Give every soldier its legend's kit (null for legends without one). */
export function attachKits(m: Match) {
  for (const s of m.soldiers) {
    const make = isLegendId(s.legend) ? KITS[s.legend] : undefined;
    s.kit = make ? make(s, m) : null;
  }
}

export { LEGENDS, LEGEND_IDS, type LegendId, type LegendInfo, isLegendId } from './roster';
