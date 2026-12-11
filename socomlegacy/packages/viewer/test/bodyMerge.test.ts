import { expect, it } from 'vitest';
import { mergeSkins, type MergeSource } from '../src/bodyMerge';

/**
 * CFB H8 (`../src/bodyMerge`, a browser adaptation behind a switch): a body's skinned draws that differ only in their
 * texture become one skinned mesh a group of textures -- the same vertices in build order, each naming its texture.
 */
function source(textureName: string, n: number, seed: number, colours = false): MergeSource {
  const f = (len: number, k: number): Float32Array => Float32Array.from({ length: len }, (_, i) => seed + k + i / 100);
  return {
    textureName, positions: f(n * 3, 0), normals: f(n * 3, 1), uvs: f(n * 2, 2), colors: colours ? f(n * 4, 3) : null,
    skinIndex: Uint16Array.from({ length: n * 4 }, (_, i) => (seed + i) % 26), skinWeight: f(n * 4, 4),
    indices: Uint32Array.from({ length: n }, (_, i) => n - 1 - i),
  };
}

it('concatenates the lanes in build order, rebases the indices and names each vertex\'s texture', () => {
  const a = source('boot.tif', 3, 10), b = source('glove.tif', 2, 20, true), c = source('boot.tif', 1, 30);
  const [m, ...rest] = mergeSkins([a, b, c], 1);
  expect(rest).toEqual([]);
  expect(m!.textures).toEqual(['boot.tif', 'glove.tif']);
  expect(m!.sources).toBe(3);
  expect(Array.from(m!.positions)).toEqual([...a.positions, ...b.positions, ...c.positions]);
  expect(Array.from(m!.normals)).toEqual([...a.normals, ...b.normals, ...c.normals]);
  expect(Array.from(m!.uvs)).toEqual([...a.uvs, ...b.uvs, ...c.uvs]);
  expect(Array.from(m!.skinIndex)).toEqual([...a.skinIndex, ...b.skinIndex, ...c.skinIndex]);
  expect(Array.from(m!.skinWeight)).toEqual([...a.skinWeight, ...b.skinWeight, ...c.skinWeight]);
  expect(Array.from(m!.texSlot)).toEqual([0, 0, 0, 1, 1, 0]);
  expect(Array.from(m!.indices)).toEqual([2, 1, 0, 4, 3, 5]);
  // unity where the source has no colour lane (the skin), its own where it has
  expect(Array.from(m!.colors.subarray(0, 12))).toEqual(new Array(12).fill(1));
  expect(Array.from(m!.colors.subarray(12, 20))).toEqual(Array.from(b.colors!));
  expect(Array.from(m!.colors.subarray(20))).toEqual([1, 1, 1, 1]);
});

it('starts a new mesh when a run would name more textures than the slots', () => {
  const list = ['a', 'b', 'a', 'c', 'd', 'c'].map((t, i) => source(t, 1, i));
  const out = mergeSkins(list, 1, 2);
  expect(out.map((m) => m.textures)).toEqual([['a', 'b'], ['c', 'd']]);
  expect(out.map((m) => m.sources)).toEqual([3, 3]);
  expect(Array.from(out[1]!.texSlot)).toEqual([0, 1, 0]);
  expect(Array.from(out[1]!.indices)).toEqual([0, 1, 2]);
});

it('nothing in, nothing out', () => {
  expect(mergeSkins([], 1)).toEqual([]);
});

it('a double-sided source goes in twice, the second time with its winding turned', () => {
  const a = source('a', 3, 0), b = { ...source('b', 3, 5), doubleSided: true };
  const [m] = mergeSkins([a, b], 1);
  expect(Array.from(m!.indices)).toEqual([2, 1, 0, 5, 4, 3, 5, 3, 4]);
  expect(m!.positions.length).toBe(18);                  // no vertex added
});
