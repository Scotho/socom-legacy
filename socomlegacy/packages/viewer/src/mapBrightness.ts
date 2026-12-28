import type { Settings } from '@s2u/card';
import { MAP_VARIANTS, mapDisplayName, variantTitle } from '@s2u/archive/mapNames';
import { FIRST_RELEASE_MAPS } from '@s2u/ui';
import { setMapBrightnessScale } from './brightness';
import { pageSettings } from './pageStore';

/**
 * LATER 1666 BRIGHTNESS-PER-MAP (product track, **a browser adaptation** with no original): a brightness value per map,
 * kept in this browser, layered over the original's one BRIGHTNESS factor (`./brightness`; OPTIONS > VIDEO's slider,
 * `InitSystemTuners` FUN_0038a7a0's tuner, default 0.5, D:L282295-282320; research 358). The original has one slider for
 * every map and it keeps its meaning: the picture's factor is the original's (`brightnessFactor`) times this map's value,
 * and the map's neutral value, 100%, is the original's picture exactly (`composedBrightnessFilter`). The owner, Scotho,
 * 2026-11-23, verbatim: "in game brightness slider should map to the default. perhaps an easy route to per map brightness
 * below it or via square if it's easy." Shown as one row under the card's BRIGHTNESS on Options > Display while a map is
 * in play (`MAP_BRIGHTNESS_ROW`, `./console/adapters/options`); outside a match there is no row and no value applied.
 *
 * The map in play is the match's (`./matchMount` sets it at `place`, by the map's archive name, and clears it at its
 * teardown). Kept as one JSON value under `MAP_BRIGHTNESS_KEY`, `{ "<archive>": <percent> }`; a neutral map has no entry.
 *
 * HS-080 (2026-12-22): a map's day and night versions each have their own value (`mapBrightnessKey`). A version nobody has
 * set reads the map's, so a value saved while they shared one counts for both until one of them is set.
 */
export const MAP_BRIGHTNESS_ADAPTATION = 'a per-map factor over the original BRIGHTNESS factor, 50%-150%, neutral 100% (the original picture), the product capped at the original brightest picture (BRIGHTNESS_MAX_FACTOR)' as const;

export const MAP_BRIGHTNESS_KEY = 's2u.viewer.mapBrightness';
/** The Options row's id (Display, directly after BRIGHTNESS). */
export const MAP_BRIGHTNESS_ROW = 'map-brightness';
/** The row's values, percent of the global factor: 50%-150% in fives (a browser adaptation's range, not the original's). */
export const MAP_BRIGHTNESS_PERCENTS_ADAPTATION: readonly number[] = Array.from({ length: 21 }, (_, i) => 50 + i * 5);
/** Neutral: the map's own picture, the global factor unchanged. */
export const MAP_BRIGHTNESS_NEUTRAL_ADAPTATION = 1;
const NEUTRAL_PERCENT = 100;

/** The stored record, or an empty one for anything missing, unreadable or not an object of numbers. */
function record(settings: Settings): Record<string, number> {
  let raw: string | null;
  try { raw = settings.get(MAP_BRIGHTNESS_KEY); } catch { return {}; }
  if (raw === null) return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Record<string, number> = {};
    for (const [k, p] of Object.entries(v as Record<string, unknown>)) {
      // a version's own 100% is kept: without it the version would read the map's
      if (typeof p === 'number' && MAP_BRIGHTNESS_PERCENTS_ADAPTATION.includes(p) && (p !== NEUTRAL_PERCENT || mapOfKey(k) !== k)) out[k] = p;
    }
    return out;
  } catch { return {}; }
}

/** The day and night versions a map has beside its own (`MAP_VARIANTS`); the fan map on Crossroads is not one of them. */
const VERSIONS = MAP_VARIANTS.filter((v) => v.variant === 'day' || v.variant === 'night');
/** The key of a map as a match draws it: a day or night version's own, else the archive's (`MP5-day`; `MP5`). */
export function mapBrightnessKey(archive: string, variant?: string | null): string {
  return VERSIONS.some((v) => v.stem === archive && v.variant === variant) ? `${archive}-${variant}` : archive;
}
/** The map a key is of: a version's archive; any other key itself. */
function mapOfKey(key: string): string { return VERSIONS.find((v) => `${v.stem}-${v.variant}` === key)?.stem ?? key; }
/** A key's percent: its own, else its map's, else neutral. */
function percentOf(rec: Record<string, number>, key: string): number {
  const has = (k: string): boolean => Object.prototype.hasOwnProperty.call(rec, k);
  return has(key) ? rec[key]! : has(mapOfKey(key)) ? rec[mapOfKey(key)]! : NEUTRAL_PERCENT;
}

/** The map's value as a factor (1.25 for 125%); a map with nothing valid stored, neutral. */
export function readMapBrightness(map: string, settings: Settings = pageSettings): number {
  return percentOf(record(settings), map) / 100;
}

/**
 * Saves the map's value (a factor, snapped to the row's percents); neutral drops the map's entry. The map's other versions
 * keep the value they had: one that read the map's gets it as its own when the map's changes.
 */
export function saveMapBrightness(map: string, scale: number, settings: Settings = pageSettings): void {
  const p = Math.round(scale * 100);
  const rec = record(settings);
  const versions = VERSIONS.filter((v) => v.stem === mapOfKey(map)).map((v) => mapBrightnessKey(v.stem, v.variant));
  const had = new Map(versions.map((k) => [k, percentOf(rec, k)]));
  const next = MAP_BRIGHTNESS_PERCENTS_ADAPTATION.includes(p) ? p : NEUTRAL_PERCENT;
  if (had.has(map)) had.set(map, next); else if (next === NEUTRAL_PERCENT) delete rec[map]; else rec[map] = next;
  for (const [k, v] of had) { delete rec[k]; if (percentOf(rec, k) !== v) rec[k] = v; }
  if (Object.keys(rec).length === 0) settings.remove(MAP_BRIGHTNESS_KEY);
  else settings.set(MAP_BRIGHTNESS_KEY, JSON.stringify(rec));
  if (map === inPlay) setMapBrightnessScale(readMapBrightness(map, settings));
}

/**
 * LATER 1913 MAP-BRIGHTNESS-LIST (product track, **a browser adaptation** with no original; the owner, Scotho, 2026-11-30,
 * verbatim: "we were meant to have a launcher sub-ui with each maps per map brightness"): the store's side of the
 * launcher's list -- every offered map's own value, read and written under the same key the match writes, and a reset of
 * them all. The store's key and shape are LATER 1666's, unchanged.
 */
export const MAP_BRIGHTNESS_LIST_ADAPTATION = 'a launcher list of every offered map’s own brightness (LATER 1666’s per-map value), one row per map and per offered day version, and a reset of them all' as const;

/**
 * The key a map's value is kept under: the match's own -- the lobby's mission `mp<n>` is `RUN/MP<n>.ZDB`
 * (`./lobbyMatch` `missionMapPath`), whose loaded map's `archive` is the path's upper-case stem `MP<n>` (`./loadMap`
 * `stemOf`), the name `./matchMount` hands `setMapInPlay` (`mapBrightnessKey`: a day or night version its own).
 */
export function mapBrightnessArchive(level: number): string { return `MP${level}`; }

/** One offered map: its key, its display name and its value in percent (100 with nothing valid stored). */
export interface MapBrightnessListRow { archive: string; name: string; percent: number }

/**
 * The list's order: CREATE GAME's own rows (`missionlist.rdr`'s order, as `@s2u/ui`'s first-release play-list reading in createGameCommands.ts names
 * it: Vigilance, The Mixer, Foxhunt, Sujo, Shadow Falls, Fish Hook, Crossroads, Sandstorm, Chain Reaction, Requiem, Blizzard,
 * Frostfire, Abandoned, Desert Glory, Night Stalker, Rat's Nest, Death Trap, The Ruins) -- the same set as
 * `FIRST_RELEASE_MAPS`, which is in stem order (the review's F1); Requiem (83) since OT.R193, after Crossroads as CREATE
 * GAME draws it; Chain Reaction (81) since R993, between Crossroads and Requiem as CREATE GAME draws it; Death Trap (11)
 * since DT (the owner's word of 2026-12-09), between Rat's Nest and The Ruins as CREATE GAME draws it; Sujo (61) since SJ
 * (the owner's word of 2026-12-13), between Foxhunt and Shadow Falls as CREATE GAME draws it; Sandstorm (73) since SS (the
 * owner's word of 2026-12-19, held out of the release hosts' MAPS lines), between Crossroads and Chain Reaction as CREATE
 * GAME draws it.
 */
export const MAP_BRIGHTNESS_LIST_ORDER = [51, 52, 53, 61, 64, 71, 72, 73, 81, 83, 1, 2, 5, 6, 7, 8, 11, 12] as const satisfies readonly (typeof FIRST_RELEASE_MAPS)[number][];

/** Every offered map, in CREATE GAME's order (`MAP_BRIGHTNESS_LIST_ORDER`), an offered day or night version after its map, each with its display name and its own value. */
export function mapBrightnessList(settings: Settings = pageSettings): MapBrightnessListRow[] {
  const rec = record(settings);
  return MAP_BRIGHTNESS_LIST_ORDER.flatMap((n) => {
    const archive = mapBrightnessArchive(n);
    const versions = VERSIONS.filter((v) => v.level === n && v.accepted).map((v) => ({ archive: mapBrightnessKey(archive, v.variant), name: variantTitle(n, v.variant)! }));
    return [{ archive, name: mapDisplayName(n) }, ...versions].map((row) => ({ ...row, percent: percentOf(rec, row.archive) }));
  });
}

/** Every map back to 100%: the key removed (as `saveMapBrightness` removes it when empty); the map in play follows. */
export function resetAllMapBrightness(settings: Settings = pageSettings): void {
  settings.remove(MAP_BRIGHTNESS_KEY);
  if (inPlay !== null) setMapBrightnessScale(readMapBrightness(inPlay, settings));
}

let inPlay: string | null = null;

/** The map in play (its `mapBrightnessKey`), or null outside a match. */
export function mapInPlay(): string | null { return inPlay; }

/** A match's map up (its `mapBrightnessKey`) or gone (null): the screens take its saved value, or neutral. */
export function setMapInPlay(map: string | null, settings: Settings = pageSettings): void {
  inPlay = map;
  setMapBrightnessScale(map === null ? MAP_BRIGHTNESS_NEUTRAL_ADAPTATION : readMapBrightness(map, settings));
}
