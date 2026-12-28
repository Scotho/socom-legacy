// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CENSUS_GROUPS, RUN } from './helpers/groundHoldCensus';

/** The held-frame census is nine files (`helpers/groundHoldCensus.ts`): no map may fall out of it unseen, nor be walked twice. */
const MAPS = 'MP1 MP2 MP5 MP6 MP7 MP8 MP9 MP10 MP11 MP12 MP51 MP52 MP53 MP61 MP62 MP64 MP71 MP72 MP73 MP81 MP82 MP83'.split(' ');
const inOrder = (maps: readonly string[]): string[] => [...maps].sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));

describe("the held-frame census's groups", () => {
  it('hold each of the 22 maps exactly once', () => {
    expect(inOrder(CENSUS_GROUPS.flat())).toEqual(MAPS);
  });
  it('are walked by one file each', () => {
    const files = readdirSync(new URL('.', import.meta.url)).filter((f) => /^groundHoldCensus\d*\.devdisc\.test\.ts$/.test(f));
    const walked = files.flatMap((f) => [...readFileSync(new URL(f, import.meta.url), 'utf8').matchAll(/^groundHoldCensus\((\d+)\);$/gm)].map((m) => Number(m[1])));
    expect(files).toHaveLength(CENSUS_GROUPS.length);
    expect(walked.sort((a, b) => a - b)).toEqual(CENSUS_GROUPS.map((_, i) => i + 1));
  });
  it.skipIf(!RUN)("hold every map of the disc's RUN folder", () => {
    const disc = readdirSync(RUN).filter((f) => /^MP\d+\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '').toUpperCase());
    expect(disc.length).toBeGreaterThan(0);
    expect(disc.filter((m) => !CENSUS_GROUPS.flat().includes(m))).toEqual([]);
  });
});
