/**
 * XBOX-PERF piece 3, part (ii): THE BOUNDARY RULE -- no posted plain array of numbers stands where a matrix or a vector
 * that the page hands to a three reader is declared. A browser adaptation on the PRODUCT track, with no original: it
 * names which elements kind the worker's numbers cross the postMessage boundary in, never a value.
 *
 * Why. A plain array that crosses a worker's postMessage (a structured clone) arrives in V8's tagged HOLEY_ELEMENTS kind,
 * whatever it held; handed to three's `fromArray`, it is the foreign array at the keyed site three's own clones also
 * read (./threeMeetingPlaces, its header). A typed array crosses as a typed array: the same numbers, unboxed. So a matrix
 * or a vector at a DECLARED path (`POSTED_MATH`, below) is posted as a typed array (`EffectData.sceneNodes`: a
 * Float32Array since this head, the sixteen float32 values `Array.from` had widened to doubles before: the same doubles
 * reach the matrix). That is scoped to the declared paths, not said of every matrix the page hands to three: four plain
 * Forge matrices are named below, and at an undeclared path (the bodies' matrices, below) only a plain array of a
 * matrix's length (16, 12 or 9, `MATRIX_SHAPED_LENGTHS`) is refused; a plain array of 3 there passes, as a test shows.
 *
 * `postedPlainNumberArrays` walks a payload (objects, arrays, Maps, Sets; a typed array or an ArrayBuffer is a leaf) and
 * returns every plain array of one or more elements all numbers, with its path (`a.b.3.c`; a Map's entry is
 * `<key>`, a Set's member its insertion index). `POSTED_MATH` names, for eight kinds of message src/worker.ts posts
 * (index, sound, soundLoops, effects, armory, loading, play, map; its soundPhase, mod-disc, progress and error
 * messages have no entry), the DECLARED paths (`*` any one segment): the first rule refuses a plain array of one or
 * more numbers there (test/postedKinds.test.ts, "the two refusals"). It is NOT a list of everything the match page
 * hands to three: the bodies' matrices (the block above `POSTED_MATH`) are handed to three as posted and are not
 * entries. A plain number array that no three reader takes (cells, indices, a walk order ...) is not declared; the
 * tests' allow list (test/support/postedRefusals.ts, `MATRIX_SHAPED_ALLOWED`) classes, a, b or c, the matrix-shaped
 * ones its entries name, and a matrix-shaped one on no entry is refused (the second rule).
 * EACH REFUSAL HOLDS AT THE FIRST PATH VISITED. The walk visits each object once (its `seen` set), so where an allowed
 * direct entry and a forbidden nested entry share the same array and the allowed one is visited first, this walker
 * and the tests' twin (test/support/postedRefusals.ts, `payloadNumberArrays`) both skip the nested path: their
 * comparison agrees while no refusal is reported (a limit, named in that file's header).
 *
 * FOUR posted plain matrices are KNOWN to be read by three IN THE FORGE and are NOT declared: map.doors.*.parent and
 * map.doors.*.local (src/forge/placedDoors.ts:41, :117), map.gates.*.parent (src/forge/placedAccess.ts:786) and
 * map.turrets.*.firepointMatrix (src/forge/turrets.ts:105; posted plain at packages/scene/src/turrets.ts:289). The
 * match page reads the same fields through its own maths. They are harmless to a matrix's own array under the closed
 * meeting places (./threeMeetingPlaces) AS MEASURED ON THE MATCH PAGE, the Forge page unmeasured; they are to be typed
 * at their producers later (LATER FORGE-POSTED-MATRICES-TYPED).
 * THE REST OF THE FORGE AND THE XBOX PROTOTYPE ARE NOT SURVEYED TO THE END: on 2026-12-13, from packages/viewer,
 * `grep -rn "fromArray(" <dir> | wc -l` (lines) and `grep -ro "fromArray(" <dir> | wc -l` (calls) count 26 lines
 * holding 27 calls under src/forge and 19 lines holding 21 calls under src/xboxPrototype; not each was traced to the
 * source of its argument.
 *
 * WHICH MESSAGE KINDS A TEST HOLDS: effects, map and play, by test/postedKindsDisc.devdisc.test.ts over the worker's
 * real payloads (one map by default; every map archive of the disc with S2U_POSTED_STEMS=ALL) beside
 * test/postedKinds.test.ts (no disc). No BOUNDARY test (those two files) builds the index, sound, soundLoops, armory
 * or loading payloads; other tests build armory data and a loading reply (test/armoryData.test.ts:74 through
 * `armoryFromDisc`, on fixtures; test/matchLoaderWorker.test.ts:65, a fake worker's reply), not held to this rule.
 */

/** One plain number array found in a payload. */
export interface PlainNumberArray { path: string; length: number }

/**
 * Every plain array of one or more elements, all numbers, in a posted payload, with its path: the FIRST path the walk
 * visits it at (an object is visited once, so an array shared by two paths is reported at the first one only).
 */
export function postedPlainNumberArrays(value: unknown): PlainNumberArray[] {
  const out: PlainNumberArray[] = [];
  const seen = new Set<object>();
  const walk = (v: unknown, path: string): void => {
    if (v === null || typeof v !== 'object') return;
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return;
    if (seen.has(v)) return;
    seen.add(v);
    const at = (k: string | number): string => (path === '' ? String(k) : `${path}.${k}`);
    if (Array.isArray(v)) {
      if (v.length > 0 && v.every((x) => typeof x === 'number')) { out.push({ path, length: v.length }); return; }
      v.forEach((x, i) => walk(x, at(i)));
      return;
    }
    if (v instanceof Map) { for (const [k, x] of v) walk(x, at(String(k))); return; }
    if (v instanceof Set) { let i = 0; for (const x of v) walk(x, at(i++)); return; }
    for (const k of Object.keys(v)) walk((v as Record<string, unknown>)[k], at(k));
  };
  walk(value, '');
  return out;
}

/**
 * The posted matrices and vectors, by message kind (src/worker.ts's postMessage calls), each read at the consumer that
 * hands it to three. Paths are from the message's root.
 *   effects  data.sceneNodes.*.1         src/effects.ts `Effects.setData` and src/xboxPrototype/walkingEffects.ts:
 *                                        `new Matrix4().fromArray(m)`.
 *   map      map.props.*.matrices        src/world.ts: `new Matrix4().fromArray(prop.matrices, i * 16)` (a Float32Array).
 *            map.instanceRoots.*.matrix  src/world.ts: `new Matrix4().fromArray(root.matrix)` (a Float32Array).
 *            map.worldSwaps.*.anchor     src/world.ts: `mesh.applyMatrix4(new Matrix4().fromArray(piece.anchor))` (Float32Array).
 *            map.lines.*.turn.matrix     src/world.ts: `new Matrix4().fromArray(strip.turn.matrix)` (a Float32Array).
 *   `[]` means that no path is declared for that kind; it does not say that nothing of that kind reaches three.
 *   What was checked, kind by kind:
 *     play        test/postedKindsDisc.devdisc.test.ts builds the real play payload and holds it to the two rules;
 *                 it needs the disc and was not run on 2026-12-13 by the session that wrote these lines.
 *     index, sound, soundLoops, armory, loading: their consumers were not re-read on 2026-12-13.
 *
 *   THE BODIES' MATRICES ARE HANDED TO three AS POSTED AND ARE NOT ENTRIES. The map message (src/worker.ts:223) is a
 *   LoadedMap; it carries LoadedBody values at map.body and map.terrorist (src/loadMap.ts:338, :340, :862, :863)
 *   and, by its type, at map.types.seal.*, map.types.terrorist.*, map.types.escortees.* (:348) and
 *   map.characters.bodies.<key> (:350, :865). A LoadedBody's parts.*.bindLocal, parts.*.bindWorld and
 *   fittings.*.offset are Float32Arrays by their types (src/body.ts:63, :76). Three's `fromArray` takes them at
 *   src/bodyView.ts:147, :151 and :364, in the view `buildBody` makes. A grep of packages/viewer/src for calls of
 *   `buildBody` on 2026-12-13 finds its definition (src/bodyView.ts:137) and seven call lines.
 *   src/matchMount.ts:812: the match page's own body (not traced back to the message on 2026-12-13).
 *   src/remotePlayers.ts:1566: another player's body (:1561-1566 pick it from map.characters.bodies or
 *   `bodyForTeam(map, ..)`); :1617: a hostage's (`escorteeBody(map, which)`, :1614). src/main.ts:959: the own
 *   body of the page src/main.ts makes (not traced back to a message on 2026-12-13). And three in the parts NOT
 *   SURVEYED TO THE END (the header): the Forge's src/forge/page.ts:14438 and :16707, and the prototype's
 *   src/xboxPrototype/reference.ts:62.
 *   What holds them is the SECOND rule, not the first. A plain array of 16 at one of those paths is on no allow
 *   entry and is refused as a matrix-shaped array: test/postedKinds.test.ts, "the bodies' matrices as plain arrays
 *   of 16: each refused, rule shaped, at its path" (18 synthetic paths) beside "the bodies' matrices as
 *   Float32Array(16): no refusal, and no plain number array found there". At these undeclared paths the second rule
 *   refuses the lengths `MATRIX_SHAPED_LENGTHS` names, 16, 12 and 9 (the test feeds 16), and no other. THE LIMIT,
 *   tested: a plain array of another length there is NOT refused, and length 3 passes ("a known limit: a plain array
 *   of 3 at a body matrix path is NOT refused").
 *   A typed array is what the rule wants there. Adding these paths as entries is later work, beside the Forge's
 *   four (the header's FORGE-POSTED-MATRICES-TYPED).
 *
 *   THE ACCOUNT of three's `fromArray` call lines outside the Forge and the prototype, 2026-12-13. The command, run
 *   from packages/viewer:   grep -rn "fromArray(" src | grep -v -E "src/(forge|xboxPrototype)/"
 *   It prints 43 lines: 15 comment lines (7 of this file, 8 of src/threeMeetingPlaces.ts) and 28
 *   code lines. Each code line's ARGUMENT was opened on 2026-12-13 and is classed below. D: at a `POSTED_MATH` path
 *   (named). T: posted typed, handed as posted, NOT declared. P: page-made, not posted (plain or typed, and where
 *   made). N: not re-read to its source.
 *     D 14  src/effects.ts:533 (data.sceneNodes.*.1). src/world.ts:1516 (map.worldSwaps.*.anchor; `piece` of the
 *           loop at :1511), :1584 (map.instanceRoots.*.matrix; `root` of the loop at :1581), :1632, :1644, :1662,
 *           :1708, :1734, :1752, :1753, :1755, :1765, :1791 (map.props.*.matrices; each line reads
 *           `prop.matrices`, and the loop over map.props opens at :1619), :1871 (map.lines.*.turn.matrix; the
 *           loop over map.lines opens at :1844).
 *     T 3   src/bodyView.ts:147 (a part's bindLocal), :151 (its bindWorld), :364 (a fitting's offset): the
 *           bodies' matrices above.
 *     P 8   src/world.ts:2355 (plain: `Array.from(delta)`, made at the line). src/matchFirearm.ts:2053, :2127
 *           (plain: `Array.from(mounted)`, `Array.from(frame)`, made at the line). src/experimentalPass.ts:52 (plain,
 *           a colour's three gains, no matrix: with white balance on, the array literal `experimentalColourGains`
 *           returns at src/experimentalColour.ts:16; off, the literal [1, 1, 1] at the line), :54 (plain, a colour's
 *           three numbers, no matrix: the `.map` of a literal of three, or the literal [1, 1, 1], at the line).
 *           src/launcherHang.ts:55 (typed: `launcherCarryMatrix`'s Float32Array, src/heldItem.ts:160). src/play.ts:557
 *           (typed: `place`'s Float32Array, src/heldItem.ts:210, of `mountMatrix`'s, :174).
 *           src/packs/content/collision.ts:137 (`propHull`'s `m`, which is `propMatrix`'s at :127; plain: the array
 *           literal `propMatrix` returns at :102; the `as number[]` at :137 is a type cast and supplies no runtime
 *           evidence).
 *     N 3   src/bodyView.ts:421 (`setPose`'s `locals`; one caller, src/play.ts:1180, hands `this.skeleton.local`;
 *           that skeleton's maker and the other callers were not re-read). src/matchSound.ts:500 (`game.eye` and
 *           `game.target`, into a Vector3 each; where `game` is made was not re-read). src/testroomContent.ts:168
 *           (`p.m`; one maker opened, :118; the other, :188, not re-read).
 */
export const POSTED_MATH: Readonly<Record<string, readonly string[]>> = {
  index: [],
  sound: [],
  soundLoops: [],
  effects: ['data.sceneNodes.*.1'],
  armory: [],
  loading: [],
  play: [],
  map: ['map.props.*.matrices', 'map.instanceRoots.*.matrix', 'map.worldSwaps.*.anchor', 'map.lines.*.turn.matrix'],
};

/** Whether a found path is one of a message kind's declared ones (`*` matches any one segment). */
export function declaredMath(kind: string, path: string): boolean {
  const segs = path.split('.');
  return (POSTED_MATH[kind] ?? []).some((pattern) => {
    const p = pattern.split('.');
    return p.length === segs.length && p.every((s, i) => s === '*' || s === segs[i]);
  });
}

/**
 * The lengths of a matrix's shape (4x4, 4x3, 3x3): at a path that is not declared, a plain number array of one of them
 * is refused unless allowed (the second rule); one of any other length there (3, for one) is not refused.
 */
export const MATRIX_SHAPED_LENGTHS: readonly number[] = [16, 12, 9];
