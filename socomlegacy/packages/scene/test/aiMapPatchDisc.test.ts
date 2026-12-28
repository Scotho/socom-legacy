// @vitest-environment node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, zdbMember } from '@s2u/archive';
import { aiCellIndex, decodeAiLoc, locateAiCell, parseAiMaps, type AiMaps, type AiSubMap } from '../src/index';
import { aiShadeByte, sampleAiShade } from '../src/aiShade';
import {
  AI_HEIGHT_SCALE_READING, AI_MAP_BRANCHES, AI_MAP_SORT_COUNTER_READING, aiMapImageReady, aiMapsRebuildOverlapFlags,
  MP11_SOIL_RECTS_READING, MP81_SHADE_RECTS_READING, MP82_CELL_DATA_BLOCKS_READING, MP82_SOIL11_RECTS_READING, MP82_SOIL9_RECTS_READING,
  readAiMaps, aiMapSortSpawns,
} from '../src/aiMapPatch';
import { aiCellCentre, spawnSlots, type AiSpawnRecord } from '../src/aimaps';

/**
 * AI-MAP-R0004-LOAD-PATCH on the dev disc (`SOCOM_DISC`, skipped without it -- a skip, never a pass): MP81's
 * `AIMAPS.MPS` read through the repository's readers (`parseZdb`, `zdbMember`, `parseAiMaps`) and patched as r0004
 * patches it at load (`readAiMaps`, `FUN_005294b0`'s mp81 branch, D4:L432236-432355; research 75 section 12).
 *
 * The frames: `golden/mp81-shade-ramp.json`, copied unchanged from SHADE-RAMP-FIXTURE (the Shadow machine's read of
 * SHADE-TRACE-MP81-RAMP-r0004: the ORIGINAL, r0004 under PCSX2, read per logic tick over PINE, read-only; numbers only,
 * its own `what`, `source`, `columns` and `note` fields name it). 49 consecutive ticks in three sets. Its note: the
 * located cell (`body+0xe4`) and the shade byte at row n come from the feet of row n-1 (a one-tick lag), so row n is
 * compared with the port at row n-1's feet. The FIRST row of each set has no row before it in the fixture: it cannot be
 * compared and is counted as such (3 rows), never dropped silently -- 46 of the 49 rows are compared.
 */
const disc = process.env['SOCOM_DISC'];
const path = disc ? resolve(disc, 'RUN', 'MP81.ZDB') : '';

/**
 * AI-MAP-IMAGE-WITHHELD (research 75 s12.10): whether this tree holds the tables the patch decodes from the r0004 image.
 * The private repository does; the public edition binds them empty (the export's overlay), and there each test of MP82's,
 * MP11's or MP81's patched ground is SKIPPED, its name saying why -- a skip, never a pass -- as the load holds the three
 * maps unapplied. The private module is held whole by `workflow/tests/test_public_export_ai_map_image.py`. No record of a
 * table is written in this file (H537 (b): none is published): the tests read the module's tables, whose numbers the
 * digests hold (`aiMapPatch.test.ts`, `IMAGE_TABLE_DIGESTS`; here `LOADED_SET_DIGESTS`).
 */
const HAS = { mp82: aiMapImageReady('mp82'), mp11: aiMapImageReady('mp11'), mp81: aiMapImageReady('mp81') };
const absent = (id: 'mp82' | 'mp11' | 'mp81'): string => (HAS[id] ? '' : ' (the r0004 image\'s tables absent, as in the public edition: skipped)');
const MP81 = path && existsSync(path) ? new Uint8Array(readFileSync(path)) : null;

interface Row { fc: number; feet_hex: [string, string, string]; cell_word: string; submap: number; cx: number; cz: number; byte: number }
interface Fixture { note: string; sets: { label: string; file: string; rows: Row[] }[] }
const FIXTURE = JSON.parse(readFileSync(resolve(import.meta.dirname, 'golden', 'mp81-shade-ramp.json'), 'utf8')) as Fixture;

/** A raw IEEE-754 single's bits as hex (`0x448de789`) to its value. */
function f32(hex: string): number {
  const v = new DataView(new ArrayBuffer(4));
  v.setUint32(0, Number.parseInt(hex, 16) >>> 0);
  return v.getFloat32(0);
}
const feetOf = (r: Row): [number, number, number] => [f32(r.feet_hex[0]), f32(r.feet_hex[1]), f32(r.feet_hex[2])];

/** MP81's sixteen shade records, `[map, x, z, x, z]` inclusive (r0004 image 0x64e050): the module's, held by its digest. */
const MP81_SHADE = MP81_SHADE_RECTS_READING;

describe(`AI-MAP-R0004-LOAD-PATCH on MP81's own AIMAPS.MPS${MP81 ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  const mps = MP81 ? zdbMember(MP81, parseZdb(MP81), 'AIMAPS.MPS') : null;
  const patched: AiMaps | null = mps ? readAiMaps(mps, 'MP81') : null;

  it('the fixture is the 49 rows it says, in three sets of consecutive ticks (no disc needed)', () => {
    expect(FIXTURE.sets.map((s) => s.rows.length)).toEqual([20, 9, 20]);
    for (const s of FIXTURE.sets) s.rows.forEach((r, i) => { if (i > 0) expect(r.fc).toBe(s.rows[i - 1]!.fc + 1); });
    for (const s of FIXTURE.sets) for (const r of s.rows) expect(decodeAiLoc(Number.parseInt(r.cell_word, 16))).toEqual({ map: r.submap, x: r.cx, z: r.cz });
  });

  it.skipIf(!MP81 || !HAS.mp81)('every stored cell of sub-map 0 reads soil 10' + absent('mp81'), () => {
    const s = patched!.maps[0]!;
    expect(s.cells.length).toBeGreaterThan(0);
    expect([...s.cells].filter((w) => (w & 0x1f) !== 10)).toEqual([]);
  });

  it.skipIf(!MP81 || !HAS.mp81)('every stored cell of the sixteen rectangles reads shade 1' + absent('mp81'), () => {
    expect(patched!.maps.length).toBeGreaterThanOrEqual(5);
    let cells = 0;
    const wrong: string[] = [];
    for (const [m, xa, za, xb, zb] of MP81_SHADE) {
      const s = patched!.maps[m]!;
      for (let z = Math.min(za, zb); z <= Math.max(za, zb); z++) for (let x = Math.min(xa, xb); x <= Math.max(xa, xb); x++) {
        const i = aiCellIndex(s, x, z);
        if (i < 0) continue;
        cells++;
        if (((s.cells[i]! >>> 22) & 3) !== 1) wrong.push(`${m}:${x}:${z}`);
      }
    }
    expect(cells).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });

  it.skipIf(!MP81 || !HAS.mp81)('the original\'s frames: at row n-1\'s feet the port locates row n\'s sub-map and cell, and its byte is row n\'s' + absent('mp81'), () => {
    let compared = 0, uncomparable = 0;
    const wrong: string[] = [];
    for (const set of FIXTURE.sets) {
      set.rows.forEach((row, n) => {
        // The one-tick lag (the fixture's note): row n's cell and byte are from row n-1's feet. Row 0 of a set has no
        // row n-1 in the fixture: not comparable, counted here.
        if (n === 0) { uncomparable++; return; }
        const feet = feetOf(set.rows[n - 1]!);
        const loc = locateAiCell(patched!, feet);
        compared++;
        if (!loc) { wrong.push(`${set.file}:${row.fc} none located, the original ${row.submap}:${row.cx}:${row.cz}`); return; }
        if (loc.map !== row.submap || loc.x !== row.cx || loc.z !== row.cz) wrong.push(`${set.file}:${row.fc} cell ${loc.map}:${loc.x}:${loc.z}, the original ${row.submap}:${row.cx}:${row.cz}`);
        const byte = aiShadeByte(sampleAiShade(patched!, loc, feet[0], feet[2]));
        if (byte !== row.byte) wrong.push(`${set.file}:${row.fc} byte ${byte}, the original ${row.byte}`);
      });
    }
    expect(uncomparable).toBe(3);
    expect(compared).toBe(46);
    expect(wrong).toEqual([]);
  });

  it.skipIf(!MP81)('the file as read, unpatched, does not hold the original\'s sub-map on the ramp-run-down set (the patch is what does)', () => {
    const raw = parseAiMaps(mps!);
    const set = FIXTURE.sets[0]!;
    const off = set.rows.slice(1).filter((row, n) => locateAiCell(raw, feetOf(set.rows[n]!))?.map !== row.submap);
    expect(off.length).toBeGreaterThan(0);
  });
});

/** Another map of the disc, read whole, or null without `SOCOM_DISC`. */
const disc52 = (stem: string): Uint8Array | null => {
  const p = disc ? resolve(disc, 'RUN', `${stem}.ZDB`) : '';
  return p && existsSync(p) ? new Uint8Array(readFileSync(p)) : null;
};
const MP52 = disc52('MP52');

/**
 * A branch's transcription applied directly to a freshly parsed set. MP52's and MP71's are held on the disc through this
 * (`AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER`), each map's load (`readAiMaps`) held equal to `parseAiMaps` of the same bytes;
 * MP11's load is the branch since the AI-map lane's head (LATER 2527).
 */
const branchOn = (mps: Uint8Array, id: 'mp11' | 'mp52' | 'mp71'): AiMaps => { const ai = parseAiMaps(mps); AI_MAP_BRANCHES[id](ai); return ai; };

/**
 * MP52 (The Mixer), mp52's branch (D4:L431775-431886). The five named cells -- names and cells read at the code
 * (D4:L431783-431807, the loc words and the name literals; Echo's literal is four bytes and below the strings list's
 * minimum: as the Shadow machine decoded it) -- each carry a named point of kind 1 and their cell word's bit 6 under
 * the branch (not applied at load tonight); the Shadow machine's runtime read (AI-OTHERS-r0004, theirs, not re-run here) found bit 0x40 on exactly
 * these five cells and not in the file.
 */
describe(`AI-MAP-R0004-LOAD-PATCH on MP52's own AIMAPS.MPS${MP52 ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  const mps = MP52 ? zdbMember(MP52, parseZdb(MP52), 'AIMAPS.MPS') : null;
  const raw = mps ? parseAiMaps(mps) : null, patched = mps ? branchOn(mps, 'mp52') : null;
  it.skipIf(!MP52)('tonight the load leaves MP52 as the file stores it: readAiMaps equals parseAiMaps', () => {
    expect(readAiMaps(mps!, 'MP52')).toEqual(parseAiMaps(mps!));
  });
  const NAMED = [[250, 207, 'Charlie'], [362, 202, 'Delta'], [360, 291, 'Echo'], [347, 96, 'Juliet'], [417, 308, 'Romeo']] as const;

  it.skipIf(!MP52)('the five named cells: a kind-1 point of that name at the cell on sub-map 0, and the cell word\'s bit 6', () => {
    const s = patched!.maps[0]!;
    for (const [x, z, name] of NAMED) {
      const at = s.points.filter((p) => p.loc.x === x && p.loc.z === z);
      expect(at.map((p) => [p.name, p.kind]), name).toEqual([[name, 1]]);
      const i = aiCellIndex(s, x, z);
      expect(i, `${name}'s cell is stored`).toBeGreaterThanOrEqual(0);
      expect(s.cells[i]! & 0x40, name).toBe(0x40);
    }
  });

  it.skipIf(!MP52)('the file alone does not set bit 6 on all five (the runtime read: none of them)', () => {
    const s = raw!.maps[0]!;
    expect(NAMED.filter(([x, z]) => (s.cells[aiCellIndex(s, x, z)]! & 0x40) !== 0).length).toBeLessThan(5);
  });

  it.skipIf(!MP52)('the cell edits: sub-map 6 row 32 x 30..66 soil 0 where stored, (6: 9, 22) soil 0, (0: 374, 158) soil 1', () => {
    expect(patched!.maps.length).toBeGreaterThanOrEqual(7);
    const six = patched!.maps[6]!;
    let strip = 0;
    for (let x = 30; x <= 66; x++) { const i = aiCellIndex(six, x, 32); if (i >= 0) { strip++; expect(six.cells[i]! & 0x1f, `6:${x}:32`).toBe(0); } }
    expect(strip).toBeGreaterThan(0);
    expect(six.cells[aiCellIndex(six, 9, 22)]! & 0x1f).toBe(0);
    const base = patched!.maps[0]!;
    expect(base.cells[aiCellIndex(base, 374, 158)]! & 0x1f).toBe(1);
  });
});

const MP11 = disc52('MP11'), MP71 = disc52('MP71'), MP2 = disc52('MP2');

/** A map's `AIMAPS.MPS` member, or null. */
const mpsOf = (zdb: Uint8Array | null): Uint8Array | null => (zdb ? zdbMember(zdb, parseZdb(zdb), 'AIMAPS.MPS') : null);

/**
 * MP11, mp11's branch (D4:L431720-431772): the nine rectangles (r0004 image 0x64df10, the Shadow machine's decode) read
 * soil 0 and soil 1 on every stored cell, and the two cells' heights the setter's rule (`FUN_005182f0`) -- 120 on both,
 * the value the Shadow machine reports from the original running (AI-OTHERS-r0004; theirs, not re-run here).
 */
describe(`AI-MAP-R0004-LOAD-PATCH on MP11's own AIMAPS.MPS${MP11 ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  const mps = mpsOf(MP11);
  const patched = mps ? branchOn(mps, 'mp11') : null;
  it.skipIf(!MP11 || !HAS.mp11)('the load APPLIES mp11 (the AI-map lane\'s head, LATER 2527): readAiMaps equals the branch on a fresh parse, the file its graph\'s ground' + absent('mp11'), () => {
    const { graphGround, ...cells } = readAiMaps(mps!, 'MP11');
    expect(cells).toEqual(patched);
    expect(graphGround).toEqual(parseAiMaps(mps!));   // r0004 builds the link graph before the patch (research 75 s12.11)
  });

  /**
   * The original's counts, as ATLAS's record of r0004 running on MP11 reports them (AI-OTHERS-r0004, held in
   * AI-MAP-PATCH-r0004 v4, ATLAS, private; relayed in research 75 s12.5, not re-run by the lane): of sub-map 0's cells
   * that differ from the file, soil 155 + 37 and heights 2, 120 on both; the rest only 0x20 occupancy marks. The record's
   * headline says 195 cells; its own parts sum to 194, which is what the port changes (research 75 s12.9).
   */
  it.skipIf(!MP11 || !HAS.mp11)('against the file: 155 cells between soils 0 and 1, 37 from soil 11 to 0, 2 heights to 120; 194 cells, all of sub-map 0, no other bit' + absent('mp11'), () => {
    const raw = parseAiMaps(mps!), load = readAiMaps(mps!, 'MP11');
    let soil01 = 0, soil11 = 0, heights = 0, cells = 0, other = 0;
    const perMap = load.maps.map((s, m) => {
      let n = 0;
      s.rows.forEach((r, z) => {
        for (let x = r.x0; x < r.x1; x++) {
          const i = r.first + x - r.x0, a = raw.maps[m]!.cells[i]!, b = s.cells[i]!;
          if (a === b) continue;
          n++; cells++;
          if ((a & 0x1f) !== (b & 0x1f)) { if ((a & 0x1f) === 11) soil11++; else soil01++; }
          if (((a >>> 9) & 0x3ff) !== ((b >>> 9) & 0x3ff)) { heights++; expect((b >>> 9) & 0x3ff, `${x}:${z}`).toBe(120); }
          if (((a ^ b) & ~0x1f & ~(0x3ff << 9)) !== 0) other++;
        }
      });
      return n;
    });
    expect([soil01, soil11, heights, cells, other]).toEqual([155, 37, 2, 194, 0]);
    expect(perMap.slice(1).every((n) => n === 0)).toBe(true);
  });
  /** MP11's four soil-0 and five soil-1 records, `[map, x, z, x, z]`: the module's, held by their digests. */
  const SOIL0 = MP11_SOIL_RECTS_READING.soil0, SOIL1 = MP11_SOIL_RECTS_READING.soil1;

  it.skipIf(!MP11 || !HAS.mp11)('every stored cell of the four soil-0 and five soil-1 rectangles reads its soil' + absent('mp11'), () => {
    const s = patched!.maps[0]!;
    const wrong: string[] = [];
    let cells = 0;
    expect([SOIL0.length, SOIL1.length]).toEqual([4, 5]);
    for (const [soil, rects] of [[0, SOIL0], [1, SOIL1]] as const) for (const [, xa, za, xb, zb] of rects) {
      for (let z = Math.min(za, zb); z <= Math.max(za, zb); z++) for (let x = Math.min(xa, xb); x <= Math.max(xa, xb); x++) {
        const i = aiCellIndex(s, x, z);
        if (i < 0) continue;
        cells++;
        if ((s.cells[i]! & 0x1f) !== soil) wrong.push(`${x}:${z} soil ${s.cells[i]! & 0x1f}, the rule ${soil}`);
      }
    }
    expect(cells).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });

  it.skipIf(!MP11)('cells (64, 47) and (65, 46) hold the height -16 by the setter\'s rule: 120 on both', () => {
    const s = patched!.maps[0]!;
    const f = Math.fround;
    const rule = Math.trunc(f(f(-16 - f(s.min[1])) / f(f(f(s.max[1]) - f(s.min[1])) * AI_HEIGHT_SCALE_READING)));
    for (const [x, z] of [[64, 47], [65, 46]] as const) {
      const i = aiCellIndex(s, x, z);
      expect(i).toBeGreaterThanOrEqual(0);
      expect((s.cells[i]! >>> 9) & 0x3ff, `${x}:${z}`).toBe(rule);
      expect((s.cells[i]! >>> 9) & 0x3ff, `${x}:${z}`).toBe(120);
    }
  });
});

/** MP71, mp71's branch (D4:L431889-431921): the six cells read soil 0 (the Shadow machine's runtime read: they match). */
describe(`AI-MAP-R0004-LOAD-PATCH on MP71's own AIMAPS.MPS${MP71 ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  const mps = mpsOf(MP71);
  const patched = mps ? branchOn(mps, 'mp71') : null;
  it.skipIf(!MP71)('tonight the load leaves MP71 as the file stores it: readAiMaps equals parseAiMaps', () => {
    expect(readAiMaps(mps!, 'MP71')).toEqual(parseAiMaps(mps!));
  });
  it.skipIf(!MP71)('the six cells read soil 0', () => {
    const s = patched!.maps[0]!;
    for (const [x, z] of [[231, 89], [232, 89], [197, 122], [198, 122], [174, 87], [175, 87]] as const) {
      const i = aiCellIndex(s, x, z);
      expect(i, `${x}:${z} is stored`).toBeGreaterThanOrEqual(0);
      expect(s.cells[i]! & 0x1f, `${x}:${z}`).toBe(0);
    }
  });
});

const MP82 = disc52('MP82');

/** Every stored cell of a sub-map (its rows' spans) whose word carries a bit, `x:z`, row by row. */
const withBit = (s: AiSubMap, bit: number): string[] => {
  const out: string[] = [];
  s.rows.forEach((r, z) => { for (let x = r.x0; x < r.x1; x++) if (s.cells[r.first + x - r.x0]! & (1 << bit)) out.push(`${x}:${z}`); });
  return out;
};
/** Every stored cell of a sub-map whose word carries bit 21, `x:z`. */
const bit21 = (s: AiSubMap): string[] => withBit(s, 21);

/**
 * The bit-21 pass's walk over sub-map 0, written a second time here from its rule (`FUN_0052d950`, D4:L433709-433782;
 * research 75 s12.7) and NOT through `aiMapsRebuildOverlapFlags`, so its counts are a count of their own: for each later
 * sub-map whose minimum corner lies in sub-map 0's box, the stored cells of sub-map 0 from the corner's cell over the
 * later sub-map's own cell counts. Returns the visits under each later sub-map and every visit of a cell under a marker
 * (the word's bit 7, `FUN_00516a60`), in the walk's order.
 */
function overlapWalk(ai: AiMaps): { visits: number[]; marked: { cell: string; under: number }[] } {
  const base = ai.maps[0]!, f = Math.fround;
  const visits: number[] = [], marked: { cell: string; under: number }[] = [];
  for (const other of ai.maps.slice(1)) {
    let n = 0;
    const inBox = base.min[0] <= other.min[0] && other.min[0] <= base.max[0] && base.min[2] <= other.min[2] && other.min[2] <= base.max[2];
    const x0 = Math.trunc(f(base.scale![0] * f(other.min[0] - base.min[0]))), z0 = Math.trunc(f(base.scale![1] * f(other.min[2] - base.min[2])));
    if (inBox && x0 < base.cellsX && z0 < base.cellsZ) {
      for (let z = z0; z < Math.min(z0 + other.cellsZ, base.rows.length); z++) {
        const row = base.rows[z]!;
        for (let x = Math.max(row.x0, x0); x < Math.min(row.x1, x0 + other.cellsX); x++) {
          n++;
          if (base.cells[row.first + x - row.x0]! & 0x80) marked.push({ cell: `${x}:${z}`, under: other.index });
        }
      }
    }
    visits.push(n);
  }
  return { visits, marked };
}

/**
 * MP82 (Guidance), mp82's branch (D4:L431941-432233) APPLIED at load: sub-maps 1 and 3 overlaid with the image's two
 * blocks (`FUN_00515750`), sub-map 0's soil edits, then the bit-21 pass (`FUN_0052d950`). The pins are the original's,
 * from ATLAS's record of r0004 running on MP82 (AI-MAP-PATCH-r0004 v4, ATLAS, private; sha256 5c089ae9...2a56; its
 * reading, pending review, relayed by the main controller): 2,410 cells of sub-map 0 carry bit 21 after the load, and 61
 * of them gain it against the file (the cover of the cells sub-map 3 gains in the overlay).
 *
 * The marker evidence (the outside review C72's finding; re-counted by lane-aimap-2 from the disc through `parseAiMaps`,
 * 2026-12-14, with `overlapWalk` above): the pass's 133,978 visits are 66,744 + 66,220 + 324 + 690 under sub-maps 1 to 4;
 * 18 of them are of a cell under a marker (bit 7) -- sub-map 0's nine such cells, each visited under floor3 (sub-map 1)
 * and under floor10 (sub-map 2), none under the two bridges. Each of the nine holds exactly one marker record, offset code
 * 8 (`flags & 0xf`), so `FUN_00517190` nudges none (D4:L422362-422370: the code is tested against 8). The count of nudges
 * alone cannot say that: the port reads a MISSING marker as no nudge too (`AI_MAP_OVERLAP_NO_MARKER_PLACEHOLDER`), so the
 * markers' presence and their code are asserted by themselves, and the pass's own lookup by a port-side counterfactual
 * (the nine codes rewritten to 2 on a copy: not the disc's data, and no claim about the original).
 */
describe(`AI-MAP-R0004-LOAD-PATCH on MP82's own AIMAPS.MPS${MP82 ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  const mps = mpsOf(MP82);
  const raw = mps ? parseAiMaps(mps) : null, patched = mps ? readAiMaps(mps, 'MP82') : null;

  it.skipIf(!MP82 || !HAS.mp82)('sub-map 0 carries bit 21 on 2,410 cells after the load: the file\'s 2,349, 61 gained, none lost (ATLAS v4)' + absent('mp82'), () => {
    const after = new Set(bit21(patched!.maps[0]!)), before = new Set(bit21(raw!.maps[0]!));
    expect(after.size).toBe(2410);
    expect(before.size).toBe(2349);
    expect([...after].filter((k) => !before.has(k)).length).toBe(61);
    expect([...before].filter((k) => !after.has(k))).toEqual([]);
  });

  it.skipIf(!MP82)('no other sub-map carries bit 21 after the pass', () => {
    expect(patched!.maps.slice(1).map((s) => bit21(s).length)).toEqual([0, 0, 0, 0]);
  });

  it.skipIf(!MP82 || !HAS.mp82)('the load carries the file\'s set as its link graph\'s ground (r0004 builds the graph before the patch, research 75 s12.11)' + absent('mp82'), () => {
    expect(patched!.graphGround).toEqual(raw);
  });

  it.skipIf(!MP82 || !HAS.mp82)('sub-maps 1 and 3 hold the two blocks, rows and cells word for word; sub-map 3 grows from 45 cells to 106, its second array kept' + absent('mp82'), () => {
    for (const b of MP82_CELL_DATA_BLOCKS_READING) {
      const s = patched!.maps[b.map]!;
      expect(s.rows, `sub-map ${b.map}`).toEqual(b.rows.map(([x0, x1, first]) => ({ x0, x1, first })));
      expect([...s.cells], `sub-map ${b.map}`).toEqual([...b.cells]);
    }
    expect([raw!.maps[1]!.cells.length, raw!.maps[3]!.cells.length]).toEqual([72, 45]);
    expect([patched!.maps[1]!.cells.length, patched!.maps[3]!.cells.length]).toEqual([72, 106]);
    expect(patched!.maps[3]!.cellsB).toEqual(raw!.maps[3]!.cellsB);
    // Sub-map 1's rows are the file's already; its 72 words are not.
    expect(patched!.maps[1]!.rows).toEqual(raw!.maps[1]!.rows);
    expect([...patched!.maps[1]!.cells].filter((w, i) => w !== raw!.maps[1]!.cells[i]).length).toBe(72);
  });

  it.skipIf(!MP82 || !HAS.mp82)('sub-map 0\'s soil edits: the 55 soil-11 cells of (105, 75) 36 x 9 turn soil 0; the two flag-4 tables find no soil-1 cell on the disc' + absent('mp82'), () => {
    const s = patched!.maps[0]!, f0 = raw!.maps[0]!;
    let turned = 0;
    for (let z = 75; z < 84; z++) for (let x = 105; x < 141; x++) {
      const i = aiCellIndex(s, x, z);
      if (i < 0) continue;
      expect(s.cells[i]! & 0x1f, `${x}:${z}`).not.toBe(11);
      if ((f0.cells[i]! & 0x1f) === 11) { turned++; expect(s.cells[i], `${x}:${z}`).toBe((f0.cells[i]! & ~0x1f) >>> 0); }
    }
    expect(turned).toBe(55);
    // Flag 4 rewrites a soil-1 cell only (FUN_0053b630); the tables' rectangles store 147 and 46 cells on MP82's file and
    // none is soil 1, so neither pass changes a word here -- ATLAS's v4 record: sub-map 0's soil exact under that rule.
    for (const [rects, stored] of [[MP82_SOIL11_RECTS_READING, 147], [MP82_SOIL9_RECTS_READING, 46]] as const) {
      let n = 0;
      for (const [, xa, za, xb, zb] of rects) {
        for (let z = Math.min(za, zb); z <= Math.max(za, zb); z++) for (let x = Math.min(xa, xb); x <= Math.max(xa, xb); x++) {
          const i = aiCellIndex(f0, x, z);
          if (i < 0) continue;
          n++;
          expect(f0.cells[i]! & 0x1f, `${x}:${z}`).not.toBe(1);
          expect(s.cells[i], `${x}:${z}`).toBe(f0.cells[i]);
        }
      }
      expect(n).toBe(stored);
    }
  });

  /** Sub-map 0's nine cells under a marker (the word's bit 7), `x:z`, in the walk's order. */
  const MARKED = ['54:32', '212:146', '90:153', '202:158', '134:164', '87:170', '229:265', '77:301', '93:304'];

  it.skipIf(!MP82)('the walk, counted a second time: 66,744 + 66,220 + 324 + 690 = 133,978 visits; 18 of a cell under a marker -- sub-map 0\'s nine, each under floor3 and under floor10', () => {
    for (const ai of [raw!, patched!]) {   // the load writes no bit 7 on sub-map 0: the file and the loaded set agree
      const { visits, marked } = overlapWalk(ai);
      expect(visits).toEqual([66744, 66220, 324, 690]);
      expect(visits.reduce((a, b) => a + b, 0)).toBe(133978);
      expect(marked.length).toBe(18);
      for (const under of [1, 2]) expect(marked.filter((m) => m.under === under).map((m) => m.cell), `under sub-map ${under}`).toEqual(MARKED);
      expect(marked.filter((m) => m.under !== 1 && m.under !== 2)).toEqual([]);
      expect(withBit(ai.maps[0]!, 7), 'every cell of sub-map 0 under a marker is walked').toEqual(MARKED);
    }
  });

  it.skipIf(!MP82)('each of the nine holds its marker -- one record of sub-map 0 at the cell, the +8 word read, offset code 8: presence and code, apart from the nudge count', () => {
    for (const ai of [raw!, patched!]) {
      const s = ai.maps[0]!;
      expect(ai.maps.map((m) => m.markers.length)).toEqual([9, 0, 0, 0, 0]);
      for (const cell of MARKED) {
        const [x, z] = cell.split(':').map(Number) as [number, number];
        const at = s.markers.filter((m) => m.loc.x === x && m.loc.z === z);   // FUN_00533e80: by x and z alone
        expect(at.length, `${cell}: a marker at the cell`).toBe(1);
        expect(typeof at[0]!.flags, `${cell}: its +8 word`).toBe('number');
        expect(at[0]!.flags! & 0xf, `${cell}: its offset code`).toBe(8);
      }
    }
  });

  it.skipIf(!MP82)('so the pass nudges none, and none falls off-box; run again on the loaded set it marks the same 2,410', () => {
    const again = readAiMaps(mps!, 'MP82');
    const r = aiMapsRebuildOverlapFlags(again);
    expect(r.outside).toBe(0);
    expect(r.nudged).toBe(0);
    expect(r.walked).toBe(133978);   // the review's F3: the count the note cites, held here
    expect(bit21(again.maps[0]!)).toEqual(bit21(patched!.maps[0]!));
  });

  it.skipIf(!MP82)('the zero is the code\'s, not a missed lookup: with the nine markers\' code rewritten to 2 (a port-side counterfactual), the pass nudges all 18 visits', () => {
    const turned = readAiMaps(mps!, 'MP82');
    for (const m of turned.maps[0]!.markers) m.flags = ((m.flags! & ~0xf) | 2) >>> 0;
    const r = aiMapsRebuildOverlapFlags(turned);
    expect(r.walked).toBe(133978);
    expect(r.nudged).toBe(18);
  });

  it.skipIf(!MP82)('every sub-map\'s scale is the file\'s 1 / cell size (0x3dcccccd, 75 s3)', () => {
    for (const s of raw!.maps) expect(s.scale, s.name).toEqual([Math.fround(0.1), Math.fround(0.1)]);
  });
});

const MP10 = disc52('MP10'), MP73 = disc52('MP73');

/**
 * MP10 (Blood Lake) and MP73 (Sandstorm), their branches (D4:L431703-431718, D4:L431924-431938): one record's flags, then
 * the whole spawn list sorted (`FUN_00533060` -> `FUN_00535580`), a quicksort whose pivots a counter at r0004 0x64e120
 * jitters (-4 in the image, stepped twice a partition, wrapped in -4..4). Both are applied at load since 2026-12-22, from
 * `AI_MAP_SORT_COUNTER_READING`. The cross-check is ATLAS's: its emulation of the original's instructions over the
 * disc's records (lead L174, `docs/atlas/LEADS.md`; [emu], not the game running) moves MP10's key-0 entry 7 from the cell at
 * (1611, 640) to (1261, 690) and gives 4 orders on MP10 and 6 on MP73 over the counter's states.
 */
describe(`the spawn sort on MP10's and MP73's own lists${MP10 && MP73 ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  /**
   * The list after the branch's flag write (the rule mp10 / mp73 apply, low 4 bits | bits), not yet sorted. NOTE (the
   * outside review C72's later note): this helper RESTATES the write and hands the list to the sorter, so the two tests
   * that take a counter from it hold the SORT over the disc's lists -- not production's write (`markSpawn`, scene
   * `aiMapPatch.ts`, which also re-derives `side`, `twin` and `facing`); a regression there would pass them. The branches
   * themselves, write and sort, are held on the disc by the last test of this block, at the one counter production can
   * start from (`AI_MAP_SORT_COUNTER_READING`); the load runs both.
   */
  const written = (zdb: Uint8Array, x: number, z: number, bits: number): { ai: AiMaps; list: AiSpawnRecord[] } => {
    const ai = parseAiMaps(mpsOf(zdb)!);
    const r = ai.spawns.find((s) => s.loc.x === x && s.loc.z === z)!;
    r.flags = ((r.flags & 0xffff0000) | (r.flags & 0xf) | bits) >>> 0;
    return { ai, list: ai.spawns };
  };
  const key = (r: AiSpawnRecord): number => (r.flags & 0xffff) >>> 4;

  const locWord = (r: AiSpawnRecord): number => (r.loc.z * 0x80000 + r.loc.x * 0x40 + r.loc.map) >>> 0;
  const hex = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');
  const sha = (t: string): string => createHash('sha256').update(t).digest('hex');

  it.skipIf(!MP10)('MP10 is applied: the load\'s list is the branch\'s, from the first load after a boot (loc digest c9bb64f6249bde14, research 75 s12.8); no cell changes; 24 slots and 24 twins a side, where the file has 25 and 23 on side 0', () => {
    const file = parseAiMaps(mpsOf(MP10!)!), branch = parseAiMaps(mpsOf(MP10!)!), ai = readAiMaps(mpsOf(MP10!)!, 'MP10');
    AI_MAP_BRANCHES.mp10(branch);
    expect(ai.spawns).toEqual(branch.spawns);
    expect(sha(ai.spawns.map((r) => hex(locWord(r))).join(',')).slice(0, 16)).toBe('c9bb64f6249bde14');
    expect(ai.maps).toEqual(file.maps);
    const sides = (a: AiMaps): number[] => [spawnSlots(a, 0).length, spawnSlots(a, 0, true).length, spawnSlots(a, 1).length, spawnSlots(a, 1, true).length];
    expect([sides(file), sides(ai)]).toEqual([[25, 23, 24, 24], [24, 24, 24, 24]]);
  });

  it.skipIf(!MP73)('MP73 is applied: the load\'s list is the branch\'s; no cell changes; 24 slots and 24 twins a side, where the file has 25 twins on side 0 and 23 on side 1; each side\'s first slot and twin moves', () => {
    const file = parseAiMaps(mpsOf(MP73!)!), branch = parseAiMaps(mpsOf(MP73!)!), ai = readAiMaps(mpsOf(MP73!)!, 'MP73');
    AI_MAP_BRANCHES.mp73(branch);
    expect(ai.spawns).toEqual(branch.spawns);
    expect(ai.maps).toEqual(file.maps);
    const sides = (a: AiMaps): number[] => [spawnSlots(a, 0).length, spawnSlots(a, 0, true).length, spawnSlots(a, 1).length, spawnSlots(a, 1, true).length];
    expect([sides(file), sides(ai)]).toEqual([[24, 25, 24, 23], [24, 24, 24, 24]]);
    const firsts = (a: AiMaps): string[] => ([[0, false], [0, true], [1, false], [1, true]] as const)
      .map(([side, twins]) => { const { loc } = spawnSlots(a, side, twins)[0]!.record; return `${loc.x},${loc.z}`; });
    expect([firsts(file), firsts(ai)]).toEqual([['232,205', '224,205', '105,128', '79,159'], ['212,227', '217,219', '88,158', '105,115']]);
  });

  /**
   * The ORIGINAL running, the same capture's loads 1 and 2: MP73 played twice in one cold boot, the counter -4 before the
   * first and -1 after, then 2 after the second. The first is what the load gives (`AI_MAP_SORT_COUNTER_READING`), whole.
   */
  it.skipIf(!MP73)('MP73 against the original running: the load gives the first match\'s 96 records, order, flags and third word; from the counter it had then (-1) the sort gives the second match\'s', () => {
    const digest = (l: readonly AiSpawnRecord[]): string => sha(l.map((r) => `${hex(locWord(r))}:${hex(r.flags)}:${hex(r.word)}`).join(','));
    const ai = readAiMaps(mpsOf(MP73!)!, 'MP73');
    expect(digest(ai.spawns)).toBe('fe32129374a57e5e7f2d13c78a352b48b5d3797740e0b87daced5757064edc02');
    const flagged = new Map(ai.spawns.map((r) => [`${locWord(r)}:${r.word}`, r]));   // production's flag write; its order undone
    const inFileOrder = (): AiSpawnRecord[] => parseAiMaps(mpsOf(MP73!)!).spawns.map((r) => flagged.get(`${locWord(r)}:${r.word}`)!);
    const first = inFileOrder(), second = inFileOrder();
    expect(new Set(first).size).toBe(96);
    expect(aiMapSortSpawns(first, -4)).toBe(-1);
    expect(digest(first)).toBe(digest(ai.spawns));
    expect(aiMapSortSpawns(second, -1)).toBe(2);
    expect(digest(second)).toBe('3b3d8cb237ab01ee93c137d55ac81a7a358839e7db271313d6b0e73d66ea0230');
  });

  /**
   * The ORIGINAL running (r0004 under PCSX2, read-only over PINE; the Shadow machine's J2 C7, 2026-12-22, load 3 of one cold
   * boot): MP10's 96 records in memory after the load, the counter at 0x64e120 being 2 before it and -2 after. The digest is
   * sha256 over the comma-joined `loc:flags:word` of the dumped 1152 bytes, so it holds the order and every word and spells none.
   */
  it.skipIf(!MP10)('MP10 against the original running, from the counter it had (2): all 96 records equal, order, flags and third word; the counter ends at -2', () => {
    const ai = parseAiMaps(mpsOf(MP10!)!);
    AI_MAP_BRANCHES.mp10(ai);                                            // production's flag write; its order is undone here
    const flagged = new Map(ai.spawns.map((r) => [`${locWord(r)}:${r.word}`, r]));
    const list = parseAiMaps(mpsOf(MP10!)!).spawns.map((r) => flagged.get(`${locWord(r)}:${r.word}`)!);
    expect(new Set(list).size).toBe(96);
    expect(aiMapSortSpawns(list, 2)).toBe(-2);
    expect(sha(list.map((r) => `${hex(locWord(r))}:${hex(r.flags)}:${hex(r.word)}`).join(','))).toBe('49288bb262cf99119e60cd4ece52d57b49b6b4d5be983772aec0fa16369c00d8');
  });

  it.skipIf(!MP10)('MP10 at the image\'s counter, -4: the key-0 list\'s entry 7 moves from the cell at (1611, 640) to (1261, 690) (ATLAS\'s emulation, L174)', () => {
    const file = parseAiMaps(mpsOf(MP10!)!), { ai, list } = written(MP10!, 164, 67, 0x10);
    aiMapSortSpawns(list, -4);
    const at = (r: AiSpawnRecord): number[] => aiCellCentre(ai.maps[r.loc.map]!, r.loc.x, r.loc.z).map((v) => Math.round(v));
    expect(at(file.spawns.filter((r) => key(r) === 0)[7]!)).toEqual([1611, 640]);
    expect(at(list.filter((r) => key(r) === 0)[7]!)).toEqual([1261, 690]);
  });

  it.skipIf(!MP10 || !MP73)('over the counter\'s nine states: 4 orders on MP10, 6 on MP73 (L174); every one the 96 records sorted by key', () => {
    for (const [zdb, x, z, bits, want] of [[MP10!, 164, 67, 0x10, 4], [MP73!, 105, 115, 0x30, 6]] as const) {
      const orders = new Set<string>();
      for (let c = -4; c <= 4; c++) {
        const { list } = written(zdb, x, z, bits);
        aiMapSortSpawns(list, c);
        expect(list.length).toBe(96);
        expect(list.every((r, i) => i === 0 || key(list[i - 1]!) <= key(r))).toBe(true);
        orders.add(list.map((r) => `${r.loc.map}:${r.loc.x}:${r.loc.z}`).join(' '));
      }
      expect(orders.size).toBe(want);
    }
  });

  it.skipIf(!MP10 || !MP73)('the branches themselves (production\'s flag write, then the sort from the placeholder counter): the list this file\'s own write gives there; the one record re-keyed, its side and twin re-derived, no other word changed', () => {
    const words = (l: readonly AiSpawnRecord[]): string[] => l.map((r) => `${r.loc.map}:${r.loc.x}:${r.loc.z}:${r.flags.toString(16)}:${r.word.toString(16)}`);
    for (const [zdb, id, x, z, bits, from, to] of [[MP10!, 'mp10', 164, 67, 0x10, 0, 1], [MP73!, 'mp73', 105, 115, 0x30, 1, 3]] as const) {
      const file = parseAiMaps(mpsOf(zdb)!), ai = parseAiMaps(mpsOf(zdb)!);
      AI_MAP_BRANCHES[id](ai);
      const { list } = written(zdb, x, z, bits);
      aiMapSortSpawns(list, AI_MAP_SORT_COUNTER_READING);
      expect(words(ai.spawns), id).toEqual(words(list));
      const at = (r: AiSpawnRecord): boolean => r.loc.x === x && r.loc.z === z;
      expect(file.spawns.filter(at).length, `${id}: one record at the cell`).toBe(1);
      const was = file.spawns.find(at)!, now = ai.spawns.find(at)!;
      expect([key(was), key(now)], id).toEqual([from, to]);
      expect(now.flags, id).toBe(((was.flags & 0xffff0000) | (was.flags & 0xf) | bits) >>> 0);
      expect([now.side, now.twin, now.facing], id).toEqual([(bits >>> 5) & 1, (bits & 0x10) !== 0, was.flags & 7]);
      // Nothing else is written: the other 95 records are the file's, whole, in some order.
      const rest = (l: readonly AiSpawnRecord[]): string[] => words(l.filter((r) => !at(r))).sort();
      expect(rest(ai.spawns), id).toEqual(rest(file.spawns));
      expect(ai.spawns.length, id).toBe(96);
    }
  });
});

/**
 * [reading] The three applied maps' sets as the load leaves them, each whole by one digest: sha256 over every sub-map's
 * index, rows and cell words, as JSON. Taken 2026-12-14 on the dev disc at the AI-map lane's head, BEFORE mp81's table
 * moved from `aiMapPatch.ts` into the image module (LATER 2575) and before the tests' record literals gave way to the
 * module's tables: the private tree loads the same cells before and after. A digest holds every word and spells none
 * (AI-MAP-IMAGE-WITHHELD, research 75 s12.10). Evidence kind: the port's own load on the disc, pinned -- not the original.
 */
const LOADED_SET_DIGESTS = {
  MP81: '7dc3dfd1b9dba38d36842dbb104a34901c02905ce6a506fbec0ac889d0ed73cc',
  MP82: '25c2dba99952f0db5dfa2c794f11cbf45dfb8bd961c1fd93328d40d2aeba6f58',
  MP11: 'ef0de9fdf08fb967f31f143f1105d66bbef8280db5fbb08862190768f2e563c3',
} as const;

describe(`the applied maps' loaded sets, whole, by digest${MP81 && MP82 && MP11 ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  it.skipIf(!MP81 || !MP82 || !MP11 || !HAS.mp82 || !HAS.mp11 || !HAS.mp81)('MP81 (31,910 cells), MP82 (74,856) and MP11 (41,732) load to the pinned sets' + (HAS.mp82 && HAS.mp11 ? absent('mp81') : HAS.mp82 ? absent('mp11') : absent('mp82')), () => {
    const got: Record<string, string> = {}, cells: Record<string, number> = {};
    for (const [stem, zdb] of [['MP81', MP81!], ['MP82', MP82!], ['MP11', MP11!]] as const) {
      const ai = readAiMaps(mpsOf(zdb)!, stem);
      got[stem] = createHash('sha256').update(JSON.stringify(ai.maps.map((s) => [s.index, s.rows, [...s.cells]]))).digest('hex');
      cells[stem] = ai.maps.reduce((n, s) => n + s.cells.length, 0);
    }
    expect(cells).toEqual({ MP81: 31910, MP82: 74856, MP11: 41732 });
    expect(got).toEqual(LOADED_SET_DIGESTS);
  });
});

/** An unlisted live map (MP2, Frostfire): `readAiMaps` gives exactly what `parseAiMaps` gives. */
describe(`AI-MAP-R0004-LOAD-PATCH leaves MP2 as the file stores it${MP2 ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  it.skipIf(!MP2)('readAiMaps(MP2) equals parseAiMaps of the same bytes, word for word', () => {
    const mps = mpsOf(MP2)!;
    expect(readAiMaps(mps, 'MP2')).toEqual(parseAiMaps(mps));
  });
});
