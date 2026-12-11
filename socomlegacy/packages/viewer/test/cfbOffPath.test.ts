import { describe, expect, it, vi } from 'vitest';

/**
 * R555 / R564 condition (i): with the switch OFF, no arm code runs -- a test, not a reading. `mergeSkins` (H8) is wrapped
 * to count its calls; a body built with the switch off never calls it, and the same body with it on does (so the test
 * cannot pass by never reaching it). The pixel half (the switch-off draw path against next's) is a browser run on a box.
 */
const calls = { mergeSkins: 0 };
vi.mock('../src/bodyMerge', async (orig) => {
  const actual = await orig<typeof import('../src/bodyMerge')>();
  return { ...actual, mergeSkins: (...a: Parameters<typeof actual.mergeSkins>) => { calls.mergeSkins++; return actual.mergeSkins(...a); } };
});

const { buildBody } = await import('../src/bodyView');
const { DEFAULT_LIGHTING } = await import('../src/lighting');
const { setBodyMerge } = await import('../src/bodyMerge');

const identity = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const sub = (tex: string) => ({ textureName: tex, fog: false, positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0, 1]), uvs: new Float32Array(6), indices: Uint32Array.from([0, 1, 2]),
  skinIndex: new Uint16Array(12), skinWeight: Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]) });
const body = () => ({ character: null, model: 'off', dressedBy: 'test', parts: [{ name: 'skel_root', parent: -1, bindLocal: identity, bindWorld: identity }],
  subMeshes: [sub('skin'), sub('cloth')], fittings: [], missing: [], at: null, height: 1, eye: null,
  stats: { vertices: 6, triangles: 2, parts: 1, subMeshes: 2, batches: 2, maxInfluences: 1, droppedWeight: 0, fittings: 0 } }) as never;
const tex = (r: number) => ({ width: 1, height: 1, data: new Uint8ClampedArray([r, 128, 128, 255]) });
const map = { textures: { skin: tex(200), cloth: tex(90) }, textureFlags: {} } as never;

describe('R555 condition (i): the switch off, no arm code runs', () => {
  it('off: mergeSkins is not called', () => {
    calls.mergeSkins = 0;
    setBodyMerge(false);
    buildBody(body(), map, DEFAULT_LIGHTING).dispose();
    expect(calls.mergeSkins).toBe(0);
  });
  it('on (the control): mergeSkins is called', () => {
    calls.mergeSkins = 0;
    setBodyMerge(true);
    try { buildBody(body(), map, DEFAULT_LIGHTING).dispose(); } finally { setBodyMerge(false); }
    expect(calls.mergeSkins).toBeGreaterThan(0);
  });
});
