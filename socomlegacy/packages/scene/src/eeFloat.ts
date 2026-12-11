/**
 * The PS2 EE's single-precision arithmetic, one module for every package that models it (LATER 1857 phase 1; reading,
 * pending review). Pure: no import, so `@s2u/viewer` and `@s2u/match` take it from `@s2u/scene`. `@s2u/ui`'s index may
 * load no `@s2u/scene` (INT-LOADING review F3, `packages/ui/test/headless.test.ts`), so `packages/ui/src/text/f32.ts`
 * carries the same bodies, transcribed from these.
 *
 * - `mul.s`, `div.s` and the conversions: the exact result rounded toward zero, each step (`EE_FPU_ROUNDING_READING`,
 *   `packages/ui/src/text/f32.ts`; web research 111 s1.4). Unmeasured; a `madd.s` would round once (not read).
 * - `add.s` / `sub.s` (`EE_ADD_SUB_NO_GUARD_READING`): the FPU keeps no guard bits, so of operands of unlike exponent
 *   the smaller is first cut toward zero to the larger's ulp grid, then the operation is exact, then the result is
 *   rounded toward zero (LATER 1807's audit, s1.1). An effective addition (like signs) is unchanged by the cut; an
 *   effective subtraction whose smaller operand has bits below the larger's ulp comes out one result ulp larger in
 *   magnitude than the exact result chopped. **Measured** once -- LATER 1806, r0004's raise envelope
 *   (`CSequence::Tick` `FUN_002880d0` D4:L138608-138619; r0001 `FUN_00286d40` D:L130848-130859) on PCSX2: the words
 *   0x47c3504c -> 48 -> 44 -> 40 a 1/30 s tick at 100000.59375 s, 4 ulps where the exact result chopped gives 5; a
 *   frame whose clock moved 0.0667 s ran the tick TWICE (8 ulps: two subtractions, LATER 1857 phase 2) -- one binade;
 *   a **reading** in every other binade, operand order and sign. The cut's DEPTH is not measured: PCSX2's recompiler
 *   (`iFPU.cpp` `FPU_ADD_SUB`, read 2026-12-02) keeps one guard bit and absorbs from an exponent gap of 25, and gives
 *   every measured word too; no held capture parts the two (research 111 s9). A console was not measured.
 * - Where it now applies, beyond 1806's site: every `fadd` / `fsub` of `@s2u/ui` (`text/f32.ts`), and through
 *   `weaponRaise.ts`'s alias (`eeAdd as fadd, eeSub as fsub`) every add / sub there -- `easeF32` (both `fsub`s),
 *   `Envelope.total`, `run`, `Envelope.linear`'s `fadd` and `fsub`, and the raise tick's (`WeaponRaise.run`) `fsub`
 *   and two `fadd`s -- a consequence of the reading, not a measurement: `easeF32` comes out one ulp off the former
 *   exact-then-chop result for most `s` in (0.5, 1) (`s` = 0x3f61dad2: 0.9722675681... -> 0.9722676277...).
 * - `Envelope.run`, once `fsubOnGrid`, changed only outside its reachable domain (its `dt` is `GAME_FRAME_DT`): a NaN
 *   `dt` now gives 0, a negative `dt` truncates where it floored, a subnormal time left steps by 2^-149 (review F5).
 */

/** LATER 1857: the add / sub rule above. Settles: more PCSX2 words in other binades, or PCSX2's FPU source read. */
export const EE_ADD_SUB_NO_GUARD_READING =
  'smaller cut toward zero to the larger\'s ulp, then the operation, then toward zero' as const;
/**
 * LATER 1857: an exponent gap of 24 or more cuts the smaller operand to 0 and the result is the larger, unchanged
 * (model 1.1 read to its edge: `1 - 2^-24` is 1; a 9999999 s timer never moves under a 1/30 s tick). Unmeasured:
 * whether PCSX2's (or the console's) cut-off sits at that gap or elsewhere (e.g. 25) is its FPU source, or a capture
 * of a subtraction with that gap.
 */
export const EE_ABSORPTION_READING = 'the larger unchanged' as const;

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

/** The ulp of `x`'s single-precision binade: 2^(exponent - 127 - 23); a subnormal's 2^-149. */
function ulpOf(x: number): number {
  BOX[0] = x;
  const e = (BITS[0]! >>> 23) & 0xff;
  return 2 ** ((e === 0 ? 1 : e) - 150);
}

/**
 * `add.s` (`EE_ADD_SUB_NO_GUARD_READING`): the operand of smaller magnitude cut toward zero to the larger's ulp, the
 * sum taken exactly, then rounded toward zero; below the larger's ulp the smaller is absorbed (`EE_ABSORPTION_READING`).
 * A zero or non-finite operand: the plain sum, rounded toward zero.
 */
export function eeAdd(a: number, b: number): number {
  if (a === 0 || b === 0 || !Number.isFinite(a) || !Number.isFinite(b)) return f32(a + b);
  const aBig = Math.abs(a) >= Math.abs(b);
  const big = aBig ? a : b, small = aBig ? b : a;
  const u = ulpOf(big);
  return f32(big + Math.trunc(small / u) * u);
}

/** `sub.s`: `a - b` as `eeAdd(a, -b)` (the rule is symmetric in magnitude: the cut falls on the smaller operand). */
export const eeSub = (a: number, b: number): number => eeAdd(a, -b);
/** `mul.s`: the exact product rounded toward zero. */
export const fmul = (a: number, b: number): number => f32(a * b);
/** `div.s`: the exact quotient rounded toward zero. */
export const fdiv = (a: number, b: number): number => f32(a / b);
/** C's `(int)` of a float: truncation toward zero. */
export const toInt = (x: number): number => (Number.isFinite(x) ? Math.trunc(x) : 0);
