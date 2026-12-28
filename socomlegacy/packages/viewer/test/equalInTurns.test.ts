import { describe, expect, it } from 'vitest';
import { expectEqualInTurns, pacer, turn, TURN_SLICE, watchLoop } from './support/equalInTurns';

/**
 * Issue #1108 (VITEST-WORKER-ONTASKUPDATE-FLAKE; a test instrument, product track: no original). `expectEqualInTurns`
 * stands for `expect(actual).toEqual(expected)` in a test whose data is too large for one synchronous toEqual: it must
 * pass and fail exactly where toEqual does. Each pair below is judged by both, and the verdicts must agree; the
 * expected verdict is written beside each pair so that the agreement is not two wrong answers.
 */
const toEqualSays = (a: unknown, b: unknown): boolean => {
  try { expect(a).toEqual(b); return true; } catch { return false; }
};
const inTurnsSays = (a: unknown, b: unknown): Promise<boolean> => expectEqualInTurns(a, b, { turnMs: 0 }).then(() => true, () => false);

/** A typed array longer than one slice, so that the slices are what is compared. */
const LONG = TURN_SLICE * 3 + 5;
const ramp = <T extends Int16Array | Float32Array | Uint8Array>(Kind: new (n: number) => T, n = LONG): T => {
  const x = new Kind(n);
  for (let i = 0; i < n; i++) x[i] = (i * 7) % 113;
  return x;
};
const edit = <T extends Int16Array | Float32Array>(x: T, at: number, v: number): T => { const y = x.slice() as T; y[at] = v; return y; };
const withProp = (x: Int16Array): Int16Array => Object.assign(x.slice(), { label: 'L' });
const withOwn = (x: Int16Array, own: Record<string, unknown>): Int16Array => Object.assign(x, own);
/** An own `Symbol.iterator` that yields nothing, on the instance alone. */
const withOwnIterator = (x: Int16Array): Int16Array => Object.defineProperty(x, Symbol.iterator, { value: function* () { /* nothing */ }, configurable: true });
/** An own, unlisted `length` that shadows the real one. */
const withOwnLength = (x: Int16Array, n: number): Int16Array => Object.defineProperty(x, 'length', { value: n, configurable: true });
class Sub16 extends Int16Array {}
const cyclic = (): Record<string, unknown> => { const o: Record<string, unknown> = { n: 1 }; o.self = o; return o; };
const sym = Symbol('k');

const PAIRS: [string, unknown, unknown, boolean][] = [
  ['equal sound data, long arrays in slices', { banks: [{ file: 'A.bnk', bytes: ramp(Uint8Array) }], streams: [{ name: 'S', sound: { left: ramp(Int16Array), right: ramp(Int16Array), peak: 0.5 } }] },
    { banks: [{ file: 'A.bnk', bytes: ramp(Uint8Array) }], streams: [{ name: 'S', sound: { left: ramp(Int16Array), right: ramp(Int16Array), peak: 0.5 } }] }, true],
  ['one sample differs in the last slice', { left: ramp(Int16Array) }, { left: edit(ramp(Int16Array), LONG - 1, -1) }, false],
  ['one sample differs in the first slice', { left: ramp(Int16Array) }, { left: edit(ramp(Int16Array), 0, -1) }, false],
  ['+0 against -0 (Object.is)', edit(ramp(Float32Array), TURN_SLICE + 1, 0), edit(ramp(Float32Array), TURN_SLICE + 1, -0), false],
  ['NaN against NaN', edit(ramp(Float32Array), 2, NaN), edit(ramp(Float32Array), 2, NaN), true],
  ['the same values in another kind of array', ramp(Int16Array), new Uint16Array(ramp(Int16Array)), false],
  ['a long array one element shorter', ramp(Int16Array), ramp(Int16Array, LONG - 1), false],
  ['a long array with an own key the other lacks', withProp(ramp(Int16Array)), ramp(Int16Array), false],
  ['a long array with the same own key', withProp(ramp(Int16Array)), withProp(ramp(Int16Array)), true],
  ['a short typed array', new Int16Array([1, 2, 3]), new Int16Array([1, 2, 3]), true],
  ['an undefined key against an absent one', { a: 1, b: undefined }, { a: 1 }, true],
  ['null against undefined', { a: null }, { a: undefined }, false],
  ['an extra key', { a: 1 }, { a: 1, b: 2 }, false],
  ['an array against an object of the same keys', [1, 2], { 0: 1, 1: 2 }, false],
  ['a hole against undefined', [, 1], [undefined, 1], true], // eslint-disable-line no-sparse-arrays
  ['undefined against null in an array', [undefined], [null], false],
  ['arrays of another length', [1, 2, 3], [1, 2], false],
  ['nested numbers, -0 against 0', { a: [{ b: -0 }] }, { a: [{ b: 0 }] }, false],
  ['two cycles of the same shape', cyclic(), cyclic(), true],
  ['a cycle against a chain', cyclic(), { n: 1, self: { n: 1, self: {} } }, false],
  ['equal Maps holding long arrays', new Map([['x', ramp(Int16Array)]]), new Map([['x', ramp(Int16Array)]]), true],
  ['Maps that differ', new Map([['x', ramp(Int16Array)]]), new Map([['x', edit(ramp(Int16Array), 9, 0)]]), false],
  ['a Set against an array', new Set([1]), [1], false],
  ['an enumerable symbol key', { [sym]: 1 }, { [sym]: 1 }, true],
  ['a symbol key of another value', { [sym]: 1 }, { [sym]: 2 }, false],
  ['strings', 'MP2', 'MP2', true],
  ['a string against its object', 'MP2', Object('MP2'), false],
  ['dates', new Date(5), new Date(5), true],
  // The hub review of e43424bc7d (F1): a long typed array's `size`, which toEqual's `iterableEquality` compares by
  // identity before the elements -- NaN is not NaN there, and two equal objects are two objects.
  ['a long array whose own size is NaN on both sides', withOwn(ramp(Int16Array), { size: NaN }), withOwn(ramp(Int16Array), { size: NaN }), false],
  ['a long array whose own size is an equal object on each side', withOwn(ramp(Int16Array), { size: { n: 1 } }), withOwn(ramp(Int16Array), { size: { n: 1 } }), false],
  ['a long array whose own size is the same number on both sides', withOwn(ramp(Int16Array), { size: 5 }), withOwn(ramp(Int16Array), { size: 5 }), true],
  ['a long array whose own size differs', withOwn(ramp(Int16Array), { size: 5 }), withOwn(ramp(Int16Array), { size: 6 }), false],
  // A long typed array marked as an Immutable list: `iterableEquality` skips its `Object.entries` comparison.
  ['a long array marked an Immutable list, its own keys differing', withOwn(ramp(Int16Array), { '@@__IMMUTABLE_LIST__@@': true, x: 1 }),
    withOwn(ramp(Int16Array), { '@@__IMMUTABLE_LIST__@@': true, x: 2 }), true],
  // The review's F3: the pairs its probe judged that the cases above lacked.
  ['one sample differs at the middle index', ramp(Int16Array), edit(ramp(Int16Array), Math.floor(LONG / 2), -1), false],
  ['one sample differs at the last index of the first piece', ramp(Int16Array), edit(ramp(Int16Array), TURN_SLICE - 1, -1), false],
  ['one sample differs at the first index of the second piece', ramp(Int16Array), edit(ramp(Int16Array), TURN_SLICE, -1), false],
  ['one sample differs inside the last, partial piece', ramp(Int16Array), edit(ramp(Int16Array), 3 * TURN_SLICE + 2, -1), false],
  ['one byte differs in long bank bytes', { bytes: ramp(Uint8Array) }, { bytes: Object.assign(ramp(Uint8Array), { [2 * TURN_SLICE]: 200 }) }, false],
  ['a long array one element longer', ramp(Int16Array, LONG - 1), ramp(Int16Array), false],
  ['a long array against a short one', ramp(Int16Array), ramp(Int16Array, 8), false],
  ['a short array against a long one', ramp(Int16Array, 8), ramp(Int16Array), false],
  ['a plain array shorter on the actual side', [1, 2], [1, 2, 3], false],
  ['a trailing undefined against a shorter array', [1, undefined], [1], false],
  ['a long Float32Array against a Float64Array of the same values', ramp(Float32Array), new Float64Array(ramp(Float32Array)), false],
  ['a short Float32Array against a Float64Array of the same values', new Float32Array([1, 2]), new Float64Array([1, 2]), false],
  ['a long typed array against a plain array of the same values', ramp(Int16Array), Array.from(ramp(Int16Array)), false],
  ['a plain array against a long typed array of the same values', Array.from(ramp(Int16Array)), ramp(Int16Array), false],
  ['NaN against a number', { x: NaN }, { x: 1 }, false],
  ['a number against NaN', { x: 1 }, { x: NaN }, false],
  ['NaN against a number at a piece boundary', edit(ramp(Float32Array), TURN_SLICE, NaN), ramp(Float32Array), false],
  ['an object against null', { a: 1 }, null, false],
  ['null against an object', null, { a: 1 }, false],
  ['an object against null, nested', { s: { a: 1 } }, { s: null }, false],
  ['an extra key on the actual side', { a: 1, b: 2 }, { a: 1 }, false],
  ['one other key on each side', { a: 1, b: 2 }, { a: 1, c: 2 }, false],
  ['another key at depth 4', { a: { b: { c: { d: { x: 1 } } } } }, { a: { b: { c: { d: { y: 1 } } } } }, false],
  ['another value at depth 4', { a: { b: { c: { d: { x: 1 } } } } }, { a: { b: { c: { d: { x: 2 } } } } }, false],
  ['a long array at depth 4, one sample differing', { a: { b: { c: { d: ramp(Int16Array) } } } }, { a: { b: { c: { d: edit(ramp(Int16Array), LONG - 3, -1) } } } }, false],
  ['the same keys in another order', { a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }, true],
  ['an asymmetric matcher in expected that matches', { n: 3, s: ramp(Int16Array) }, { n: expect.any(Number), s: ramp(Int16Array) }, true],
  ['an asymmetric matcher in expected that does not match', { n: 'x' }, { n: expect.any(Number) }, false],
  ['an asymmetric matcher standing for a long typed array', { s: ramp(Int16Array) }, { s: expect.any(Int16Array) }, true],
  ['an asymmetric matcher of the wrong class for a long typed array', { s: ramp(Int16Array) }, { s: expect.any(Float32Array) }, false],
  // The re-read of a0ad3111d3 (F4): long typed arrays that are not bare, whose verdict toEqual reaches through what
  // slices of them never see -- the instance's own iterator, its own `length`.
  ['a long array with its own empty iterator, on the actual side', withOwnIterator(ramp(Int16Array)), ramp(Int16Array), false],
  ['a long array with its own empty iterator, on the expected side', ramp(Int16Array), withOwnIterator(ramp(Int16Array)), false],
  ['long arrays whose own length runs past their end, hiding an own key that differs', withOwn(withOwnLength(ramp(Int16Array), LONG + 100), { p: 1 }),
    withOwn(withOwnLength(ramp(Int16Array), LONG + 100), { p: 2 }), false],
  ['a long array whose own unlisted length stops short of its end, on the actual side', withOwnLength(ramp(Int16Array), TURN_SLICE + 100), ramp(Int16Array), true],
  ['a long array of a subclass against one of its base class', ramp(Sub16), ramp(Int16Array), false],
  ['long arrays of one subclass, equal', ramp(Sub16), ramp(Sub16), true],
  // The walk's gate (this fold): an object of another prototype is toEqual's to judge -- it compares Errors by prototype.
  ['objects of two Error prototypes with the same own keys', Object.assign(Object.create(Error.prototype), { x: 1 }),
    Object.assign(Object.create(RangeError.prototype), { x: 1 }), false],
  ['objects of one Error prototype with the same own keys', Object.assign(Object.create(Error.prototype), { x: 1 }),
    Object.assign(Object.create(Error.prototype), { x: 1 }), true],
  ['a null-prototype object against a plain one with the same keys', Object.assign(Object.create(null), { a: 1, s: ramp(Int16Array) }), { a: 1, s: ramp(Int16Array) }, true],
];

describe('expectEqualInTurns judges as toEqual does (issue #1108)', () => {
  for (const [name, a, b, verdict] of PAIRS) {
    it(name, async () => {
      expect(toEqualSays(a, b)).toBe(verdict);
      expect(await inTurnsSays(a, b)).toBe(verdict);
    });
  }

  it('the same object on both sides passes, as toEqual passes it', async () => {
    const o = { a: ramp(Int16Array), b: [1, { c: 2 }] };
    expect(toEqualSays(o, o)).toBe(true);
    expect(await inTurnsSays(o, o)).toBe(true);
  });

  it('counts its pieces, covers every element, and with turnMs 0 turns the loop after each piece', async () => {
    const a = { left: ramp(Int16Array), right: ramp(Int16Array), name: 'S' };
    const b = { left: ramp(Int16Array), right: ramp(Int16Array), name: 'S' };
    const r = await expectEqualInTurns(a, b, { turnMs: 0 });
    expect(r.elements).toBe(2 * LONG);
    expect(r.whole).toBe(false);
    expect(r.turns).toBe(r.checks);
    expect(r.checks).toBeGreaterThan(2 * Math.ceil(LONG / TURN_SLICE));
  });

  it('hands the whole comparison to toEqual when anything in it is not plain, and says so', async () => {
    const make = (): unknown => ({ streams: [{ left: ramp(Int16Array) }], made: new Date(5) });
    const r = await expectEqualInTurns(make(), make(), { turnMs: 0 });
    expect(r.whole).toBe(true);
    expect(r.elements).toBe(LONG);   // the slices made before the Date was met; then one toEqual over the whole
    expect(await inTurnsSays({ ...(make() as object), made: new Date(6) }, make())).toBe(false);
  });

  // The final re-read of 230b8f75b6 (F5). A getter that answers anew at each read, made fresh for each judge: toEqual
  // reads the expected side's key three times (its key count, `hasDefinedKey`, the value) and the actual side's twice.
  const counting = (): Record<string, unknown> => { let reads = 0; return { get x() { return ++reads; } }; };
  it('a counting getter on the expected side: toEqual rejects (2 against its third read), and so does the helper', async () => {
    expect(toEqualSays({ x: 2 }, counting())).toBe(false);
    expect(await inTurnsSays({ x: 2 }, counting())).toBe(false);
  });
  it('a counting getter on the actual side: toEqual accepts (its second read against 2), and so does the helper', async () => {
    expect(toEqualSays(counting(), { x: 2 })).toBe(true);
    expect(await inTurnsSays(counting(), { x: 2 })).toBe(true);
  });

  /** A chain of plain objects `levels` deep, its last link holding `end`. */
  const chain = (levels: number, end: number): Record<string, unknown> => {
    let o: Record<string, unknown> = { end };
    for (let i = 0; i < levels; i++) o = { next: o };
    return o;
  };
  it('a chain deeper than toEqual can recurse: the same RangeError from both', async () => {
    let fromToEqual: unknown = null, fromHelper: unknown = null;
    try { expect(chain(30_000, 1)).toEqual(chain(30_000, 1)); } catch (e) { fromToEqual = e; }
    try { await expectEqualInTurns(chain(30_000, 1), chain(30_000, 1)); } catch (e) { fromHelper = e; }
    expect(fromToEqual).toBeInstanceOf(RangeError);
    expect(fromHelper).toBeInstanceOf(RangeError);
  });
  it('a chain past the walk\'s 1,000 levels goes to toEqual whole, and is judged as toEqual judges it', async () => {
    expect(toEqualSays(chain(1_500, 1), chain(1_500, 1))).toBe(true);
    const r = await expectEqualInTurns(chain(1_500, 1), chain(1_500, 1));
    expect(r.whole).toBe(true);
    expect(toEqualSays(chain(1_500, 1), chain(1_500, 2))).toBe(false);
    expect(await inTurnsSays(chain(1_500, 1), chain(1_500, 2))).toBe(false);
  });

  // The one difference, STRICTER and accepted (the helper's header): a key that is own but not enumerable on the
  // expected side. toEqual counts the enumerable keys and then asks each of actual's only to be OWN on expected; the
  // helper asks for the same enumerable keys on each side.
  it('STRICTER, stated: {x: 1} against {x (not enumerable): 1, z: 5} -- toEqual accepts, the helper rejects', async () => {
    const hidden = (): object => Object.defineProperties({}, { x: { value: 1, enumerable: false }, z: { value: 5, enumerable: true } });
    expect(toEqualSays({ x: 1 }, hidden())).toBe(true);
    expect(await inTurnsSays({ x: 1 }, hidden())).toBe(false);
  });

  it('lets a callback queued on the loop run while it compares', async () => {
    let ran = false;
    setImmediate(() => { ran = true; });
    let sawRun = false;
    const a = ramp(Int16Array), b = ramp(Int16Array);
    const compare = expectEqualInTurns(a, b, { turnMs: 0, onTurn: () => { sawRun ||= ran; } });
    expect(ran).toBe(false);
    await compare;
    expect(sawRun).toBe(true);
  });

  it('watchLoop: a stretch that never leaves the microtask queue is one hold; the same work with pauses is many short ones', async () => {
    const busy = (ms: number): void => { const end = performance.now() + ms; while (performance.now() < end); };
    const held = watchLoop(5);
    for (let i = 0; i < 20; i++) { busy(30); await Promise.resolve(); }
    expect(await held.longest()).toBeGreaterThanOrEqual(590);
    const paced = watchLoop(5), pace = pacer(30);
    for (let i = 0; i < 20; i++) { busy(30); await pace(); await turn(); }
    expect(await paced.longest()).toBeLessThan(400);
  });

  it('turn resolves after a callback already queued on the loop', async () => {
    const order: string[] = [];
    setImmediate(() => order.push('queued'));
    await turn();
    order.push('after turn');
    expect(order).toEqual(['queued', 'after turn']);
  });
});
