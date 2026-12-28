import { describe, expect, it } from 'vitest';
import { LinearFilter, LinearMipmapLinearFilter, NearestFilter, NoColorSpace, RepeatWrapping } from 'three';
import type { LodBand } from '@s2u/scene';
import {
  HELD_MERGE_SLOTS, heldMergeKey, heldMergeRefusal, heldRuns, heldTexSlots, mergeHeldParts,
  type HeldKeyFacts, type HeldSampler,
} from '../src/heldMerge';
import { interleaveWorldVertices, WORLD_VERTEX_STRIDE } from '../src/worldVertices';
import type { LoadedMesh } from '../src/loadMap';
import type { TextureFlags } from '../src/materialSpec';

/**
 * XBOX-PERF piece 1 (product track: a CPU-side browser adaptation; the CPU frame budget plan, 2026-11-30): a held weapon's
 * opaque packets merged only in runs of CONSECUTIVE packets in stored order (research 459, a reading; R1184), so a merged
 * draw never reorders pieces. Nothing the game computes changes; this test holds the key, the runs and the source merge.
 */

/** Opaque, unmipped, bilinear, no state block: `materialSpec` gives blend none, no mipmaps under both toggles. */
const OPAQUE: TextureFlags = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
/** A ramp with no state block: `honourDisc` true blends it (source), false makes it a cutout at half. */
const RAMP: TextureFlags = { bilinear: true, transparent: true, graded: true, opaque: false, gs: null };
const SAMPLER: HeldSampler = { minFilter: LinearFilter, magFilter: LinearFilter, wrapS: RepeatWrapping, wrapT: RepeatWrapping, colorSpace: NoColorSpace, flipY: false };
const FACTS: HeldKeyFacts = { flags: OPAQUE, sampler: SAMPLER };
const NEAR: LodBand = { nearFade: [0, 0], farFade: [60, 60] };
const FAR: LodBand = { nearFade: [60, 60], farFade: [800, 800] };

/** One triangle of three vertices; every lane a function of `seed`, so a merge's order can be read back. */
const part = (over: Partial<LoadedMesh> = {}, seed = 0): LoadedMesh => ({
  positions: Float32Array.from({ length: 9 }, (_, i) => seed * 100 + i),
  uvs: Float32Array.from({ length: 6 }, (_, i) => seed * 10 + i / 10),
  colors: Float32Array.from({ length: 12 }, (_, i) => seed + i / 100),
  normals: Float32Array.from({ length: 9 }, (_, i) => (i % 3 === 1 ? 1 : 0)),
  faceNormals: Float32Array.of(0, 1, 0),
  indices: Uint32Array.of(0, 1, 2),
  textureName: 'gun.tif',
  fog: true,
  lit: true,
  order: 0,
  orderEnd: 0,
  cull: true,
  alternate: false,
  scroll: null,
  ...over,
});
const keyOf = (facts: HeldKeyFacts = FACTS) => (p: LoadedMesh): string | null => heldMergeKey(p, facts);

describe('XBOX-PERF piece 1: a held weapon\'s merge key and its consecutive runs', () => {
  it('same-key pieces merge only while adjacent', () => {
    const a1 = part(), b = part({ lit: false }), a2 = part();
    expect(heldMergeKey(a1, FACTS)).not.toBeNull();
    expect(heldMergeKey(a1, FACTS)).toBe(heldMergeKey(a2, FACTS));
    expect(heldMergeKey(b, FACTS)).not.toBe(heldMergeKey(a1, FACTS));
    const runs = heldRuns([a1, b, a2], keyOf());
    expect(runs.map((r) => r.members.length)).toEqual([1, 1, 1]);
    expect(runs.map((r) => r.first)).toEqual([0, 1, 2]);
    const together = heldRuns([a1, a2, b], keyOf());
    expect(together.map((r) => r.members)).toEqual([[a1, a2], [b]]);
  });

  it('a thermal_scope or silencer piece is a null key and breaks the run', () => {
    const thermal = part({ node: 'thermal_scope' }), silencer = part({ node: 'silencer' });
    expect(heldMergeRefusal(thermal, FACTS)).toBe('kit');
    expect(heldMergeRefusal(silencer, FACTS)).toBe('kit');
    expect(heldMergeKey(thermal, FACTS)).toBeNull();
    expect(heldMergeKey(silencer, FACTS)).toBeNull();
    const a = part(), b = part();
    const runs = heldRuns([a, thermal, b, silencer, part()], keyOf());
    expect(runs.map((r) => r.key === null)).toEqual([false, true, false, true, false]);
    expect(runs[1]).toEqual({ key: null, first: 1, members: [thermal], textures: ['gun.tif'] });
  });

  it('the plain scope is a run of its own', () => {
    const s1 = part({ node: 'scope' }), s2 = part({ node: 'scope' }), body = part({ node: 'body' }), bare = part();
    expect(heldMergeKey(s1, FACTS)).toBe(heldMergeKey(s2, FACTS));
    expect(heldMergeKey(s1, FACTS)).not.toBe(heldMergeKey(body, FACTS));
    expect(heldMergeKey(s1, FACTS)).not.toBe(heldMergeKey(bare, FACTS));
    const runs = heldRuns([body, s1, s2, bare], keyOf());
    expect(runs.map((r) => r.members)).toEqual([[body], [s1, s2], [bare]]);
  });

  it('near and far bands never share a run; two nodes with one band but different origins neither', () => {
    const near = part({ lod: NEAR, lodAt: [0, 0, 0] }), far = part({ lod: FAR, lodAt: [0, 0, 0], lodLast: true });
    expect(heldMergeKey(near, FACTS)).not.toBe(heldMergeKey(far, FACTS));
    expect(heldRuns([near, far], keyOf())).toHaveLength(2);
    const here = part({ lod: NEAR, lodAt: [0, 0, 0] }), there = part({ lod: NEAR, lodAt: [1, 0, 0] });
    expect(heldMergeKey(here, FACTS)).not.toBe(heldMergeKey(there, FACTS));
    expect(heldRuns([here, there], keyOf())).toHaveLength(2);
    // an unbanded piece never joins a banded one
    expect(heldMergeKey(part(), FACTS)).not.toBe(heldMergeKey(near, FACTS));
    // and one band at one origin does key together
    expect(heldRuns([near, part({ lod: NEAR, lodAt: [0, 0, 0] })], keyOf())).toHaveLength(1);
  });

  it('cull, lit, and normals presence each split a run', () => {
    const base = part();
    for (const other of [part({ cull: false }), part({ lit: false }), part({ normals: null })]) {
      expect(heldMergeKey(other, FACTS)).not.toBeNull();
      expect(heldMergeKey(other, FACTS)).not.toBe(heldMergeKey(base, FACTS));
      expect(heldRuns([base, other], keyOf())).toHaveLength(2);
    }
  });

  it('a texture opaque only with blendGraded off does not merge', () => {
    const p = part();
    expect(heldMergeRefusal(p, { flags: RAMP, sampler: SAMPLER })).toBe('blend');
    expect(heldMergeKey(p, { flags: RAMP, sampler: SAMPLER })).toBeNull();
  });

  it('a run past 12 textures splits, the second after the first', () => {
    expect(HELD_MERGE_SLOTS).toBe(12);
    const parts = Array.from({ length: 13 }, (_, i) => part({ textureName: `t${i}.tif` }));
    const runs = heldRuns(parts, () => 'k');
    expect(runs).toHaveLength(2);
    expect(runs.map((r) => r.textures.length)).toEqual([12, 1]);
    expect(runs.map((r) => r.first)).toEqual([0, 12]);
    expect(runs.map((r) => r.key)).toEqual(['k', 'k']);
    expect(runs[1]!.members).toEqual([parts[12]]);
    // a texture the open cut already names never opens a new one
    const again = heldRuns([...parts.slice(0, 12), part({ textureName: 't0.tif' })], () => 'k');
    expect(again).toHaveLength(1);
  });

  it('mergeHeldParts concatenates lanes in order and rebases indices; null on mixed optional lanes', () => {
    const a = part({}, 1), b = part({ textureName: 'other.tif' }, 2);
    const m = mergeHeldParts([a, b])!;
    expect(m).not.toBeNull();
    expect(Array.from(m.positions)).toEqual([...a.positions, ...b.positions]);
    expect(Array.from(m.uvs)).toEqual([...a.uvs, ...b.uvs]);
    expect(Array.from(m.colors)).toEqual([...a.colors, ...b.colors]);
    expect(Array.from(m.normals!)).toEqual([...a.normals!, ...b.normals!]);
    expect(Array.from(m.faceNormals!)).toEqual([...a.faceNormals!, ...b.faceNormals!]);
    expect(Array.from(m.indices)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(m.textureName).toBe('gun.tif');                       // every other field is the first member's
    expect(m.centroids).toBeUndefined();
    const withC = mergeHeldParts([part({ centroids: new Float32Array(9).fill(1) }), part({ centroids: new Float32Array(9).fill(2) })])!;
    expect(Array.from(withC.centroids!)).toEqual([...new Array(9).fill(1), ...new Array(9).fill(2)]);
    expect(mergeHeldParts([])).toBeNull();
    expect(mergeHeldParts([a, part({ normals: null })])).toBeNull();
    expect(mergeHeldParts([a, part({ faceNormals: null })])).toBeNull();
    expect(mergeHeldParts([a, part({ centroids: new Float32Array(9) })])).toBeNull();
    expect(mergeHeldParts([a, part({ uvs: new Float32Array(4) })])).toBeNull();
    expect(mergeHeldParts([a, part({ colors: new Float32Array(8) })])).toBeNull();
    expect(mergeHeldParts([a, part({ normals: new Float32Array(6) })])).toBeNull();
    const none = mergeHeldParts([part({ normals: null, faceNormals: null }), part({ normals: null, faceNormals: null })])!;
    expect(none.normals).toBeNull();
    expect(none.faceNormals).toBeNull();
  });

  it('an interleaved-source case: 6 positions read for 6 vertices', () => {
    // The regression of 2026-12-02: an attribute's `.array` copied whole from a stride-9 buffer gave 3x the floats.
    const m = mergeHeldParts([part({}, 1), part({}, 2)])!;
    expect(m.positions).toHaveLength(18);
    expect(m.uvs).toHaveLength(12);
    expect(m.colors).toHaveLength(24);
    const v = interleaveWorldVertices(m.positions, m.uvs, m.colors.length / 4);
    expect(v).not.toBeNull();
    expect(v!.buffer.array).toHaveLength(6 * WORLD_VERTEX_STRIDE);
    expect(v!.position.count).toBe(6);
  });

  it('untextured, shadow-named, mipped, min != mag and disagreeing lanes are each refused by name', () => {
    const cases: [LoadedMesh, HeldKeyFacts, string][] = [
      [part({ textureName: null }), FACTS, 'untextured'],
      [part(), { flags: OPAQUE, sampler: null }, 'untextured'],
      [part({ textureName: 't_shadow01.tif' }), FACTS, 'shadow'],
      [part({ textureName: 'Shadow_Square.tif' }), FACTS, 'shadow'],
      [part({ node: 'thermal_scope' }), FACTS, 'kit'],
      [part(), { flags: RAMP, sampler: SAMPLER }, 'blend'],
      [part(), { flags: OPAQUE, sampler: { ...SAMPLER, minFilter: LinearMipmapLinearFilter } }, 'mipped'],
      [part(), { flags: OPAQUE, sampler: { ...SAMPLER, minFilter: NearestFilter, magFilter: LinearFilter } }, 'filters'],
      [part({ uvs: new Float32Array(4) }), FACTS, 'lanes'],
      [part({ colors: new Float32Array(8) }), FACTS, 'lanes'],
      [part({ positions: new Float32Array(8) }), FACTS, 'lanes'],
    ];
    for (const [p, facts, reason] of cases) {
      expect(heldMergeRefusal(p, facts), reason).toBe(reason);
      expect(heldMergeKey(p, facts), reason).toBeNull();
    }
    expect(heldMergeRefusal(part(), FACTS)).toBeNull();
    expect(heldMergeRefusal(part(), { flags: OPAQUE, sampler: { ...SAMPLER, minFilter: NearestFilter, magFilter: NearestFilter } })).toBeNull();
  });

  it('ignoreSide (the census only) keeps culled and double-sided pieces in one run', () => {
    const culled = part({ cull: true }), both = part({ cull: false });
    expect(heldRuns([culled, both], keyOf())).toHaveLength(2);
    const side: HeldKeyFacts = { ...FACTS, ignoreSide: true };
    expect(heldMergeKey(culled, side)).toBe(heldMergeKey(both, side));
    expect(heldRuns([culled, both], keyOf(side))).toHaveLength(1);
    // ignoring the side ignores nothing else
    expect(heldMergeKey(part({ lit: false }), side)).not.toBe(heldMergeKey(culled, side));
  });

  it('heldTexSlots names each vertex\'s texture by first-seen slot', () => {
    const a = part({ textureName: 'a.tif' }), b = part({ textureName: 'b.tif' }), c = part({ textureName: 'a.tif' });
    const [run] = heldRuns([a, b, c], () => 'k');
    expect(run!.textures).toEqual(['a.tif', 'b.tif']);
    expect(Array.from(heldTexSlots(run!.members, run!.textures))).toEqual([0, 0, 0, 1, 1, 1, 0, 0, 0]);
  });
});
