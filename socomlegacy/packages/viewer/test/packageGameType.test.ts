import { existsSync, openSync, readFileSync, readSync, closeSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cdbToZdb, DLC_MAP_PINS, headerMission, mapRow, parseCdb } from '@s2u/archive';
import { buildCdb } from '../../archive/test/cdbPackage';
import { nodeCdbTools } from '../../archive/test/cdbTools';
import { mapGameType } from '../src/loadout';

/**
 * A downloadable map's mode (research 367 section 8): the original keeps a map's row of the disc's mission list, and
 * adds one from the package's header record for a map the list lacks (`FUN_002c91a0` D:L168716-168789). Made-up
 * packages; the owner's copies and the disc's archives where a developer has them.
 */
const unpacked = (level: number, type: number): Promise<Uint8Array> => cdbToZdb(buildCdb({ level, type, title: 'MADE UP', members: { 'RUN\\A.ZED': new Uint8Array(8) } }), nodeCdbTools);

describe('a map\'s game type from its own package', () => {
  it('reads each mode of the header\'s record, with no mission list to name the map', async () => {
    for (const type of [1, 2, 3, 4, 5] as const) expect(mapGameType(null, 'MP74', await unpacked(74, type))).toBe(type);
  });

  it('answers nothing for a disc archive, another map\'s record, a campaign record or a type the game lacks', async () => {
    expect(mapGameType(null, 'MP2', new Uint8Array(0x200))).toBeUndefined();
    expect(mapGameType(null, 'MP2', new Uint8Array(0x10))).toBeUndefined();
    expect(mapGameType(null, 'MP54', await unpacked(74, 3))).toBeUndefined();
    const campaign = await unpacked(74, 3); campaign[0x19] = 0;
    expect(mapGameType(null, 'MP74', campaign)).toBeUndefined();
    expect(mapGameType(null, 'MP74', await unpacked(74, 9))).toBeUndefined();
  });
});

const root = process.env.SOCOM_PC_ROOT;
const IMAGE = process.env.S2U_DLC_IMAGE ?? (root ? resolve(root, '../socom2-dlc-hdd/image/SOCOM II HDD.raw') : '');
describe.skipIf(!IMAGE || !existsSync(IMAGE))('the three packages', () => {
  it('name the modes the map table holds', () => {
    const fd = openSync(IMAGE, 'r');
    try {
      for (const pin of DLC_MAP_PINS) {
        const bytes = new Uint8Array(0x4000);
        readSync(fd, bytes, 0, bytes.length, pin.imageAt!);
        expect({ level: parseCdb(bytes).level, type: parseCdb(bytes).type }, pin.stem).toEqual({ level: mapRow(pin.stem)!.level, type: mapRow(pin.stem)!.type });
      }
    } finally { closeSync(fd); }
  });
});

const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC, 'RUN') : '';
describe.skipIf(!DISC || !existsSync(DISC))('the disc\'s archives', () => {
  it('carry no such record, so their modes stay the mission list\'s', () => {
    const names = readdirSync(DISC).filter((n) => /^MP\d+\.ZDB$/i.test(n));
    expect(names.length).toBe(22);
    for (const name of names) {
      const fd = openSync(resolve(DISC, name), 'r'), head = new Uint8Array(0xa0);
      try { readSync(fd, head, 0, head.length, 0); } finally { closeSync(fd); }
      expect(headerMission(head), name).toBeNull();
    }
  });
});

it('the map load asks the list first and the package second', () => {
  expect(readFileSync(resolve(import.meta.dirname, '../src/loadMap.ts'), 'utf8')).toMatch(/const gameType = mapGameType\(kitSource, stem, bytes\)/);
});
