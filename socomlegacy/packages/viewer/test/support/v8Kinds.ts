/**
 * XBOX-PERF piece 3 (a test instrument, product track; no original): V8's elements kind of an array, read through V8's
 * natives (`%HasDoubleElements` and the like), enabled at run time by `node:v8`'s `setFlagsFromString`. Only the
 * matrix-kind tests import it; the flag stays on for their worker's life, which reads kinds and changes no value.
 */
import v8 from 'node:v8';

v8.setFlagsFromString('--allow-natives-syntax');

const native = (name: string): ((a: unknown) => boolean) => new Function('a', `return %${name}(a)`) as (a: unknown) => boolean;
const holey = native('HasHoleyElements'), smi = native('HasSmiElements'), dbl = native('HasDoubleElements');
const obj = native('HasObjectElements'), dict = native('HasDictionaryElements');

export type Kind = 'PACKED_SMI' | 'HOLEY_SMI' | 'PACKED_DOUBLE' | 'HOLEY_DOUBLE' | 'PACKED_ELEMENTS' | 'HOLEY_ELEMENTS' | 'DICTIONARY' | 'OTHER' | string;

/** An array's elements kind; a typed array is named by its class, which holds its numbers unboxed by construction. */
export function kindOf(a: unknown): Kind {
  if (ArrayBuffer.isView(a)) return a.constructor.name;
  if (!Array.isArray(a)) return typeof a;
  const h = holey(a);
  if (smi(a)) return h ? 'HOLEY_SMI' : 'PACKED_SMI';
  if (dbl(a)) return h ? 'HOLEY_DOUBLE' : 'PACKED_DOUBLE';
  if (obj(a)) return h ? 'HOLEY_ELEMENTS' : 'PACKED_ELEMENTS';
  if (dict(a)) return 'DICTIONARY';
  return 'OTHER';
}

/** A tagged kind: every number held boxed (the generic kinds and the dictionary). */
export const isTagged = (k: Kind): boolean => k === 'PACKED_ELEMENTS' || k === 'HOLEY_ELEMENTS' || k === 'DICTIONARY';
/** A double kind (or a smi kind, which a matrix only holds before its first fractional store, or a typed array). */
export const isUnboxed = (k: Kind): boolean => !isTagged(k) && k !== 'OTHER';

/** Counts by kind, for a failure message. */
export function census(arrays: Iterable<unknown>): { total: number; tagged: number; byKind: Record<string, number> } {
  const byKind: Record<string, number> = {};
  let total = 0, tagged = 0;
  for (const a of arrays) {
    const k = kindOf(a);
    byKind[k] = (byKind[k] ?? 0) + 1;
    total++;
    if (isTagged(k)) tagged++;
  }
  return { total, tagged, byKind };
}

/**
 * The census's kinds that are NOT `want`, with their counts (the proof's bar is that this is empty).
 */
export function offKind(c: { byKind: Record<string, number> }, want: Kind = 'PACKED_DOUBLE'): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(c.byKind)) if (k !== want) out[k] = n;
  return out;
}

/** V8's optimisation hooks, for warming a function into its optimised code. */
export const prepareForOptimization = new Function('f', '%PrepareFunctionForOptimization(f)') as (f: unknown) => void;
export const optimizeOnNextCall = new Function('f', '%OptimizeFunctionOnNextCall(f)') as (f: unknown) => void;
