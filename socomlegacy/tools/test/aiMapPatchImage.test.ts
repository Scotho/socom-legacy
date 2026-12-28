// @vitest-environment node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AI_MARKER_NUDGE_SCALE_READING, AI_TILE_ROW_FLOOR_READING, aiMapImageReady } from '@s2u/scene';
import {
  decodeCellDataBlock, decodeRectTable, MP11_RECT_SITE, MP81_RECT_SITE, MP82_BLOCK_SITES, MP82_RECT_SITES, R0004_SERVED_SHA256, renderFromImage,
  type WordReader,
} from '../aiMapPatchImageGen';
import { ElfImage } from '../elfImage';

/**
 * AI-MAP-R0004-LOAD-PATCH (LATER 2527; research 75 s12.7, s12.10): every table the AI-map patch decodes from the r0004
 * image, as `tools/aiMapPatchImageGen.ts` decodes them, and the one module it writes, `packages/scene/src/aiMapPatchImage.ts`
 * (the review's F4: one file a public export can replace with empty tables).
 * - The decoders, on words built here (no image needed).
 * - On the served r0004 image (`SOCOM_PC_ROOT/game/r0004/served/socom2_game_served.elf`, the image the r0004 export was
 *   made from; skipped without it -- a skip, never a pass): the committed module is the generator's output byte for byte,
 *   and the image words the patch's other constants name read as the scene package says.
 */

const BASE = 0x1000;

/** A reader over consecutive words from `BASE`; any other address throws, as `ElfImage` does off its segments. */
function reader(words: readonly number[]): WordReader {
  return {
    u32: (va: number): number => {
      const i = (va - BASE) / 4;
      if (!Number.isInteger(i) || i < 0 || i >= words.length) throw new RangeError(`0x${va.toString(16)} not in the block`);
      return words[i]! >>> 0;
    },
  };
}

/** A block's words as FUN_00515750 reads them: size, +4 tag, the two byte lengths, the row and cell counts, rows, cells. */
function blockWords(rows: readonly (readonly [number, number, number])[], cells: readonly number[],
  over: { tag?: number; rowCount?: number; cellCount?: number; size?: number; second?: number; rowsLen?: number } = {}): number[] {
  const rowsLen = over.rowsLen ?? rows.length * 12, cellsLen = cells.length * 8;
  return [
    over.size ?? 0x10 + rows.length * 12 + cellsLen, over.tag ?? 0, ((cellsLen << 16) | rowsLen) >>> 0,
    (((over.cellCount ?? cells.length) << 16) | (over.rowCount ?? rows.length)) >>> 0,
    ...rows.flatMap(([x0, x1, first]) => [((x1 << 16) | x0) >>> 0, first, 0x100]),
    ...cells.flatMap((w) => [w, over.second ?? 0xffffffff]),
  ];
}

/** Five shorts a record, packed two to a word little-endian, then the -1 terminator's short. */
function rectWords(records: readonly (readonly number[])[]): number[] {
  const shorts = [...records.flat(), -1, 0, 0, 0, 0, 0].map((s) => s & 0xffff);
  const words: number[] = [];
  for (let i = 0; i < shorts.length; i += 2) words.push(((shorts[i + 1] ?? 0) << 16 | shorts[i]!) >>> 0);
  return words;
}

describe('decodeCellDataBlock: a block as FUN_00515750 reads it (D4:L421461-421486)', () => {
  it('the +4 word, the row and cell counts at +0xc and +0xe, the rows from +0x10 (12 bytes each), then the cells\' first words', () => {
    const words = blockWords([[2, 2, 0], [1, 3, 0], [0, 1, 2]], [0x80000009, 0x8000000b, 0x80000001], { cellCount: 5 });
    expect(decodeCellDataBlock(reader(words), 3, BASE)).toEqual({
      map: 3, va: BASE, tag: 0, rowCount: 3, cellCount: 5, rows: [[2, 2, 0], [1, 3, 0], [0, 1, 2]],
      cells: [0x80000009, 0x8000000b, 0x80000001],
    });
  });
  it('refuses a cell whose second word is not 0xffffffff (the port carries the first word only)', () => {
    expect(() => decodeCellDataBlock(reader(blockWords([[0, 1, 0]], [0x80000001], { second: 0 })), 1, BASE)).toThrow(/second word/);
  });
  it('refuses a block whose size word is not its length, or whose row bytes are not whole rows', () => {
    expect(() => decodeCellDataBlock(reader(blockWords([[0, 1, 0]], [0x80000001], { size: 0x40 })), 1, BASE)).toThrow(/size/);
    expect(() => decodeCellDataBlock(reader(blockWords([[0, 1, 0]], [0x80000001], { rowsLen: 10 })), 1, BASE)).toThrow(/rows/);
  });
  it('the two sites mp82 hands over: sub-map 1 at 0x659ad0, sub-map 3 at 0x65aba0 (D4:L431959, 431977)', () => {
    expect(MP82_BLOCK_SITES).toEqual([{ map: 1, va: 0x659ad0 }, { map: 3, va: 0x65aba0 }]);
  });
});

describe('decodeRectTable: five signed shorts a record, up to the -1 terminator', () => {
  it('reads the records, signed, and stops at the record whose first short is -1', () => {
    // Records made up here: none of the image's is written in a test (AI-MAP-IMAGE-WITHHELD, research 75 s12.10).
    expect(decodeRectTable(reader(rectWords([[0, 300, 301, 302, 303], [2, -3, 4, 5, 6]])), BASE)).toEqual([[0, 300, 301, 302, 303], [2, -3, 4, 5, 6]]);
  });
  it('mp82\'s two tables: the soil-11 records at 0x64df70, the soil-9 records at 0x64dfc0', () => {
    expect(MP82_RECT_SITES).toEqual([{ name: 'MP82_SOIL11_RECTS_READING', va: 0x64df70 }, { name: 'MP82_SOIL9_RECTS_READING', va: 0x64dfc0 }]);
  });
  it('mp81\'s shade table: the records at 0x64e050, to the -1 terminator as mp82\'s (D4:L432252)', () => {
    expect(MP81_RECT_SITE).toEqual({ name: 'MP81_SHADE_RECTS_READING', va: 0x64e050 });
  });
  it('a table of a fixed count reads that many records, terminator or not: mp11\'s nine at 0x64df10, the first four soil 0 (D4:L431722-431752)', () => {
    expect(decodeRectTable(reader(rectWords([[0, 1, 2, 3, 4], [-1, 5, 6, 7, 8]])), BASE, 2)).toEqual([[0, 1, 2, 3, 4], [-1, 5, 6, 7, 8]]);
    expect(MP11_RECT_SITE).toEqual({ va: 0x64df10, count: 9, soil0: 4 });
  });
});

const ROOT = process.env['SOCOM_PC_ROOT'];
const ELF_PATH = ROOT ? resolve(ROOT, 'game', 'r0004', 'served', 'socom2_game_served.elf') : '';
const IMAGE = ELF_PATH && existsSync(ELF_PATH) ? new Uint8Array(readFileSync(ELF_PATH)) : null;
const MODULE = resolve(import.meta.dirname, '..', '..', 'packages', 'scene', 'src', 'aiMapPatchImage.ts');
/**
 * AI-MAP-IMAGE-WITHHELD (research 75 s12.10): the public edition's module is a hand-written stand-in with empty tables,
 * not the generator's output, so the byte-for-byte test is SKIPPED there, saying so -- a skip, never a pass.
 */
const TABLES = aiMapImageReady('mp82') && aiMapImageReady('mp11');

describe(`the served r0004 image${IMAGE ? '' : ' (SOCOM_PC_ROOT\'s r0004 image absent: skipped)'}`, () => {
  it.skipIf(!IMAGE)('is the image the r0004 export was made from (its sha256)', () => {
    expect(createHash('sha256').update(IMAGE!).digest('hex')).toBe(R0004_SERVED_SHA256);
  });
  it.skipIf(!IMAGE || !TABLES)('the committed module is the generator\'s output on it, byte for byte' + (TABLES ? '' : ' (the module\'s tables absent, as in the public edition: skipped)'), () => {
    expect(renderFromImage(new ElfImage(IMAGE!))).toBe(readFileSync(MODULE, 'utf8'));
  });
  it.skipIf(!IMAGE)('the rows\' clamp floors read 0; the nudge\'s length 0.75; the diagonal\'s word is 0 in the image (written at start-up)', () => {
    const elf = new ElfImage(IMAGE!);
    expect([0x64ded0, 0x64ded8, 0x64e150, 0x64e158].map((va) => elf.u32(va))).toEqual([0, 0, 0, 0].map(() => AI_TILE_ROW_FLOOR_READING));
    expect(elf.u32(0x65b090)).toBe(new Uint32Array(new Float32Array([AI_MARKER_NUDGE_SCALE_READING]).buffer)[0]);
    expect(elf.u32(0x65b090)).toBe(0x3f400000);
    expect(elf.u32(0x659638)).toBe(0);
  });
});
