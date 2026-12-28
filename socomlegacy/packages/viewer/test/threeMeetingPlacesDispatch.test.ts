import { describe, expect, it } from 'vitest';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Matrix3, Matrix4, Vector3 } from 'three';
import { closeThreeMeetingPlaces } from '../src/threeMeetingPlaces';
import { scanFromArrayDispatch, sourcesUnder, type DispatchScan, type DispatchSource } from './support/fromArrayDispatchScan';
import { PACKAGES } from './support/importClosure';
import { threeSrc } from './support/threeElementsScan';

/**
 * XBOX-PERF piece 3 (a browser adaptation, product track; no original): the DISPATCH PRECONDITION of
 * `../src/threeMeetingPlaces`. three's four bodies call `fromArray` through dynamic dispatch (`Matrix3.clone` on the
 * `new this.constructor()` instance, the two `Vector3` column readers on `this`, `Matrix4.clone` on a new base
 * `Matrix4`); the replacements read the matrix's own array directly. The two are the same result only where no
 * subclass of Vector3, Matrix3 or Matrix4 overrides `fromArray` and no prototype's `fromArray` is wrapped or
 * reassigned. This file holds that: over the page's source (every package's `src`), over three's own source, and --
 * before the install -- that the three prototypes are neither frozen nor sealed and the four properties are writable,
 * so the install's four assignments cannot stop partway.
 */

// Read before anything closes (this file's own module instance of three: nothing here has installed yet).
const PROTOS = { Matrix4: Matrix4.prototype, Matrix3: Matrix3.prototype, Vector3: Vector3.prototype } as const;
const FOUR: [keyof typeof PROTOS, string][] = [
  ['Matrix4', 'clone'], ['Matrix3', 'clone'], ['Vector3', 'setFromMatrixColumn'], ['Vector3', 'setFromMatrix3Column'],
];
const BEFORE = {
  frozen: Object.entries(PROTOS).map(([n, p]) => [n, Object.isFrozen(p)]),
  sealed: Object.entries(PROTOS).map(([n, p]) => [n, Object.isSealed(p)]),
  extensible: Object.entries(PROTOS).map(([n, p]) => [n, Object.isExtensible(p)]),
  four: FOUR.map(([c, k]) => {
    const d = Object.getOwnPropertyDescriptor(PROTOS[c], k);
    return [`${c}.${k}`, d === undefined ? 'absent' : { writable: d.writable, value: typeof d.value }];
  }),
  originals: FOUR.map(([c, k]) => (PROTOS[c] as unknown as Record<string, unknown>)[k]),
};

const src = (file: string, text: string): DispatchSource => ({ file, text });
const subs = (s: DispatchScan): string[] => s.subclasses.map((c) => `${c.name} extends ${c.base}${c.ownFromArray ? ' (own fromArray)' : ''}`);
const writes = (s: DispatchScan): string[] => s.prototypeWrites.map((w) => `${w.target} ${w.how} :${w.line}`);

describe('the scanner, on fixture sources', () => {
  it('a subclass that declares fromArray is found as overriding it', () => {
    const s = scanFromArrayDispatch([src('a.ts', `import { Vector3 } from 'three';\nclass Counted extends Vector3 {\n  fromArray(a: number[], o = 0): this { return super.fromArray(a, o); }\n}\n`)]);
    expect(subs(s)).toEqual(['Counted extends Vector3 (own fromArray)']);
    expect(writes(s)).toEqual([]);
  });

  it('a subclass that does not declare it is found, not overriding (a static or a different member is not one)', () => {
    const s = scanFromArrayDispatch([src('a.ts', `import { Matrix4 } from 'three';\nexport class Pose extends Matrix4 {\n  static fromArray(): void {}\n  toArray2(): number[] { return []; }\n}\n`)]);
    expect(subs(s)).toEqual(['Pose extends Matrix4']);
  });

  it('a namespace-qualified extends is found, with a property member, an accessor and a this-assignment each an override', () => {
    const s = scanFromArrayDispatch([src('a.ts', [
      `import * as THREE from 'three';`,
      `class A extends THREE.Matrix3 { fromArray = (a: number[]) => this; }`,
      `class B extends THREE.Vector3 { get fromArray() { return () => this; } }`,
      `class C extends THREE.Matrix4 { constructor() { super(); this.fromArray = () => this; } }`,
      `class D extends THREE.Matrix4 {}`,
    ].join('\n'))]);
    expect(subs(s)).toEqual([
      'A extends Matrix3 (own fromArray)', 'B extends Vector3 (own fromArray)', 'C extends Matrix4 (own fromArray)', 'D extends Matrix4',
    ]);
  });

  it('a renamed import, a class expression and a subclass of a subclass (in another file) are followed', () => {
    const s = scanFromArrayDispatch([
      src('b.ts', `import { Mid } from './a';\nexport class Leaf extends Mid { fromArray(): this { return this; } }\n`),
      src('a.ts', `import { Vector3 as V } from 'three';\nexport const Mid = class extends V {};\n`),
      src('c.js', `class Unrelated extends Object3D { fromArray() {} }\nclass Plain { fromArray() {} }\n`),
    ]);
    expect(subs(s)).toEqual(['Leaf extends Mid (own fromArray)', 'Mid extends Vector3']);
  });

  it('a prototype assignment is found (bare, namespaced, keyed, compound)', () => {
    const s = scanFromArrayDispatch([src('a.ts', [
      `import * as THREE from 'three';`,
      `import { Matrix4, Vector3 } from 'three';`,
      `const o = Matrix4.prototype.fromArray;`,
      `Matrix4.prototype.fromArray = function (a, b) { return o.call(this, a, b); };`,
      `(THREE.Vector3.prototype as any)['fromArray'] = o;`,
      `Vector3.prototype.fromArray ??= o;`,
      `Vector3.prototype.toArray = o;`,
      `Other.prototype.fromArray = o;`,
    ].join('\n'))]);
    expect(writes(s)).toEqual(['Matrix4 assignment :4', 'Vector3 assignment :5', 'Vector3 assignment :6']);
  });

  it('a defineProperty is found (Object, Reflect, defineProperties, Object.assign)', () => {
    const s = scanFromArrayDispatch([src('a.ts', [
      `import { Matrix3, Matrix4, Vector3 } from 'three';`,
      `Object.defineProperty(Matrix3.prototype, 'fromArray', { value() { return this; } });`,
      `Reflect.defineProperty(Vector3.prototype, "fromArray", {});`,
      `Object.defineProperties(Matrix4.prototype, { fromArray: { value: null } });`,
      `Object.assign(Matrix4.prototype, { fromArray() { return this; } });`,
      `Object.defineProperty(Matrix3.prototype, 'clone', {});`,
      `Object.defineProperty(Other.prototype, 'fromArray', {});`,
    ].join('\n'))]);
    expect(writes(s)).toEqual(['Matrix3 defineProperty :2', 'Vector3 defineProperty :3', 'Matrix4 defineProperties :4', 'Matrix4 assign :5']);
  });

  it('a clean source yields nothing: a call, a comment and a string are not findings', () => {
    const s = scanFromArrayDispatch([src('a.ts', [
      `import { Matrix4, Vector3 } from 'three';`,
      `// class X extends Vector3 { fromArray() {} }   Matrix4.prototype.fromArray = f;`,
      `const t = "Object.defineProperty(Matrix4.prototype, 'fromArray', {})";`,
      `class Holder { m = new Matrix4().fromArray([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); fromArray(): void {} }`,
      `const f = Vector3.prototype.fromArray;`,
      `export { t, f, Holder };`,
    ].join('\n'))]);
    expect(s).toEqual({ subclasses: [], prototypeWrites: [] });
  });
});

describe('no code dispatches fromArray anywhere but to three\'s own', () => {
  it("the page's source: no subclass of Vector3, Matrix3 or Matrix4 overrides fromArray; no prototype's fromArray is written", () => {
    const sources: DispatchSource[] = [];
    for (const pkg of readdirSync(PACKAGES).sort()) {
      const dir = join(PACKAGES, pkg, 'src');
      try { if (!statSync(dir).isDirectory()) continue; } catch { continue; }
      sources.push(...sourcesUnder(dir, ['.ts', '.tsx']));
    }
    expect(sources.length).toBeGreaterThan(100);
    const s = scanFromArrayDispatch(sources);
    const rel = (f: string): string => relative(PACKAGES, f).replace(/\\/g, '/');
    const all = s.subclasses.map((c) => `${c.name} extends ${c.base} (${rel(c.file)}:${c.line})`);
    console.info(`subclasses of Vector3, Matrix3 or Matrix4 in packages/*/src: ${all.length ? all.join('; ') : 'none'}`);
    const overriding = s.subclasses.filter((c) => c.ownFromArray).map((c) => `${c.name} extends ${c.base} (${rel(c.file)}:${c.line})`);
    expect(overriding, `a subclass overrides fromArray; every subclass found: ${all.join('; ') || 'none'}`).toEqual([]);
    expect(s.prototypeWrites.map((w) => `${w.target}.prototype.fromArray ${w.how} (${rel(w.file)}:${w.line})`)).toEqual([]);
  }, 120_000);

  it("three's own source: no class extends Vector3, Matrix3 or Matrix4 with its own fromArray; no prototype's fromArray is written", () => {
    const root = threeSrc();
    const sources = sourcesUnder(root, ['.js']);
    expect(sources.length).toBeGreaterThan(300);
    const s = scanFromArrayDispatch(sources);
    const rel = (f: string): string => relative(root, f).replace(/\\/g, '/');
    const all = s.subclasses.map((c) => `${c.name} extends ${c.base} (${rel(c.file)}:${c.line})`);
    console.info(`subclasses of Vector3, Matrix3 or Matrix4 in three's src: ${all.length ? all.join('; ') : 'none'}`);
    expect(s.subclasses.filter((c) => c.ownFromArray).map((c) => `${c.name} extends ${c.base} (${rel(c.file)}:${c.line})`),
      `every subclass found: ${all.join('; ') || 'none'}`).toEqual([]);
    expect(s.prototypeWrites.map((w) => `${w.target}.prototype.fromArray ${w.how} (${rel(w.file)}:${w.line})`)).toEqual([]);
  }, 120_000);
});

describe('the install cannot stop partway on this three', () => {
  it('before the install: the three prototypes are neither frozen nor sealed, and each of the four is a writable own function', () => {
    expect(BEFORE.frozen).toEqual([['Matrix4', false], ['Matrix3', false], ['Vector3', false]]);
    expect(BEFORE.sealed).toEqual([['Matrix4', false], ['Matrix3', false], ['Vector3', false]]);
    expect(BEFORE.extensible).toEqual([['Matrix4', true], ['Matrix3', true], ['Vector3', true]]);
    expect(BEFORE.four).toEqual([
      ['Matrix4.clone', { writable: true, value: 'function' }],
      ['Matrix3.clone', { writable: true, value: 'function' }],
      ['Vector3.setFromMatrixColumn', { writable: true, value: 'function' }],
      ['Vector3.setFromMatrix3Column', { writable: true, value: 'function' }],
    ]);
  });

  it('the install then replaces all four (none is left three\'s own)', () => {
    closeThreeMeetingPlaces();
    const after = FOUR.map(([c, k]) => (PROTOS[c] as unknown as Record<string, unknown>)[k]);
    expect(after.map((f, i) => typeof f === 'function' && f !== BEFORE.originals[i])).toEqual([true, true, true, true]);
  });
});
