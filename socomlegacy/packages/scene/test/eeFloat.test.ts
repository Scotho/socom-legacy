import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EE_ABSORPTION_READING, EE_ADD_SUB_NO_GUARD_READING, eeAdd, eeSub, f32, fdiv, fmul, toInt } from '../src/eeFloat';

/**
 * LATER 1857 phase 1 (reading, pending review): the EE's add / sub with no guard bits (LATER 1807's audit s1.1-1.2),
 * the one measured case LATER 1806's (r0004 `CSequence::Tick` `FUN_002880d0` D4:L138608-138619 on PCSX2).
 */

const BOX = new Float32Array(1);
const BITS = new Uint32Array(BOX.buffer);
const word = (x: number): number => { BOX[0] = x; return BITS[0]!; };
const float = (w: number): number => { BITS[0] = w >>> 0; return BOX[0]!; };
const chopSub = (a: number, b: number): number => f32(a - b);

/** A deterministic float32 sampler (xorshift32): `n` values over `binades` binades from 2^lo, either sign when `signed`. */
function samples(n: number, seed: number, lo: number, binades: number, signed: boolean): number[] {
  let s = seed >>> 0;
  const next = (): number => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const e = lo + (next() % binades);
    const m = 1 + (next() & 0x7fffff) / 0x800000;
    const v = f32(m * 2 ** e);
    out.push(signed && (next() & 1) ? -v : v);
  }
  return out;
}

describe('eeSub: LATER 1806\'s measured words (r0004 FUN_002880d0 D4:L138608-138619)', () => {
  it('takes 4 ulps a 1/30 s tick at 100000.59375 (0x47c3504c -> 48 -> 44 -> 40), where the exact result chopped takes 5', () => {
    const start = float(0x47c3504c);
    expect(start).toBe(100000.59375);
    const dt = Math.fround(1 / 30);
    const ee: number[] = [], chop: number[] = [];
    let t = start, c = start;
    for (let i = 0; i < 3; i++) { t = eeSub(t, dt); c = chopSub(c, dt); ee.push(word(t)); chop.push(word(c)); }
    expect(ee).toEqual([0x47c35048, 0x47c35044, 0x47c35040]);
    expect(chop).toEqual([0x47c35047, 0x47c35042, 0x47c3503d]);
  });

  it('a double tick (2/30 s) takes 8 ulps (exact-then-chop: 9)', () => {
    const start = float(0x47c3504c);
    expect(word(eeSub(start, Math.fround(2 / 30)))).toBe(0x47c35044);
    expect(word(chopSub(start, Math.fround(2 / 30)))).toBe(0x47c35043);
  });
});

describe('eeSub against f32(a - b): the cut shows only where the smaller operand has bits below the larger\'s ulp', () => {
  it('differs when b has bits below a\'s ulp, by one result ulp, the EE larger in magnitude', () => {
    const a = 1024, b = f32(1 + 2 ** -20);       // a's ulp 2^-13; b's last bit 2^-20 is below it
    expect(eeSub(a, b)).toBe(1023);              // b cut to 1, then 1024 - 1 exactly
    expect(chopSub(a, b)).toBeLessThan(1023);
    expect(word(1023) - word(chopSub(a, b))).toBe(1);
  });

  it('agrees when b sits on a\'s grid (same exponent, or b a multiple of a\'s ulp)', () => {
    expect(eeSub(1.75, 1.5)).toBe(chopSub(1.75, 1.5));
    expect(eeSub(1024, 0.5)).toBe(chopSub(1024, 0.5));
    expect(eeSub(f32(6.64), f32(6.1))).toBe(chopSub(f32(6.64), f32(6.1)));
  });

  it('over sampled pairs: differs exactly when the smaller operand has bits below the larger\'s ulp', () => {
    const xs = samples(4000, 0x1857, -20, 40, false), ys = samples(4000, 0x1806, -20, 40, false);
    let differs = 0, mismatched = 0;
    for (let i = 0; i < xs.length; i++) {
      const a = xs[i]!, b = ys[i]!;
      const big = Math.abs(a) >= Math.abs(b) ? a : b, small = big === a ? b : a;
      const u = 2 ** (((word(big) >>> 23) & 0xff) - 150);
      const below = small % u !== 0;
      const d = eeSub(a, b) !== chopSub(a, b);
      if (d) differs++;
      if (d !== below) mismatched++;
    }
    expect(mismatched).toBe(0);
    expect(differs).toBeGreaterThan(1000);
  });
});

describe('either operand order, either sign', () => {
  it('a - b with |b| > |a| cuts a, the smaller, to b\'s grid', () => {
    const a = f32(1 + 2 ** -20), b = 1024;
    expect(eeSub(a, b)).toBe(-1023);
    expect(eeSub(a, b)).toBe(-eeSub(b, a));
  });

  it('a + b of unlike signs is the subtraction, in either order', () => {
    const a = 1024, b = f32(1 + 2 ** -20);
    expect(eeAdd(a, -b)).toBe(eeSub(a, b));
    expect(eeAdd(-b, a)).toBe(eeSub(a, b));
    expect(eeAdd(-a, b)).toBe(-eeSub(a, b));
    expect(eeSub(-a, -b)).toBe(-eeSub(a, b));
  });
});

describe('like-sign eeAdd is f32(a + b): the cut never changes an effective addition (audit s1.2)', () => {
  it('over 20,000 sampled pairs, both signs', () => {
    const xs = samples(20000, 0xadd, -30, 60, false), ys = samples(20000, 0x5eed, -30, 60, false);
    let mismatched = 0;
    for (let i = 0; i < xs.length; i++) {
      const a = xs[i]!, b = ys[i]!;
      if (eeAdd(a, b) !== f32(a + b)) mismatched++;
      if (eeAdd(-a, -b) !== f32(-a - b)) mismatched++;
      if (eeSub(a, -b) !== f32(a + b)) mismatched++;
    }
    expect(mismatched).toBe(0);
  });
});

describe('a menu-style timer (menuShell.ts:155, `fsub(timer, dt)` while > 0) at the UI tick', () => {
  const dt = f32(100 / 2997);          // menuShell.ts:149 `dt = f32(dt)` of the clock's UI_TICK_SECONDS (uiClock.ts:63)
  const ticks = (start: number, sub: (a: number, b: number) => number): number => {
    let t = f32(start), n = 0;
    while (t > 0) { t = sub(t, dt); n++; }
    return n;
  };

  it('from 6.64 s takes one tick more than the f32(t - dt) chop (200 against 199)', () => {
    expect(ticks(6.64, eeSub)).toBe(200);
    expect(ticks(6.64, chopSub)).toBe(199);
  });

  it('agrees on every hundredth under 6.64 s (the audit\'s first difference)', () => {
    for (let h = 1; h < 664; h++) expect(ticks(h / 100, eeSub), `${h / 100} s`).toBe(ticks(h / 100, chopSub));
  });
});

describe('the edges', () => {
  it('zero operands: the other operand, to single precision', () => {
    expect(eeSub(5, 0)).toBe(5);
    expect(eeAdd(0, -3.5)).toBe(-3.5);
    expect(eeAdd(0, 0)).toBe(0);
    expect(eeSub(0, f32(0.1))).toBe(-f32(0.1));
  });

  it('equal operands: exactly 0', () => {
    expect(eeSub(f32(6.64), f32(6.64))).toBe(0);
    expect(eeAdd(f32(0.1), -f32(0.1))).toBe(0);
  });

  it('an exponent gap of 24 or more absorbs the smaller (EE_ABSORPTION_READING): the larger unchanged', () => {
    expect(EE_ABSORPTION_READING).toBe('the larger unchanged');
    expect(eeSub(1, 2 ** -24)).toBe(1);                       // gap 24: absorbed
    expect(chopSub(1, 2 ** -24)).toBe(float(0x3f7fffff));     // exact-then-chop: 1 - 2^-24, one step below
    expect(eeSub(1, f32(2 ** -23 * 1.5))).toBe(f32(1 - 2 ** -23)); // gap 23: one ulp of 1 survives the cut
    expect(eeSub(9999999, f32(1 / 30))).toBe(9999999);        // the "never" timer never moves under a 1/30 s tick
    expect(eeAdd(2 ** 30, -1)).toBe(2 ** 30);
  });

  it('a non-finite operand: the plain result', () => {
    expect(eeSub(Infinity, 1)).toBe(Infinity);
    expect(Number.isNaN(eeAdd(NaN, 1))).toBe(true);
  });

  it('names its rule', () => {
    expect(EE_ADD_SUB_NO_GUARD_READING).toBe('smaller cut toward zero to the larger\'s ulp, then the operation, then toward zero');
  });
});

describe('f32 and the other steps: toward zero, each step (EE_FPU_ROUNDING_READING)', () => {
  it('rounds toward zero, either sign', () => {
    expect(f32(0.1)).toBe(float(0x3dcccccc));
    expect(f32(-0.1)).toBe(-float(0x3dcccccc));
    expect(f32(1.5)).toBe(1.5);
  });

  it('fmul, fdiv round the exact result toward zero; toInt truncates', () => {
    expect(fmul(0.89999998, 5)).toBe(f32(0.89999998 * 5));
    expect(fdiv(1, 3)).toBe(float(0x3eaaaaaa));
    expect(toInt(-4.9)).toBe(-4);
    expect(toInt(NaN)).toBe(0);
  });
});

/**
 * LATER 1857 review F4: the drift guard. `eeAddSub.table.json` (beside this file) holds input words and the result words
 * of `eeAdd` / `eeSub` as they stand; `packages/ui/test/text/f32Drift.test.ts` holds `@s2u/ui`'s transcribed `fadd` /
 * `fsub` to the same table, so the two bodies cannot part without one of the two tests going red.
 */
describe('the drift table (eeAddSub.table.json), shared with ui\'s f32Drift.test.ts', () => {
  interface Row { readonly op: 'add' | 'sub'; readonly a: string; readonly b: string; readonly r: string; readonly note: string }
  const table = JSON.parse(readFileSync(new URL('./eeAddSub.table.json', import.meta.url), 'utf8')) as { rows: Row[] };

  it('holds the review\'s inputs (1806\'s words, F1\'s three, gaps 0, 1, 24, 25, signs, zeros, subnormals)', () => {
    expect(table.rows.length).toBeGreaterThanOrEqual(30);
  });

  it.each(table.rows.map((row) => [row.note, row] as const))('%s', (_note, row) => {
    const op = row.op === 'add' ? eeAdd : eeSub;
    const got = word(op(float(Number(row.a)), float(Number(row.b))));
    expect(`0x${got.toString(16).padStart(8, '0')}`).toBe(row.r);
  });
});
