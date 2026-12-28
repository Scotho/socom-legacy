import { types } from 'node:util';
import { expect } from 'vitest';

/**
 * Issue #1108 (VITEST-WORKER-ONTASKUPDATE-FLAKE, LATER 2631; a test instrument, product track: no original, and no
 * value of the game's is read or changed here). vitest's test worker calls its main process over an RPC whose answer it
 * waits 60 s for; a test that holds the worker's event loop longer -- one synchronous stretch, or a chain of awaits that
 * never leaves the microtask queue -- ends the run with `[vitest-worker]: Timeout calling "onTaskUpdate"`, an unhandled
 * error that fails the run though every test passed. Two tools for a dev-disc test whose work is long:
 *   - `turn()`: one turn of the event loop (a `setImmediate`), so that the worker's waiting messages are answered.
 *   - `expectEqualInTurns(actual, expected)`: `expect(actual).toEqual(expected)` -- the same verdict -- made in pieces,
 *     with a turn of the loop whenever a run of pieces has held it for `turnMs` (100 ms unless told otherwise).
 *
 * WHY THE VERDICT IS toEqual's, BY CONSTRUCTION (read against vitest 3.2.7, `@vitest/expect`: toEqual is
 * `equals(a, b, [iterableEquality])`, its walk `eq`). Assumed: no custom equality tester is registered
 * (`expect.addEqualityTesters`; redotcom has none, and no `setupFiles`), and the built-in prototypes carry nothing added.
 * The walk splits a pair only where splitting cannot change the verdict; every other pair is toEqual's alone:
 *   1. A primitive or a function on either side: toEqual on the pair. Nothing is reachable from it, and `eq` parts
 *      before its cycle stacks unless both sides are objects, so the pair is judged alike alone or within the whole.
 *   2. Two BARE typed arrays: of a built-in class exactly (the prototype one of the eleven), with no own key but their
 *      indices (`Reflect.ownKeys` as many as the real length, read through `%TypedArray%.prototype`'s `length` getter).
 *      With nothing of their own to consult, toEqual's verdict on two of one class is: the same real length and every
 *      element equal by `Object.is` -- what the helper checks, the length and then toEqual on `subarray` slices of
 *      `TURN_SLICE` covering every index (each slice is itself a bare array of the class). Short, or of two classes:
 *      toEqual on the pair (no reference leaves a typed array, so no cycle stack is at stake).
 *   3. Two PLAIN containers of one kind, neither a Proxy, no accessor among their own properties, within
 *      `MAX_WALK_DEPTH` (1,000) plain levels of the top: objects of `Object.prototype` or null whose own keys are all
 *      strings and none `asymmetricMatch` or `nodeType`; or Arrays of `Array.prototype` with no own key but their
 *      indices and `length`. `eq` takes such a pair to its key branch (no matcher, iterable, class tag of its own, DOM
 *      node, URL or Error can be one) and the walk does what that branch does: `Object.is`, the same two cycle stacks,
 *      an Array's length, the defined keys (own enumerable, value not undefined) the same on each side, then each value
 *      by these same rules. Data properties only, since toEqual reads a key more often than the walk (three times on
 *      the expected side) and a getter may answer otherwise each time.
 *   4. Anything else anywhere (a Map, a Date, a class instance, a matcher, a typed array that is not bare, an
 *      accessor, a plain level past 1,000): the WHOLE comparison goes to toEqual at once, from the top, so no cycle
 *      stack is lost and toEqual's own call stack decides what it cannot recurse (`whole` in the count).
 * A failure is an assertion that names the path where the two part (`$.streams[3].sound.left[16384..]`).
 *
 * WHERE IT DIFFERS (the final re-read of 230b8f75b6): ONE case, STRICTER, accepted. A key that is own but not
 * enumerable on the expected side: toEqual counts the enumerable keys on each side and then asks each of actual's only
 * to be own on expected, so `{x: 1}` against `{x (not enumerable): 1, z: 5}` passes it; the walk asks for the same
 * enumerable keys on each side, and fails it. Otherwise, under its two assumptions above, the helper is never looser
 * than toEqual (test/equalInTurns.test.ts holds the cases, the stricter one named as such).
 */

/** The real `setImmediate`, taken when this module loads: a test's later `vi.useFakeTimers()` cannot capture it. */
const realSetImmediate = globalThis.setImmediate;

/** One turn of the event loop: resolves after the callbacks already queued on it (the real `setImmediate`). */
export const turn = (): Promise<void> => new Promise((ok) => { realSetImmediate(ok); });

/**
 * For a long loop of a test's own (issue #1108): `await pace()` at each item gives the loop one `turn()` once `ms` (100
 * unless told otherwise) have passed since the last, and between them returns at once. Only the event loop's waiting
 * work runs in a turn -- the worker's RPC, a real timer already due -- never the loop's next item.
 */
export function pacer(ms = 100): () => Promise<void> {
  let last = performance.now();
  return async () => {
    if (performance.now() - last < ms) return;
    await turn();
    last = performance.now();
  };
}

/** The real timers, taken when this module loads, as `realSetImmediate` is. */
const realSetInterval = globalThis.setInterval, realClearInterval = globalThis.clearInterval;

/**
 * The longest a long test may hold the loop in one stretch: a third of the 60 s vitest waits for its main process. A
 * test instrument's bound, not a budget of the game's: the work between two turns of `pacer` is far shorter.
 */
export const LOOP_HELD_MAX_MS = 20_000;

/**
 * Watch the event loop from now on: `longest()` stops the watch and answers the longest stretch (ms) it was held, the
 * stretch just before the call included. A long test asks it at its end, so a loop that loses its pauses is red there,
 * and not a whole run lost to `Timeout calling "onTaskUpdate"`.
 */
export function watchLoop(everyMs = 50): { longest(): Promise<number> } {
  let last = performance.now(), most = 0;
  const seen = (): void => { const now = performance.now(); most = Math.max(most, now - last); last = now; };
  const timer = realSetInterval(seen, everyMs);
  timer.unref?.();
  return {
    longest: async () => {
      seen();
      await turn();
      realClearInterval(timer);
      return most;
    },
  };
}

/** The elements of a long typed array compared by one toEqual: about 50 ms of `iterableEquality` on the hub. */
export const TURN_SLICE = 16384;

export interface InTurnsOptions {
  /** Turn the loop once a run of pieces has held it this long (ms); 0, after every piece. */
  turnMs?: number;
  /** Called after each turn (the helper's own test: that a queued callback ran between pieces). */
  onTurn?: () => void;
}

/**
 * What a comparison did: its toEqual calls, the typed-array elements they covered, the turns it gave the loop, and
 * whether it handed the whole comparison to toEqual at once (rule 4: then nothing was split).
 */
export interface InTurnsCount { checks: number; elements: number; turns: number; whole: boolean }

type Typed = Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array | Int32Array | Uint32Array
  | Float32Array | Float64Array | BigInt64Array | BigUint64Array;

/** `%TypedArray%.prototype`'s own `length` getter: a typed array's real length, whatever it carries of its own. */
const realLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Int8Array.prototype), 'length')!.get as (this: Typed) => number;
const TYPED_PROTOTYPES: ReadonlySet<object> = new Set([Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array,
  Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array].map((C) => C.prototype));

/** Rule 2's bare typed array: of a built-in class exactly, no own key but its indices. */
function bareTyped(x: object): x is Typed {
  return ArrayBuffer.isView(x) && TYPED_PROTOTYPES.has(Object.getPrototypeOf(x)) && Reflect.ownKeys(x).length === realLength.call(x as Typed);
}

const isIndex = (k: string | symbol): boolean => typeof k === 'string' && /^(0|[1-9]\d*)$/.test(k) && Number(k) < 2 ** 32 - 1;

/** Rule 3's plain container, by kind; null for anything else. */
function plainKind(x: object): 'object' | 'array' | null {
  if (types.isProxy(x)) return null;
  const proto: unknown = Object.getPrototypeOf(x);
  const kind = Array.isArray(x) ? (proto === Array.prototype ? 'array' : null) : (proto === Object.prototype || proto === null ? 'object' : null);
  if (kind === null) return null;
  for (const k of Reflect.ownKeys(x)) {
    if (typeof k !== 'string') return null;
    if (kind === 'array' ? k !== 'length' && !isIndex(k) : k === 'asymmetricMatch' || k === 'nodeType') return null;
    // An accessor may answer otherwise at each read, and toEqual reads a key more often than the walk does.
    const d = Object.getOwnPropertyDescriptor(x, k)!;
    if ('get' in d || 'set' in d) return null;
  }
  return kind;
}

/** Deeper than this many plain levels the comparison goes whole: toEqual's own stack then decides (rule 4). */
const MAX_WALK_DEPTH = 1000;

/** `eq`'s keys for a plain container: its own enumerable keys whose value is not undefined. */
function definedKeys(x: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const k in x) if (Object.prototype.hasOwnProperty.call(x, k) && x[k] !== undefined) out.push(k);
  return out;
}

/** Rule 4: thrown from inside the walk; the comparison is then made by toEqual whole. */
class WholeInstead extends Error {}

/** `expect(actual).toEqual(expected)`, in pieces with turns of the loop between them (see the file's header). */
export async function expectEqualInTurns(actual: unknown, expected: unknown, options: InTurnsOptions = {}): Promise<InTurnsCount> {
  const turnMs = options.turnMs ?? 100;
  const count: InTurnsCount = { checks: 0, elements: 0, turns: 0, whole: false };
  let since = performance.now();
  const piece = async (): Promise<void> => {
    count.checks++;
    if (performance.now() - since < turnMs) return;
    await turn();
    count.turns++;
    options.onTurn?.();
    since = performance.now();
  };
  const aStack: object[] = [], bStack: object[] = [];

  const walk = async (a: unknown, b: unknown, path: string): Promise<void> => {
    // Rule 1.
    if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
      expect(a, path).toEqual(b);
      await piece();
      return;
    }
    // Rule 2.
    if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b) && bareTyped(a) && bareTyped(b)) {
      const n = realLength.call(a);
      if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b) || n <= TURN_SLICE) {
        expect(a, path).toEqual(b);
        count.elements += n;
        await piece();
        return;
      }
      expect(n, `${path}.length`).toBe(realLength.call(b));
      await piece();
      for (let i = 0; i < n; i += TURN_SLICE) {
        const sa = a.subarray(i, i + TURN_SLICE), sb = b.subarray(i, i + TURN_SLICE);
        expect(sa, `${path}[${i}..]`).toEqual(sb);
        count.elements += sa.length;
        await piece();
      }
      return;
    }
    // Rule 3, else rule 4.
    const kind = plainKind(a);
    if (kind === null || plainKind(b) !== kind || aStack.length >= MAX_WALK_DEPTH) throw new WholeInstead();
    if (Object.is(a, b)) { await piece(); return; }
    // `eq`'s cycle rule: a pair met again on the way down is equal only where both sides close the same loop.
    for (let l = aStack.length - 1; l >= 0; l--) {
      if (aStack[l] === a) { expect(bStack[l] === b, `${path}: a cycle on one side closes where the other's does not`).toBe(true); return; }
      if (bStack[l] === b) { expect(false, `${path}: a cycle on the expected side the actual side does not close`).toBe(true); }
    }
    const ra = a as Record<string, unknown>, rb = b as Record<string, unknown>;
    if (kind === 'array') expect((a as unknown[]).length, `${path}.length`).toBe((b as unknown[]).length);
    const ka = definedKeys(ra), kb = definedKeys(rb);
    // As many on each side and each of actual's defined on expected: for keys that are strings, the same set.
    expect([...ka].sort(), `${path} (keys)`).toEqual([...kb].sort());
    await piece();
    aStack.push(a); bStack.push(b);
    for (const k of ka) await walk(ra[k], rb[k], kind === 'array' ? `${path}[${k}]` : `${path}.${k}`);
    aStack.pop(); bStack.pop();
  };

  try {
    await walk(actual, expected, '$');
  } catch (e) {
    if (!(e instanceof WholeInstead)) throw e;
    count.whole = true;
    count.checks++;
    expect(actual).toEqual(expected);
  }
  return count;
}
