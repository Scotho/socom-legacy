// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Camera, Scene } from 'three';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import type { LoadedMap } from '../../src/loadMap';
import type { Layout } from '../../src/forge/layout';
import { freshSavesDb } from './fakeSaves';
import { pressMenubar, showTab, statusLine } from './helpers/editor';

/**
 * Cut deletes what Copy copied, and nothing else (the Forge review of 2026-12-22, row 43; product track, the editor's
 * own clipboard -- a browser adaptation). A bomb marker cannot be copied (one of each), but Copy counted it, Cut then
 * deleted it, and Paste found nothing it could place and ended without a word: the layout was saved without its bomb.
 * Each case failed first. The page is mounted as `./pageSavedGeometry.test.ts` mounts it (the GPU and the disc I/O
 * replaced).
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

const RECT = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
async function discMap(stem: string): Promise<LoadedMap> {
  const { blankLibraryMap, floorMesh } = await import('../../src/forge/matchMap');
  // One prop of the map's own (a crate), for the case that cuts a placement and a map prop together.
  return { ...blankLibraryMap(stem, 1000), path: `synthetic/${stem}`, name: stem, world: [floorMesh(1000)],
    props: [{ modelName: 'crate', parts: [floorMesh(4)], matrices: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), order: 0, alternate: false, facade: 0, lod: null, paths: ['world/crate'] }] } as unknown as LoadedMap;
}

describe('row 43: Cut does not delete a bomb marker that Paste cannot bring back', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    freshSavesDb();
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    archiveEntries.length = 0;
    archiveEntries.push({ stem: 'MP2', path: 'synthetic/MP2', label: 'Frostfire', campaign: false });
    archiveLoad.mockReset().mockImplementation((stem) => discMap(stem));
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); for (const e of Array.from(document.body.children)) e.remove(); vi.unstubAllGlobals(); });

  /** The Forge mounted on the blank floor as a Breach layout with its bomb's start placed and one spawn. */
  async function withBombAndSpawn() {
    const { mountForge } = await import('../../src/forge/page');
    const { layoutOfRecord } = await import('../../src/forge/record');
    let api: ForgeAgentApi | null = null;
    await mountForge(document, { onAgentReady: (a) => { api = a; } });
    await vi.waitFor(() => expect(api).not.toBeNull());
    await vi.waitFor(() => expect(api!.status().map).toMatch(/^(blank:|MP)/));
    for (const e of document.querySelectorAll<HTMLElement>('.fx-viewport, .fx-input')) e.getBoundingClientRect = () => RECT;
    const run = async (operation: string, args: Record<string, unknown>): Promise<void> => {
      const answer = await api!.execute(operation, args, api!.read().revision);
      expect(answer, `${operation}: ${JSON.stringify(answer).slice(0, 400)}`).toMatchObject({ ok: true });
    };
    const layout = (): Layout => layoutOfRecord(JSON.parse(JSON.stringify(api!.read().layout)));
    await run('type.set', { type: 1 });
    await run('bomb.place', { kind: 'start', at: [0, 0, 0] });
    await run('spawn.place', { team: 'A', at: [50, 0, 50] });
    await vi.waitFor(() => expect(layout().spawns).toHaveLength(1));
    expect(layout().objectives?.bomb, 'the bomb, as placed').toBeDefined();
    return { run, layout };
  }

  it('a bomb marker cut with a spawn: the spawn goes, the bomb marker stays, and it is said', async () => {
    const { run, layout } = await withBombAndSpawn();
    const bomb = JSON.stringify(layout().objectives!.bomb);
    await run('selection.set', { refs: ['bomb:start:0', 'spawn:0'] });
    pressMenubar(document, 'Edit', 'Cut');
    await vi.waitFor(() => expect(layout().spawns).toHaveLength(0));
    expect(JSON.stringify(layout().objectives?.bomb), 'the bomb marker, not cut').toBe(bomb);
    // Paste brings back what was cut: the spawn.
    pressMenubar(document, 'Edit', 'Paste');
    await vi.waitFor(() => expect(layout().spawns).toHaveLength(1));
    expect(JSON.stringify(layout().objectives?.bomb)).toBe(bomb);
  }, 90_000);

  it('a bomb marker cut alone: nothing is deleted, and the status line says why', async () => {
    const { run, layout } = await withBombAndSpawn();
    const bomb = JSON.stringify(layout().objectives!.bomb);
    await run('selection.set', { refs: ['bomb:start:0'] });
    pressMenubar(document, 'Edit', 'Cut');
    await vi.waitFor(() => expect(statusLine(document).textContent).toMatch(/one of each bomb marker/));
    expect(JSON.stringify(layout().objectives?.bomb), 'the bomb marker, not cut').toBe(bomb);
    expect(layout().spawns).toHaveLength(1);
  }, 90_000);
  it('a FOLDER that holds a bomb marker and a spawn, cut: the spawn goes; the folder stays with its bomb marker', async () => {
    // The reader's second point at bed4b24660: Cut of a picked folder went to the folder's own delete, which takes
    // everything under it, copied or not -- the bomb marker with it, and Paste could not bring that back.
    const { run, layout } = await withBombAndSpawn();
    const bomb = JSON.stringify(layout().objectives!.bomb);
    const withFolder = { ...JSON.parse(JSON.stringify(layout())), folders: [{ name: 'Site' }], tree: [['bomb:start:0', 'folder:0'], ['spawn:0', 'folder:0']] } as Layout;
    const { recordOfLayout } = await import('../../src/forge/record');
    await run('layout.import', { layout: recordOfLayout(withFolder, 'Folder') });
    await vi.waitFor(() => expect(layout().folders).toHaveLength(1));
    showTab(document, 'object');                                  // the Outliner's tab
    const row = document.querySelector<HTMLElement>('.fx-outliner li.fx-folder-row:not(.fx-map-kind)');
    expect(row, 'the folder has a row in the Outliner').not.toBeNull();
    row!.click();                                                 // the folder picked, with what it holds
    pressMenubar(document, 'Edit', 'Cut');
    await vi.waitFor(() => expect(layout().spawns).toHaveLength(0));
    expect(JSON.stringify(layout().objectives?.bomb), 'the bomb marker, not cut').toBe(bomb);
    expect(layout().folders, 'the folder stays: it still holds what was not copied').toHaveLength(1);
  }, 90_000);
  it('ONE placement and ONE map prop picked, cut: the placement goes (and Paste brings it back); the map prop is not hidden', async () => {
    // The same fault as with the bomb marker, on the base too (the second reader's case): the cut lets the map prop go
    // -- a map prop's hiding is not a cut -- which leaves one placement of a group of two, and the delete then read a
    // single selection nobody had set: Copy said "copied 1", nothing was deleted, and Paste made a second one.
    const { mountForge } = await import('../../src/forge/page');
    const { layoutOfRecord } = await import('../../src/forge/record');
    let api: ForgeAgentApi | null = null;
    await mountForge(document, { onAgentReady: (a) => { api = a; } });
    await vi.waitFor(() => expect(api).not.toBeNull());
    await vi.waitFor(() => expect(api!.status().map).toMatch(/^(blank:|MP)/));
    for (const e of document.querySelectorAll<HTMLElement>('.fx-viewport, .fx-input')) e.getBoundingClientRect = () => RECT;
    const run = async (operation: string, args: Record<string, unknown>): Promise<void> => {
      const answer = await api!.execute(operation, args, api!.read().revision);
      expect(answer, `${operation}: ${JSON.stringify(answer).slice(0, 400)}`).toMatchObject({ ok: true });
    };
    const layout = (): Layout => layoutOfRecord(JSON.parse(JSON.stringify(api!.read().layout)));
    await run('layout.base', { base: { kind: 'map', archive: 'MP2' } });
    await vi.waitFor(() => expect(api!.status().map).toBe('MP2'));
    await run('spawn.place', { team: 'A', at: [50, 0, 50] });
    await vi.waitFor(() => expect(layout().spawns).toHaveLength(1));
    await run('selection.set', { refs: ['spawn:0'] });
    // The map's own prop added to the selection from its Outliner row (Ctrl-click), its kind unfolded first.
    showTab(document, 'object');
    const kind = (): HTMLElement | null => document.querySelector<HTMLElement>('.fx-outliner li[data-map-kind="mapProps"]');
    expect(kind(), 'the Outliner lists the map\'s props').not.toBeNull();
    if (kind()!.getAttribute('aria-expanded') !== 'true') kind()!.click();
    const prop = (): HTMLElement | null => document.querySelector<HTMLElement>('.fx-outliner li[data-map-prop]');
    expect(prop(), 'the map\'s crate has a row').not.toBeNull();
    prop()!.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    await vi.waitFor(() => expect(prop()!.classList.contains('is-on'), 'the map prop is picked beside the spawn').toBe(true));
    pressMenubar(document, 'Edit', 'Cut');
    await vi.waitFor(() => expect(layout().spawns, 'the placement is cut').toHaveLength(0));
    expect(layout().hidden ?? [], 'the map prop is not hidden: its hiding is not a cut').toEqual([]);
    pressMenubar(document, 'Edit', 'Paste');
    await vi.waitFor(() => expect(layout().spawns, 'Paste brings the one spawn back, not a second').toHaveLength(1));
  }, 90_000);
});
