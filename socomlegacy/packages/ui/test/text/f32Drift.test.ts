import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fadd, fsub } from '../../src/text/f32';

/**
 * LATER 1857 review F4: the drift guard. `@s2u/ui`'s `fadd` / `fsub` (`src/text/f32.ts`) are `@s2u/scene`'s `eeAdd` /
 * `eeSub` (`packages/scene/src/eeFloat.ts`) transcribed, since ui may load no `@s2u/scene` (`headless.test.ts`); this
 * test reads the table `packages/scene/test/eeAddSub.table.json` by path -- no `@s2u/scene` import -- whose result words
 * were computed from scene's bodies, and `packages/scene/test/eeFloat.test.ts` holds scene's to the same table
 * (`EE_ADD_SUB_NO_GUARD_READING`; reading, pending review).
 */

interface Row { readonly op: 'add' | 'sub'; readonly a: string; readonly b: string; readonly r: string; readonly note: string }
const table = JSON.parse(
  readFileSync(new URL('../../../scene/test/eeAddSub.table.json', import.meta.url), 'utf8'),
) as { rows: Row[] };

const BOX = new Float32Array(1);
const BITS = new Uint32Array(BOX.buffer);
const word = (x: number): number => { BOX[0] = x; return BITS[0]!; };
const float = (w: number): number => { BITS[0] = w >>> 0; return BOX[0]!; };

describe('ui fadd / fsub against scene\'s eeAdd / eeSub table (eeAddSub.table.json)', () => {
  it('reads the shared table', () => {
    expect(table.rows.length).toBeGreaterThanOrEqual(30);
  });

  it.each(table.rows.map((row) => [row.note, row] as const))('%s', (_note, row) => {
    const op = row.op === 'add' ? fadd : fsub;
    const got = word(op(float(Number(row.a)), float(Number(row.b))));
    expect(`0x${got.toString(16).padStart(8, '0')}`).toBe(row.r);
  });
});
