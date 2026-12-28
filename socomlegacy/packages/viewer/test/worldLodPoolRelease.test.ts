import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GRID_PARAMS, type LodBand } from '@s2u/scene';
import type { Mesh } from 'three';
import { buildWorld } from '../src/world';
import * as lodPool from '../src/lodPool';
import type { LoadedMap, LoadedMesh } from '../src/loadMap';
import type { TextureFlags } from '../src/materialSpec';

/**
 * XBOX-PERF, the LOD pool fold n1 (product track: a development-only instrument's cost in a release build). The world
 * build records every per-placement banded draw for the pool's census (`WorldView.lodPoolStats`) whatever the pool's
 * switch -- but the switch is read only in a development build (`../src/lodPool`, the literal `import.meta.env.DEV`) and
 * the census has no reader in a release build. So the per-placement collection (`lodPoolShape` and its record) is made
 * under the same literal: a release build (here `import.meta.env.DEV` stubbed false, `vi.stubEnv`, as
 * `agentConnectionRegistration.test.ts` does) calls no `lodPoolShape` and records nothing; a development build's census
 * is exactly as before. The pool's switch stays OFF throughout (the census's own arm).
 */

vi.mock('../src/lodPool', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lodPool')>();
  return { ...real, lodPoolShape: vi.fn((mesh: Mesh) => real.lodPoolShape(mesh)) };
});

const HIGH: LodBand = { nearFade: [0, 0], farFade: [100, 120] };
const part = (textureName: string, order: number): LoadedMesh => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), uvs: new Float32Array(6), colors: new Float32Array(12).fill(1),
  normals: null, faceNormals: null, indices: new Uint32Array([0, 1, 2]), textureName, fog: true, lit: false, order,
  orderEnd: order, cull: true, alternate: false, scroll: null,
});
const along = (xs: readonly number[]): Float32Array => Float32Array.from(xs.flatMap((x) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]));
const prop = (modelName: string, p: LoadedMesh, xs: readonly number[]) =>
  ({ modelName, parts: [p], matrices: along(xs), order: p.order, alternate: false, facade: 0, lod: HIGH });
const rgba = () => ({ data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 });
const solid: TextureFlags = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
const TEXTURES = ['rail.tif', 'wall.tif', 'sky01.tif'];
const map = (): LoadedMap => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', grid: DEFAULT_GRID_PARAMS, slots: [], world: [], lines: null,
  props: [prop('raila', part('rail.tif', 0), [0, 10]), prop('railb', part('wall.tif', 256), [20, 30])],
  textures: Object.fromEntries(TEXTURES.map((t) => [t, rgba()])),
  textureFlags: Object.fromEntries(TEXTURES.map((t) => [t, solid])),
  envMaterials: [{ index: 0, rgba: [128, 128, 128, 0], uvScale: 0.5, rimOffset: 0, rimSlope: 1, texture: 'sky01.tif' }],
  detail: {},
  metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0],
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
} as LoadedMap);

const shapeCalls = (): number => vi.mocked(lodPool.lodPoolShape).mock.calls.length;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(lodPool.lodPoolShape).mockClear();
});

describe('XBOX-PERF, LOD pool fold n1: the census is collected per placement only in a development build', () => {
  it('a release build (import.meta.env.DEV false) calls no lodPoolShape and records no placement', () => {
    vi.stubEnv('DEV', false);
    expect(lodPool.lodPoolOn()).toBe(false);
    const view = buildWorld(map());
    expect(shapeCalls(), 'lodPoolShape calls in a release build').toBe(0);
    expect(view.lodPoolStats!().draws, 'the census records in a release build').toHaveLength(0);
    view.dispose();
  });

  it('a development build calls lodPoolShape once a placement and its census is as before', () => {
    vi.stubEnv('DEV', true);
    expect(lodPool.lodPoolOn()).toBe(false);
    const view = buildWorld(map());
    expect(shapeCalls(), 'lodPoolShape calls in a development build').toBe(4);
    const stats = view.lodPoolStats!();
    expect(stats.pools).toBe(0);
    expect(stats.pooled).toBe(0);
    expect(stats.draws.map((d) => [d.model, d.placement, d.placements, d.order, d.shape, d.pass, d.mirrored, d.pathed])).toEqual([
      ['raila', 0, 2, 0, 'c4', false, false, false],
      ['raila', 1, 2, 0, 'c4', false, false, false],
      ['railb', 0, 2, 256, 'c4', false, false, false],
      ['railb', 1, 2, 256, 'c4', false, false, false],
    ]);
    expect(stats.rules.partBare.count).toEqual({ pools: 2, members: 4, before: 4, after: 2 });
    view.dispose();
  });
});
