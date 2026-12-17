// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import type { LoadedMap } from '../../src/loadMap';
// FC2-4: found and pressed through the contributor's editor (`./helpers/EDITOR-MAP.md`).
import { menuOpen, openMenu } from './helpers/editor';

const archiveLoad = vi.hoisted(() => vi.fn<(stem: string) => Promise<LoadedMap>>());
// Only the GPU and disc I/O are replaced (as `./operations.test.ts`): the editor, its notifier and its menu are real.
vi.mock('../../src/renderer', () => ({ createRenderer: async () => ({
  backend: 'webgl2', resize: () => undefined, presentation: () => 'native', render: () => undefined,
  setPresentation: () => undefined, setClearColor: () => undefined,
}) }));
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

/**
 * FUI.R19 (the batch review of 2026-10-26, R8-3; a browser adaptation, FG.R2): a refusal of the page's own is the
 * notifier's refused path -- a toast of kind refusal AND the assertive status line -- on the basic paths as `refuseEdit`
 * gives it: the Outliner sub-screen's locked placement (Place with no prop chosen retired with place mode, PR #5).
 */
describe('FUI.R19: the page\'s own refusals give the toast and the line', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    archiveLoad.mockReset().mockRejectedValue(new Error('No disc supplied'));
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); vi.unstubAllGlobals(); });

  const mount = async (): Promise<ForgeAgentApi> => {
    const { mountForge } = await import('../../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: (target) => { api = target; } });
    return api;
  };
  const toast = (): HTMLElement | null => document.querySelector<HTMLElement>('.fx-toast');

  // RETIRED with PR #5 (seat-forge, item A7): 'Place with no prop chosen' -- the Forge's owner removed place mode (OT.R112);
  // a toolbar button spawns at once and selects (`./spawnAtOnce.test.ts`), so no Place press remains to refuse.

  // PR #6 (the Forge's owner, OT.R112), 2026-12-06: the editor has no lock (lockedOf () => false; as operations.test.ts,
  // c77f3e9c59), so the locked placement's refusal (Delete on a locked Outliner row: the toast and the line) is no longer
  // held. What is kept: Cross on a placement's Outliner row selects it with no refusal (his rule), and the row's Delete
  // (Triangle) now takes the placement out, no refusal.
  it('the Outliner\'s placement: Cross selects it with no refusal (his rule); its Delete takes it out (no lock, PR #6)', async () => {
    const api = await mount();
    expect(await api.execute('spawn.place', { team: 'A', at: [10, 0, 10] }, api.read().revision)).toMatchObject({ ok: true });
    const row = (pick: (li: HTMLElement) => boolean): HTMLElement =>
      [...document.querySelectorAll<HTMLElement>('.fx-menu li')].find(pick)!;
    const outlinerScreen = (): void => {
      openMenu(document);                                               // map T1: Controls > Forge menu (M)
      row((li) => li.querySelector('.fx-menu-label')?.textContent === 'Outliner').click();
    };
    // The placement's row: the one with a Delete (Triangle) press.
    const placed = (): HTMLElement => row((li) => li.querySelector('.fx-menu-act[data-pad-press="remove"]') !== null);
    outlinerScreen();
    expect(placed(), 'the placement has its row').toBeDefined();
    placed().click();                                                   // Cross on the row
    expect(toast()?.dataset['kind'], 'no refusal').not.toBe('refusal');
    expect(api.read().selection, 'selected').toEqual(['spawn:0']);
    if (!menuOpen(document)) outlinerScreen();                          // Cross shut the menu (its card left in the hidden host)
    placed().querySelector<HTMLButtonElement>('.fx-menu-act[data-pad-press="remove"]')!.click();   // Triangle: Delete
    expect(toast()?.dataset['kind'], 'no refusal').not.toBe('refusal');
    await vi.waitFor(() => expect((api.read().layout as { spawns: unknown[] }).spawns).toHaveLength(0));
  }, 90_000);
});
