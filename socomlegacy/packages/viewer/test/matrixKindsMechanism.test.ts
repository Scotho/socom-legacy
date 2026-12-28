import { describe, expect, it } from 'vitest';
import { isTagged, kindOf, optimizeOnNextCall, prepareForOptimization } from './support/v8Kinds';
import { Matrix4 } from 'three';

/**
 * XBOX-PERF piece 3 (a test instrument, product track; no original): the CANARY that the mechanism the cure answers is
 * live in this node's V8. It NEVER closes three's meeting places (its own file, so its own isolate). Three's own
 * `Matrix4.fromArray` is fed a structured clone's plain array (V8's tagged HOLEY_ELEMENTS) and packed double arrays,
 * warmed into its optimised code; then a bystander matrix is cloned (`clone()` hands the bystander's own array to that
 * same `fromArray` site), and the bystander's own array turns tagged.
 *
 * If this ever fails after a node upgrade, V8 stopped doing it, and `matrixKindsCure.test.ts` no longer bites (its red
 * cannot happen): re-measure (the lane's node runs, origin/agent/xp-lab's tools/lab/xp-matrix/e2.mjs) before deleting
 * either.
 */

const sixteen = (k: number): number[] => {
  const a: number[] = [];
  for (let i = 0; i < 16; i++) a.push(i * 1.5 + 0.25 + k * 0.001);
  return a;
};

describe("the matrix kinds mechanism (three's own classes, unpatched)", () => {
  it('a structured clone of a plain double array arrives HOLEY_ELEMENTS; the plain array is PACKED_DOUBLE', () => {
    expect(kindOf(sixteen(0))).toBe('PACKED_DOUBLE');
    expect(kindOf(structuredClone(sixteen(0)))).toBe('HOLEY_ELEMENTS');
  });

  it("optimised fromArray, having seen a tagged and a double array, turns a cloned bystander's own array tagged", () => {
    const posted = structuredClone(sixteen(1));
    const target = new Matrix4();
    const fromArray = Matrix4.prototype.fromArray;
    prepareForOptimization(fromArray);
    for (let i = 0; i < 30_000; i++) target.fromArray(i % 2 === 0 ? posted : sixteen(i));
    optimizeOnNextCall(fromArray);
    target.fromArray(sixteen(2));
    for (let i = 0; i < 2_000; i++) target.fromArray(i % 2 === 0 ? posted : sixteen(i));

    const bystander = new Matrix4().makeRotationY(0.3).setPosition(1.5, 2.5, 3.5);
    expect(kindOf(bystander.elements)).toBe('PACKED_DOUBLE');
    const copy = bystander.clone();
    expect(Array.from(copy.elements)).toEqual(Array.from(bystander.elements));
    expect(isTagged(kindOf(bystander.elements)), `the bystander's own array after clone(): ${kindOf(bystander.elements)}`).toBe(true);
  });
});
