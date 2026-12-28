import { expect } from '@playwright/test';
import type { ExtentRow } from './worldMergeDiscScene';

/**
 * XBOX-PERF piece 5 (product track: a test instrument). Codex on a006c208b7 (B(i)): each arm of the world merge's pixel
 * instruments takes its far plane and fallback fog from ITS OWN built world's extent (`./worldMergeDiscScene` `armWorld`,
 * as `matchMount.ts:1390-1392`), so a merge that moved the extent would move them. Each ON world's extent, far plane and
 * fog must be the OFF world's, to the float: printed `WORLD-EXTENT {map, off, on, far}`, failing where they differ.
 */
export function checkExtents(map: string, extents: readonly ExtentRow[]): void {
  expect(extentProblems(map, extents), `${map}: the extents`).toEqual([]);
}

/**
 * THE ONE EXTENT RULE (shared by the disc, isolate, light and readers specs; Codex's LATER on 849928a93c), as lines: an
 * OFF world's extent present; each ON world's min, max, far plane and fog equal to the first OFF world's; every OFF world's
 * extent (OFF AGAIN included) equal to the first's. Each ON world printed `WORLD-EXTENT {map, off, on, far}`.
 */
export function extentProblems(map: string, extents: readonly ExtentRow[]): string[] {
  const out: string[] = [];
  const off = extents.find((e) => !e.on);
  if (!off) return [`${map}: no OFF world's extent`];
  for (const on of extents.filter((e) => e.on)) {
    console.log('WORLD-EXTENT', JSON.stringify({ map, off: [off.min, off.max], on: [on.min, on.max], far: { off: off.far, on: on.far } }));
    if (JSON.stringify([on.min, on.max, on.far, on.fog]) !== JSON.stringify([off.min, off.max, off.far, off.fog])) out.push(`${map}: ON's extent, far plane or fog is not OFF's`);
  }
  for (const again of extents.filter((e) => !e.on)) {
    if (JSON.stringify([again.min, again.max]) !== JSON.stringify([off.min, off.max])) out.push(`${map}: an OFF world's extent is not the first's`);
  }
  return out;
}
