// @vitest-environment jsdom
import { IDBDatabase as FakeDatabase, IDBFactory as FakeFactory } from 'fake-indexeddb';
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import type { ForgeContentSource } from '../../src/forge/page';
import { emptyLayout } from '../../src/forge/layout';
import { BLANK_LIBRARY } from '../../src/forge/matchMap';
import { recordOfLayout } from '../../src/forge/record';
import { FORGE_SAVES_KEY, readSaveList, saveNamed, writeSaves, type NamedSave } from '../../src/forge/saves';
import { ForgeSaves, SAVES_DB_NAME, SavesStore, type SavesStoreName } from '../../src/forge/savesStore';
import type { LoadedMap } from '../../src/loadMap';
import { pressMenubar, pressNew, pressSaves } from './helpers/editor';

/**
 * The edited geometries kept in this browser (`../../src/forge/geometryStore`; a browser adaptation, no original): the
 * page's boot lets go only of a geometry no stored layout names -- read from the full text of every list, and only when
 * every list was truly read. The page is mounted as `pageSaves.test.ts` mounts it; IndexedDB is `fake-indexeddb`.
 */

vi.mock('../../src/renderer', () => ({ createRenderer: async () => ({
  backend: 'webgl2', resize: () => undefined, presentation: () => 'native', render: () => undefined,
  setPresentation: () => undefined, setClearColor: () => undefined,
}) }));
const archiveLoad = vi.hoisted(() => vi.fn<(stem: string) => Promise<LoadedMap>>());
vi.mock('../../src/forge/archives', () => ({ Archives: class {
  onProgress = null;
  clips = async () => null;
  list = async () => ({ entries: [], problems: [] });
  load = archiveLoad;
  census = async () => null;
  props = async () => null;
  scriptNames = async () => null;
  sourceRequest = () => ({ kind: 'http', baseUrl: '/maps' });
}, labelOf: (_entries: unknown, _stem: string, fallback: string) => fallback }));

const HOUR = 60 * 60 * 1000;
const geo = (digit: string): string => `geometry:${digit.repeat(64)}`;
let factory: IDBFactory;

/** Rows of the geometry store as they are now, or `put` into it first (made when it is not there). */
function geometryRows(put: readonly { id: string; at: number }[] = []): Promise<{ id: string; at: number }[]> {
  return new Promise((resolve, reject) => {
    const req = factory.open('s2u-forge-geometry', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('geometry', { keyPath: 'id' }); };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction('geometry', 'readwrite');
      for (const r of put) tx.objectStore('geometry').put({ ...r, bytes: new Uint8Array([1, 2, 3]).buffer });
      const all = tx.objectStore('geometry').getAll();
      tx.oncomplete = () => { req.result.close(); resolve(all.result as { id: string; at: number }[]); };
      tx.onabort = () => reject(tx.error);
    };
  });
}
const geometryIds = async (): Promise<string[]> => (await geometryRows()).map((r) => r.id).sort();
const seedGeometry = (...ids: string[]): Promise<unknown> => geometryRows(ids.map((id) => ({ id, at: Date.now() - HOUR })));

/** Every row of the geometry store dropped, as another tab's sweep of a geometry it saw nowhere would. */
function dropGeometry(): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = factory.open('s2u-forge-geometry', 1);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction('geometry', 'readwrite');
      tx.objectStore('geometry').clear();
      tx.oncomplete = () => { req.result.close(); resolve(); };
    };
  });
}

async function stored<T>(run: (s: SavesStore) => Promise<T>): Promise<T> {
  const s = new SavesStore(factory);
  await s.open();
  await s.migrateFromLocal({ get: () => null, set: () => undefined });   // a browser that has opened the Forge before
  try { return await run(s); } finally { s.close(); }
}
const put = (list: SavesStoreName, text: string): Promise<void> => stored(async (s) => {
  expect(await s.write(list, text, (await s.read(list)).generation)).toBe('written');
});
/** A list's row put as it is, a well-formed one or not. */
async function putRaw(list: string, key: string, row: unknown): Promise<void> {
  await stored(async () => undefined);                          // the database made
  await new Promise<void>((resolve, reject) => {
    const req = factory.open(SAVES_DB_NAME);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction(list, 'readwrite');
      tx.objectStore(list).put(row, key);
      tx.oncomplete = () => { req.result.close(); resolve(); };
    };
  });
}

const record = (name: string, geometry?: string) =>
  recordOfLayout({ ...emptyLayout({ kind: 'blank', library: BLANK_LIBRARY }), name, ...(geometry ? { geometry } : {}) }, name);
const savesText = (...rows: [string, string][]): string => {
  let saves: NamedSave[] = [];
  for (const [name, id] of rows) saves = saveNamed(saves, name, record(name, id), 1, `id-${name}`).saves;
  const kept = new Map<string, string>();
  expect(writeSaves(saves, { get: (k) => kept.get(k) ?? null, set: (k, v) => { kept.set(k, v); } })).toBe(true);
  return kept.get(FORGE_SAVES_KEY)!;
};
/** Long enough for a boot's sweep to have run when there is nothing to wait for (one that must not happen). */
const settle = (): Promise<void> => new Promise((r) => { setTimeout(r, 300); });

/** File > Save as... pressed, `name` typed and saved; back once the save is in the store. */
async function saveAs(name: string): Promise<void> {
  pressMenubar(document, 'File', 'Save as…');
  const input = await vi.waitFor(() => {
    const i = document.querySelector<HTMLInputElement>('.fx-modal form.fx-card input');
    expect(i).not.toBeNull();
    return i!;
  }, { timeout: 3000 });
  input.value = name;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  [...document.querySelectorAll<HTMLButtonElement>('.fx-modal form.fx-card button.fx-primary')][0]!.click();
  await vi.waitFor(async () => {
    const text = (await stored((s) => s.read('saves'))).text;
    expect(readSaveList({ get: () => text, set: () => undefined }).saves.map((s) => s.name)).toContain(name);
  }, { timeout: 5000 });
}

async function mount(content?: ForgeContentSource): Promise<ForgeAgentApi> {
  const { mountForge } = await import('../../src/forge/page');
  let api!: ForgeAgentApi;
  await mountForge(document, { onAgentReady: (a) => { api = a; }, ...(content ? { content } : {}) });
  expect(api.read().ready).toBe(true);
  return api;
}

beforeEach(() => {
  vi.resetModules();                                            // the geometry store keeps its open database
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  factory = new FakeFactory();
  vi.stubGlobal('indexedDB', factory);
  history.replaceState(null, '', '/forge?floor');
  localStorage.clear();
  archiveLoad.mockReset().mockRejectedValue(new Error('No disc supplied'));
});

describe('opening the Forge keeps the geometry of every stored layout', () => {
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('two named saves, a save set aside and an autosave set aside keep theirs; only a deleted save\'s goes', async () => {
    await seedGeometry(geo('a'), geo('b'), geo('c'), geo('d'), geo('e'));
    await put('saves', savesText(['Fort', geo('a')], ['Yard', geo('b')]));
    await put('savesAside', JSON.stringify([savesText(['Old', geo('c')])]));
    await put('autosaveAside', JSON.stringify([JSON.stringify(record('Older', geo('d')))]));
    await put('autosave', JSON.stringify(record('Now')));
    await mount();
    await vi.waitFor(async () => expect(await geometryIds()).not.toContain(geo('e')), { timeout: 3000 });
    expect(await geometryIds()).toEqual([geo('a'), geo('b'), geo('c'), geo('d')]);
  }, 90_000);

  it('a list whose row cannot be read: nothing goes, not even a geometry no other list names', async () => {
    await seedGeometry(geo('a'), geo('e'));
    await put('saves', savesText(['Fort', geo('a')]));
    await putRaw('savesAside', 'current', { generation: 'x', blob: 1 });
    await mount();
    await settle();
    expect(await geometryIds()).toEqual([geo('a'), geo('e')]);
  }, 90_000);

  it('a tab that has held a geometry for a while and saves it again after another tab let it go: written again with the save', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);                              // jsdom's has no `stream`, which the geometry's gzip reads
    const made = await api.execute('geometry.mode', { on: true, layer: 'geometry' }, api.read().revision);
    expect(made).toMatchObject({ ok: true });
    expect(await api.execute('geometry.create', { shape: 'block', from: [-100, -50], to: [100, 50], y: 0, height: 40 }, api.read().revision)).toMatchObject({ ok: true });
    await saveAs('Fort');
    const [id] = await geometryIds();
    expect(id).toMatch(/^geometry:[0-9a-f]{64}$/);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now + HOUR);
    await dropGeometry();
    await saveAs('Fort again');
    const saves = await stored((s) => s.read('saves'));
    const again = readSaveList({ get: () => saves.text, set: () => undefined }).saves.find((s) => s.name === 'Fort again')!;
    expect(JSON.stringify(again)).toContain(id!);
    expect(await geometryIds()).toEqual([id]);
  }, 90_000);

  it('the agent saves over a save that has edited geometry: the save still names it, and a later start keeps it', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);                              // jsdom's has no `stream`, which the geometry's gzip reads
    expect(await api.execute('geometry.mode', { on: true, layer: 'geometry' }, api.read().revision)).toMatchObject({ ok: true });
    expect(await api.execute('geometry.create', { shape: 'block', from: [-100, -50], to: [100, 50], y: 0, height: 40 }, api.read().revision)).toMatchObject({ ok: true });
    await saveAs('Fort');
    const [id] = await geometryIds();
    expect(id).toMatch(/^geometry:[0-9a-f]{64}$/);
    const fort = async (): Promise<string> => {
      const { text } = await stored((s) => s.read('saves'));
      return JSON.stringify(readSaveList({ get: () => text, set: () => undefined }).saves.filter((s) => s.name === 'Fort'));
    };
    expect(await fort()).toContain(id!);
    expect(await api.execute('saves.save', { name: 'Fort' }, api.read().revision)).toMatchObject({ ok: true });
    const after = await fort();
    // The page closes, the autosave goes on to other work, and an hour later the Forge is opened again.
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    await settle();
    const now = await stored((s) => s.read('autosave'));
    expect(await stored((s) => s.write('autosave', JSON.stringify(record('Other work')), now.generation))).toBe('written');
    const at = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => at + HOUR);
    for (const e of Array.from(document.body.children)) e.remove();
    vi.resetModules();
    await mount();
    await settle();
    expect({ names: after.includes(id!), kept: await geometryIds() }).toEqual({ names: true, kept: [id] });
  }, 90_000);

  /** The agent's own calls: a block made at `x`, the objects that stand now (an id aside: a floor's is new each time it is made), a named save's geometry. */
  const block = async (api: ForgeAgentApi, x: number): Promise<void> => {
    expect(await api.execute('geometry.mode', { on: true, layer: 'geometry' }, api.read().revision)).toMatchObject({ ok: true });
    expect(await api.execute('geometry.create', { shape: 'block', from: [x, -50], to: [x + 200, 50], y: 0, height: 40 }, api.read().revision)).toMatchObject({ ok: true });
  };
  const run = async (api: ForgeAgentApi, operation: string, args: Record<string, unknown> = {}): Promise<void> => {
    expect(await api.execute(operation, args, api.read().revision), operation).toMatchObject({ ok: true });
  };
  const standing = async (api: ForgeAgentApi): Promise<string[]> => {
    await run(api, 'geometry.mode', { on: true, layer: 'geometry' });
    const out = await api.execute('geometry.read', {}, api.read().revision) as unknown as { data: { objects: { id: string }[] } };
    return out.data.objects.map(({ id: _id, ...o }) => JSON.stringify(o));
  };
  const saveNow = async (name: string): Promise<NamedSave & { geometry?: string }> => {
    const { text } = await stored((s) => s.read('saves'));
    return readSaveList({ get: () => text, set: () => undefined }).saves.find((s) => s.name === name)! as NamedSave & { geometry?: string };
  };
  const namedIn = async (name: string): Promise<string | null> => JSON.stringify(await saveNow(name)).match(/geometry:[0-9a-f]{64}/)?.[0] ?? null;

  it('the agent loads a save: its geometry stands, a save after it names it, and one undo and one redo take it back and forth', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);                              // jsdom's has no `stream`, which the geometry's gzip reads
    await block(api, -100);
    await saveAs('Fort');
    const fort = await standing(api), fortRef = await namedIn('Fort');
    await block(api, 400);
    await saveAs('Two');
    const two = await standing(api), twoRef = await namedIn('Two');
    expect(two).not.toEqual(fort);
    expect(twoRef).not.toBe(fortRef);
    await run(api, 'saves.load', { id: (await saveNow('Fort')).id });
    expect(await standing(api)).toEqual(fort);
    await run(api, 'saves.save', { name: 'Fort' });
    expect(await namedIn('Fort')).toBe(fortRef);
    await run(api, 'undo');
    expect(await standing(api)).toEqual(two);
    await run(api, 'saves.save', { name: 'Two' });
    expect(await namedIn('Two')).toBe(twoRef);
    await run(api, 'redo');
    expect(await standing(api)).toEqual(fort);
    await run(api, 'saves.save', { name: 'Fort' });
    expect(await namedIn('Fort')).toBe(fortRef);
  }, 90_000);

  it('the agent loads a save whose geometry is not in this browser: the save keeps naming it', async () => {
    await put('saves', savesText(['Far', geo('f')]));
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    const own = await standing(api);
    await block(api, -100);
    await run(api, 'saves.load', { id: (await saveNow('Far')).id });
    expect(document.querySelector('.fx-status-msg')?.textContent).toMatch(/geometry edits are not in this browser/);
    expect(await standing(api)).toEqual(own);
    await run(api, 'saves.save', { name: 'Far' });
    expect(await namedIn('Far')).toBe(geo('f'));
  }, 90_000);

  it.each(['saves.load', 'layout.new', 'layout.import', 'layout.base'])('%s of a layout with no edited geometry leaves none of the last one\'s, and one undo brings it back', async (operation) => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    const own = await standing(api);
    await saveAs('Plain');
    await block(api, -100);
    const made = await standing(api);
    const plain = await saveNow('Plain');
    await run(api, operation, operation === 'saves.load' ? { id: plain.id } : operation === 'layout.import' ? { layout: record('Brought in') }
      : operation === 'layout.base' ? { base: { kind: 'blank', library: 'MP2' } } : {});
    expect(await standing(api)).toEqual(own);
    await run(api, 'saves.save', { name: 'After' });
    expect(await namedIn('After')).toBeNull();
    await run(api, 'undo');
    expect(await standing(api)).toEqual(made);
    await run(api, 'saves.save', { name: 'Back' });
    expect(await namedIn('Back')).toMatch(/^geometry:/);
  }, 90_000);

  it('the agent opens another layout while Save as asks for a name: nothing is saved over the name, and it is said', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    await saveAs('Plain');
    await block(api, -100);
    await saveAs('Fort');
    const before = (await stored((s) => s.read('saves'))).text;
    pressMenubar(document, 'File', 'Save as…');
    const input = await vi.waitFor(() => {
      const i = document.querySelector<HTMLInputElement>('.fx-modal form.fx-card input');
      expect(i).not.toBeNull();
      return i!;
    }, { timeout: 3000 });
    await run(api, 'saves.load', { id: (await saveNow('Plain')).id });
    input.value = 'Fort';
    input.closest('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(document.querySelector('.fx-status-msg')?.textContent).toMatch(/Another layout was opened while this was asked/), { timeout: 3000 });
    await settle();
    expect((await stored((s) => s.read('saves'))).text).toBe(before);
  }, 90_000);

  it('an edit by the agent that replaces nothing keeps the edited geometry', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    await block(api, -100);
    const made = await standing(api);
    await run(api, 'layout.name', { name: 'Renamed' });
    expect(await standing(api)).toEqual(made);
    await run(api, 'undo');
    expect(await standing(api)).toEqual(made);
  }, 90_000);

  it('the agent\'s save is refused, and its save left as it was, when the edited geometry cannot be written', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);                              // jsdom's has no `stream`, which the geometry's gzip reads
    const block = async (x: number): Promise<void> => {
      expect(await api.execute('geometry.mode', { on: true, layer: 'geometry' }, api.read().revision)).toMatchObject({ ok: true });
      expect(await api.execute('geometry.create', { shape: 'block', from: [x, -50], to: [x + 200, 50], y: 0, height: 40 }, api.read().revision)).toMatchObject({ ok: true });
    };
    await block(-100);
    await saveAs('Fort');
    const before = (await stored((s) => s.read('saves'))).text;
    const real = FakeDatabase.prototype.transaction;
    const refused = vi.spyOn(FakeDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...a: Parameters<IDBDatabase['transaction']>) {
      if (a[0] === 'geometry') throw new DOMException('The disk is full', 'QuotaExceededError');
      return real.apply(this, a);
    });
    await block(400);
    expect(await api.execute('saves.save', { name: 'Fort' }, api.read().revision)).toMatchObject({ ok: false, code: 'SAVE_REFUSED' });
    expect((await stored((s) => s.read('saves'))).text).toBe(before);
    refused.mockRestore();
    expect(await api.execute('saves.save', { name: 'Fort' }, api.read().revision)).toMatchObject({ ok: true });
    expect((await stored((s) => s.read('saves'))).text).not.toBe(before);
  }, 90_000);

  /** The geometry the page holds is gone from the store, and its next write is refused; or the store does not answer whether it is there. */
  const refusals = {
    'its write again refused': (store: typeof import('../../src/forge/geometryStore')) => vi.spyOn(store, 'putGeometry').mockRejectedValue(new DOMException('The disk is full', 'QuotaExceededError')),
    'the store not answering': (store: typeof import('../../src/forge/geometryStore')) => vi.spyOn(store, 'keepGeometry').mockRejectedValue(new DOMException('gone', 'InvalidStateError')),
  };
  it.each(Object.keys(refusals) as (keyof typeof refusals)[])('a geometry saved before and let go since, %s: the agent\'s save is refused, its save left as it was', async (how) => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    await block(api, -100);
    await saveAs('Fort');
    const before = (await stored((s) => s.read('saves'))).text;
    const now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now + HOUR);   // past the time a geometry is held without a look
    await dropGeometry();
    const refused = refusals[how](await import('../../src/forge/geometryStore'));
    expect(await api.execute('saves.save', { name: 'Fort' }, api.read().revision)).toMatchObject({ ok: false, code: 'SAVE_REFUSED', message: expect.stringMatching(/storage/) });
    expect((await stored((s) => s.read('saves'))).text).toBe(before);
    refused.mockRestore();
    await run(api, 'saves.save', { name: 'Fort' });
    expect(await geometryIds()).toEqual([await namedIn('Fort')]);
  }, 90_000);

  it.each(['the agent loads it', 'the player opened it'])('a layout whose geometry is not in this browser, %s: a geometry edit undone, then saved: the save and the autosave still name it', async (how) => {
    await put('saves', savesText(['Far', geo('f')]));
    const agent = how === 'the agent loads it';
    if (!agent) await put('autosave', JSON.stringify(record('Far', geo('f'))));
    if (!agent) history.replaceState(null, '', '/forge');
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    if (agent) await run(api, 'saves.load', { id: (await saveNow('Far')).id });
    const autosaved = async (): Promise<string | undefined> => (JSON.parse((await stored((s) => s.read('autosave'))).text ?? '{}') as { geometry?: string }).geometry;
    await block(api, -100);
    await vi.waitFor(async () => expect(await autosaved()).toMatch(/^geometry:(?!f{64})/), { timeout: 5000 });   // the edit is written, and named
    await run(api, 'undo');
    if (agent) await run(api, 'saves.save', { name: 'Far' });
    else {
      const before = (await stored((s) => s.read('saves'))).text;
      pressMenubar(document, 'File', 'Save');
      await vi.waitFor(async () => expect((await stored((s) => s.read('saves'))).text).not.toBe(before), { timeout: 5000 });
    }
    expect(await namedIn('Far')).toBe(geo('f'));
    await vi.waitFor(async () => expect(await autosaved()).toBe(geo('f')), { timeout: 5000 });
    await run(api, 'redo');                                       // and the edit's own geometry is named again with the edit
    await run(api, 'saves.save', { name: 'Edited' });
    expect(await namedIn('Edited')).toMatch(/^geometry:(?!f{64})/);
  }, 90_000);

  const savedNow = (text: string | null): NamedSave[] => readSaveList({ get: () => text, set: () => undefined }).saves;
  /** What the page has told the player, all of it. */
  const told = (): string => {
    if (document.querySelector('.fx-notify-log')?.hasAttribute('hidden') !== false) document.querySelector<HTMLButtonElement>('.fx-log-btn')!.click();
    return [...document.querySelectorAll('.fx-notify-log__item')].map((li) => li.textContent ?? '').join('\n');
  };

  it('the agent loads a save whose geometry fails while it is put in: the map\'s own stands, it is said, and the save keeps naming it', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    const own = await standing(api);
    await block(api, -100);
    await saveAs('Fort');
    const ref = await namedIn('Fort');
    await run(api, 'layout.new');
    const { GeometryEditor } = await import('../../src/forge/geometry/editor');
    const real = GeometryEditor.prototype.restoreSaved;
    vi.spyOn(GeometryEditor.prototype, 'restoreSaved').mockImplementation(function (this: InstanceType<typeof GeometryEditor>, ...a: Parameters<typeof real>) { real.apply(this, a); throw new Error('a mesh that cannot be drawn'); });
    await run(api, 'saves.load', { id: (await saveNow('Fort')).id });
    expect(api.read().layout?.name).toBe('Fort');
    await vi.waitFor(() => expect(told()).toMatch(/could not be read \(a mesh that cannot be drawn\).* They are kept in this browser as they are/), { timeout: 3000 });   // said once the store has answered
    expect(await standing(api)).toEqual(own);
    await run(api, 'saves.save', { name: 'Fort' });
    expect(await namedIn('Fort')).toBe(ref);
  }, 90_000);

  it('the agent loads a save whose geometry cannot be read: kept as the player\'s open keeps it, set aside before the first geometry edit, and an undo past the load goes back without it', async () => {
    await seedGeometry(geo('9'));                                 // three bytes that are no geometry file
    await put('saves', savesText(['Odd', geo('9')]));
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    await block(api, -100);
    await run(api, 'saves.load', { id: (await saveNow('Odd')).id });
    expect(told()).toMatch(/could not be read .* They are kept in this browser as they are; before the first geometry edit here this layout is saved as it is, as "Odd, geometry kept /);
    expect(await geometryIds()).toContain(`pin:${geo('9')}`);
    const asides = async (): Promise<NamedSave[]> => savedNow((await stored((s) => s.read('saves'))).text).filter((s) => s.name.startsWith('Odd, geometry kept'));
    await run(api, 'undo');                                       // the layout before the load: what could not be read is not its
    await block(api, 400);
    await settle();
    expect(await asides()).toEqual([]);
    await run(api, 'undo');
    await run(api, 'saves.load', { id: (await saveNow('Odd')).id });
    await block(api, 700);
    await vi.waitFor(async () => expect(await asides()).toHaveLength(1), { timeout: 5000 });
    expect(JSON.stringify((await asides())[0])).toContain(geo('9'));
  }, 90_000);

  it('an edited geometry past the size a file may have: the agent\'s save and the player\'s are refused in those words, not the storage\'s, and Download writes no file', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    await block(api, -100);
    await saveAs('Fort');
    const before = (await stored((s) => s.read('saves'))).text;
    const file = await import('../../src/forge/geometry/geometryFile');
    vi.spyOn(file, 'geometryRefusal').mockReturnValue('more faces than a map may have');
    const written: Blob[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { written.push(b); return 'blob:forge'; }, revokeObjectURL: () => undefined }));
    await block(api, 400);
    const refused = await api.execute('saves.save', { name: 'Fort' }, api.read().revision) as unknown as { ok: boolean; code: string; message: string };
    expect(refused).toMatchObject({ ok: false, code: 'SAVE_REFUSED', message: expect.stringMatching(/too large to save: more faces than a map may have/) });
    expect(refused.message).not.toMatch(/storage/);
    pressMenubar(document, 'File', 'Save');
    await vi.waitFor(() => expect(told()).toMatch(/Not saved\. The map's geometry edits are too large to save: more faces/), { timeout: 3000 });
    pressMenubar(document, 'File', 'Download');
    await settle();
    expect(written).toEqual([]);
    expect((await stored((s) => s.read('saves'))).text).toBe(before);
  }, 90_000);

  it('storage full: Save is refused, and Download still writes a file with the geometry as it stands', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    await block(api, -100);
    await saveAs('Fort');
    const before = (await stored((s) => s.read('saves'))).text, old = await namedIn('Fort');
    const written: Blob[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { written.push(b); return 'blob:forge'; }, revokeObjectURL: () => undefined }));
    const store = await import('../../src/forge/geometryStore');
    const full = vi.spyOn(store, 'putGeometry').mockRejectedValue(new DOMException('The disk is full', 'QuotaExceededError'));
    await block(api, 400);
    const made = await standing(api);
    pressMenubar(document, 'File', 'Save');
    await vi.waitFor(() => expect(told()).toMatch(/Not saved/), { timeout: 3000 });
    pressMenubar(document, 'File', 'Download');
    await vi.waitFor(() => expect(written).toHaveLength(1), { timeout: 5000 });
    expect((await stored((s) => s.read('saves'))).text, 'the save itself').toBe(before);
    const { readLayoutFile } = await import('../../src/forge/layoutFile');
    const file = await readLayoutFile(await written[0]!.text(), 'Fort');   // refuses a geometry that is not the one named
    expect(file.geometry?.id).toMatch(/^geometry:[0-9a-f]{64}$/);
    expect(file.geometry?.id, 'not the last one kept').not.toBe(old);
    expect(JSON.stringify(file.read), 'the layout names it').toContain(file.geometry!.id);
    // Opened where there is room, both blocks are there.
    full.mockRestore();
    await store.putGeometry(file.geometry!.bytes);
    await put('saves', savesText(['From the file', file.geometry!.id]));
    for (const e of Array.from(document.body.children)) e.remove();
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    vi.resetModules();
    const again = await mount();
    await run(again, 'saves.load', { id: (await saveNow('From the file')).id });
    expect(await standing(again)).toEqual(made);
  }, 90_000);

  it('Download while its geometry is still being kept, the geometry changed meanwhile: no file is written with one state\'s pieces and another\'s geometry', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    const written: Blob[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { written.push(b); return 'blob:forge'; }, revokeObjectURL: () => undefined }));
    const store = await import('../../src/forge/geometryStore');
    const real = store.putGeometry;
    let go = (): void => undefined;
    const held = new Promise<void>((done) => { go = done; });
    const put1 = vi.spyOn(store, 'putGeometry').mockImplementation(async (b) => { await held; return real(b); });
    await block(api, -100);
    pressMenubar(document, 'File', 'Download');
    await vi.waitFor(() => expect(put1).toHaveBeenCalled(), { timeout: 5000 });
    await block(api, 400);
    go();
    await vi.waitFor(() => expect(told()).toMatch(/changed while the file was made/), { timeout: 5000 });
    expect(written).toHaveLength(0);
    pressMenubar(document, 'File', 'Download');
    await vi.waitFor(() => expect(written).toHaveLength(1), { timeout: 5000 });
  }, 90_000);

  it('Share on a layout too big for a link: said to be saved as a file only when a file was written', async () => {
    vi.doMock('../../src/forge/share', async (original) => ({ ...(await original<typeof import('../../src/forge/share')>()), shareOffer: async () => ({ kind: 'too-big', length: 99_999 }) }));
    try {
      const api = await mount();
      vi.stubGlobal('Blob', NodeBlob);
      await block(api, -100);
      const written: Blob[] = [];
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { written.push(b); return 'blob:forge'; }, revokeObjectURL: () => undefined }));
      const file = await import('../../src/forge/geometry/geometryFile');
      const full = vi.spyOn(file, 'geometryRefusal').mockReturnValue('more faces than a map may have');   // no file is written of it
      const share = (): void => {
        pressSaves(document);
        [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Share link')!.click();
      };
      share();
      await vi.waitFor(() => expect(told()).toMatch(/Not saved/), { timeout: 3000 });
      await settle();
      expect(told()).not.toMatch(/saved as a file/);
      expect(written).toEqual([]);
      full.mockRestore();
      share();
      await vi.waitFor(() => expect(told()).toMatch(/too large for a link, so it was saved as a file/), { timeout: 3000 });
      expect(written).toHaveLength(1);
    } finally { vi.doUnmock('../../src/forge/share'); }
  }, 90_000);

  it('storage full, the edited geometry unchanged and still in the store: the layout is saved', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    await block(api, -100);
    await saveAs('Fort');
    const ref = await namedIn('Fort'), before = (await stored((s) => s.read('saves'))).text;
    const store = await import('../../src/forge/geometryStore');
    const full = new DOMException('The disk is full', 'QuotaExceededError');
    vi.spyOn(store, 'putGeometry').mockRejectedValue(full);
    vi.spyOn(store, 'keepGeometry').mockRejectedValue(full);
    await run(api, 'layout.name', { name: 'Fort, renamed' });
    await run(api, 'saves.save', { name: 'Fort' });
    expect((await stored((s) => s.read('saves'))).text).not.toBe(before);
    expect(await namedIn('Fort')).toBe(ref);
  }, 90_000);

  it('the agent\'s save, its geometry edited again while it is being written: refused in words that do not blame the storage', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    await block(api, -100);
    await saveAs('Plain');
    await block(api, 400);
    const store = await import('../../src/forge/geometryStore');
    const real = store.putGeometry;
    let write!: () => void;
    const asked = new Promise<void>((seen) => {
      vi.spyOn(store, 'putGeometry').mockImplementation(async (bytes) => { seen(); await new Promise<void>((r) => { write = r; }); return real(bytes); });
    });
    const saving = api.execute('saves.save', { name: 'Fort' }, api.read().revision);
    await asked;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', key: 'z', ctrlKey: true, bubbles: true }));
    write();
    const out = await saving as unknown as { ok: boolean; message: string };
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/changed|edited again/);
    expect(out.message).not.toMatch(/could not be written|storage/);
  }, 90_000);

  it('a player\'s Save when the edited geometry cannot be written: the save is left as it was, and the page says it was not saved', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    await block(api, -100);
    await saveAs('Fort');
    await block(api, 400);
    const before = (await stored((s) => s.read('saves'))).text;
    const store = await import('../../src/forge/geometryStore');
    const put = vi.spyOn(store, 'putGeometry').mockRejectedValue(new DOMException('The disk is full', 'QuotaExceededError'));
    pressMenubar(document, 'File', 'Save');
    await vi.waitFor(() => expect(document.querySelector('.fx-status-msg')?.textContent).toMatch(/Not saved/), { timeout: 3000 });
    await settle();
    expect((await stored((s) => s.read('saves'))).text).toBe(before);
    put.mockRestore();
    pressMenubar(document, 'File', 'Save');
    await vi.waitFor(async () => expect((await stored((s) => s.read('saves'))).text).not.toBe(before), { timeout: 3000 });
    expect(await geometryIds()).toContain(await namedIn('Fort'));
  }, 90_000);

  it('"Save this layout first?" when the edited geometry cannot be written: the layout stays open, and nothing is saved over the name', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);
    await block(api, -100);
    await saveAs('Fort');
    await block(api, 400);
    const made = await standing(api), before = (await stored((s) => s.read('saves'))).text;
    const store = await import('../../src/forge/geometryStore');
    vi.spyOn(store, 'putGeometry').mockRejectedValue(new DOMException('The disk is full', 'QuotaExceededError'));
    const press = (words: string): Promise<void> => vi.waitFor(() => {
      const b = [...document.querySelectorAll<HTMLButtonElement>('.fx-card button')].find((x) => x.textContent === words);
      expect(b, words).toBeDefined();
      b!.click();
    }, { timeout: 3000 });
    pressMenubar(document, 'File', 'Close');
    await press('Save first');
    const input = await vi.waitFor(() => {
      const i = document.querySelector<HTMLInputElement>('.fx-modal form.fx-card input');
      expect(i).not.toBeNull();
      return i!;
    }, { timeout: 3000 });
    input.value = 'Fort';
    input.closest('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(document.querySelector('.fx-status-msg')?.textContent).toMatch(/Not saved/), { timeout: 3000 });
    await settle();
    expect((await stored((s) => s.read('saves'))).text).toBe(before);
    expect(await standing(api)).toEqual(made);
  }, 90_000);

  it('an installed map\'s Save as, its name question left open while another tab lets the geometry go: the save has its geometry', async () => {
    const api = await mount({ asset: () => null, member: () => null, map: () => null, mapIndex: () => [],
      customMaps: () => [{ digest: 'abc123', name: 'Kit', layout: record('Kit'), packs: [], missing: [], importedAt: 1 }] } as unknown as ForgeContentSource);
    vi.stubGlobal('Blob', NodeBlob);
    pressNew(document);
    const sel = await vi.waitFor(() => {
      const s = document.querySelector<HTMLSelectElement>('.fx-card select[aria-label="New layout"]');
      expect(s).not.toBeNull();
      return s!;
    });
    sel.value = 'custom:abc123';
    sel.closest('.fx-card')!.querySelector<HTMLButtonElement>('button.fx-primary')!.click();
    await vi.waitFor(() => expect(api.read().layout?.name).toBe('Kit'), { timeout: 10_000 });
    expect(await api.execute('geometry.mode', { on: true, layer: 'geometry' }, api.read().revision)).toMatchObject({ ok: true });
    expect(await api.execute('geometry.create', { shape: 'block', from: [-100, -50], to: [100, 50], y: 0, height: 40 }, api.read().revision)).toMatchObject({ ok: true });
    pressMenubar(document, 'File', 'Save as…');
    const input = await vi.waitFor(() => {
      const i = document.querySelector<HTMLInputElement>('.fx-modal form.fx-card input');
      expect(i).not.toBeNull();
      return i!;
    }, { timeout: 3000 });
    await dropGeometry();
    input.value = 'Fort';
    input.closest('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    const saved = await vi.waitFor(async () => {
      const { text } = await stored((s) => s.read('saves'));
      const row = readSaveList({ get: () => text, set: () => undefined }).saves.find((s) => s.name === 'Fort');
      expect(row).toBeDefined();
      return row!;
    }, { timeout: 5000 });
    const [named] = JSON.stringify(saved).match(/geometry:[0-9a-f]{64}/) ?? [];
    expect(named).toBeDefined();
    expect(await geometryIds()).toEqual([named]);
  }, 90_000);
});

describe('the texts a sweep reads (`ForgeSaves.everyText`)', () => {
  const opened = async (): Promise<{ saves: ForgeSaves; store: SavesStore }> => {
    const store = new SavesStore(factory);
    const saves = new ForgeSaves(store, { get: () => null, set: () => undefined });
    expect((await saves.open()).state).toBe('ready');
    return { saves, store };
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  it('lists never written are read as empty, not as a failure', async () => {
    const { saves } = await opened();
    expect(await saves.everyText()).not.toBeNull();
    saves.close();
  });

  it('every list as the store holds it now, another tab\'s save since the open and a closing page\'s hand-off with them', async () => {
    const { saves } = await opened();
    await put('saves', savesText(['Theirs', geo('a')]));
    await stored(async (s) => { expect(s.putOnHide('autosave', JSON.stringify(record('Closing', geo('b'))), 0)).toBe(true); });
    const all = (await saves.everyText())!.join('\n');
    expect(all).toContain(geo('a'));
    expect(all).toContain(geo('b'));
    saves.close();
  });

  it('null when any list is not truly read: a malformed row, a cut-off text, storage that throws or aborts, a closed store', async () => {
    const { saves } = await opened();
    await putRaw('savesAside', 'current', { generation: 'x' });
    expect(await saves.everyText()).toBeNull();
    await putRaw('savesAside', 'current', { generation: 1, text: savesText(['Fort', geo('a')]).slice(0, 60) });
    expect(await saves.everyText()).toBeNull();
    await putRaw('savesAside', 'current', { generation: 1, text: '' });
    expect(await saves.everyText()).not.toBeNull();
    const proto = FakeDatabase.prototype as unknown as { transaction: (...a: unknown[]) => IDBTransaction };
    const real = proto.transaction;
    try {
      proto.transaction = () => { throw new DOMException('gone', 'InvalidStateError'); };
      expect(await saves.everyText()).toBeNull();
      proto.transaction = function (this: unknown, ...a: unknown[]) { const tx = real.apply(this, a); queueMicrotask(() => tx.abort()); return tx; };
      expect(await saves.everyText()).toBeNull();
    } finally { proto.transaction = real; }
    expect(await saves.everyText()).not.toBeNull();
    saves.close();
    expect(await saves.everyText()).toBeNull();
  });

  it('null when the older lists could not be moved in, and when there is no store', async () => {
    const full = new ForgeSaves(new SavesStore(factory), { get: (k) => (k === FORGE_SAVES_KEY ? savesText(['Fort', geo('a')]) : null), set: () => undefined });
    expect((await full.open()).state).toBe('unmigrated');
    expect(await full.everyText()).toBeNull();
    full.close();
    const none = new ForgeSaves(new SavesStore(null), { get: () => null, set: () => undefined });
    await none.open();
    expect(await none.everyText()).toBeNull();
  });
});

describe('a save made in another tab while a sweep runs (`geometryStore`)', () => {
  const store = () => import('../../src/forge/geometryStore');
  afterEach(() => { vi.unstubAllGlobals(); });

  it('kept before the save, so a sweep that read the lists before it leaves the geometry', async () => {
    await seedGeometry(geo('a'), geo('e'));
    const { keepGeometry, sweepGeometry } = await store();
    const texts = ['{}'];                                       // the lists as the first tab read them
    expect(await keepGeometry(geo('a'))).toBe(true);            // the second tab, about to name it in a save
    await sweepGeometry(texts, Date.now());
    expect(await geometryIds()).toEqual([geo('a')]);
  });

  it('swept before the save: `keepGeometry` answers false, so the save writes it again', async () => {
    await seedGeometry(geo('a'));
    const { keepGeometry, sweepGeometry } = await store();
    await sweepGeometry([], Date.now());
    expect(await keepGeometry(geo('a'))).toBe(false);
  });

  it('texts not read (null): nothing goes', async () => {
    await seedGeometry(geo('a'));
    const { sweepGeometry } = await store();
    expect(await sweepGeometry(null, Date.now())).toBe(0);
    expect(await geometryIds()).toEqual([geo('a')]);
  });

  it('a row that is no geometry (a later version\'s) stays, and so does the geometry its name holds', async () => {
    await seedGeometry(geo('a'), `pin:${geo('a')}`, geo('e'), 'pin:other');
    const { sweepGeometry } = await store();
    expect(await sweepGeometry([], Date.now())).toBe(1);
    expect(await geometryIds()).toEqual([geo('a'), `pin:${geo('a')}`, 'pin:other']);
  });

  it('a page held between the read and the delete: a geometry written after the read stays, however late the delete', async () => {
    const { putGeometry, sweepGeometry } = await store();
    const readAt = Date.now();
    const id = await putGeometry(new Uint8Array([4, 5, 6]));
    vi.spyOn(Date, 'now').mockImplementation(() => readAt + HOUR);
    expect(await sweepGeometry([], readAt)).toBe(0);
    expect(await geometryIds()).toEqual([id]);
    vi.restoreAllMocks();
  });

  it('a write the browser takes and then drops (a full disk) is refused, not believed', async () => {
    await seedGeometry(geo('a'));
    const { keepGeometry, putGeometry } = await store();
    const proto = FakeDatabase.prototype as unknown as { transaction: (...a: unknown[]) => IDBTransaction };
    const real = proto.transaction;
    proto.transaction = function (this: unknown, ...a: unknown[]) {
      const tx = real.apply(this, a), objectStore = tx.objectStore.bind(tx);
      tx.objectStore = (name) => {
        const s = objectStore(name), write = s.put.bind(s);
        s.put = (...x) => { const r = write(...x); r.addEventListener('success', () => tx.abort()); return r; };
        return s;
      };
      return tx;
    };
    try {
      await expect(putGeometry(new Uint8Array([4, 5, 6]))).rejects.toThrow();
      await expect(keepGeometry(geo('a'))).rejects.toThrow();
    } finally { proto.transaction = real; }
    // not remembered as written either
    expect(await keepGeometry(geo('b'))).toBe(false);
    expect(await geometryIds()).toEqual([geo('a')]);
  });
});
