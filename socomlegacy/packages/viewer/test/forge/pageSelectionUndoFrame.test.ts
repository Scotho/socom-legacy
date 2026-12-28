// @vitest-environment jsdom
import { Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import type { LoadedMap } from '../../src/loadMap';
import type { ScatterDeps } from '../../src/forge/scatterBrush';
import { freshSavesDb } from './fakeSaves';

/**
 * Issue #1083 (LATER 2459; product track, a browser adaptation with no original -- the game has no editor): the Forge's
 * selection is an undo step of its own (the Forge's owner (crispy, OT.R112), 2026-11-15: "any selection pattern should
 * be part of the undo"), noted one animation frame after the click (`page.ts` `noteSelectionSoon`). An edit made inside
 * that frame (`e2e/forgeEditor.spec.ts` :91 types the group's X straight after the Shift-click) kept the step before it
 * with the selection BEFORE the Shift-click (`history.ts` `recordEdit` retargets `picked`, not the page's `sel`
 * record, which `applySel` prefers), so Undo put one spawn back of the two -- red at :110 on a slow software-rendered
 * box, green when a frame fell between the click and the edit. The frames are this test's own (`requestAnimationFrame`
 * queued, run by `frame()`), so the ordering is forced both ways. The page is mounted as `pageHideSave.test.ts` mounts it.
 *
 * The fix's review (F1, at a5b477ea7d): a placement selects its new object BEFORE its edit (`page.ts` `dropStart`'s
 * `select(s.r)`, then `dropEnd`'s `personEdit`), so noting the waiting selection at `personEdit` recorded that object
 * as a Select step on the layout before it was placed -- one Undo left nothing selected, and one more step stood
 * between the placement and the start. The placement's cases: a toolbar button's (`spawnAtCentre`) and an asset tile
 * dragged onto the viewport (`dragPlaceDrop`), each with the frames running as a page's do.
 */

/** The page's own gizmo, driven by its events: jsdom has no ray to grab a handle with (`transformStubsSwitch.test.ts`'s way). */
const gizmos = vi.hoisted(() => [] as { object?: { position: { x: number } }; dispatchEvent(e: { type: string; value?: boolean }): void }[]);
vi.mock('three/examples/jsm/controls/TransformControls.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('three/examples/jsm/controls/TransformControls.js')>();
  class Recorded extends real.TransformControls {
    constructor(...args: ConstructorParameters<typeof real.TransformControls>) {
      super(...args);
      if (!/geometry[\\/]editor\.ts/.test(new Error().stack ?? '')) gizmos.push(this as unknown as (typeof gizmos)[number]);
    }
  }
  return { ...real, TransformControls: Recorded };
});
/** The page's own scatter brush, by what the page hands it: jsdom has no ground to drag it over. */
const brushes = vi.hoisted(() => [] as ScatterDeps[]);
vi.mock('../../src/forge/scatterBrush', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/forge/scatterBrush')>();
  class Recorded extends real.ScatterBrush {
    constructor(deps: ScatterDeps) { super(deps); brushes.push(deps); }
  }
  return { ...real, ScatterBrush: Recorded };
});
vi.mock('../../src/renderer', () => ({ createRenderer: async () => ({
  backend: 'webgl2', resize: () => undefined, presentation: () => 'native', render: () => undefined,
  setPresentation: () => undefined, setClearColor: () => undefined,
}) }));
const archiveLoad = vi.hoisted(() => vi.fn<(stem: string) => Promise<LoadedMap>>());
/** The served tree's maps: none, but for the tile drag's case (a synthetic MP2 whose props are the Assets panel's tiles). */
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

/** The seeded autosave: the blank floor with a SEAL spawn and a Terrorist spawn, as the spec places them. */
const LAYOUT = JSON.stringify({
  forge: 1,
  name: 'Two spawns',
  base: { kind: 'blank', library: 'floor' },
  pieces: [],
  spawns: [{ team: 'A', p: [-40, 0, 10], yaw: 0 }, { team: 'B', p: [60, 0, -20], yaw: 0 }],
  camera: { x: 10, y: 80, z: 40, yaw: 15, pitch: -20 },
});

describe('issue #1083: Undo after an edit made within a frame of a Shift-click puts both rows back', () => {
  let queued: FrameRequestCallback[] = [];
  let clock = 0;
  /** One rendered frame of the page: every callback asked for, at the next 60 Hz instant. */
  const frame = (): void => { clock += 1000 / 60; for (const cb of queued.splice(0)) cb(clock); };
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    queued = []; clock = performance.now();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { queued.push(cb); return queued.length; });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { if (id > 0 && id <= queued.length) queued[id - 1] = () => undefined; });
    if (!('scrollIntoView' in Element.prototype)) Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
    freshSavesDb();
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    localStorage.setItem('s2u-forge-layout', LAYOUT);
    archiveEntries.length = 0;
    archiveLoad.mockReset().mockRejectedValue(new Error('No disc supplied'));
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); vi.unstubAllGlobals(); });

  async function mounted(): Promise<ForgeAgentApi> {
    const { mountForge } = await import('../../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: (a) => { api = a; } });
    expect(api.read().ready).toBe(true);
    for (let i = 0; i < 5; i++) frame();
    return api;
  }
  const spawnRows = (): HTMLLIElement[] => [...document.querySelectorAll<HTMLLIElement>('.fx-outliner li.fx-team-a, .fx-outliner li.fx-team-b')];
  const selectedRows = (): number => document.querySelectorAll('.fx-outliner li.is-on').length;
  /** A press on a row as a mouse makes it: the pointer down and up, then the click (each read at the press, rows redrawn). */
  const press = (row: HTMLElement, shiftKey = false): void => {
    row.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true, cancelable: true, shiftKey }));
    row.dispatchEvent(new MouseEvent('pointerup', { button: 0, bubbles: true, cancelable: true, shiftKey }));
    row.dispatchEvent(new MouseEvent('click', { button: 0, bubbles: true, cancelable: true, shiftKey }));
  };
  /** The spec's `x.fill('400'); x.blur()`: the Inspector's first field (the group centre's X) typed and committed. */
  const typeX = (value: string): HTMLInputElement => {
    const x = document.querySelector<HTMLInputElement>('.fx-inspector .fx-field input')!;
    x.value = value;
    x.dispatchEvent(new Event('input', { bubbles: true }));
    x.dispatchEvent(new Event('change', { bubbles: true }));
    return x;
  };
  /**
   * The toolbar's Undo, waited out: the step's layout placed again and its selection put back (`restore`'s toast, last).
   * The frames run while it waits, as a page's do (a map's pieces placed again wait on them); the toast cleared first, so
   * the one waited for is this Undo's.
   */
  const undo = async (): Promise<void> => {
    const toast = (): string => document.querySelector('.fx-toast')?.textContent ?? '';
    document.querySelectorAll('.fx-toast').forEach((t) => { t.textContent = ''; });
    document.querySelector<HTMLButtonElement>('header.fx-top button[data-forge="undo"]')!.click();
    await vi.waitFor(() => { if (!/^Undone/.test(toast())) frame(); expect(toast()).toMatch(/^Undone/); }, { timeout: 10_000 });
    frame();
  };

  async function shiftClickThenEdit(frameBetween: boolean): Promise<void> {
    await mounted();
    expect(spawnRows()).toHaveLength(2);
    press(spawnRows()[0]!);
    frame();                                                    // the first click's selection step noted
    press(spawnRows()[1]!, true);
    expect(selectedRows(), 'the Shift-click holds both rows').toBe(2);
    if (frameBetween) frame();                                  // a frame between the Shift-click and the edit
    const x = typeX('400');
    frame();                                                    // the frame the Shift-click's note waited for, after the edit
    expect(x.value).toBe('400');
    expect(selectedRows()).toBe(2);
    await undo();
    expect(selectedRows(), 'Undo puts back the selection the edit was made on: both rows').toBe(2);
  }

  it('the edit typed inside the Shift-click\'s frame (the box\'s red at :110): Undo selects both rows', async () => {
    await shiftClickThenEdit(false);
  }, 90_000);

  it('a frame between the Shift-click and the edit (the green runs): Undo selects both rows', async () => {
    await shiftClickThenEdit(true);
  }, 90_000);

  const undoButton = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('header.fx-top button[data-forge="undo"]')!;
  /** The selected rows by their team classes (`fx-team-a`, `fx-team-b`), or `piece` for a placed piece's row. */
  const selectedKinds = (): string[] => [...document.querySelectorAll<HTMLLIElement>('.fx-outliner li.is-on')]
    .map((li) => (li.classList.contains('fx-team-a') ? 'A' : li.classList.contains('fx-team-b') ? 'B' : 'piece'));
  /** Undo pressed until there is nothing left to undo: how many steps that took. */
  const undosToStart = async (): Promise<number> => {
    let n = 0;
    while (!undoButton().disabled && n < 10) { await undo(); n++; }
    return n;
  };
  /** A spawn placed from the toolbar's Spawn list (`spawnAtCentre`, the e2e's `pressPlacingTool`): the list, then its button. */
  const placeSpawnFromToolbar = async (team: 'A' | 'B'): Promise<void> => {
    const rows = spawnRows().length;
    press(document.querySelector<HTMLButtonElement>('.fx-tools-row [data-command-menu="spawn"]')!);
    for (let i = 0; i < 3; i++) frame();
    const button = [...document.querySelectorAll<HTMLButtonElement>('.fx-tool-menu-list[aria-label="Spawn"] button.fx-tool')]
      .find((b) => b.title.startsWith(`Place a team ${team} spawn`));
    expect(button, `the toolbar's team ${team} spawn button`).toBeTruthy();
    press(button!);
    await vi.waitFor(() => expect(spawnRows()).toHaveLength(rows + 1));
    for (let i = 0; i < 3; i++) frame();
  };

  it('F1: a spawn placed from the toolbar with the Terrorist selected -- one Undo takes it back and selects the Terrorist again', async () => {
    localStorage.setItem('s2u-forge-layout', JSON.stringify({ ...JSON.parse(LAYOUT) as object, spawns: [{ team: 'B', p: [60, 0, -20], yaw: 0 }] }));
    await mounted();
    expect(spawnRows()).toHaveLength(1);
    press(spawnRows()[0]!);                                     // the Terrorist spawn selected
    for (let i = 0; i < 3; i++) frame();                        // its Select step noted
    await placeSpawnFromToolbar('A');
    expect(selectedKinds(), 'the placed SEAL spawn selected').toEqual(['A']);
    expect(undoButton().title, 'the step on top is the placement').toMatch(/^Undo: Place/);
    await undo();
    expect(spawnRows(), 'one Undo takes the SEAL spawn back').toHaveLength(1);
    expect(selectedKinds(), 'and puts back the selection it was placed on').toEqual(['B']);
    expect(await undosToStart() + 1, 'the select and the placement: two steps from the start').toBe(2);
  }, 90_000);

  it('F1: an asset tile dragged onto the viewport with the SEAL selected -- one Undo takes the piece back and selects the SEAL again', async () => {
    archiveEntries.push({ stem: 'MP2', path: 'synthetic/MP2', label: 'Frostfire', campaign: false });
    const loaded = new Map<string, Promise<LoadedMap>>();
    archiveLoad.mockReset().mockImplementation((stem) => {
      let p = loaded.get(stem);
      if (!p) { p = syntheticArchive(stem, ['crate', 'barrel']); loaded.set(stem, p); }
      return p;
    });
    await mounted();                                           // the seeded blank floor, its history untouched
    // The props list's map (`page.ts` `paletteSel`): the served MP2's props as the Assets panel's tiles.
    const palette = document.querySelector<HTMLSelectElement>('select[title="The archive whose props fill the list"]')!;
    await vi.waitFor(() => expect([...palette.options].map((o) => o.value)).toContain('MP2'));
    palette.value = 'MP2';
    palette.dispatchEvent(new Event('change'));
    const tile = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-forge-panel="asset-browser"] ul.fx-assets > li[data-asset="MP2:barrel"]');
    await vi.waitFor(() => { frame(); expect(tile()).not.toBeNull(); }, { timeout: 10_000 });
    for (let i = 0; i < 5; i++) frame();
    await placeSpawnFromToolbar('A');
    await placeSpawnFromToolbar('B');
    press(spawnRows().find((li) => li.classList.contains('fx-team-a'))!);   // the SEAL spawn selected
    for (let i = 0; i < 3; i++) frame();                        // its Select step noted
    expect(selectedKinds()).toEqual(['A']);
    const pieces = (): number => document.querySelectorAll('.fx-outliner li[data-user-prop]:not(.fx-team-a):not(.fx-team-b)').length;
    const piecesBefore = pieces();
    // The tile's own pointer drag (`page.ts`: past 6 px it is a drag; over the viewport its spawn begins, `dragPlaceEnter`;
    // a release there keeps it, `dragPlaceDrop`), frames running while it is held, as a page's do.
    const input = document.querySelector<HTMLElement>('.fx-input')!;
    input.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) });
    // jsdom has no pointer capture; the gizmo (three's TransformControls, on the viewport) releases it at every pointerup.
    Object.assign(input, { setPointerCapture: () => undefined, releasePointerCapture: () => undefined, hasPointerCapture: () => false });
    const pick = tile()!.querySelector<HTMLElement>('button.fx-asset-pick') ?? tile()!;
    pick.dispatchEvent(new MouseEvent('pointerdown', { button: 0, buttons: 1, clientX: 900, clientY: 100, bubbles: true, cancelable: true }));
    input.dispatchEvent(new MouseEvent('pointermove', { button: 0, buttons: 1, clientX: 400, clientY: 300, bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(pieces()).toBe(piecesBefore + 1));
    for (let i = 0; i < 3; i++) frame();
    input.dispatchEvent(new MouseEvent('pointermove', { button: 0, buttons: 1, clientX: 410, clientY: 310, bubbles: true, cancelable: true }));
    input.dispatchEvent(new MouseEvent('pointerup', { button: 0, buttons: 0, clientX: 410, clientY: 310, bubbles: true, cancelable: true }));
    // The drag's end swallows the one click a browser fires after it, for one task (`page.ts` `endTileDrag`): a person's
    // next click comes after it.
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 3; i++) frame();
    expect(pieces(), 'the barrel kept where it was let go').toBe(piecesBefore + 1);
    expect(selectedKinds(), 'the placed barrel selected').toEqual(['piece']);
    expect(undoButton().title, 'the step on top is the placement').toMatch(/^Undo: Place/);
    await undo();
    expect(pieces(), 'one Undo takes the barrel back').toBe(piecesBefore);
    expect(selectedKinds(), 'and puts back the selection it was placed on').toEqual(['A']);
    await undo();
    expect(selectedKinds(), 'the next Undo is the SEAL\'s select: the Terrorist, as placed, selected again').toEqual(['B']);
  }, 90_000);

  it('a drag of two map props is one step: one Undo puts both back, selected (the review of f7dcc2faf7, F1)', async () => {
    archiveEntries.push({ stem: 'MP2', path: 'synthetic/MP2', label: 'Frostfire', campaign: false });
    const map = syntheticArchive('MP2', ['crate', 'barrel']);
    archiveLoad.mockReset().mockImplementation(() => map);
    const api = await mounted();
    expect(await api.execute('layout.base', { base: { kind: 'map', archive: 'MP2' } }, api.read().revision)).toMatchObject({ ok: true });
    const rows = (): HTMLLIElement[] => [...document.querySelectorAll<HTMLLIElement>('.fx-outliner li[data-map-prop]')];
    const picked = (): string[] => rows().filter((li) => li.classList.contains('is-on')).map((li) => li.dataset['mapProp']!).sort();
    // The Outliner keeps the map's kinds folded until one is opened (`page.ts` `openMapKinds`), and a folded kind draws no rows.
    const props = (): HTMLLIElement | null => document.querySelector<HTMLLIElement>('.fx-outliner li[data-map-kind="mapProps"]');
    await vi.waitFor(() => { frame(); expect(props()).not.toBeNull(); }, { timeout: 10_000 });
    props()!.click();
    await vi.waitFor(() => { frame(); expect(rows()).toHaveLength(2); }, { timeout: 10_000 });
    const keys = rows().map((li) => li.dataset['mapProp']!).sort();
    const click = (key: string, ctrlKey = false): void => {
      rows().find((li) => li.dataset['mapProp'] === key)!.dispatchEvent(new MouseEvent('click', { button: 0, bubbles: true, cancelable: true, ctrlKey }));
      for (let i = 0; i < 3; i++) frame();                      // its Select step noted
    };
    click(keys[0]!); click(keys[1]!, true);
    expect(picked(), 'both map props selected').toEqual(keys);
    const before = undoButton().title;
    // The drag as a browser makes it: the button down, a move, then the button up -- the window hears it before the gizmo does.
    const input = document.querySelector<HTMLElement>('.fx-input')!, gizmo = gizmos.at(-1)!;
    const pointer = (type: string): void => { input.dispatchEvent(new MouseEvent(type, { button: 0, bubbles: true, cancelable: true })); };
    Object.assign(input, { setPointerCapture: () => undefined, releasePointerCapture: () => undefined, hasPointerCapture: () => false });
    pointer('pointerdown');
    gizmo.dispatchEvent({ type: 'dragging-changed', value: true });
    gizmo.object!.position.x += 40;
    gizmo.dispatchEvent({ type: 'objectChange' });
    frame();
    pointer('pointerup');
    gizmo.dispatchEvent({ type: 'dragging-changed', value: false });
    for (let i = 0; i < 3; i++) frame();
    const pieces = (): number => document.querySelectorAll('.fx-outliner li[data-user-prop]:not(.fx-team-a):not(.fx-team-b)').length;   // not the two spawns
    expect(pieces(), 'both are the layout\'s own pieces now').toBe(2);
    expect(undoButton().title).not.toBe(before);
    await undo();
    expect(pieces(), 'one Undo puts the map\'s props back').toBe(0);
    expect(picked(), 'and selects the two again').toEqual(keys);
    expect(undoButton().title, 'the next step is the one before the drag').toBe(before);
  }, 90_000);

  // The second reader of 4fa598b334: the erase renames the pieces after it (`piece:N` counts), and the release's own note then
  // recorded the renamed selection on the layout as it was before the stroke. `frames` is the stroke that waits for a prop it is
  // still making: frames run between its release and its edit.
  it.each([[0], [2]])('a scatter erase before the selected piece is one step: one Undo puts it back and the same piece selected (%i frames before its edit)', async (frames) => {
    archiveEntries.push({ stem: 'MP2', path: 'synthetic/MP2', label: 'Frostfire', campaign: false });
    const map = syntheticArchive('MP2', ['crate', 'barrel']);
    archiveLoad.mockReset().mockImplementation(() => map);
    localStorage.setItem('s2u-forge-layout', JSON.stringify({ ...JSON.parse(LAYOUT) as object, spawns: [],
      pieces: [-80, 0, 80].map((x) => ({ asset: 'MP2:crate', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1] })) }));
    await mounted();
    const rows = (): HTMLLIElement[] => [...document.querySelectorAll<HTMLLIElement>('.fx-outliner li[data-user-prop]')];
    await vi.waitFor(() => { frame(); expect(rows()).toHaveLength(3); }, { timeout: 10_000 });
    const x = (): string => document.querySelector<HTMLInputElement>('.fx-inspector .fx-field input')!.value;
    const brush = brushes.at(-1)!;
    const placed = brush.nearby(new Vector3(), Number.POSITIVE_INFINITY, null).map(({ r }) => r).sort((a, b) => a.position.x - b.position.x);
    expect(placed).toHaveLength(3);
    // the piece at 80 selected in the Outliner: which row it is, by the X the Inspector shows
    for (const row of [0, 1, 2]) {
      press(rows()[row]!);
      for (let i = 0; i < 3; i++) frame();
      if (Number(x()) === 80) break;
    }
    expect(Number(x())).toBe(80);
    const before = undoButton().title;
    const input = document.querySelector<HTMLElement>('.fx-input')!;
    const pointer = (type: string): void => { input.dispatchEvent(new MouseEvent(type, { button: 0, bubbles: true, cancelable: true })); };
    Object.assign(input, { setPointerCapture: () => undefined, releasePointerCapture: () => undefined, hasPointerCapture: () => false });
    pointer('pointerdown');
    brush.erase([placed[0]!]);
    frame();
    pointer('pointerup');
    for (let i = 0; i < frames; i++) frame();
    brush.commit(0, 1);
    for (let i = 0; i < 3; i++) frame();
    expect(rows(), 'one piece erased').toHaveLength(2);
    expect(Number(x()), 'the selected piece still selected').toBe(80);
    await undo();
    expect(rows(), 'one Undo puts it back').toHaveLength(3);
    expect(Number(x()), 'and the same piece is selected').toBe(80);
    expect(undoButton().title, 'the next step is the one before the stroke').toBe(before);
  }, 90_000);
});

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
/** A synthetic map archive: a floor and its props (`pagePanels.test.ts`'s), so the Assets panel lists a tile a prop. */
async function syntheticArchive(stem: string, models: readonly string[]): Promise<LoadedMap> {
  const { blankLibraryMap, floorMesh } = await import('../../src/forge/matchMap');
  return {
    ...blankLibraryMap(stem, 1000), path: `synthetic/${stem}`, name: stem, world: [floorMesh(1000)],
    props: models.map((modelName) => ({ modelName, parts: [floorMesh(4)], matrices: IDENTITY.slice(), order: 0, alternate: false, facade: 0, lod: null, paths: [`world/${modelName}`] })),
  } as LoadedMap;
}
