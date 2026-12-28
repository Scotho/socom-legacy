import { cdbLevel, cdbTableEnd, cdbToZdb, checkCdbMembers, DLC_MAP_PINS, parseCdb, ZDB_HEAD, type CdbPackage, type CdbTools, type DlcMapPin } from '@s2u/archive';
import { sha256Hex } from '@s2u/creator-contracts';
import { inflateBounded } from '../png';
import { DLC_BUNDLE_ID } from '../packs/dlcNotice';
import { MOD_FORMAT, MOD_FORMAT_VERSION, MOD_GAME_TARGET } from './manifest';

/**
 * The three downloadable maps as one test-room mod (R4B-21; `TEST_ROOM_MODS_ADAPTATION`, product track): the player's
 * own three `.CDB` files, or the unzipped disk image that holds them, checked and unpacked on this device into the disc's
 * archive form (`@s2u/archive` `cdb.ts`). Nothing is fetched or sent. The original lists a package once its signature
 * checks out; here each member's SHA-1 and the whole package's pinned SHA-256 stand for that.
 */
export { DLC_BUNDLE_ID, DLC_MAPS_NOTICE } from '../packs/dlcNotice';

/** Bytes read by range: a `File`, or a test's. */
export interface DlcRange { name: string; size: number; read(offset: number, length: number): Promise<Uint8Array> }
export type DlcPick = { files: readonly DlcRange[] } | { image: DlcRange };
export interface DlcMap { stem: string; path: string; bytes: Uint8Array }
export class DlcMapsRefusal extends Error { constructor(reason: string) { super(reason); this.name = 'DlcMapsRefusal'; } }
export interface DlcOptions { pins?: readonly DlcMapPin[]; /** The image read so far; it may throw to stop the read. */ onProgress?: (bytes: number) => void }

const SLICE = 8 * 1024 * 1024, SECTOR = 512;
/** Bad copies of one map an image may hold before the reader stops trying that map: a bound of ours on a crafted image. */
export const DLC_BAD_COPIES = 16;
const tools: CdbTools = {
  async inflate(data, size) { const out = await inflateBounded(data, 'deflate', size); return typeof out === 'string' ? null : out; },
  async sha1(data) { return new Uint8Array(await crypto.subtle.digest('SHA-1', data.slice())); },
};

type Read = { pin: DlcMapPin; bytes: Uint8Array } | { problem: string; pin?: DlcMapPin };

/** The package at `at`, checked: its header, its length, then the pin; the members' SHA-1s only choose a refusal's words. Null: no package starts there. */
async function packageAt(from: DlcRange, at: number, pins: readonly DlcMapPin[]): Promise<Read | null> {
  const head = await from.read(at, Math.min(ZDB_HEAD, from.size - at)), tableEnd = cdbTableEnd(head);
  if (tableEnd === null) return null;
  const pin = pins.find((p) => p.level === cdbLevel(head));
  if (!pin) return { problem: `${from.name} is not one of the three downloadable maps.` };
  const damaged = { pin, problem: `${pin.title} is damaged. Get a fresh copy of ${from.name} and try again.` };
  let cdb: CdbPackage;
  try { cdb = parseCdb(await from.read(at, Math.min(tableEnd, from.size - at))); } catch { return damaged; }
  // Members that overlap (more packed bytes than the package has after its table) are no real package, and would be hashed over and over.
  const packed = cdb.entries.reduce((n, e) => n + e.packed, 0);
  if (cdb.length !== pin.bytes || at + cdb.length > from.size || packed > cdb.length - tableEnd) return damaged;
  const bytes = await from.read(at, cdb.length);
  if (await sha256Hex(bytes) === pin.sha256) return { pin, bytes };
  if (await checkCdbMembers(bytes, cdb, tools) !== null) return damaged;
  return { pin, problem: `${pin.title} is not the original download: ${from.name} has been changed, so it was not added.` };
}

/** The packages in a disk image: the known places first, then every sector, a slice at a time. */
async function fromImage(image: DlcRange, pins: readonly DlcMapPin[], onProgress?: (bytes: number) => void): Promise<Map<DlcMapPin, Uint8Array>> {
  const found = new Map<DlcMapPin, Uint8Array>(), problems = new Map<DlcMapPin, string>(), bad = new Map<number, number>();
  const look = async (at: number): Promise<void> => {
    const got = await packageAt(image, at, pins);
    if (got && 'bytes' in got) found.set(got.pin, got.bytes);
    else if (got?.pin) { problems.set(got.pin, got.problem); bad.set(got.pin.level, (bad.get(got.pin.level) ?? 0) + 1); }
  };
  for (const pin of pins) if (pin.imageAt !== undefined && pin.imageAt < image.size) await look(pin.imageAt);
  for (let at = 0; at < image.size && found.size < pins.length; at += SLICE) {
    const slice = await image.read(at, Math.min(SLICE, image.size - at));
    for (let o = 0; o + ZDB_HEAD <= slice.byteLength && found.size < pins.length; o += SECTOR) {
      if (slice[o] === 0x10 && slice[o + 1] === 1 && cdbTableEnd(slice.subarray(o, o + ZDB_HEAD)) !== null
        && (bad.get(cdbLevel(slice.subarray(o, o + ZDB_HEAD))) ?? 0) < DLC_BAD_COPIES) await look(at + o);
    }
    onProgress?.(at + slice.byteLength);
  }
  for (const pin of pins) { const problem = problems.get(pin); if (problem && !found.has(pin)) throw new DlcMapsRefusal(problem); }
  if (found.size === 0) throw new DlcMapsRefusal(`${image.name} holds none of the three downloadable maps.`);
  return found;
}

/** The three maps out of a pick, in the pins' order, or a `DlcMapsRefusal` in plain words. */
export async function readDlcMaps(pick: DlcPick, options: DlcOptions = {}): Promise<DlcMap[]> {
  const pins = options.pins ?? DLC_MAP_PINS;
  let found: Map<DlcMapPin, Uint8Array>;
  if ('image' in pick) found = await fromImage(pick.image, pins, options.onProgress);
  else {
    found = new Map();
    for (const file of pick.files) {
      const got = await packageAt(file, 0, pins);
      if (!got) throw new DlcMapsRefusal(`${file.name} is not a map package.`);
      if (!('bytes' in got)) throw new DlcMapsRefusal(got.problem);
      found.set(got.pin, got.bytes);
    }
  }
  const missing = pins.filter((p) => !found.has(p)).map((p) => `${p.title} (${p.stem}.CDB)`);
  if (missing.length) throw new DlcMapsRefusal(`The three maps are added together: ${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} missing.`);
  const maps: DlcMap[] = [];
  for (const pin of pins) maps.push({ stem: pin.stem, path: `RUN/${pin.stem}.ZDB`, bytes: await cdbToZdb(found.get(pin)!, tools) });
  return maps;
}

/** The maps as the files of one `s2u-mod`. */
export function dlcModEntries(maps: readonly DlcMap[]): { path: string; bytes: Uint8Array }[] {
  const manifest = { format: MOD_FORMAT, formatVersion: MOD_FORMAT_VERSION, id: DLC_BUNDLE_ID, name: 'Downloadable maps', version: '1',
    author: 'Your own copy', description: 'After Hours, Liberation and Last Bastion, unpacked on this device from your own files.', target: MOD_GAME_TARGET,
    files: maps.map((m) => ({ path: m.path, file: `${m.stem}.ZDB` })) };
  return [{ path: 'mod.json', bytes: new TextEncoder().encode(JSON.stringify(manifest)) }, ...maps.map((m) => ({ path: `${m.stem}.ZDB`, bytes: m.bytes }))];
}

/** What a Mac adds beside each file of a zip or a foreign disk (`__MACOSX/`, `._<name>`): never the file itself. */
const isMacTwin = (name: string): boolean => /(^|\/)(__MACOSX\/|\._)/.test(name);
/** A disk image's name: what a drop is tried as when nothing else MODS reads is in it. */
export const isDiskImageName = (name: string): boolean => /\.(raw|img|hdd|bin)$/i.test(name) && !isMacTwin(name);
export const isDlcPackageName = (name: string): boolean => /\.cdb$/i.test(name) && !isMacTwin(name);
