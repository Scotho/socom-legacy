/**
 * XBOX-PERF piece 3: three's four MEETING PLACES, closed. A browser adaptation on the PRODUCT track, with no original:
 * it changes which of V8's elements kinds the page's matrix arrays are held in (CPU cost only), never a value, never
 * the order of any arithmetic, never a float's width, never a pixel -- under the precondition stated below (no
 * override of `fromArray`), which a test holds.
 *
 * What a meeting place is. three's `Matrix4.fromArray` (and `Matrix3`'s, `Vector3`'s) reads its argument at one keyed
 * site. The page hands that site foreign arrays: a plain array that crossed a worker's postMessage or a structured clone
 * arrives in V8's tagged HOLEY_ELEMENTS kind (every number boxed), and so does a rest parameter's or a spread's array.
 * three also hands that SAME site a matrix's OWN array in exactly four places (three 0.186.0, src/math):
 *   - `Matrix4.clone()`                       `new Matrix4().fromArray( this.elements )`
 *   - `Matrix3.clone()`                       `new this.constructor().fromArray( this.elements )`
 *   - `Vector3.setFromMatrixColumn(m, i)`     `this.fromArray( m.elements, index * 4 )`
 *   - `Vector3.setFromMatrix3Column(m, i)`    `this.fromArray( m.elements, index * 3 )`
 * Once the site has seen a tagged array and a double array, V8's optimised `fromArray` transitions every double array
 * that later passes it to HOLEY_ELEMENTS: a cloned matrix's own array turns tagged, and three's per-frame math
 * (`multiplyMatrices` and the rest) then spreads the generic kind to every live matrix -- in the lane's node runs some
 * three quarters of them within a hundred frames, the scene-graph math about three times as costly. Closing the four
 * places (each reads the matrix's own array at a site of this module's, which sees only matrix arrays) leaves no live
 * matrix tagged on V8 12.4, 13.6, 14.1 and 15.6. The evidence: origin/agent/xp-lab (tools/lab/xp-matrix/e2.mjs, the
 * chain in small) and its outputs on origin/agent/xp-lab-out-a3, origin/agent/xp-lab-out-d2, origin/agent/xp-lab-out-e;
 * the tests that hold it: test/threeMeetingPlaces.test.ts (the same doubles), test/matrixKindsMechanism.test.ts (the
 * canary), test/matrixKindsCure.test.ts (the proof).
 *
 * The precondition, exactly. three's four bodies DISPATCH through `this.fromArray` (`Matrix3.clone` on the new
 * `this.constructor()` instance, the two column readers on `this`, `Matrix4.clone` on a new base `Matrix4`); the
 * replacements read the array directly and call no `fromArray`. That is the same result for every class that does not
 * override `fromArray` and every prototype whose `fromArray` is three's own. A subclass of Vector3, Matrix3 or Matrix4
 * that overrides it, or a wrapper on one of those prototypes' `fromArray`, would see NO call from these four methods
 * (an instrument that wraps `fromArray` to count calls sees `clone` and the column reads no longer pass it: that is the
 * cure itself). None exists in the page's source or in three's: held by test/threeMeetingPlacesDispatch.test.ts. A
 * caller that kept a reference to one of the four original functions before the install still holds the original. The
 * install is one module instance per realm: a second bundled copy of three, or a worker that does not import the
 * install, keeps three's own methods (stock results, no cure).
 *
 * Under that precondition the values are the same, method by method (three's own bodies, pinned by
 * test/threeMeetingPlaces.test.ts):
 *   - `Matrix4.clone`: three's is `new Matrix4().fromArray( this.elements )`, and `Matrix4.fromArray( array, offset = 0 )`
 *     is `for ( let i = 0; i < 16; i ++ ) this.elements[ i ] = array[ i + offset ]`; here, with offset 0, the same loop
 *     stores `src[ i ]` into the new matrix's `elements[ i ]` for i = 0..15: the same sixteen numbers read from the same
 *     array into the same slots, no arithmetic on them.
 *   - `Matrix3.clone`: three's is `new this.constructor().fromArray( this.elements )`, `Matrix3.fromArray` the same loop
 *     over nine; here `new this.constructor()` (a subclass keeps its class) and the same nine stores.
 *   - `Vector3.setFromMatrixColumn( m, index )`: three's is `this.fromArray( m.elements, index * 4 )`, and
 *     `Vector3.fromArray( array, offset )` is `this.x = array[ offset ]; this.y = array[ offset + 1 ]; this.z =
 *     array[ offset + 2 ]; return this`; here the same three reads of `m.elements` at `index * 4`, `+ 1`, `+ 2` into
 *     x, y, z, and `return this`. The offset is the same integer product; the numbers read are not computed on.
 *   - `Vector3.setFromMatrix3Column( m, index )`: the same with `index * 3`.
 * A number copied by a JavaScript assignment is the same double whatever kind the array holds it in (a boxed number
 * and an unboxed double are one value): -0, NaN, the infinities and denormals included (Object.is-equal, tested).
 * Every signature and return value is kept: a clone returns the new object, a column reader returns `this`.
 *
 * The entries. `./threeMeetingPlacesInstall` calls `closeThreeMeetingPlaces()` at module scope, and every entry whose
 * import graph reaches three imports it FIRST (the viewer's package.json has no `sideEffects` field, so the bundler
 * keeps the bare import). The walk (test/threeMeetingPlacesEntries.test.ts, which pins this table):
 *   closed (reach three):   src/console/main.ts (index.html), src/entry.ts (setup/index.html),
 *                           src/xboxPrototype/main.ts (xbox-renderer/index.html), the workers src/worker.ts,
 *                           src/hdMenuDecodeWorker.ts, src/forge/forgeWorker.ts.
 *   reach no three:         src/projectSite/index.ts (the project pages), src/leaderboard/main.ts, src/match/main.ts,
 *                           src/player/main.ts, the workers src/discExtractWorker.ts, src/discCopyWorker.ts,
 *                           src/soundRenderWorker.ts, src/voice/voiceDecodeWorker.ts, src/voice/captureWorklet.ts,
 *                           src/frontEndTextureWorker.ts, src/movieWorker.ts, the service worker src/pwa/sw.ts
 *                           (built apart by pwaFiles.ts).
 * 'three' and 'three/webgpu' hand the same Matrix4, Matrix3 and Vector3 classes (tested), so one close covers both.
 *
 * THE CREDIT. The FIRST DIAGNOSIS of this mechanism is the Xbox contributor's: pull request #980 and the branches
 * agent/xbox-clone-fix (50a2f2411a) and agent/xbox-effects-matrix-kind (aeccf31c58), whose trace named
 * `Effects.setData` and the boxed live matrices. They are also an INDEPENDENT CURE of the same four methods and of the
 * effects' scene nodes. This cure covers both -- the same four methods closed, the effects' scene nodes posted as a
 * Float32Array (./postedKinds), and the workers that reach three closed as well -- so neither lands beside it.
 */
import { Matrix3, Matrix4, Vector3 } from 'three';

function cloneMatrix4(this: Matrix4): Matrix4 {
  const out = new Matrix4();
  const src = this.elements, dst = out.elements;
  for (let i = 0; i < 16; i++) dst[i] = src[i]!;
  return out;
}

function cloneMatrix3(this: Matrix3): Matrix3 {
  const out = new (this.constructor as new () => Matrix3)();
  const src = this.elements, dst = out.elements;
  for (let i = 0; i < 9; i++) dst[i] = src[i]!;
  return out;
}

function setFromMatrixColumn(this: Vector3, m: Matrix4, index: number): Vector3 {
  const e = m.elements, o = index * 4;
  this.x = e[o]!;
  this.y = e[o + 1]!;
  this.z = e[o + 2]!;
  return this;
}

function setFromMatrix3Column(this: Vector3, m: Matrix3, index: number): Vector3 {
  const e = m.elements, o = index * 3;
  this.x = e[o]!;
  this.y = e[o + 1]!;
  this.z = e[o + 2]!;
  return this;
}

/** Replaces three's four meeting places on the shared prototypes. Idempotent: each call stores the same functions. */
export function closeThreeMeetingPlaces(): void {
  (Matrix4.prototype as { clone: unknown }).clone = cloneMatrix4;
  (Matrix3.prototype as { clone: unknown }).clone = cloneMatrix3;
  (Vector3.prototype as { setFromMatrixColumn: unknown }).setFromMatrixColumn = setFromMatrixColumn;
  (Vector3.prototype as { setFromMatrix3Column: unknown }).setFromMatrix3Column = setFromMatrix3Column;
}
