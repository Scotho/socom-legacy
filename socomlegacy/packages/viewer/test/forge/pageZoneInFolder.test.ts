// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import { emptyLayout, type Layout } from '../../src/forge/layout';
import { recordOfLayout } from '../../src/forge/record';
import type { LoadedMap } from '../../src/loadMap';
import { freshSavesDb, readStoredList, storedSaves } from './fakeSaves';
import { outlinerSection, pressMenubar, pressSaves, showTab, userRows } from './helpers/editor';
import { V0445_ZONE_FILE, V0445_ZONE_FILE_WITH_RULES } from './helpers/zoneFilesV0445';

/**
 * LATER 3400 (stored maps; a browser adaptation with no original -- the game has no editor): a layout whose extraction
 * zone sits in a folder or under a piece, or whose Outliner order was set by hand with a zone in it, is saved. The page
 * names a placed zone `xzone:<index>` (`page.ts` `placementIds`: a rules zone's `zone:<authored id>` kept apart), and
 * the file's tree and order name it `zone:<index>` (`@s2u/creator-contracts` `TREE_REF`). The page wrote its own name,
 * so the file's rule refused the whole layout: no autosave, no save. Each case goes through the page's own save -- the
 * autosave it writes, a named save, Download -- and the page that opens it again. Mounted as `pageHideSave.test.ts`
 * mounts it (only the GPU and disc I/O replaced); IndexedDB is `fake-indexeddb`.
 */

vi.mock('../../src/renderer', () => ({ createRenderer: async () => ({
  backend: 'webgl2', resize: () => undefined, presentation: () => 'native', render: () => undefined,
  setPresentation: () => undefined, setClearColor: () => undefined,
}) }));
const archiveLoad = vi.hoisted(() => vi.fn<(stem: string) => Promise<LoadedMap>>());
vi.mock('../../src/forge/archives', () => ({ Archives: class {
  onProgress = null;
  clips = async () => null;
  list = async () => ({ entries: [{ stem: 'MP2', path: 'synthetic/MP2', label: 'Frostfire', campaign: false }], problems: [] });
  load = archiveLoad;
  census = async () => null;
  props = async () => null;
  scriptNames = async () => null;
  sourceRequest = () => ({ kind: 'http', baseUrl: '/maps' });
}, labelOf: (_entries: unknown, _stem: string, fallback: string) => fallback }));

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
async function syntheticArchive(stem: string): Promise<LoadedMap> {
  const { blankLibraryMap, floorMesh } = await import('../../src/forge/matchMap');
  return {
    ...blankLibraryMap(stem, 1000), path: `synthetic/${stem}`, name: stem, world: [floorMesh(1000)],
    props: ['crate', 'barrel'].map((modelName) => ({ modelName, parts: [floorMesh(4)], matrices: new Float32Array(IDENTITY), order: 0, alternate: false, facade: 0, lod: null, paths: [`world/${modelName}`] })),
  } as LoadedMap;
}

/** What a stored text names of the Outliner (the record's own rows). */
interface Kept { name?: string; tree?: [string, string][]; folders?: { name: string }[]; order?: string[]; extractionZones?: unknown[][]; zones?: { id: string; at: number[] }[] }

const EXTRACTION = 4;
const WAIT = { timeout: 5000 };

describe('LATER 3400: an extraction zone in a folder, under a piece or in an order set by hand is saved and opens in its place', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    freshSavesDb();
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    const loaded = new Map<string, Promise<LoadedMap>>();
    archiveLoad.mockReset().mockImplementation((stem) => {
      let p = loaded.get(stem);
      if (!p) { p = syntheticArchive(stem); loaded.set(stem, p); }
      return p;
    });
  });
  afterEach(() => { closed(); vi.unstubAllGlobals(); });

  const closed = (): void => {
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    for (const e of Array.from(document.body.children)) e.remove();
  };
  async function mount(): Promise<ForgeAgentApi> {
    const { mountForge } = await import('../../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: (a) => { api = a; } });
    await vi.waitFor(() => expect(api.read().ready).toBe(true), WAIT);
    showTab(document, 'object');                                       // EDITOR-MAP D6: the Outliner's tab
    return api;
  }
  const exec = async (api: ForgeAgentApi, operation: string, args: Record<string, unknown>): Promise<void> => {
    const r = await api.execute(operation, args, api.read().revision);
    expect(r, `${operation}: ${JSON.stringify(r)}`).toMatchObject({ ok: true });
  };
  /** Frostfire set to Extraction, a crate, a barrel and `zones` Safety zones on it, named `name`. */
  async function started(name: string, zones = 1): Promise<ForgeAgentApi> {
    const api = await mount();
    await exec(api, 'layout.base', { base: { kind: 'map', archive: 'MP2' } });
    await exec(api, 'type.set', { type: EXTRACTION });
    await exec(api, 'piece.place', { asset: 'MP2:crate', at: [0, 0, 0] });
    await exec(api, 'piece.place', { asset: 'MP2:barrel', at: [50, 0, 0] });
    for (let i = 0; i < zones; i++) await exec(api, 'extraction.place', { at: [200 + i * 200, 0, 0] });
    await exec(api, 'layout.name', { name });
    return api;
  }

  /** The rows a drag can carry under User Objects: the placements' and the folders' (not its Geometry and Collision rows). */
  const userTree = (): HTMLElement[] => {
    const all: HTMLElement[] = [];
    for (let li = outlinerSection(document, 'user').nextElementSibling; li && !li.matches('.fx-outliner-section'); li = li.nextElementSibling) {
      if (li instanceof HTMLElement && li.draggable && li.matches('.fx-folder-row, [data-user-prop]')) all.push(li);
    }
    return all;
  };
  /** Those rows as drawn, top to bottom, two spaces a step in. */
  const rows = (): string[] => {
    const all = userTree();
    const depth = (li: HTMLElement): number => Number(li.dataset['treeDepth'] ?? 0);
    const top = Math.min(...all.map(depth));
    return all.map((li) => '  '.repeat(depth(li) - top) + (li.querySelector('.fx-row-label')?.textContent ?? ''));
  };
  const row = (label: string): HTMLElement => {
    const li = userTree().find((r) => r.querySelector('.fx-row-label')?.textContent === label);
    if (!li) throw new Error(`no row '${label}' in ${JSON.stringify(rows())}`);
    return li;
  };
  /** A row dragged onto another and let go in its middle (inside it) or its top quarter (before it): jsdom's rows are 1 px high. */
  const drag = (label: string, target: string, where: 'inside' | 'before'): void => {
    row(label).dispatchEvent(new MouseEvent('dragstart', { bubbles: true, cancelable: true }));
    row(target).dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientY: where === 'inside' ? 0.5 : 0 }));
  };
  /** File > Open, Open from file: `text` chosen in the page's own file chooser. */
  const openFile = (text: string): void => {
    const input = document.querySelector<HTMLInputElement>('.fx-group--base input[type="file"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([text], 'older.json', { type: 'application/json' })] });
    input.dispatchEvent(new Event('change'));
  };
  const newFolder = (): void => { document.querySelector<HTMLButtonElement>('button.fx-outliner-folder')!.click(); };

  const autosaved = async (): Promise<Kept> => JSON.parse((await readStoredList('autosave')).text ?? '{}') as Kept;
  const said = (): string => document.querySelector('.fx-status .fx-status-msg')?.textContent ?? '';
  /** The autosave as the page wrote it once `edited` is in it; the page's own refusal is what fails here otherwise. */
  const saved = async (edited: (k: Kept) => boolean): Promise<Kept> => {
    await vi.waitFor(async () => {
      const now = await autosaved();
      expect(edited(now), `the autosave holds the edit (the page says: ${said()}): ${JSON.stringify(now)}`).toBe(true);
    }, WAIT);
    return autosaved();
  };
  /** The document closed and the Forge opened again on the same browser's saves. */
  const reopened = async (name: string): Promise<ForgeAgentApi> => {
    closed();
    const again = await mount();
    await vi.waitFor(() => expect(again.read().layout?.name).toBe(name), WAIT);
    return again;
  };

  it('a zone in a folder: the autosave, a named save and a downloaded file hold it, and each opens with the zone in its folder', async () => {
    const blobs: Blob[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { blobs.push(b); return 'blob:forge'; }, revokeObjectURL: () => undefined }));
    const api = await started('In a folder');
    await exec(api, 'selection.set', { refs: ['xzone:0'] });
    newFolder();
    const drawn = ['crate', 'barrel', 'Folder 1', '  Safety'];
    expect(rows()).toEqual(drawn);
    const kept = await saved((k) => k.folders !== undefined);
    expect(kept.tree).toEqual([['zone:0', 'folder:0']]);
    expect(kept.order).toEqual(['piece:0', 'piece:1', 'folder:0', 'zone:0']);
    expect((api.read().refs as { ref: string }[]).map((r) => r.ref), 'the page keeps its own name for it').toContain('xzone:0');

    const again = await reopened('In a folder');
    expect(rows()).toEqual(drawn);
    expect((again.read().layout as Kept).extractionZones).toHaveLength(1);

    // Download: the file's own name for it, and its reader takes it.
    pressMenubar(document, 'File', 'Download');
    await vi.waitFor(() => expect(blobs).toHaveLength(1), WAIT);
    const text = await blobs[0]!.text();
    expect(text).not.toContain('xzone:');
    const { readLayoutFile } = await import('../../src/forge/layoutFile');
    expect(((await readLayoutFile(text, 'x')).read.record as Kept).tree).toEqual([['zone:0', 'folder:0']]);

    // File > Open's Save as, then that save opened over an empty layout.
    pressSaves(document);
    const saveAs = (): HTMLButtonElement | undefined => [...document.querySelectorAll<HTMLButtonElement>('.fx-modal .fx-saves footer button')].find((b) => b.textContent === 'Save as');
    await vi.waitFor(() => expect(saveAs()).toBeDefined(), WAIT);
    saveAs()!.click();
    const form = (): HTMLFormElement | null => document.querySelector<HTMLFormElement>('.fx-modal form.fx-card');
    await vi.waitFor(() => expect(form()?.querySelector('h2')?.textContent).toBe('Save as'), WAIT);
    form()!.querySelector<HTMLInputElement>('input')!.value = 'Named';
    form()!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(async () => expect((await storedSaves()).map((s) => s.name)).toEqual(['Named']), WAIT);
    const [named] = await storedSaves();
    expect((named!.record as Kept).tree).toEqual([['zone:0', 'folder:0']]);
    await exec(again, 'layout.new', {});
    expect(userRows(document)).toHaveLength(0);
    await exec(again, 'saves.load', { id: named!.id });
    expect(rows()).toEqual(drawn);
  }, 90_000);

  it('a zone dropped on a piece: saved under it, and still under it once opened again; Undo and Redo take it out and back', async () => {
    const api = await started('Under a piece');
    drag('Safety', 'crate', 'inside');
    const drawn = ['crate', '  Safety', 'barrel'];
    expect(rows()).toEqual(drawn);
    expect((await saved((k) => k.tree !== undefined)).tree).toEqual([['zone:0', 'piece:0']]);
    const step = (which: 'undo' | 'redo'): void => { document.querySelector<HTMLButtonElement>(`[data-forge="${which}"]`)!.click(); };
    step('undo');
    await vi.waitFor(() => expect(rows()).toEqual(['crate', 'barrel', 'Safety']), WAIT);
    step('redo');
    await vi.waitFor(() => expect(rows()).toEqual(drawn), WAIT);
    expect((api.read().layout as Kept).extractionZones).toHaveLength(1);
    expect((await saved((k) => k.tree !== undefined)).tree).toEqual([['zone:0', 'piece:0']]);
    await reopened('Under a piece');
    expect(rows()).toEqual(drawn);
  }, 90_000);

  it('the order set by hand with a zone in it, no folder and nothing under anything: saved, and drawn in that order once opened again', async () => {
    await started('By hand');
    expect(rows()).toEqual(['crate', 'barrel', 'Safety']);
    drag('Safety', 'crate', 'before');
    const drawn = ['Safety', 'crate', 'barrel'];
    expect(rows()).toEqual(drawn);
    const kept = await saved((k) => k.order !== undefined);
    expect(kept.order).toEqual(['zone:0', 'piece:0', 'piece:1']);
    expect(kept.tree).toBeUndefined();
    await reopened('By hand');
    expect(rows()).toEqual(drawn);
  }, 90_000);

  it("an older file that names `zone:0` in its tree and order opens with the zone in its folder; a rules zone whose own id is '0' is left as it was", async () => {
    const api = await mount();
    const m = [...IDENTITY];
    const layout: Layout = {
      ...emptyLayout({ kind: 'map', archive: 'MP2' }), name: 'Older', objectives: { gameType: EXTRACTION },
      pieces: [{ asset: 'MP2:crate', m }], extractionZones: [{ name: 'Safety', at: [200, 0, 0], size: [100, 100] }],
      zones: [{ id: '0', shape: 'cylinder', at: [50, 0, 50], radius: 5, height: 3 }],
      folders: [{ name: 'Way out' }], tree: [['zone:0', 'folder:0']], order: ['folder:0', 'zone:0', 'piece:0'],
    };
    openFile(JSON.stringify(recordOfLayout(layout, 'Older')));
    await vi.waitFor(() => expect(api.read().layout?.name).toBe('Older'), WAIT);
    const drawn = ['Way out', '  Safety', 'crate'];
    expect(rows()).toEqual(drawn);
    // Written back as it was read; the rules zone moved by its own `zone:0`, the extraction zone not.
    await exec(api, 'piece.move', { refs: ['zone:0'], delta: [1, 0, 0] });
    const kept = await saved((k) => k.zones?.[0]?.at[0] === 51);
    expect(kept.tree).toEqual([['zone:0', 'folder:0']]);
    expect(kept.order).toEqual(['folder:0', 'zone:0', 'piece:0']);
    expect(kept.extractionZones).toEqual([['Safety', 200, 0, 0, 100, 100]]);
    expect(rows()).toEqual(drawn);
  }, 90_000);

  it('a zone before it deleted: the one in the folder takes the number that is now its own, saved and opened in its folder', async () => {
    const api = await started('One gone', 2);
    await exec(api, 'selection.set', { refs: ['xzone:1'] });
    newFolder();
    expect(rows()).toEqual(['crate', 'barrel', 'Safety', 'Folder 1', '  Safety2']);
    expect((await saved((k) => k.tree !== undefined)).tree).toEqual([['zone:1', 'folder:0']]);
    row('Safety').click();
    pressMenubar(document, 'Edit', 'Delete');
    const drawn = ['crate', 'barrel', 'Folder 1', '  Safety2'];
    expect(rows()).toEqual(drawn);
    const kept = await saved((k) => k.extractionZones?.length === 1);
    expect(kept.extractionZones![0]![0]).toBe('Safety2');
    expect(kept.tree).toEqual([['zone:0', 'folder:0']]);
    expect(kept.order).toEqual(['piece:0', 'piece:1', 'folder:0', 'zone:0']);
    await reopened('One gone');
    expect(rows()).toEqual(drawn);
  }, 90_000);

  it("an agent deletes the first of two zones: the second, in a folder, stays in it and takes number 0; a rules zone's delete moves nothing", async () => {
    const api = await started('By an agent', 2);
    await exec(api, 'selection.set', { refs: ['xzone:1'] });
    newFolder();
    await exec(api, 'zone.place', { id: '0', shape: 'cylinder', at: [50, 0, 50], radius: 5, height: 3 });
    expect((await saved((k) => k.tree !== undefined && k.zones?.length === 1)).tree).toEqual([['zone:1', 'folder:0']]);
    await exec(api, 'piece.delete', { refs: ['zone:0'] });
    expect((api.read().layout as Kept).extractionZones).toHaveLength(2);
    expect((await saved((k) => k.zones === undefined)).tree).toEqual([['zone:1', 'folder:0']]);
    await exec(api, 'piece.delete', { refs: ['xzone:0'] });
    const kept = await saved((k) => k.extractionZones?.length === 1);
    expect.soft(kept.tree).toEqual([['zone:0', 'folder:0']]);
    expect.soft(kept.order).toEqual(['piece:0', 'piece:1', 'folder:0', 'zone:0']);
    expect.soft(rows()).toEqual(['crate', 'barrel', 'Folder 1', '  Safety2']);
    await reopened('By an agent');
    expect(rows()).toEqual(['crate', 'barrel', 'Folder 1', '  Safety2']);
  }, 90_000);

  // LATER 3400 (a): what Download wrote before the cure names the zone `xzone:0`, and may be the only copy of the map.
  for (const [shape, text, name] of [['the bare record', V0445_ZONE_FILE, 'Before the cure'], ['the envelope with rules', V0445_ZONE_FILE_WITH_RULES, 'Before the cure, with rules']] as const) {
    it(`a file v0.4.45's Download wrote (${shape}): opened with the zone in its folder and the order set by hand, saved, and opened again the same`, async () => {
      const api = await mount();
      openFile(text);
      const drawn = ['Folder 1', '  Safety', 'crate', 'barrel'];
      await vi.waitFor(() => expect(api.read().layout?.name, `the page says: ${said()}`).toBe(name), WAIT);
      expect(rows()).toEqual(drawn);
      await vi.waitFor(async () => expect((await readStoredList('autosave')).text ?? '').toContain(name), WAIT);
      const stored = JSON.parse((await readStoredList('autosave')).text!) as Kept & { record?: Kept };
      const kept = stored.record ?? stored;
      expect(kept.tree).toEqual([['zone:0', 'folder:0']]);
      expect(kept.order).toEqual(['folder:0', 'piece:0', 'piece:1', 'zone:0']);
      await reopened(name);
      expect(rows()).toEqual(drawn);
    }, 90_000);
  }
});
