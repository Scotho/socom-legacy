// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ForgeAgentApi } from '../src/forge/agent/api';
import type { CreatorLayoutRecord } from '../src/forge/record';
import { FORGE_LAYOUT_KEY, FORGE_VIEW_KEY, pageSettings } from '../src/pageStore';
import { saveNamed } from '../src/forge/saves';
import { freshSavesDb, readStoredList, writeStoredSaves } from './forge/fakeSaves';
import type { LoadedMap } from '../src/loadMap';
import { menuRow, openMenu, pressSaves, pressForgeMenu, pressMenubar } from './forge/helpers/editor';   // FC2-4: his editor's ways in (EDITOR-MAP.md)

const archiveLoad = vi.hoisted(() => vi.fn<(stem: string) => Promise<LoadedMap>>());
const archiveEntries = vi.hoisted(() => [] as { stem: string; path: string; label: string; campaign: boolean }[]);
const archiveCensus = vi.hoisted(() => vi.fn<(stem: string) => Promise<unknown>>());

// Only the GPU and disc I/O are replaced. The mounted editor, pieces, selection, serializers and history are real.
vi.mock('../src/renderer', () => ({ createRenderer: async () => ({
  backend: 'webgl2', resize: () => undefined, presentation: () => 'native', render: () => undefined,
  setPresentation: () => undefined, setClearColor: () => undefined,
}) }));
vi.mock('../src/forge/archives', () => ({ Archives: class {
  onProgress = null;
  clips = async () => null;
  list = async () => ({ entries: archiveEntries, problems: [] });
  load = archiveLoad;
  census = archiveCensus;
  props = async () => null;
  scriptNames = async () => null;
  sourceRequest = () => ({ kind: 'http', baseUrl: '/maps' });
}, labelOf: (_entries: unknown, _stem: string, fallback: string) => fallback }));

describe('mounted Forge agent facade', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    freshSavesDb();                                                 // R3-B: the page's lists are in IndexedDB
    archiveLoad.mockReset().mockRejectedValue(new Error('No disc supplied'));
    archiveEntries.length = 0;
    archiveCensus.mockReset().mockResolvedValue(null);
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); vi.unstubAllGlobals(); });
  it('uses normal saved Settings, one undo per lighting drag, and a true Original reset of legacy dimming', async () => {
    document.body.replaceChildren();
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: target => { api = target; } });
    expect(document.querySelector('[aria-label="Lighting experiment"]')).toBeNull();
    const slider = document.querySelector<HTMLInputElement>('[aria-label="Night to day"]')!;
    // PR #6 (the Forge's owner, 2026-11-25: "remove the inline resets"): no Original beside the slider; on a blank floor
    // (no map's Lighting group, so no group Reset) the person's Original is START's Night / day row (`menuAct: 'original'`).
    const pressOriginal = (): void => { openMenu(document); menuRow(document, 'setting-timeOfDay').click(); };
    // A new blank floor opens at its Original: full day (the owner, 2026-11-06).
    expect(api.read().layout!.settings?.timeOfDay).toBe(1);
    expect(api.read().canUndo).toBe(false);
    for (const value of ['0.8', '0.4', '0']) { slider.value = value; slider.dispatchEvent(new Event('input')); }
    slider.dispatchEvent(new Event('change'));
    expect(api.read().layout!.settings).toMatchObject({ timeOfDay: 0 });
    expect(await api.execute('undo', {}, api.read().revision)).toMatchObject({ ok: true });
    expect(api.read().layout!.settings?.timeOfDay).toBe(1);
    expect(api.read().canUndo).toBe(false);
    expect(await api.execute('redo', {}, api.read().revision)).toMatchObject({ ok: true });
    expect(api.read().layout!.settings?.timeOfDay).toBe(0);
    // A layout with no saved time (an older one, or legacy dimming): its thumb at Day, an explicit click there activates
    // daylight even when the native range sends no input/change.
    expect(await api.execute('settings.set', { settings: { timeOfDay: null, light: 0.4 } }, api.read().revision)).toMatchObject({ ok: true });
    // The legacy brightness is the Environment panel's read-only row since lighting moved there (World tab).
    expect(document.querySelector('.fx-environment')!.textContent).toMatch(/legacy brightness/i);
    slider.value = '1';
    slider.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true }));
    slider.dispatchEvent(new MouseEvent('pointerup', { button: 0, bubbles: true }));
    expect(api.read().layout!.settings?.timeOfDay).toBe(1);
    // FP-1b (REVIEW-C 20, the keyup path restored): the keyboard's End at Day activates daylight as the click does, the
    // native range sending no input/change (`lightIn`'s keyup, FDL-1); a key that moves no range activates nothing.
    expect(await api.execute('settings.set', { settings: { timeOfDay: null, light: 0.4 } }, api.read().revision)).toMatchObject({ ok: true });
    slider.value = '1';
    slider.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', bubbles: true }));
    expect(api.read().layout!.settings?.timeOfDay ?? null).toBeNull();
    slider.dispatchEvent(new KeyboardEvent('keyup', { key: 'End', bubbles: true }));
    expect(api.read().layout!.settings?.timeOfDay).toBe(1);
    expect(await api.execute('settings.set', { settings: { timeOfDay: null, light: 0.4 } }, api.read().revision)).toMatchObject({ ok: true });
    // Original: the legacy dimmer cleared, and on a blank floor full day again.
    pressOriginal();
    expect(api.read().layout!.settings).toMatchObject({ timeOfDay: 1 });
    expect(api.read().layout!.settings?.light ?? 1).toBe(1);
  }, 90_000);
  it('left drag stays with the active tool and does not turn the camera; a placing tool spawns at once, a click after it places nothing', async () => {
    document.body.replaceChildren();
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: target => { api = target; } });
    const view = api.read().view as { camera: { yaw: number } };
    const input = document.querySelector<HTMLElement>('.fx-input')!;
    input.setPointerCapture = vi.fn(); input.releasePointerCapture = vi.fn();
    input.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 } as DOMRect);
    const pointer = (type: string, x: number, y: number) => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
      Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
      input.dispatchEvent(e);
    };
    const before = api.read();
    pointer('pointerdown', 400, 300); pointer('pointermove', 460, 320); pointer('pointerup', 460, 320);
    const afterDrag = api.read();
    expect(afterDrag.layout).toEqual(before.layout);
    expect(afterDrag.canUndo).toBe(false);
    expect(afterDrag.revision).toBe(before.revision);
    expect((afterDrag.view as typeof view).camera.yaw).toBe(view.camera.yaw);
    // PR #5 (OT.R112: place mode removed, page.ts `spawnAtCentre`): the tool's press spawns at once; a click after it
    // selects, it places nothing more.
    document.querySelector<HTMLButtonElement>('button[title^="Place a team A spawn"]')!.click();
    await vi.waitFor(() => expect(api.read().layout!.spawns).toHaveLength(1));
    pointer('pointerdown', 400, 300); pointer('pointerup', 400, 300);
    expect(api.read().layout!.spawns).toHaveLength(1);
    expect(api.read().canUndo).toBe(true);
    expect(await api.execute('undo', {}, api.read().revision)).toMatchObject({ ok: true });
    expect(api.read().layout!.spawns).toHaveLength(0);
  }, 90_000);
  it('registers before bootstrap and writes the real layout with five edits and five undo steps', async () => {
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    let readyAtRegistration = true;
    await mountForge(document, { onAgentReady: (target) => { api = target; readyAtRegistration = target.read().ready; } });
    expect(readyAtRegistration).toBe(false);
    expect(api.read().ready).toBe(true);
    const initial = api.read().layout;
    const inspectedRevision = api.read().revision;
    // Asset inspection never loads archives, certifies the adaptation's block, or writes the layout/history.
    expect(await api.execute('assets.query', { archive: 'MP99' })).toMatchObject({ ok: true,
      revision: inspectedRevision, data: { items: [], diagnostics: ['ARCHIVE_NOT_LOADED'] } });
    expect(await api.execute('placement.check', { ref: 'MP99:tree', at: [0, 0, 0] })).toMatchObject({ ok: false, code: 'INVALID_REFERENCE' });
    expect(api.read().layout).toEqual(initial);
    expect(api.read().canUndo).toBe(false);
    for (let i = 0; i < 5; i++) {
      const result = await api.execute('spawn.place', { team: 'A', at: [i * 25, 0, 0] }, api.read().revision, `spawn-${i}`);
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
      expect(api.read().layout!.spawns).toHaveLength(i + 1);
    }
    for (let i = 0; i < 5; i++) expect(await api.execute('undo', {}, api.read().revision, `undo-${i}`)).toMatchObject({ ok: true });
    expect(api.read().layout).toEqual(initial);
    expect(api.read().selection).toEqual([]);
    // A base swap uses that same history, and an invalid import never clears the mounted scene.
    expect(await api.execute('layout.base', { base: { kind: 'blank', library: 'MP2' } }, api.read().revision)).toMatchObject({ ok: true });
    expect(api.read().layout!.base).toBe('blank:MP2');
    expect(await api.execute('undo', {}, api.read().revision)).toMatchObject({ ok: true });
    expect(api.read().layout).toEqual(initial);
    const beforeInvalid = api.read();
    expect((await api.execute('layout.import', { layout: { v: 2, pieces: [] } }, beforeInvalid.revision)).ok).toBe(false);
    expect(api.read().layout).toEqual(beforeInvalid.layout);
    expect(api.read().canUndo).toBe(beforeInvalid.canUndo);
    // A real human field edit shares revision accounting; a queued agent edit cannot overwrite it. (PR #6 made the
    // layout's name a label, renamed by File > Save as's prompt alone: the person's edit is the time-of-day slider's.)
    const namedBefore = api.read().layout!.name;
    const pending = api.execute('layout.name', { name: 'Agent name' }, api.read().revision);
    await Promise.resolve();
    const field = document.querySelector<HTMLInputElement>('[aria-label="Night to day"]')!;
    field.value = '0.5'; field.dispatchEvent(new Event('input')); field.dispatchEvent(new Event('change'));
    expect((await pending).code).toBe('STALE_REVISION');
    expect(api.read().layout!.name).toBe(namedBefore);
    expect(api.read().layout!.settings?.timeOfDay).toBe(0.5);
    expect(await api.execute('spawn.place', { team: 'A', at: [10, 0, 20] }, api.read().revision)).toMatchObject({ ok: true });
    for (const [operation, args] of [
      ['camera.pose', { x: 100, y: 200, z: 300, yaw: 0.2, pitch: 0.1 }],
      ['camera.look', { from: [300, 400, 500], to: [0, 0, 0] }],
      ['camera.focus', { ref: 'spawn:0' }],
    ] as const) {
      expect(await api.execute(operation, args, api.read().revision)).toMatchObject({ ok: true });
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      const currentCamera = api.read().layout!.camera;
      expect(JSON.parse(pageSettings.get(FORGE_VIEW_KEY)!).camera).toEqual(currentCamera);
      // R3-B: the autosave is the saves store's own list, its write awaited (never the old localStorage key)
      await vi.waitFor(async () => expect(JSON.parse((await readStoredList('autosave')).text!).camera).toEqual(currentCamera));
      expect(pageSettings.get(FORGE_LAYOUT_KEY)).toBeNull();
    }
    pressSaves(document);                                         // EDITOR-MAP T4: File > Saves...
    expect(document.querySelector('.fx-saves-list')!.textContent).not.toContain('Imported pack map');
    const beforeExternal = api.read();
    const autosave = await readStoredList('autosave');
    await writeStoredSaves((saves) => saveNamed(saves, 'Imported pack map', beforeExternal.layout!, 1, 'pack-map').saves);
    let notices = 0; const unsubscribe = api.subscribe(() => { notices++; });
    api.refreshExternalState();
    await vi.waitFor(() => expect(document.querySelector('.fx-saves-list')!.textContent).toContain('Imported pack map'));
    expect((await api.execute('saves.list', {})).data).toMatchObject([{ id: 'pack-map', name: 'Imported pack map' }]);
    expect(api.read().revision).toBeGreaterThan(beforeExternal.revision);
    expect(notices).toBeGreaterThan(0);
    expect(api.read().layout).toEqual(beforeExternal.layout);
    expect(api.read().canUndo).toBe(beforeExternal.canUndo);
    expect(api.read().canRedo).toBe(beforeExternal.canRedo);
    expect(await readStoredList('autosave')).toEqual(autosave);
    const metadataRevision = api.read().revision;
    api.refreshExternalState(); // A pack metadata write can change no layout or save entry.
    expect(api.read().revision).toBeGreaterThan(metadataRevision);
    expect(await readStoredList('autosave')).toEqual(autosave);
    unsubscribe();
  }, 90_000);

  async function syntheticArchive(stem: string): Promise<LoadedMap> {
    const { blankLibraryMap, floorMesh } = await import('../src/forge/matchMap');
    return { ...blankLibraryMap(stem, 1000), path: `synthetic/${stem}`, world: [floorMesh(1000)],
      props: [{ modelName: 'synthetic', parts: [floorMesh(4)],
        matrices: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
        order: 0, alternate: false, facade: 0, lod: null, paths: ['synthetic/prop'] }] };
  }
  /** R6 (the rendered pass's R4): the toolbar's Starters button is gone; the panel is shown from START > Panels. */
  const openStarters = (): void => {
    expect(document.querySelector('[data-forge="examples"]')).toBeNull();
    pressForgeMenu(document);   // EDITOR-MAP T1: Controls > Forge menu (M), the old button's toggle
    document.querySelector<HTMLElement>('.fx-menu li[data-forge-menu-row="panel-starters"]')!.click();
  };
  it('mounts starter discovery and refuses missing base without replacing current work', async () => {
    const { mountForge } = await import('../src/forge/page'); let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: target => { api = target; } });
    openStarters();
    expect(document.querySelector('[data-creator-examples]')).not.toBeNull();
    expect((await api.execute('starters.list', {})).data).toHaveLength(6);
    const before = api.read();
    expect((await api.execute('starters.preview', { id: 'arena' })).data).toMatchObject({ record: null, diagnostics: [{ code: 'MAP_UNAVAILABLE' }] });
    expect(await api.execute('starters.apply', { id: 'arena' }, before.revision)).toMatchObject({ ok: false, code: 'REQUIREMENTS_UNMET' });
    expect(api.read().layout).toEqual(before.layout); expect(api.read().canUndo).toBe(before.canUndo);
  }, 90_000);
  it('shares a read-only current-map preview with UI and imports a starter as one undoable edit', async () => {
    const { mountForge } = await import('../src/forge/page'); let api!: ForgeAgentApi;
    const map = await syntheticArchive('MP2');
    archiveEntries.push({ stem: 'MP2', path: map.path, label: 'Frostfire', campaign: false });
    archiveLoad.mockResolvedValue(map);
    await mountForge(document, { onAgentReady: target => { api = target; } });
    expect(await api.execute('layout.base', { base: { kind: 'map', archive: 'MP2' } }, api.read().revision)).toMatchObject({ ok: true });
    await api.execute('layout.name', { name: 'Keep my work' }, api.read().revision);
    const before = api.read();
    const p = await api.execute('starters.preview', { id: 'static-mood' });
    expect(p).toMatchObject({ ok: true, revision: before.revision, data: { expectedRevision: before.revision, record: { base: 'MP2', name: 'Static dusk settings' }, diagnostics: [] } });
    expect(api.read().layout).toEqual(before.layout);
    openStarters();
    document.querySelector<HTMLButtonElement>('[data-starter-id="static-mood"]')!.click();
    const apply = document.querySelector<HTMLButtonElement>('[data-apply-starter]')!;
    await vi.waitFor(() => expect(apply.disabled).toBe(false));
    expect(api.read().layout).toEqual(before.layout);
    apply.click(); await vi.waitFor(() => expect(api.read().layout!.name).toBe('Static dusk settings'));
    expect(await api.execute('undo', {}, api.read().revision)).toMatchObject({ ok: true });
    expect(api.read().layout).toEqual(before.layout);
    expect(await api.execute('starters.apply', { id: 'static-mood' }, before.revision)).toMatchObject({ ok: false, code: 'STALE_REVISION' });
    const controller = new AbortController(); controller.abort();
    expect(await api.execute('starters.apply', { id: 'static-mood' }, api.read().revision, undefined, { signal: controller.signal })).toMatchObject({ ok: false, code: 'CANCELLED' });
    expect(api.read().layout).toEqual(before.layout);
  }, 90_000);
  async function crateArchive(repeats = 1, scale: [number, number, number] = [1, 1, 1]): Promise<LoadedMap> {
    const { Matrix4 } = await import('three');
    const { packGround, groundPolygons } = await import('../src/mover');
    const map = await syntheticArchive('M62'), ground = map.ground!;
    map.props[0]!.modelName = 'crate'; map.props[0]!.paths = ['world/crate'];
    map.props[0]!.matrices = Float32Array.from(new Matrix4().makeTranslation(300, 0, 0).elements);
    map.props[0]!.parts[0]!.positions = new Float32Array([-2, 0, -1, 2, 4, 1, -2, 4, 1]);
    const faces = [
      [298, 0, -1, 302, 0, -1, 302, 0, 1, 298, 0, 1], [298, 4, -1, 302, 4, -1, 302, 4, 1, 298, 4, 1],
      [298, 0, -1, 298, 4, -1, 298, 4, 1, 298, 0, 1], [302, 0, -1, 302, 4, -1, 302, 4, 1, 302, 0, 1],
      [298, 0, -1, 298, 4, -1, 302, 4, -1, 302, 0, -1], [298, 0, 1, 298, 4, 1, 302, 4, 1, 302, 0, 1],
    ].map((points, i) => ({ modelName: 'crate', path: 'world/crate', ditype: i === 1 ? 3 : 2, material: 0, region: 0, cameratype: 0, ptcount: 4, points: new Float32Array(points) }));
    const polys = Array.from({ length: repeats }, () => faces).flat(), floor = groundPolygons(ground);
    for (const p of polys) for (let i = 0; i < p.points.length; i += 3) {
      p.points[i] = 300 + (p.points[i]! - 300) * scale[0]; p.points[i + 1]! *= scale[1]; p.points[i + 2]! *= scale[2];
    }
    const positions = map.props[0]!.parts[0]!.positions;
    for (let i = 0; i < positions.length; i++) positions[i]! *= scale[i % 3]!;
    map.ground = packGround(ground.grid, [...floor, ...polys], [...ground.owners, { modelName: 'crate', path: 'world/crate', first: floor.length, count: polys.length }]);
    return map;
  }
  it.each(['inside', 'point-blank'] as const)('refuses a completed wide-crate stack whose actual hulls leave team starts %s', async kind => {
    const { mountForge } = await import('../src/forge/page'); let api!: ForgeAgentApi;
    const map = await crateArchive(1, [25, 5, 10]);
    map.slots = [
      { side: 0, index: 0, position: [-49, 0, kind === 'inside' ? 0 : -15], facing: [0, 1], step: 4, onFloor: true, loc: { map: 0, x: 0, z: 0 } },
      { side: 1, index: 0, position: [49, 0, kind === 'inside' ? 0 : 15], facing: [0, -1], step: 0, onFloor: true, loc: { map: 0, x: 0, z: 0 } },
    ];
    archiveEntries.push({ stem: 'M62', path: map.path, label: 'Stranglehold', campaign: true }); archiveLoad.mockResolvedValue(map);
    await mountForge(document, { onAgentReady: target => { api = target; } });
    await api.execute('layout.base', { base: { kind: 'map', archive: 'M62' } }, api.read().revision);
    const before = api.read(), preview = await api.execute('starters.preview', { id: 'crate-stack' });
    expect(preview, JSON.stringify(preview)).toMatchObject({ ok: true, data: { record: null } });
    const diagnostics = (preview.data as { diagnostics: { code: string; message: string }[] }).diagnostics;
    expect(diagnostics.filter(d => d.code === 'ACTOR_OBSTRUCTED')).toHaveLength(2);
    expect(diagnostics.some(d => d.message.includes(kind === 'inside' ? 'inside geometry' : 'point-blank'))).toBe(true);
    expect(await api.execute('starters.apply', { id: 'crate-stack' }, before.revision)).toMatchObject({ ok: false, code: 'REQUIREMENTS_UNMET' });
    expect(api.read().layout).toEqual(before.layout); expect(api.read().canUndo).toBe(before.canUndo);
  }, 90_000);
  it('checks every upper crate against prior proposed hulls while replacing current editor pieces', async () => {
    const { mountForge } = await import('../src/forge/page'); let api!: ForgeAgentApi;
    const map = await crateArchive(), sourcePoints = Array.from(map.ground!.points);
    archiveEntries.push({ stem: 'M62', path: map.path, label: 'Stranglehold', campaign: true }); archiveLoad.mockResolvedValue(map);
    await mountForge(document, { onAgentReady: target => { api = target; } });
    await api.execute('layout.base', { base: { kind: 'map', archive: 'M62' } }, api.read().revision);
    // This old piece would obstruct the first proposed step if the checker mistakenly used the current editor grid.
    await api.execute('piece.place', { asset: 'M62:crate', at: [45, 0, 0] }, api.read().revision);
    // The geometry edited here is the replaced layout's: gone with it, and back with the one undo.
    const objects = async (): Promise<unknown> => ((await api.execute('geometry.read', {}, api.read().revision)).data as { objects: unknown }).objects;
    expect(await api.execute('geometry.mode', { on: true, layer: 'geometry' }, api.read().revision)).toMatchObject({ ok: true });
    const own = await objects();
    expect(await api.execute('geometry.create', { shape: 'block', from: [400, 400], to: [600, 500], y: 0, height: 40 }, api.read().revision)).toMatchObject({ ok: true });
    const made = await objects();
    expect(made).not.toEqual(own);
    const before = api.read();
    const preview = await api.execute('starters.preview', { id: 'crate-stack' });
    expect(preview, JSON.stringify(preview)).toMatchObject({ ok: true, data: { diagnostics: [], record: { pieces: expect.any(Array) } } });
    expect((preview.data as { record: { pieces: unknown[] } }).record.pieces).toHaveLength(6);
    expect(api.read().layout).toEqual(before.layout); expect(Array.from(map.ground!.points)).toEqual(sourcePoints);
    expect(await api.execute('starters.apply', { id: 'crate-stack' }, before.revision)).toMatchObject({ ok: true });
    expect(api.read().layout!.pieces).toHaveLength(6);
    expect(await objects()).toEqual(own);
    expect(await api.execute('undo', {}, api.read().revision)).toMatchObject({ ok: true }); expect(api.read().layout).toEqual(before.layout);
    expect(await objects()).toEqual(made);
  }, 90_000);
  it('keeps incomplete hull probes blocked instead of accepting a partial stack inspection', async () => {
    const { mountForge } = await import('../src/forge/page'); let api!: ForgeAgentApi;
    const map = await crateArchive(40);
    archiveEntries.push({ stem: 'M62', path: map.path, label: 'Stranglehold', campaign: true }); archiveLoad.mockResolvedValue(map);
    await mountForge(document, { onAgentReady: target => { api = target; } });
    await api.execute('layout.base', { base: { kind: 'map', archive: 'M62' } }, api.read().revision);
    const before = api.read(), preview = await api.execute('starters.preview', { id: 'crate-stack' });
    expect(preview).toMatchObject({ ok: true, data: { record: null } });
    expect((preview.data as { diagnostics: { code: string }[] }).diagnostics.some(d => d.code === 'PROBE_LIMIT')).toBe(true);
    expect(await api.execute('starters.apply', { id: 'crate-stack' }, before.revision)).toMatchObject({ ok: false, code: 'REQUIREMENTS_UNMET' });
    expect(api.read().layout).toEqual(before.layout);
  }, 90_000);
  it.each(['cancel', 'human edit'] as const)('handles %s between bounded catalogue batches before a starter can replace human work', async transition => {
    const { mountForge } = await import('../src/forge/page'); let api!: ForgeAgentApi;
    const map = await syntheticArchive('MP2'), original = map.props[0]!;
    map.props = Array.from({ length: 105 }, (_, i) => ({ ...original, modelName: `prop${i}`, paths: [`synthetic/${i}`] }));
    archiveEntries.push({ stem: 'MP2', path: map.path, label: 'Frostfire', campaign: false }); archiveLoad.mockResolvedValue(map);
    await mountForge(document, { onAgentReady: target => { api = target; } });
    await api.execute('layout.base', { base: { kind: 'map', archive: 'MP2' } }, api.read().revision);
    const before = api.read(), controller = new AbortController();
    const pending = api.execute('starters.apply', { id: 'static-mood' }, before.revision, undefined, { signal: controller.signal });
    const timer = setTimeout(() => {
      if (transition === 'cancel') controller.abort();
      // PR #6: the layout's name is a label now; the person's edit is the time-of-day slider's.
      else { const input = document.querySelector<HTMLInputElement>('[aria-label="Night to day"]')!; input.value = '0.5'; input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change')); }
    }, 0);
    expect(await pending).toMatchObject({ ok: false, code: transition === 'cancel' ? 'CANCELLED' : 'STALE_REVISION' }); clearTimeout(timer);
    // The person's one change and nothing else: the starter's stale apply touched no other setting (Codex cx-forge-pr6 P3).
    expect(api.read().layout).toEqual(transition === 'cancel' ? before.layout : { ...before.layout, settings: { ...before.layout!.settings, timeOfDay: 0.5 } });
    if (transition === 'cancel') expect(api.read().canUndo).toBe(before.canUndo);
  }, 90_000);
  it.each(['layout.base', 'layout.import', 'saves.load'])('commits first cold %s at its original expected revision', async (operation) => {
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: target => { api = target; } });
    const stem = 'MP81', map = await syntheticArchive(stem);
    let resolve!: (map: LoadedMap) => void;
    archiveLoad.mockImplementation(() => new Promise<LoadedMap>(r => { resolve = r; }));
    const record = { ...api.read().layout!, base: stem, pieces: [], assets: [] };
    if (operation === 'saves.load') {
      await writeStoredSaves((saves) => saveNamed(saves, 'Cold archive', record, 1, 'cold').saves);
      api.refreshExternalState();
      await vi.waitFor(async () => expect((await api.execute('saves.list', {})).data).toMatchObject([{ id: 'cold' }]));
    }
    const before = api.read();
    const args = operation === 'layout.base' ? { base: { kind: 'map', archive: stem } }
      : operation === 'layout.import' ? { layout: record } : { id: 'cold' };
    const pending = api.execute(operation, args, before.revision);
    await vi.waitFor(() => expect(resolve).toBeTypeOf('function'));
    expect(api.read().revision).toBe(before.revision);
    resolve(map);
    const result = await pending;
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    expect(api.read().layout!.base).toBe(stem);
    expect((await api.execute('assets.query', { archive: stem })).data).toMatchObject({ items: [{ asset: `${stem}:synthetic` }] });
  }, 90_000);

  it('does not publish a cancelled cold base or a base from a failed import', async () => {
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: target => { api = target; } });
    await api.execute('spawn.place', { team: 'A', at: [0, 0, 0] }, api.read().revision);
    const before = api.read(), catalogue = await api.execute('assets.query', {});
    let resolve!: (map: LoadedMap) => void;
    archiveLoad.mockImplementation(() => new Promise<LoadedMap>(r => { resolve = r; }));
    const controller = new AbortController();
    const pending = api.execute('layout.base', { base: { kind: 'map', archive: 'MP86' } }, before.revision, undefined, { signal: controller.signal });
    await vi.waitFor(() => expect(resolve).toBeTypeOf('function'));
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, code: 'CANCELLED' });
    resolve(await syntheticArchive('MP86'));
    await new Promise(r => setTimeout(r, 0));
    expect(api.read().revision).toBe(before.revision);
    expect(api.read().refs).toEqual(before.refs);
    expect((await api.execute('assets.query', {})).data).toEqual(catalogue.data);
    archiveLoad.mockResolvedValue(await syntheticArchive('MP85'));
    // FCW-07a: a v3 record names one id per row, so the edited record names its new piece's
    const ids = { ...(before.layout as CreatorLayoutRecord).ids, pieces: ['p0'] };
    const invalid = { ...before.layout!, base: 'MP85', assets: ['MP85:absent'], pieces: [[0, 0, 0, 0, 0]], ids };
    expect(await api.execute('layout.import', { layout: invalid }, before.revision)).toMatchObject({ ok: false, code: 'ABSENT_ASSET' });
    expect(api.read().revision).toBe(before.revision);
    expect(api.read().refs).toEqual(before.refs);
    expect((await api.execute('assets.query', {})).data).toEqual(catalogue.data);
  }, 90_000);

  it('keeps catalogue and queried refs unchanged when cold staging fails or is cancelled', async () => {
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: target => { api = target; } });
    // Import a cross-archive piece first: it becomes queryable only when its root is committed.
    const pieceMap = await syntheticArchive('MP84');
    archiveLoad.mockResolvedValue(pieceMap);
    expect(await api.execute('piece.place', { asset: 'MP84:synthetic', at: [0, 0, 0] }, api.read().revision)).toMatchObject({ ok: true });
    const before = api.read(), catalogue = await api.execute('assets.query', {});
    expect((catalogue.data as { items: unknown[] }).items).toHaveLength(1);
    const ref = (catalogue.data as { items: { ref: string }[] }).items[0]!.ref;
    expect((await api.execute('placement.check', { ref, at: [0, 0, 0] })).ok).toBe(true);
    const coldMap = await syntheticArchive('MP85');
    archiveLoad.mockResolvedValue(coldMap);
    const invalid = { ...before.layout!, base: 'MP85', assets: ['MP85:absent'], pieces: [[0, 0, 0, 0, 0]] };
    expect(await api.execute('layout.import', { layout: invalid }, before.revision)).toMatchObject({ ok: false, code: 'ABSENT_ASSET' });
    expect(api.read().revision).toBe(before.revision);
    expect((await api.execute('assets.query', {})).data).toEqual(catalogue.data);
    expect((await api.execute('placement.check', { ref, at: [0, 0, 0] })).ok).toBe(true);
    let resolve!: (map: LoadedMap) => void;
    archiveLoad.mockImplementation(() => new Promise<LoadedMap>(r => { resolve = r; }));
    const controller = new AbortController();
    const pending = api.execute('layout.base', { base: { kind: 'map', archive: 'MP86' } }, before.revision, undefined, { signal: controller.signal });
    await vi.waitFor(() => expect(resolve).toBeTypeOf('function'));
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, code: 'CANCELLED' });
    resolve(await syntheticArchive('MP86'));
    await new Promise(r => setTimeout(r, 0));
    expect(api.read().revision).toBe(before.revision);
    expect(api.read().layout).toEqual(before.layout);
    expect((await api.execute('assets.query', {})).data).toEqual(catalogue.data);
    expect((await api.execute('placement.check', { ref, at: [0, 0, 0] })).ok).toBe(true);
    // A discarded cross-archive piece carries its map privately, just as a discarded base does.
    let resolvePiece!: (map: LoadedMap) => void;
    archiveLoad.mockImplementation(stem => stem === 'MP87'
      ? new Promise<LoadedMap>(r => { resolvePiece = r; }) : Promise.resolve(pieceMap));
    const pieceController = new AbortController();
    const pendingPiece = api.execute('piece.place', { asset: 'MP87:synthetic', at: [10, 0, 0] }, before.revision, undefined, { signal: pieceController.signal });
    await vi.waitFor(() => expect(resolvePiece).toBeTypeOf('function'));
    pieceController.abort();
    expect(await pendingPiece).toMatchObject({ ok: false, code: 'CANCELLED' });
    const cancelledPieceMap = await syntheticArchive('MP87');
    archiveLoad.mockImplementation(stem => Promise.resolve(stem === 'MP87' ? cancelledPieceMap : pieceMap));
    resolvePiece(cancelledPieceMap);
    await new Promise(r => setTimeout(r, 0));
    expect(api.read().revision).toBe(before.revision);
    expect(api.read().refs).toEqual(before.refs);
    expect((await api.execute('assets.query', {})).data).toEqual(catalogue.data);
    expect((await api.execute('placement.check', { ref, at: [0, 0, 0] })).ok).toBe(true);
  }, 90_000);
  it('keeps view changes out of the layout revision: a camera or tool change never conflicts, a human placement does', async () => {
    document.body.replaceChildren();
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: (target) => { api = target; } });
    expect(await api.execute('spawn.place', { team: 'A', at: [0, 0, 0] }, api.read().revision)).toMatchObject({ ok: true });
    const read = api.read(); const viewBefore = (read.view as { revision: number }).revision;
    // Browser adaptation: an agent camera move and a human tool click between the read and the write.
    expect(await api.execute('camera.pose', { x: 50, y: 60, z: 70, yaw: 0.3, pitch: 0.1 }, read.revision)).toMatchObject({ ok: true });
    // PR #5 (OT.R112): a placing tool's press now spawns (a placement, below); the tool click that changes the view only is Select's.
    document.querySelector<HTMLButtonElement>('.fx-group--modes button.fx-tool[title^="Select"]')!.click();
    expect(api.read().revision).toBe(read.revision);
    expect(api.status().revision).toBe(read.revision);
    expect(api.status().viewRevision).toBeGreaterThan(viewBefore);
    expect((api.read().view as { revision: number }).revision).toBe(api.status().viewRevision);
    expect(await api.execute('layout.name', { name: 'Still current' }, read.revision)).toMatchObject({ ok: true });
    // A placement the human makes between the read and the write conflicts.
    expect(await api.execute('selection.set', { refs: ['spawn:0'] }, api.read().revision)).toMatchObject({ ok: true });
    const current = api.status().revision;
    // PR #5: the human's placement is the Spawn SEAL tool's press, which spawns at once (Edit > Duplicate is gone from his menu).
    document.querySelector<HTMLButtonElement>('button[title^="Place a team A spawn"]')!.click();
    await vi.waitFor(() => expect(api.read().layout!.spawns).toHaveLength(2));
    expect((await api.execute('layout.name', { name: 'Stale' }, current)).code).toBe('STALE_REVISION');
  }, 90_000);
  it("a copied door's Map changed: its Door field resets to that map's first door, the layout the same", async () => {
    document.body.replaceChildren();
    archiveEntries.push({ stem: 'MP2', path: 'RUN/MP2.ZDB', label: 'FROSTFIRE', campaign: false }, { stem: 'MP73', path: 'RUN/MP73.ZDB', label: 'SANDSTORM', campaign: false });
    // The worker's census (`../src/forge/mapCensus` `copiesOf`) names every kind, the contributor's `flare` too (OT.R112), and
    // (FC2-4) his `sound`, `effect` and `ambient`: `censusOfCopies` reads each (mapCensus.ts:91), a census without them throws.
    archiveCensus.mockImplementation(async (stem) => (stem === 'MP2'
      ? { door: [['bdoor_4', 'bdoor_4 · a'], ['wdoor_1', 'wdoor_1 · b']], turret: [], hostage: [], ladder: [], gate: [], barrier: [], flare: [], sound: [], effect: [], ambient: [] }
      : { door: [['door_ft1', 'door_ft1 · c'], ['door_ft2', 'door_ft2 · d']], turret: [], hostage: [], ladder: [], gate: [], barrier: [], flare: [], sound: [], effect: [], ambient: [] }));
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: target => { api = target; } });
    expect(await api.execute('door.place', { at: [0, 0, 0] }, api.read().revision)).toMatchObject({ ok: true });
    const field = (label: string) => document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    await vi.waitFor(() => expect([...field('Source').options].map((o) => o.value)).toContain('MP73'));
    field('Source').focus();
    field('Source').value = 'MP73';
    field('Source').dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(((api.read().layout as unknown as { doors: unknown[][] }).doors[0]!).slice(0, 2)).toEqual(['MP73', 'door_ft1']));
    await vi.waitFor(() => expect([field('Source').value, field('Door').value]).toEqual(['MP73', 'door_ft1']));
  }, 90_000);
  it("a hostage's Map changed: its Character field resets to that map's first hostage character, the layout the same", async () => {
    document.body.replaceChildren();
    archiveEntries.push({ stem: 'MP6', path: 'RUN/MP6.ZDB', label: 'DESERT GLORY', campaign: false }, { stem: 'MP52', path: 'RUN/MP52.ZDB', label: 'THE MIXER', campaign: false });
    archiveCensus.mockImplementation(async (stem) => ({ door: [], turret: [], ladder: [], gate: [], barrier: [], flare: [], sound: [], effect: [], ambient: [], hostage: stem === 'MP6' ? [['mp_fem1', 'mp_fem1'], ['mp_fem2', 'mp_fem2']] : [['mp_algerian_h1', 'mp_algerian_h1'], ['mp_algerian_h2', 'mp_algerian_h2']] }));
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: target => { api = target; } });
    expect(await api.execute('type.set', { type: 4 }, api.read().revision)).toMatchObject({ ok: true });
    expect(await api.execute('hostage.place', { at: [0, 0, 0] }, api.read().revision)).toMatchObject({ ok: true });
    const field = (label: string) => document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    await vi.waitFor(() => expect([...field('Source').options].map((o) => o.value)).toEqual(expect.arrayContaining(['MP6', 'MP52'])));
    for (const [stem, first] of [['MP52', 'mp_algerian_h1'], ['MP6', 'mp_fem1']] as const) {
      field('Source').focus();
      field('Source').value = stem;
      field('Source').dispatchEvent(new Event('change'));
      await vi.waitFor(() => expect([field('Source').value, field('Hostage').value]).toEqual([stem, first]));
    }
  }, 90_000);
  it("a hostage's Map changed before the census lands: its Character field still shows that map's first hostage character (FC2-6 probe)", async () => {
    document.body.replaceChildren();
    archiveEntries.push({ stem: 'MP2', path: 'RUN/MP2.ZDB', label: 'FROSTFIRE', campaign: false },
      { stem: 'MP6', path: 'RUN/MP6.ZDB', label: 'DESERT GLORY', campaign: false }, { stem: 'MP52', path: 'RUN/MP52.ZDB', label: 'THE MIXER', campaign: false });
    // The census never lands, so `switchCopyMap` takes `first()` (`hostageLibOf` -> `hostageCharactersOf`, its
    // `types.escortees` characters) and the Character row lists `copyLists.hostage`, both read off the loaded archive.
    archiveCensus.mockImplementation(() => new Promise<unknown>(() => undefined));
    // Synthetic archives (no disc): MP2 is the blank floor's library, its own hostages (`escortees`) the home characters;
    // MP6 and MP52 lend theirs through their bodies (`types.escortees`).
    const lent = async (stem: string, characters: string[]): Promise<LoadedMap> => ({ ...(await syntheticArchive(stem)),
      types: { seal: [], terrorist: [], escortees: characters.map((character) => ({ character }) as never) } });
    const home = { ...(await syntheticArchive('MP2')), escortees: ['mp2_h1', 'mp2_h2'].map((character, i) =>
      ({ name: `Hostage${i + 1}`, character, loc: { map: 0, x: 0, z: 0 }, at: [0, 0, 0], yaw: 0, team: 0 }) as never) };
    const maps: Record<string, LoadedMap> = { MP2: home, MP6: await lent('MP6', ['mp_fem1', 'mp_fem2']), MP52: await lent('MP52', ['mp_algerian_h1', 'mp_algerian_h2']) };
    archiveLoad.mockImplementation((stem) => (maps[stem] ? Promise.resolve(maps[stem]!) : Promise.reject(new Error('No disc supplied'))));
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: target => { api = target; } });
    expect(await api.execute('layout.base', { base: { kind: 'blank', library: 'MP2' } }, api.read().revision)).toMatchObject({ ok: true });
    expect(api.read().layout!.base).toBe('blank:MP2');
    expect(await api.execute('type.set', { type: 4 }, api.read().revision)).toMatchObject({ ok: true });
    expect(await api.execute('hostage.place', { at: [0, 0, 0] }, api.read().revision)).toMatchObject({ ok: true });
    const field = (label: string) => document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    const hostage = () => ((api.read().layout as unknown as { hostages: unknown[][] }).hostages[0]![4] ?? {}) as { character?: string; source?: string };
    await vi.waitFor(() => expect([...field('Source').options].map((o) => o.value)).toEqual(expect.arrayContaining(['MP2', 'MP6', 'MP52'])));
    expect(archiveCensus).toHaveBeenCalled();                     // asked, and never answered: the path under probe
    for (const [stem, first, source] of [['MP52', 'mp_algerian_h1', 'MP52'], ['MP6', 'mp_fem1', 'MP6'], ['MP2', 'mp2_h1', undefined]] as const) {
      field('Source').focus();
      field('Source').value = stem;
      field('Source').dispatchEvent(new Event('change'));
      await vi.waitFor(() => expect([field('Source').value, field('Hostage').value]).toEqual([stem, first]));
      await vi.waitFor(() => expect([...field('Hostage').options].map((o) => o.textContent).join('|')).not.toMatch(/reading/));
      await new Promise(r => setTimeout(r, 0));
      expect(field('Hostage').value).toBe(first);               // the read done: never left ''
      expect(hostage().character).toBe(first);
      if (source) expect(hostage().source).toBe(source);
      else expect(hostage()).not.toHaveProperty('source');       // home: the base's own character, nothing lent
    }
  }, 90_000);
  it('Escape lets the selection go; a placing button spawns, selects and arms no tool (PR #5)', async () => {
    document.body.replaceChildren();
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: target => { api = target; } });
    expect(await api.execute('door.place', { at: [0, 0, 0] }, api.read().revision)).toMatchObject({ ok: true });
    expect(api.read().selection).toEqual(['door:0']);
    // PR #5 (seat-forge, item A7): a placing button arms no tool now -- it spawns its object at the view's centre and
    // selects it (`spawnAtCentre`, the Forge's owner's choice, OT.R112); Escape lets the selection go, Select the tool.
    // Spawns, a tactical point: kinds that need no disc map (this file's archives are mocked).
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }));
    expect(api.read().selection).toEqual([]);
    for (const title of ['Place a team A spawn', 'Place a team B spawn', 'Place a tactical point']) {
      [...document.querySelectorAll('button')].find((b) => b.title.startsWith(title))!.click();
      await vi.waitFor(() => expect(api.read().selection).toHaveLength(1));
      expect((api.read().view as { tool: string }).tool).toBe('select');
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }));
      expect((api.read().view as { tool: string }).tool).toBe('select');
      expect(api.read().selection).toEqual([]);
    }
  }, 90_000);

  it('a new blank floor opens at full day', async () => {
    document.body.replaceChildren();
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: target => { api = target; } });
    expect(api.read().layout!.settings).toMatchObject({ timeOfDay: 1 });
    expect(await api.execute('layout.new', {}, api.read().revision)).toMatchObject({ ok: true });
    expect(api.read().layout!.settings).toMatchObject({ timeOfDay: 1 });
  }, 90_000);
  // RETIRED with PR #5 (seat-forge, item A7), place mode removed by the Forge's owner (OT.R112): 'every placing tool
  // previews its placement under the cursor and stays the tool, placing again on each click' and 'the wheel turns a
  // placing tool's object as the Place tool's, a turn step a notch' -- no tool stays armed, no ghost follows the cursor
  // (`./forge/spawnAtOnce.test.ts` holds the new behaviour).
  it("duplicate and copy/paste copy every kind of placement, a named one taking the next name", async () => {
    document.body.replaceChildren();
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: target => { api = target; } });
    expect(await api.execute('point.place', { at: [0, 0, 0] }, api.read().revision)).toMatchObject({ ok: true });
    const key = (code: string, ctrl = false) => window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code.replace('Key', '').toLowerCase(), ctrlKey: ctrl, bubbles: true }));
    pressMenubar(document, 'Edit', 'Duplicate');                           // duplicate: Edit > Duplicate, no key (the owner, 2026-11-22; Ctrl+D is his geo.quadSlice)
    await vi.waitFor(() => expect((api.read().layout as unknown as { tacPoints?: unknown[] }).tacPoints ?? []).toHaveLength(2));
    key('KeyC', true); key('KeyV', true);                                  // copy, paste
    await vi.waitFor(() => expect((api.read().layout as unknown as { tacPoints?: unknown[] }).tacPoints ?? []).toHaveLength(3));
    const names = (api.read().layout as unknown as { tacPoints: unknown[][] }).tacPoints.map((r) => r[0]);
    expect(new Set(names).size).toBe(3);
  }, 90_000);
  it('the placing tools sit on a row of their own under the toolbar; Select stays on the toolbar, Place gone with place mode (PR #5)', async () => {
    document.body.replaceChildren();
    const { mountForge } = await import('../src/forge/page');
    await mountForge(document, { onAgentReady: () => undefined });
    const top = document.querySelector('.fx-top')!, row = document.querySelector('.fx-tools-row')!;
    expect(row).not.toBeNull();
    const titled = (root: Element, t: string) => [...root.querySelectorAll('button')].some((b) => b.title.startsWith(t));
    // PR #5 (OT.R112, place mode removed): the Place tool is gone from his toolbar; Select stays.
    expect([titled(top, 'Select'), titled(top, 'Place: the object chosen')]).toEqual([true, false]);
    // PR #6 (the Forge's owner, OT.R112), 2026-12-06: each section's tools in a dropdown (page.ts modeMenuSection, ./toolMenu):
    // its menu button on a tools row, its list a body-level popup; a placing tool is in the list of a menu a row holds.
    const menus = [...document.querySelectorAll<HTMLElement>('.fx-tools-row [data-command-menu]')];
    expect(menus.length).toBeGreaterThan(0);
    const inRowMenu = (t: string): boolean => [...document.querySelectorAll<HTMLElement>('.fx-tool-menu-list')]
      .some((list) => titled(list, t) && menus.some((b) => b.dataset['commandMenu'] !== undefined && (b.textContent ?? '').includes(list.getAttribute('aria-label') || 'no label')));
    for (const t of ['Place a door', 'Place a gate', 'Place a damage trigger', 'Place a ladder', 'Place a turret', 'Place a hostage', 'Place a team A spawn']) {
      expect(inRowMenu(t), t).toBe(true);
      expect(titled(top, t), t).toBe(false);
    }
  }, 90_000);
  // The Breach gate (page.ts, the bomb tools' type check) read `kind` before its `const` (a ReferenceError under Breach):
  // Breach (1) places its bomb start and the SEALs' site from the toolbar; its Terrorists' site stays refused.
  it('under Breach the Bomb and Site SEAL tools place their markers with no error; Site Terrorist is refused', async () => {
    document.body.replaceChildren();
    const { mountForge } = await import('../src/forge/page');
    let api!: ForgeAgentApi;
    await mountForge(document, { onAgentReady: target => { api = target; } });
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => { errors.push(e.error ?? e.message); };
    window.addEventListener('error', onError);
    try {
      expect(await api.execute('type.set', { type: 1 }, api.read().revision)).toMatchObject({ ok: true });
      const input = document.querySelector<HTMLElement>('.fx-input')!;
      input.setPointerCapture = vi.fn(); input.releasePointerCapture = vi.fn();
      input.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 } as DOMRect);
      const pointer = (type: string, x: number, y: number) => {
        const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
        Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
        input.dispatchEvent(e);
      };
      const bomb = () => (api.read().layout!.objectives as { gameType?: number; bomb?: { start?: unknown; sites?: unknown[] } } | undefined);
      document.querySelector<HTMLButtonElement>('button[title^="Place the bomb\'s start"]')!.click();
      pointer('pointerdown', 400, 300); pointer('pointerup', 400, 300);
      await vi.waitFor(() => expect(bomb()?.bomb?.start).toBeDefined());
      document.querySelector<HTMLButtonElement>('button[title^="Place the site the SEALs plant at"]')!.click();
      pointer('pointerdown', 440, 300); pointer('pointerup', 440, 300);
      await vi.waitFor(() => expect(bomb()?.bomb?.sites ?? []).toHaveLength(1));
      document.querySelector<HTMLButtonElement>('button[title^="Place the site the Terrorists plant at"]')!.click();
      pointer('pointerdown', 480, 300); pointer('pointerup', 480, 300);
      expect(bomb()?.bomb?.sites ?? []).toHaveLength(1);
      expect(bomb()?.gameType).toBe(1);
      expect(errors).toEqual([]);
    } finally { window.removeEventListener('error', onError); }
  }, 90_000);
});
