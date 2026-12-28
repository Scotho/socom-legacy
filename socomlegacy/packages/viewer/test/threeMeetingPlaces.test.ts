import { describe, expect, it } from 'vitest';
import { Matrix3, Matrix4, Vector3 } from 'three';
import * as webgpu from 'three/webgpu';
import { closeThreeMeetingPlaces } from '../src/threeMeetingPlaces';
import { scanElementsArguments } from './support/threeElementsScan';

/**
 * XBOX-PERF piece 3 (a browser adaptation, product track; no original): three's four MEETING PLACES -- the methods that
 * hand a matrix's own `elements` to `fromArray`, the keyed read site every foreign array also passes -- closed by
 * `../src/threeMeetingPlaces`. This file pins three's text of the four and of the three `fromArray` bodies BEFORE it
 * closes them (a three bump that changes their shape fails here, so the shim cannot silently stop covering them), pins
 * by a scan of three's source that these four are the only such places, then closes and proves the replacements store
 * the very doubles three's own would.
 */

const text = (f: unknown): string => String(f).replace(/\s+/g, ' ');

// Taken before anything closes: three's own methods, to compare the replacements with.
const ORIGINAL = {
  m4clone: Matrix4.prototype.clone, m3clone: Matrix3.prototype.clone,
  column: Vector3.prototype.setFromMatrixColumn, column3: Vector3.prototype.setFromMatrix3Column,
};
const TEXT_BEFORE = {
  m4clone: text(Matrix4.prototype.clone), m3clone: text(Matrix3.prototype.clone),
  column: text(Vector3.prototype.setFromMatrixColumn), column3: text(Vector3.prototype.setFromMatrix3Column),
  m4from: text(Matrix4.prototype.fromArray), m3from: text(Matrix3.prototype.fromArray), v3from: text(Vector3.prototype.fromArray),
};

/** A seeded generator (mulberry32), so a failure names a reproducible case. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// The awkward doubles: a negative zero, a NaN, both infinities, the smallest denormal, a large and a fractional value.
const SPECIAL = [-0, 0, NaN, Infinity, -Infinity, Number.MIN_VALUE, -Number.MIN_VALUE, 2.2250738585072014e-308 / 3, 1e308, 0.1, -1.5];
function values(n: number, seed: number): number[] {
  const r = rng(seed);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(r() < 0.3 ? SPECIAL[Math.floor(r() * SPECIAL.length)]! : (r() - 0.5) * 10 ** Math.floor(r() * 12 - 4));
  return out;
}
function m4(seed: number): Matrix4 { const m = new Matrix4(); const v = values(16, seed); for (let i = 0; i < 16; i++) m.elements[i] = v[i]!; return m; }
function m3(seed: number): Matrix3 { const m = new Matrix3(); const v = values(9, seed); for (let i = 0; i < 9; i++) m.elements[i] = v[i]!; return m; }
const sameEach = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => a.length === b.length && Array.from(a).every((x, i) => Object.is(x, b[i]));

describe("three's meeting places, pinned before they are closed", () => {
  it("three's text of the four methods and of the three fromArray bodies is the text the shim was written against", () => {
    expect(TEXT_BEFORE).toEqual({
      m4clone: 'clone() { return new Matrix4().fromArray( this.elements ); }',
      m3clone: 'clone() { return new this.constructor().fromArray( this.elements ); }',
      column: 'setFromMatrixColumn( m, index ) { return this.fromArray( m.elements, index * 4 ); }',
      column3: 'setFromMatrix3Column( m, index ) { return this.fromArray( m.elements, index * 3 ); }',
      m4from: 'fromArray( array, offset = 0 ) { for ( let i = 0; i < 16; i ++ ) { this.elements[ i ] = array[ i + offset ]; } return this; }',
      m3from: 'fromArray( array, offset = 0 ) { for ( let i = 0; i < 9; i ++ ) { this.elements[ i ] = array[ i + offset ]; } return this; }',
      v3from: 'fromArray( array, offset = 0 ) { this.x = array[ offset ]; this.y = array[ offset + 1 ]; this.z = array[ offset + 2 ]; return this; }',
    });
  });

  it("a scan of three's source finds exactly four calls that hand fromArray an expression ending in .elements", () => {
    const rows = scanElementsArguments();
    expect(rows.filter((r) => r.callee === 'fromArray' && r.endsWithElements).map((r) => r.row)).toEqual([
      'math/Matrix3.js:620 fromArray(this.elements)',
      'math/Matrix4.js:165 fromArray(this.elements)',
      'math/Vector3.js:1098 fromArray(m.elements)',
      'math/Vector3.js:1111 fromArray(m.elements)',
    ]);
    // Every other place `.elements` stands in a call's argument list, pinned, so a fifth meeting place fails here. Each
    // reads one element (a number), never hands an array on. The scan's limit: an alias (`const e = m.elements`, then
    // `f( e )`) is not seen (./support/threeElementsScan).
    expect(rows.filter((r) => !(r.callee === 'fromArray' && r.endsWithElements)).map((r) => r.row)).toEqual([
      'core/Raycaster.js:129 set(camera.projectionMatrix.elements[ 14 ])',
      'renderers/common/XRManager.js:1604 atan(1 / camera.projectionMatrix.elements[ 5 ])',
      'renderers/webxr/WebXRManager.js:831 atan(1 / camera.projectionMatrix.elements[ 5 ])',
    ]);
  });

  it("'three' and 'three/webgpu' hand the same Matrix4, Matrix3 and Vector3 classes (one close covers both)", () => {
    expect(webgpu.Matrix4).toBe(Matrix4);
    expect(webgpu.Matrix3).toBe(Matrix3);
    expect(webgpu.Vector3).toBe(Vector3);
  });
});

describe('the meeting places closed: the same doubles, no arithmetic', () => {
  it('closes all four (each method is replaced, the fromArray bodies are not)', () => {
    closeThreeMeetingPlaces();
    expect(Matrix4.prototype.clone).not.toBe(ORIGINAL.m4clone);
    expect(Matrix3.prototype.clone).not.toBe(ORIGINAL.m3clone);
    expect(Vector3.prototype.setFromMatrixColumn).not.toBe(ORIGINAL.column);
    expect(Vector3.prototype.setFromMatrix3Column).not.toBe(ORIGINAL.column3);
    expect(text(Matrix4.prototype.fromArray)).toBe(TEXT_BEFORE.m4from);
    // none of the four reaches fromArray any more
    for (const f of [Matrix4.prototype.clone, Matrix3.prototype.clone, Vector3.prototype.setFromMatrixColumn, Vector3.prototype.setFromMatrix3Column]) expect(text(f)).not.toContain('fromArray');
  });

  it('closing twice is the same as once', () => {
    closeThreeMeetingPlaces();
    const once = [Matrix4.prototype.clone, Matrix3.prototype.clone, Vector3.prototype.setFromMatrixColumn, Vector3.prototype.setFromMatrix3Column];
    closeThreeMeetingPlaces();
    expect([Matrix4.prototype.clone, Matrix3.prototype.clone, Vector3.prototype.setFromMatrixColumn, Vector3.prototype.setFromMatrix3Column]).toEqual(once);
  });

  it("Matrix4.clone: a new Matrix4 whose sixteen elements are Object.is-equal to three's clone's, the source untouched", () => {
    closeThreeMeetingPlaces();
    for (let seed = 1; seed <= 200; seed++) {
      const src = m4(seed);
      const before = Array.from(src.elements);
      const theirs = ORIGINAL.m4clone.call(src);
      const ours = src.clone();
      expect(ours).toBeInstanceOf(Matrix4);
      expect(ours).not.toBe(src);
      expect(ours.elements).not.toBe(src.elements);
      expect(sameEach(ours.elements, theirs.elements), `seed ${seed}`).toBe(true);
      expect(sameEach(src.elements, before), `seed ${seed}: the source`).toBe(true);
    }
  });

  it("Matrix3.clone: new this.constructor() (a subclass keeps its class), nine elements Object.is-equal to three's", () => {
    closeThreeMeetingPlaces();
    class Sub extends Matrix3 { readonly sub = true; }
    for (let seed = 1; seed <= 200; seed++) {
      const src = m3(seed);
      const before = Array.from(src.elements);
      const theirs = ORIGINAL.m3clone.call(src);
      const ours = src.clone();
      expect(ours).toBeInstanceOf(Matrix3);
      expect(ours).not.toBe(src);
      expect(sameEach(ours.elements, theirs.elements), `seed ${seed}`).toBe(true);
      expect(sameEach(src.elements, before), `seed ${seed}: the source`).toBe(true);
      const s = new Sub(); for (let i = 0; i < 9; i++) s.elements[i] = src.elements[i]!;
      const sc = s.clone();
      expect(sc).toBeInstanceOf(Sub);
      expect(sc.constructor).toBe(Sub);
      expect(sameEach(sc.elements, ORIGINAL.m3clone.call(s).elements)).toBe(true);
    }
  });

  it("the column readers: every column equal to three's (Object.is), and each returns this", () => {
    closeThreeMeetingPlaces();
    for (let seed = 1; seed <= 200; seed++) {
      const m = m4(seed), n = m3(seed + 1000);
      for (let c = 0; c < 4; c++) {
        const ours = new Vector3(7, 8, 9), theirs = new Vector3(7, 8, 9);
        expect(ours.setFromMatrixColumn(m, c)).toBe(ours);
        ORIGINAL.column.call(theirs, m, c);
        expect(sameEach([ours.x, ours.y, ours.z], [theirs.x, theirs.y, theirs.z]), `seed ${seed} column ${c}`).toBe(true);
      }
      for (let c = 0; c < 3; c++) {
        const ours = new Vector3(7, 8, 9), theirs = new Vector3(7, 8, 9);
        expect(ours.setFromMatrix3Column(n, c)).toBe(ours);
        ORIGINAL.column3.call(theirs, n, c);
        expect(sameEach([ours.x, ours.y, ours.z], [theirs.x, theirs.y, theirs.z]), `seed ${seed} column3 ${c}`).toBe(true);
      }
    }
  });

  it("Vector3.setFromMatrixScale (three's own caller of the column reader) keeps its values", () => {
    closeThreeMeetingPlaces();
    for (let seed = 1; seed <= 50; seed++) {
      const m = m4(seed);
      const ours = new Vector3().setFromMatrixScale(m);
      const theirs = new Vector3();
      const sx = ORIGINAL.column.call(new Vector3(), m, 0).length(), sy = ORIGINAL.column.call(new Vector3(), m, 1).length(), sz = ORIGINAL.column.call(new Vector3(), m, 2).length();
      theirs.set(sx, sy, sz);
      expect(sameEach([ours.x, ours.y, ours.z], [theirs.x, theirs.y, theirs.z]), `seed ${seed}`).toBe(true);
    }
  });
});
