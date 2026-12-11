/**
 * Single-precision arithmetic as the text code does it (web research 111 §1.4). The text functions compute their pen
 * steps and widths in `float` and truncate with `(int)` (`FUN_00362b70` D:L260792-260796, `FUN_00363c20`
 * D:L261360-261363): `int((W - 1) x S + 0.5)` lands on either side of a whole number by one float step, so the result
 * depends on the float format and its rounding. At scale 0.9 (`0.89999998f`) a glyph 6 texels wide gives 4.4999999 +
 * 0.5: 5 when the sum rounds to nearest, 4 when it rounds toward zero.
 *
 * EE_FPU_ROUNDING_READING: the PS2 EE's FPU rounds every result toward zero (it has no other mode), and PCSX2's
 * default EE rounding mode ("Chop / Zero") reproduces it; so each step here is rounded to single precision toward zero
 * in the order the decompiled expression writes it. A fused multiply-add (`madd.s`), if the compiler emitted one, would
 * round once where this rounds twice: the instructions were not read. Settled by a caption crop whose width depends on
 * it (PLAT-30's scorer; research 111 §7).
 *
 * LATER 1856 (LATER 1807's audit, pilot/kill/AUDIT-1807.md; reading, pending review): the value's words are too short
 * for what it names. By operation:
 * - mul / div / conversions: toward zero, each step, as above (not measured by LATER 1806);
 * - add / sub of operands of UNLIKE exponent: the EE has no guard bits -- the smaller operand is cut toward zero to the
 *   larger's ulp grid FIRST, then the operation, then the result toward zero. MEASURED for one subtraction in one binade
 *   (LATER 1806: the raise envelope near 100000.59375 s loses 4 ulps a 1/30 s tick where the exact result chopped loses
 *   5; r0004 `CSequence::Tick` `FUN_002880d0` D4:L138608-138619, on PCSX2 -- its r0001 twin `FUN_00286d40`
 *   D:L130848-130859 is the same tick, NOT measured); a
 *   READING in every other binade and case. It differs from the exact result chopped on every effective subtraction
 *   whose smaller operand has bits below the larger's ulp, in either operand order; like-sign addition is unchanged.
 * - `fsub` here, and `fadd` of unlike signs, do NOT model the cut (only viewer `weaponRaise.ts` `fsubOnGrid` does, for
 *   its one site): a shared no-guard add/sub is LATER 1857.
 * - Not settled: other binades, |b| > |a|, the absorption edge (an exponent gap of 24+), PCSX2 against a console, and
 *   mul / div / madd under the same hardware (AUDIT-1807 s4).
 */
export const EE_FPU_ROUNDING_READING = 'toward zero, each step' as const;

const BOX = new Float32Array(1);
const BITS = new Uint32Array(BOX.buffer);

/** `x` to single precision, rounded toward zero (`EE_FPU_ROUNDING_READING`). */
export function f32(x: number): number {
  if (!Number.isFinite(x)) return Math.fround(x);
  const r = Math.fround(x);
  if (r === x || Math.abs(r) <= Math.abs(x)) return r;
  BOX[0] = r;
  BITS[0] = BITS[0]! - 1;   // one step toward zero: the magnitude's bits less one, either sign
  return BOX[0]!;
}

/*
 * LATER 1857 phase 1: the bodies below are `@s2u/scene`'s `eeFloat.ts` (`f32`, `eeAdd`, `eeSub`, `fmul`, `fdiv`,
 * `toInt`), transcribed: this module is reached from `@s2u/ui`'s index, which may load no `@s2u/scene` (INT-LOADING
 * review F3, `test/headless.test.ts`). The rule and its citations are there: `add.s` / `sub.s` take, with no guard
 * bits, the smaller operand cut toward zero to the larger's ulp, then the operation, then toward zero
 * (`EE_ADD_SUB_NO_GUARD_READING`; measured once, LATER 1806; a reading elsewhere); like-sign addition is unchanged.
 */

/** The ulp of `x`'s single-precision binade: 2^(exponent - 127 - 23); a subnormal's 2^-149. */
function ulpOf(x: number): number {
  BOX[0] = x;
  const e = (BITS[0]! >>> 23) & 0xff;
  return 2 ** ((e === 0 ? 1 : e) - 150);
}

export const fmul = (a: number, b: number): number => f32(a * b);
/**
 * `add.s` with no guard bits (`EE_ADD_SUB_NO_GUARD_READING`; `@s2u/scene` `eeAdd`): the smaller operand cut toward zero
 * to the larger's ulp, the sum exact, then toward zero; a gap of 24 or more absorbs it (`EE_ABSORPTION_READING`).
 */
export function fadd(a: number, b: number): number {
  if (a === 0 || b === 0 || !Number.isFinite(a) || !Number.isFinite(b)) return f32(a + b);
  const aBig = Math.abs(a) >= Math.abs(b);
  const big = aBig ? a : b, small = aBig ? b : a;
  const u = ulpOf(big);
  return f32(big + Math.trunc(small / u) * u);
}
/** `sub.s`: `fadd(a, -b)` (`@s2u/scene` `eeSub`). */
export const fsub = (a: number, b: number): number => fadd(a, -b);
export const fdiv = (a: number, b: number): number => f32(a / b);
/** C's `(int)` of a float: truncation toward zero. */
export const toInt = (x: number): number => (Number.isFinite(x) ? Math.trunc(x) : 0);
