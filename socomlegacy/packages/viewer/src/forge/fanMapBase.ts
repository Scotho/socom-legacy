import { CROSSROADS_XMAS, CROSSROADS_XMAS_REVISION, eventAvailable } from '@s2u/archive/mapNames';
import { readCrossroadsXmasPair, type ChristmasReader } from '../variants/crossroadsXmasData';
import type { Layout } from './layout';
import { checkRecord, layoutOfRecord, recordOfLayout, type CreatorLayoutRecord } from './record';

/**
 * LATER 3152, FROSTROADS-IN-FORGE (product track, a browser adaptation with no original -- the original has no editor
 * and no fan maps; the owner, 2026-12-21: "1 yes", then "editable with no restrictions"; OT.R251): the Fan Maps group of the Forge's base list (Crispy's picker, OT.R112: one group added after the
 * page's own, nothing of his changed), as `./customMaps` adds Custom Maps. One row, the fan map "Frostroads", value
 * `fan:MP72-xmas`.
 *
 * The row is listed only while the event is offered in this build (`eventAvailable()`: open, bundled, the pair's two
 * files in the build -- so never in the public export, which carries neither file) and the disc holds its base,
 * Crossroads (MP72). Chosen, it opens the build's own bundled pair (`../variants/crossroadsXmasData`) as an ordinary
 * layout on MP72: nothing marks it read-only, so Save, Save as, the autosave and every edit are the player's, as on any
 * base.
 *
 * A pure module (no DOM, no three): the page gives it how a file of the pair is read and how a geometry is kept.
 */
export const FAN_MAPS_GROUP = 'Fan Maps';
export const FAN_VALUE_PREFIX = 'fan:';
/** The base list's value for Frostroads: the fan map's identity in code (`CROSSROADS_XMAS.id`). */
export const FROSTROADS_BASE_VALUE = `${FAN_VALUE_PREFIX}${CROSSROADS_XMAS.id}`;

export interface FanMapRow {
  /** The base list's option value. */
  value: string;
  /** The row's own name: the map's title. */
  name: string;
  /** The disc map it stands on. */
  stem: string;
}
export interface FanMapListInput {
  /** Whether the event is offered in this build. Absent: `eventAvailable()`. */
  available?: boolean;
  /** Whether this disc holds a map's archive. */
  held(stem: string): boolean;
}

/** The Fan Maps rows: Frostroads while the event is offered and the disc holds Crossroads, else none (no group at all). */
export function fanMapRows(input: FanMapListInput): FanMapRow[] {
  if (!(input.available ?? eventAvailable()) || !input.held(CROSSROADS_XMAS.stem)) return [];
  return [{ value: FROSTROADS_BASE_VALUE, name: CROSSROADS_XMAS.title, stem: CROSSROADS_XMAS.stem }];
}

export interface FanMapOpened {
  /** The layout the page opens: the record's own reading, so what the page saves next is what it opened. */
  layout: Layout;
  /** The pair's layout as the Forge saves one. */
  record: CreatorLayoutRecord;
}

/**
 * Frostroads as an ordinary Forge layout. The pair is read and checked as a match's is (`readCrossroadsXmasPair`: the
 * layout's bytes hash to `revision`, the geometry's to the name the layout carries), the geometry file is kept in this
 * browser's geometry store (`put`: `./geometryStore` `putGeometry`) under that same name -- so the open's
 * `restoreLayoutGeometry`, and every later save, finds it -- and the layout is turned into the Forge's saved record and
 * read back (`recordOfLayout`, `layoutOfRecord`): the staged file's matrices are the release's own form, never handed to
 * the editor as they are. The name is the map's ("Frostroads"), not the author's working one.
 *
 * Throws, with nothing kept, on a build with no pinned revision, another revision, a missing file or a geometry that is
 * not the layout's; and after the keep when the store names the bytes otherwise or the record is out of its bounds.
 */
export async function openFanMap(read: ChristmasReader, put: (bytes: Uint8Array) => Promise<string>,
  revision: string | undefined = CROSSROADS_XMAS_REVISION): Promise<FanMapOpened> {
  if (!revision) throw new Error(`${CROSSROADS_XMAS.title} has no pinned revision in this build`);
  const files = new Map<string, Uint8Array>();
  const { layout: staged } = await readCrossroadsXmasPair(revision, async (name) => {
    const bytes = await read(name);
    if (bytes) files.set(name, bytes);
    return bytes;
  });
  const geometry = files.get(CROSSROADS_XMAS.geometry);
  if (!geometry || !staged.geometry) throw new Error(`Missing ${CROSSROADS_XMAS.title} geometry`);
  const kept = await put(geometry);
  if (kept !== staged.geometry) throw new Error(`The ${CROSSROADS_XMAS.title} geometry was not kept under its own name in this browser`);
  const record = recordOfLayout({ ...staged, name: CROSSROADS_XMAS.title }, CROSSROADS_XMAS.title);
  const refused = checkRecord(record);
  if (refused) throw new Error(`${CROSSROADS_XMAS.title} does not open as a saved layout: ${refused}`);
  return { layout: layoutOfRecord(record), record };
}
