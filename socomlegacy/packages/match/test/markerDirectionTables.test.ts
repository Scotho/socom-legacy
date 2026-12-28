import { describe, expect, it } from 'vitest';
import { aiMarkerDirection } from '@s2u/scene';
import { actionDirVec } from '../src/hostagePath';

/**
 * One table of the original, transcribed twice: an offset code's unit direction on the ground -- r0004's `FUN_005193f0`
 * (D4:L423529-423588), r0001's `FUN_00519130` (D:L386473-386531). The scene's load patch moves a marked cell's centre
 * along it (`aiMarkerDirection`, scene `aiMapPatch.ts`, for `FUN_00517190`), the planner an action's endpoint
 * (`actionDirVec`, `hostagePath.ts`, for WalkLine). Held equal here code by code, bit for bit (the outside review C72's
 * later note on the AI-map lane), so neither can drift from the other. Code 8 is each caller's "none", tested for before
 * the table is asked (D4:L422366; D:L403393-403401). A unit test of the two transcriptions against each other: no disc,
 * and no evidence of the original beyond the two readings it compares.
 */
describe('the marker direction table: the scene\'s and the planner\'s transcriptions agree', () => {
  it('codes 0-7 and 9-15: the same (x, z) from both, fifteen codes compared', () => {
    let compared = 0;
    for (let code = 0; code < 16; code++) {
      if (code === 8) continue;
      const planner = actionDirVec(code);
      expect(planner, `code ${code}: the planner's`).toBeDefined();
      expect([...planner!], `code ${code}`).toEqual(aiMarkerDirection(code));
      compared++;
    }
    expect(compared).toBe(15);
  });

  it('the table is not flat: the eight directions differ, the diagonals at 0x3f3504f3 on each axis, 9-15 code 0\'s', () => {
    const eight = [0, 1, 2, 3, 4, 5, 6, 7].map((code) => aiMarkerDirection(code));
    expect(new Set(eight.map((d) => d.join(','))).size).toBe(8);
    const diagonal = new Float32Array(new Uint32Array([0x3f3504f3]).buffer)[0]!;
    expect(eight.map(([x, z]) => [Math.sign(x), Math.sign(z)])).toEqual([[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]]);
    for (const code of [1, 3, 5, 7]) expect(eight[code]!.map(Math.abs), `code ${code}`).toEqual([diagonal, diagonal]);
    for (const code of [0, 2, 4, 6]) expect(eight[code]!.map(Math.abs).sort(), `code ${code}`).toEqual([0, 1]);
    for (let code = 9; code < 16; code++) expect(aiMarkerDirection(code), `code ${code}`).toEqual(aiMarkerDirection(0));
  });

  it('code 8: the planner gives none; the scene\'s table, never asked for it, gives code 0\'s', () => {
    expect(actionDirVec(8)).toBeUndefined();
    expect(aiMarkerDirection(8)).toEqual(aiMarkerDirection(0));
  });
});
