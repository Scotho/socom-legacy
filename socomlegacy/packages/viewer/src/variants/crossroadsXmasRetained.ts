import { CROSSROADS_XMAS } from '@s2u/archive/mapNames';

/**
 * Product adaptation, OT.R251: Frostroads' earlier LIVE revisions, kept so the recordings made on them still play on the
 * pair they were made on. For playback alone: the page's decode worker and its data files read this list. Rooms, hosts,
 * central and the page's join know `CROSSROADS_XMAS_REVISION` only, and must never read it
 * (`match/test/crossroadsXmasRetained.test.ts`). How the next one is kept: `tools/variants/crossroadsXmas.md`.
 *
 * Each is a layout's sha256, its two files byte for byte under `./data/MP72-xmas/revisions/<revision>/`, never edited.
 */
export const CROSSROADS_XMAS_RETAINED: readonly string[] = [
  // The third pair, live from v0.4.45 (2026-12-21) until the fourth made the cell table solid.
  'de0d804f6d84d56b961251b5e75ea0e975d18f5ddc8bc834c463133eef0524c1',
];

export const isRetainedCrossroadsXmas = (revision: string): boolean => CROSSROADS_XMAS_RETAINED.includes(revision);

/** The retained revision's own name for one of the pair's files (`MP72-xmas/layout.json`); every other name as it is. */
export function retainedCrossroadsXmasName(revision: string, name: string): string {
  if (name !== CROSSROADS_XMAS.layout && name !== CROSSROADS_XMAS.geometry) return name;
  return name.replace(`${CROSSROADS_XMAS.id}/`, `${CROSSROADS_XMAS.id}/revisions/${revision}/`);
}

/** The names of a retained revision's two files. */
export const retainedCrossroadsXmasFiles = (revision: string): readonly [layout: string, geometry: string] =>
  [retainedCrossroadsXmasName(revision, CROSSROADS_XMAS.layout), retainedCrossroadsXmasName(revision, CROSSROADS_XMAS.geometry)];
