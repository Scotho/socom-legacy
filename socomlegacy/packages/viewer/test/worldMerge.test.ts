import { describe, expect, it } from 'vitest';
import type { TexDetail } from '@s2u/archive';
import type { LodBand } from '@s2u/scene';
import {
  drawPlaces, mergePropRun, placementsApart, PLACEMENTS_APART_MARGIN, propMergeRefusal, propRunKey, propRuns,
  type PropEntry, type PropRefusal,
} from '../src/worldMerge';
import { interleaveWorldVertices, WORLD_VERTEX_STRIDE } from '../src/worldVertices';
import type { LoadedMesh } from '../src/loadMap';

/**
 * XBOX-PERF piece 5, task 1 (product track: a CPU-side browser adaptation; nothing the game computes changes): a prop
 * entry's CONSECUTIVE packets of one state merged as source data, one matrix, one material, the stored order kept. This
 * test holds the key (and why a packet stays its own draw), the run rule with its two cuts (a place tied with its
 * neighbour's, a place another draw holds), the source merge, and the placements' apartness test task 4 will admit by.
 */

const ENTRY: PropEntry = { facade: 0, lod: null };
const NEAR: LodBand = { nearFade: [0, 0], farFade: [60, 60] };
const FAR: LodBand = { nearFade: [60, 60], farFade: [800, 800] };
/** One texture that binds a detail pass, its record's gate range 100 (`LoadedMap.detail`). */
const DETAIL: Readonly<Record<string, TexDetail>> = { 'bound.tif': { name: 'grain.tif', uv: 4, range: 100, bmode: 'add' } };
const NO_DETAIL: Readonly<Record<string, TexDetail>> = {};

/** One triangle of three vertices; every lane a function of `seed`, so a merge's order can be read back. */
const part = (over: Partial<LoadedMesh> = {}, seed = 0): LoadedMesh => ({
  positions: Float32Array.from({ length: 9 }, (_, i) => seed * 100 + i),
  uvs: Float32Array.from({ length: 6 }, (_, i) => seed * 10 + i / 10),
  colors: Float32Array.from({ length: 12 }, (_, i) => seed + i / 100),
  normals: Float32Array.from({ length: 9 }, (_, i) => (i % 3 === 1 ? 1 : 0)),
  faceNormals: Float32Array.of(0, 1, 0),
  indices: Uint32Array.of(0, 1, 2),
  textureName: 'crate.tif',
  fog: true,
  lit: false,
  order: 0,
  orderEnd: 0,
  cull: true,
  alternate: false,
  scroll: null,
  ...over,
});
/** `parts` at consecutive places from `from`, as the loader numbers one entry's packets (`loadMap.ts:686`). */
const placed = (parts: LoadedMesh[], from = 512): LoadedMesh[] => parts.map((p, i) => ({ ...p, order: from + i, orderEnd: from + i }));
const keyOf = (entry: PropEntry = ENTRY, detail = NO_DETAIL) => (p: LoadedMesh): string | null => propRunKey(p, entry, detail);

describe('XBOX-PERF piece 5 task 1: a prop entry\'s run rule', () => {
  it('consecutive packets of one key are one run; a different key between them cuts it', () => {
    const [a, b, c] = placed([part(), part({ lit: true }), part()]);
    expect(propRunKey(a!, ENTRY, NO_DETAIL)).not.toBeNull();
    expect(propRunKey(a!, ENTRY, NO_DETAIL)).toBe(propRunKey(c!, ENTRY, NO_DETAIL));
    expect(propRunKey(b!, ENTRY, NO_DETAIL)).not.toBe(propRunKey(a!, ENTRY, NO_DETAIL));
    const cut = propRuns([a!, b!, c!], keyOf());
    expect(cut.map((r) => r.members)).toEqual([[a], [b], [c]]);
    expect(cut.map((r) => r.first)).toEqual([0, 1, 2]);
    const [d, e, f] = placed([part(), part(), part({ lit: true })]);
    const joined = propRuns([d!, e!, f!], keyOf());
    expect(joined.map((r) => r.members)).toEqual([[d, e], [f]]);
    expect(joined.map((r) => r.first)).toEqual([0, 2]);
    expect(joined[0]!.key).toBe(propRunKey(d!, ENTRY, NO_DETAIL));
    expect(joined.every((r) => r.tie === false)).toBe(true);
  });

  it('texture, fog, vertex alpha, lit, normals, reflection and scroll each split a run; a cull-clear packet is refused', () => {
    const base = part();
    // The cull bit: no longer a second key beside the first but a refusal ('doubleSided', the review of 2127787cab's F1):
    // the packet keeps its own draw, so it splits the run around it as any refused packet does.
    const doubleSided = part({ cull: false });
    expect(propMergeRefusal(doubleSided, ENTRY)).toBe('doubleSided');
    expect(propRunKey(doubleSided, ENTRY, NO_DETAIL)).toBeNull();
    expect(propRuns(placed([base, doubleSided]), keyOf()).map((r) => r.members.length)).toEqual([1, 1]);
    const others: [string, Partial<LoadedMesh>][] = [
      ['texture', { textureName: 'barrel.tif' }],
      ['fog', { fog: false }],
      ['vertex alpha', { vertexAlpha: true }],
      ['lit', { lit: true }],
      ['normals', { normals: null }],
      ['reflection', { reflect: 2 }],
      ['scroll', { scroll: [0.25, 0] }],
    ];
    for (const [what, over] of others) {
      const other = part(over);
      expect(propRunKey(other, ENTRY, NO_DETAIL), what).not.toBeNull();
      expect(propRunKey(other, ENTRY, NO_DETAIL), what).not.toBe(propRunKey(base, ENTRY, NO_DETAIL));
      expect(propRuns(placed([base, other]), keyOf()), what).toHaveLength(2);
    }
    // a reflection index of 0 is the same as none (`LoadedMesh.reflect`: 0 or absent for none)
    expect(propRunKey(part({ reflect: 0 }), ENTRY, NO_DETAIL)).toBe(propRunKey(base, ENTRY, NO_DETAIL));
  });

  it('two bands never share a run, nor a band and none; a detail-bound texture splits where bit 14 or the gate range differ', () => {
    const near = part({ lod: NEAR }), far = part({ lod: FAR }), none = part();
    expect(propRunKey(near, ENTRY, NO_DETAIL)).not.toBe(propRunKey(far, ENTRY, NO_DETAIL));
    expect(propRunKey(near, ENTRY, NO_DETAIL)).not.toBe(propRunKey(none, ENTRY, NO_DETAIL));
    expect(propRuns(placed([near, far]), keyOf())).toHaveLength(2);
    expect(propRuns(placed([none, near]), keyOf())).toHaveLength(2);
    expect(propRuns(placed([near, part({ lod: NEAR })]), keyOf())).toHaveLength(1);
    // the entry's band bands every part that has none of its own (`world.ts:1640`)
    const banded: PropEntry = { facade: 0, lod: NEAR };
    expect(propRunKey(none, banded, NO_DETAIL)).toBe(propRunKey(near, ENTRY, NO_DETAIL));

    const on = part({ textureName: 'bound.tif' }), off = part({ textureName: 'bound.tif', detailOn: false });
    const ranged = part({ textureName: 'bound.tif', detailRange: 50 });
    const recordRange = part({ textureName: 'bound.tif', detailRange: 100 });
    expect(propRunKey(on, ENTRY, DETAIL)).not.toBe(propRunKey(off, ENTRY, DETAIL));
    expect(propRunKey(on, ENTRY, DETAIL)).not.toBe(propRunKey(ranged, ENTRY, DETAIL));
    expect(propRuns(placed([on, off]), keyOf(ENTRY, DETAIL))).toHaveLength(2);
    expect(propRuns(placed([on, ranged]), keyOf(ENTRY, DETAIL))).toHaveLength(2);
    // the gate's range is the visual's own or the record's (`world.ts:1381`): the same range is the same key
    expect(propRunKey(on, ENTRY, DETAIL)).toBe(propRunKey(recordRange, ENTRY, DETAIL));
    // a texture that binds no detail pass is not split by bit 14
    expect(propRunKey(part({ detailOn: false }), ENTRY, DETAIL)).toBe(propRunKey(part(), ENTRY, DETAIL));
  });

  it('an alpha-pass packet, a shadow texture, an untextured packet and a facade entry are null keys', () => {
    const cases: [LoadedMesh, PropEntry, PropRefusal][] = [
      [part({ alphaPass: true }), ENTRY, 'alphaPass'],
      [part({ textureName: 't_shadow01.tif' }), ENTRY, 'shadow'],
      [part({ textureName: 'Shadow_Square.tif' }), ENTRY, 'shadow'],
      [part({ textureName: null }), ENTRY, 'untextured'],
      [part(), { facade: 1, lod: null }, 'facade'],
      [part({ uvs: new Float32Array(4) }), ENTRY, 'lanes'],
      [part({ colors: new Float32Array(8) }), ENTRY, 'lanes'],
      [part({ positions: new Float32Array(8) }), ENTRY, 'lanes'],
    ];
    for (const [p, entry, reason] of cases) {
      expect(propMergeRefusal(p, entry), reason).toBe(reason);
      expect(propRunKey(p, entry, NO_DETAIL), reason).toBeNull();
    }
    expect(propMergeRefusal(part(), ENTRY)).toBeNull();
    // a null key is a run of its own and cuts the run around it
    const [a, alpha, b] = placed([part(), part({ alphaPass: true }), part()]);
    const runs = propRuns([a!, alpha!, b!], keyOf());
    expect(runs.map((r) => r.key === null)).toEqual([false, true, false]);
    expect(runs[1]).toEqual({ key: null, first: 1, members: [alpha], tie: false });
  });

  it('a double-sided entry (the cull bit clear) blended by its texture or its vertex alpha is never merged', () => {
    // The review of 2127787cab's F1, case (a): a cull-clear packet is drawn `DoubleSide` (`world.ts:1088`) and a blended one
    // is transparent in three's order (`materialSpec.ts:268-274`); three 0.186 draws such a material as two passes of the
    // whole object, backs then fronts (`Renderer.js:3783-3791`, `WebGLRenderer.js:1364, 2165`), so packets A, B drawn apart are
    // A-back, A-front, B-back, B-front and merged AB-back, AB-front: another blend order. The pavehawk's rotor on the disc.
    // The cull bit is the part's own, so a texture's blend is beside the point here: a double-sided packet is refused.
    const blendedByAlpha = placed([part({ cull: false, vertexAlpha: true }), part({ cull: false, vertexAlpha: true })]);
    const blendedByTexture = placed([part({ cull: false, textureName: 'ah6chrome.tif' }), part({ cull: false, textureName: 'ah6chrome.tif' })]);
    for (const [what, parts] of [['vertex alpha', blendedByAlpha], ['texture', blendedByTexture]] as const) {
      for (const p of parts) {
        expect(propMergeRefusal(p, ENTRY), what).toBe('doubleSided');
        expect(propRunKey(p, ENTRY, NO_DETAIL), what).toBeNull();
      }
      const runs = propRuns(parts, keyOf());
      expect(runs.map((r) => r.members.length), what).toEqual([1, 1]);
      expect(runs.every((r) => r.key === null && r.tie === false), what).toBe(true);
    }
  });

  it('a double-sided entry in a ramped band (its own or the entry\'s) is never merged', () => {
    // F1, cases (b) and (c): a ramped band's fading twin is transparent with no depth written in either order
    // (`lodFade.ts:52`) and copies the side (`world.ts:1015-1021`, `1052`); a node a program fades (`setNodeOpacity`)
    // draws through the same twin. Both are three's two passes of a double-sided material.
    const RAMP: LodBand = { nearFade: [100, 120], farFade: [420, 440] };
    const own = placed([part({ cull: false, lod: RAMP }), part({ cull: false, lod: RAMP })]);
    const banded: PropEntry = { facade: 0, lod: RAMP };
    const entryBand = placed([part({ cull: false }), part({ cull: false })]);
    for (const [what, parts, entry] of [['its own band', own, ENTRY], ["the entry's band", entryBand, banded]] as const) {
      for (const p of parts) {
        expect(propMergeRefusal(p, entry), what).toBe('doubleSided');
        expect(propRunKey(p, entry, NO_DETAIL), what).toBeNull();
      }
      const runs = propRuns(parts, keyOf(entry));
      expect(runs.map((r) => r.members.length), what).toEqual([1, 1]);
      expect(runs.every((r) => r.key === null), what).toBe(true);
    }
    // The same packets culled join, in the same band: the refusal is the cull bit's alone.
    expect(propRuns(placed([part({ lod: RAMP }), part({ lod: RAMP })]), keyOf()).map((r) => r.members.length)).toEqual([2]);
  });

  it('a packet whose place equals its neighbour\'s, or that another draw holds, cuts the run', () => {
    // A node's packets past 255 share one place (`loadMap.ts:560`, the cap): drawn in a depth order the merge would fix.
    const capped = [part(), part(), part(), part(), part()].map((p, i) => ({ ...p, order: [764, 765, 766, 767, 767][i]!, orderEnd: [764, 765, 766, 767, 767][i]! }));
    const runs = propRuns(capped, keyOf());
    expect(runs.map((r) => r.members.length)).toEqual([3, 1, 1]);
    expect(runs.map((r) => r.first)).toEqual([0, 3, 4]);
    expect(runs.map((r) => r.tie)).toEqual([false, true, true]);
    expect(runs.map((r) => r.key)).toEqual([propRunKey(capped[0]!, ENTRY, NO_DETAIL), null, null]);

    // A line group sits at its first placement's packet 0 (`loadMap.ts:680, 1894`): a place held by another draw.
    const parts = placed([part(), part(), part()], 764);
    const places = drawPlaces({ world: [], props: [{ parts }], lines: [{ order: 765 }] });
    expect(places.get(764)).toBe(1);
    expect(places.get(765)).toBe(2);
    const held = propRuns(parts, keyOf(), places);
    expect(held.map((r) => r.members)).toEqual([[parts[0]], [parts[1]], [parts[2]]]);
    expect(held.map((r) => r.tie)).toEqual([false, true, false]);
    // a place only this entry holds is no tie
    expect(propRuns(parts, keyOf(), drawPlaces({ world: [], props: [{ parts }], lines: null }))).toHaveLength(1);
    // a world chunk at the place holds it too
    expect(propRuns(parts, keyOf(), drawPlaces({ world: [{ order: 766 }], props: [{ parts }], lines: null })).map((r) => r.members.length)).toEqual([2, 1]);
  });

  it('a packet at place 0 is its own draw: a run whose first packet is there starts at place 1 (the review of 6861b9ca87, D1)', () => {
    // The rest order puts place 0 at `renderOrder` 0 (`world.ts` `restOrder`), three's default for every object that never
    // sets one (`three/src/core/Object3D.js:327`): three orders a draw there against all of them by depth each frame, so a
    // run starting there would sort its later packets by its first packet's depth (M72's sky dome against a tracer).
    const parts = placed([part(), part(), part()], 0);
    const key = propRunKey(parts[1]!, ENTRY, NO_DETAIL);
    for (const runs of [propRuns(parts, keyOf()), propRuns(parts, keyOf(), drawPlaces({ world: [], props: [{ parts }], lines: null }))]) {
      expect(runs.map((r) => r.members)).toEqual([[parts[0]], [parts[1], parts[2]]]);
      expect(runs.map((r) => r.first)).toEqual([0, 1]);
      expect(runs.map((r) => r.members[0]!.order)).toEqual([0, 1]);
      expect(runs.map((r) => [r.key, r.tie])).toEqual([[null, true], [key, false]]);
    }
    // a run from place 1 is no tie
    expect(propRuns(placed([part(), part()], 1), keyOf()).map((r) => [r.members.length, r.tie])).toEqual([[2, false]]);
  });

  it('mergePropRun keeps the lanes\' order, rebases indices, takes the first place and the last, and puts each visual\'s centroid on its own vertices', () => {
    const a = part({ order: 4, orderEnd: 4, centre: [1, 2, 3] }, 1);
    const b = part({ order: 5, orderEnd: 5, centre: [7, 8, 9], indices: Uint32Array.of(2, 1, 0) }, 2);
    const c = part({ order: 6, orderEnd: 6 }, 3);                     // no centre: the middle of its own extent
    const m = mergePropRun([a, b, c], true)!;
    expect(m).not.toBeNull();
    expect(Array.from(m.positions)).toEqual([...a.positions, ...b.positions, ...c.positions]);
    expect(Array.from(m.uvs)).toEqual([...a.uvs, ...b.uvs, ...c.uvs]);
    expect(Array.from(m.colors)).toEqual([...a.colors, ...b.colors, ...c.colors]);
    expect(Array.from(m.normals!)).toEqual([...a.normals!, ...b.normals!, ...c.normals!]);
    expect(Array.from(m.faceNormals!)).toEqual([...a.faceNormals!, ...b.faceNormals!, ...c.faceNormals!]);
    expect(Array.from(m.indices)).toEqual([0, 1, 2, 5, 4, 3, 6, 7, 8]);
    expect(m.order).toBe(4);
    expect(m.orderEnd).toBe(6);
    expect(m.textureName).toBe('crate.tif');
    expect(m.fog).toBe(true);
    // c's positions: x 300..306, y 301..307, z 302..308, so its extent's middle is (303, 304, 305)
    expect(Array.from(m.centroids!)).toEqual([1, 2, 3, 1, 2, 3, 1, 2, 3, 7, 8, 9, 7, 8, 9, 7, 8, 9, 303, 304, 305, 303, 304, 305, 303, 304, 305]);
    // the members' centres disagree: the run keeps none (its centroids ride the vertices)
    expect(m.centre).toBeUndefined();
    // a member's own centroids are kept as they are
    const own = mergePropRun([part({ centroids: new Float32Array(9).fill(5) }), part({ centre: [6, 6, 6] })], true)!;
    expect(Array.from(own.centroids!)).toEqual([5, 5, 5, 5, 5, 5, 5, 5, 5, 6, 6, 6, 6, 6, 6, 6, 6, 6]);
    // a run no detail pass reads carries no centroids
    expect(mergePropRun([a, b], false)!.centroids).toBeUndefined();
    // one centre shared by every member is kept
    expect(mergePropRun([part({ centre: [1, 1, 1] }), part({ centre: [1, 1, 1] })], false)!.centre).toEqual([1, 1, 1]);
    // refused: nothing to merge, or optional lanes that disagree, or lanes that disagree with the vertex count
    expect(mergePropRun([], false)).toBeNull();
    expect(mergePropRun([a, part({ normals: null })], false)).toBeNull();
    expect(mergePropRun([a, part({ faceNormals: null })], false)).toBeNull();
    expect(mergePropRun([a, part({ uvs: new Float32Array(4) })], false)).toBeNull();
    expect(mergePropRun([a, part({ colors: new Float32Array(8) })], false)).toBeNull();
    expect(mergePropRun([a, part({ normals: new Float32Array(6) })], false)).toBeNull();
    const bare = mergePropRun([part({ normals: null, faceNormals: null }), part({ normals: null, faceNormals: null })], false)!;
    expect(bare.normals).toBeNull();
    expect(bare.faceNormals).toBeNull();
  });

  it('a merged run through the interleaved builder reads N positions for N vertices', () => {
    // The CPU frame budget work's regression (2026-12-02): an attribute's `.array` copied whole from the stride-9
    // buffer gave nine floats a vertex where three were meant.
    const m = mergePropRun([part({}, 1), part({}, 2)], false)!;
    expect(m.positions).toHaveLength(18);
    expect(m.uvs).toHaveLength(12);
    expect(m.colors).toHaveLength(24);
    const v = interleaveWorldVertices(m.positions, m.uvs, m.colors.length / 4);
    expect(v).not.toBeNull();
    expect(v!.position.count).toBe(6);
    expect(v!.buffer.array).toHaveLength(6 * WORLD_VERTEX_STRIDE);
    expect(v!.position.getX(3)).toBe(200);                         // the second member's first vertex, in place
  });

  it('placements that overlap refuse; placements apart by the margin admit', () => {
    expect(PLACEMENTS_APART_MARGIN).toBeGreaterThan(0);
    const g = PLACEMENTS_APART_MARGIN;
    // One part, its extent x 0..2, y 0..1, z 0..0.1 in model space.
    const parts = [{ positions: Float32Array.of(0, 0, 0, 2, 1, 0.1) }];
    const at = (...placements: number[][]): Float32Array => {
      const out = new Float32Array(placements.length * 16);
      placements.forEach((m, i) => out.set(m, i * 16));
      return out;
    };
    const move = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
    /** A quarter turn about y, column-major: x' = z + x0, z' = -x + z0. */
    const turn = (x: number, y: number, z: number): number[] => [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, x, y, z, 1];
    expect(placementsApart(parts, at(move(0, 0, 0)), g)).toBe(true);                       // one placement
    expect(placementsApart(parts, at(move(0, 0, 0), move(1, 0, 0)), g)).toBe(false);       // overlap
    expect(placementsApart(parts, at(move(0, 0, 0), move(2, 0, 0)), g)).toBe(false);       // touching
    expect(placementsApart(parts, at(move(0, 0, 0), move(2 + g, 0, 0)), g)).toBe(false);   // exactly the margin apart
    expect(placementsApart(parts, at(move(0, 0, 0), move(2 + 2 * g, 0, 0)), g)).toBe(true);
    expect(placementsApart(parts, at(move(0, 0, 0), move(0, 1 + 2 * g, 0)), g)).toBe(true); // apart on one axis is apart
    // the placement's matrix is applied: unturned, 1.4 + g beyond the first in z; turned, across it
    expect(placementsApart(parts, at(move(0, 0, 0), move(0.05, 0, 1.5 + g)), g)).toBe(true);
    expect(placementsApart(parts, at(move(0, 0, 0), turn(0.05, 0, 1.5 + g)), g)).toBe(false);
    // any pair that touches refuses the entry
    expect(placementsApart(parts, at(move(0, 0, 0), move(10, 0, 0), move(11, 0, 0)), g)).toBe(false);
    // an entry with no vertices has nothing to meet
    expect(placementsApart([{ positions: new Float32Array(0) }], at(move(0, 0, 0), move(0, 0, 0)), g)).toBe(true);
  });
});
