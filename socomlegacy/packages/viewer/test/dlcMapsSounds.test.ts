import { existsSync, openAsBlob, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { cdbToZdb, DLC_MAP_PINS, type AssetSource, type RdrNode } from '@s2u/archive';
import { inflateSync } from 'node:zlib';
import { buildCdb } from '../../archive/test/cdbPackage';
import { buildZar, cat, u32 } from '../../scene/test/syntheticZar';
import { GameplayAudioSource } from '../../../tools/gameplayAudioSource';
import { readDlcMaps } from '../src/mods/dlcMaps';
import { mapBankFiles, SOUND_BANKS_PATH, SOUND_GLOBAL_BANKS, soundFromDisc, soundMapOf } from '../src/soundData';

/**
 * The map whose sounds a map loads (research 367 section 9): its mission script's `LoadSoundsForMission`, else its own
 * (`FUN_003418d0`; `FUN_00344450`, `FUN_00344910`). Made-up scripts; then the owner's packages over the disc, both read
 * where they are and skipped without them.
 */
describe('the map a mission script takes its sounds from', () => {
  it('is the one it names, as the banks are named', () => {
    expect(soundMapOf(['LoadSoundsForMission', ['mp72'], 'elevation', []] as RdrNode, 'MP74')).toBe('MP72');
  });
  it('is its own without the line, without a script, or with a name that is no map', () => {
    expect(soundMapOf(['elevation', []] as RdrNode, 'MP74')).toBe('MP74');
    expect(soundMapOf(null, 'MP74')).toBe('MP74');
    expect(soundMapOf(['LoadSoundsForMission', []] as RdrNode, 'MP74')).toBe('MP74');
    expect(soundMapOf(['LoadSoundsForMission', ['../x']] as RdrNode, 'MP74')).toBe('MP74');
  });
});

/** A compiled script holding `key (value)`, or nothing: a root list of a string and a list of one string (research 36 s6). */
function script(key?: string, value?: string): Uint8Array {
  const text = key === undefined ? '\0' : `${key}\0${value}\0`;
  const table = new Uint8Array(Math.ceil((12 + text.length) / 16) * 16 - 12);
  for (let i = 0; i < text.length; i++) table[i] = text.charCodeAt(i);
  const node = (type: number, length: number, at: number): Uint8Array => u32(type | (length << 16), at);
  const nodes = key === undefined ? [node(4, 0, 8)] : [node(4, 2, 8), node(3, 0, 0), node(4, 1, 24), node(3, 0, key.length + 1)];
  return cat(u32(1, table.length, 12 + table.length), table, ...nodes);
}

/** The wiring without the owner's packages: a made-up map over a made-up bank store that holds two maps' banks. */
describe("a made-up map's banks", () => {
  const banks = async (mission: Uint8Array): Promise<string[]> => {
    const map = await cdbToZdb(buildCdb({ level: 74, type: 3, title: 'MADE UP', members: { 'RUN\\MP\\MP74\\READERM.ZAR': buildZar([{ name: 'mission.rdr', data: mission }]) } }),
      { inflate: async (data) => new Uint8Array(inflateSync(data)) });
    const store = buildZar(['MP72', 'MP74'].flatMap(mapBankFiles).map((name) => ({ name, data: new Uint8Array(16).fill(1) })));
    const files = new Map([['RUN/MP74.ZDB', map], [SOUND_BANKS_PATH, store]]);
    const source: AssetSource = { list: async () => [...files.keys()], read: async (p) => { const b = files.get(p); if (!b) throw new Error(`no ${p}`); return b; } };
    return (await soundFromDisc(source, 'RUN/MP74.ZDB', 'MP74')).banks.map((b) => b.file);
  };
  it('are those of the map its script names', async () => {
    expect(await banks(script('LoadSoundsForMission', 'MP72'))).toEqual(mapBankFiles('MP72'));
  });
  it('are its own when its script names none', async () => {
    expect(await banks(script())).toEqual(mapBankFiles('MP74'));
  });
});

const root = process.env.SOCOM_PC_ROOT, disc = process.env.SOCOM_DISC;
const IMAGE = process.env.S2U_DLC_IMAGE ?? (root ? resolve(root, '../socom2-dlc-hdd/image/SOCOM II HDD.raw') : '');
describe.skipIf(!disc || !existsSync(disc) || IMAGE === '' || !existsSync(IMAGE))('the three packages over the disc', () => {
  let maps: Awaited<ReturnType<typeof readDlcMaps>>;
  beforeAll(async () => {
    const blob = await openAsBlob(IMAGE);
    maps = await readDlcMaps({ image: { name: 'image', size: statSync(IMAGE).size,
      read: async (at, length) => new Uint8Array(await blob.slice(at, at + length).arrayBuffer()) } }, { pins: DLC_MAP_PINS });
  }, 120_000);

  for (const [stem, donor, music] of [['MP63', 'MP52', 'MUS_MP_SEAL_WIN_KOR'], ['MP74', 'MP72', 'MUS_MP_SEAL_WIN_ALG'], ['MP54', 'MP53', 'MUS_MP_SEAL_WIN_ALB']] as const) {
    it(`${stem} loads ${donor}'s banks and streams`, async () => {
      const map = maps.find((m) => m.stem === stem)!;
      class Over extends GameplayAudioSource {
        override async size(p: string): Promise<number> { return p === map.path ? map.bytes.length : super.size(p); }
        override async read(p: string): Promise<Uint8Array> { return p === map.path ? map.bytes : super.read(p); }
        override async readRange(p: string, at: number, n: number): Promise<Uint8Array> { return p === map.path ? map.bytes.slice(at, at + n) : super.readRange(p, at, n); }
      }
      const d = await soundFromDisc(new Over(disc!), map.path, stem);
      expect(d.archive).toBe(stem);
      const own = d.banks.filter((b) => !b.only && !SOUND_GLOBAL_BANKS.includes(b.file)).map((b) => b.file);
      expect(own.length).toBeGreaterThan(0);
      for (const file of own) expect(file.startsWith(`${donor}_`), file).toBe(true);
      expect(d.missing.filter((m) => m.includes(`the blocks ${stem} loads`))).toEqual([]);
      for (const cue of ['^PH_0014', music]) expect(d.streams!.some((x) => x.name === cue && x.sound.left.length > 0), cue).toBe(true);
    }, 60_000);
  }
});
