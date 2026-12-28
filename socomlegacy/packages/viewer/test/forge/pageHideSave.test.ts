// @vitest-environment jsdom
import { IDBDatabase as FakeDatabase } from 'fake-indexeddb';
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import { emptyLayout, type Layout } from '../../src/forge/layout';
import { BLANK_LIBRARY } from '../../src/forge/matchMap';
import { recordOfLayout } from '../../src/forge/record';
import { readForgeAuthoring } from '../../src/forge/rulesAuthoring';
import { FORGE_SAVES_KEY, readSaveList, saveNamed, writeSaves } from '../../src/forge/saves';
import type { LoadedMap } from '../../src/loadMap';
import { FORGE_LAYOUT_KEY } from '../../src/pageStore';
import { freshSavesDb, readStoredList } from './fakeSaves';
import { pressMenubar, pressNew, pressSaves } from './helpers/editor';

/**
 * R6 (the rendered pass's R3, the UI seat's ruling of 2026-10-25 17:44Z; a browser adaptation, no original): a save
 * started on `pagehide` is not lost. Since round 3 the autosave is IndexedDB's, written behind `savesOpen()` and the
 * store's queue, so the transaction did not exist yet when the document went away. With the database open, the page's
 * `pagehide` now issues the put synchronously on a fresh readwrite transaction and commits it (and, since #1083, in localStorage);
 * the next open of the forge takes it in by the store's compare-and-swap. The document's going away is modelled by
 * refusing every transaction asked for after the `pagehide` handler returns -- what a closed document can no longer do.
 */

vi.mock('../../src/renderer', () => ({ createRenderer: async () => ({
  backend: 'webgl2', resize: () => undefined, presentation: () => 'native', render: () => undefined,
  setPresentation: () => undefined, setClearColor: () => undefined,
}) }));
const archiveLoad = vi.hoisted(() => vi.fn<(stem: string) => Promise<LoadedMap>>());
const archiveEntries = vi.hoisted((): { stem: string; path: string; label: string; campaign: boolean }[] => []);
vi.mock('../../src/forge/archives', () => ({ Archives: class {
  onProgress = null;
  clips = async () => null;
  list = async () => ({ entries: [...archiveEntries], problems: [] });
  load = archiveLoad;
  census = async () => null;
  props = async () => null;
  scriptNames = async () => null;
  sourceRequest = () => ({ kind: 'http', baseUrl: '/maps' });
}, labelOf: (_entries: unknown, _stem: string, fallback: string) => fallback }));
/** The next open fails when its base, its pieces and its geometry are in, as an exception while it builds something would. */
const failing = vi.hoisted(() => ({ open: false, before: null as string | null }));
/** The open of the layout named `failing.before` fails with its base in and nothing else of it. */
vi.mock('../../src/forge/layout', async (original) => {
  const real = await original<typeof import('../../src/forge/layout')>();
  return { ...real, layoutIds: (l: Layout) => {
    if (failing.before !== null && l.name === failing.before) { failing.before = null; throw new Error('the open failed half in'); }
    return real.layoutIds(l);
  } };
});
vi.mock('../../src/forge/history', async (original) => {
  const real = await original<typeof import('../../src/forge/history')>();
  return { ...real, encodeHistoryStep: (...a: Parameters<typeof real.encodeHistoryStep>) => {
    if (failing.open) { failing.open = false; throw new Error('the open failed half in'); }
    return real.encodeHistoryStep(...a);
  } };
});

async function mount(): Promise<ForgeAgentApi> {
  const { mountForge } = await import('../../src/forge/page');
  let api!: ForgeAgentApi;
  await mountForge(document, { onAgentReady: (a) => { api = a; } });
  expect(api.read().ready).toBe(true);
  return api;
}
const storedName = async (): Promise<string | null> => {
  const { text } = await readStoredList('autosave');
  return text ? (JSON.parse(text) as { name?: string }).name ?? null : null;
};

/** The `pagehide` of a document that goes away: every transaction asked for once the handler has returned is refused. */
async function closeTheDocument(): Promise<void> {
  const proto = FakeDatabase.prototype as unknown as { transaction: (...a: unknown[]) => unknown };
  const real = proto.transaction;
  let gone = false;
  proto.transaction = function (this: unknown, ...a: unknown[]): unknown {
    if (gone) throw new DOMException('The document is gone', 'InvalidStateError');
    return real.apply(this, a);
  };
  try {
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    gone = true;                                                       // nothing the closed page asks from here reaches the store
    await new Promise((r) => setTimeout(r, 400));
  } finally { proto.transaction = real; }
}

describe('R6 (R3): an edit made just before pagehide is in the autosave after a reload', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    freshSavesDb();
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    archiveLoad.mockReset().mockRejectedValue(new Error('No disc supplied'));
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); vi.unstubAllGlobals(); });

  it('an edit 100 ms before pagehide survives the document going away, and the next open shows it', async () => {
    const api = await mount();
    // The page's own first autosave written, so the database is open and this page holds its generation.
    await vi.waitFor(async () => expect(await storedName()).not.toBeNull(), { timeout: 3000 });
    expect(await api.execute('layout.name', { name: 'Kept at the close' }, api.read().revision)).toMatchObject({ ok: true });
    await new Promise((r) => setTimeout(r, 100));                      // inside the edit's 300 ms write window
    await closeTheDocument();
    // The reload: a fresh forge on the same database.
    for (const e of Array.from(document.body.children)) e.remove();
    const again = await mount();
    expect(again.read().layout!.name).toBe('Kept at the close');
    expect(await storedName()).toBe('Kept at the close');
  }, 90_000);

  it("a write another tab made since this page last read is never overwritten by the close's put: the next open keeps it", async () => {
    const api = await mount();
    await vi.waitFor(async () => expect(await storedName()).not.toBeNull(), { timeout: 3000 });
    expect(await api.execute('layout.name', { name: 'From the closing tab' }, api.read().revision)).toMatchObject({ ok: true });
    // Another tab writes the autosave while this one still holds the generation it read (the store's compare-and-swap).
    const { SavesStore } = await import('../../src/forge/savesStore');
    const other = new SavesStore(globalThis.indexedDB);
    await other.open();
    const now = await other.read('autosave');
    const theirs = JSON.stringify({ ...(JSON.parse(now.text!) as Record<string, unknown>), name: 'From the other tab' });
    expect(await other.write('autosave', theirs, now.generation)).toBe('written');
    other.close();
    await closeTheDocument();
    for (const e of Array.from(document.body.children)) e.remove();
    const again = await mount();
    expect(again.read().layout!.name).toBe('From the other tab');
    expect(await storedName()).toBe('From the other tab');
  }, 90_000);

  /**
   * R7-5 (round 6's finding): the pagehide's own flushes -- an edit's and a camera move's -- are the page's writes, in
   * flight from the moment it asks them, before their wait for the store's open. Here the document goes away after the
   * first of them commits (the edit, without the camera): the hand-off (the edit and the camera) moved past only by that
   * write of its own is taken in at the next open, and nothing is said of another tab.
   */
  it('R7-5: an edit and a camera move, then pagehide: the first flush commits, the hand-off is still taken in, no other tab said', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    let clock = 0;
    const tick = (): void => { clock = Math.max(clock, performance.now()) + 100; for (const cb of frames.splice(0)) cb(clock); };
    const api = await mount();
    tick();
    await vi.waitFor(async () => expect(await storedName()).not.toBeNull(), { timeout: 3000 });
    const yawOf = (text: string | null): number => (JSON.parse(text ?? '{}') as { camera?: { yaw?: number } }).camera?.yaw ?? NaN;
    const before = yawOf((await readStoredList('autosave')).text);
    expect(await api.execute('layout.name', { name: 'Named at the close' }, api.read().revision)).toMatchObject({ ok: true });
    // the camera turned, its own 300 ms of stillness not yet seen
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft', key: 'ArrowLeft' }));
    tick();
    tick();
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowLeft', key: 'ArrowLeft' }));
    tick();
    // The document goes away once the first transaction asked after the handler (the edit's flush) is under way.
    const proto = FakeDatabase.prototype as unknown as { transaction: (...a: unknown[]) => unknown };
    const real = proto.transaction;
    let after = -1;
    proto.transaction = function (this: unknown, ...a: unknown[]): unknown {
      if (after >= 0 && ++after > 1) throw new DOMException('The document is gone', 'InvalidStateError');
      return real.apply(this, a);
    };
    try {
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
      after = 0;
      await new Promise((r) => setTimeout(r, 400));
    } finally { proto.transaction = real; }
    expect(after, 'the edit\'s flush asked its transaction after the handler').toBeGreaterThanOrEqual(1);
    for (const e of Array.from(document.body.children)) e.remove();
    const again = await mount();
    expect(again.read().layout!.name).toBe('Named at the close');
    const kept = (await readStoredList('autosave')).text;
    expect(yawOf(kept), 'the camera move of the hand-off').not.toBeCloseTo(before, 3);
    expect(document.querySelector('.fx-status-msg')?.textContent ?? '').not.toMatch(/another tab/i);
    expect([...document.querySelectorAll('.fx-notify-log li')].map((li) => li.textContent ?? '').join(' | ')).not.toMatch(/another tab/i);
  }, 90_000);

  /**
   * LATER 488 (LATER 457's review): a `pagehide` into the back/forward cache (`persisted`) puts the hand-off row and the
   * page lives on. Restored (`pageshow`, `persisted`), it goes on writing -- the hide's own flush commits, then a later
   * edit. The next open (another tab here; or this page's own after a discard that fires no second `pagehide`) must not
   * take that stale row in: before the fix it was dropped as "another tab saved" (the list moved past its `expected` by
   * more writes than its `own`), when every write since was this page's.
   */
  it('LATER 488: restored from the back/forward cache, the page writes on; the next open takes in no stale hand-off', async () => {
    const api = await mount();
    await vi.waitFor(async () => expect(await storedName()).not.toBeNull(), { timeout: 3000 });
    expect(await api.execute('layout.name', { name: 'Named before the hide' }, api.read().revision)).toMatchObject({ ok: true });
    await new Promise((r) => setTimeout(r, 100));                      // inside the edit's 300 ms write window
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));   // into the cache: the page lives on
    await vi.waitFor(async () => expect(await storedName()).toBe('Named before the hide'), { timeout: 3000 });
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));   // restored
    expect(await api.execute('layout.name', { name: 'Named after the restore' }, api.read().revision)).toMatchObject({ ok: true });
    await vi.waitFor(async () => expect(await storedName()).toBe('Named after the restore'), { timeout: 3000 });
    // The next open: another tab on the same database.
    const { ForgeSaves, SavesStore } = await import('../../src/forge/savesStore');
    const other = new ForgeSaves(new SavesStore(globalThis.indexedDB), { get: () => null, set: () => undefined });
    const opened = await other.open();
    expect(opened.state).toBe('ready');
    expect(opened.hidden, 'no hand-off of this page left to take in (dropped: "another tab saved")').toEqual({});
    expect((JSON.parse(other.text('autosave') ?? '{}') as { name?: string }).name).toBe('Named after the restore');
    other.close();
  }, 90_000);
});

/**
 * An open puts the base in first, then waits for the pieces' archives, then for the edited geometry. A page that goes away
 * in between must leave the autosave as it was: what stands in the scene then is not the layout.
 */
describe('a page closed while a layout is still opening leaves the autosave whole', () => {
  let release: (() => void)[] = [];
  const held = (): Promise<never> => new Promise((_, no) => { release.push(() => no(new Error('released'))); });
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    freshSavesDb();
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    release = [];
    archiveEntries.length = 0;
    archiveLoad.mockReset().mockRejectedValue(new Error('No disc supplied'));
  });
  afterEach(async () => {
    for (const r of release.splice(0)) r();
    await new Promise((r) => setTimeout(r, 50));
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const crate = { asset: 'MP2:crate', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 40, 0, 50, 1] };
  const work = (more: object = {}) => JSON.stringify(recordOfLayout({ ...emptyLayout({ kind: 'blank', library: BLANK_LIBRARY }), name: 'Kept work', ...more }, 'Kept work'));
  /** The autosave as the next open finds it: a closing page's hand-off taken in first, as `ForgeSaves.open` does. */
  const saved = async (): Promise<{ name?: string; pieces?: unknown[]; geometry?: string }> => {
    const { SavesStore } = await import('../../src/forge/savesStore');
    const store = new SavesStore(globalThis.indexedDB);
    await store.open();
    await store.settleHidden();
    const { text } = await store.read('autosave');
    store.close();
    return JSON.parse(text ?? '{}') as object;
  };
  const opening = async (): Promise<void> => {
    const { mountForge } = await import('../../src/forge/page');
    void mountForge(document, {}).catch(() => undefined);
  };

  it('while its pieces are awaited: the pieces are still in the autosave', async () => {
    localStorage.setItem(FORGE_LAYOUT_KEY, work({ pieces: [crate] }));
    archiveLoad.mockImplementation(held);
    await opening();
    await vi.waitFor(() => expect(archiveLoad).toHaveBeenCalled(), { timeout: 60_000 });
    expect((await saved()).pieces).toHaveLength(1);
    await closeTheDocument();
    expect(await saved()).toMatchObject({ name: 'Kept work', pieces: [expect.anything()] });
  }, 90_000);

  it('while its geometry is awaited: the geometry is still named', async () => {
    const geometry = `geometry:${'a'.repeat(64)}`;
    const store = await import('../../src/forge/geometryStore');
    const read = vi.spyOn(store, 'getGeometry').mockImplementation(held);
    localStorage.setItem(FORGE_LAYOUT_KEY, work({ geometry }));
    await opening();
    await vi.waitFor(() => expect(read).toHaveBeenCalled(), { timeout: 60_000 });
    await closeTheDocument();
    expect(await saved()).toMatchObject({ name: 'Kept work', geometry });
  }, 90_000);

  it('an edit made just before another layout is opened is kept, though the page closes before that one is in', async () => {
    const api = await mount();
    await vi.waitFor(async () => expect(await storedName()).not.toBeNull(), { timeout: 3000 });
    expect(await api.execute('layout.name', { name: 'Edited, then opened' }, api.read().revision)).toMatchObject({ ok: true });
    archiveLoad.mockReset().mockImplementation(held);
    const input = document.querySelector<HTMLInputElement>('input[type=file][accept=".json,application/json"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([work({ name: 'Opened', pieces: [crate] })], 'opened.json', { type: 'application/json' })] });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(archiveLoad).toHaveBeenCalled(), { timeout: 5000 });
    await closeTheDocument();
    expect((await saved()).name).toBe('Edited, then opened');
  }, 90_000);

  it('a file opened over unsaved work asks first: Cancel keeps the work, Don’t save opens the file; one that cannot be read asks nothing', async () => {
    const api = await mount();
    expect(await api.execute('zone.place', { id: 'gate', shape: 'cylinder', at: [0, 0, 0], radius: 5, height: 3 }, api.read().revision)).toMatchObject({ ok: true });
    const input = document.querySelector<HTMLInputElement>('input[type=file][accept=".json,application/json"]')!;
    const choose = (text: string): void => {
      Object.defineProperty(input, 'files', { configurable: true, value: [new File([text], 'opened.json', { type: 'application/json' })] });
      input.dispatchEvent(new Event('change'));
    };
    const button = (words: string): HTMLButtonElement | undefined => [...document.querySelectorAll<HTMLButtonElement>('.fx-card button')].find((b) => b.textContent === words);
    const zones = (): string[] => ((api.read().layout as { zones?: { id: string }[] }).zones ?? []).map((z) => z.id);
    choose('not a layout');
    await new Promise((r) => setTimeout(r, 200));
    expect(button('Don’t save')).toBeUndefined();
    choose(work({ name: 'Opened' }));
    await vi.waitFor(() => expect(button('Don’t save'), 'asked before the work goes').toBeDefined(), { timeout: 5000 });
    button('Cancel')!.click();
    await vi.waitFor(() => expect(button('Don’t save')).toBeUndefined());
    expect(zones()).toEqual(['gate']);
    choose(work({ name: 'Opened' }));
    await vi.waitFor(() => expect(button('Don’t save')).toBeDefined(), { timeout: 5000 });
    button('Don’t save')!.click();
    await vi.waitFor(() => expect(api.read().layout!.name).toBe('Opened'), { timeout: 5000 });
    expect(zones()).toEqual([]);
  }, 90_000);

  const openFile = (more: object): void => {
    const input = document.querySelector<HTMLInputElement>('input[type=file][accept=".json,application/json"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([work(more)], 'opened.json', { type: 'application/json' })] });
    input.dispatchEvent(new Event('change'));
  };
  const pressUndo = (): void => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', key: 'z', ctrlKey: true, bubbles: true })); };
  const said = (): string => document.querySelector('.fx-status-msg')?.textContent ?? '';
  /** The page with its first layout's name edited and kept, then another layout's open failed half in. */
  let firstName: string | null = null;                                  // the name an undo of the edit goes back to
  const failedOpen = async (half: object = {}): Promise<ForgeAgentApi> => {
    const api = await mount();
    await vi.waitFor(async () => expect(await storedName()).not.toBeNull(), { timeout: 3000 });
    firstName = await storedName();
    expect(await api.execute('layout.name', { name: 'Kept before' }, api.read().revision)).toMatchObject({ ok: true });
    await vi.waitFor(async () => expect(await storedName()).toBe('Kept before'), { timeout: 3000 });
    failing.open = true;
    openFile({ name: 'Half in', ...half });
    await vi.waitFor(() => expect(said()).toMatch(/failed half in/), { timeout: 5000 });
    return api;
  };

  it('an edit is still handed on when its own write is slow and the next layout\'s base is still loading', async () => {
    const api = await mount();
    await vi.waitFor(async () => expect(await storedName()).not.toBeNull(), { timeout: 3000 });
    const { ForgeSaves } = await import('../../src/forge/savesStore');
    vi.spyOn(ForgeSaves.prototype, 'write').mockImplementation(() => new Promise(() => undefined));   // never lands
    expect(await api.execute('layout.name', { name: 'Edited, then opened' }, api.read().revision)).toMatchObject({ ok: true });
    archiveLoad.mockReset().mockImplementation(held);
    openFile({ name: 'Opened', base: { kind: 'map', archive: 'MP2' } });
    await vi.waitFor(() => expect(archiveLoad).toHaveBeenCalled(), { timeout: 5000 });
    await closeTheDocument();
    expect((await saved()).name).toBe('Edited, then opened');
  }, 90_000);

  it('an open that fails half in leaves the autosave as it was, closed or not', async () => {
    await failedOpen();
    await new Promise((r) => setTimeout(r, 500));
    expect(await storedName()).toBe('Kept before');
    await closeTheDocument();
    expect((await saved()).name).toBe('Kept before');
  }, 90_000);

  it('after an open that failed half in, an edit of the geometry alone is kept', async () => {
    const api = await failedOpen();
    vi.stubGlobal('Blob', NodeBlob);                                   // jsdom's has no `stream`, which the geometry's gzip reads
    expect(await api.execute('geometry.mode', { on: true, layer: 'geometry' }, api.read().revision)).toMatchObject({ ok: true });
    expect(await api.execute('geometry.create', { shape: 'block', from: [-100, -50], to: [100, 50], y: 0, height: 40 }, api.read().revision)).toMatchObject({ ok: true });
    await new Promise((r) => setTimeout(r, 1000));
    await closeTheDocument();
    expect((await saved()).geometry).toMatch(/^geometry:[0-9a-f]{64}$/);
  }, 90_000);

  it('back from a lobby, the player\'s own layout still loading: the host\'s is never the autosave, closed or not', async () => {
    const { blankLibraryMap } = await import('../../src/forge/matchMap');
    for (const stem of ['MP1', 'MP2']) archiveEntries.push({ stem, path: `synthetic/${stem}`, label: stem, campaign: false });
    archiveLoad.mockReset().mockImplementation((stem) => (stem === 'MP1' ? Promise.resolve(blankLibraryMap(stem, 1000)) : held()));
    localStorage.setItem(FORGE_LAYOUT_KEY, work({ name: 'Mine', base: { kind: 'blank', library: 'MP2' } }));
    history.replaceState(null, '', '/forge?lobby=L1');
    const answer = (status: number, body: unknown): Response => ({ status, ok: status === 200, json: async () => body }) as unknown as Response;
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string }) => (/\/L1$/.test(url)
      ? answer(200, { id: 'L1', name: 'Theirs', state: {}, layout: { ...emptyLayout({ kind: 'blank', library: 'MP1' }), name: 'The host\'s' } })
      : answer(init?.method === 'POST' ? 403 : 404, {})));                    // no guest pass: the join ends with the host's layout open
    const { mountForge } = await import('../../src/forge/page');
    void mountForge(document);                                                // held at the card that says the join stopped
    await vi.waitFor(() => expect(document.querySelector('.fx-card')?.textContent ?? '').toMatch(/No guest pass for this lobby/), { timeout: 10_000 });
    await new Promise((r) => setTimeout(r, 800));                             // past the 300 ms write, the own layout's library still loading
    expect(await storedName()).toBe('Mine');
    await closeTheDocument();
    expect((await saved()).name).toBe('Mine');
  }, 90_000);

  it('a file whose open fails half in while the page is still starting: the stored autosave stays, closed or not', async () => {
    localStorage.setItem(FORGE_LAYOUT_KEY, work({ name: 'Mine' }));
    history.replaceState(null, '', '/forge');
    const { ForgeSaves } = await import('../../src/forge/savesStore');
    const real = ForgeSaves.prototype.open;
    let let_go!: () => void, asked = false;
    const gate = new Promise<void>((r) => { let_go = r; });
    vi.spyOn(ForgeSaves.prototype, 'open').mockImplementation(async function (this: InstanceType<typeof ForgeSaves>, ...a: Parameters<typeof real>) { asked = true; await gate; return real.apply(this, a); } as typeof real);
    const { mountForge } = await import('../../src/forge/page');
    const mounted = mountForge(document);
    await vi.waitFor(() => expect(asked).toBe(true), { timeout: 5000 });
    failing.open = true;
    openFile({ name: 'Half in' });
    await vi.waitFor(() => expect(said()).toMatch(/failed half in/), { timeout: 5000 });
    let_go();
    await mounted;
    await new Promise((r) => setTimeout(r, 500));
    expect(await storedName()).toBe('Mine');
    await closeTheDocument();
    expect((await saved()).name).toBe('Mine');
  }, 90_000);

  it('after an open that failed half in, an edit that is not of the geometry names none of the last layout\'s, and the undos put that geometry back', async () => {
    const api = await mount();
    vi.stubGlobal('Blob', NodeBlob);                                   // jsdom's has no `stream`, which the geometry's gzip reads
    const run = async (op: string, args: Record<string, unknown>): Promise<void> => { expect(await api.execute(op, args, api.read().revision), op).toMatchObject({ ok: true }); };
    const standing = async (): Promise<number> => {
      await run('geometry.mode', { on: true, layer: 'geometry' });
      return ((await api.execute('geometry.read', {}, api.read().revision)) as unknown as { data: { objects: unknown[] } }).data.objects.length;
    };
    const plain = await standing();
    await run('geometry.create', { shape: 'block', from: [-100, -50], to: [100, 50], y: 0, height: 40 });
    await vi.waitFor(async () => expect((await saved()).geometry).toMatch(/^geometry:[0-9a-f]{64}$/), { timeout: 5000 });
    const { geometry } = await saved(), made = await standing();
    expect(made).toBeGreaterThan(plain);
    failing.open = true;
    openFile({ name: 'Half in' });
    const drop = (): HTMLButtonElement | undefined => [...document.querySelectorAll<HTMLButtonElement>('.fx-card button')].find((b) => b.textContent === 'Don’t save');
    await vi.waitFor(() => expect(drop()).toBeDefined(), { timeout: 5000 });
    drop()!.click();
    await vi.waitFor(() => expect(said()).toMatch(/failed half in/), { timeout: 5000 });
    expect(await saved()).toMatchObject({ geometry });
    await run('layout.name', { name: 'Edited half in' });
    await vi.waitFor(async () => expect(await storedName()).toBe('Edited half in'), { timeout: 5000 });
    expect((await saved()).geometry, 'the last layout\'s').toBeUndefined();
    pressUndo();                                                       // the name: the layout as it opened half in
    await vi.waitFor(() => expect(api.read().layout!.name).toBe('Half in'), { timeout: 5000 });
    pressUndo();                                                       // the failed open: the last layout, whole
    await vi.waitFor(async () => expect(await saved()).toMatchObject({ geometry }), { timeout: 5000 });
    expect(await standing()).toBe(made);
  }, 90_000);

  /** A good save called Fort, then a file called Fort whose open fails half in. */
  const halfFort = async (more: object = {}) => {
    const good = recordOfLayout({ ...emptyLayout({ kind: 'blank', library: BLANK_LIBRARY }), name: 'Fort', zones: [{ id: 'good', shape: 'cylinder', at: [0, 0, 0], radius: 5, height: 3 }] } as unknown as Layout, 'Fort');
    const put = new Map<string, string>();
    writeSaves(saveNamed([], 'Fort', good, 1, 'id-fort').saves, { get: (k) => put.get(k) ?? null, set: (k, v) => { put.set(k, v); } });
    localStorage.setItem(FORGE_SAVES_KEY, put.get(FORGE_SAVES_KEY)!);
    const saves = async (): Promise<Record<string, string>> => {
      const { text } = await readStoredList('saves');
      return Object.fromEntries(readSaveList({ get: () => text, set: () => undefined }).saves.map((n) => [n.name, JSON.stringify(n)]));
    };
    const api = await failedOpen({ name: 'Fort', spawns: [{ team: 'A', p: [0, 0, 0], yaw: 0 }], ...more });
    const before = (await saves())['Fort'];
    expect(before).toContain('good');
    const card = (): HTMLElement | null => document.querySelector<HTMLElement>('.fx-modal form.fx-card');
    /** The name question answered, once it says why it asks for another. */
    const answer = async (name: string): Promise<void> => {
      await vi.waitFor(() => expect(card()?.textContent ?? '').toMatch(/did not finish opening/), { timeout: 5000 });
      const asked = card()!, field = asked.querySelector('input')!;
      field.value = name;
      asked.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await vi.waitFor(() => expect(card()).not.toBe(asked), { timeout: 5000 });
    };
    return { api, saves, before, answer };
  };

  it('a layout that opened half in, "Save first" over it: another name is asked, and why; the good save of its name is never written over', async () => {
    const { api, saves, before, answer } = await halfFort();
    openFile({ name: 'Next' });
    const save = (): HTMLButtonElement | undefined => [...document.querySelectorAll<HTMLButtonElement>('.fx-card button')].find((b) => /^Save/.test(b.textContent ?? ''));
    await vi.waitFor(() => expect(save()).toBeDefined(), { timeout: 5000 });
    save()!.click();
    await answer('Fort');                                              // the good save's own name: asked again
    expect((await saves())['Fort']).toBe(before);
    await answer('Fort, half');
    await vi.waitFor(() => expect(api.read().layout).toMatchObject({ name: 'Next' }), { timeout: 5000 });
    expect(Object.keys(await saves()).sort()).toEqual(['Fort', 'Fort, half']);
    expect((await saves())['Fort']).toBe(before);
  }, 90_000);

  it('a layout that failed before its pieces went in, still under the last one\'s name: File > New\'s "Save first" and a save opened do not write over that one\'s save', async () => {
    const api = await mount();
    await vi.waitFor(async () => expect(await storedName()).not.toBeNull(), { timeout: 3000 });
    const run = async (op: string, args: Record<string, unknown>): Promise<void> => { expect(await api.execute(op, args, api.read().revision), op).toMatchObject({ ok: true }); };
    await run('layout.name', { name: 'Mine' });
    await run('spawn.place', { team: 'A', at: [0, 0, 0], yaw: 0 });
    await run('zone.place', { id: 'gate', shape: 'cylinder', at: [0, 0, 0], radius: 5, height: 3 });
    await run('saves.save', { name: 'Mine' });
    const saved = async (): Promise<string> => (await readStoredList('saves')).text ?? '';
    const before = await saved();
    failing.before = 'Never in';
    openFile({ name: 'Never in', base: { kind: 'blank', library: BLANK_LIBRARY } });
    await vi.waitFor(() => expect(said()).toMatch(/failed half in/), { timeout: 5000 });
    await run('zone.place', { id: 'after', shape: 'cylinder', at: [0, 0, 0], radius: 9, height: 3 });
    const press = (words: RegExp): void => { [...document.querySelectorAll<HTMLButtonElement>('.fx-card button')].find((b) => words.test(b.textContent ?? ''))!.click(); };
    const why = (): Promise<void> => vi.waitFor(() => expect(document.querySelector('.fx-modal form.fx-card')?.textContent ?? '').toMatch(/did not finish opening/), { timeout: 5000 });
    pressNew(document);
    await vi.waitFor(() => expect(document.querySelector('.fx-card select[aria-label="New layout"]')).not.toBeNull());
    document.querySelector<HTMLSelectElement>('.fx-card select[aria-label="New layout"]')!.closest('.fx-card')!.querySelector<HTMLButtonElement>('button.fx-primary')!.click();
    await vi.waitFor(() => press(/^Save first$/), { timeout: 5000 });
    await why();
    expect(document.querySelector<HTMLInputElement>('.fx-modal form.fx-card input')!.value, 'no name filled in').toBe('');
    press(/^Cancel$/);
    pressSaves(document);
    await vi.waitFor(() => press(/^Open$/), { timeout: 5000 });
    await vi.waitFor(() => press(/^Save first$/), { timeout: 5000 });
    await why();
    press(/^Cancel$/);
    expect(await saved()).toBe(before);
  }, 90_000);

  it('a layout that opened half in, File > Save and the agent\'s save: neither writes over the good save; saved under another name, it saves there again', async () => {
    const { api, saves, before, answer } = await halfFort();
    expect(await api.execute('saves.save', { name: 'Fort' }, api.read().revision)).toMatchObject({ ok: false, code: 'SAVE_REFUSED', message: expect.stringMatching(/did not finish opening/) });
    pressMenubar(document, 'File', 'Save');
    await answer('Fort, half');
    await vi.waitFor(async () => expect(Object.keys(await saves()).sort()).toEqual(['Fort', 'Fort, half']), { timeout: 5000 });
    const half = (await saves())['Fort, half'];
    expect(await api.execute('zone.place', { id: 'more', shape: 'cylinder', at: [0, 0, 0], radius: 5, height: 3 }, api.read().revision)).toMatchObject({ ok: true });
    pressMenubar(document, 'File', 'Save');
    await vi.waitFor(async () => expect((await saves())['Fort, half']).not.toBe(half), { timeout: 5000 });
    expect((await saves())['Fort']).toBe(before);
  }, 90_000);

  const zone = (id: string): Record<string, unknown> => ({ id, shape: 'cylinder', at: [0, 0, 0], radius: 5, height: 3 });
  it.each([
    ['two edits, one undone', ['zone', 'zone', 'undo']],
    ['one edit, undone and made again', ['zone', 'undo', 'redo']],
    ['an edit to its geometry between two others, two undone', ['zone', 'block', 'zone', 'undo', 'undo']],
  ] as const)('a layout that opened half in, %s: it is still the half-open one, refused over the good save', async (_how, steps) => {
    const { api, saves, before, answer } = await halfFort();
    let n = 0;
    for (const step of steps) {
      const [op, args] = step === 'zone' ? ['zone.place', zone(`z${n++}`)] : step === 'block' ? ['geometry.create', { shape: 'block', from: [-100, -50], to: [100, 50], y: 0, height: 40 }] : [step, {}];
      if (step === 'block') expect(await api.execute('geometry.mode', { on: true, layer: 'geometry' }, api.read().revision)).toMatchObject({ ok: true });
      expect(await api.execute(op as string, args as Record<string, unknown>, api.read().revision), step).toMatchObject({ ok: true });
    }
    expect(api.read().layout!.name).toBe('Fort');
    expect(await api.execute('saves.save', { name: 'Fort' }, api.read().revision)).toMatchObject({ ok: false, code: 'SAVE_REFUSED' });
    pressMenubar(document, 'File', 'Save');
    await answer('Fort, half');
    await vi.waitFor(async () => expect(Object.keys(await saves()).sort()).toEqual(['Fort', 'Fort, half']), { timeout: 5000 });
    expect((await saves())['Fort']).toBe(before);
  }, 90_000);

  it('a layout that opened half in, saved under another name and the name undone: the good save is still not written over', async () => {
    const { api, saves, before, answer } = await halfFort();
    expect(await api.execute('zone.place', zone('z'), api.read().revision)).toMatchObject({ ok: true });
    pressMenubar(document, 'File', 'Save');
    await answer('Fort, half');
    await vi.waitFor(async () => expect(Object.keys(await saves()).sort()).toEqual(['Fort', 'Fort, half']), { timeout: 5000 });
    pressUndo();
    await vi.waitFor(() => expect(api.read().layout!.name).toBe('Fort'), { timeout: 5000 });
    pressMenubar(document, 'File', 'Save');
    await answer('Fort, third');
    await vi.waitFor(async () => expect(Object.keys(await saves())).toContain('Fort, third'), { timeout: 5000 });
    expect((await saves())['Fort']).toBe(before);
  }, 90_000);

  it('a layout that opened half in, the agent: another base keeps the refusal', async () => {
    const { blankLibraryMap } = await import('../../src/forge/matchMap');
    archiveEntries.push({ stem: 'MP2', path: 'synthetic/MP2', label: 'MP2', campaign: false });
    archiveLoad.mockReset().mockImplementation((stem) => Promise.resolve(blankLibraryMap(stem, 1000)));
    const { api, saves, before } = await halfFort();
    const save = (name: string) => api.execute('saves.save', { name }, api.read().revision);
    expect(await api.execute('layout.base', { base: { kind: 'blank', library: 'MP2' } }, api.read().revision)).toMatchObject({ ok: true });
    expect(await save('Fort')).toMatchObject({ ok: false, code: 'SAVE_REFUSED' });
    expect((await saves())['Fort']).toBe(before);
  }, 90_000);

  it('a layout that opened half in, the agent: its own new name is saved twice', async () => {
    const { api } = await halfFort();
    for (let i = 0; i < 2; i++) expect(await api.execute('saves.save', { name: 'Fort, half' }, api.read().revision)).toMatchObject({ ok: true });
  }, 90_000);

  /** The same layout opened once more, and once more only half in ("Don't save" where it is asked). */
  const failsAgain = async (more: object): Promise<void> => {
    failing.open = true;
    openFile(more);
    await vi.waitFor(() => {
      [...document.querySelectorAll<HTMLButtonElement>('.fx-card button')].find((b) => b.textContent === 'Don’t save')?.click();
      expect(failing.open).toBe(false);
    }, { timeout: 5000 });
    await new Promise((res) => setTimeout(res, 200));
  };
  const settled = (): Promise<void> => new Promise((res) => setTimeout(res, 800));   // past the autosave's 300 ms and a restore

  it('a layout that opened half in twice, one undo: still a half-open one, refused by File > Save and by the agent; the autosave holds the last whole layout', async () => {
    const { api, saves, before, answer } = await halfFort();
    await failsAgain({ name: 'Fort', spawns: [{ team: 'A', p: [0, 0, 0], yaw: 0 }] });
    expect(await storedName()).toBe('Kept before');
    pressUndo();
    await settled();
    expect(api.read().layout!.name).toBe('Fort');
    expect(await storedName(), 'no edit made').toBe('Kept before');
    expect(await api.execute('saves.save', { name: 'Fort' }, api.read().revision)).toMatchObject({ ok: false, code: 'SAVE_REFUSED' });
    pressMenubar(document, 'File', 'Save');
    await answer('Fort, half');
    await vi.waitFor(async () => expect(Object.keys(await saves()).sort()).toEqual(['Fort', 'Fort, half']), { timeout: 5000 });
    expect((await saves())['Fort']).toBe(before);
    pressUndo();
    await vi.waitFor(() => expect(api.read().layout!.name).toBe('Fort'), { timeout: 5000 });   // the name given by the save
    pressUndo();
    await vi.waitFor(() => expect(api.read().layout!.name).toBe('Kept before'), { timeout: 5000 });
  }, 90_000);

  it('a layout that failed twice before its pieces went in, one undo: the empty one does not replace the last layout\'s save', async () => {
    const api = await mount();
    await vi.waitFor(async () => expect(await storedName()).not.toBeNull(), { timeout: 3000 });
    const run = async (op: string, args: Record<string, unknown>): Promise<void> => { expect(await api.execute(op, args, api.read().revision), op).toMatchObject({ ok: true }); };
    await run('layout.name', { name: 'Mine' });
    await run('zone.place', zone('gate'));
    await run('saves.save', { name: 'Mine' });
    const before = (await readStoredList('saves')).text;
    for (let i = 0; i < 2; i++) {
      failing.before = 'Never in';
      openFile({ name: 'Never in', base: { kind: 'blank', library: BLANK_LIBRARY } });
      await vi.waitFor(() => {
        [...document.querySelectorAll<HTMLButtonElement>('.fx-card button')].find((b) => b.textContent === 'Don’t save')?.click();
        expect(failing.before).toBeNull();
      }, { timeout: 5000 });
      await settled();
    }
    pressUndo();
    await settled();
    expect(await api.execute('saves.save', { name: 'Mine' }, api.read().revision)).toMatchObject({ ok: false, code: 'SAVE_REFUSED' });
    expect((await readStoredList('saves')).text).toBe(before);
  }, 90_000);

  it.each([['the page', false], ['the agent', true]])('a layout that opened half in, undone and redone by %s: the autosave holds the last whole layout until an edit', async (_who, agent) => {
    const { api } = await halfFort();
    const step = async (op: 'undo' | 'redo'): Promise<void> => {
      if (agent) expect(await api.execute(op, {}, api.read().revision)).toMatchObject({ ok: true });
      else window.dispatchEvent(new KeyboardEvent('keydown', { code: op === 'undo' ? 'KeyZ' : 'KeyY', key: op === 'undo' ? 'z' : 'y', ctrlKey: true, bubbles: true }));
      await settled();
    };
    await step('undo');
    expect(api.read().layout!.name).toBe('Kept before');
    await step('redo');
    expect(api.read().layout!.name).toBe('Fort');
    expect(await storedName()).toBe('Kept before');
    expect(await api.execute('zone.place', zone('mine'), api.read().revision)).toMatchObject({ ok: true });
    await vi.waitFor(async () => expect(await storedName(), 'an edit is kept').toBe('Fort'), { timeout: 5000 });
  }, 90_000);

  it('a layout that opened half in, an undo whose map does not load, two edits, one undone: still refused over the good save', async () => {
    const { blankLibraryMap } = await import('../../src/forge/matchMap');
    for (const stem of ['MP1', 'MP2']) archiveEntries.push({ stem, path: `synthetic/${stem}`, label: stem, campaign: false });
    archiveLoad.mockReset().mockImplementation((stem) => Promise.resolve(blankLibraryMap(stem, 1000)));
    localStorage.setItem(FORGE_LAYOUT_KEY, work({ base: { kind: 'blank', library: 'MP2' } }));
    history.replaceState(null, '', '/forge');
    const { api, saves, before } = await halfFort({ base: { kind: 'blank', library: 'MP1' } });
    archiveLoad.mockReset().mockRejectedValue(new Error('the last map did not load'));
    pressUndo();
    await vi.waitFor(() => expect(said()).toMatch(/did not load/), { timeout: 5000 });
    await settled();
    expect(api.read().layout!.name).toBe('Fort');
    for (const id of ['one', 'two']) expect(await api.execute('zone.place', zone(id), api.read().revision)).toMatchObject({ ok: true });
    pressUndo();
    await settled();
    expect(await api.execute('saves.save', { name: 'Fort' }, api.read().revision)).toMatchObject({ ok: false, code: 'SAVE_REFUSED' });
    expect((await saves())['Fort']).toBe(before);
  }, 90_000);

  /** The page closed and opened again on the same browser. */
  const reload = async (): Promise<ForgeAgentApi> => {
    await closeTheDocument();
    for (const e of Array.from(document.body.children)) e.remove();
    return mount();
  };

  it('a layout that opened half in, one edit, the page loaded again: another name is asked; once saved under one, Save writes it unasked after the next load', async () => {
    const { api, saves, before, answer } = await halfFort();
    expect(await api.execute('zone.place', zone('mine'), api.read().revision)).toMatchObject({ ok: true });
    await vi.waitFor(async () => expect(await storedName()).toBe('Fort'), { timeout: 5000 });
    const again = await reload();
    expect(again.read().layout!.name).toBe('Fort');
    expect(await again.execute('saves.save', { name: 'Fort' }, again.read().revision)).toMatchObject({ ok: false, code: 'SAVE_REFUSED' });
    const text = (await readStoredList('autosave')).text!;
    expect(readForgeAuthoring(text, 'x'), 'read by a page that knows no mark').toEqual(readForgeAuthoring(text.trimEnd(), 'x'));
    pressMenubar(document, 'File', 'Save');
    await answer('Fort, half');
    await vi.waitFor(async () => expect(await storedName()).toBe('Fort, half'), { timeout: 5000 });
    await settled();
    const third = await reload();
    expect(await third.execute('zone.place', zone('more'), third.read().revision)).toMatchObject({ ok: true });
    const half = (await saves())['Fort, half'];
    pressMenubar(document, 'File', 'Save');
    await vi.waitFor(async () => expect((await saves())['Fort, half']).not.toBe(half), { timeout: 5000 });
    expect((await saves())['Fort']).toBe(before);
  }, 90_000);

  it('a layout that opened half in, edited and closed at once, IndexedDB dropping the close: the row in localStorage opens it, and another name is still asked', async () => {
    const { api, saves, before } = await halfFort();
    const { SavesStore } = await import('../../src/forge/savesStore');
    const put = vi.spyOn(SavesStore.prototype, 'putOnHide').mockReturnValue(true);
    expect(await api.execute('zone.place', zone('mine'), api.read().revision)).toMatchObject({ ok: true });
    await closeTheDocument();                                          // inside the edit's 300 ms: only the close's row has it
    put.mockRestore();
    expect(await storedName()).toBe('Kept before');
    expect(localStorage.getItem('s2u-forge-layout-on-hide')).toContain('mine');
    for (const e of Array.from(document.body.children)) e.remove();
    const again = await mount();
    expect(again.read().layout).toMatchObject({ name: 'Fort', zones: [{ id: 'mine' }] });
    expect(await again.execute('saves.save', { name: 'Fort' }, again.read().revision)).toMatchObject({ ok: false, code: 'SAVE_REFUSED' });
    expect((await saves())['Fort']).toBe(before);
  }, 90_000);

  it('an autosave from before the mark opens as it did: Save writes its own name unasked', async () => {
    const good = recordOfLayout({ ...emptyLayout({ kind: 'blank', library: BLANK_LIBRARY }), name: 'Fort' } as unknown as Layout, 'Fort');
    const put = new Map<string, string>();
    writeSaves(saveNamed([], 'Fort', good, 1, 'id-fort').saves, { get: (k) => put.get(k) ?? null, set: (k, v) => { put.set(k, v); } });
    localStorage.setItem(FORGE_SAVES_KEY, put.get(FORGE_SAVES_KEY)!);
    localStorage.setItem(FORGE_LAYOUT_KEY, work({ name: 'Fort' }));
    history.replaceState(null, '', '/forge');
    const api = await mount();
    expect(api.read().layout!.name).toBe('Fort');
    const before = (await readStoredList('saves')).text;
    expect(await api.execute('zone.place', zone('mine'), api.read().revision)).toMatchObject({ ok: true });
    pressMenubar(document, 'File', 'Save');
    await vi.waitFor(async () => expect((await readStoredList('saves')).text).not.toBe(before), { timeout: 5000 });
  }, 90_000);

  it('a half-open layout\'s own save, a whole layout saved over it since: refused like any other', async () => {
    const { api } = await halfFort();
    const run = (op: string, args: Record<string, unknown>) => api.execute(op, args, api.read().revision);
    expect(await run('saves.save', { name: 'Fort, half' })).toMatchObject({ ok: true });
    await new Promise((res) => setTimeout(res, 20));                    // another time of saving
    expect(await run('undo', {})).toMatchObject({ ok: true });
    expect(await run('saves.save', { name: 'Fort, half' })).toMatchObject({ ok: true });
    expect(await run('redo', {})).toMatchObject({ ok: true });
    expect(await run('saves.save', { name: 'Fort, half' })).toMatchObject({ ok: false, code: 'SAVE_REFUSED' });
  }, 90_000);

  it('after a layout that opened half in, an undo back to the last one: Save writes that one as before', async () => {
    const { api, saves } = await halfFort();
    pressUndo();
    await vi.waitFor(() => expect(api.read().layout!.name).not.toBe('Fort'), { timeout: 5000 });
    expect(await api.execute('saves.save', { name: 'Fort' }, api.read().revision)).toMatchObject({ ok: true });
    expect((await saves())['Fort']).not.toContain('good');
  }, 90_000);

  it('after an open that failed half in, an undo back to the last layout is kept', async () => {
    const api = await failedOpen();
    expect(firstName).not.toBe('Kept before');
    expect(api.read().layout!.name).toBe('Half in');
    pressUndo();                                                      // the failed open taken back: the last layout as it was
    await vi.waitFor(() => expect(api.read().layout!.name).toBe('Kept before'), { timeout: 5000 });
    expect(await storedName()).toBe('Kept before');
    pressUndo();
    await vi.waitFor(async () => expect(await storedName()).toBe(firstName), { timeout: 5000 });
  }, 90_000);

  it('after an open that failed half in, an undo still loading its layout: the autosave stays as it was if the page closes', async () => {
    const { blankLibraryMap } = await import('../../src/forge/matchMap');
    for (const stem of ['MP1', 'MP2']) archiveEntries.push({ stem, path: `synthetic/${stem}`, label: stem, campaign: false });
    archiveLoad.mockReset().mockImplementation((stem) => Promise.resolve(blankLibraryMap(stem, 1000)));
    localStorage.setItem(FORGE_LAYOUT_KEY, work({ base: { kind: 'blank', library: 'MP2' } }));
    history.replaceState(null, '', '/forge');
    await failedOpen({ base: { kind: 'blank', library: 'MP1' } });
    archiveLoad.mockReset().mockImplementation(held);
    pressUndo();
    await vi.waitFor(() => expect(archiveLoad).toHaveBeenCalled(), { timeout: 5000 });
    await closeTheDocument();
    expect((await saved()).name).toBe('Kept before');
  }, 90_000);

  it('a selection undone is no edit: the player\'s layout this page cannot open is still kept', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    const tick = (): void => { for (const cb of frames.splice(0)) cb(performance.now()); };
    const { blankLibraryMap } = await import('../../src/forge/matchMap');
    archiveEntries.push({ stem: 'MP1', path: 'synthetic/MP1', label: 'MP1', campaign: false });
    archiveLoad.mockReset().mockImplementation((stem) => Promise.resolve(blankLibraryMap(stem, 1000)));
    localStorage.setItem(FORGE_LAYOUT_KEY, work({ name: 'Mine', base: { kind: 'map', archive: 'MP9' }, pieces: [crate] }));
    history.replaceState(null, '', '/forge?lobby=L1');
    const answer = (status: number, body: unknown): Response => ({ status, ok: status === 200, json: async () => body }) as unknown as Response;
    const theirs = { ...emptyLayout({ kind: 'blank', library: 'MP1' }), name: 'The host\'s', spawns: [{ team: 'A', p: [0, 0, 0], yaw: 0 }] };
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string }) => (/\/L1$/.test(url)
      ? answer(200, { id: 'L1', name: 'Theirs', state: {}, layout: theirs }) : answer(init?.method === 'POST' ? 403 : 404, {})));
    const { mountForge } = await import('../../src/forge/page');
    let api!: ForgeAgentApi;
    void mountForge(document, { onAgentReady: (a) => { api = a; } });         // held at the card that says the join stopped
    await vi.waitFor(() => expect(document.querySelector('.fx-card')?.textContent ?? '').toMatch(/No guest pass for this lobby/), { timeout: 10_000 });
    await new Promise((r) => setTimeout(r, 800));                             // their own layout looked for, and kept: its map is not here
    expect(await storedName()).toBe('Mine');
    const undo = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => /^Undo/.test(b.title))!;
    const steps = undo.title;
    expect(await api.execute('selection.set', { refs: ['spawn:0'] }, api.read().revision)).toMatchObject({ ok: true });
    tick();
    expect(undo.title, 'the selection is a step').not.toBe(steps);
    undo.click();
    await new Promise((r) => setTimeout(r, 500));
    await closeTheDocument();
    expect((await saved()).name).toBe('Mine');
  }, 90_000);

  // The hold that keeps a layout this page cannot open is not a failed open's: only the player's own edit ends it.
  for (const from of ['a fallback', 'a lobby'] as const) {
    it(`the player's layout this page cannot open, after ${from}: a selection, an open that fails half in, then an undo: still kept`, async () => {
      const frames: FrameRequestCallback[] = [];
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
      const { blankLibraryMap } = await import('../../src/forge/matchMap');
      archiveEntries.push({ stem: 'MP1', path: 'synthetic/MP1', label: 'MP1', campaign: false });
      archiveLoad.mockReset().mockImplementation((stem) => Promise.resolve(blankLibraryMap(stem, 1000)));
      localStorage.setItem(FORGE_LAYOUT_KEY, work({ name: 'Mine', base: { kind: 'map', archive: 'MP9' }, pieces: [crate] }));
      const other = { base: { kind: 'blank', library: 'MP1' }, name: 'Not mine', spawns: [{ team: 'A', p: [0, 0, 0], yaw: 0 }] };
      let api!: ForgeAgentApi;
      if (from === 'a lobby') {
        history.replaceState(null, '', '/forge?lobby=L1');
        const answer = (status: number, body: unknown): Response => ({ status, ok: status === 200, json: async () => body }) as unknown as Response;
        vi.stubGlobal('fetch', async (url: string, init?: { method?: string }) => (/\/L1$/.test(url)
          ? answer(200, { id: 'L1', name: 'Theirs', state: {}, layout: { ...emptyLayout({ kind: 'blank', library: 'MP1' }), ...other } })
          : answer(init?.method === 'POST' ? 403 : 404, {})));
        const { mountForge } = await import('../../src/forge/page');
        void mountForge(document, { onAgentReady: (a) => { api = a; } });
        await vi.waitFor(() => expect(document.querySelector('.fx-card')?.textContent ?? '').toMatch(/No guest pass for this lobby/), { timeout: 10_000 });
      } else {
        history.replaceState(null, '', '/forge');
        api = await mount();
        expect(said()).toMatch(/kept until you edit/);
        openFile(other);
      }
      await vi.waitFor(() => expect(api.read().layout).toMatchObject({ name: 'Not mine' }), { timeout: 5000 });
      await new Promise((r) => setTimeout(r, 800));
      expect(await storedName(), 'before the undo').toBe('Mine');
      const undo = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => /^Undo/.test(b.title))!;
      const steps = undo.title;
      expect(await api.execute('selection.set', { refs: ['spawn:0'] }, api.read().revision)).toMatchObject({ ok: true });
      for (const cb of frames.splice(0)) cb(performance.now());
      expect(undo.title, 'the selection is a step').not.toBe(steps);
      failing.open = true;
      openFile({ name: 'Half in', base: { kind: 'blank', library: 'MP1' } });
      const drop = (): HTMLButtonElement | undefined => [...document.querySelectorAll<HTMLButtonElement>('.fx-card button')].find((b) => b.textContent === 'Don’t save');
      await vi.waitFor(() => expect(drop(), 'a file over unsaved work asks first').toBeDefined(), { timeout: 5000 });
      drop()!.click();
      await vi.waitFor(() => expect(said()).toMatch(/failed half in/), { timeout: 5000 });
      expect(api.read().layout, 'half in').toMatchObject({ name: 'Half in' });
      undo.click();
      await vi.waitFor(() => expect(api.read().layout, 'the undo rebuilt the layout').toMatchObject({ name: 'Not mine' }), { timeout: 5000 });
      await new Promise((r) => setTimeout(r, 800));
      expect(await storedName()).toBe('Mine');
      await closeTheDocument();
      expect((await saved()).name).toBe('Mine');
    }, 90_000);
  }

  it('the player\'s own layout failing half in at the start: another layout opened does not replace it, an edit does', async () => {
    localStorage.setItem(FORGE_LAYOUT_KEY, work({ name: 'Mine' }));
    history.replaceState(null, '', '/forge');
    failing.open = true;
    const { mountForge } = await import('../../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: (a) => { api = a; } });
    expect(said()).toMatch(/failed half in/);
    openFile({ name: 'Opened after' });
    await vi.waitFor(() => expect(api.read().layout).toMatchObject({ name: 'Opened after' }), { timeout: 5000 });
    await new Promise((r) => setTimeout(r, 800));
    expect(await storedName()).toBe('Mine');
    expect(await api.execute('layout.name', { name: 'Edited after' }, api.read().revision)).toMatchObject({ ok: true });
    await vi.waitFor(async () => expect(await storedName()).toBe('Edited after'), { timeout: 5000 });
  }, 90_000);

  it('another tab\'s save taken in after a conflict: hiding this page with no new edit leaves it', async () => {
    const api = await mount();
    await vi.waitFor(async () => expect(await storedName()).not.toBeNull(), { timeout: 3000 });
    const { SavesStore } = await import('../../src/forge/savesStore');
    const other = new SavesStore(globalThis.indexedDB);
    await other.open();
    const now = await other.read('autosave');
    expect(await other.write('autosave', JSON.stringify({ ...(JSON.parse(now.text!) as object), name: 'From the other tab' }), now.generation)).toBe('written');
    other.close();
    expect(await api.execute('layout.name', { name: 'From this tab' }, api.read().revision)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(said()).toContain('Another tab saved this layout. Your last change here isn\'t saved.'), { timeout: 5000 });
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    seen.mockRestore();
    await new Promise((r) => setTimeout(r, 500));
    expect(await storedName()).toBe('From the other tab');
  }, 90_000);

  describe('LATER 3392: a tab whose save lost to another tab\'s, its own layout still on the screen', () => {
    const POSE = { x: 11, y: 22, z: 33, yaw: 44, pitch: -5 };
    /** Another tab's write of `list`: `change` of what it holds. */
    async function otherTab(list: 'autosave' | 'autosaveAside', change: (text: string | null) => string): Promise<void> {
      const { SavesStore } = await import('../../src/forge/savesStore');
      const other = new SavesStore(globalThis.indexedDB);
      await other.open();
      const now = await other.read(list);
      expect(await other.write(list, change(now.text), now.generation)).toBe('written');
      other.close();
    }
    const named = (name: string) => (text: string | null): string => JSON.stringify({ ...(JSON.parse(text!) as object), name });
    const edited = async (api: ForgeAgentApi, name: string): Promise<void> => {
      expect(await api.execute('layout.name', { name }, api.read().revision)).toMatchObject({ ok: true });
    };
    async function saved(): Promise<ForgeAgentApi> {
      const api = await mount();
      await vi.waitFor(async () => expect(await storedName()).not.toBeNull(), { timeout: 3000 });
      return api;
    }
    /** 'From the other tab' stored first; this tab's save of 'From this tab' refused, and said. */
    async function lost(full = false): Promise<ForgeAgentApi> {
      const api = await saved();
      if (full) await otherTab('autosaveAside', () => JSON.stringify(['1', '2', '3', '4', '5', '6', '7', '8']));
      await otherTab('autosave', named('From the other tab'));
      expect(await api.execute('layout.name', { name: 'From this tab' }, api.read().revision)).toMatchObject({ ok: true });
      await vi.waitFor(() => expect(said()).toContain('Another tab saved this layout. Your last change here isn\'t saved.'), { timeout: 5000 });
      expect(api.read().layout!.name).toBe('From this tab');
      return api;
    }
    /** The document gone, and what the next open shows. */
    async function reopened(): Promise<string | undefined> {
      await closeTheDocument();
      for (const e of Array.from(document.body.children)) e.remove();
      return (await mount()).read().layout!.name;
    }

    it('closed with no new edit: the next open shows the other tab\'s', async () => {
      await lost();
      expect(await reopened()).toBe('From the other tab');
      expect(await storedName()).toBe('From the other tab');
    }, 90_000);

    it('its camera moved, and closed: the other tab\'s stays', async () => {
      const api = await lost();
      expect(await api.execute('camera.pose', POSE, api.read().revision)).toMatchObject({ ok: true });
      await new Promise((r) => setTimeout(r, 800));
      expect(await storedName()).toBe('From the other tab');
      expect(await reopened()).toBe('From the other tab');
    }, 90_000);

    it('edited since, and closed inside the edit\'s 300 ms: that edit is saved', async () => {
      const api = await lost();
      await edited(api, 'Edited since');
      await vi.waitFor(async () => expect(await aside()).toEqual(['From the other tab']), { timeout: 250, interval: 5 });
      expect(await reopened()).toBe('Edited since');
    }, 90_000);

    it('edited since, and closed with the other tab\'s layout not put aside yet: the close doesn\'t write over it', async () => {
      const api = await lost();
      await otherTab('autosaveAside', () => JSON.stringify(['1', '2', '3', '4', '5', '6', '7', '8']));   // so no copy can be made
      await edited(api, 'Edited since');
      expect(await reopened()).toBe('From the other tab');
    }, 90_000);

    /** The names of the layouts set aside. */
    const aside = async (): Promise<(string | undefined)[]> =>
      (JSON.parse((await readStoredList('autosaveAside')).text ?? '[]') as string[]).map((x) => (JSON.parse(x) as { name?: string }).name);

    it('edited since: the other tab\'s layout is put aside in Saves before this one is written, once, and said', async () => {
      const api = await lost();
      expect(await aside()).toEqual([]);
      expect(await api.execute('layout.name', { name: 'Edited since' }, api.read().revision)).toMatchObject({ ok: true });
      await vi.waitFor(async () => expect(await storedName()).toBe('Edited since'), { timeout: 5000 });
      expect(await aside()).toEqual(['From the other tab']);
      expect(document.body.textContent).toContain('The other tab\'s layout is kept aside in Saves');
      expect(await api.execute('layout.name', { name: 'Edited again' }, api.read().revision)).toMatchObject({ ok: true });
      await vi.waitFor(async () => expect(await storedName()).toBe('Edited again'), { timeout: 5000 });
      expect(await aside()).toEqual(['From the other tab']);
    }, 90_000);

    it('Saves full: the other tab\'s layout stays, and that is said; with a copy deleted there, the next edit is saved', async () => {
      const api = await lost();
      const copies = ['1', '2', '3', '4', '5', '6', '7', '8'];
      await otherTab('autosaveAside', () => JSON.stringify(copies));
      await edited(api, 'Edited since');
      await vi.waitFor(() => expect(document.body.textContent).toContain('Saves is full, so the other tab\'s layout can\'t be kept. Delete a copy in this tab\'s Saves and your changes save again.'), { timeout: 5000 });
      await new Promise((r) => setTimeout(r, 600));
      expect(await storedName()).toBe('From the other tab');
      await otherTab('autosaveAside', () => JSON.stringify(copies.slice(1)));
      await edited(api, 'Edited again');
      await vi.waitFor(async () => expect(await storedName()).toBe('Edited again'), { timeout: 5000 });
      expect((await aside()).at(-1)).toBe('From the other tab');
    }, 90_000);

    /** The first copy kept aside deleted in this page's Saves, its question answered. */
    async function deleteCopy(): Promise<void> {
      pressSaves(document);
      const row = (): HTMLButtonElement | undefined => [...document.querySelectorAll<HTMLButtonElement>('.fx-kept button')].find((b) => b.textContent === 'Delete');
      await vi.waitFor(() => expect(row()).toBeDefined(), { timeout: 5000 });
      row()!.click();
      const yes = (): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>('.fx-card button.fx-danger');
      await vi.waitFor(() => expect(yes()?.textContent).toBe('Delete'), { timeout: 5000 });
      yes()!.click();
      await vi.waitFor(async () => expect((JSON.parse((await readStoredList('autosaveAside')).text!) as string[])).not.toContain('1'), { timeout: 5000 });
    }

    it('Saves full, edited, then a copy deleted here: the edit is saved with no other edit made', async () => {
      const api = await lost(true);
      await edited(api, 'Edited since');
      await vi.waitFor(() => expect(document.body.textContent).toContain('Saves is full'), { timeout: 5000 });
      await deleteCopy();
      await vi.waitFor(async () => expect((await aside()).at(-1)).toBe('From the other tab'), { timeout: 5000 });
      expect(await reopened()).toBe('Edited since');
    }, 90_000);

    it('Saves full, not edited since, then a copy deleted here: the other tab\'s layout stays', async () => {
      await lost(true);
      await deleteCopy();
      await new Promise((res) => setTimeout(res, 600));
      expect(await storedName()).toBe('From the other tab');
      expect(await reopened()).toBe('From the other tab');
    }, 90_000);

    it('another tab changed the copies kept aside since: read again, and kept beside them', async () => {
      const api = await lost();
      await otherTab('autosaveAside', () => JSON.stringify(['{"name":"Theirs"}']));
      await edited(api, 'Edited since');
      await vi.waitFor(async () => expect(await storedName()).toBe('Edited since'), { timeout: 5000 });
      expect(await aside()).toEqual(['Theirs', 'From the other tab']);
      expect(document.body.textContent).not.toContain('Saves is full');
    }, 90_000);

    it('two saves of this tab on their way when it loses: neither is written over the other tab\'s', async () => {
      const api = await saved();
      await otherTab('autosave', named('From the other tab'));
      await edited(api, 'From this tab');
      const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));           // the edit's save asked
      seen.mockRestore();
      const moved = api.execute('camera.pose', POSE, api.read().revision);   // and the camera's, before the first is refused
      expect(await moved).toMatchObject({ ok: true });
      await vi.waitFor(() => expect(said()).toContain('Another tab saved this layout.'), { timeout: 5000 });
      await new Promise((r) => setTimeout(r, 600));
      expect(await storedName()).toBe('From the other tab');
      await edited(api, 'Edited since');
      await vi.waitFor(async () => expect(await storedName()).toBe('Edited since'), { timeout: 5000 });
      expect(await aside()).toEqual(['From the other tab']);
    }, 90_000);

    it('an edit already waiting for its save when the camera\'s loses: the other tab\'s is put aside and the edit is saved', async () => {
      const api = await saved();
      await otherTab('autosave', named('From the other tab'));
      await edited(api, 'From this tab');
      expect(await api.execute('camera.pose', POSE, api.read().revision)).toMatchObject({ ok: true });
      await vi.waitFor(async () => expect(await storedName()).toBe('From this tab'), { timeout: 5000 });
      expect(await aside()).toEqual(['From the other tab']);
    }, 90_000);

    it('the other tab saves again before this one\'s next edit: its newest is the one put aside', async () => {
      const api = await lost();
      await otherTab('autosave', named('Its newest'));
      await edited(api, 'Edited since');
      await vi.waitFor(async () => expect(await storedName()).toBe('Edited since'), { timeout: 5000 });
      expect(await aside()).toEqual(['Its newest']);
    }, 90_000);

    it('an open that fails half in after the loss, then an edit: the other tab\'s is put aside first', async () => {
      const api = await lost();
      failing.open = true;
      openFile({ name: 'Never whole' });
      await vi.waitFor(() => expect(failing.open).toBe(false), { timeout: 5000 });
      await new Promise((r) => setTimeout(r, 600));
      expect(await storedName()).toBe('From the other tab');
      await edited(api, 'Edited since');
      await vi.waitFor(async () => expect(await storedName()).toBe('Edited since'), { timeout: 5000 });
      expect(await aside()).toEqual(['From the other tab']);
    }, 90_000);

    it('an undo is the player\'s own too, and is saved', async () => {
      const api = await lost();
      expect(await api.execute('undo', {}, api.read().revision)).toMatchObject({ ok: true });
      await vi.waitFor(async () => expect(await storedName()).not.toBe('From the other tab'), { timeout: 5000 });
      expect(await aside()).toEqual(['From the other tab']);
    }, 90_000);

    it('another layout opened: it is saved with no edit made', async () => {
      await lost();
      openFile({ name: 'Opened after' });
      await vi.waitFor(async () => expect(await storedName()).toBe('Opened after'), { timeout: 5000 });
      expect(await aside()).toEqual(['From the other tab']);
    }, 90_000);
  });

  it('after an open that failed half in, the next layout that opens is kept with no edit made', async () => {
    await failedOpen();
    openFile({ name: 'Opened after' });
    await vi.waitFor(async () => expect(await storedName()).toBe('Opened after'), { timeout: 5000 });
  }, 90_000);
});

/** #1083: Chromium can drop what a closing page put in IndexedDB. The row it leaves in localStorage as well, as the page writes and reads it. */
describe('#1083: the last edit is kept when IndexedDB drops the close', () => {
  const KEY = 's2u-forge-layout-on-hide';
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    freshSavesDb();
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    archiveEntries.length = 0;
    archiveLoad.mockReset().mockRejectedValue(new Error('No disc supplied'));
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  /** The page mounted and its first autosave stored, then `name` given to the layout and the document gone, its IndexedDB row with it. */
  async function closedOn(name: string | null): Promise<void> {
    const { SavesStore } = await import('../../src/forge/savesStore');
    const put = vi.spyOn(SavesStore.prototype, 'putOnHide').mockReturnValue(true);
    const api = await mount();
    await vi.waitFor(async () => expect(await storedName()).not.toBeNull(), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 600));                      // whatever the open itself saves is in
    if (name !== null) expect(await api.execute('layout.name', { name }, api.read().revision)).toMatchObject({ ok: true });
    await closeTheDocument();
    put.mockRestore();
    for (const e of Array.from(document.body.children)) e.remove();
  }

  it('the next open shows it, and the row is gone', async () => {
    await closedOn('Kept at the close');
    expect(localStorage.getItem(KEY)).toContain('Kept at the close');
    const again = await mount();
    expect(again.read().layout!.name).toBe('Kept at the close');
    expect(localStorage.getItem(KEY)).toBeNull();
  }, 90_000);

  it('a close with nothing unsaved writes no row', async () => {
    await closedOn(null);
    expect(localStorage.getItem(KEY)).toBeNull();
  }, 90_000);

  it('a row whose layout names a geometry this browser has not got: the stored save opens, the row is kept aside and said', async () => {
    await closedOn('Kept at the close');
    const row = JSON.parse(localStorage.getItem(KEY)!) as { text: string };
    const text = JSON.stringify({ ...(JSON.parse(row.text) as object), geometry: `geometry:${'b'.repeat(64)}` });
    localStorage.setItem(KEY, JSON.stringify({ ...row, text }));
    const again = await mount();
    expect(again.read().layout!.name).not.toBe('Kept at the close');
    expect(JSON.parse((await readStoredList('autosaveAside')).text!)).toEqual([text]);
    expect(localStorage.getItem(KEY)).toBeNull();
    await vi.waitFor(() => expect(document.body.textContent).toContain('kept aside in Saves'));
  }, 90_000);

  it('a tab whose save lost to another tab\'s, closed with no new edit: no row, and the next open shows the other tab\'s', async () => {
    const api = await mount();
    await vi.waitFor(async () => expect(await storedName()).not.toBeNull(), { timeout: 3000 });
    const { SavesStore } = await import('../../src/forge/savesStore');
    const other = new SavesStore(globalThis.indexedDB);
    await other.open();
    const now = await other.read('autosave');
    expect(await other.write('autosave', JSON.stringify({ ...(JSON.parse(now.text!) as object), name: 'From the other tab' }), now.generation)).toBe('written');
    other.close();
    expect(await api.execute('layout.name', { name: 'From this tab' }, api.read().revision)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(document.body.textContent).toContain('Another tab saved this layout'), { timeout: 5000 });
    await closeTheDocument();
    expect(localStorage.getItem(KEY)).toBeNull();
    for (const e of Array.from(document.body.children)) e.remove();
    expect((await mount()).read().layout!.name).toBe('From the other tab');
  }, 90_000);

  it('signed in, the last edit is kept just the same, and the row names no account', async () => {
    const session = await import('../../src/modern/session');
    vi.spyOn(session, 'pageSession').mockReturnValue({
      account: () => ({ name: 'someone signed in' }), ticket: () => 'a ticket', onChange: () => () => undefined,
    } as unknown as ReturnType<typeof session.pageSession>);
    await closedOn('Kept at the close');
    expect(localStorage.getItem(KEY)).toContain('Kept at the close');
    expect(localStorage.getItem(KEY)).not.toMatch(/someone signed in|a ticket/);
    expect((await mount()).read().layout!.name).toBe('Kept at the close');
  }, 90_000);
});
