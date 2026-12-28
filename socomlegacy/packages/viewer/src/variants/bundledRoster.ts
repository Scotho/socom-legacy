import { isDiscArchiveStem } from '@s2u/archive/discArchives';
import { ARMORY_TYPES_PER_SIDE } from '@s2u/scene';
import { placeBody } from '../body';
import type { CharacterRoster } from '../forge/layout';
import { ROSTER_SIDES, rosterIsEmpty } from '../forge/rosterSetting';
import type { LoadedMap } from '../loadMap';

/**
 * Browser adaptation for bundled Forge maps. An appearance borrows a real same-side character
 * (chartype.rdr, research 95 and 425), while the host map still owns every ARMORY slot and kit.
 * Empty sides keep the host. Short lists would leave selectable slots without matching hit bodies.
 * Ordinary Forge rooms retain their own full roster and kit rules.
 */
export function checkBundledRoster(roster?: CharacterRoster | null): void {
  if (!roster) return;
  for (const side of ROSTER_SIDES) {
    const picks = roster[side];
    if (!picks.length) continue;
    if (picks.length !== ARMORY_TYPES_PER_SIDE || picks.some(({ map, index }) =>
      !map.startsWith('MP') || !isDiscArchiveStem(map) || !Number.isInteger(index) || index < 0 || index >= ARMORY_TYPES_PER_SIDE)) {
      throw new Error('settings.characters requires a complete side of disc multiplayer types for ' + side);
    }
  }
}

/** After composeLayoutFinish, retain its lent bodies and textures only. Do not import donor equipment.
 * Keep the fallback bodies in sync and discard any placement inherited from a donor's spawn. */
export function bundledBodies(map: LoadedMap, stock: LoadedMap, roster?: CharacterRoster | null): LoadedMap {
  if (!roster || rosterIsEmpty(roster)) return map;
  if (!map.types) throw new Error('Missing bundled roster bodies');
  const types = { ...map.types };
  for (const side of ROSTER_SIDES) {
    const picks = roster[side];
    if (!picks.length) continue;
    const bodies = map.types[side];
    if (stock.arsenal?.map?.kits[side].length !== picks.length || bodies?.length !== picks.length) {
      throw new Error('Missing bundled roster or base kits for ' + side);
    }
    types[side] = bodies.map((body, i) => {
      if (!body?.character || !body.parts.length || !body.subMeshes.length) {
        throw new Error('Missing bundled character for ' + side + ' slot ' + (i + 1));
      }
      const copy = { ...body, at: null };
      return side === 'seal' && i === 0 ? placeBody(copy, map.slots) : copy;
    });
  }
  return { ...map, arsenal: stock.arsenal, types, body: types.seal[0], terrorist: types.terrorist[0] };
}
