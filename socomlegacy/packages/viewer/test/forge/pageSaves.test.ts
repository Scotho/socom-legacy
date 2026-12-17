// @vitest-environment jsdom
import { IDBDatabase as FakeDatabase, IDBFactory as FakeFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import type { CreatorLayoutRecord } from '../../src/forge/record';
import { emptyLayout } from '../../src/forge/layout';
import { BLANK_LIBRARY } from '../../src/forge/matchMap';
import { recordOfLayout } from '../../src/forge/record';
import { FORGE_SAVES_KEY, readSaveList, saveNamed, writeSaves, type Store } from '../../src/forge/saves';
import { RECOVERED_SUFFIX, SavesStore } from '../../src/forge/savesStore';
import { FORGE_LAYOUT_KEY } from '../../src/pageStore';
import type { LoadedMap } from '../../src/loadMap';

/**
 * R3-B (4; FCW-07a part 2; a browser adaptation, no original): the mounted page writes its lists through the one saves
 * writer (`SavesStore` over IndexedDB, `ForgeSaves`): the localStorage lists move once at boot (a rename: the recovery
 * copy kept, the original cleared), the autosave is a list of its own, a write another tab got to first is refused and
 * said ("Saved elsewhere, reloaded"), never written over; and the page keeps each row's authored id across a delete, a
 * place, an undo and a redo (`recordV3.test.ts`' acceptance, on the page). The page is mounted as
 * `forgeAgentPage.test.ts` mounts it (only the GPU and disc I/O replaced); IndexedDB is `fake-indexeddb`.
 */

vi.mock('../../src/renderer', () => ({ createRenderer: async () => ({
  backend: 'webgl2', resize: () => undefined, presentation: () => 'native', render: () => undefined,
  setPresentation: () => undefined, setClearColor: () => undefined,
}) }));
const archiveLoad = vi.hoisted(() => vi.fn<(stem: string) => Promise<LoadedMap>>());
vi.mock('../../src/forge/archives', () => ({ Archives: class {
  onProgress = null;
  census = async () => null;   // the asset browser's counts (`Archives.census`): none here
  clips = async () => null;
  list = async () => ({ entries: [], problems: [] });
  load = archiveLoad;
  props = async () => null;
  scriptNames = async () => null;
  sourceRequest = () => ({ kind: 'http', baseUrl: '/maps' });
}, labelOf: (_entries: unknown, _stem: string, fallback: string) => fallback }));

let factory: IDBFactory;
const listOf = async (name: 'saves' | 'autosave'): Promise<{ generation: number; text: string | null }> => {
  const s = new SavesStore(factory);
  await s.open();
  const out = await s.read(name);
  s.close();
  return out;
};
const memory = (): Store & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, get: (k) => data.get(k) ?? null, set: (k, v) => { data.set(k, v); } };
};
const floorLayout = () => emptyLayout({ kind: 'blank', library: BLANK_LIBRARY });

/**
 * The Forge mounted. `floor`: on the blank floor (`?floor`, which the boot opens as a project), for a test that needs a
 * layout open; without it the boot opens nothing (the owner, 2026-11-27) and the start page shows.
 */
async function mount(floor = true): Promise<ForgeAgentApi> {
  history.replaceState(null, '', floor ? '/forge?floor' : '/forge');
  const { mountForge } = await import('../../src/forge/page');
  let api!: ForgeAgentApi;
  await mountForge(document, { onAgentReady: (a) => { api = a; } });
  if (floor) expect(api.read().ready).toBe(true);
  return api;
}
/** The start page's rows, by name (its older saves and the old autosave among them). */
const startRows = (): string[] => [...document.querySelectorAll('.fx-no-project-row-name')].map((e) => e.textContent ?? '');

describe('R3-B: the page writes through the one saves writer', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    factory = new FakeFactory();
    vi.stubGlobal('indexedDB', factory);
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    archiveLoad.mockReset().mockRejectedValue(new Error('No disc supplied'));
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); vi.unstubAllGlobals(); });

  it('moves the localStorage lists into the store once at boot: the old autosave and the saves on the start page, the originals renamed', async () => {
    const kept = { ...floorLayout(), name: 'Kept work', spawns: [{ team: 'A' as const, p: [10, 0, 0] as [number, number, number], yaw: 0 },
      { team: 'B' as const, p: [-10, 0, 0] as [number, number, number], yaw: 0 }] };
    const autosave = JSON.stringify(recordOfLayout(kept, 'Kept work'));
    const named = memory();
    expect(writeSaves(saveNamed([], 'Named', recordOfLayout(kept, 'Named'), 1, 'named-id').saves, named)).toBe(true);
    localStorage.setItem(FORGE_LAYOUT_KEY, autosave);
    localStorage.setItem(FORGE_SAVES_KEY, named.get(FORGE_SAVES_KEY)!);
    // The boot opens neither (the owner, 2026-11-27): both are the start page's "From this browser (older)" rows.
    await mount(false);
    await vi.waitFor(() => expect(startRows()).toEqual(expect.arrayContaining(['Kept work', 'Named'])));
    // a rename, not a copy: the store holds the lists, the originals are cleared, the recovery copies kept
    expect((await listOf('saves')).text).toBe(named.get(FORGE_SAVES_KEY));
    expect(localStorage.getItem(FORGE_SAVES_KEY) ?? '').toBe('');
    expect(localStorage.getItem(FORGE_LAYOUT_KEY) ?? '').toBe('');
    expect(localStorage.getItem(`${FORGE_SAVES_KEY}${RECOVERED_SUFFIX}`)).toBe(named.get(FORGE_SAVES_KEY));
    expect(localStorage.getItem(`${FORGE_LAYOUT_KEY}${RECOVERED_SUFFIX}`)).toBe(autosave);
  }, 90_000);

  // The autosave and the named saves this browser wrote are gone (the owner, 2026-11-27: merged into projects): their
  // writes, refusals and close-time flushes with them. The lists' move into the store and the older rows stay (above).
  it('a named save another tab wrote first is not written over: refused, said, and the list read again', async () => {
    const api = await mount();
    expect(await api.execute('saves.save', { name: 'Mine' }, api.read().revision)).toMatchObject({ ok: true });
    const mine = await listOf('saves');
    expect(readSaveList({ get: () => mine.text, set: () => undefined }).saves.map((s) => s.name)).toEqual(['Mine']);
    expect(localStorage.getItem(FORGE_SAVES_KEY)).toBeNull();
    // another tab writes the list from the generation it read
    const other = new SavesStore(factory);
    await other.open();
    const theirs = memory();
    writeSaves(saveNamed([], 'Theirs', recordOfLayout(floorLayout(), 'Theirs'), 2, 'theirs-id').saves, theirs);
    expect(await other.write('saves', theirs.get(FORGE_SAVES_KEY)!, mine.generation)).toBe('written');
    other.close();
    const refused = await api.execute('saves.save', { name: 'Second' }, api.read().revision);
    expect(refused).toMatchObject({ ok: false, code: 'SAVE_REFUSED' });
    expect(refused.message).toContain('Saved elsewhere, reloaded');
    expect(document.body.textContent).toContain('Saved elsewhere, reloaded');
    expect((await listOf('saves')).text).toBe(theirs.get(FORGE_SAVES_KEY));            // nothing written over
    expect((await api.execute('saves.list', {})).data).toMatchObject([{ id: 'theirs-id', name: 'Theirs' }]);
    // read again, the next save writes from the generation now read
    expect(await api.execute('saves.save', { name: 'Third' }, api.read().revision)).toMatchObject({ ok: true });
    const now = await listOf('saves');
    expect(readSaveList({ get: () => now.text, set: () => undefined }).saves.map((s) => s.name)).toEqual(['Theirs', 'Third']);
  }, 90_000);

  it('keeps each row\'s authored id across a delete, a place, an undo and a redo (recordV3\'s acceptance, on the page)', async () => {
    const api = await mount();
    const { blankLibraryMap, floorMesh } = await import('../../src/forge/matchMap');
    archiveLoad.mockResolvedValue({ ...blankLibraryMap('MP84', 1000), path: 'synthetic/MP84', world: [floorMesh(1000)],
      props: [{ modelName: 'synthetic', parts: [floorMesh(4)], matrices: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
        order: 0, alternate: false, facade: 0, lod: null, paths: ['synthetic/prop'] }] } as LoadedMap);
    const yard = recordOfLayout({ ...floorLayout(), pieces: [1, 2, 3].map((x) => ({ asset: 'MP84:synthetic', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x * 40, 0, 0, 1] })) }, 'Yard');
    const imported = await api.execute('layout.import', { layout: yard }, api.read().revision);
    expect(imported, JSON.stringify(imported)).toMatchObject({ ok: true });
    expect((api.read().layout as CreatorLayoutRecord).ids.pieces).toEqual(['p0', 'p1', 'p2']);
    const deleted = await api.execute('piece.delete', { refs: ['piece:0'] }, api.read().revision);
    expect(deleted, JSON.stringify(deleted)).toMatchObject({ ok: true });
    expect((api.read().layout as CreatorLayoutRecord).ids.pieces).toEqual(['p1', 'p2']);
    expect(await api.execute('piece.place', { asset: 'MP84:synthetic', at: [200, 0, 0] }, api.read().revision)).toMatchObject({ ok: true });
    expect((api.read().layout as CreatorLayoutRecord).ids.pieces).toEqual(['p1', 'p2', 'p3']);
    expect(await api.execute('undo', {}, api.read().revision)).toMatchObject({ ok: true });
    expect((api.read().layout as CreatorLayoutRecord).ids.pieces).toEqual(['p1', 'p2']);
    expect(await api.execute('undo', {}, api.read().revision)).toMatchObject({ ok: true });
    expect((api.read().layout as CreatorLayoutRecord).ids.pieces).toEqual(['p0', 'p1', 'p2']);
    expect(await api.execute('redo', {}, api.read().revision)).toMatchObject({ ok: true });
    expect((api.read().layout as CreatorLayoutRecord).ids.pieces).toEqual(['p1', 'p2']);
  }, 90_000);
});
