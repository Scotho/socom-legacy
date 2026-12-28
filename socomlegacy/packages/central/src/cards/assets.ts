/**
 * LCM-1 (product track, an adaptation): the card assets -- the five rank medals from a directory on central's box
 * (`CARD_ASSETS_DIR`), the map shots (LCM-9, LCM.R6: the owner's stills,
 * `shared/map-stills/<STEM>-*.png`, in git on his word and bundled beside central's build as its fonts are), and the
 * brand's wordmark and SL mark (`shared/brand`, original artwork). Each is handed to the cards as a `data:` URI for resvg
 * to embed. A missing file draws nothing and never throws; each file is read once and kept, a missing one asked for again.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAP_VARIANTS, mapVariant, type MapVariant } from '@s2u/archive/mapNames';

export interface CardAssets {
  /** Medal 1 (ENSIGN) .. 5 (ADMIRAL), the ladder's tier; anything else is null. */
  medal(n: number): string | null;
  wordmark: string | null;
  icon: string | null;
  /** The map's shot by its stem (`MP9`), or null; DAY-STILLS: a `MAP_VARIANTS` variant's still where it has one. */
  shot(stem: string, variant?: string | null): string | null;
}

/** An adaptation: the medal numbers the cards draw, the ladder's tiers 1..5 (`ladder.ts` `medalOf()`). */
const MEDAL_RANGE_ADAPTATION = { first: 1, last: 5 } as const;
/** An adaptation (LCM-9): a map stem the stills answer for (`MP2`, `MP72`) -- never a path. */
export const MAP_STILL_STEM_ADAPTATION = /^MP[0-9]{1,2}$/;
/** An adaptation (LCM-9, LCM.R6): a still's file is `<STEM>-<slug>.png` (`MP2-frostfire.png`), the camera's JSON beside it. */
const MAP_STILL_FILE_ADAPTATION = { joiner: '-', extension: '.png' } as const;
/** An adaptation (LCM-9): the eight bytes every PNG opens with, then its IHDR chunk (width, height) at 16..24. */
const PNG_SIGNATURE_ADAPTATION = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
/** An adaptation: the brand's file names (`shared/brand/README.md`). */
const BRAND_FILES_ADAPTATION = { wordmark: 'socom-legacy-wordmark.png', icon: 'sl-icon.png' } as const;

function mimeOf(file: string): string {
  return /\.jpe?g$/i.test(file) ? 'image/jpeg' : 'image/png';
}

function readUri(file: string): string | null {
  try {
    if (!existsSync(file)) return null;
    return `data:${mimeOf(file)};base64,${readFileSync(file).toString('base64')}`;
  } catch {
    return null;
  }
}

const cache = new Map<string, CardAssets>();

/**
 * The still's file for a stem in `dir` (`MP2` -> `<dir>/MP2-frostfire.png`), or null: a stem off the rule, no such file,
 * or no directory. `MP1` never reads `MP10-blood-lake.png` (the joiner is part of the prefix).
 * DAY-STILLS (product track, a browser adaptation: the original has no Day maps; the owner's approved renders of our own
 * port, DAY-CG-PICS-PC4): a variant's still is `<STEM>-<slug>-<variant>.png` beside its map's, picked only for a
 * `MAP_VARIANTS` pair (`MP5`, `day`); any other variant, or a pair with no file, falls back to the night still, which
 * never picks a variant's file.
 * LATER 1605: a variant's file is exactly a pair's -- this stem's `MAP_VARIANTS` row's suffix on a file whose night
 * still (the name without it) sits beside it; a slug that merely ends in a variant word (`MP9-high-noon-day.png` with no
 * `MP9-high-noon.png`) is a night still like any other.
 */
export function mapStillFile(dir: string, stem: string, variant?: string | null): string | null {
  if (!MAP_STILL_STEM_ADAPTATION.test(stem)) return null;
  const prefix = `${stem}${MAP_STILL_FILE_ADAPTATION.joiner}`;
  const { joiner, extension } = MAP_STILL_FILE_ADAPTATION;
  const suffixOf = (v: MapVariant): string => `${joiner}${v}${extension}`;
  // LATER 1605: only this stem's pairs (`MP5` -> `-day.png`), never another stem's words
  const pairs = MAP_VARIANTS.filter((r) => mapVariant(stem, r.variant) === r).map((r) => suffixOf(r.variant));
  try {
    const files = readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith(extension)).sort();
    const isPairFile = (f: string): boolean =>
      pairs.some((s) => f.endsWith(s) && files.includes(`${f.slice(0, -s.length)}${extension}`));
    // DAY-STILLS: a variant's still (`MP5-abandoned-day.png`) only when asked for by a `MAP_VARIANTS` pair; never the night pick.
    const row = variant ? mapVariant(stem, variant as MapVariant) : undefined;
    const own = row ? files.find((f) => f.endsWith(suffixOf(row.variant))) : undefined;
    const file = own ?? files.find((f) => !isPairFile(f));
    return file ? join(dir, file) : null;
  } catch {
    return null;
  }
}

/** A PNG's width and height from its IHDR chunk, or null when the bytes are not a PNG. */
export function pngSize(png: Buffer): { width: number; height: number } | null {
  if (png.length < 24 || PNG_SIGNATURE_ADAPTATION.some((b, i) => png[i] !== b) || png.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/**
 * The stills directory, found as the fonts are (`lobbyPreview.ts` `fontDirs`): `CARD_STILLS_DIR`, beside the bundle
 * (`server/map-stills`, where the Dockerfile, `deploy/central/stage.sh` and `deploy/nightly.sh` put them), the source
 * tree's `shared/map-stills`, then a nightly site's; the first that exists, else the last named.
 */
export function mapStillsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const dirs = [
    process.env['CARD_STILLS_DIR'],
    join(here, 'map-stills'),
    join(here, '../../../../../shared/map-stills'),
    join(here, '../site/map-stills'),
  ].filter((p): p is string => !!p);
  return dirs.find((d) => existsSync(d)) ?? dirs[dirs.length - 1]!;
}

/**
 * LATER 1798 stage 2d (product track, an adaptation; MISSION OT.R171 as narrowed, H507 private only): the HD rank medals
 * (`medal-<n>.png`, the SOCOM II HD texture pack's by GoE SouL, made by `tools/hdMedals.ts`), found as the stills are:
 * `CARD_MEDALS_HD_DIR`, beside the bundle (`server/medals-hd`, `deploy/central/stage.sh`), the source tree's
 * `shared/medals-hd`, then a nightly site's; the first that exists, else the last named.
 */
export function medalsHdDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const dirs = [
    process.env['CARD_MEDALS_HD_DIR'],
    join(here, 'medals-hd'),
    join(here, '../../../../../shared/medals-hd'),
    join(here, '../site/medals-hd'),
  ].filter((p): p is string => !!p);
  return dirs.find((d) => existsSync(d)) ?? dirs[dirs.length - 1]!;
}

/**
 * The assets under `dir` (`medals/medal-<n>.png`), the brand's two images under `brandDir`, and the map shots from the
 * stills under `stillsDir` (none when unset).
 */
export function loadCardAssets(dir: string | undefined, brandDir: string, stillsDir?: string): CardAssets {
  const key = `${dir ?? ''}\u0000${brandDir}\u0000${stillsDir ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  // LCM-18b: hits only -- a missed file is asked for again, as the medal route does (`lobbyLinkHttp.ts` `assetBytes`), so
  // medals copied into CARD_ASSETS_DIR after start-up (LCM-10's order) appear on the cards without a restart.
  const files = new Map<string, string>();
  const once = (file: string): string | null => {
    const kept = files.get(file);
    if (kept !== undefined) return kept;
    const read = readUri(file);
    if (read !== null) files.set(file, read);
    return read;
  };
  const assets: CardAssets = {
    medal: (n) => {
      if (!dir || !Number.isInteger(n) || n < MEDAL_RANGE_ADAPTATION.first || n > MEDAL_RANGE_ADAPTATION.last) return null;
      return once(join(dir, 'medals', `medal-${n}.png`));
    },
    wordmark: readUri(join(brandDir, BRAND_FILES_ADAPTATION.wordmark)),
    icon: readUri(join(brandDir, BRAND_FILES_ADAPTATION.icon)),
    shot: (stem, variant) => {
      const file = stillsDir ? mapStillFile(stillsDir, stem, variant) : null;
      return file ? once(file) : null;
    },
  };
  cache.set(key, assets);
  return assets;
}

/**
 * The brand directory, found as the stills are: `CARD_BRAND_DIR`, beside the bundle (`server/brand`, where the Dockerfile,
 * `deploy/central/stage.sh` and `deploy/nightly.sh` put the wordmark and the clean hero, LCM-13), the source tree's
 * `shared/brand`, then a nightly site's; the first that exists, else the last named.
 */
export function brandDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const dirs = [
    process.env['CARD_BRAND_DIR'],
    join(here, 'brand'),
    join(here, '../../../../../shared/brand'),
    join(here, '../site/brand'),
  ].filter((p): p is string => !!p);
  return dirs.find((d) => existsSync(d)) ?? dirs[dirs.length - 1]!;
}

/** The process's assets: `CARD_ASSETS_DIR` (unset: no medals), the brand directory and the stills directory. */
export function cardAssets(): CardAssets {
  return loadCardAssets(process.env['CARD_ASSETS_DIR'], brandDir(), mapStillsDir());
}
