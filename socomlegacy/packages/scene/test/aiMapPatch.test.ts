import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { aiCellIndex, type AiMaps, type AiRow, type AiSpawnRecord, type AiSubMap } from '../src/aimaps';
import {
  AI_MAP_BRANCHES, AI_MAP_PATCH_NAMES, AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER, aiMapPatchOf, aiMapSetCellHeight, aiMapTile,
  aiMapSetCellName, applyAiMapLoadPatch, AI_HEIGHT_SCALE_READING, aiMapApplyCellDataPatch, aiMapCellAcross,
  aiMapsRebuildOverlapFlags, AI_CELL_CONSTRUCTED_WORD_READING, AI_MARKER_DIAGONAL_READING, AI_MARKER_NUDGE_SCALE_READING,
  AI_TILE_ROW_FLOOR_READING, MP82_CELL_DATA_BLOCKS_READING, type AiCellDataBlock, aiSpawnKeyLess, aiMapSortSpawns,
  AI_MAP_SORT_COUNTER_READING, AI_MAP_IMAGE_TABLES, aiMapImageReady, type AiMapImageTables, AI_MAP_GRAPH_REBUILT_BY,
  aiMapGraphFromFile,
} from '../src/aiMapPatch';

/**
 * AI-MAP-R0004-LOAD-PATCH (LATER 2527; research 75 section 12): r0004's load-time AI-map patch, `FUN_005294b0`
 * (D4:L431523-432365), on small hand-made AI maps (no disc). Each branch: the cells and fields it changes, and that
 * nothing else changes. The image's tables are pinned here by their digests, not written out (`IMAGE_TABLE_DIGESTS`;
 * research 75 s12.3 lists them in the private repository only).
 */

const f = Math.fround;

/**
 * AI-MAP-IMAGE-WITHHELD (research 75 s12.10): whether this tree holds the tables the patch decodes from the r0004 image
 * (`aiMapPatchImage.ts`). The private repository does, and there every test here runs. The public edition binds them
 * empty (the export's overlay): there each test that needs a table is SKIPPED and its name says why -- a skip, never a
 * pass. That the private module is whole is held outside vitest (`workflow/tests/test_public_export_ai_map_image.py`),
 * so a skip here is never the private tree's tables gone missing unseen. No record of a table is written in this file
 * (H537 (b): none is published): what a test expects of a branch it works out from the module's own table, and the
 * tables' numbers are held by their digests (`IMAGE_TABLE_DIGESTS`, below).
 */
const HAS = { mp82: aiMapImageReady('mp82'), mp11: aiMapImageReady('mp11'), mp81: aiMapImageReady('mp81') };
const absent = (...ids: ('mp82' | 'mp11' | 'mp81')[]): string => (ids.every((id) => HAS[id]) ? '' : ' (the r0004 image\'s tables absent, as in the public edition: skipped)');

/** A stored-cell word that varies by cell: soil from a cycle that holds 1 and 11, a shade, a height and the high bit. */
const wordAt = (map: number, x: number, z: number): number =>
  (0x80000000 | [1, 2, 11, 1, 5, 10][(x + 2 * z + map) % 6]! | (((x * 7 + z * 3 + map) & 3) << 22) | (((x + z) & 0x3ff) << 9)) >>> 0;

/** One sub-map: `cellsX` x `cellsZ` cells of 10 units, each row storing `[x0, x1)` (all of it by default). */
function sub(index: number, cellsX: number, cellsZ: number, span?: (z: number) => [number, number]): AiSubMap {
  const rows: AiRow[] = [], words: number[] = [];
  for (let z = 0; z < cellsZ; z++) {
    const [x0, x1] = span ? span(z) : [0, cellsX];
    rows.push({ x0, x1, first: words.length });
    for (let x = x0; x < x1; x++) words.push(wordAt(index, x, z));
  }
  return {
    index, name: `S${index}`, id: index, flags: 0x17, min: [0, -40, 0], max: [cellsX * 10, 30, cellsZ * 10], cellsX, cellsZ,
    cellSize: [10, 10], param: 0.5, stamp: 0, rows, cells: Uint32Array.from(words), cellsB: new Uint32Array(words.length),
    points: [{ name: 'Charlie', loc: { map: index, x: 0, z: 0 }, kind: 2, word: 0x0200 }], markers: [], links: [], zones: [],
    spawns: [], lines: [],
  };
}

const spawn = (map: number, x: number, z: number, flags: number): AiSpawnRecord =>
  ({ loc: { map, x, z }, flags, side: ((flags >>> 5) & 1) as 0 | 1, twin: (flags & 0x10) !== 0, facing: flags & 7, word: 0x1234 });

function maps(subs: AiSubMap[], spawns: AiSpawnRecord[] = []): AiMaps {
  return { version: 2, maps: subs, links: { words: 0, records: 0 }, spawns };
}

/** A deep copy, to compare against after the patch. */
const copy = (ai: AiMaps): AiMaps => ({
  ...ai, links: { ...ai.links }, spawns: ai.spawns.map((s) => ({ ...s, loc: { ...s.loc } })),
  maps: ai.maps.map((s) => ({
    ...s, rows: s.rows.map((r) => ({ ...r })), cells: s.cells.slice(), cellsB: s.cellsB.slice(),
    points: s.points.map((p) => ({ ...p, loc: { ...p.loc } })),
  })),
});

/** Every stored cell whose word changed, `map:x:z` -> the new word. */
function changed(before: AiMaps, after: AiMaps): Map<string, number> {
  const out = new Map<string, number>();
  after.maps.forEach((s, m) => s.rows.forEach((r, z) => {
    for (let x = r.x0; x < r.x1; x++) {
      const i = r.first + x - r.x0;
      if (s.cells[i] !== before.maps[m]!.cells[i]) out.set(`${m}:${x}:${z}`, s.cells[i]!);
    }
  }));
  return out;
}

/** The stored cells of an inclusive rectangle `[map, xa, za, xb, zb]` (either corner first), `map:x:z`. */
function inRect(ai: AiMaps, [m, xa, za, xb, zb]: readonly number[]): string[] {
  const s = ai.maps[m!]!, out: string[] = [];
  for (let z = Math.min(za!, zb!); z <= Math.max(za!, zb!); z++) {
    const r = s.rows[z];
    if (!r) continue;
    for (let x = Math.max(r.x0, Math.min(xa!, xb!)); x < Math.min(r.x1, Math.max(xa!, xb!) + 1); x++) out.push(`${m}:${x}:${z}`);
  }
  return out;
}

const wordOf = (ai: AiMaps, key: string): number => {
  const [m, x, z] = key.split(':').map(Number) as [number, number, number];
  const s = ai.maps[m]!, r = s.rows[z]!;
  return s.cells[r.first + x - r.x0]!;
};
const withSoil = (w: number, soil: number): number => ((w & ~0x1f) | soil) >>> 0;
const withShade = (w: number, shade: number): number => ((w & ~(3 << 22)) | (shade << 22)) >>> 0;

describe('AI-MAP-R0004-LOAD-PATCH: which map patches (FUN_005294b0 D4:L431703-432236, FUN_00198b80)', () => {
  it('names the seven maps in the order the branches test them', () => {
    expect(AI_MAP_PATCH_NAMES).toEqual(['mp10', 'mp11', 'mp52', 'mp71', 'mp73', 'mp82', 'mp81']);
  });
  it('compares the whole name, case-insensitively: MP81, mp81 and Mp81 are mp81', () => {
    for (const n of AI_MAP_PATCH_NAMES) {
      expect(aiMapPatchOf(n)).toBe(n);
      expect(aiMapPatchOf(n.toUpperCase())).toBe(n);
    }
    expect(aiMapPatchOf('Mp81')).toBe('mp81');
  });
  it('patches no other name: not a prefix, not a longer name, not another map', () => {
    for (const n of ['mp8', 'mp1', 'mp5', 'mp7', 'mp811', 'mp81 ', ' mp81', 'mp53', 'mp6', 'm52', 'mp12', 'MP2', '', 'mp81.zdb']) {
      expect(aiMapPatchOf(n), n).toBeNull();
    }
  });
  it.skipIf(!HAS.mp82 || !HAS.mp11 || !HAS.mp81)('the scope (R2375; mp82 then mp11 joined on the AI-map lane\'s head, LATER 2527): mp81, mp82, mp11, mp10 and mp73 (2026-12-22) are applied; the two others leave the set untouched' + absent('mp82', 'mp11', 'mp81'), () => {
    expect([...AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER].sort()).toEqual(['mp52', 'mp71']);
    // One set that every branch would change: sub-map 0 420 x 320 whole, sub-maps 1-6, the two spawn records.
    const build = (): AiMaps => maps(
      [sub(0, 420, 320), sub(1, 6, 6), sub(2, 6, 6), sub(3, 6, 6), sub(4, 6, 6), sub(5, 6, 6), sub(6, 70, 40)],
      [spawn(0, 164, 67, 0x22), spawn(0, 105, 115, 0x03)],
    );
    for (const id of ['mp52', 'mp71'] as const) {
      for (const n of [id, id.toUpperCase()]) {
        const ai = build(), before = copy(ai);
        expect(applyAiMapLoadPatch(ai, n)).toBe(ai);
        expect(ai, n).toEqual(before);
      }
      // The same set under the branch itself does change: the dispatcher, not the transcription, holds it back.
      const direct = build(), was = copy(direct);
      AI_MAP_BRANCHES[id](direct);
      expect(direct, id).not.toEqual(was);
    }
    // mp81 and mp82 are applied: the load changes a set built for each (mp82's: soil-11 cells in its (105, 75) region).
    for (const n of ['MP81', 'mp81']) {
      const one = maps([sub(0, 6, 6)]), base = copy(one);
      applyAiMapLoadPatch(one, n);
      expect(one, n).not.toEqual(base);
    }
    for (const n of ['MP82', 'mp82']) {
      const one = maps([sub(0, 150, 90, (z) => (z >= 75 && z <= 83 ? [100, 145] : [0, 0]))]), base = copy(one);
      applyAiMapLoadPatch(one, n);
      expect(one, n).not.toEqual(base);
    }
    for (const n of ['MP11', 'mp11']) {   // mp11's: its rectangles over (56..79, 39..63) of sub-map 0
      const one = maps([sub(0, 80, 64)]), base = copy(one);
      applyAiMapLoadPatch(one, n);
      expect(one, n).not.toEqual(base);
    }
    for (const n of ['MP10', 'mp10']) {   // mp10's: the one record's flags, then the list's order
      const one = maps([sub(0, 4, 4)], [spawn(0, 1, 1, 0x25), spawn(0, 164, 67, 0x02)]), base = copy(one);
      applyAiMapLoadPatch(one, n);
      expect(one.spawns, n).toEqual([spawn(0, 164, 67, 0x12), base.spawns[0]]);
      expect(one.maps, n).toEqual(base.maps);
    }
    for (const n of ['MP73', 'mp73']) {   // mp73's: the one record to side 1's twins, then the list's order
      const one = maps([sub(0, 4, 4)], [spawn(0, 105, 115, 0x13), spawn(0, 1, 1, 0x25)]), base = copy(one);
      applyAiMapLoadPatch(one, n);
      expect(one.spawns, n).toEqual([base.spawns[1], spawn(0, 105, 115, 0x33)]);
      expect(one.maps, n).toEqual(base.maps);
    }
    // Heavy, not slow by the patch: eight deep compares of a 134,400-cell set; past vitest's 5 s default on a loaded host.
  }, 60_000);
  it('every form a caller passes selects mp81, mp82 and mp11 (the stems of RUN/MP81.ZDB, RUN/MP82.ZDB, RUN/MP11.ZDB, lower case); so do mp10 and mp73; the two held names select their own, held, branch', () => {
    for (const n of ['MP81', 'mp81', 'Mp81']) expect(aiMapPatchOf(n), n).toBe('mp81');
    for (const n of ['MP82', 'mp82', 'Mp82']) expect(aiMapPatchOf(n), n).toBe('mp82');
    for (const n of ['MP11', 'mp11', 'Mp11']) expect(aiMapPatchOf(n), n).toBe('mp11');
    expect(AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER).not.toContain('mp82');
    expect(AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER).not.toContain('mp11');
    expect(AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER).not.toContain(aiMapPatchOf('MP10'));
    expect(AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER).not.toContain(aiMapPatchOf('MP73'));
    for (const n of ['MP52', 'MP71']) {
      expect(AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER, n).toContain(aiMapPatchOf(n));
    }
  });
  it('returns an unlisted map\'s AI maps untouched: the same object, every word as it was', () => {
    const ai = maps([sub(0, 20, 20), sub(1, 8, 8)], [spawn(0, 164, 67, 0x22)]), before = copy(ai);
    for (const n of ['mp8', 'MP2', 'mp53', 'm52']) {
      expect(applyAiMapLoadPatch(ai, n)).toBe(ai);
      expect(ai).toEqual(before);
    }
  });
});

describe('CAiMap::Tile (r0004 FUN_0053ac80) on layer 0', () => {
  it('flag 4 with bit 1 (5): writes the soil on every stored cell of the region, nothing else of the word', () => {
    const ai = maps([sub(0, 10, 6, (z) => (z === 2 ? [3, 7] : [0, 10]))]), before = copy(ai);
    aiMapTile(ai.maps[0]!, { x: 2, z: 1, w: 4, h: 3 }, 10, 5);
    const want = new Map(inRect(before, [0, 2, 1, 5, 3]).map((k) => [k, withSoil(wordOf(before, k), 10)] as const));
    for (const [k, w] of [...want]) if (w === wordOf(before, k)) want.delete(k);
    expect(changed(before, ai)).toEqual(want);
    expect(want.size).toBeGreaterThan(0);
  });
  it('flag 4 without bit 1: rewrites only the cells whose soil is 1 (FUN_0053b630)', () => {
    const ai = maps([sub(0, 12, 8)]), before = copy(ai);
    aiMapTile(ai.maps[0]!, { x: 0, z: 0, w: 12, h: 8 }, 11, 4);
    const want = new Map<string, number>();
    for (const k of inRect(before, [0, 0, 0, 11, 7])) if ((wordOf(before, k) & 0x1f) === 1) want.set(k, withSoil(wordOf(before, k), 11));
    expect(changed(before, ai)).toEqual(want);
    expect(want.size).toBeGreaterThan(0);
  });
  it('flag 0x10: writes the shade, bits 22-23, and only them (FUN_0053b5e0)', () => {
    const ai = maps([sub(0, 8, 8)]), before = copy(ai);
    aiMapTile(ai.maps[0]!, { x: 1, z: 2, w: 3, h: 2 }, 1, 0x10);
    const want = new Map<string, number>();
    for (const k of inRect(before, [0, 1, 2, 3, 3])) if (((wordOf(before, k) >>> 22) & 3) !== 1) want.set(k, withShade(wordOf(before, k), 1));
    expect(changed(before, ai)).toEqual(want);
  });
  it('flag 8: bits 19-20 (FUN_0053b590); flag 0x20: bit 5 (FUN_0053b540)', () => {
    const ai = maps([sub(0, 4, 4)]), before = copy(ai);
    aiMapTile(ai.maps[0]!, { x: 0, z: 0, w: 1, h: 1 }, 2, 8);
    aiMapTile(ai.maps[0]!, { x: 1, z: 0, w: 1, h: 1 }, 7, 0x20);
    expect(changed(before, ai)).toEqual(new Map([
      ['0:0:0', ((wordOf(before, '0:0:0') & ~(3 << 19)) | (2 << 19)) >>> 0],
      ['0:1:0', (wordOf(before, '0:1:0') | 0x20) >>> 0],
    ]));
  });
  it('clips the region to the grid and to each row\'s stored span', () => {
    const ai = maps([sub(0, 6, 4, (z) => (z === 1 ? [2, 4] : z === 3 ? [6, 6] : [0, 6]))]), before = copy(ai);
    aiMapTile(ai.maps[0]!, { x: 4, z: 1, w: 50, h: 50 }, 10, 5);
    // Row 1 stores x 2-3 (left of the region), row 3 nothing, rows 4 on are off the grid: only row 2's x 4 and 5.
    expect([...changed(before, ai).keys()].sort()).toEqual(['0:4:2', '0:5:2']);
  });
});

describe('the cell height setter (r0004 FUN_005182f0)', () => {
  it('quantises a world height into bits 9-18 between the sub-map\'s y range; at or over the top 1023, at or under the bottom 0', () => {
    const ai = maps([sub(0, 4, 4)]), s = ai.maps[0]!;   // y range -40 .. 30
    const h = (y: number, x: number): number => { aiMapSetCellHeight(s, x, 0, y); return (s.cells[x]! >>> 9) & 0x3ff; };
    expect(h(30, 0)).toBe(1023);
    expect(h(31, 1)).toBe(1023);
    expect(h(-40, 2)).toBe(0);
    expect(h(-16, 3)).toBe(Math.trunc(f(f(-16 - -40) / f(f(30 - -40) * AI_HEIGHT_SCALE_READING))));
    expect(h(-16, 3)).toBe(351);
  });
  it('keeps every other bit of the word, and leaves a cell the grid does not store alone', () => {
    const ai = maps([sub(0, 4, 4, (z) => (z === 0 ? [1, 4] : [0, 4]))]), before = copy(ai), s = ai.maps[0]!;
    aiMapSetCellHeight(s, 0, 0, -16);
    aiMapSetCellHeight(s, 9, 9, -16);
    expect(changed(before, ai).size).toBe(0);
    aiMapSetCellHeight(s, 2, 1, -16);
    const k = '0:2:1', w = wordOf(before, k);
    expect(changed(before, ai)).toEqual(new Map([[k, ((w & 0xfff801ff) | (351 << 9)) >>> 0]]));
  });
});

/** MP81's sixteen shade records, `[map, x, z, x, z]` inclusive (r0004 image 0x64e050): the module's (`IMAGE_TABLE_DIGESTS.mp81Shade`). */
const MP81_SHADE = AI_MAP_IMAGE_TABLES.mp81Shade;

describe('mp81 (D4:L432236-432355)', () => {
  const build = (): AiMaps => maps([sub(0, 30, 20, (z) => (z === 5 ? [10, 12] : [0, 30])), sub(1, 60, 110), sub(2, 60, 110), sub(3, 60, 110), sub(4, 60, 110)]);
  it.skipIf(!HAS.mp81)('sub-map 0: every stored cell\'s soil 10 (the whole map, flag 5), nothing else of the word' + absent('mp81'), () => {
    const ai = build(), before = copy(ai);
    applyAiMapLoadPatch(ai, 'MP81');
    const s = ai.maps[0]!;
    s.cells.forEach((w, i) => {
      expect(w & 0x1f).toBe(10);
      expect(w & ~0x1f).toBe((before.maps[0]!.cells[i]! & ~0x1f));
    });
  });
  it.skipIf(!HAS.mp81)('sub-maps 1-4: shade 1 on the sixteen rectangles and nowhere else; points and spawns untouched' + absent('mp81'), () => {
    const ai = build(), before = copy(ai);
    applyAiMapLoadPatch(ai, 'mp81');
    const want = new Map<string, number>();
    for (const r of MP81_SHADE) for (const k of inRect(before, r)) want.set(k, withShade(wordOf(before, k), 1));
    for (const [k, w] of [...want]) if (w === wordOf(before, k)) want.delete(k);
    const got = changed(before, ai);
    for (const k of [...got.keys()]) if (k.startsWith('0:')) got.delete(k);
    expect(got).toEqual(want);
    expect(ai.maps.map((s) => s.points)).toEqual(before.maps.map((s) => s.points));
    expect(ai.spawns).toEqual(before.spawns);
  });
  it.skipIf(!HAS.mp81)('a rectangle on a sub-map the set does not hold is passed over' + absent('mp81'), () => {
    const ai = maps([sub(0, 4, 4), sub(1, 60, 110)]), before = copy(ai);
    applyAiMapLoadPatch(ai, 'mp81');
    const got = [...changed(before, ai).keys()].filter((k) => !k.startsWith('0:'));
    const want = MP81_SHADE.filter((r) => r[0] === 1).flatMap((r) => inRect(before, r)).filter((k) => ((wordOf(before, k) >>> 22) & 3) !== 1);
    expect(got.sort()).toEqual([...new Set(want)].sort());
  });
});

/**
 * MP11's nine records (r0004 image 0x64df10): the first four soil 0, the last five soil 1, both with flag 5 -- the
 * module's (`IMAGE_TABLE_DIGESTS.mp11Soil0`, `.mp11Soil1`).
 */
const MP11_SOIL0 = AI_MAP_IMAGE_TABLES.mp11Soil0, MP11_SOIL1 = AI_MAP_IMAGE_TABLES.mp11Soil1;

describe('mp11 (D4:L431720-431772)', () => {
  it.skipIf(!HAS.mp11)('soil 0 on four rectangles, then soil 1 on five, then cells (64, 47) and (65, 46) to the height -16' + absent('mp11'), () => {
    const ai = maps([sub(0, 80, 64), sub(1, 4, 4)]), before = copy(ai);
    AI_MAP_BRANCHES.mp11(ai);   // the transcription alone: not applied tonight (AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER)
    const want = new Map<string, number>();
    for (const r of MP11_SOIL0) for (const k of inRect(before, r)) want.set(k, withSoil(want.get(k) ?? wordOf(before, k), 0));
    for (const r of MP11_SOIL1) for (const k of inRect(before, r)) want.set(k, withSoil(want.get(k) ?? wordOf(before, k), 1));
    for (const k of ['0:64:47', '0:65:46']) want.set(k, (((want.get(k) ?? wordOf(before, k)) & 0xfff801ff) | (351 << 9)) >>> 0);
    for (const [k, w] of [...want]) if (w === wordOf(before, k)) want.delete(k);
    expect(changed(before, ai)).toEqual(want);
  });
});

describe('mp71 (D4:L431889-431921)', () => {
  it('soil 0 on six cells of sub-map 0, every other bit and cell as it was', () => {
    const ai = maps([sub(0, 240, 130, (z) => ([87, 89, 122].includes(z) ? [170, 240] : [0, 0])), sub(1, 4, 4)]), before = copy(ai);
    AI_MAP_BRANCHES.mp71(ai);   // the transcription alone: not applied tonight (AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER)
    const want = new Map<string, number>();
    for (const [x, z] of [[231, 89], [232, 89], [197, 122], [198, 122], [174, 87], [175, 87]] as const) {
      const k = `0:${x}:${z}`, w = withSoil(wordOf(before, k), 0);
      if (w !== wordOf(before, k)) want.set(k, w);
    }
    expect(changed(before, ai)).toEqual(want);
    expect(want.size).toBeGreaterThan(0);
  });
});

describe('mp52 (D4:L431775-431886): the five named cells, then the cell edits; the rebuilds are placeholders', () => {
  /** The five named cells' rows store x 240-419; row 158 x 370-379 (the soil-1 cell). Delta's cell holds a record already. */
  const NAMED = [[250, 207, 'Charlie'], [362, 202, 'Delta'], [360, 291, 'Echo'], [347, 96, 'Juliet'], [417, 308, 'Romeo']] as const;
  const build = (count: number): AiMaps => {
    const subs = [sub(0, 420, 320, (z) => (z === 158 ? [370, 380] : [207, 202, 291, 96, 308].includes(z) ? [240, 420] : [0, 0]))];
    subs[0]!.points.push({ name: 'Delta', loc: { map: 0, x: 362, z: 202 }, kind: 2, word: 0x00990208 });
    for (let i = 1; i < count; i++) subs.push(i === 6 ? sub(6, 70, 40) : sub(i, 4, 4));
    return maps(subs);
  };
  it('seven sub-maps: the named cells (bit 6, the records), sub-map 6 row 32 x 30..66 soil 0, (6: 9, 22) soil 0, (0: 374, 158) soil 1', () => {
    const ai = build(7), before = copy(ai);
    AI_MAP_BRANCHES.mp52(ai);   // the transcription alone: not applied tonight (AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER)
    const want = new Map<string, number>();
    // FUN_00534160 (D4:L437454): each named cell's word gains bit 6 (0x40).
    for (const [x, z] of NAMED) want.set(`0:${x}:${z}`, (wordOf(before, `0:${x}:${z}`) | 0x40) >>> 0);
    for (const k of inRect(before, [6, 30, 32, 66, 32])) want.set(k, withSoil(wordOf(before, k), 0));
    want.set('6:9:22', withSoil(wordOf(before, '6:9:22'), 0));
    want.set('0:374:158', withSoil(wordOf(before, '0:374:158'), 1));
    for (const [k, w] of [...want]) if (w === wordOf(before, k)) want.delete(k);
    expect(changed(before, ai)).toEqual(want);
    // The records: the one at Delta's cell found by x/z and kept in place (its name written, its kind byte 1, the rest of
    // its word kept); the other four ADDED at the list's end in the branch's order, each a new record's word (byte 0 8,
    // FUN_00534350) with the kind byte 1 and its high half AI_MAP_MP52_ADDED_RECORD_PLACEHOLDER's 0.
    const added = (x: number, z: number, name: string) => ({ name, loc: { map: 0, x, z }, kind: 1, word: 0x0108 });
    expect(ai.maps[0]!.points).toEqual([
      before.maps[0]!.points[0],
      { name: 'Delta', loc: { map: 0, x: 362, z: 202 }, kind: 1, word: 0x00990108 },
      added(250, 207, 'Charlie'), added(360, 291, 'Echo'), added(347, 96, 'Juliet'), added(417, 308, 'Romeo'),
    ]);
    expect(ai.maps.slice(1).map((s) => s.points)).toEqual(before.maps.slice(1).map((s) => s.points));
  });
  it('fewer than seven sub-maps: nothing on sub-map 6; sub-map 0\'s named cells and cell still', () => {
    const ai = build(6), before = copy(ai);
    AI_MAP_BRANCHES.mp52(ai);
    const keys = [...changed(before, ai).keys()].sort();
    expect(keys.every((k) => k.startsWith('0:'))).toBe(true);
    expect(ai.maps[0]!.points.filter((p) => p.kind === 1).map((p) => p.name).sort()).toEqual(['Charlie', 'Delta', 'Echo', 'Juliet', 'Romeo']);
  });
  it('a name longer than 15 characters is cut to 15 (the copy, D4:L437452-437453); a cell the grid does not store still gets its record, no word written', () => {
    const ai = build(7), before = copy(ai);
    expect(aiMapSetCellName(ai.maps[0]!, 250, 207, 'ABCDEFGHIJKLMNOPQRS').name).toBe('ABCDEFGHIJKLMNO');
    const n = ai.maps[0]!.points.length;
    // AI_MAP_UNSTORED_NAMED_CELL_PLACEHOLDER: the original writes bit 6 through a null cell there; the port writes nothing.
    expect(aiMapSetCellName(ai.maps[0]!, 1, 1, 'Nowhere')).toMatchObject({ name: 'Nowhere', loc: { map: 0, x: 1, z: 1 } });
    expect(ai.maps[0]!.points.length).toBe(n + 1);
    expect([...changed(before, ai).keys()]).toEqual(['0:250:207']);
  });
});

/**
 * MP82's two tables (r0004 image 0x64df70: soil 11; 0x64dfc0: soil 9), both with flag 4: only soil-1 cells -- the
 * module's (`IMAGE_TABLE_DIGESTS.mp82Soil11`, `.mp82Soil9`).
 */
const MP82_SOIL11 = AI_MAP_IMAGE_TABLES.mp82Soil11, MP82_SOIL9 = AI_MAP_IMAGE_TABLES.mp82Soil9;

describe('mp82 (D4:L431941-432233): the overlay of sub-maps 1 and 3, sub-map 0\'s cell edits, the bit-21 pass', () => {
  it.skipIf(!HAS.mp82)('soil 11 -> 0 in (105, 75) 36 x 9; soil 11 then soil 9 on the soil-1 cells of the two tables; sub-maps 1-3 (rows not the blocks\') untouched' + absent('mp82'), () => {
    const ai = maps([sub(0, 180, 190, (z) => (z >= 75 && z <= 83 ? [100, 145] : z >= 158 && z <= 185 ? [160, 180] : [0, 0])), sub(1, 6, 6), sub(2, 6, 6), sub(3, 6, 6)]);
    const before = copy(ai);
    AI_MAP_BRANCHES.mp82(ai);
    const now = new Map<string, number>();
    const cur = (k: string): number => now.get(k) ?? wordOf(before, k);
    for (const k of inRect(before, [0, 105, 75, 140, 83])) if ((cur(k) & 0x1f) === 11) now.set(k, withSoil(cur(k), 0));
    for (const r of MP82_SOIL11) for (const k of inRect(before, r)) if ((cur(k) & 0x1f) === 1) now.set(k, withSoil(cur(k), 11));
    for (const r of MP82_SOIL9) for (const k of inRect(before, r)) if ((cur(k) & 0x1f) === 1) now.set(k, withSoil(cur(k), 9));
    expect(changed(before, ai)).toEqual(now);
    expect([...now.keys()].some((k) => (now.get(k)! & 0x1f) === 11)).toBe(true);
    expect([...now.keys()].some((k) => (now.get(k)! & 0x1f) === 9)).toBe(true);
    expect([...now.keys()].some((k) => (now.get(k)! & 0x1f) === 0)).toBe(true);
  });
  it.skipIf(!HAS.mp82)('the two blocks are the r0004 image\'s at 0x659ad0 (sub-map 1: 309 rows, 72 cells) and 0x65aba0 (sub-map 3: 18 rows, 106 cells)' + absent('mp82'), () => {
    const [b1, b3] = MP82_CELL_DATA_BLOCKS_READING;
    expect(MP82_CELL_DATA_BLOCKS_READING.length).toBe(2);
    expect([b1!.map, b1!.va, b1!.tag, b1!.rowCount, b1!.cellCount, b1!.rows.length, b1!.cells.length]).toEqual([1, 0x659ad0, 0, 309, 72, 309, 72]);
    expect([b3!.map, b3!.va, b3!.tag, b3!.rowCount, b3!.cellCount, b3!.rows.length, b3!.cells.length]).toEqual([3, 0x65aba0, 0, 18, 106, 18, 106]);
    // Each block's rows account for its cells, in order, as a file's rows do (research 75 s4).
    for (const b of [b1!, b3!]) {
      let run = 0;
      for (const [x0, x1, first] of b.rows) if (x1 > x0) { expect(first).toBe(run); run += x1 - x0; }
      expect(run).toBe(b.cellCount);
    }
  });
  it.skipIf(!HAS.mp82)('overlays sub-map 1 and sub-map 3 first, each only when the set holds it (two and four sub-maps), and ends on the bit-21 pass' + absent('mp82'), () => {
    const [b1, b3] = MP82_CELL_DATA_BLOCKS_READING;
    const rowsOf = (b: AiCellDataBlock): AiRow[] => b.rows.map(([x0, x1, first]) => ({ x0, x1, first }));
    const s2 = sub(2, 4, 4);
    s2.cells[0] = (s2.cells[0]! | (1 << 21)) >>> 0;
    const ai = maps([sub(0, 4, 4), sub(1, 216, 309, () => [0, 0]), s2, sub(3, 18, 18, () => [0, 0])]);
    AI_MAP_BRANCHES.mp82(ai);
    expect(ai.maps[1]!.rows).toEqual(rowsOf(b1!));
    expect([...ai.maps[1]!.cells]).toEqual([...b1!.cells]);
    expect(ai.maps[3]!.rows).toEqual(rowsOf(b3!));
    expect([...ai.maps[3]!.cells]).toEqual([...b3!.cells]);
    expect(ai.maps[2]!.cells[0]! & (1 << 21)).toBe(0);   // FUN_0052d950's first walk cleared it (D4:L433686)
    // Three sub-maps: sub-map 1 is overlaid, there is no sub-map 3 to overlay (D4:L431961: fewer than four).
    const three = maps([sub(0, 4, 4), sub(1, 216, 309, () => [0, 0]), sub(2, 4, 4)]);
    AI_MAP_BRANCHES.mp82(three);
    expect([...three.maps[1]!.cells]).toEqual([...b1!.cells]);
  });
});

/** A sub-map placed with its minimum corner at world (x, z) and cells of `size`: its box and its scale (75 s3) follow. */
function placed(s: AiSubMap, x: number, z: number, size = 10): AiSubMap {
  s.min = [x, -40, z];
  s.max = [x + s.cellsX * size, 30, z + s.cellsZ * size];
  s.cellSize = [size, size];
  s.scale = [f(1 / size), f(1 / size)];
  return s;
}

describe('the link graph\'s ground: r0004 builds it inside the set\'s read, before the patch (FUN_0052e1f0 D4:L433902)', () => {
  it.skipIf(!HAS.mp82 || !HAS.mp11 || !HAS.mp81)('an applied branch keeps the file\'s graph -- but mp52, whose branch rebuilds it on the patched cells (FUN_0052d140(set, 1), D4:L431885)' + absent('mp82', 'mp11', 'mp81'), () => {
    expect(AI_MAP_GRAPH_REBUILT_BY).toEqual(['mp52']);
    for (const n of ['MP81', 'mp82', 'MP11', 'MP10', 'MP73']) expect(aiMapGraphFromFile(n), n).toBe(true);
    // Held or unlisted: nothing is patched, so the graph's ground is the set itself.
    for (const n of ['MP52', 'MP71', 'MP2', '']) expect(aiMapGraphFromFile(n), n).toBe(false);
    // A branch whose image tables are absent is held, so it too keeps one ground.
    expect(aiMapGraphFromFile('MP82', { ...AI_MAP_IMAGE_TABLES, mp82Blocks: [] })).toBe(false);
  });
});

describe('the image\'s tables absent (the review\'s F4: a public export may replace aiMapPatchImage.ts with empty tables)', () => {
  /** A set mp82 changes at load: soil-11 cells in its (105, 75) region, sub-maps shaped for both blocks. */
  const build = (): AiMaps => maps([
    sub(0, 150, 90, (z) => (z >= 75 && z <= 83 ? [100, 145] : [0, 0])), sub(1, 216, 309, () => [0, 0]), sub(2, 4, 4), sub(3, 18, 18, () => [0, 0]),
  ]);
  const full = AI_MAP_IMAGE_TABLES;
  it.skipIf(!HAS.mp82 || !HAS.mp11 || !HAS.mp81)('the committed tables are whole: mp82, mp11 and mp81 are ready, and mp82 applies' + absent('mp82', 'mp11', 'mp81'), () => {
    expect(aiMapImageReady('mp82')).toBe(true);
    expect(aiMapImageReady('mp11')).toBe(true);
    expect(aiMapImageReady('mp81')).toBe(true);
    const ai = build(), before = copy(ai);
    applyAiMapLoadPatch(ai, 'MP82');
    expect(ai).not.toEqual(before);
  });
  it('mp82 without its blocks, without one of them, or without either rectangle table is held as an unapplied map: untouched, no throw', () => {
    const lacking: AiMapImageTables[] = [
      { ...full, mp82Blocks: [] }, { ...full, mp82Blocks: full.mp82Blocks.filter((b) => b.map === 1) },
      { ...full, mp82Soil11: [] }, { ...full, mp82Soil9: [] },
      { ...full, mp82Blocks: [], mp82Soil11: [], mp82Soil9: [] },
    ];
    for (const t of lacking) {
      const ai = build(), before = copy(ai);
      expect(aiMapImageReady('mp82', t)).toBe(false);
      expect(applyAiMapLoadPatch(ai, 'MP82', t)).toBe(ai);
      expect(ai).toEqual(before);
    }
  });
  it('mp11 without its rectangles, or with one of its two groups empty, is held as an unapplied map: untouched, no throw', () => {
    for (const t of [{ ...full, mp11Soil0: [] }, { ...full, mp11Soil1: [] }, { ...full, mp11Soil0: [], mp11Soil1: [] }] as AiMapImageTables[]) {
      const ai = maps([sub(0, 80, 64)]), before = copy(ai);
      expect(aiMapImageReady('mp11', t)).toBe(false);
      expect(applyAiMapLoadPatch(ai, 'MP11', t)).toBe(ai);
      expect(ai).toEqual(before);
    }
  });
  const none: AiMapImageTables = { mp82Blocks: [], mp82Soil11: [], mp82Soil9: [], mp11Soil0: [], mp11Soil1: [], mp81Shade: [] };
  it('with every table empty (the public edition\'s module): mp82, mp11 and mp81 are held as unapplied maps -- untouched, no throw, one ground; the four held branches need no table', () => {
    for (const id of ['mp10', 'mp52', 'mp71', 'mp73'] as const) expect(aiMapImageReady(id, none), id).toBe(true);
    for (const id of ['mp82', 'mp11', 'mp81'] as const) expect(aiMapImageReady(id, none), id).toBe(false);
    for (const n of ['MP82', 'MP11', 'MP81']) {
      const ai = n === 'MP82' ? build() : maps([sub(0, 80, 64), sub(1, 60, 110)]), before = copy(ai);
      expect(applyAiMapLoadPatch(ai, n, none), n).toBe(ai);
      expect(ai, n).toEqual(before);   // mp81: no soil 10 either -- nothing partly applied
      expect(aiMapGraphFromFile(n, none), n).toBe(false);
    }
  });
  it.skipIf(!HAS.mp81)('mp81 takes no table but its own: with its records and every other table empty it is ready and applies (LATER 2575: its records stood inline before)' + absent('mp81'), () => {
    const only: AiMapImageTables = { ...none, mp81Shade: full.mp81Shade };
    expect(aiMapImageReady('mp81', only)).toBe(true);
    const one = maps([sub(0, 6, 6)]), base = copy(one);
    applyAiMapLoadPatch(one, 'MP81', only);
    expect(one).not.toEqual(base);
  });
});

/** sha256 of a table as JSON (its records `[[0,56,...],...]`, a block as its object): every number held, none spelled. */
const digest = (table: unknown): string => createHash('sha256').update(JSON.stringify(table)).digest('hex');

/**
 * [reading] The image's tables, each pinned by its digest (AI-MAP-IMAGE-WITHHELD, research 75 s12.10): a pin that can
 * stand in a published file, where the table cannot. Taken 2026-12-14 from the records as the Shadow machine decoded them
 * from the r0004 image (the literals this file held until then -- at 091195ede0 this test held them equal to the tables
 * by these digests; research 75 s12.3), which the generator's own re-read of the image equals
 * (`tools/test/aiMapPatchImage.test.ts`, byte for byte where the image is present). Mp81's table: taken while it stood
 * inline in `aiMapPatch.ts`, before it moved into the module (LATER 2575) -- the same sixteen records before and after.
 */
const IMAGE_TABLE_DIGESTS = {
  mp11Soil0: '7acebc0a7471e096118d34fa2aef2413272cb6293100b6da1c213a2f91c75c85',
  mp11Soil1: '2935d961568f9a810e6ee562fd534220eba33e027d00460fee8759aeaff6f978',
  mp82Soil11: '65125e82d4c5ce684a89b576db6890906293f43c23b0afb48acc3047195f7540',
  mp82Soil9: 'ce49ad48d1613e9d81ae8a476b0a43978ce42c57b43b13b601acbf0492f2e813',
  mp81Shade: '86a4e1f0097f618935b00aa5114a08ca32fbf5c1acc68f802d89073f83a46908',
  mp82Blocks: '0a929062d0e9c0a98a2c2679a898e96e79a9b7e5a793dc7c26c9fa5a317dbdbc',
} as const;

describe('the image\'s tables, pinned by digest (AI-MAP-IMAGE-WITHHELD)', () => {
  it.skipIf(!HAS.mp82 || !HAS.mp11 || !HAS.mp81)('each table the load reads is the table decoded from the image: mp11\'s 4 + 5 records, mp82\'s 6 + 12 and its two blocks, mp81\'s 16' + absent('mp82', 'mp11', 'mp81'), () => {
    const t = AI_MAP_IMAGE_TABLES;
    expect([t.mp11Soil0.length, t.mp11Soil1.length, t.mp82Soil11.length, t.mp82Soil9.length, t.mp81Shade.length, t.mp82Blocks.length]).toEqual([4, 5, 6, 12, 16, 2]);
    expect({
      mp11Soil0: digest(t.mp11Soil0), mp11Soil1: digest(t.mp11Soil1), mp82Soil11: digest(t.mp82Soil11), mp82Soil9: digest(t.mp82Soil9),
      mp81Shade: digest(t.mp81Shade), mp82Blocks: digest(t.mp82Blocks),
    }).toEqual(IMAGE_TABLE_DIGESTS);
  });
});

describe('mp82\'s cell-data overlay (r0004 FUN_00515750, D4:L421450-421491)', () => {
  const block = (over: Partial<AiCellDataBlock>): AiCellDataBlock => ({
    map: 1, va: 0, tag: 0, rowCount: 4, cellCount: 3, rows: [[2, 2, 0], [1, 3, 0], [0, 1, 2], [4, 4, 0]],
    cells: [0x80000009, 0x80000001, 0x8000000b], ...over,
  });
  it('a block whose +4 word is not 0, or whose row count is not the sub-map\'s, changes nothing (D4:L421461, 421463)', () => {
    for (const b of [block({ tag: 1 }), block({ rowCount: 5 })]) {
      const ai = maps([sub(0, 6, 4)]), before = copy(ai);
      expect(aiMapApplyCellDataPatch(ai.maps[0]!, b)).toBe(false);
      expect(ai).toEqual(before);
    }
  });
  it('a block of no more cells than the sub-map holds: its rows replace the rows, its words the first cells, the rest kept (D4:L421485-421486)', () => {
    const ai = maps([sub(0, 6, 4)]), before = copy(ai), s = ai.maps[0]!;   // 24 cells
    expect(aiMapApplyCellDataPatch(s, block({}))).toBe(true);
    expect(s.rows).toEqual([{ x0: 2, x1: 2, first: 0 }, { x0: 1, x1: 3, first: 0 }, { x0: 0, x1: 1, first: 2 }, { x0: 4, x1: 4, first: 0 }]);
    expect(s.cells.length).toBe(24);
    expect([...s.cells.slice(0, 3)]).toEqual([0x80000009, 0x80000001, 0x8000000b]);
    expect([...s.cells.slice(3)]).toEqual([...before.maps[0]!.cells.slice(3)]);
    expect(s.cellsB).toEqual(before.maps[0]!.cellsB);
  });
  it('a block of more cells: a new array of its count, each cell built as FUN_00515580 builds one, the block\'s words over its start; the second per-cell array kept (D4:L421466-421480)', () => {
    const ai = maps([sub(0, 2, 4)]), before = copy(ai), s = ai.maps[0]!;   // 8 cells
    const words = [0x80000009, 0x8000000b, 0x80000001, 0x80000005, 0x80000009];
    expect(aiMapApplyCellDataPatch(s, block({ cellCount: 12, cells: words }))).toBe(true);
    expect([...s.cells]).toEqual([...words, ...Array<number>(7).fill(AI_CELL_CONSTRUCTED_WORD_READING)]);
    expect(AI_CELL_CONSTRUCTED_WORD_READING).toBe(0x80000001);   // soil 1 and bit 31 (FUN_00515580, D4:L421415-421440)
    expect(s.cellsB).toEqual(before.maps[0]!.cellsB);
  });
});

describe('a cell of one sub-map to the cell of another under its centre (r0004 FUN_00517190, D4:L422317-422419)', () => {
  it('on the same sub-map, the cell itself (D4:L422342)', () => {
    const s = sub(0, 4, 4);
    expect(aiMapCellAcross(s, 2, 3, s)).toEqual({ map: 0, x: 2, z: 3 });
  });
  it('the centre min + size/2 + x size, single precision, into the other\'s cell by its scale; null off its box (edges in) or off a stored cell of the first', () => {
    const a = placed(sub(0, 8, 8), 0, 0), b = placed(sub(3, 4, 4), 12, 21);   // b's box 12..52 x 21..61
    expect(aiMapCellAcross(a, 2, 3, b)).toEqual({ map: 3, x: 1, z: 1 });     // centre (25, 35): offsets 13, 14
    expect(aiMapCellAcross(a, 0, 0, b)).toBeNull();                          // centre (5, 5): west of the box
    expect(aiMapCellAcross(a, 5, 5, b)).toBeNull();                          // centre (55, 55): east of it
    const c = placed(sub(4, 4, 4), 15, 15);                                  // box 15..55: x 55 on its edge is in
    expect(aiMapCellAcross(a, 5, 2, c)).toEqual({ map: 4, x: 4, z: 1 });     // written though past its 4 columns
    const holed = placed(sub(0, 8, 8, (z) => (z === 3 ? [4, 8] : [0, 8])), 0, 0);
    expect(aiMapCellAcross(holed, 2, 3, b)).toBeNull();                      // (2, 3) not stored: no centre (D4:L422347)
  });
  it('a cell under a marker (bit 7) whose code is not 8 has its centre moved 0.75 along the code\'s direction first (FUN_005193f0, D4:L423529)', () => {
    const at = (bx: number, code: number | null, marker = true): { x: number; z: number } | null => {
      const a = placed(sub(0, 4, 4), 0, 0), b = placed(sub(2, 4, 4), bx, bx);
      if (code !== null) {
        a.cells[aiCellIndex(a, 0, 0)] = (a.cells[aiCellIndex(a, 0, 0)]! | 0x80) >>> 0;
        // FUN_00533e80: the first marker at the cell by x and z alone (its sub-map bits not compared); code = byte +8 & 0xf.
        a.markers = [{ loc: { map: 0, x: 1, z: 0 }, word: 0, flags: 2 }, ...(marker ? [{ loc: { map: 5, x: 0, z: 0 }, word: 0, flags: 0xf0 | code }] : [])];
      }
      const loc = aiMapCellAcross(a, 0, 0, b);
      return loc && { x: loc.x, z: loc.z };
    };
    // Corner -4.5: the centre (5, 5) sits 9.5 in, cell (0, 0); 0.75 east or south crosses into cell 1.
    expect([at(-4.5, null), at(-4.5, 8), at(-4.5, 2), at(-4.5, 4), at(-4.5, 3), at(-4.5, 1)])
      .toEqual([{ x: 0, z: 0 }, { x: 0, z: 0 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: 1, z: 1 }, { x: 1, z: 0 }]);
    // Corner -5.5: 10.5 in, cell (1, 1); 0.75 west or north crosses back into cell 0. Codes past 7 take code 0's -z.
    expect([at(-5.5, null), at(-5.5, 8), at(-5.5, 6), at(-5.5, 0), at(-5.5, 7), at(-5.5, 5), at(-5.5, 12)])
      .toEqual([{ x: 1, z: 1 }, { x: 1, z: 1 }, { x: 0, z: 1 }, { x: 1, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 1 }, { x: 1, z: 0 }]);
    // Bit 7 with no marker at the cell: no move (AI_MAP_OVERLAP_NO_MARKER_PLACEHOLDER).
    expect(at(-4.5, 2, false)).toEqual({ x: 0, z: 0 });
  });
  it('the move\'s length is the image\'s 0.75 (0x3f400000 at 0x65b090) and its diagonal the word FUN_00667fb0 writes at start-up (0x3f3504f3, D4:L606134)', () => {
    expect(AI_MARKER_NUDGE_SCALE_READING).toBe(0.75);
    expect(new Uint32Array(new Float32Array([AI_MARKER_DIAGONAL_READING]).buffer)[0]).toBe(0x3f3504f3);
  });
});

describe('mp82\'s closing pass over cell bit 21 (r0004 FUN_0052d950, D4:L433581-433797)', () => {
  const B21 = 1 << 21;
  const has21 = (s: AiSubMap): string[] => {
    const out: string[] = [];
    s.rows.forEach((r, z) => { for (let x = r.x0; x < r.x1; x++) if (s.cells[r.first + x - r.x0]! & B21) out.push(`${x}:${z}`); });
    return out.sort();
  };
  it('clears bit 21 on every stored cell of every sub-map, then sets it on sub-map 0 where a later sub-map stores the cell under the centre', () => {
    const s0 = placed(sub(0, 10, 10), 0, 0);
    const s1 = placed(sub(1, 3, 2, (z) => (z === 0 ? [0, 3] : [1, 2])), 20, 30);   // stores (0..2, 0) and (1, 1)
    const s2 = placed(sub(2, 2, 2), 5, 85);
    for (const s of [s0, s1, s2]) s.cells.forEach((w, i) => { if (i % 3 === 0) s.cells[i] = (w | B21) >>> 0; });
    expect(aiMapsRebuildOverlapFlags(maps([s0, s1, s2]))).toEqual({ walked: 10, outside: 0, nudged: 0 });
    expect([has21(s1), has21(s2)]).toEqual([[], []]);
    // s1: its corner's cell (2, 3); its 3 x 2 counts of sub-map 0's cells from there; centres x 25/35/45, z 35/45 fall on
    // its (0..2, 0..1), stored at (0..2, 0) and (1, 1). s2: corner cell (0, 8), 2 x 2, all stored.
    expect(has21(s0)).toEqual(['0:8', '0:9', '1:8', '1:9', '2:3', '3:3', '3:4', '4:3']);
  });
  it('a sub-map whose corner lies outside sub-map 0\'s box marks nothing, though it overlaps it; a set of one sub-map is only cleared', () => {
    const s0 = placed(sub(0, 10, 10), 0, 0), s1 = placed(sub(1, 4, 4), -15, 20);
    expect(aiMapsRebuildOverlapFlags(maps([s0, s1]))).toEqual({ walked: 0, outside: 0, nudged: 0 });
    expect(has21(s0)).toEqual([]);
    const one = placed(sub(0, 4, 4), 0, 0);
    one.cells[5] = (one.cells[5]! | B21) >>> 0;
    aiMapsRebuildOverlapFlags(maps([one]));
    expect(has21(one)).toEqual([]);
  });
  it('walks the later sub-map\'s cell counts of sub-map 0\'s cells, whatever its cell size, inside sub-map 0\'s rows', () => {
    const s0 = placed(sub(0, 10, 10), 0, 0), s1 = placed(sub(1, 2, 2), 0, 0, 20);   // covers sub-map 0's (0..3, 0..3)
    aiMapsRebuildOverlapFlags(maps([s0, s1]));
    expect(has21(s0)).toEqual(['0:0', '0:1', '1:0', '1:1']);
    const t0 = placed(sub(0, 10, 10), 0, 0), t1 = placed(sub(1, 3, 3), 50, 90);     // rows 9..11: only row 9 is sub-map 0's
    expect(aiMapsRebuildOverlapFlags(maps([t0, t1]))).toEqual({ walked: 3, outside: 0, nudged: 0 });
    expect(has21(t0)).toEqual(['5:9', '6:9', '7:9']);
  });
  it('a walked cell whose centre falls off the later sub-map\'s box is not marked and is counted (AI_MAP_OVERLAP_STALE_LOC_PLACEHOLDER); a nudged one counted', () => {
    const s0 = placed(sub(0, 10, 10), 0, 0), s1 = placed(sub(1, 2, 2), 17, 17);   // corner cell (1, 1): centre 15 < 17
    const i = aiCellIndex(s0, 2, 2);
    s0.cells[i] = (s0.cells[i]! | 0x80) >>> 0;
    s0.markers = [{ loc: { map: 0, x: 2, z: 2 }, word: 0, flags: 6 }];             // -x 0.75: 24.25, still s1's cell 0
    expect(aiMapsRebuildOverlapFlags(maps([s0, s1]))).toEqual({ walked: 4, outside: 3, nudged: 1 });
    expect(has21(s0)).toEqual(['2:2']);
  });
  it('the rows\' clamp floor is the image\'s 0 (0x64ded0, 0x64ded8, 0x64e150, 0x64e158 all read 0)', () => {
    expect(AI_TILE_ROW_FLOOR_READING).toBe(0);
  });
});

describe('mp10 and mp73 (D4:L431703-431718, D4:L431924-431938): the trailer\'s spawn list, then its sort', () => {
  it('mp10: the FIRST record at x 164, z 67 (its sub-map bits not compared) takes 0x10 in bits 4-15 of its flags; then the list is sorted by that key', () => {
    const ai = maps([sub(0, 4, 4)], [spawn(0, 1, 1, 0x25), spawn(3, 164, 67, 0xabcd0026), spawn(0, 164, 67, 0x27), spawn(0, 164, 68, 0x21)]);
    const before = copy(ai);
    AI_MAP_BRANCHES.mp10(ai);   // the transcription by itself
    // Keys 2, 1, 2, 2 after the write: four records sort by selection (FUN_005371c0): the key-1 record first, then the
    // others as the selection leaves them (its first pass swaps the record at 0 with the minimum at 1).
    expect(ai.spawns).toEqual([spawn(3, 164, 67, 0xabcd0016), before.spawns[0], before.spawns[2], before.spawns[3]]);
    expect(ai.spawns[0]).toMatchObject({ side: 0, twin: true, facing: 6 });
    expect(changed(before, ai).size).toBe(0);
  });
  it('mp73: the record at x 105, z 115 takes 0x30 (side 1, twin), and sorts after the key-0 record; none there: the list sorted all the same', () => {
    const ai = maps([sub(0, 4, 4)], [spawn(0, 105, 115, 0x03), spawn(0, 1, 1, 0x00)]);
    const before = copy(ai);
    AI_MAP_BRANCHES.mp73(ai);
    expect(ai.spawns).toEqual([before.spawns[1], spawn(0, 105, 115, 0x33)]);
    const none = maps([sub(0, 4, 4)], [spawn(0, 105, 116, 0x03)]), was = copy(none);
    AI_MAP_BRANCHES.mp73(none);
    expect(none).toEqual(was);
  });
});

describe('the spawn list\'s sort (r0004 FUN_00533060 -> FUN_00535580, comparator at 0x5346f0)', () => {
  const keyed = (keys: readonly number[]): AiSpawnRecord[] => keys.map((k, i) => spawn(0, i, 0, ((k << 4) | (i & 0xf)) >>> 0));
  const keysOf = (l: readonly AiSpawnRecord[]): number[] => l.map((r) => (r.flags & 0xffff) >>> 4);
  it('the comparator: "less" when the first record\'s flags u16 >> 4 is below the second\'s (0x5346f0-0x53470c: lhu +4, shifted, slt)', () => {
    expect(aiSpawnKeyLess(spawn(0, 0, 0, 0x1f), spawn(0, 0, 0, 0x20))).toBe(true);
    expect(aiSpawnKeyLess(spawn(0, 0, 0, 0x2f), spawn(0, 0, 0, 0x20))).toBe(false);   // low 4 bits not compared
    expect(aiSpawnKeyLess(spawn(0, 0, 0, 0xffff0010), spawn(0, 0, 0, 0x00000020))).toBe(true);   // the high half not read
  });
  it('fewer than 21 records: a selection sort (FUN_005371c0), the counter untouched', () => {
    const l = keyed([3, 1, 2, 1, 0, 2]), ids = (x: AiSpawnRecord[]): number[] => x.map((r) => r.loc.x);
    expect(aiMapSortSpawns(l, 2)).toBe(2);
    // Pass by pass: min of all is x4 (key 0) -> swap with x0; then x1 (key 1, the first of the two) stays; then x3 (key
    // 1) swaps with x2; then x2 (key 2, now at 3) is less than nothing behind it but x5 ties: stays; x0 (key 3) and x5 swap.
    expect(keysOf(l)).toEqual([0, 1, 1, 2, 2, 3]);
    expect(ids(l)).toEqual([4, 1, 3, 2, 5, 0]);
  });
  it('21 or more: a quicksort whose pivots the counter jitters; sorted by key, the same records, the counter advanced and wrapped in -4..4', () => {
    const keys = Array.from({ length: 96 }, (_, i) => [0, 1, 2, 3][(i * 7 + (i >> 3)) % 4]!);
    const orders = new Set<string>();
    for (let c = -4; c <= 4; c++) {
      const l = keyed(keys), after = aiMapSortSpawns(l, c);
      expect(keysOf(l)).toEqual([...keys].sort((a, b) => a - b));
      expect(l.map((r) => r.loc.x).sort((a, b) => a - b)).toEqual(keys.map((_, i) => i));
      expect(after).toBeGreaterThanOrEqual(-4);
      expect(after).toBeLessThanOrEqual(4);
      expect(after).not.toBe(c);
      orders.add(l.map((r) => r.loc.x).join(','));
    }
    expect(orders.size).toBeGreaterThan(1);   // not stable: equal keys land by the counter's pivots
  });
  it('the branches sort from AI_MAP_SORT_COUNTER_READING, the first load after a boot: the image\'s power-on -4 (0x64e120)', () => {
    expect(AI_MAP_SORT_COUNTER_READING).toBe(-4);
  });
});
