// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import type { LoadedMap } from '../../src/loadMap';
import { freshSavesDb, readStoredList, storedSaves } from './fakeSaves';
import { pressSaves } from './helpers/editor';   // FC2-4: his editor's ways in (EDITOR-MAP.md)

/**
 * LATER 843 (product track, a browser adaptation with no original -- the game has no editor): Saves > Rename of the save
 * that is the open layout renames the layout through the page's own edit, as LATER 804 made Save as do
 * (`renameLayout`, `personEdit('layout.name')`): one undoable step named "Rename layout", the autosave written with the
 * new name. Before, the Rename set the name directly -- no history step, the autosave kept the old name. Mounted as
 * `pageSaveAsRename.test.ts` mounts the page (only the GPU and disc I/O replaced); IndexedDB is `fake-indexeddb`.
 */

vi.mock('../../src/renderer', () => ({ createRenderer: async () => ({
  backend: 'webgl2', resize: () => undefined, presentation: () => 'native', render: () => undefined,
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
  sourceRequest = () => ({ kind: 'http', baseUrl: '/maps' });
}, labelOf: (_entries: unknown, _stem: string, fallback: string) => fallback }));

/** A synthetic archive: a floor and nothing on it. */
async function syntheticArchive(stem: string): Promise<LoadedMap> {
  const { blankLibraryMap, floorMesh } = await import('../../src/forge/matchMap');
  return { ...blankLibraryMap(stem, 1000), path: `synthetic/${stem}`, name: stem, world: [floorMesh(1000)], props: [] } as unknown as LoadedMap;
}

const saveAsButton = (): HTMLButtonElement | undefined =>
  [...document.querySelectorAll<HTMLButtonElement>('.fx-modal .fx-saves footer button')].find((b) => b.textContent === 'Save as');
const prompt = (): HTMLFormElement | null => document.querySelector<HTMLFormElement>('.fx-modal form.fx-card');
const undoButton = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('[data-forge="undo"]')!;
const redoButton = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('[data-forge="redo"]')!;

/** Saves > Save as, the prompt answered with `name`. */
async function saveAs(name: string): Promise<void> {
  pressSaves(document);                                         // EDITOR-MAP T4: File > Open... (PR #6: the card that was Saves)
  await vi.waitFor(() => expect(saveAsButton()).toBeDefined(), { timeout: 3000 });
  saveAsButton()!.click();
  await vi.waitFor(() => expect(prompt()?.querySelector('h2')?.textContent).toBe('Save as'), { timeout: 3000 });   // PR #6: his Save as prompt's heading (the Open card's onSaveAs)
  const form = prompt()!;
  form.querySelector<HTMLInputElement>('input')!.value = name;
  form.dispatchEvent(new Event('submit', { cancelable: true }));
}

const renameButtonOf = (name: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll<HTMLLIElement>('.fx-modal .fx-saves li')].find((li) => li.textContent?.includes(name))
    ?.querySelector<HTMLButtonElement>('button:nth-of-type(2)') ?? undefined;

describe('LATER 843: Saves > Rename of the open layout renames it through the page\'s own edit', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    freshSavesDb();
    history.replaceState(null, '', '/forge');
    localStorage.clear();
    archiveEntries.length = 0;
    archiveEntries.push({ stem: 'MP2', path: 'synthetic/MP2', label: 'Frostfire', campaign: false });
    archiveLoad.mockReset().mockImplementation((stem) => syntheticArchive(stem));
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); vi.unstubAllGlobals(); });

  it('one undoable step named "Rename layout", the autosave written with the new name; undo takes it back', async () => {
    const { mountForge } = await import('../../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: (a) => { api = a; } });
    await vi.waitFor(() => expect(api.read().layout).not.toBeNull(), { timeout: 3000 });
    await saveAs('First');                                                   // the open layout is now the save "First"
    await vi.waitFor(() => expect(api.read().layout!.name).toBe('First'), { timeout: 3000 });
    await vi.waitFor(() => expect(renameButtonOf('First')?.textContent).toBe('Rename'), { timeout: 3000 });
    // An edit after the Save as, so the rename's step is not the Save as's own.
    expect(await api.execute('settings.set', { settings: { timeOfDay: 0.38 } }, api.read().revision)).toMatchObject({ ok: true });
    renameButtonOf('First')!.click();
    await vi.waitFor(() => expect(prompt()?.querySelector('h2')?.textContent).toBe('Rename this save'), { timeout: 3000 });
    const form = prompt()!;
    form.querySelector<HTMLInputElement>('input')!.value = 'Second';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(async () => expect((await storedSaves()).map((s) => s.name)).toContain('Second'), { timeout: 3000 });
    await vi.waitFor(() => expect(api.read().layout!.name, 'the open layout takes the name').toBe('Second'), { timeout: 3000 });
    expect(undoButton().title, 'the rename is the top undo step').toContain('Rename layout');
    await vi.waitFor(async () => expect((await readStoredList('autosave')).text ?? '').toMatch(/"name":\s*"Second"/), { timeout: 3000 });
    undoButton().click();
    await vi.waitFor(() => expect(api.read().layout!.name ?? '').toBe('First'), { timeout: 3000 });
  }, 60_000);
});
