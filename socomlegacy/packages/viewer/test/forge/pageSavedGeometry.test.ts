// @vitest-environment jsdom
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Camera, Scene } from 'three';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import type { EditMesh } from '../../src/forge/geometry/editMesh';
import { decodeGeometry, encodeGeometry, geometryRefusal, gzip } from '../../src/forge/geometry/geometryFile';
import { meshOfPolys } from '../../src/forge/geometry/hullGeometry';
import { box } from '../../src/forge/geometry/primitives';
import type { GeoObject, WorldGeometry } from '../../src/forge/geometry/world';
import { emptyLayout, type Layout } from '../../src/forge/layout';
import { recordOfLayout } from '../../src/forge/record';
import type { LoadedMap } from '../../src/loadMap';
import { FORGE_SAVES_KEY, saveNamed, writeSaves, type NamedSave } from '../../src/forge/saves';
import { SavesStore } from '../../src/forge/savesStore';
import { freshSavesDb, readStoredList, storedSaves } from './fakeSaves';

/**
 * LATER 3152, reader 3 on 5a13997c35 and the main controller's decisions (N1, N2, N3; product track, a browser
 * adaptation with no original): a player's SAVED geometry, as the live release kept it -- the asset in this browser's
 * geometry store, the layout naming it -- carried all the way to the editor on the mounted Forge.
 *  - What v0.4.45 could save opens IN THE EDITOR (`GeometryEditor.restoreSaved` takes it and answers true): a copy's
 *    name past 256 characters, more than 1,024 meshes, several collision objects (N1, N2).
 *  - What cannot be read is KEPT (N3): the page says the geometry could not be read and is kept, the asset is pinned,
 *    and after a GEOMETRY edit, its autosave (a new asset beside the old one), a sweep and a reload the old bytes are
 *    still there, bit for bit.
 *  - The player has a way back (P2, the main controller's decision): before the first geometry edit after a failed read
 *    the layout is saved as it was, still naming the old geometry, as "<name>, geometry kept <date>", and the page says
 *    that name.
 *  - A pin the store refuses is said plainly (P1): the page does not say "kept" of what it could not mark.
 * The page is mounted as `./pageFanMap.test.ts` mounts it (only the GPU and the disc I/O replaced).
 */
vi.mock('../../src/renderer', () => ({ createRenderer: async () => ({
  backend: 'webgl2', resize: () => undefined, presentation: () => 'native',
  render: (scene: Scene, camera: Camera) => { scene.updateMatrixWorld(); if (!camera.parent) camera.updateMatrixWorld(); },
  setPresentation: () => undefined, setClearColor: () => undefined,
}) }));
const archiveLoad = vi.hoisted(() => vi.fn<(stem: string) => Promise<LoadedMap>>());
const archiveEntries = vi.hoisted(() => [] as { stem: string; path: string; label: string; campaign: boolean }[]);
vi.mock('../../src/forge/archives', () => ({ Archives: class {
  onProgress = null;
  clips = async () => null;
  list = async () => ({ entries: archiveEntries, problems: [] });
  load = archiveLoad;
  census = async () => null;
  props = async () => null;
  scriptNames = async () => null;
  texture = async () => null;
  sourceRequest = () => ({ kind: 'http', baseUrl: '/maps' });
}, labelOf: (_entries: unknown, _stem: string, fallback: string) => fallback }));

/**
 * jsdom's Blob has no `stream()`, which every browser's has and the page's own gzip stands on (`geometryFile.ts` `gzip`:
 * `new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))`). Without it the page cannot keep an edited
 * geometry at all and says so ("The geometry edits could not be saved in this browser (... .stream is not a function):
 * the last saved ones stay") -- which is what the first run of the N3 test met (AWS, 2026-12-22, at 12c950c8a2): the
 * page was right and the test's browser was short of a piece. Given here as a browser gives it, read through jsdom's
 * own FileReader.
 */
function blobStream(this: Blob): ReadableStream<Uint8Array> {
  const blob = this;
  return new ReadableStream<Uint8Array>({ start(c) {
    const r = new FileReader();
    r.onload = () => { c.enqueue(new Uint8Array(r.result as ArrayBuffer)); c.close(); };
    r.onerror = () => c.error(r.error);
    r.readAsArrayBuffer(blob);
  } });
}
const RECT = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
const opts = { textureName: null, size: () => [32, 32] as [number, number], scaleTexel: 1 / 32 };
const boxAt = (i: number): EditMesh => box([i * 3, 0, 0], [1, 1, 1], opts);
const layoutOn = (geometry: string, name: string): Layout => ({ ...emptyLayout({ kind: 'map', archive: 'MP72' }), name, geometry });
async function discMap(stem: string): Promise<LoadedMap> {
  const { blankLibraryMap, floorMesh } = await import('../../src/forge/matchMap');
  return { ...blankLibraryMap(stem, 1000), path: `synthetic/${stem}`, name: stem, world: [floorMesh(1000)],
    props: [{ modelName: 'crate', parts: [floorMesh(4)], matrices: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), order: 0, alternate: false, facade: 0, lod: null, paths: ['world/crate'] }] } as unknown as LoadedMap;
}
/** A stored asset's plain bytes. */
const raw = (stored: Uint8Array): Uint8Array => new Uint8Array(gunzipSync(stored));
const held = (e: InstanceType<typeof import('../../src/forge/geometry/editor').GeometryEditor>): { geo: WorldGeometry; hull: WorldGeometry | null } => { const { geo, hull } = e.savedGeometry()!; return { geo, hull }; };
interface StoreRow { id: string; bytes?: ArrayBuffer; at: number }
const withStore = <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore, done: (v: T) => void) => void): Promise<T> => new Promise((resolve, reject) => {
  const open = indexedDB.open('s2u-forge-geometry');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const tx = db.transaction('geometry', mode);
    let out: T;
    run(tx.objectStore('geometry'), (v) => { out = v; });
    tx.oncomplete = () => { db.close(); resolve(out); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  };
});
const storeRows = (): Promise<StoreRow[]> => withStore<StoreRow[]>('readonly', (s, done) => { const all = s.getAll(); all.onsuccess = () => done(all.result as StoreRow[]); });
/** Every stored asset made old: past the sweep's grace. */
const ageStore = (): Promise<void> => withStore<void>('readwrite', (s, done) => { const all = s.getAll(); all.onsuccess = () => { for (const r of all.result as StoreRow[]) s.put({ ...r, at: 1 }); done(); }; });

describe('LATER 3152: a saved geometry on the mounted Forge', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    if (typeof Blob.prototype.stream !== 'function') Object.defineProperty(Blob.prototype, 'stream', { configurable: true, writable: true, value: blobStream });
    freshSavesDb();
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    archiveEntries.length = 0;
    archiveEntries.push({ stem: 'MP2', path: 'synthetic/MP2', label: 'Frostfire', campaign: false }, { stem: 'MP72', path: 'synthetic/MP72', label: 'Crossroads', campaign: false });
    archiveLoad.mockReset().mockImplementation((stem) => discMap(stem));
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); for (const e of Array.from(document.body.children)) e.remove(); vi.unstubAllGlobals(); });

  async function mounted() {
    const { mountForge } = await import('../../src/forge/page');
    const store = await import('../../src/forge/geometryStore');
    const { GeometryEditor } = await import('../../src/forge/geometry/editor');
    let api: ForgeAgentApi | null = null;
    await mountForge(document, { onAgentReady: (a) => { api = a; }, fanMap: { available: () => false, read: async () => undefined } });
    await vi.waitFor(() => expect(api).not.toBeNull());
    await vi.waitFor(() => expect(api!.status().map).toMatch(/^(blank:|MP)/));
    for (const e of document.querySelectorAll<HTMLElement>('.fx-viewport, .fx-input')) e.getBoundingClientRect = () => RECT;
    const log = (): string[] => {
      const list = document.querySelector('.fx-notify-log');
      if (list?.hasAttribute('hidden') !== false) document.querySelector<HTMLButtonElement>('.fx-log-btn')!.click();
      return [...document.querySelectorAll('.fx-notify-log__item')].map((li) => li.textContent ?? '');
    };
    /** A layout file as v0.4.45 wrote one: the record alone, naming a geometry this browser's store holds. */
    const openRecord = (layout: Layout, name: string): void => {
      const input = document.querySelector<HTMLInputElement>('.fx-group--base input[type="file"]')!;
      Object.defineProperty(input, 'files', { configurable: true, value: [new File([JSON.stringify(recordOfLayout(layout, layout.name ?? 'Layout'))], name, { type: 'application/json' })] });
      input.dispatchEvent(new Event('change'));
    };
    return { api: api!, store, log, openRecord, GeometryEditor };
  }

  it('N1, N2: a copy\'s name past 256 characters, more than 1,024 meshes and several collision objects reach the editor', async () => {
    const { api, store, log, openRecord, GeometryEditor } = await mounted();
    const restore = vi.spyOn(GeometryEditor.prototype, 'restoreSaved');
    const objects = Array.from({ length: 1100 }, (_, i): GeoObject => ({ id: `geo${i.toString(36)}`, name: i === 7 ? `Box${' copy'.repeat(80)}` : `Box ${i}`, kind: 'box', mesh: boxAt(i) }));
    // Faces deleted (each keeps its place in the file), and an object carrying a move of its own.
    objects[11]!.mesh.faces[1] = null; objects[11]!.mesh.faces[4] = null;
    objects[12] = { ...objects[12]!, moved: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 2, -3, 1] };
    const hulls = Array.from({ length: 5 }, (_, i): GeoObject => ({ id: `hull:geo${i.toString(36)}`, name: `Box ${i}`, kind: 'mesh', hullOf: `geo${i.toString(36)}`, manual: true,
      mesh: meshOfPolys([{ points: [[i * 3, 1, 0], [i * 3 + 1, 1, 0], [i * 3 + 1, 1, 1], [i * 3, 1, 1]], surface: [3, 19, 0, 0, 0] }]) }));
    const bytes = encodeGeometry({ geo: { objects, collision: null, ownerNodes: null }, hull: { objects: hulls, collision: null, ownerNodes: null }, lent: [] });
    const id = await store.putGeometry(bytes);
    openRecord(layoutOn(id, 'A busy map'), 'busy.json');
    await vi.waitFor(() => expect(api.read().layout!.name).toBe('A busy map'), { timeout: 120_000 });
    await vi.waitFor(() => expect(restore.mock.results.length).toBe(1), { timeout: 120_000 });
    expect(restore.mock.results[0]).toEqual({ type: 'return', value: true });
    const given = restore.mock.calls[0]![0];
    expect(given.geo.objects).toHaveLength(1100);
    expect(given.hull!.objects).toHaveLength(5);
    expect(given.geo.objects[7]!.name.length).toBeLessThanOrEqual(256);
    expect(log().filter((m) => /could not be read|not in this browser/.test(m))).toEqual([]);
    expect((await storeRows()).some((r) => r.id === `pin:${id}`)).toBe(false);   // a geometry that opened is not pinned
    // THE ROUND TRIP THROUGH THE EDITOR (the main controller's ruling: no name or count that v0.4.45 could save may ever
    // refuse a map -- run, not only read): what the editor now holds is saved as the page saves it, read, restored into
    // the editor again and saved again. The second save is the first, byte for byte.
    const editor = restore.mock.instances[0] as unknown as InstanceType<typeof GeometryEditor>;
    const held = editor.savedGeometry()!;
    expect(held).not.toBeNull();
    expect(geometryRefusal({ geo: held.geo, hull: held.hull, lent: [] })).toBeNull();
    const first = encodeGeometry({ geo: held.geo, hull: held.hull, lent: [] });
    const read = decodeGeometry(first);
    expect(read.geo.objects.map((o) => o.id)).toEqual(objects.map((o) => o.id));
    expect(read.geo.objects[7]!.name).toBe(`Box${' copy'.repeat(80)}`.slice(0, 256));
    expect(read.geo.objects[11]!.mesh.faces.map((f) => f === null)).toEqual([false, true, false, false, true, false]);
    expect(read.geo.objects[12]!.moved).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 2, -3, 1]);
    expect(read.hull!.objects.map((o) => [o.id, o.hullOf, o.manual])).toEqual(hulls.map((o) => [o.id, o.hullOf, true]));
    expect(editor.restoreSaved(read)).toBe(true);
    const again = editor.savedGeometry()!;
    const second = encodeGeometry({ geo: again.geo, hull: again.hull, lent: [] });
    expect(second.length).toBe(first.length);
    expect(Buffer.from(second).equals(Buffer.from(first))).toBe(true);
  }, 300_000);

  it('F1 of the release\'s area 22: a block pressed flat, its texture aligned to the face, then moved: saved, and opened again after a reload', async () => {
    let page = await mounted();
    const modeSet = vi.spyOn(page.GeometryEditor.prototype, 'agentSetMode');
    const run = async (op: string, input: object) => {
      const out = await page.api.execute(op as 'geometry.mode', input as never, page.api.read().revision);
      expect(out, JSON.stringify(out).slice(0, 400)).toMatchObject({ ok: true });
      return out as unknown as { data: { made?: string[] } };
    };
    await run('geometry.mode', { on: true });
    const editor = modeSet.mock.instances[0] as unknown as InstanceType<typeof page.GeometryEditor>;
    const id = (await run('geometry.create', { shape: 'block', from: [0, 0], to: [30, 30], height: 20 })).data.made![0]!;
    const heights = (): number[] => editor.agentMesh(id)!.verts.filter((_, i) => i % 3 === 1);
    const top = Math.max(...heights()), floor = Math.min(...heights());
    editor.agentSelect('point', [{ id, items: heights().flatMap((y, v) => (y === top ? [v] : [])) }]);
    editor.agentMove([0, floor - top, 0]);
    editor.agentSelect('object', [{ id, items: [] }]);
    editor.alignTexture('face');
    editor.agentMove([10, 0, 0]);
    const points = editor.agentMesh(id)!.verts;
    expect(new Set(heights())).toEqual(new Set([floor]));
    // The autosave: the geometry as it stands now, named by the layout.
    await vi.waitFor(async () => {
      const ref = (JSON.parse((await readStoredList('autosave')).text ?? '{}') as { geometry?: string }).geometry;
      const kept = ref ? raw((await page.store.getGeometry(ref))!) : null;
      expect(kept && Array.from(kept)).toEqual(Array.from(encodeGeometry({ ...held(editor), lent: [] })));
    }, { timeout: 30_000, interval: 200 });
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    for (const e of Array.from(document.body.children)) e.remove();
    vi.resetModules();
    page = await mounted();
    const restore = vi.spyOn(page.GeometryEditor.prototype, 'agentSetMode');
    await new Promise((r) => setTimeout(r, 1500));
    expect(page.log().filter((m) => /could not be read/.test(m))).toEqual([]);
    await run('geometry.mode', { on: true });
    const opened = restore.mock.instances[0] as unknown as InstanceType<typeof page.GeometryEditor>;
    expect(opened.agentMesh(id)!.verts).toEqual(points);
  }, 300_000);

  it('N3, P2: a stored geometry that cannot be read is said, pinned, set aside before the first geometry edit, and kept through its save, a sweep and a reload', async () => {
    let page = await mounted();
    const unreadable = new Uint8Array(4096).map((_, i) => (i * 31 + 7) & 0xff);   // no geometry file at all
    const id = await page.store.putGeometry(unreadable);
    page.openRecord(layoutOn(id, 'Kept'), 'kept.json');
    await vi.waitFor(() => expect(page.api.read().layout!.name).toBe('Kept'), { timeout: 60_000 });
    // Said, with the name the layout will be saved under before a geometry edit.
    const said = /geometry edits could not be read \(.*\): the map's own geometry is shown\. They are kept in this browser as they are; before the first geometry edit here this layout is saved as it is, as "(Kept, geometry kept \d{4}-\d{2}-\d{2})"/;
    await vi.waitFor(() => expect(page.log().some((m) => said.test(m))).toBe(true), { timeout: 30_000 });
    const asideName = page.log().map((m) => said.exec(m)?.[1]).find(Boolean)!;
    await vi.waitFor(async () => expect((await storeRows()).some((r) => r.id === `pin:${id}`)).toBe(true));
    expect((await storedSaves()).map((s) => s.name)).toEqual([]);   // nothing is saved until a geometry edit is made
    // A GEOMETRY edit (a block made), and its autosave: a new asset beside the old one, never over it.
    expect(await page.api.execute('geometry.mode', { on: true }, page.api.read().revision)).toMatchObject({ ok: true });
    // The create is checked to have CHANGED the geometry before anything is read off the autosave (the main controller,
    // 2026-12-22): an answer of ok says only that the operation ran.
    const made = await page.api.execute('geometry.create', { shape: 'block', from: [0, 0], to: [40, 20], height: 30 }, page.api.read().revision);
    expect(made, JSON.stringify(made).slice(0, 400)).toMatchObject({ ok: true, data: { changed: true } });
    const autosaved = async (): Promise<string | undefined> => (JSON.parse((await readStoredList('autosave')).text ?? '{}') as { geometry?: string }).geometry;
    /** A wait on the autosave that, when it fails, says what the page said (a save the browser refused is said there). */
    const autosaveWait = (check: (now: string | undefined) => void): Promise<void> => vi.waitFor(async () => check(await autosaved()), { timeout: 30_000 })
      .catch((e: unknown) => { throw new Error(`${e instanceof Error ? e.message : String(e)}\nThe page said: ${JSON.stringify(page.log())}`); });
    await autosaveWait((now) => { expect(now).toMatch(/^geometry:[0-9a-f]{64}$/); expect(now).not.toBe(id); });
    expect(page.log().some((m) => /could not be saved/.test(m))).toBe(false);
    const fresh = (await autosaved())!;
    expect((await storeRows()).map((r) => r.id).sort()).toEqual([id, fresh, `pin:${id}`].sort());
    expect(Array.from((await page.store.getGeometry(id))!)).toEqual(Array.from(unreadable));
    // The way back: the layout as it was, still naming the old geometry, among the saves under the name the page said.
    await vi.waitFor(async () => expect((await storedSaves()).map((s) => s.name)).toEqual([asideName]), { timeout: 20_000 });
    const aside = (await storedSaves())[0]!;
    expect((aside.record as { geometry?: string }).geometry).toBe(id);
    expect(page.log().some((m) => m.includes(`as "${asideName}"`) && /open it from your saves/.test(m))).toBe(true);
    // A second geometry edit saves no second copy.
    expect(await page.api.execute('geometry.create', { shape: 'block', from: [60, 0], to: [90, 20], height: 30 }, page.api.read().revision)).toMatchObject({ ok: true, data: { changed: true } });
    await autosaveWait((now) => { expect(now).toMatch(/^geometry:[0-9a-f]{64}$/); expect(now).not.toBe(fresh); expect(now).not.toBe(id); });
    const latest = (await autosaved())!;
    expect(await storedSaves()).toHaveLength(1);
    // A sweep long after the grace, told of the autosave alone (so no text names the old geometry): the asset the
    // autosave left behind goes, the autosave's own stays, and the old geometry stays by its pin, the same bytes.
    await ageStore();
    await page.store.sweepGeometry([(await readStoredList('autosave')).text ?? ''], Date.now());
    expect((await storeRows()).map((r) => r.id).sort()).toEqual([id, latest, `pin:${id}`].sort());
    expect(Array.from((await page.store.getGeometry(id))!)).toEqual(Array.from(unreadable));
    // A reload: the page mounted again on the same browser storage (its boot sweeps).
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    for (const e of Array.from(document.body.children)) e.remove();
    vi.resetModules();
    await ageStore();
    page = await mounted();
    await vi.waitFor(() => expect(page.api.read().layout!.name).toBe('Kept'), { timeout: 60_000 });
    await new Promise((r) => setTimeout(r, 1500));                   // past the boot's sweep
    const after = await storeRows();
    expect(after.some((r) => r.id === `pin:${id}`)).toBe(true);
    expect(Array.from(new Uint8Array(after.find((r) => r.id === id)!.bytes!))).toEqual(Array.from(unreadable));
    expect((await storedSaves()).map((s) => s.name)).toEqual([asideName]);
  }, 300_000);

  it('R4, N3: a restore that fails half-way leaves the editor on the base map\'s own geometry, and the stored copy untouched and pinned', async () => {
    const { api, store, log, openRecord, GeometryEditor } = await mounted();
    // The editor's redraw throws once it HOLDS the saved geometry (`restoreSaved` -> `restoreSnapshot`: the geometry set,
    // marked the person's, then redrawn): half-way, not before anything was taken.
    // The editor's own parts this test reads (private in the class, so named here; an intersection with the class is
    // `never`), and the editor kept in a holder: a `let` set inside the spies reads as null to the typecheck.
    type Inner = { redrawWorld(): void; authored: boolean; geo: { objects: { id: string }[] } | null; savedGeometry(): unknown };
    const proto = GeometryEditor.prototype as unknown as Inner;
    const realRedraw = proto.redrawWorld, realRestore = GeometryEditor.prototype.restoreSaved;
    const seen: { editor: Inner | null; thrown: number; held: string[] } = { editor: null, thrown: 0, held: [] };
    vi.spyOn(proto, 'redrawWorld').mockImplementation(function (this: Inner) {
      if (seen.editor === this && !seen.thrown && this.authored) { seen.thrown++; seen.held = (this.geo?.objects ?? []).map((o) => o.id); throw new Error('the redraw failed half-way'); }
      return realRedraw.call(this);
    });
    vi.spyOn(GeometryEditor.prototype, 'restoreSaved').mockImplementationOnce(function (this: InstanceType<typeof GeometryEditor>, saved) {
      seen.editor = this as unknown as Inner;
      return realRestore.call(this, saved);
    });
    const objects = Array.from({ length: 3 }, (_, i): GeoObject => ({ id: `geohalf${i}`, name: `Half ${i}`, kind: 'box', mesh: boxAt(i) }));
    const stored = await gzip(encodeGeometry({ geo: { objects, collision: null, ownerNodes: null }, hull: null, lent: [] }));
    const id = await store.putGeometry(stored);
    openRecord(layoutOn(id, 'Half-way'), 'half.json');
    await vi.waitFor(() => expect(api.read().layout!.name).toBe('Half-way'), { timeout: 60_000 });
    await vi.waitFor(() => expect(log().some((m) => /geometry edits could not be read \(the redraw failed half-way\): the map's own geometry is shown\. They are kept in this browser as they are/.test(m))).toBe(true), { timeout: 30_000 });
    expect(seen.thrown).toBe(1);
    expect(seen.held).toEqual(['geohalf0', 'geohalf1', 'geohalf2']);   // it did hold the saved geometry when it failed
    // What the editor is left holding: the base map's own geometry as read -- none of the saved objects, and no edits of
    // the person's to save (so nothing writes the half-read geometry out as theirs).
    const editor = seen.editor!;
    expect((editor.geo?.objects ?? []).map((o) => o.id).filter((x) => x.startsWith('geohalf'))).toEqual([]);
    expect(editor.geo).not.toBeNull();
    expect(editor.savedGeometry()).toBeNull();
    expect(editor.authored).toBe(false);
    // The stored copy: the same bytes, pinned; and the layout still names it.
    expect(Array.from((await store.getGeometry(id))!)).toEqual(Array.from(stored));
    await vi.waitFor(async () => expect((await storeRows()).map((r) => r.id).sort()).toEqual([id, `pin:${id}`].sort()));
    await vi.waitFor(async () => expect((JSON.parse((await readStoredList('autosave')).text ?? '{}') as { geometry?: string }).geometry).toBe(id), { timeout: 20_000 });
  }, 300_000);

  // The joined tree (the merge of #1190, agent/forge-geometry-sweep, into this branch; the main controller, 2026-12-22):
  // this branch carried the OLD clean-up until the merge, and one opening of the Forge with it let a named save's
  // geometry go. #1190's rules decide what may be deleted; this branch's pins hold what could not be read.
  it('the joined tree: opening the Forge keeps a named save\'s geometry and a pinned one, and lets go only what nothing names', async () => {
    const store = await import('../../src/forge/geometryStore');
    const bytesOf = (seed: number): Uint8Array => new Uint8Array(512).map((_, i) => (i * seed + 3) & 0xff);
    const named = await store.putGeometry(bytesOf(7)), pinned = await store.putGeometry(bytesOf(11)), loose = await store.putGeometry(bytesOf(13));
    expect(await store.pinGeometry(pinned)).toBe(true);
    // The named save, in a browser that HAS opened the Forge before (its lists moved into the store): the first run of
    // this test (AWS, smoopy-forge-green6 at a720cba290) wrote the list into a store never migrated, which the page
    // reads as "the older lists could not be moved in" -- and then, by #1190's rule, the clean-up rightly lets nothing
    // go (`ForgeSaves.everyText` answers null). The setup was at fault, not the clean-up; the check is as it was.
    const seed = new SavesStore(globalThis.indexedDB);
    await seed.open();
    try {
      expect(await seed.migrateFromLocal({ get: () => null, set: () => undefined })).not.toBe('refused');
      const kept = new Map<string, string>();
      const saves: NamedSave[] = saveNamed([], 'Named', recordOfLayout(layoutOn(named, 'Named'), 'Named')).saves;
      expect(writeSaves(saves, { get: (k) => kept.get(k) ?? null, set: (k, v) => { kept.set(k, v); } })).toBe(true);
      expect(await seed.write('saves', kept.get(FORGE_SAVES_KEY)!, (await seed.read('saves')).generation)).toBe('written');
    } finally { seed.close(); }
    await ageStore();                                                // every row long past the clean-up's grace
    const { api } = await mounted();                                 // the Forge opened, with this branch's fan map source
    expect(api.status().ready).toBe(true);
    // The clean-up ran: the geometry nothing names is gone ...
    await vi.waitFor(async () => expect((await storeRows()).map((r) => r.id)).not.toContain(loose), { timeout: 20_000 });
    // ... and the named save's is still there, the same bytes; so are the pinned one and its pin.
    expect((await storeRows()).map((r) => r.id).sort()).toEqual([named, pinned, `pin:${pinned}`].sort());
    expect(Array.from((await store.getGeometry(named))!)).toEqual(Array.from(bytesOf(7)));
    expect(Array.from((await store.getGeometry(pinned))!)).toEqual(Array.from(bytesOf(11)));
    expect((await storedSaves()).map((s) => [s.name, (s.record as { geometry?: string }).geometry])).toEqual([['Named', named]]);
  }, 300_000);

  it('P1: a pin the store refuses is said plainly, and the page does not call the geometry kept', async () => {
    vi.doMock('../../src/forge/geometryStore', async (original) => ({
      ...(await original<typeof import('../../src/forge/geometryStore')>()),
      pinGeometry: async () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); },
    }));
    try {
      const page = await mounted();
      const id = await page.store.putGeometry(new Uint8Array(2048).map((_, i) => (i * 13 + 5) & 0xff));
      page.openRecord(layoutOn(id, 'Full'), 'full.json');
      await vi.waitFor(() => expect(page.api.read().layout!.name).toBe('Full'), { timeout: 60_000 });
      await vi.waitFor(() => expect(page.log().some((m) => /geometry edits could not be read \(.*\): the map's own geometry is shown\. This browser refused to mark them to be kept \(.*quota.*\)/i.test(m))).toBe(true), { timeout: 30_000 });
      expect(page.log().some((m) => /They are kept in this browser as they are/.test(m))).toBe(false);
      expect((await storeRows()).some((r) => r.id.startsWith('pin:'))).toBe(false);
    } finally { vi.doUnmock('../../src/forge/geometryStore'); }
  }, 300_000);
});
