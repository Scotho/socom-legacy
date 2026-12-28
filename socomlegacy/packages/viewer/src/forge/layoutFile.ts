import { decodeGeometry, GEOMETRY_INFLATED_MAX, GEOMETRY_NOT_GZIP, GEOMETRY_TOO_LARGE, gunzip, LONGEST_STRING } from './geometry/geometryFile';
import { pastTextBounds, type TextBounds } from './geometry/textBounds';
import { geometryRefOf } from './geometryStore';
import type { CreatorLayoutRecord } from './record';
import { readForgeAuthoring } from './rulesAuthoring';

/**
 * LATER 3152 (the owner, 2026-12-21, on the Forge's Fan Maps row: "we're not turning this on without frostroad's
 * geometry as well. if that cannot be done we wait"; product track, a browser adaptation with no original -- the
 * original has no editor and no layout files): the layout file Download writes and Open reads, carrying the geometry
 * its layout names.
 *
 * Before, a file held the record alone (or the authoring envelope of a layout with rules) and the edited geometry stayed
 * in the browser that made it (`./geometryStore`): a shared copy opened on the base's own geometry. Now a layout that
 * names a geometry writes an envelope,
 *
 *   `{ schema: "forge-layout-file", version: 1, layout: <what was written before>, geometry: { id, gzip } }`
 *
 * where `id` is the asset's name (`geometry:<sha256 of its stored bytes>`, `Layout.geometry`) and `gzip` those stored
 * bytes (a gzipped `./geometry/geometryFile` file) in base64. A layout with no geometry writes the file it always wrote,
 * byte for byte, so an older build still opens it; a file written before reads as before. An older build refuses the
 * envelope in its own words ("not a forge layout"): it could not have drawn the geometry.
 *
 * Read back, the asset is admitted only when its bytes hash to `id`, the layout names that same `id`, it unpacks
 * within `GEOMETRY_INFLATED_MAX` and it
 * reads as a geometry file (`decodeGeometry`: its own numbers held to the file); the caller keeps it in the store before
 * it opens the layout, and the open reads it again from there (`restoreLayoutGeometry`). A share link carries no geometry: it is a URL of a few thousand
 * characters (`./share` `SHARE_URL_MAX`).
 *
 * A pure module but for the hash (Web Crypto, in the browser and in Node): no DOM, no three.
 */
export const FORGE_FILE_SCHEMA = 'forge-layout-file' as const;
export const FORGE_FILE_VERSION = 1 as const;
/**
 * The most a geometry may be in stored (gzipped) bytes for a FILE to carry it: a bound on what a file may make this browser
 * decode and keep, not a game value. A layout file is one text of JSON and holds the bytes in base64, four characters for
 * three bytes. One text in a browser holds 536,870,888 characters (`LONGEST_STRING`), so a geometry stored in more than about
 * 384 MiB cannot become one text, and so no layout file at all. This bound stands under that, with room for the layout beside
 * it, in whole megabytes: 371, where the geometry itself may be 512 unpacked. What a person reads then:
 * - at Download: "Saved My map.json without the geometry edits: they are too large for a file (it is 380.0 MB stored, and the
 *   most is 371.0 MB), and stay saved in this browser" (`./page` `savedAsFile`); the file holds the rest;
 * - at Open: "not a forge layout: the layout file's geometry is too large", and for a file longer than one text can be,
 *   "not a forge layout: the file is 600.0 MB, and the most is 511 MB" (`layoutFileTooLarge`), before any of it is read.
 * v0.4.45 wrote no geometry into a file. A map of copied pieces is nowhere near it (505 MiB of them pack to 36); one whose
 * points were nearly all turned by hand hardly packs. The fan map's is 2.4 MB.
 */
export const FORGE_FILE_GEOMETRY_MAX = Math.min(GEOMETRY_INFLATED_MAX, Math.floor(((LONGEST_STRING - 16 * 1024 * 1024) * 3) / 4 / (1024 * 1024)) * 1024 * 1024);
/** Why a file of `size` bytes is not read as a layout file, or null: asked before the browser makes one string of it. */
export function layoutFileTooLarge(size: number): string | null {
  const mb = (n: number): string => (Math.ceil((n / (1024 * 1024)) * 10) / 10).toFixed(1);
  return size > LONGEST_STRING ? `not a forge layout: the file is ${mb(size)} MB, and the most is ${Math.floor(LONGEST_STRING / (1024 * 1024))} MB` : null;
}

/**
 * What a layout file's text may hold, counted before it is parsed (`./geometry/textBounds`). The layout itself is small -- a
 * record of the most pieces it may have (`RECORD_LIMITS`: 2,000) is some 60,000 values, so the counts leave it room many times
 * over -- and the one long string is the geometry's base64: as many characters as `FORGE_FILE_GEOMETRY_MAX` bytes make, and
 * 1,024 over, so that a geometry just past that bound is refused for it, in its own words, and not for a long string.
 */
export const FORGE_FILE_TEXT_BOUNDS: Readonly<TextBounds> = Object.freeze({
  deep: 64, values: 4_194_304, lists: 1_048_576, entries: 1_048_576, string: Math.ceil(FORGE_FILE_GEOMETRY_MAX / 3) * 4 + 1024,
});

/**
 * Why a geometry of these sizes is too large to keep (`unpacked`: `GEOMETRY_INFLATED_MAX`) or to put in a file (`stored`:
 * `FORGE_FILE_GEOMETRY_MAX`), in plain words, or null (reader 3, F5): the two bounds a file is held to when it is opened,
 * asked by the page before it writes, so it never writes what it would refuse to open. A size not known is null.
 */
export function geometryTooLarge(unpacked: number | null, stored: number | null): string | null {
  const mb = (n: number): string => (Math.ceil((n / (1024 * 1024)) * 10) / 10).toFixed(1);   // up: a size just past a bound never reads as the bound
  if (unpacked !== null && unpacked > GEOMETRY_INFLATED_MAX) return `it is ${mb(unpacked)} MB unpacked, and the most is ${mb(GEOMETRY_INFLATED_MAX)} MB`;
  if (stored !== null && stored > FORGE_FILE_GEOMETRY_MAX) return `it is ${mb(stored)} MB stored, and the most is ${mb(FORGE_FILE_GEOMETRY_MAX)} MB`;
  return null;
}

const GEOMETRY_ID = /^geometry:[0-9a-f]{64}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface FileGeometry {
  /** The asset's name: `geometry:` and the SHA-256 of `bytes`. */
  id: string;
  /** The asset as the store keeps it: a gzipped geometry file. */
  bytes: Uint8Array;
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  // In pieces: one call's arguments are bounded.
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function fromBase64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * The file's text for `kept` (the record, or the authoring envelope of a layout with rules): with no geometry, what the
 * Forge always wrote; with one, the envelope carrying it.
 */
export function layoutFileText(kept: object, geometry: FileGeometry | null): string {
  if (!geometry) return JSON.stringify(kept, null, 1);
  return JSON.stringify({ schema: FORGE_FILE_SCHEMA, version: FORGE_FILE_VERSION, layout: kept, geometry: { id: geometry.id, gzip: toBase64(geometry.bytes) } }, null, 1);
}

export interface LayoutFileRead {
  /** The layout, as the authoring reader gives it. */
  read: ReturnType<typeof readForgeAuthoring>;
  /** The geometry the file carries, checked against its name and the layout's; null when it carries none. */
  geometry: FileGeometry | null;
}

/**
 * A layout file read: the envelope's layout and its geometry, or any other text as `readForgeAuthoring` reads it (a
 * record, an authoring envelope, a v1 file). Throws with the reason: an envelope out of its shape, a geometry past the
 * bound as stored (`FORGE_FILE_GEOMETRY_MAX`) or once unpacked (`inflatedMax`: `GEOMETRY_INFLATED_MAX`), bytes that are
 * not the ones named, a geometry the layout does not name, or one that does not unpack. A read that throws hands the
 * caller nothing, so nothing of a refused file is kept.
 */
export async function readLayoutFile(text: string, name: string, inflatedMax: number = GEOMETRY_INFLATED_MAX): Promise<LayoutFileRead> {
  const past = pastTextBounds(text, FORGE_FILE_TEXT_BOUNDS, 'the file');
  if (past) throw new Error(`not a forge layout: ${past}`);
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('not a forge layout: the file is not JSON'); }
  if (!isObj(raw) || raw['schema'] !== FORGE_FILE_SCHEMA) return { read: readForgeAuthoring(text, name), geometry: null };
  const extra = Object.keys(raw).find((k) => !['schema', 'version', 'layout', 'geometry'].includes(k));
  if (extra) throw new Error(`not a forge layout: the layout file names no field ${extra.slice(0, 40)}`);
  if (raw['version'] !== FORGE_FILE_VERSION) throw new Error(`not a forge layout: a layout file of version ${FORGE_FILE_VERSION} only`);
  if (!isObj(raw['layout'])) throw new Error('not a forge layout: the layout file holds no layout');
  const g = raw['geometry'];
  if (!isObj(g) || Object.keys(g).some((k) => k !== 'id' && k !== 'gzip') || typeof g['id'] !== 'string' || !GEOMETRY_ID.test(g['id'])
    || typeof g['gzip'] !== 'string') {
    throw new Error('not a forge layout: the layout file\'s geometry is not an asset by its name');
  }
  const gz = g['gzip'];
  if (gz.length > Math.ceil(FORGE_FILE_GEOMETRY_MAX / 3) * 4) throw new Error('not a forge layout: the layout file\'s geometry is too large');
  if (gz.length === 0 || gz.length % 4 !== 0 || !BASE64.test(gz)) throw new Error('not a forge layout: the layout file\'s geometry is not base64');
  const bytes = fromBase64(gz);
  if (await geometryRefOf(bytes) !== g['id']) throw new Error('not a forge layout: the layout file\'s geometry is not the one it names');
  const read = readForgeAuthoring(JSON.stringify(raw['layout']), name);
  if ((read.record as CreatorLayoutRecord).geometry !== g['id']) throw new Error('not a forge layout: the layout file\'s geometry is not the one its layout names');
  // The stored bytes are bounded above; here the asset is unpacked within its bound and READ as a geometry file (its own
  // numbers held to the file: `decodeGeometry`), and what it read is dropped, so a file whose geometry is past a bound, does
  // not unpack or does not read is refused before the caller keeps anything. Last: it is the costly check, and the open
  // reads the asset again from the store.
  let plain: Uint8Array;
  try { plain = await gunzip(bytes, inflatedMax); }
  catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    if (why.startsWith(GEOMETRY_TOO_LARGE)) throw new Error(`not a forge layout: the layout file's geometry is too large once unpacked${why.slice(GEOMETRY_TOO_LARGE.length)}`);
    throw new Error(`not a forge layout: the layout file's geometry does not unpack${why === GEOMETRY_NOT_GZIP ? '' : ` (${why.slice(0, 80)})`}`);
  }
  try { decodeGeometry(plain); }
  catch (e) { throw new Error(`not a forge layout: the layout file's geometry does not read (${(e instanceof Error ? e.message : String(e)).slice(0, 120)})`); }
  return { read, geometry: { id: g['id'], bytes } };
}
