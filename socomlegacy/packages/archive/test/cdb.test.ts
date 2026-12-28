import { describe, expect, it } from 'vitest';
import { cdbToZdb, checkCdbMembers, parseCdb, type CdbTools } from '../src/cdb';
import { DLC_MAP_PINS } from '../src/dlcMaps';
import { mapRow } from '../src/mapNames';
import { parseZdb, zdbMember } from '../src/zdb';
import { ascii, buildCdb } from './cdbPackage';
import { nodeCdbTools } from './cdbTools';

/** The `.CDB` reader over a made-up package (`./cdbPackage`): the table, the members' SHA-1s, and the disc's own form out. */
const tools: CdbTools = nodeCdbTools;
const members = { 'RUN\\MP\\MP63\\READERM.ZAR': ascii('reader'), 'RUN\\COMMON\\EMPTY.ZED': new Uint8Array(0), 'RUN\\MP\\MP63\\MP63.ZED': new Uint8Array(5000).fill(7) };
const made = (): Uint8Array => buildCdb({ level: 63, type: 5, title: 'AFTER HOURS', members });

describe('the .CDB map package', () => {
  it('reads the header\'s record and the table', () => {
    const bytes = made(), cdb = parseCdb(bytes);
    expect(cdb).toMatchObject({ level: 63, type: 5, title: 'AFTER HOURS', length: bytes.length });
    expect(cdb.entries.map((e) => [e.name, e.size])).toEqual(Object.entries(members).map(([name, b]) => [name, b.length]));
  });

  it('unpacks to an archive the disc\'s reader takes, every member byte for byte on a sector', async () => {
    const zdb = await cdbToZdb(made(), tools), toc = parseZdb(zdb);
    expect(toc.map((e) => e.name)).toEqual(Object.keys(members));
    expect(toc.every((e) => e.offset % 2048 === 0)).toBe(true);
    for (const [name, bytes] of Object.entries(members)) expect(Buffer.from(zdbMember(zdb, toc, name)).equals(Buffer.from(bytes))).toBe(true);
  });

  it('names the member whose bytes were damaged', async () => {
    const bytes = made(), cdb = parseCdb(bytes);
    expect(await checkCdbMembers(bytes, cdb, tools)).toBeNull();
    bytes[cdb.entries[2]!.offset + 3]! ^= 0xff;
    expect(await checkCdbMembers(bytes, cdb, tools)).toBe('RUN\\MP\\MP63\\MP63.ZED');
  });

  it('refuses a disc archive, a cut table, and a member outside the package', () => {
    expect(() => parseCdb(new Uint8Array(0x200))).toThrow(/not a map package/);
    expect(() => parseCdb(made().subarray(0, 0x120))).toThrow(/cut short/);
    const count = made(); new DataView(count.buffer).setUint32(0x98, 0xffffffff, true);
    expect(() => parseCdb(count)).toThrow(/not a map package/);
    const inside = made(); new DataView(inside.buffer).setUint32(0xa0 + 0x44, 0x10, true);
    expect(() => parseCdb(inside)).toThrow(/outside/);
  });

  it('pins the three packages under the map table\'s own rows', () => {
    expect(DLC_MAP_PINS.map((p) => p.stem)).toEqual(['MP63', 'MP74', 'MP54']);
    for (const pin of DLC_MAP_PINS) {
      expect(mapRow(pin.stem)).toMatchObject({ level: pin.level, title: pin.title, source: 'hdd' });
      expect(pin.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});
