import { describe, expect, it, vi } from 'vitest';

/**
 * XBOX-PERF piece 5 task 2 (R555 / R564 condition (i), as `cfbOffPath.test.ts` holds it for the body merge and
 * `heldMergeOffPath.test.ts` for the held arm): with the world merge's switch OFF, no arm code runs -- a test, not a
 * reading. `mergePropRun` and `propRuns` are wrapped to count their calls; a world built with the switch off never calls
 * either, and the same world with it on does (so the test cannot pass by never reaching them).
 */
const calls = { mergePropRun: 0, propRuns: 0 };
vi.mock('../src/worldMerge', async (orig) => {
  const actual = await orig<typeof import('../src/worldMerge')>();
  return {
    ...actual,
    mergePropRun: (...a: Parameters<typeof actual.mergePropRun>) => { calls.mergePropRun++; return actual.mergePropRun(...a); },
    propRuns: (...a: Parameters<typeof actual.propRuns>) => { calls.propRuns++; return actual.propRuns(...a); },
  };
});

const { DEFAULT_GRID_PARAMS } = await import('@s2u/scene');
const { Mesh } = await import('three');
const { buildWorld } = await import('../src/world');
const { setWorldMerge } = await import('../src/worldMerge');

/** Two consecutive packets of one key at places 512 and 513: one run with the switch on. */
const part = (order: number) => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), uvs: new Float32Array(6),
  colors: new Float32Array(12).fill(1), normals: null, faceNormals: null, indices: new Uint32Array([0, 1, 2]),
  textureName: 'crate.tif', fog: true, lit: false, order, orderEnd: order, cull: true, alternate: false, scroll: null,
});
const map = () => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', world: [], lines: null,
  props: [{ modelName: 'crate', parts: [part(512), part(513)], matrices: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1]),
    order: 512, alternate: false, facade: 0, lod: null }],
  textures: { 'crate.tif': { data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 } },
  textureFlags: { 'crate.tif': { bilinear: true, transparent: false, graded: false, opaque: true, gs: null } },
  metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0], detail: {}, grid: DEFAULT_GRID_PARAMS,
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  slots: [], diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
}) as never;
const crates = (view: { group: { children: unknown[] } }): number => view.group.children.filter((c) => c instanceof Mesh && c.name === 'crate').length;

/** `n` single-placement entries of two packets of one key each (entry k at places 512 + 2k, 513 + 2k): `n` runs, on. */
const mapOf = (n: number) => {
  const base = map() as unknown as { props: unknown[] };
  return { ...base, props: Array.from({ length: n }, (_, k) => ({ modelName: 'crate', parts: [part(512 + 2 * k), part(513 + 2 * k)],
    matrices: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10 + 5 * k, 0, 0, 1]), order: 512 + 2 * k, alternate: false, facade: 0, lod: null })) } as never;
};
/** A prop part by its shape (`LoadedMesh`): what the props loop's run lookup is keyed by -- a packet, or a merged run's mesh. */
const isPart = (k: unknown): boolean => typeof k === 'object' && k !== null && 'positions' in k && 'indices' in k && 'order' in k;
/**
 * C99's finding 4: a world built from `m` with the switch `on`, revealed and disposed, counting the `Map`s allocated while
 * it builds (the global constructor wrapped, as transparent as a `Proxy` makes it) and the `Map` lookups keyed by a prop
 * part (`Map.prototype.get` wrapped; this build passes no `geometryStore`, the other map a part keys). Both put back after.
 */
const probe = (m: never, on: boolean): { maps: number; partLookups: number; crates: number } => {
  const RealMap = globalThis.Map, get = RealMap.prototype.get;
  let maps = 0, partLookups = 0;
  const counting = new Proxy(RealMap, { construct: (target, args, newTarget) => { maps++; return Reflect.construct(target, args, newTarget); } });
  setWorldMerge(on);
  (globalThis as { Map: MapConstructor }).Map = counting;
  RealMap.prototype.get = function (this: Map<unknown, unknown>, key: unknown) { if (isPart(key)) partLookups++; return get.call(this, key); };
  try {
    const view = buildWorld(m);
    for (const task of view.revealProps) task();
    const n = crates(view);
    view.dispose();
    return { maps, partLookups, crates: n };
  } finally {
    (globalThis as { Map: MapConstructor }).Map = RealMap;
    RealMap.prototype.get = get;
    setWorldMerge(true);
  }
};

describe('XBOX-PERF piece 5 task 2, condition (i): the world merge switch off, no arm code runs', () => {
  it('off: mergePropRun is never called', () => {
    calls.mergePropRun = 0; calls.propRuns = 0;
    setWorldMerge(false);
    try {
      const view = buildWorld(map());
      for (const task of view.revealProps) task();
      expect(crates(view)).toBe(2);
      view.dispose();
    } finally { setWorldMerge(true); }
    expect(calls).toEqual({ mergePropRun: 0, propRuns: 0 });
  });
  it('on (the control): mergePropRun is called', () => {
    calls.mergePropRun = 0; calls.propRuns = 0;
    setWorldMerge(true);
    const view = buildWorld(map());
    for (const task of view.revealProps) task();
    expect(crates(view)).toBe(1);
    view.dispose();
    expect(calls.mergePropRun).toBeGreaterThan(0);
    expect(calls.propRuns).toBeGreaterThan(0);
  });

  // Codex on 933d70cc14 (C99, finding 4): with the switch off every prop allocated the props loop's run lookup and every
  // packet queried it. Off: no lookup allocated (four entries allocate no more Maps than one) and none consulted (no Map
  // lookup keyed by a part); on (the control): both, so the counts cannot pass by never seeing the lookup.
  it('off: the run lookup is never allocated nor consulted (C99, finding 4)', () => {
    const one = probe(mapOf(1), false), four = probe(mapOf(4), false);
    expect([one.crates, four.crates], 'a mesh a packet').toEqual([2, 8]);
    expect.soft(four.partLookups, 'Map lookups keyed by a part, the switch off').toBe(0);
    expect.soft(four.maps - one.maps, 'Maps allocated for three more entries, the switch off').toBe(0);
  });
  it('on (the control): the run lookup is allocated and consulted', () => {
    const one = probe(mapOf(1), true), four = probe(mapOf(4), true);
    expect([one.crates, four.crates], 'a run an entry').toEqual([1, 4]);
    expect(four.partLookups, 'Map lookups keyed by a part, the switch on').toBeGreaterThan(0);
    expect(four.maps - one.maps, 'Maps allocated for three more entries, the switch on').toBeGreaterThan(0);
  });
});
