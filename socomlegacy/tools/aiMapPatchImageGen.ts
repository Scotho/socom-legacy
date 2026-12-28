/**
 * AI-MAP-R0004-LOAD-PATCH (LATER 2527; research 75 s12.7, s12.10): generates `packages/scene/src/aiMapPatchImage.ts`, EVERY
 * table the AI-map patch decodes from the r0004 image, in one module (the review's F4: the public export replaces that
 * one file with empty tables -- its overlay, AI-MAP-IMAGE-WITHHELD, research 75 s12.10 -- and the branches needing them
 * are then held, scene `aiMapPatch.ts` `aiMapImageReady`).
 * Decoded from the served r0004 image -- the image the r0004 export was made from (its sha256, `R0004_SERVED_SHA256`, as
 * the export's PROVENANCE records it) -- through `ElfImage`, the repository's ELF mapper. The module is committed; this is
 * how it was made, and re-running it on the same image reproduces it byte for byte (`tools/test/aiMapPatchImage.test.ts`
 * holds that wherever the image is present).
 *
 *   npx tsx tools/aiMapPatchImageGen.ts <socom2_game_served.elf> [out.ts]
 *
 * mp82's two cell-data blocks, as `FUN_00515750` reads one (D4:L421461-421486): +4 a word that must be 0; +8 the row
 * table's length in bytes (u16); +0xa the cells' length in bytes (u16); +0xc the row count it is for (u16); +0xe its cell
 * count (u16); from +0x10 the row table, 12 bytes a row as the file's row record (u16 x0, u16 x1, u32 first, a word the
 * port reads from no file: research 75 s4), then the cells, 8 bytes each as the file's (u32 word, u32 -1). The word at +0
 * is not read by `FUN_00515750`; it is each block's whole length, which this checks, as it checks every cell's second
 * word is 0xffffffff (the port's cells carry the first word only).
 *
 * mp82's two rectangle tables (0x64df70, 0x64dfc0): records of five signed shorts `[sub-map, xa, za, xb, zb]`, 10 bytes
 * each, ended by a record whose first short is -1 (the branch's loops stop there, D4:L432039-432062, D4:L432135-432161).
 * mp81's shade table (0x64e050, D4:L432252): the same records and the same terminator; sixteen (LATER 2575: it stood
 * inline in scene `aiMapPatch.ts`, as the Shadow machine decoded it, until it was re-read here).
 * Decoded numbers only.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ElfImage } from './elfImage';

/** The served r0004 image's sha256 (the r0004 export's PROVENANCE: the image it was made from). */
export const R0004_SERVED_SHA256 = 'ce5e7717444dfffb4abb5ef2695d9af7d7ef0f814aa744bbe1ae182ee3d200ec';

/** Where mp82's branch hands a block over: the list's second sub-map and its fourth (D4:L431943-431978). */
export const MP82_BLOCK_SITES: readonly { readonly map: number; readonly va: number }[] = [{ map: 1, va: 0x659ad0 }, { map: 3, va: 0x65aba0 }];

/**
 * mp11's nine records (0x64df10): a fixed count, the 90 bytes the branch copies to the stack (D4:L431722-431743), no
 * terminator; the branch tiles the first four soil 0 and the last five soil 1 (D4:L431744-431752).
 */
export const MP11_RECT_SITE = { va: 0x64df10, count: 9, soil0: 4 } as const;

/** mp82's rectangle tables: the soil-11 records (D4:L432039-432062) and the soil-9 records (D4:L432135-432161). */
export const MP82_RECT_SITES: readonly { readonly name: string; readonly va: number }[] = [
  { name: 'MP82_SOIL11_RECTS_READING', va: 0x64df70 }, { name: 'MP82_SOIL9_RECTS_READING', va: 0x64dfc0 },
];

/** mp81's shade records (D4:L432251-432281, tiled shade 1 with flag 0x10 at D4:L432349), ended by a -1 record as mp82's. */
export const MP81_RECT_SITE = { name: 'MP81_SHADE_RECTS_READING', va: 0x64e050 } as const;

/** Anything that reads a little-endian word by virtual address (`ElfImage`). */
export interface WordReader { u32(va: number): number }

/** A decoded block: the scene package's `AiCellDataBlock`. */
export interface DecodedBlock {
  map: number; va: number; tag: number; rowCount: number; cellCount: number;
  rows: [number, number, number][]; cells: number[];
}

/** A decoded rectangle record: the scene package's `AiPatchRect`. */
export type DecodedRect = [number, number, number, number, number];

/** The u16 at `va` (little-endian: the low half of the word at an address with bit 1 clear). */
const u16 = (read: WordReader, va: number): number => (read.u32(va & ~3) >>> ((va & 2) * 8)) & 0xffff;
const s16 = (read: WordReader, va: number): number => (u16(read, va) << 16) >> 16;

/** One block, decoded and checked; throws on a length that is not whole rows or cells, or on what the port cannot carry. */
export function decodeCellDataBlock(read: WordReader, map: number, va: number): DecodedBlock {
  const size = read.u32(va), tag = read.u32(va + 4);
  const rowsLen = u16(read, va + 8), cellsLen = u16(read, va + 0xa), rowCount = u16(read, va + 0xc), cellCount = u16(read, va + 0xe);
  const at = `block 0x${va.toString(16)}`;
  if (rowsLen % 12 !== 0) throw new Error(`${at}: ${rowsLen} bytes of rows is not whole rows of 12`);
  if (cellsLen % 8 !== 0) throw new Error(`${at}: ${cellsLen} bytes of cells is not whole cells of 8`);
  if (size !== 0x10 + rowsLen + cellsLen) throw new Error(`${at}: its size word ${size} is not 16 + ${rowsLen} + ${cellsLen}`);
  const rows: [number, number, number][] = [];
  for (let o = va + 0x10; o < va + 0x10 + rowsLen; o += 12) {
    const span = read.u32(o);
    rows.push([span & 0xffff, span >>> 16, read.u32(o + 4)]);
  }
  const cells: number[] = [];
  for (let o = va + 0x10 + rowsLen; o < va + 0x10 + rowsLen + cellsLen; o += 8) {
    if (read.u32(o + 4) !== 0xffffffff) throw new Error(`${at}: the cell at 0x${o.toString(16)} has a second word not 0xffffffff`);
    cells.push(read.u32(o));
  }
  return { map, va, tag, rowCount, cellCount, rows, cells };
}

/**
 * A table of rectangle records: `count` of them, or (no count) up to the -1 terminator; throws past 64 records (no table
 * of the patch is longer).
 */
export function decodeRectTable(read: WordReader, va: number, count?: number): DecodedRect[] {
  const out: DecodedRect[] = [];
  for (let at = va; ; at += 10) {
    if (count === undefined ? s16(read, at) === -1 : out.length === count) return out;
    if (out.length >= 64) throw new Error(`rectangles 0x${va.toString(16)}: no -1 terminator within 64 records`);
    out.push([s16(read, at), s16(read, at + 2), s16(read, at + 4), s16(read, at + 6), s16(read, at + 8)]);
  }
}

const hex = (n: number): string => `0x${(n >>> 0).toString(16).padStart(8, '0')}`;

/** Lines of `items`, `per` to a line, each line indented by `pad`. */
function wrap(items: readonly string[], per: number, pad: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < items.length; i += per) out.push(`${pad}${items.slice(i, i + per).join(', ')},`);
  return out;
}

/** The scene package's image-table module: mp82's blocks and rectangle tables, mp11's records. */
export function renderImageModule(blocks: readonly DecodedBlock[], rects: readonly { name: string; va: number; records: readonly DecodedRect[] }[],
  mp11: readonly DecodedRect[]): string {
  const lines = [
    '// GENERATED by socomlegacy/tools/aiMapPatchImageGen.ts from the served r0004 image -- do not edit by hand.',
    '/**',
    ' * Every table the AI-map patch decodes from the r0004 image (AI-MAP-R0004-LOAD-PATCH, LATER 2527; research 75 s12.7,',
    ` * s12.10), in one module: decoded from the served r0004 image (sha256 ${R0004_SERVED_SHA256.slice(0, 16)}..., the image the r0004`,
    ' * export was made from) through the repository\'s ELF mapper (`tools/elfImage.ts`). The public export replaces this file',
    ' * with the same names bound to empty tables (its overlay; AI-MAP-IMAGE-WITHHELD, research 75 s12.10): the branches that',
    ' * need them are then held (scene `aiMapPatch.ts`, `aiMapImageReady`). Decoded by the AI-map lane, NOT re-read by a',
    ' * reviewer: readings, pending review.',
    ' */',
    "import type { AiCellDataBlock, AiPatchRect } from './aiMapPatch';",
    '',
    '/**',
    ' * [reading] MP82\'s two cell-data blocks: what r0004\'s `FUN_005294b0` hands `FUN_00515750` for the set\'s sub-maps 1 and 3',
    ' * (D4:L431959, D4:L431977). Each row is the file\'s row record\'s `[x0, x1, first]`; each cell the first word of its 8 (the',
    ' * second is 0xffffffff on every cell, checked).',
    ' */',
    'export const MP82_CELL_DATA_BLOCKS_READING: readonly AiCellDataBlock[] = [',
  ];
  for (const b of blocks) {
    lines.push('  {');
    lines.push(`    map: ${b.map}, va: 0x${b.va.toString(16)}, tag: ${b.tag}, rowCount: ${b.rowCount}, cellCount: ${b.cellCount},`);
    lines.push('    rows: [');
    lines.push(...wrap(b.rows.map(([x0, x1, first]) => `[${x0}, ${x1}, ${first}]`), 8, '      '));
    lines.push('    ],');
    lines.push('    cells: [');
    lines.push(...wrap(b.cells.map(hex), 8, '      '));
    lines.push('    ],');
    lines.push('  },');
  }
  lines.push('];');
  const what: Record<string, string> = {
    MP82_SOIL11_RECTS_READING: 'MP82\'s soil-11 records, tiled with flag 4 (D4:L432039-432062, D4:L432127)',
    MP82_SOIL9_RECTS_READING: 'MP82\'s soil-9 records, tiled with flag 4 (D4:L432135-432161, D4:L432226)',
    MP81_SHADE_RECTS_READING: 'MP81\'s shade records, tiled shade 1 with flag 0x10 (D4:L432251-432281, D4:L432349)',
  };
  for (const t of rects) {
    lines.push('');
    lines.push(`/** [reading] ${what[t.name] ?? t.name}: the image's table at 0x${t.va.toString(16)}, ${t.records.length} records and a -1 terminator. */`);
    lines.push(`export const ${t.name}: readonly AiPatchRect[] = [`);
    lines.push(...wrap(t.records.map((r) => `[${r.join(', ')}]`), 6, '  '));
    lines.push('];');
  }
  lines.push('');
  lines.push(`/**`);
  lines.push(` * [reading] MP11's nine records, each tiled by \`FUN_0052b750\` with flag 5 (D4:L431744-431752): the image's table at`);
  lines.push(` * 0x${MP11_RECT_SITE.va.toString(16)}, the 90 bytes the branch copies (D4:L431722-431743); the first four soil 0, the last five soil 1.`);
  lines.push(` */`);
  lines.push('export const MP11_SOIL_RECTS_READING: { readonly soil0: readonly AiPatchRect[]; readonly soil1: readonly AiPatchRect[] } = {');
  lines.push(`  soil0: [${mp11.slice(0, MP11_RECT_SITE.soil0).map((r) => `[${r.join(', ')}]`).join(', ')}],`);
  lines.push(`  soil1: [${mp11.slice(MP11_RECT_SITE.soil0).map((r) => `[${r.join(', ')}]`).join(', ')}],`);
  lines.push('};');
  lines.push('');
  return lines.join('\n');
}

/** The module's text from an image (the blocks and the tables at their sites). */
export function renderFromImage(read: WordReader): string {
  return renderImageModule(
    MP82_BLOCK_SITES.map(({ map, va }) => decodeCellDataBlock(read, map, va)),
    [...MP82_RECT_SITES, MP81_RECT_SITE].map(({ name, va }) => ({ name, va, records: decodeRectTable(read, va) })),
    decodeRectTable(read, MP11_RECT_SITE.va, MP11_RECT_SITE.count),
  );
}

function main(): void {
  const [input, out = resolve(import.meta.dirname, '..', 'packages', 'scene', 'src', 'aiMapPatchImage.ts')] = process.argv.slice(2);
  if (!input) throw new Error('usage: aiMapPatchImageGen.ts <socom2_game_served.elf> [out.ts]');
  const bytes = new Uint8Array(readFileSync(input));
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (sha !== R0004_SERVED_SHA256) throw new Error(`${input}: sha256 ${sha}, not the served r0004 image the export was made from`);
  writeFileSync(out, renderFromImage(new ElfImage(bytes)));
  process.stdout.write(`wrote ${out}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
