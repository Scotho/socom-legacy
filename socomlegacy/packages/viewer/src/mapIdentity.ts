import { mapRow } from '@s2u/archive/mapNames';
import { spawnsFor, type Spawns } from '@s2u/scene';
import { rankOf, type MapRank } from './mapOrder';

/** A disc map's own archive (`RUN/MP72.ZDB`); a content map's path (`content/<pack>...`) never matches. */
const DISC_ARCHIVE = /(?:^|[\\/])(MP\d{1,3})\.ZDB$/i;

/**
 * XMAS-MAPNAME: the name the stock tables key a loaded map by -- the disc name of the map its world is built on, read off
 * its archive path (`RUN/MP72.ZDB` -> `CROSSROADS`), not the name the map is shown as. A disc map, a time-of-day variant
 * and a Forge layout on a disc map already carry that name; a bundled event map (Frostroads, `CROSSROADS_XMAS`, composed
 * on MP72's archive) is handed over under its display title, which no stock table holds, so it answers Crossroads'. Any
 * map not on a disc archive (an authored content map) keeps its own name, and its own lookups miss as before.
 */
export function stockMapName(map: { path: string; name: string }): string {
  const stem = DISC_ARCHIVE.exec(map.path)?.[1];
  return (stem !== undefined ? mapRow(stem)?.name : undefined) ?? map.name;
}

/** The measured spawns (`@s2u/scene` `spawnsFor`) of the map a loaded world is built on (`stockMapName`). */
export function measuredSpawnsOf(map: { path: string; name: string }): Spawns | undefined {
  return spawnsFor(stockMapName(map));
}

/** The popularity row and its mode (`./mapOrder` `rankOf`) of the map a loaded world is built on (`stockMapName`). */
export function mapRankOf(map: { path: string; name: string }): MapRank | undefined {
  return rankOf(stockMapName(map));
}
