/**
 * MN-1 (OT.R113, the owner 2026-11-07: "Everywhere that we do public facing UI (replays etc), we should always use the
 * display name not the map code"): the one map-name table. Product track (OT.R53): it names maps on the launcher's
 * pages, the lobby card, `/api/live` and Discord, and changes nothing the game does. The original's own screens keep
 * the disc's strings (GAME DETAILS, CREATE GAME, the loading screen read `missionlist.rdr` / `mission.rdr` at run time);
 * the stem (`MP72`) stays in URLs, room keys, replay headers, the APIs, logs and dev tooling.
 *
 * Its sources, by row:
 * - **The 22 disc maps**: `name` is each archive's `READERM.ZAR/mission.rdr` `description` (`./mapIndex` `mapName`),
 *   as `test/golden/map-archives.json` pins it off the disc; `type` is `READERC.ZAR/missionlist.rdr`'s TYPE for the
 *   map (research 192; `viewer/test/rules.test.ts` reads it off the disc; central's `lobbyCard.ts` `MAP_TYPES`).
 * - **The three HDD maps** (MP54, MP63, MP74; not on the r0001 disc): the names their packages' headers carry
 *   (`docs/plans/2026-10-31-hd-texture-pack-parity.md` HD.R6: AFTER HOURS = MP63, LIBERATION = MP74, LAST BASTION =
 *   MP54) and research 342 line 122 (map 63 "After Hours" in the disc's `mp_rooms.rdr`) -- a reading. After Hours'
 *   type is Suppression by `mp_rooms.rdr` (its "Suppression Medley" lists 63, research 342 §1.4); Last Bastion's
 *   (Breach) and Liberation's (Escort) are the owner's popularity list's (`viewer/src/mapOrder.ts`, 2026-09-21), no
 *   source in the original read yet -- used by no rule, only beside a name.
 *
 * `title` is `name` in the disc's own mixed case (`titleCase`): each word's first letter kept, the rest lowered, the
 * form the disc's `mp_rooms.rdr` game names take ("Rat's Nest", "The Mixer", "After Hours"; ONL-33's pin,
 * `tools/test/onlineDialogs.pinned.json`; `test/mapNames.test.ts` checks all 20 it names). FOXHUNT is one word on the
 * disc (`mission.rdr`), so it is "Foxhunt" (research 342 §1.4 writes it so); the popularity list's "Fox Hunt" is not
 * the disc's.
 */

/** missionlist.rdr's TYPE numbers (research 192): 1 BREACH, 2 DEMOLITION, 3 ESCORT, 4 EXTRACTION, 5 SUPPRESSION. */
export type MapType = 1 | 2 | 3 | 4 | 5;

/** A TYPE's word in the launcher's case (the popularity list's `mode`; GAME DETAILS' own words are `@s2u/ui`'s). */
export const MAP_TYPE_WORDS: Readonly<Record<MapType, string>> = {
  1: 'Breach', 2: 'Demolition', 3: 'Escort', 4: 'Extraction', 5: 'Suppression',
};

export interface MapRow {
  /** The archive's stem (`MP72`): the address's `map=`, the room key's head, the replay header's `map`. */
  readonly stem: string;
  /** The map number (the stem's digits; the lobby's GameLevel). */
  readonly level: number;
  /** The disc's own description, upper case (`CROSSROADS`). */
  readonly name: string;
  /** The display name (`Crossroads`): `titleCase(name)`. */
  readonly title: string;
  /** missionlist.rdr's TYPE. */
  readonly type: MapType;
  /** Where the row is read: the disc's archives, or the HDD packages (a reading, see the header). */
  readonly source: 'disc' | 'hdd';
}

/** "RAT'S NEST" -> "Rat's Nest": each space-separated word's first letter kept, the rest lowered. */
export function titleCase(name: string): string {
  return name.split(' ').map((w) => (w ? w[0]!.toUpperCase() + w.slice(1).toLowerCase() : w)).join(' ');
}

const row = (level: number, name: string, type: MapType, source: 'disc' | 'hdd' = 'disc'): MapRow =>
  ({ stem: `MP${level}`, level, name, title: titleCase(name), type, source });

/** The 25 maps: the 22 disc archives in the golden's (archive-number) order, then the three HDD maps. */
export const MAP_TABLE: readonly MapRow[] = [
  row(1, 'BLIZZARD', 2),
  row(2, 'FROSTFIRE', 5),
  row(5, 'ABANDONED', 5),
  row(6, 'DESERT GLORY', 4),
  row(7, 'NIGHT STALKER', 2),
  row(8, "RAT'S NEST", 5),
  row(9, 'BITTER JUNGLE', 2),
  row(10, 'BLOOD LAKE', 4),
  row(11, 'DEATH TRAP', 4),
  row(12, 'THE RUINS', 2),
  row(51, 'VIGILANCE', 5),
  row(52, 'THE MIXER', 3),
  row(53, 'FOXHUNT', 3),
  row(61, 'SUJO', 1),
  row(62, 'ENOWAPI', 1),
  row(64, 'SHADOW FALLS', 5),
  row(71, 'FISH HOOK', 4),
  row(72, 'CROSSROADS', 2),
  row(73, 'SANDSTORM', 1),
  row(81, 'CHAIN REACTION', 5),
  row(82, 'GUIDANCE', 3),
  row(83, 'REQUIEM', 2),
  row(54, 'LAST BASTION', 1, 'hdd'),
  row(63, 'AFTER HOURS', 5, 'hdd'),
  row(74, 'LIBERATION', 3, 'hdd'),
];

const BY_LEVEL = new Map(MAP_TABLE.map((r) => [r.level, r] as const));
const STEM = /^MP(\d{1,3})$/i;

/** Whether a text is a map stem (`MP2`, `mp72`): a code to be named, never shown. */
export function isMapStem(text: string): boolean {
  return STEM.test(text);
}

/** The row for a stem (`MP72`, any case) or a level (72); undefined off the table. */
export function mapRow(stemOrLevel: string | number): MapRow | undefined {
  if (typeof stemOrLevel === 'number') return Number.isInteger(stemOrLevel) ? BY_LEVEL.get(stemOrLevel) : undefined;
  const m = STEM.exec(stemOrLevel);
  return m ? BY_LEVEL.get(Number(m[1])) : undefined;
}

/** The text said for a map off the table: never its code. */
export const UNKNOWN_MAP = 'Unknown map';

/** A map's display name by stem or level (`Crossroads`); `Unknown map` for anything else -- never the code. */
export function mapDisplayName(stemOrLevel: string | number): string {
  return mapRow(stemOrLevel)?.title ?? UNKNOWN_MAP;
}

const BY_NAME = new Map(MAP_TABLE.map((r) => [r.name, r] as const));

/**
 * A map text for one of the launcher's own surfaces: a stem becomes its display name (`Unknown map` off the table); a
 * known map's disc name (`FROSTFIRE`, read off `missionlist.rdr` once the disc is in) becomes its title, so the
 * launcher says a map one way before and after the disc (MN-1's review F5, the controller's call on the product track;
 * the original's own screens keep the disc's caps and never come through here); any other text -- a blank floor's
 * words, `--`, a name the table does not hold -- passes as it is.
 */
export function mapLabel(text: string): string {
  if (isMapStem(text)) return mapDisplayName(text);
  return BY_NAME.get(text.toUpperCase())?.title ?? text;
}

/**
 * DAY-1 (DAY.R2, `docs/plans/2026-11-23-day-mode.md`): a map's time of day. A variant is the pair (stem, time); the map
 * keeps its stem everywhere, and the variant rides beside it. Product track (OT.R53): names only, no behaviour.
 */
export type MapVariant = 'day' | 'night' | 'xmas';

/** Browser adaptation. The release roster is shared by CREATE GAME and match accounting. */
export const FIRST_RELEASE_MAPS = [1, 2, 5, 6, 7, 8, 11, 12, 51, 52, 53, 61, 64, 71, 72, 73, 81, 83] as const;

/** OT.R251: the fan map "Frostroads" (the owner, 2026-12-20; "(by smoop)" out of the name, which outran GAME DETAILS;
 * smoop's credit stays on the spawn-room posters). Its identity in code stays `MP72-xmas`, the
 * variant `xmas`, these constants' names and its files': recordings and the pinned revision depend on them. */
export const CROSSROADS_XMAS = {
  id: 'MP72-xmas', stem: 'MP72', title: 'Frostroads', fanMade: true, bots: false,
  layout: 'MP72-xmas/layout.json', geometry: 'MP72-xmas/geometry.slge',
} as const;

/** Pin the stager's exact layout digest after authoring. Retain this for playback when the event closes.
 * Changing it: a pair that has been live is KEPT for its recordings (`tools/variants/crossroadsXmas.md`, "Retained revisions"). */
export const CROSSROADS_XMAS_REVISION: string | undefined = 'fcb7fba24b3ef404b46d3cc25ed0596ec45506478f393d53cb18725a7c514377';
/** OT.R251: whether new games may be made on it. Open implies bundled (`tools/test/crossroadsXmasBundle.test.ts`). */
export const CROSSROADS_XMAS_OPEN: boolean = true;
/**
 * A build adaptation, OT.R251: whether page and host builds carry its two files (`match/src/crossroadsXmasBundle.ts`
 * checks them against the revision; a build fails on a partial or wrong pair). Bundled without open still plays its
 * recordings, so the event can close and its replays load. Opening is this and `CROSSROADS_XMAS_OPEN`, both true.
 */
export const CROSSROADS_XMAS_BUNDLED: boolean = true;
/**
 * Whether this build holds the two files: false where a page build found none (the public source export; the page's
 * `crossroadsXmasBuild.ts` defines it), absent (a source run, a test) for "as the source holds them". A host asks its own
 * disk (`match/src/crossroadsXmasFiles.ts`). The offer follows the constants AND the files.
 */
declare const __S2U_XMAS_FILES__: boolean | undefined;
const XMAS_FILES_IN_BUILD: boolean = typeof __S2U_XMAS_FILES__ === 'undefined' || __S2U_XMAS_FILES__ !== false;
/** Whether new games may be made on it here: open AND bundled AND its files in this build, at a pinned revision. */
export function eventAvailable(revision = CROSSROADS_XMAS_REVISION, files = XMAS_FILES_IN_BUILD,
  open: boolean = CROSSROADS_XMAS_OPEN, bundled: boolean = CROSSROADS_XMAS_BUNDLED): boolean {
  return open && bundled && files && typeof revision === 'string' && /^[0-9a-f]{64}$/.test(revision);
}

export function isMapVariant(v: unknown): v is MapVariant {
  return v === 'day' || v === 'night' || v === 'xmas';
}

export interface MapVariantRow {
  /** The map's stem (`MP5`): a MAP_TABLE row's, unchanged (DAY.R2: a variant never renames a stem). */
  readonly stem: string;
  /** The map number (the stem's digits). */
  readonly level: number;
  /** The time the variant draws. */
  readonly variant: MapVariant;
  /** The compact label, used as a suffix for time-of-day variants (`ABANDONED (DAY)`). */
  readonly word: 'DAY' | 'NIGHT' | 'FROSTROADS';
  /** Whether it is in the release's offer: false until the owner accepts it (DAY.R7; DAY-R1..R3 flip it). */
  readonly accepted: boolean;
}

const variantRow = (level: number, variant: 'day' | 'night', accepted = false): MapVariantRow =>
  ({ stem: `MP${level}`, level, variant, word: variant === 'day' ? 'DAY' : 'NIGHT', accepted });

/**
 * Day variants of Abandoned, Shadow Falls and Rat's Nest, Desert Glory at night, and the seasonal Crossroads map.
 * DAY-R1: Abandoned (Day) accepted by the owner for v0.4.32 (2026-11-24 ~05:20Z, the day-mode plan's Log).
 * DAY-RN1: Rat's Nest (Day), on the owner's word (2026-11-24 ~17:52Z: "prepare the day version the same way we did
 * abandoned"); accepted by him from its stills (MISSION OT.R158, 2026-11-25: "rats nest day: accepted").
 * (MP8's own stem joins the release's offer separately, seat-lobby's RN-1: `FIRST_RELEASE_MAPS`.)
 */
export const MAP_VARIANTS: readonly MapVariantRow[] = [
  variantRow(5, 'day', true),
  variantRow(64, 'day'),
  variantRow(6, 'night'),
  variantRow(8, 'day', true),
  { stem: CROSSROADS_XMAS.stem, level: 72, variant: 'xmas', word: 'FROSTROADS', accepted: eventAvailable() },
];

/** The variant row for a stem (`MP5`, any case) or a level (5) and a time; undefined for a pair off the table. */
export function mapVariant(stemOrLevel: string | number, variant: MapVariant): MapVariantRow | undefined {
  const r = mapRow(stemOrLevel);
  return r ? MAP_VARIANTS.find((v) => v.level === r.level && v.variant === variant) : undefined;
}

/**
 * A variant's name in the disc's caps, as the original's screens show a map's name (`ABANDONED (DAY)`): the MAP_TABLE
 * row's `name` and the variant's word, or the credited event title. Undefined for an unregistered pair.
 */
export function variantName(stemOrLevel: string | number, variant: MapVariant): string | undefined {
  const v = mapVariant(stemOrLevel, variant);
  if (v?.variant === 'xmas') return CROSSROADS_XMAS.title.toUpperCase();
  return v ? `${mapRow(v.level)!.name} (${v.word})` : undefined;
}

/** A variant's name in the launcher's case, beside `mapLabel` (`Abandoned (Day)`): the map and suffix or the credited event title. */
export function variantTitle(stemOrLevel: string | number, variant: MapVariant): string | undefined {
  const v = mapVariant(stemOrLevel, variant);
  if (v?.variant === 'xmas') return CROSSROADS_XMAS.title;
  return v ? `${mapRow(v.level)!.title} (${titleCase(v.word)})` : undefined;
}

/**
 * REPLAY-MAP-VARIANT (LATER 1799; product track, an adaptation: the original has no Day maps): the one name for a map
 * played as a variant, used by every public surface that holds a record's stem and its `variant` (the replay list and
 * drawer, the replay page, the replay link's head). A (stem, variant) pair on `MAP_VARIANTS` is named by its title
 * (`Rat's Nest (Day)`); anything else -- no variant, the plain (night) map's own `night`, a pair off the table -- is
 * `mapLabel`'s name, as the stats routes name a plain match (`Abandoned`). Never a Day name for a night match.
 */
export function mapVariantLabel(text: string, variant?: string | null): string {
  if (isMapVariant(variant)) {
    const t = variantTitle(text, variant);
    if (t !== undefined) return t;
  }
  return mapLabel(text);
}
