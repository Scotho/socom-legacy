// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoadedMap } from '../../src/loadMap';
import { freshSavesDb } from './fakeSaves';
import { pressMenubar } from './helpers/editor';

/**
 * The early tap (product track, a browser adaptation with no original -- the game has no editor): a press on the Forge's
 * shell while the renderer starts. Shadow's GPU trace at 1da70bdac (e2e `forgeMenuPointer.spec.ts` :51 and :97 on a real
 * GPU): the shell is on the page (the menu button drawn at 13562 ms) while `createRenderer` (WebGPU's async start) is
 * awaited, the tap lands at 13760 ms on a button with no listener yet, and the menu never opens; SwiftShader's WebGL2
 * starts at once and never shows it. Here the renderer's start is held open to make the press inside it on any host:
 * the press is held and pressed once the page is wired (`./shell/earlyPress`), the controls that act on the scene are
 * inert meanwhile, and the loading card says the Forge is starting.
 */

const rendererStart = vi.hoisted(() => ({ held: null as Promise<void> | null, fail: null as Error | null }));
vi.mock('../../src/renderer', () => ({ createRenderer: async () => {
  if (rendererStart.held) await rendererStart.held;
  if (rendererStart.fail) throw rendererStart.fail;
  return {
    backend: 'webgl2', resize: () => undefined, presentation: () => 'native', render: () => undefined,
    setPresentation: () => undefined, setClearColor: () => undefined,
  };
} }));
const archiveLoad = vi.hoisted(() => vi.fn<(stem: string) => Promise<LoadedMap>>());
const archiveEntries = vi.hoisted(() => [] as { stem: string; path: string; label: string; campaign: boolean }[]);
vi.mock('../../src/forge/archives', () => ({ Archives: class {
  onProgress = null;
  census = async () => null;   // the asset browser's counts (`Archives.census`): none here
  clips = async () => null;
  list = async () => ({ entries: archiveEntries, problems: [] });
  load = archiveLoad;
  props = async () => null;
  scriptNames = async () => null;
  sourceRequest = () => ({ kind: 'http', baseUrl: '/maps' });
}, labelOf: (_entries: unknown, _stem: string, fallback: string) => fallback }));

/** A synthetic archive: a floor and nothing on it. */
async function syntheticArchive(stem: string): Promise<LoadedMap> {
  const { blankLibraryMap, floorMesh } = await import('../../src/forge/matchMap');
  return { ...blankLibraryMap(stem, 1000), path: `synthetic/${stem}`, name: stem, world: [floorMesh(1000)], props: [] } as unknown as LoadedMap;
}

/** The renderer's start held until `release()`. */
function holdRenderer(): { release: () => void } {
  let release!: () => void;
  rendererStart.held = new Promise<void>((r) => { release = r; });
  return { release: () => release() };
}

const docksOff = (): boolean => document.body.classList.contains('fx-docks-off');
const loadingCard = (): HTMLElement | null => document.querySelector<HTMLElement>('.fx-loading');
/**
 * The controls held inert until wired: the placing tools' row, the viewport, Play. (Open is not on the toolbar at all since
 * LATER 1986: the old row leaves before the header joins the page; it is File > Open, EDITOR-MAP T3.)
 */
const sceneControls = (): (HTMLElement | null)[] => [
  document.querySelector<HTMLElement>('nav.fx-tools-row'),
  document.querySelector<HTMLElement>('main.fx-viewport'),
  document.querySelector<HTMLElement>('header.fx-top .fx-play'),
];
const openButton = (): HTMLButtonElement | null =>
  [...document.querySelectorAll<HTMLButtonElement>('header.fx-top button')].find((b) => b.title === 'Open a layout file') ?? null;

describe('the early tap: a press on the shell while the renderer starts is not lost', () => {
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
  afterEach(() => {
    rendererStart.held = null;
    rendererStart.fail = null;
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    vi.unstubAllGlobals();
  });

  /*
   * PR #6 (crispy): Controls and Docks left the toolbar for the View menu (the Forge's owner (crispy, OT.R112), 2026-11-25:
   * "remove these two buttons, put them in the dropdown menu View ... See Controls, and Toggle Docks"; page.ts keeps
   * `helpBtn` and `docksBtn` off the page), and the menu bar is drawn only once the page is wired (after the renderer's
   * await). Neither can be pressed while the renderer starts, so the three cases that pressed them then are retired:
   * "a toolbar button (Docks) pressed while the renderer starts is pressed once the page is wired", "Controls > "Forge menu
   * (M)" pressed while the renderer starts opens the forge menu once the page is wired (FC2-6)" and "Controls pressed while
   * the renderer starts opens its card on the editor's tab, and throws nothing (FC2-6)". No toolbar button that stays on
   * the toolbar once wired is left pressable meanwhile (the case below). What is left to hold: neither of
   * the two is on the page to take a press that would be lost, and once wired View's rows press them.
   */
  it('while the renderer starts Controls and Docks are not on the page (PR #6: View\'s rows); once wired, View presses them', async () => {
    const start = holdRenderer();
    const { mountForge } = await import('../../src/forge/page');
    const mounted = mountForge(document, {});
    await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelector('header.fx-top'), 'the shell is on the page while the renderer starts').not.toBeNull();
    for (const label of ['Controls', 'Docks']) expect(document.querySelector(`button[aria-label="${label}"]`), label).toBeNull();
    // LATER 1986 (was: the menu bar drawn only once wired, so the old toolbar row showed meanwhile): the menu bar is drawn
    // with the header, its menus not ready; a title pressed meanwhile is held and opened once the page is wired
    const bar = document.querySelector<HTMLElement>('header.fx-top nav.fx-menubar');
    expect(bar, 'the menu bar is on the page while the renderer starts').not.toBeNull();
    expect(bar!.dataset['ready'], 'its menus not ready while the renderer starts').toBeUndefined();
    const view = [...bar!.querySelectorAll<HTMLElement>('summary.fx-menubar-title')].find((t) => t.textContent?.trim() === 'View')!;
    view.click();
    expect(view.closest('details')!.open, 'a title pressed while the renderer starts is held').toBe(false);
    start.release();
    await mounted;
    expect(bar!.dataset['ready'], 'ready once wired').toBe('true');
    expect(view.closest('details')!.open, 'the held press opens View once wired').toBe(true);
    pressMenubar(document, 'View', 'Toggle Docks');
    expect(docksOff(), 'View > Toggle Docks: the docks off').toBe(true);
    pressMenubar(document, 'View', 'See Controls');
    expect(document.querySelector('.fx-help')!.closest<HTMLElement>('.fx-modal')!.hidden, 'View > See Controls: the card open').toBe(false);
  }, 60_000);

  it('the scene\'s controls are inert and the loading card says so while the renderer starts; neither once the page is wired', async () => {
    const start = holdRenderer();
    const { mountForge } = await import('../../src/forge/page');
    const mounted = mountForge(document, {});
    await new Promise((r) => setTimeout(r, 0));
    // LATER 1986: Open is never on the toolbar now -- the old row leaves before the header joins the page (File > Open)
    expect(openButton(), 'Open is not on the toolbar while the renderer starts').toBeNull();
    for (const c of sceneControls()) {
      expect(c, 'each scene control is on the page').not.toBeNull();
      expect(c!.hasAttribute('inert'), `${c!.className}: inert while the renderer starts`).toBe(true);
    }
    // PR #6: with Controls and Docks off the bar, a toolbar button left pressable while the renderer starts is one that
    // leaves the toolbar once wired (New and Saves, for his File menu): none that stays is pressable meanwhile.
    // (LATER 1986: the menu bar's own buttons are left out -- a press on its titles is held until ready, the case above)
    const pressable = [...document.querySelectorAll<HTMLButtonElement>('header.fx-top button')].filter((x) => !x.closest('[inert]') && !x.closest('nav.fx-menubar'));
    expect(loadingCard()!.hidden, 'the loading card is shown while the renderer starts').toBe(false);
    expect(document.querySelector('.fx-loading-title')!.textContent).toBe('Starting the Forge');
    start.release();
    await mounted;
    for (const x of pressable) expect(document.querySelector('header.fx-top')!.contains(x), `${x.textContent}: off the toolbar once wired`).toBe(false);
    for (const c of sceneControls()) expect(c!.hasAttribute('inert'), `${c!.className}: not inert once wired`).toBe(false);
    await vi.waitFor(() => expect(loadingCard()!.hidden, 'the loading card gone once the first layout is open').toBe(true), { timeout: 5000 });
    expect(docksOff(), 'nothing pressed: the docks stay shown').toBe(false);
  }, 60_000);

  it('a renderer that does not start hides the loading card and says so in the line; the page stops as before (review finding 2)', async () => {
    rendererStart.fail = new Error('no adapter');
    const { mountForge } = await import('../../src/forge/page');
    await expect(mountForge(document, {})).rejects.toThrow('no adapter');
    expect(loadingCard()!.hidden, 'never left saying "Starting the Forge"').toBe(true);
    const line = document.querySelector<HTMLElement>('.fx-status-msg')!;
    expect(line.textContent).toBe('the renderer did not start: no adapter');
    expect(line.classList.contains('is-bad'), 'said as a failure').toBe(true);
  }, 60_000);
});
