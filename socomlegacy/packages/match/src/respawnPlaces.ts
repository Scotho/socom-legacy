import type { SimMap } from '../../viewer/src/simMap';
import type { SpawnSlot } from '@s2u/scene';

/**
 * SIDE_WITHOUT_RESPAWNS_ADAPTATION (MISSION OT.R282; the owner's respawn on every map, so no original to follow): where
 * the disc gives a side no respawn record, each record goes to the side whose start place is nearest to it. No place is
 * invented: every one is the disc's, only its side is read off where it stands. With none at its end, the side comes back
 * at its own start records.
 *
 * One map of the 22 is so: The Mixer (MP52), whose 48 respawn records all carry the Terrorists' side bit (research 75).
 * 24 stand within two cells of the SEALs' starts and 24 of the Terrorists'; left as
 * marked, a Terrorist whose two records (`Room.pick`, research 353) are both of the first kind always stands up in the
 * SEALs' base.
 */
export const SIDE_WITHOUT_RESPAWNS_ADAPTATION = 'the records nearest its own start places';

/**
 * The map itself where both sides have a place; else a copy, the shared parse untouched. The original never plays respawn
 * on The Mixer; its code has no fallback (`FUN_0052b5c0` D:L395742 fails on an empty list and `FUN_002b8100` D:L158722
 * then writes no place; r0004's `FUN_0052e6e0` D4:L434010 and `FUN_002b9c90` D4:L167472 the same), so a SEAL would come back where he died [reading, pending review].
 */
export function withRespawnPlaces(map: SimMap): SimMap {
  const of = (list: readonly SpawnSlot[], side: 0 | 1) => list.filter((s) => s.side === side);
  if (of(map.respawns, 0).length && of(map.respawns, 1).length) return map;
  const starts = [of(map.slots, 0), of(map.slots, 1)] as const;
  const far = (s: SpawnSlot, side: 0 | 1) => Math.min(...starts[side].map((q) => Math.hypot(q.position[0] - s.position[0], q.position[2] - s.position[2])));
  const respawns = map.respawns.map((s): SpawnSlot => ({ ...s, side: far(s, 0) < far(s, 1) ? 0 : 1 }));
  for (const side of [0, 1] as const) if (!of(respawns, side).length) respawns.push(...starts[side]);
  return { ...map, respawns };
}
