/**
 * The planner's stored-cell locator, moved unchanged from match `hostagePath.ts` (BODY-SHADE, R1824 (1)(b)): the page
 * takes it for the body's shade term (`./aiShade`) without the match server's planner.
 */
import { aiCellIndex, aiCellOf, aiCellY, type AiLoc, type AiMaps } from './aimaps';

/** FUN_0052dc70 D:L397313/397385/397400; spawn_pcsx2.rdram DAT_0064f958/960 (research 335 §2). */
export const HOSTAGE_LOCATION_READING = { layeredBit: 1 << 21, tolerance: 0.5, below: -10 } as const;

/**
 * FUN_0052dc70 D:L397225-397428: stored-cell location, not a traversability query -- the cell a body's `+0xe4` takes and,
 * when traversable, `+0xe8` (`FUN_005b7ba0` D:L471278-471318). Its x / z are the located sub-map's own indices ((x - the
 * sub-map's min) x its scale, D:L397251-397252) with the sub-map in bits 0-5 (D:L397264). The first map's bit 21 enables stacked-map
 * height selection. No preferred-map tie override in the original. Pure: the planner's `locate` and the hostage order's
 * cell (viewer `net/hostageOrder` `orderCellOf`) both take it.
 */
export function locateAiCell(ai: AiMaps, feet: readonly [number, number, number]): AiLoc | null {
  let best: AiLoc | null = null, delta = 0, walkable = false, stacked = false;
  for (const sub of ai.maps) {
    const loc = aiCellOf(sub, feet[0], feet[2]);
    if (!loc) continue;
    const index = aiCellIndex(sub, loc.x, loc.z), w = index < 0 ? null : sub.cells[index] ?? null;
    if (w === null) continue;
    if (sub.index === 0) stacked = (w & HOSTAGE_LOCATION_READING.layeredBit) !== 0;
    const soil = w & 31;
    if (stacked && soil === 10) continue;
    const d = feet[1] - aiCellY(sub, w), valid = ![0, 8, 9, 10].includes(soil);
    if (best === null) {
      best = loc; delta = d; walkable = valid;
      if (!stacked || (valid && Math.abs(d) <= HOSTAGE_LOCATION_READING.tolerance)) return best;
    } else if (d > HOSTAGE_LOCATION_READING.below && Math.abs(d) <= Math.abs(delta) + (valid && !walkable ? HOSTAGE_LOCATION_READING.tolerance : 0)) {
      best = loc; delta = d; walkable = valid;
    }
  }
  return best;
}
