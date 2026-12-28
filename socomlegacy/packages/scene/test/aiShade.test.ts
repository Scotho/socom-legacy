// BODY-SHADE (R1824 (1)(b); research 200): the AI map's shade under a body's feet -- the sampler (FUN_0052ce10 /
// FUN_0052d290), the byte (FUN_005af930) and the scale (FUN_003b6d10), as BRIEF-BODY-SHADE-TERM transcribes them
// (reading, pending review). Red first (the module absent), then green.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { aiCellIndex, aiMapsFromZdb, locateAiCell, type AiMaps, type AiSubMap } from '../src/index';
import { AI_SHADE_BYTE_NEW, AI_SHADE_CONTROLS_READING, AI_SHADE_INSIDE_PLACEHOLDER, AI_SHADE_OWN_UNSTORED_PLACEHOLDER, AiBodyShade, aiCellShade, aiShadeByte, aiShadeScale, sampleAiShade } from '../src/aiShade';

const f = Math.fround;
/** A 4 x 3 grid of 10-unit cells from (0, 0); `v[z][x]` the shade value 0..3, null a cell the grid does not store. */
function grid(v: (number | null)[][], index = 0): AiSubMap {
  const cellsZ = v.length, cellsX = v[0]!.length;
  const rows: AiSubMap['rows'] = []; const words: number[] = [];
  for (let z = 0; z < cellsZ; z++) {
    // a row stores one run [x0, x1): a null at an end shortens it; a null inside is not expressible -- the tests put nulls at the ends
    let x0 = 0, x1 = cellsX;
    while (x0 < cellsX && v[z]![x0] === null) x0++;
    while (x1 > x0 && v[z]![x1 - 1] === null) x1--;
    rows.push({ x0, x1, first: words.length });
    for (let x = x0; x < x1; x++) words.push((0x80000001 | ((v[z]![x]! & 3) << 22)) >>> 0);
  }
  return { index, name: 'test', id: 0, flags: 0, min: [0, 0, 0], max: [cellsX * 10, 10, cellsZ * 10], cellsX, cellsZ, cellSize: [10, 10], param: 0.5, stamp: 0,
    rows, cells: new Uint32Array(words), cellsB: new Uint32Array(words.length), points: [], markers: [], links: [], zones: [], spawns: [], lines: [] };
}
const maps = (...subs: AiSubMap[]): AiMaps => ({ version: 2, maps: subs, links: { words: 0, records: 0 }, spawns: [] });
const L = (x: number, z: number, map = 0) => ({ map, x, z });

describe('BODY-SHADE: the sampler on a hand-made grid (FUN_0052ce10, FUN_0052d290)', () => {
  const g = maps(grid([[0, 3, 3, 0], [3, 3, 0, 0], [0, 0, 0, 3]]));
  it('the value is bits 22-23 of the cell word (FUN_0052d270)', () => {
    expect(aiCellShade(0x80000001 | (3 << 22))).toBe(3);
    expect(aiCellShade(0x80000001 | (1 << 22) | (1 << 24))).toBe(1);
  });
  it('at a cell centre: the cell alone, x 1/3', () => {
    expect(sampleAiShade(g, L(1, 0), 15, 5)).toBe(f(3 * f(1 / 3)));
    expect(sampleAiShade(g, L(2, 1), 25, 15)).toBe(0);
  });
  it('between two centres: the bilinear mean -- halfway from (1,1) value 3 to (2,1) value 0 is 1.5, then x 1/3 = 0.5', () => {
    expect(sampleAiShade(g, L(1, 1), 19.999, 15)).toBeCloseTo(0.5, 3);
    expect(sampleAiShade(g, L(1, 1), 17.5, 15)).toBeCloseTo((0.75 * 3) / 3, 5);
  });
  it('the neighbours on the near sides: below and left of the centre take x-1 and z-1', () => {
    // (1,1) = 3, (0,1) = 3, (1,0) = 3, (0,0) = 0: a quarter in on both axes toward -x, -z -- (0,0) weighs 0.25 x 0.25
    expect(sampleAiShade(g, L(1, 1), 12.5, 12.5)).toBeCloseTo(((1 - 0.0625) * 3) / 3, 5);
  });
  it('a neighbour not stored is left out: weight under 0.98 -- the sum divided by it', () => {
    const h = maps(grid([[3, 3, null], [3, 3, 3]]));
    // at (1,0) a quarter toward +x: (2,0) is not stored; weight 0.75 < 0.98 -- 0.75 x 3 / 0.75 = 3, x 1/3 = 1
    expect(sampleAiShade(h, L(1, 0), 17.5, 5)).toBeCloseTo(1, 5);
  });
  it('a neighbour not stored, weight 0.98 or over: NOT divided (the sum alone)', () => {
    const h = maps(grid([[3, 3, null], [3, 3, 3]]));
    // 0.01 of a cell toward +x: the lost weight 0.01, weight 0.99 -- 0.99 x 3, x 1/3 = 0.99 (not 1)
    const s = sampleAiShade(h, L(1, 0), 15.1, 5);
    expect(s).toBeCloseTo(0.99, 4);
    expect(s).toBeLessThan(1);
  });
  it('the fallbacks are opposite: no such sub-map is full shade (1.0), the cell off the grid none (0.0)', () => {
    expect(sampleAiShade(g, L(1, 1, 5), 15, 15)).toBe(1);
    expect(sampleAiShade(g, L(9, 1), 95, 15)).toBe(0);
    expect(sampleAiShade(g, L(1, -1), 15, -5)).toBe(0);
  });
  it('(a) the fraction from the low edge: at exactly 0.5 the own weight is 1 and the -1 neighbour\'s 0 -- a missing -1 neighbour changes nothing', () => {
    const h = maps(grid([[null, 3, 3], [3, 3, 3]]));
    expect(sampleAiShade(h, L(1, 0), 15, 5)).toBe(f(3 * f(1 / 3)));
    expect(sampleAiShade(h, L(1, 0), 14.9, 5)).toBeCloseTo(0.99, 5);      // f 0.49: -1 side, (0,0) missing; weight 0.99, NOT divided
  });
  it('(b) the own cell is not tested: a kept cell the grid does not store keeps its weight (its value AI_SHADE_OWN_UNSTORED_PLACEHOLDER)', () => {
    const h = maps(grid([[null, 3, 3], [3, 3, 3]]));
    expect(AI_SHADE_OWN_UNSTORED_PLACEHOLDER).toBe(0);
    // own (0,0) unstored, value 0 at weight 1 (the centre): 0
    expect(sampleAiShade(h, L(0, 0), 5, 5)).toBe(0);
  });
  it('the own cell: the value x the x weight, THEN x the z weight, single precision each step (FUN_0052ff30 D4:L434996-434997)', () => {
    // every other cell 0, so the sum is the own cell's alone: value 3 at weights 0.5025 and 0.5025, 0.5075, 0.51, 0.5125
    const h = maps(grid([[0, 0, 0], [0, 3, 0], [0, 0, 0]])), third = f(1 / 3);
    const weight = (p: number): number => f(f(f(p - f(0 + f(1 * 10))) * f(1 / 10)) + 0.5);      // feet in cell 1, under half: f + 0.5
    let apart = 0;
    for (let i = 1; i < 50; i++) for (let j = 1; j < 50; j++) {
      const x = f(10 + i / 10), z = f(10 + j / 10), wx = weight(x), wz = weight(z);
      const source = f(f(f(3 * wx) * wz) * third), weightsFirst = f(f(3 * f(wx * wz)) * third);
      expect(sampleAiShade(h, L(1, 1), x, z), `${x}, ${z}`).toBe(source);
      if (source !== weightsFirst) apart++;
    }
    expect(apart, 'feet where the two orders differ').toBeGreaterThan(0);
  });
  it('the neighbours: the two weights first, then the value (D:L396741-396743 and its two fellows)', () => {
    const third = f(1 / 3), weight = (p: number): number => f(f(f(p - 10) * f(1 / 10)) + 0.5);
    const only = (x: number, z: number): AiMaps => maps(grid([0, 1, 2].map((gz) => [0, 1, 2].map((gx) => (gx === x && gz === z ? 3 : 0)))));
    let apart = 0;
    for (let i = 1; i < 50; i += 3) for (let j = 1; j < 50; j += 3) {
      const x = f(10 + i / 10), z = f(10 + j / 10), wx = weight(x), wz = weight(z), vx = f(1 - wx), vz = f(1 - wz);
      for (const [gx, gz, a, b] of [[0, 1, vx, wz], [1, 0, wx, vz], [0, 0, vx, vz]] as const) {
        expect(sampleAiShade(only(gx, gz), L(1, 1), x, z), `${gx},${gz} at ${x}, ${z}`).toBe(f(f(3 * f(a * b)) * third));
        if (f(3 * f(a * b)) !== f(f(3 * a) * b)) apart++;
      }
    }
    expect(apart).toBeGreaterThan(0);
  });
  it('the divide has no sign test (the source\'s): a kept cell left by more than half a cell, its neighbour unstored, gives its own value', () => {
    const h = maps(grid([[null, 3, 3], [null, 3, 3], [null, 3, 3]]));
    // feet 0.6 of a cell outside (1,1) toward -x: own weight -0.1, (0,1) not stored; -0.3 / -0.1 = 3, x 1/3 = 1. With our
    // old `weight > 0` the sum stayed negative: no shade.
    expect(sampleAiShade(h, L(1, 1), 4, 15)).toBeCloseTo(1, 5);
  });
  it('OURS: a weight of exactly 0 is not divided by (feet exactly half a cell outside, the neighbour unstored): a number, never NaN', () => {
    const h = maps(grid([[null, 3, 3], [null, 3, 3], [null, 3, 3]]));
    expect(Math.abs(sampleAiShade(h, L(1, 1), 5, 15))).toBe(0);
  });
  it('a neighbour off the grid is left out like one not stored (the edge)', () => {
    const h = maps(grid([[3, 3], [3, 3]]));
    expect(sampleAiShade(h, L(0, 0), 2.5, 5)).toBeCloseTo(1, 5);      // -x of (0,0) is off the grid: weight 0.75, divided
  });
});

describe('BODY-SHADE: the byte and the scale (FUN_005af930, FUN_003b6d10)', () => {
  it('clamp, then (1 - shadow) x 127, truncated', () => {
    expect(aiShadeByte(0)).toBe(127);
    expect(aiShadeByte(1)).toBe(0);
    expect(aiShadeByte(-0.5)).toBe(127);
    expect(aiShadeByte(1.5)).toBe(0);
    expect(aiShadeByte(0.5)).toBe(63);                 // 63.5 truncated, not rounded
    expect(aiShadeByte(f(2 / 3))).toBe(42);            // 42.33
    expect(aiShadeByte(0.999)).toBe(0);                // 0.127
  });
  it('the scale is the byte x 0.007874016, single precision; the new instance\'s 0xff reads signed -1: 1.0', () => {
    expect(aiShadeScale(9)).toBe(f(9 * f(0.007874016)));
    expect(aiShadeScale(9)).not.toBe(f(9 / 127));                  // the two differ at 9: the source multiplies (D4:L333980)
    expect(aiShadeScale(127)).toBe(1);
    expect(aiShadeScale(0)).toBe(0);
    expect(aiShadeScale(45)).toBe(f(45 / 127));
    expect(aiShadeScale(AI_SHADE_BYTE_NEW)).toBe(1);
  });
});

describe('BODY-SHADE: one body\'s term (AiBodyShade)', () => {
  const g = maps(grid([[3, 3, 0, 0], [3, 3, 0, 0], [0, 0, 0, 0]]));
  it('a new body is full light until it is written', () => {
    expect(new AiBodyShade().scale).toBe(1);
  });
  it('a skipped write (no ground contact) keeps the last value', () => {
    const b = new AiBodyShade();
    expect(b.update(g, L(0, 0), [5, 0, 5], true)).toBe(0);
    expect(b.update(g, L(3, 2), [35, 0, 25], false)).toBe(0);      // no contact record: the last byte kept
    expect(b.update(g, L(3, 2), [35, 0, 25], true)).toBe(1);
  });
  it('a failed search keeps the last cell (FUN_005b7ba0)', () => {
    const b = new AiBodyShade();
    b.update(g, L(0, 0), [5, 0, 5], true);
    expect(b.update(g, null, [5, 0, 5], true)).toBe(0);
  });
  it('no cell ever located: nothing written (AI_SHADE_NO_CELL_PLACEHOLDER) -- full light', () => {
    expect(new AiBodyShade().update(g, null, [5, 0, 5], true)).toBe(1);
  });
  it('no AI maps (a menu, the armoury): full light', () => {
    expect(new AiBodyShade().update(null, L(0, 0), [5, 0, 5], true)).toBe(1);
  });
  it('the two controls as they are taken (AI_SHADE_CONTROLS_READING): the switch on, the override unset -- the map sampled', () => {
    expect(AI_SHADE_CONTROLS_READING).toEqual({ on: true, override: -1 });
    const b = new AiBodyShade();
    b.update(g, L(0, 0), [5, 0, 5], true);
    expect(b.byte).toBe(0);
  });
  it('the switch off writes 0xff, full light; an override of 0 or more is the shadow in the map\'s place (D4:L508197-508212)', () => {
    const b = new AiBodyShade();
    b.update(g, L(0, 0), [5, 0, 5], true);
    b.update(g, L(0, 0), [5, 0, 5], true, { on: false, override: -1 });
    expect([b.byte, b.scale]).toEqual([AI_SHADE_BYTE_NEW, 1]);
    b.update(g, L(0, 0), [5, 0, 5], true, { on: true, override: 0.5 });
    expect(b.byte).toBe(63);
    b.update(g, L(0, 0), [5, 0, 5], true, { on: true, override: 0 });
    expect(b.byte).toBe(127);
    b.update(g, L(0, 0), [5, 0, 5], false, { on: false, override: -1 });      // no contact record: not written, switch or no
    expect(b.byte).toBe(127);
  });
  it('the inside flag is built OFF (AI_SHADE_INSIDE_PLACEHOLDER)', () => {
    expect(AI_SHADE_INSIDE_PLACEHOLDER).toBe(false);
  });
});

// The dev disc (SOCOM_DISC): the brief's three points, every map by its own data through the repository's readers.
const disc = process.env['SOCOM_DISC'];
const zdb = (stem: string): Uint8Array | null => { const p = disc ? resolve(disc, 'RUN', `${stem}.ZDB`) : ''; return p && existsSync(p) ? new Uint8Array(readFileSync(p)) : null; };
const MP6 = zdb('MP6'), MP51 = zdb('MP51');
describe('BODY-SHADE on the dev disc (the brief\'s points)', () => {
  const scaleAt = (bytes: Uint8Array, feet: [number, number, number]): number => {
    const ai = aiMapsFromZdb(bytes); const b = new AiBodyShade();
    return b.update(ai, locateAiCell(ai, feet), feet, true);
  };
  it.skipIf(!MP6)('MP6\'s open spot (837, -30, 1901): full shade, scale 0', () => {
    expect(scaleAt(MP6!, [837, -30, 1901])).toBe(0);
  });
  it.skipIf(!MP51)('MP51 at (540, 158.9, 1456): no shade, scale 1', () => {
    expect(scaleAt(MP51!, [540, 158.9, 1456])).toBe(1);
  });
  it.skipIf(!MP6)('crossing an edge is a RAMP, not a step: MP6\'s 3 -> 2 edge along z 1898.56 (the trace\'s walk line) climbs 0 .. 42 over about one cell', () => {
    const ai = aiMapsFromZdb(MP6!);
    const bytes: number[] = [];
    for (let x = 876; x <= 896; x += 0.5) { const feet: [number, number, number] = [x, -30, 1898.56]; bytes.push(aiShadeByte(sampleAiShade(ai, locateAiCell(ai, feet)!, x, feet[2]))); }
    expect(bytes[0]).toBe(0);
    expect(bytes.at(-1)).toBe(42);
    for (let i = 1; i < bytes.length; i++) expect(bytes[i]!, `monotone at ${876 + i / 2}`).toBeGreaterThanOrEqual(bytes[i - 1]!);
    const between = bytes.filter((b) => b > 0 && b < 42);
    expect(between.length, 'values between the two flats').toBeGreaterThanOrEqual(15);       // 10 u of ramp at 0.5 u steps
    expect(Math.max(...bytes.slice(1).map((b, i) => b - bytes[i]!)), 'no step').toBeLessThanOrEqual(4);
  });
  it.skipIf(!MP6)('MP6 at (1089.03, 0, 1906.51), the original\'s reached spot-6 point: 0.36 +- 0.01', () => {
    expect(Math.abs(scaleAt(MP6!, [1089.03, 0, 1906.51]) - 0.36)).toBeLessThanOrEqual(0.01);
  });
});

// The golden trace (the original running): SHADE-TRACE-A-r0004 (ATLAS, r0004 twin, PINE per logic tick; the evidence store,
// not in git). `S2U_SHADE_TRACE` names its unpacked folder; without it the test skips (a skip, never a pass). The byte is
// u8 [u32 [A + 0x28] + 0xa0]; the port's is taken at the PREVIOUS tick's feet (`BODY_SHADE_TICK_ORDER_READING`: the write
// runs before the tick's move). R1862: trace A was read WIDE per tick, and SHADE-WEST-r0004 showed such a read misplaces
// some mixed-cell rows (a reader artefact: a tight re-read matched every tick), so a test never demands of ours a row the
// reader itself may have got wrong:
// - WHOLE-VALUE rows (all nine cells one value; the CSV's `pure3x3`): held EXACT;
// - MIXED rows: held only WITHIN THEIR BOUNDS -- the port's byte between the bytes of the 3x3 block's largest and smallest
//   value (the bound the original's byte keeps on every tick, trace A's own `in_range`). Named within them, as the record
//   names them: the two double steps (walk1 fc 11548/11549, crouch2 fc 11653/11654: "the feet jumped two steps in one
//   tick: the byte equals the formula at that step's MIDPOINT", ATLAS's ADDENDUM-mixed-cells) and one moment on two passes
//   (crouch1, crouch2 fc 11545: 43.9996 at the CSV's 3-decimal feet, the original's 44 within its half-unit).
// The mixed rows tick for tick are held on the tight-read pass (SHADE-WEST-r0004), below.
const trace = process.env['S2U_SHADE_TRACE'];
interface TraceRow { stem: string; fc: string; feet: [number, number, number]; byte: number; pure: boolean; counted: boolean }
function traceRows(dir: string): TraceRow[] {
  const out: TraceRow[] = [];
  for (const name of readdirSync(resolve(dir, 'csv'))) {
    if (name.startsWith('warm')) continue;
    const lines = readFileSync(resolve(dir, 'csv', name), 'utf8').trim().split(/\r?\n/);
    const head = lines[0]!.split(','), at = (n: string) => head.indexOf(n);
    for (const line of lines.slice(1)) {
      const c = line.split(',');
      out.push({ stem: name.replace(/\.csv$/, ''), fc: c[at('fc')]!, feet: [Number(c[at('x')]), Number(c[at('y')]), Number(c[at('z')])], byte: Number(c[at('byte_m_a0')]),
        pure: c[at('pure3x3')] === '1', counted: c[at('phase')] === 'count' && !c[at('write_state')]!.startsWith('first') });
    }
  }
  return out;
}
/** The port's byte at `feet`, and the bounds of its 3x3 block (the bytes of the block's largest and smallest value). */
function portAt(ai: AiMaps, feet: [number, number, number]): { byte: number; lo: number; hi: number } | null {
  const loc = locateAiCell(ai, feet);
  if (!loc) return null;
  const sub = ai.maps[loc.map]!;
  const vals: number[] = [];
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const i = loc.z + dz >= 0 && loc.z + dz < sub.cellsZ ? aiCellIndex(sub, loc.x + dx, loc.z + dz) : -1;
    if (i >= 0) vals.push(aiCellShade(sub.cells[i]!));
  }
  const byteOf = (v: number) => aiShadeByte(f(v * f(1 / 3)));
  return { byte: aiShadeByte(sampleAiShade(ai, loc, feet[0], feet[2])), lo: byteOf(Math.max(...vals)), hi: byteOf(Math.min(...vals)) };
}
describe('BODY-SHADE against the original running (SHADE-TRACE-A-r0004, a wide per-tick read)', () => {
  it.skipIf(!trace || !MP6 || !MP51)('whole-value rows EXACT, mixed rows within their bounds, at the previous tick\'s feet', () => {
    const maps6 = aiMapsFromZdb(MP6!), maps51 = aiMapsFromZdb(MP51!);
    let whole = 0, mixed = 0, mixedExact = 0; const wrong: string[] = [];
    let before: { byte: number; lo: number; hi: number } | null = null, stem = '';
    for (const r of traceRows(trace!)) {
      if (r.stem !== stem) { stem = r.stem; before = null; }
      const ai = r.stem.startsWith('spotsF') ? maps51 : maps6;
      if (r.counted && before) {
        if (r.pure) { whole++; if (before.byte !== r.byte) wrong.push(`whole ${r.stem}:${r.fc} ours ${before.byte} original ${r.byte}`); }
        else {
          mixed++; if (before.byte === r.byte) mixedExact++;
          if (before.byte < before.lo || before.byte > before.hi) wrong.push(`mixed out of bound ${r.stem}:${r.fc} ours ${before.byte} [${before.lo}, ${before.hi}]`);
        }
      }
      before = portAt(ai, r.feet);
    }
    console.log(`SHADE-TRACE-A: whole-value ${whole} exact; mixed ${mixed} within bounds (${mixedExact} also exact)`);
    expect(whole).toBeGreaterThan(8000);
    expect(mixed).toBeGreaterThan(4000);
    expect(wrong).toEqual([]);
  });
});

// The tight-read pass (R1862): SHADE-WEST-r0004's westT -- fp2's westward run on MP6 read again by a TIGHT per-tick reader
// (ATLAS: 532 of 532 counted ticks, 70 of 70 mixed). `S2U_SHADE_WEST` names its unpacked folder; without it the test
// skips (a skip, never a pass). Every counted tick, whole-value and mixed, held TICK FOR TICK at the previous tick's feet.
const west = process.env['S2U_SHADE_WEST'];
describe('BODY-SHADE against the original running, a tight read (SHADE-WEST-r0004 westT)', () => {
  it.skipIf(!west || !MP6)('every counted tick, mixed cells included: the byte equals the port\'s at the previous tick\'s feet', () => {
    const ai = aiMapsFromZdb(MP6!);
    const lines = readFileSync(resolve(west!, 'csv', 'westT.csv'), 'utf8').trim().split(/\r?\n/);
    const head = lines[0]!.split(','), at = (n: string) => head.indexOf(n);
    let counted = 0, mixed = 0; const wrong: string[] = [];
    let before: { byte: number; lo: number; hi: number } | null = null;
    for (const line of lines.slice(1)) {
      const c = line.split(',');
      const feet: [number, number, number] = [Number(c[at('x')]), Number(c[at('y')]), Number(c[at('z')])];
      if (c[at('phase')] === 'count' && before) {
        counted++;
        if (before.lo !== before.hi) mixed++;
        if (before.byte !== Number(c[at('byte_m_a0')])) wrong.push(`westT:${c[at('fc')]} ours ${before.byte} original ${c[at('byte_m_a0')]}`);
      }
      before = portAt(ai, feet);
    }
    expect(counted).toBe(532);
    expect(mixed).toBeGreaterThanOrEqual(70);
    expect(wrong).toEqual([]);
  });
});

// The tight trace (R1870): SHADE-TIGHT-r0004 -- ATLAS, r0004 twin, a TIGHT per-tick read only, 0 ticks missed: walk, run and
// crouch passes crossing MP6's 3 -> 2 and 2 -> 0 edges east and west, and the mixed spots M1, X1 and P3. Every counted
// tick, whole-value and mixed, held TICK FOR TICK at the previous tick's feet (ATLAS: 7,283 of 7,283; 2,945 mixed by the
// four-cell test, 4,660 by trace A's wider 3x3 test). The caveat beside the number: repeats from one state reproduce tick
// for tick, so the mixed ticks are distinct positions along repeatable passes, not independent trials.
// `S2U_SHADE_TIGHT` names its unpacked folder; without it the test skips (a skip, never a pass).
const tight = process.env['S2U_SHADE_TIGHT'];
describe('BODY-SHADE against the original running, a tight read (SHADE-TIGHT-r0004)', () => {
  it.skipIf(!tight || !MP6)('every counted tick of every pass, mixed cells included: the byte equals the port\'s at the previous tick\'s feet', () => {
    const ai = aiMapsFromZdb(MP6!);
    let counted = 0, mixed = 0; const wrong: string[] = [];
    for (const name of readdirSync(resolve(tight!, 'csv')).filter((n) => n.endsWith('.csv'))) {
      const lines = readFileSync(resolve(tight!, 'csv', name), 'utf8').trim().split(/\r?\n/);
      const head = lines[0]!.split(','), at = (n: string) => head.indexOf(n);
      let before: { byte: number; lo: number; hi: number } | null = null;
      for (const line of lines.slice(1)) {
        const c = line.split(',');
        const feet: [number, number, number] = [Number(c[at('x')]), Number(c[at('y')]), Number(c[at('z')])];
        if (c[at('phase')] === 'count' && before) {
          counted++;
          if (before.lo !== before.hi) mixed++;
          if (before.byte !== Number(c[at('byte_m_a0')])) wrong.push(`${name}:${c[at('fc')]} ours ${before.byte} original ${c[at('byte_m_a0')]}`);
        }
        before = portAt(ai, feet);
      }
    }
    console.log(`SHADE-TIGHT: ${counted} counted ticks tick for tick (${mixed} in mixed 3x3 blocks)`);
    expect(counted).toBe(7283);
    expect(mixed).toBeGreaterThan(4000);
    expect(wrong).toEqual([]);
  });
});

// The span and renormalise branches traced (R1877): SHADE-SPAN-r0004 -- a TIGHT per-tick read of r0004 on MP6 at
// seat-door's spots S1 (cell 24:50), S2 (23:94), S3 (16:71), where a neighbour lies outside its row's stored span. ATLAS:
// 1,492 of 1,492 counted ticks match the DIVIDED value; on the 1,248 renormalised ticks (sum under 0.98) the not-divided
// value matches none; the 0.98 cut bracketed by sums 0.9796/0.9799 (divided: 0, not divided would be 2) and 0.9927
// (left out, not divided: 0). Same caveat as SHADE-TIGHT: distinct positions along repeatable passes, not independent
// trials. Still not captured: S1's 0.10-0.19 west band at byte 1 (narrower than the pad's smallest step).
// `S2U_SHADE_SPAN` names its unpacked folder; without it the test skips (a skip, never a pass).
const span = process.env['S2U_SHADE_SPAN'];
describe('BODY-SHADE against the original running, the span and renormalise branches (SHADE-SPAN-r0004)', () => {
  it.skipIf(!span || !MP6)('every counted tick: the byte equals the port\'s at the previous tick\'s feet -- divided under 0.98, never the not-divided value', () => {
    const ai = aiMapsFromZdb(MP6!);
    let counted = 0, renorm = 0, notDividedDiffers = 0, keptCell = 0; const wrong: string[] = [];
    for (const name of readdirSync(resolve(span!, 'csv')).filter((n) => n.endsWith('.csv'))) {
      const lines = readFileSync(resolve(span!, 'csv', name), 'utf8').trim().split(/\r?\n/);
      const head = lines[0]!.split(','), at = (n: string) => head.indexOf(n);
      // The port's own body term (AiBodyShade): a failed search keeps the last cell (FUN_005b7ba0). s2b's walk crosses
      // x 935.263 into column 22, outside row 94's span [23, 130]: the locator finds nothing and the original keeps 23:94
      // (its own-cell word, A+0xe4), sampling the feet against that cell -- 14 counted ticks.
      const body = new AiBodyShade();
      let before: number | null = null, beforeKept = false;
      for (const line of lines.slice(1)) {
        const c = line.split(',');
        const feet: [number, number, number] = [Number(c[at('x')]), Number(c[at('y')]), Number(c[at('z')])];
        if (c[at('phase')] === 'count' && before !== null) {
          counted++;
          const original = Number(c[at('byte_m_a0')]);
          if (c[at('renorm_tm1')] === '1') {
            renorm++;
            if (Number(c[at('expected_tm1_notdivided')]) !== original) notDividedDiffers++;
          }
          if (beforeKept) keptCell++;
          if (before !== original) wrong.push(`${name}:${c[at('fc')]} ours ${before} original ${original}`);
        }
        const located = locateAiCell(ai, feet);
        body.update(ai, located, feet, true);
        before = body.byte; beforeKept = !located;
      }
    }
    console.log(`SHADE-SPAN: ${counted} counted ticks tick for tick (${renorm} renormalised, ${notDividedDiffers} where not-divided differs; ${keptCell} at feet the locator does not find, the last cell kept)`);
    expect(counted).toBe(1492);
    expect(renorm).toBe(1248);
    expect(notDividedDiffers).toBeGreaterThan(1000);
    expect(keptCell).toBe(14);
    expect(wrong).toEqual([]);
  });

  it.skipIf(!MP6)('the named spots: S2 3W3S reads 40 (divided; 64 if not); the 0.98 cut between sums 0.9799 and 0.9927', () => {
    const ai = aiMapsFromZdb(MP6!);
    const at = (x: number, z: number) => { const loc = locateAiCell(ai, [x, -30, z])!; return { loc, byte: aiShadeByte(sampleAiShade(ai, loc, x, z)) }; };
    const s2 = at(937.4731, 2072.8838);
    expect([s2.loc.x, s2.loc.z]).toEqual([23, 94]);
    expect(s2.byte).toBe(40);
    expect(at(950.059, 1629.907).byte).toBe(0); // S1 0.20 west, sum 0.9799: divided -> 0 (not divided would be 2)
    expect(at(950.188, 1629.963).byte).toBe(0); // S1 0.07 west, sum 0.9927: left out, not divided -> 0
    expect(at(947.251, 1629.589).byte).toBe(0); // S1 3 west, sum 0.6987: divided -> 0 (not divided 38)
  });
});
