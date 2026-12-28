import { describe, expect, it } from 'vitest';
import { partMatrix, readSkeleton, Skeleton } from '../src';
import { geoFromPin, readPin, type SkeletonPin } from './characterPins';

/**
 * #1109 (a product-track adaptation, the same values): `Skeleton.update` and `Skeleton.updateChain` compose a bone through
 * an unrolled product of their own (`composeBone`, src/skeleton.ts) where both took `multiplyInto` (src/sceneGraph.ts)
 * before. These tests hold the two paths to the old product bit for bit: on seeded pairs no character has, on a pair built
 * so that the order of the sum shows, and on a real skeleton, posed.
 *
 * Results are compared by their bytes, with ONE exception: where the old product holds NaN the result must be NaN too, and
 * the bytes of that NaN are NOT compared. ECMAScript leaves the bit pattern of a stored NaN to the engine (NumericToRawBytes:
 * any NaN encoding the implementation chooses), so comparing them could fail at random.
 */

type Next = () => number;

/** A small integer generator (xorshift32): 32 bits a call, never 0, the same run for the same seed (which is not 0). */
function xorshift32(seed: number): Next {
  let x = seed >>> 0;
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; };
}

/** The old product, `multiplyInto`'s loop copied here so that a later edit of sceneGraph.ts cannot move both sides together. */
function oldProduct(local: Float32Array, parent: Float32Array, out: Float32Array): Float32Array {
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += local[row * 4 + k]! * parent[k * 4 + col]!;
      out[row * 4 + col] = sum;
    }
  }
  return out;
}

/** The floats' own 32-bit words: a view, so writing a word writes the float. */
const wordsOf = (m: Float32Array): Uint32Array => new Uint32Array(m.buffer, m.byteOffset, m.length);
const hex = (word: number): string => `0x${word.toString(16).padStart(8, '0')}`;

/** '' when `got` holds the old product's sixteen floats (the NaN exception above), else the first entry that does not. */
function differs(old: Float32Array, got: Float32Array, what: string): string {
  const want = wordsOf(old), have = wordsOf(got);
  for (let i = 0; i < 16; i++) {
    const same = Number.isNaN(old[i]!) ? Number.isNaN(got[i]!) : have[i] === want[i];
    if (!same) return `${what}: entry ${i} is ${hex(have[i]!)}, the old product's ${hex(want[i]!)}`;
  }
  return '';
}

/** A skeleton of one bone: its world is that bone's local x the model matrix, both set pair by pair. */
const oneBone = (): Skeleton => new Skeleton('pair', new Float32Array(16),
  [{ index: 0, name: 'bone', parent: -1, bindLocal: new Float32Array(16), bbox: new Float32Array(6), type: 0, flags: 0 }]);

/** local x parent through both paths: `update` on one skeleton, `updateChain` on the other. */
function compose(whole: Skeleton, chained: Skeleton, local: Float32Array, parent: Float32Array): void {
  for (const s of [whole, chained]) { s.modelMatrix.set(parent); s.setLocal(0, local); }
  whole.update();
  chained.updateChain(0);
}

const PAIRS = 20_000;
const SMALLEST_NORMAL = 2 ** -126;

/** What a run of pairs met, so that a case can show its special values really came up. */
interface Met {
  /** '' while every pair agreed, else the first entry that did not. */
  mismatch: string;
  /** Of the inputs: negative numbers, -0, denormals, the smallest and the largest size, matrices whose last column is 0,0,0,1. */
  negatives: number; minusZeros: number; denormals: number; smallest: number; largest: number; affine: number;
  /** Of the old product's entries: NaN. */
  nanResults: number;
  /** Entries whose four products are all -0: begun at +0 the old sum is +0, and without that start it would be -0. */
  minusZeroSums: number;
  /** Last-column entries that are numbers and not what an affine product has there (0,0,0,1). */
  lastColumn: number;
}

function tally(met: Met, local: Float32Array, parent: Float32Array, old: Float32Array): void {
  for (const m of [local, parent]) {
    for (const x of m) {
      const size = Math.abs(x);
      if (x < 0) met.negatives++;
      if (Object.is(x, -0)) met.minusZeros++;
      if (size > 0 && size < SMALLEST_NORMAL) met.denormals++;
      if (size < met.smallest) met.smallest = size;
      if (size > met.largest) met.largest = size;
    }
    if (m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1) met.affine++;
  }
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const result = old[row * 4 + col]!;
      let minusZeroProducts = 0;
      for (let k = 0; k < 4; k++) if (Object.is(local[row * 4 + k]! * parent[k * 4 + col]!, -0)) minusZeroProducts++;
      if (minusZeroProducts === 4) met.minusZeroSums++;
      if (Number.isNaN(result)) met.nanResults++;
      else if (col === 3 && result !== (row === 3 ? 1 : 0)) met.lastColumn++;
    }
  }
}

/** PAIRS pairs, each written by `fill` into the two matrices' words, through both paths against the old product. */
function runPairs(seed: number, fill: (next: Next, local: Uint32Array, parent: Uint32Array, pair: number) => void): Met {
  const next = xorshift32(seed), whole = oneBone(), chained = oneBone();
  const local = new Float32Array(16), parent = new Float32Array(16), old = new Float32Array(16);
  const met: Met = {
    mismatch: '', negatives: 0, minusZeros: 0, denormals: 0, smallest: Infinity, largest: 0, affine: 0,
    nanResults: 0, minusZeroSums: 0, lastColumn: 0,
  };
  for (let pair = 0; pair < PAIRS; pair++) {
    fill(next, wordsOf(local), wordsOf(parent), pair);
    oldProduct(local, parent, old);
    compose(whole, chained, local, parent);
    met.mismatch ||= differs(old, whole.world[0]!, `pair ${pair}, update`) || differs(old, chained.world[0]!, `pair ${pair}, updateChain`);
    tally(met, local, parent, old);
  }
  return met;
}

/** A float of either sign, any mantissa, its exponent from 2^-40 to 2^40 (127 - 40 = 87 up to 167 as the word holds it). */
const wide = (next: Next): number => ((next() & 0x807fffff) | ((87 + (next() % 81)) << 23)) >>> 0;
/** -0, +0, NaN, the two infinities, the smallest denormal, the largest denormal (negative), the largest finite float of each sign. */
const SPECIAL = [0x80000000, 0x00000000, 0x7fc00000, 0x7f800000, 0xff800000, 0x00000001, 0x807fffff, 0x7f7fffff, 0xff7fffff];
/** `wide`, with a special value about one time in eight. */
const sprinkled = (next: Next): number => (next() % 8 === 0 ? SPECIAL[next() % SPECIAL.length]! : wide(next));

const SEED_A = 11091, SEED_B = 11092, SEED_C = 11093, SEED_E = 11095;
const POSES = 50;

/** A seeded number from -1 to 1. */
const amount = (next: Next): number => next() / 2 ** 31 - 1;
/** A turn about a seeded axis, up to half a turn either way: the unit quaternion `partMatrix` takes. */
function turn(next: Next): [number, number, number, number] {
  const x = amount(next), y = amount(next), z = amount(next), half = amount(next) * Math.PI / 2;
  const s = Math.sin(half) / Math.hypot(x, y, z);
  return [x * s, y * s, z * s, Math.cos(half)];
}

describe('#1109: a bone composed to the bytes of the old product, by update and by updateChain', () => {
  it(`(a) 20,000 seeded pairs of widely mixed size, 2^-40 to 2^40, both signs (seed ${SEED_A})`, () => {
    const met = runPairs(SEED_A, (next, local, parent) => {
      for (let i = 0; i < 16; i++) { local[i] = wide(next); parent[i] = wide(next); }
    });
    expect(met.mismatch).toBe('');
    expect(met.negatives).toBeGreaterThan(0);
    expect(met.smallest).toBeLessThan(2 ** -39);
    expect(met.largest).toBeGreaterThanOrEqual(2 ** 40);
    // None of (b)'s special values by construction: every one of these results is compared by its bytes.
    expect([met.nanResults, met.minusZeros, met.denormals]).toEqual([0, 0, 0]);
  });

  it(`(b) 20,000 seeded pairs with -0, +0, NaN, infinities, denormals and the largest float sprinkled in (seed ${SEED_B})`, () => {
    const met = runPairs(SEED_B, (next, local, parent, pair) => {
      for (let i = 0; i < 16; i++) { local[i] = sprinkled(next); parent[i] = sprinkled(next); }
      // Every fourth pair has one local row of four -0: over a column of positive numbers its four products are all -0.
      if (pair % 4 === 0) { const row = next() % 4; for (let k = 0; k < 4; k++) local[row * 4 + k] = 0x80000000; }
    });
    expect(met.mismatch).toBe('');
    expect(met.nanResults).toBeGreaterThan(0);
    expect(met.nanResults).toBeLessThan(PAIRS * 16 / 2);        // most results are still compared by their bytes
    expect(met.minusZeros).toBeGreaterThan(0);
    expect(met.denormals).toBeGreaterThan(0);
    expect(met.minusZeroSums).toBeGreaterThan(0);
  });

  it(`(c) 20,000 seeded pairs with a random last column in both matrices, never 0,0,0,1 (seed ${SEED_C})`, () => {
    const met = runPairs(SEED_C, (next, local, parent) => {
      for (let i = 0; i < 16; i++) {
        const draw = i % 4 === 3 ? wide : sprinkled;             // `wide` is never 0, so no last column is affine
        local[i] = draw(next); parent[i] = draw(next);
      }
    });
    expect(met.mismatch).toBe('');
    expect(met.affine).toBe(0);
    expect(met.lastColumn).toBeGreaterThan(0);
    expect(met.nanResults).toBeGreaterThan(0);
    expect(met.nanResults).toBeLessThan(PAIRS * 16 / 2);
    expect(met.minusZeros).toBeGreaterThan(0);
    expect(met.denormals).toBeGreaterThan(0);
  });

  it('(d) the rounding trap: added in the old order the sum falls just under a tie and gives 0x3F800001', () => {
    // By hand, the parent all ones, so an entry is its local row's sum. The sums are doubles: from 1 to 2 their last bit is
    // 2^-52, and a tie goes to the neighbour whose last bit is 0 (the even one). T = 1 + 2^-23 + 2^-24 lies halfway between the floats
    // 0x3F800001 (1 + 2^-23) and 0x3F800002 (1 + 2^-22), and goes to the even one, 0x3F800002. As a double T is even.
    //   row 0, the old order:   0 + (1 + 2^-23)   exact
    //                           + 2^-24           = T, exact
    //                           + 2^-53           half a last bit, a tie: back to the even T
    //                           - 2^-52           = T - 2^-52, exact: just under halfway, so 0x3F800001
    //   row 0 in reverse:       0 - 2^-52 + 2^-53 + 2^-24 = 2^-24 - 2^-53, exact
    //                           + (1 + 2^-23)     = T - 2^-53, a tie between T - 2^-52 (odd) and T (even): T, so 0x3F800002
    // Row 1 holds the same four numbers in another order, for a sum that swaps the middle two, which row 0 would not show:
    //   row 1, the old order:   0 + (1 + 2^-23) + 2^-53 = 1 + 2^-23, a tie to the even
    //                           - 2^-52 + 2^-24   = T - 2^-52, exact: 0x3F800001
    //   row 1, middle swapped:  (1 + 2^-23) - 2^-52 exact, + 2^-53 a tie to the even 1 + 2^-23, + 2^-24 = T: 0x3F800002
    const a = 1 + 2 ** -23, b = 2 ** -24, c = 2 ** -53, d = -(2 ** -52);
    const local = Float32Array.of(a, b, c, d, a, c, d, b, a, b, c, d, a, c, d, b);
    const parent = new Float32Array(16).fill(1);
    expect([...local.subarray(0, 8)]).toEqual([a, b, c, d, a, c, d, b]);                   // each is a float exactly
    expect([...wordsOf(Float32Array.of(0 + d + c + b + a, 0 + a + d + c + b))]).toEqual([0x3f800002, 0x3f800002]);   // the trap is set

    const want = new Array<number>(16).fill(0x3f800001);
    expect([...wordsOf(oldProduct(local, parent, new Float32Array(16)))]).toEqual(want);
    const whole = oneBone(), chained = oneBone();
    compose(whole, chained, local, parent);
    expect([...wordsOf(whole.world[0]!)], 'update').toEqual(want);
    expect([...wordsOf(chained.world[0]!)], 'updateChain').toEqual(want);
  });

  it(`(e) a real skeleton, all 26 bones of it in ${POSES} seeded poses, composed parent by parent (seed ${SEED_E})`, () => {
    const pin = readPin<SkeletonPin>('character-skeleton.json');
    const whole = readSkeleton(geoFromPin(pin), pin.model), chained = readSkeleton(geoFromPin(pin), pin.model);
    expect(whole.size).toBeGreaterThan(20);                      // an empty pin cannot pass
    expect(whole.size).toBe(26);                                 // the number in this test's name

    const next = xorshift32(SEED_E), local = new Float32Array(16);
    const old = whole.parts.map(() => new Float32Array(16));
    let mismatch = '', nans = 0;
    for (let pose = 0; pose < POSES; pose++) {
      for (const p of whole.parts) {                             // parents first: the parts are in pre-order
        oldProduct(partMatrix(turn(next), [0, 0, 0]), p.bindLocal, local);
        for (const i of [12, 13, 14]) local[i] = local[i]! + 2 * amount(next);
        whole.setLocal(p.index, local);
        chained.setLocal(p.index, local);
        oldProduct(local, p.parent < 0 ? whole.modelMatrix : old[p.parent]!, old[p.index]!);
        if (old[p.index]!.some((x) => Number.isNaN(x))) nans++;
      }
      whole.update();
      for (const p of whole.parts) {
        for (const w of chained.world) w.fill(NaN);              // so each chain has to compose every ancestor itself
        chained.updateChain(p.index);
        mismatch ||= differs(old[p.index]!, whole.world[p.index]!, `pose ${pose}, ${p.name}, update`)
          || differs(old[p.index]!, chained.world[p.index]!, `pose ${pose}, ${p.name}, updateChain(${p.index})`);
      }
    }
    expect(mismatch).toBe('');
    expect(nans).toBe(0);                                        // so every entry was compared by its bytes
  });
});
