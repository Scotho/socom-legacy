import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { longFirst } from '../../../vitest.order';
import { dealer, handIn, sumEntries, type EntryLine } from './support/corpusParts';
import { FRAME_PLAN_PARTS } from './uiFramePlanCorpus';
import { TWIN_PARTS, emptyLeg, sumLegs } from './uiGpuTwinCorpus';

// Product track (a test instrument): the menu corpus's two long tests split into parts lose no comparison.
describe('the menu corpus in parts', () => {
  it('deals each comparison to exactly one part, each scale evenly', () => {
    for (const parts of [1, FRAME_PLAN_PARTS, TWIN_PARTS]) {
      const deal = Array.from({ length: parts }, (_, i) => dealer(i + 1, parts)), got = Array.from({ length: parts }, () => ({ 1: 0, 4: 0 }));
      for (const [scale, n] of [[1, 131], [4, 27], [1, 6], [4, 5]] as const) {
        for (let i = 0; i < n; i++) {
          const takers = deal.map((d) => d(scale));
          expect(takers.filter(Boolean)).toHaveLength(1);
          got[takers.indexOf(true)]![scale]++;
        }
      }
      for (const scale of [1, 4] as const) expect(Math.max(...got.map((g) => g[scale])) - Math.min(...got.map((g) => g[scale]))).toBeLessThanOrEqual(1);
    }
  });

  it('gives every part\'s numbers to one hand-in, the last, and never another run\'s', () => {
    const run = `test-${process.pid}-${Date.now()}`;
    expect(handIn('x', 2, 3, { n: 2 }, run)).toBeNull();
    expect(handIn('x', 1, 3, { n: 1 }, `${run}-other`)).toBeNull();
    expect(handIn('x', 3, 3, { n: 3 }, run)).toBeNull();
    expect(handIn('x', 1, 3, { n: 1 }, run)).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
    for (const k of [2, 3]) handIn('x', k, 3, { n: k }, `${run}-other`);    // the other run closed, its folder gone
    expect(() => handIn('x', 1, 1, {}, '')).toThrow(/S2U_RUN_ID/);
  });

  it('adds the entry lines up, and refuses parts that walked different corpora', () => {
    const a: EntryLine[] = [['dlgA', 3, [2, 1]], ['dlgB', 1, [0, 1]]], b: EntryLine[] = [['dlgA', 3, [1, 1]], ['dlgB', 1, [1, 0]]];
    expect(sumEntries([a, b])).toEqual([['dlgA', 3, [3, 2]], ['dlgB', 1, [1, 1]]]);
    expect(() => sumEntries([a, [b[1]!, b[0]!]])).toThrow(/different corpora/);
  });

  it('a leg\'s sum: the counts added, the largest kept, the worst frame the first of the corpus at the largest count', () => {
    const leg = (over: object) => ({ ...emptyLeg(), ...over });
    const order = ['dlgA', 'dlgB'];
    const sum = sumLegs([
      { '1x ff': leg({ frames: 2, pixels: 10, maxAbs: [1, 0, 0, 0], atLeast: [3, 0, 0], worst: { entry: 'dlgB', frame: 1, ge1: 3 } }) },
      { '1x ff': leg({ frames: 1, pixels: 5, maxAbs: [0, 2, 0, 0], atLeast: [4, 1, 0], worst: { entry: 'dlgA', frame: 7, ge1: 3 } }), '4x ff': leg({ frames: 1 }) },
    ], order);
    expect(sum['1x ff']).toEqual(leg({ frames: 3, pixels: 15, maxAbs: [1, 2, 0, 0], atLeast: [7, 1, 0], worst: { entry: 'dlgA', frame: 7, ge1: 3 } }));
    expect(sum['4x ff']!.frames).toBe(1);
  });

  it('there is a test file for every part, and each runs its own', () => {
    for (const [stem, call, parts] of [['uiFramePlan', 'framePlanPart', FRAME_PLAN_PARTS], ['uiGpuTwin', 'twinPart', TWIN_PARTS]] as const) {
      const files = readdirSync(import.meta.dirname).filter((f) => f.startsWith(`${stem}.disc.`));
      const ran = files.map((f) => Number(new RegExp(`^${call}\\(recorder, (\\d+)\\);$`, 'm').exec(readFileSync(`${import.meta.dirname}/${f}`, 'utf8'))?.[1]));
      expect(ran.sort((x, y) => x - y), stem).toEqual(Array.from({ length: parts }, (_, i) => i + 1));
    }
  });

  it('every part starts before the rest of a run, whose own order is kept', () => {
    const here = import.meta.dirname, files = readdirSync(here).filter((f) => f.endsWith('.test.ts')).map((f) => ({ moduleId: `${here}/${f}` }));
    const parts = files.filter((f) => /(uiFramePlan|uiGpuTwin)\.disc\./.test(f.moduleId));
    expect(parts).toHaveLength(FRAME_PLAN_PARTS + TWIN_PARTS);
    expect(longFirst(files)).toEqual([...parts, ...files.filter((f) => !parts.includes(f))]);
  });
});
