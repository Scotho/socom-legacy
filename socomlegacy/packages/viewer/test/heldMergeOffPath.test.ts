import { describe, expect, it, vi } from 'vitest';

/**
 * XBOX-PERF piece 1 (R555 / R564 condition (i), as `cfbOffPath.test.ts` holds it for the body merge): with the held
 * switch OFF, no arm code runs -- a test, not a reading. `mergeHeldParts` is wrapped to count its calls; a weapon built
 * with the switch off never calls it, and the same weapon with it on does (so the test cannot pass by never reaching it).
 */
const calls = { mergeHeldParts: 0, heldRuns: 0 };
vi.mock('../src/heldMerge', async (orig) => {
  const actual = await orig<typeof import('../src/heldMerge')>();
  return {
    ...actual,
    mergeHeldParts: (...a: Parameters<typeof actual.mergeHeldParts>) => { calls.mergeHeldParts++; return actual.mergeHeldParts(...a); },
    heldRuns: (...a: Parameters<typeof actual.heldRuns>) => { calls.heldRuns++; return actual.heldRuns(...a); },
  };
});

const { DEFAULT_GRID_PARAMS } = await import('@s2u/scene');
const { buildWorld } = await import('../src/world');
const { setHeldMerge } = await import('../src/heldMerge');

const part = (textureName: string | null) => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), uvs: new Float32Array(6),
  colors: new Float32Array(12).fill(1), normals: null, faceNormals: null, indices: new Uint32Array([0, 1, 2]),
  textureName, fog: true, lit: false, order: 0, orderEnd: 0, cull: true, alternate: false, scroll: null,
});
const map = () => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', world: [], lines: null, props: [],
  textures: { 'm4.tif': { data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 } },
  textureFlags: { 'm4.tif': { bilinear: true, transparent: false, graded: false, opaque: true, gs: null } },
  metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0], detail: {}, grid: DEFAULT_GRID_PARAMS,
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  slots: [], diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
  weapons: { gun: { name: 'gun', parts: [part('m4.tif'), part('m4.tif'), part(null)], points: [] } },
}) as never;

describe('XBOX-PERF piece 1, condition (i): the held switch off, no arm code runs', () => {
  it('off: mergeHeldParts is never called', () => {
    calls.mergeHeldParts = 0; calls.heldRuns = 0;
    setHeldMerge(false);
    try {
      const view = buildWorld(map());
      expect(view.held('gun')!.children).toHaveLength(3);
      view.dispose();
    } finally { setHeldMerge(true); }
    expect(calls).toEqual({ mergeHeldParts: 0, heldRuns: 0 });
  });
  it('on (the control): mergeHeldParts is called', () => {
    calls.mergeHeldParts = 0; calls.heldRuns = 0;
    setHeldMerge(true);
    const view = buildWorld(map());
    expect(view.held('gun')!.children).toHaveLength(2);
    view.dispose();
    expect(calls.mergeHeldParts).toBeGreaterThan(0);
    expect(calls.heldRuns).toBeGreaterThan(0);
  });
});
