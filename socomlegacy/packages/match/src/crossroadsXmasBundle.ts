import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CROSSROADS_XMAS, CROSSROADS_XMAS_BUNDLED, CROSSROADS_XMAS_REVISION } from '@s2u/archive/mapNames';

/**
 * A build adaptation, OT.R251: what a page or host build carries of the fan map's two files. One check for both builds
 * (`viewer/crossroadsXmasBuild.ts`, `deploy/host/Dockerfile`), by `node:` modules alone, so the page build's configuration
 * loads it without the Forge readers of `tools/variants/stageCrossroadsXmas.ts`. The host image bundles it as it bundles
 * its entries and runs it with its source and its output named (`node xmas-stage.mjs <source> <out>`).
 */
export const CROSSROADS_XMAS_SOURCE = fileURLToPath(new URL('../../viewer/src/variants/data/MP72-xmas', import.meta.url));

/** The pair's file names, in the directory a build reads them from. */
export const CROSSROADS_XMAS_FILES = [basename(CROSSROADS_XMAS.layout), basename(CROSSROADS_XMAS.geometry)] as const;

/** #1148's spawn-room poster beside the pair: optional, drawn by the page only, under the pair's bundling rules. */
export const CROSSROADS_XMAS_POSTER = 'frostroads.png';

/** A checked pair: its bytes, the directory they were read from, and the page's optional poster from there. */
export interface CrossroadsXmasPair { dir: string; layout: Buffer; geometry: Buffer; poster: Buffer | null }

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/**
 * The pair of `dir`, its bytes untouched, or null where the whole directory is absent (the public source export). Throws
 * on a partial pair, a layout that is not the pinned revision, or a geometry that is not the one the layout names.
 */
export function readCrossroadsXmasBundle(dir = CROSSROADS_XMAS_SOURCE, revision = CROSSROADS_XMAS_REVISION): CrossroadsXmasPair | null {
  if (!existsSync(dir)) return null;
  const read = (name: string): Buffer => {
    const path = join(dir, basename(name));
    if (!existsSync(path)) throw new Error(`${CROSSROADS_XMAS.id}: ${basename(name)} is missing, a partial pair`);
    return readFileSync(path);
  };
  const layout = read(CROSSROADS_XMAS.layout), geometry = read(CROSSROADS_XMAS.geometry);
  if (sha256(layout) !== revision) throw new Error(`${CROSSROADS_XMAS.id}: layout.json is ${sha256(layout)}, not the pinned revision ${String(revision)}`);
  const named = (JSON.parse(layout.toString('utf8')) as { geometry?: unknown }).geometry;
  if (named !== `geometry:${sha256(geometry)}`) throw new Error(`${CROSSROADS_XMAS.id}: geometry.slge is ${sha256(geometry)}, not the layout's ${String(named)}`);
  const poster = join(dir, CROSSROADS_XMAS_POSTER);
  return { dir: resolve(dir), layout, geometry, poster: existsSync(poster) ? readFileSync(poster) : null };
}

export interface CrossroadsXmasBuild { pair: CrossroadsXmasPair | null; said: string }

/** What a build carries: the checked pair, or none, with the line the build prints. */
export function crossroadsXmasBuild(bundled: boolean = CROSSROADS_XMAS_BUNDLED, dir?: string, revision?: string): CrossroadsXmasBuild {
  if (!bundled) return { pair: null, said: `${CROSSROADS_XMAS.id}: not bundled (CROSSROADS_XMAS_BUNDLED is false)` };
  const pair = readCrossroadsXmasBundle(dir, revision);
  return pair
    ? { pair, said: `${CROSSROADS_XMAS.id}: bundled, revision ${sha256(pair.layout)}` }
    : { pair: null, said: `${CROSSROADS_XMAS.id}: its files are not in this source, so this build has no such map` };
}

/** The host image's step: the checked pair written under `out`, or nothing. Returns the line to print. */
export function stageCrossroadsXmasHost(out: string, build: CrossroadsXmasBuild = crossroadsXmasBuild()): string {
  if (build.pair) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, basename(CROSSROADS_XMAS.geometry)), build.pair.geometry);
    writeFileSync(join(out, basename(CROSSROADS_XMAS.layout)), build.pair.layout);
  }
  return build.said;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [source, out] = process.argv.slice(2);
  if (!source || !out || process.argv.length > 4) {
    console.error('usage: node xmas-stage.mjs <source>/MP72-xmas <out>/variants/MP72-xmas');
    process.exitCode = 2;
  } else {
    try { console.log(stageCrossroadsXmasHost(out, crossroadsXmasBuild(CROSSROADS_XMAS_BUNDLED, source))); } catch (e) { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; }
  }
}
