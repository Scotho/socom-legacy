import { Reader } from './bytes';
import { ZDB_HEAD } from './zdb';

/**
 * The `.CDB` map package r0004 reads its downloadable maps from (reading, pending review: r0004 `FUN_003c8c80` opens it,
 * `FUN_003c7aa0` inflates a member and compares its SHA-1; the layout measured on the three packages). It is the disc's
 * `.ZDB` (`./zdb`) with a longer table entry: word 0 is 0x110, the count at +0x98, the entry size 0x70 at +0x9C, the
 * table at +0xA0; an entry holds the path (+4), offset (+0x44), size (+0x48), packed size (+0x4C), flags (+0x54, bit 0
 * zlib) and the SHA-1 of the packed bytes (+0x58). A 64-byte signature follows the last member; it is counted here and
 * not checked (research 367 section 7). The header's record at
 * +0x14 gives the map's number (+0x16), type (+0x1A) and title (+0x1B).
 */
export interface CdbEntry { name: string; offset: number; size: number; packed: number; zlib: boolean; sha1: Uint8Array }
export interface CdbPackage { level: number; type: number; title: string; entries: CdbEntry[]; /** The package's length, signature included. */ length: number }
/** The host's own inflate (zlib; null for bytes that do not inflate to `size`) and SHA-1: this module names no platform. */
export interface CdbTools { inflate(data: Uint8Array, size: number): Promise<Uint8Array | null>; sha1(data: Uint8Array): Promise<Uint8Array> }

const MAGIC = 0x110, ENTRY = 0x70, COUNT_AT = 0x98, ENTRY_SIZE_AT = 0x9c, SIGNATURE = 64;
const ZDB_MAGIC = 0xfc, ZDB_ENTRY = 0x5c, SECTOR = 2048;
/** Our own bound on a table, far over the 70 members the largest package has. */
const MAX_ENTRIES = 1024;

/** How far the table runs, from a package's first `ZDB_HEAD` bytes; null when they are not a package's header. */
export function cdbTableEnd(head: Uint8Array): number | null {
  if (head.byteLength < ZDB_HEAD) return null;
  const r = new Reader(head), count = r.u32(COUNT_AT);
  return r.u32(0) === MAGIC && r.u32(ENTRY_SIZE_AT) === ENTRY && count > 0 && count <= MAX_ENTRIES ? ZDB_HEAD + count * ENTRY : null;
}

/** The map number a package's header gives. */
export const cdbLevel = (head: Uint8Array): number => head[0x16]!;

/**
 * The mission record in a package's header, kept by `cdbToZdb`; null for a disc archive, whose header has none. The
 * original copies its 0x27 bytes from +0x14 and adds a mission from them: the number at +2, multiplayer at +5, the type
 * at +6 (`FUN_002c91a0` D:L168736-168759). [reading, pending review; research 367 section 8]
 */
export function headerMission(bytes: Uint8Array): { number: number; type: number } | null {
  if (bytes.byteLength < ZDB_HEAD || new Reader(bytes).u16(0x14) !== 0x27 || bytes[0x19] === 0) return null;
  return { number: cdbLevel(bytes), type: bytes[0x1a]! };
}

/** The header and table; `bytes` need reach only to the table's end. */
export function parseCdb(bytes: Uint8Array): CdbPackage {
  const tableEnd = cdbTableEnd(bytes);
  if (tableEnd === null) throw new Error('not a map package');
  if (bytes.byteLength < tableEnd) throw new Error('the package is cut short');
  const r = new Reader(bytes), entries: CdbEntry[] = [];
  let end = tableEnd;
  for (let o = ZDB_HEAD; o < tableEnd; o += ENTRY) {
    const e = { name: r.cstr(o + 4, 64), offset: r.u32(o + 0x44), size: r.u32(o + 0x48), packed: r.u32(o + 0x4c),
      zlib: (r.u32(o + 0x54) & 1) !== 0, sha1: bytes.slice(o + 0x58, o + 0x6c) };
    if (r.u32(o) !== ENTRY || e.offset < tableEnd) throw new Error(`the package's entry ${e.name} is outside its data`);
    end = Math.max(end, e.offset + e.packed);
    entries.push(e);
  }
  return { level: cdbLevel(bytes), type: bytes[0x1a]!, title: r.cstr(0x1b, 0x20), entries, length: end + SIGNATURE };
}

const packedOf = (bytes: Uint8Array, e: CdbEntry): Uint8Array => bytes.subarray(e.offset, e.offset + e.packed);

/** The first member whose packed bytes do not have their SHA-1, or null when all do. */
export async function checkCdbMembers(bytes: Uint8Array, cdb: CdbPackage, tools: Pick<CdbTools, 'sha1'>): Promise<string | null> {
  for (const e of cdb.entries) {
    const hash = await tools.sha1(packedOf(bytes, e));
    if (e.offset + e.packed > bytes.byteLength || hash.length !== 20 || hash.some((b, i) => b !== e.sha1[i])) return e.name;
  }
  return null;
}

/** The package as the disc's own archive (`parseZdb` reads it): the same members, inflated, each on a sector. */
export async function cdbToZdb(bytes: Uint8Array, tools: Pick<CdbTools, 'inflate'>): Promise<Uint8Array> {
  const { entries } = parseCdb(bytes);
  const align = (n: number): number => Math.ceil(n / SECTOR) * SECTOR;
  const offsets: number[] = [];
  let end = align(ZDB_HEAD + entries.length * ZDB_ENTRY);
  for (const e of entries) { offsets.push(end); end = align(end + e.size); }
  const out = new Uint8Array(end), view = new DataView(out.buffer);
  out.set(bytes.subarray(0, ZDB_HEAD));
  view.setUint32(0, ZDB_MAGIC, true);
  view.setUint32(ENTRY_SIZE_AT, ZDB_ENTRY, true);
  for (const [i, e] of entries.entries()) {
    const member = e.zlib ? await tools.inflate(packedOf(bytes, e), e.size) : packedOf(bytes, e);
    if (!member || member.byteLength !== e.size) throw new Error(`${e.name} does not unpack to its size`);
    const o = ZDB_HEAD + i * ZDB_ENTRY;
    view.setUint32(o, ZDB_ENTRY, true);
    out.set(bytes.subarray(ZDB_HEAD + i * ENTRY + 4, ZDB_HEAD + i * ENTRY + 0x44), o + 4);
    view.setUint32(o + 0x44, offsets[i]!, true);
    view.setUint32(o + 0x48, e.size, true);
    out.set(member, offsets[i]!);
  }
  return out;
}
