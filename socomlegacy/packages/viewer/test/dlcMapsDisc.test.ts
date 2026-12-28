import { existsSync, openAsBlob, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DLC_MAP_PINS, mapName, type AssetSource } from '@s2u/archive';
import { readDlcMaps } from '../src/mods/dlcMaps';

/**
 * The downloadable maps' reader over a developer's own copy of the disk image, read where it is and never written:
 * `S2U_DLC_IMAGE`, else the folder beside `SOCOM_PC_ROOT`. Skipped without it (a gate box has none).
 */
const root = process.env.SOCOM_PC_ROOT;
const IMAGE = process.env.S2U_DLC_IMAGE ?? (root ? resolve(root, '../socom2-dlc-hdd/image/SOCOM II HDD.raw') : '');
const have = IMAGE !== '' && existsSync(IMAGE);

describe.skipIf(!have)('the three packages in a real image', () => {
  const NAMES = { MP63: 'AFTER HOURS', MP74: 'LIBERATION', MP54: 'LAST BASTION' } as Record<string, string>;
  for (const known of [true, false]) {
    it(known ? 'at their known places' : 'found by their headers alone', async () => {
      const blob = await openAsBlob(IMAGE), pins = DLC_MAP_PINS.map((p) => (known ? p : { ...p, imageAt: undefined }));
      let read = 0;
      const maps = await readDlcMaps({ image: { name: 'image', size: statSync(IMAGE).size,
        read: async (at, length) => { read += length; return new Uint8Array(await blob.slice(at, at + length).arrayBuffer()); } } }, { pins });
      expect(maps.map((m) => m.stem)).toEqual(['MP63', 'MP74', 'MP54']);
      if (known) expect(read).toBeLessThan(16 * 1024 * 1024);
      for (const m of maps) {
        const source: AssetSource = { list: async () => [m.path], read: async () => m.bytes };
        expect(await mapName(source, m.path)).toBe(NAMES[m.stem]);
      }
    }, 300_000);
  }
});
