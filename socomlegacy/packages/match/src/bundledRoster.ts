import type { AssetSource } from '@s2u/archive';
import type { Layout } from '../../viewer/src/forge/layout';
import { ROSTER_SIDES, rosterIsEmpty, rosterStems } from '../../viewer/src/forge/rosterSetting';
import type { LoadedMap } from '../../viewer/src/loadMap';
import { loadSimSkeletons, type SimSkeleton } from '../../viewer/src/simMap';
import { checkBundledRoster } from '../../viewer/src/variants/bundledRoster';
import { forgeRoomRoster, type RosterSkeletons } from './forgeSimMap';

type Bodies = RosterSkeletons<SimSkeleton>;

/**
 * Bundled appearance policy, research 425. Reuse Forge's side and index selection with no kits
 * to lend. Match the bodies the worker composed from this exact revision. A ranked room must
 * never substitute the first column, a placeholder capsule or an idle pose for a missing donor.
 */
export async function bundledHitBodies<S extends Bodies>(
  layout: Pick<Layout, 'base' | 'settings'>, map: LoadedMap, stock: S, load: (stem: string) => Promise<Bodies>,
): Promise<S> {
  const roster = layout.settings?.characters;
  if (!roster || rosterIsEmpty(roster)) return stock;
  checkBundledRoster(roster);
  if (layout.base.kind !== 'map' || layout.base.archive !== map.archive) throw new Error('Wrong bundled roster base');
  const donors = new Map<string, Bodies>();
  for (const stem of rosterStems(roster)) {
    if (stem !== map.archive) donors.set(stem, await load(stem));
  }
  const { skeleton, notes } = forgeRoomRoster<SimSkeleton, S>(null, layout, (stem) => ({
    kits: null, skeletons: donors.get(stem) ?? null,
  }), stock);
  if (!skeleton || notes.length) throw new Error('Unresolved bundled roster ' + notes.join(', '));
  for (const side of ROSTER_SIDES) {
    for (const [i, pick] of roster[side].entries()) {
      const drawn = map.types?.[side][i], hit = skeleton[side][i];
      if (!drawn?.character || !hit?.motion?.clips.length || !hit.motion.table?.size || !hit.skeleton.parts.length ||
        Object.values(hit.idles).some((idle) => !idle) || Object.values(hit.leans).some(({ l, r }) => !l || !r) ||
        hit.character !== drawn.character || hit.model !== drawn.model) {
        throw new Error('Missing or mismatched hit body for ' + side + ' slot ' + (i + 1) + ' from ' + pick.map);
      }
    }
  }
  return skeleton;
}

/** Same checks on the staging disc and match host. Load just the skeletons and their live motion. */
export function loadBundledHitBodies<S extends Bodies>(source: AssetSource, layout: Layout, map: LoadedMap, stock: S): Promise<S> {
  return bundledHitBodies(layout, map, stock, (stem) => loadSimSkeletons(source, 'RUN/' + stem + '.ZDB'));
}
