// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Camera, Scene } from 'three';
import { CROSSROADS_XMAS } from '@s2u/archive/mapNames';
import { sha256Hex, type CreatorLayoutRecord } from '@s2u/creator-contracts';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import type { ForgeFanMapSource } from '../../src/forge/page';
import { emptyLayout } from '../../src/forge/layout';
import { encodeGeometry } from '../../src/forge/geometry/geometryFile';
import { box } from '../../src/forge/geometry/primitives';
import { getGeometry } from '../../src/forge/geometryStore';
import { recordOfLayout } from '../../src/forge/record';
import { saveNamed } from '../../src/forge/saves';
import type { LoadedMap } from '../../src/loadMap';
import type { ChristmasReader } from '../../src/variants/crossroadsXmasData';
import { freshSavesDb, readStoredList, storedSaves, writeStoredSaves } from './fakeSaves';
import { pressMenubar, pressNew } from './helpers/editor';

/**
 * LATER 3152, FROSTROADS-IN-FORGE (product track, a browser adaptation with no original; the owner, 2026-12-21:
 * "editable with no restrictions"; OT.R251; the Forge's picker is Crispy's, OT.R112): the Fan Maps group on the mounted
 * Forge. Its rows are New's card's (`chooseNewBase` lists `baseSel`'s groups), so the card is what is pinned, as
 * `./pageCustomMaps.test.ts` pins Custom Maps: after the page's own groups and before Custom Maps; absent when the event
 * is not offered or the disc has no Crossroads; chosen, Frostroads opens on MP72 as an ordinary layout -- its geometry
 * in this browser's store, its autosave on, Save as a plain save of the player's.
 *
 * The page is mounted as that test mounts it (only the GPU and the disc I/O replaced). The pair is a small synthetic one
 * given through `MountForgeOptions.fanMap`: the release's own pair is read by `./fanMapBase.test.ts`.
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
  sourceRequest = () => ({ kind: 'http', baseUrl: '/maps' });
}, labelOf: (_entries: unknown, _stem: string, fallback: string) => fallback }));

const VALUE = 'fan:MP72-xmas';
const RECT = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
const newCardSel = (): HTMLSelectElement | null => document.querySelector<HTMLSelectElement>('.fx-card select[aria-label="New layout"]');
const openNew = async (): Promise<HTMLSelectElement> => {
  pressNew(document);
  await vi.waitFor(() => expect(newCardSel()).not.toBeNull());
  return newCardSel()!;
};
const groupsOf = (sel: HTMLSelectElement): [string, string[]][] => [...sel.querySelectorAll('optgroup')].map((g) => [g.label, [...g.querySelectorAll('option')].map((o) => o.value)]);
const choose = (sel: HTMLSelectElement, value: string): void => {
  sel.value = value;
  sel.closest('.fx-card')!.querySelector<HTMLButtonElement>('button.fx-primary')!.click();
};
const MAP_LOAD_WAIT = 10_000;
/** A wait on the page's own stores under a loaded run (the whole folder at once): generous, never a behaviour's bound. */
const LOADED_WAIT = 20_000;

/** A small pair as the stager writes one: a raw layout on MP72 naming its geometry, the layout's hash its revision. */
async function syntheticPair(size = 1) {
  const mesh = box([0, 0, 0], [size, size, size], { textureName: null, size: () => [32, 32], scaleTexel: 1 / 32 });
  const geometry = encodeGeometry({ geo: { objects: [{ id: 'box', name: 'Box', kind: 'box', mesh }], collision: null, ownerNodes: null }, hull: null, lent: [] });
  const ref = `geometry:${await sha256Hex(geometry)}`;
  const layout = new TextEncoder().encode(JSON.stringify({
    forge: 1, base: { kind: 'map', archive: 'MP72' }, name: 'A WORKING NAME',
    pieces: [
      { asset: 'MP72:crate', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 20, 1], id: 'p15' },
      { asset: 'MP72:crate', m: [-1, 0, -1.2246467991473532e-16, 0, 0, 1, 0, 0, 1.2246467991473532e-16, 0, -1, 0, 30.5, 0, 12.2, 1], id: 'p17' },
    ],
    spawns: [], geometry: ref,
  }) + '\n');
  const reads: string[] = [];
  const read: ChristmasReader = async (name) => { reads.push(name); return name === CROSSROADS_XMAS.layout ? layout : name === CROSSROADS_XMAS.geometry ? geometry : undefined; };
  return { read, reads, geometry, ref, revision: await sha256Hex(layout) };
}
/** A disc map as the page reads it, with a crate to place (no disc data). */
async function discMap(stem: string): Promise<LoadedMap> {
  const { blankLibraryMap, floorMesh } = await import('../../src/forge/matchMap');
  return { ...blankLibraryMap(stem, 1000), path: `synthetic/${stem}`, name: stem, world: [floorMesh(1000)],
    props: [{ modelName: 'crate', parts: [floorMesh(4)], matrices: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), order: 0, alternate: false, facade: 0, lod: null, paths: ['world/crate'] }] } as unknown as LoadedMap;
}

describe('LATER 3152: Fan Maps on the mounted Forge', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    freshSavesDb();
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    archiveEntries.length = 0;
    archiveEntries.push({ stem: 'MP2', path: 'synthetic/MP2', label: 'Frostfire', campaign: false }, { stem: 'MP72', path: 'synthetic/MP72', label: 'Crossroads', campaign: false });
    archiveLoad.mockReset().mockImplementation((stem) => discMap(stem));
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); for (const e of Array.from(document.body.children)) e.remove(); vi.unstubAllGlobals(); });

  async function mount(fanMap: ForgeFanMapSource): Promise<ForgeAgentApi> {
    const { mountForge } = await import('../../src/forge/page');
    let api: ForgeAgentApi | null = null;
    await mountForge(document, { onAgentReady: (a) => { api = a; }, fanMap });
    await vi.waitFor(() => expect(api).not.toBeNull());
    await vi.waitFor(() => expect(api!.status().map).toMatch(/^blank:/));
    for (const e of document.querySelectorAll<HTMLElement>('.fx-viewport, .fx-input')) e.getBoundingClientRect = () => RECT;
    return api!;
  }

  it('the group follows the page\'s own groups, one row named Frostroads; Custom Maps stays last', async () => {
    const pair = await syntheticPair();
    await writeStoredSaves((list) => saveNamed(list, 'My floor', recordOfLayout(emptyLayout({ kind: 'blank', library: 'MP2' }), 'My floor'), 5, 's1').saves);
    await mount({ available: () => true, read: pair.read, revision: pair.revision });
    const sel = await openNew();
    expect(groupsOf(sel).slice(-3)).toEqual([['Multiplayer', ['MP72', 'MP2']], ['Fan Maps', [VALUE]], ['Custom Maps', ['save:s1']]]);
    expect(sel.querySelector(`option[value="${VALUE}"]`)!.textContent).toBe('Frostroads');
    expect(pair.reads).toEqual([]);                                  // listed without a read: the pair is fetched only when chosen
  }, 90_000);

  it('no group when the event is not offered, and none on a disc without Crossroads', async () => {
    const pair = await syntheticPair();
    await mount({ available: () => false, read: pair.read, revision: pair.revision });
    expect(groupsOf(await openNew()).map(([g]) => g)).not.toContain('Fan Maps');
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    for (const e of Array.from(document.body.children)) e.remove();
    freshSavesDb();
    archiveEntries.length = 0;
    archiveEntries.push({ stem: 'MP2', path: 'synthetic/MP2', label: 'Frostfire', campaign: false });
    await mount({ available: () => true, read: pair.read, revision: pair.revision });
    expect(groupsOf(await openNew()).map(([g]) => g)).not.toContain('Fan Maps');
  }, 90_000);

  it('chosen, Frostroads opens on Crossroads as an ordinary layout: its geometry kept here, its autosave on, Save as a plain save', async () => {
    const pair = await syntheticPair();
    const api = await mount({ available: () => true, read: pair.read, revision: pair.revision });
    choose(await openNew(), VALUE);
    await vi.waitFor(() => expect(api.status().map).toBe('MP72'), { timeout: MAP_LOAD_WAIT });
    await vi.waitFor(() => expect(api.read().layout!.name).toBe('Frostroads'));
    expect(api.read().layout!.pieces).toHaveLength(2);
    // The pair's geometry is in this browser's store under the name the layout carries.
    expect(Array.from((await getGeometry(pair.ref))!)).toEqual(Array.from(pair.geometry));
    // An ordinary layout: an edit is taken (a bundle's read-only base refuses none either, but never autosaves) ...
    expect(await api.execute('piece.place', { asset: 'MP72:crate', at: [8, 0, 8] }, api.read().revision)).toMatchObject({ ok: true });
    // ... and autosaved, the geometry still named.
    // (The open autosaves too, with the pair's two pieces: the wait is for the edit's.)
    const kept = async (): Promise<CreatorLayoutRecord> => JSON.parse((await readStoredList('autosave')).text ?? '{"pieces":[]}') as CreatorLayoutRecord;
    await vi.waitFor(async () => { const r = await kept(); expect(r.name).toBe('Frostroads'); expect(r.pieces).toHaveLength(3); }, { timeout: LOADED_WAIT });
    const autosave = await kept();
    expect(autosave.geometry).toBe(pair.ref);
    const chip = document.querySelector('[data-forge-chip="save"]')?.textContent ?? '';
    expect(chip).not.toContain('Host’s layout');
    // File > Save as: the ordinary card (a bundle's says it is read-only), then a save of the player's own.
    pressMenubar(document, 'File', 'Save as…');
    await vi.waitFor(() => expect(document.querySelector('.fx-card input')).not.toBeNull());
    const card = document.querySelector('.fx-card input')!.closest('.fx-card')!;
    expect(card.textContent).not.toMatch(/read-only/i);
    expect(document.querySelector<HTMLInputElement>('.fx-card input')!.value).toBe('Frostroads');
    card.querySelector<HTMLButtonElement>('button.fx-primary')!.click();
    await vi.waitFor(async () => expect((await storedSaves()).map((x) => x.name)).toEqual(['Frostroads']));
    const [save] = await storedSaves();
    expect((save!.record as CreatorLayoutRecord).base).toBe('MP72');
    expect((save!.record as CreatorLayoutRecord).geometry).toBe(pair.ref);
    expect(save!.record.pieces).toHaveLength(3);
    // The save is listed like any other, beside the fan map's own row.
    const groups = groupsOf(await openNew());
    expect(groups.slice(-2)).toEqual([['Fan Maps', [VALUE]], ['Custom Maps', [`save:${save!.id}`]]]);
  }, 90_000);

  // The owner, 2026-12-21: "we're not turning this on without frostroad's geometry as well": a shared copy is a file, and
  // the file carries the geometry (`../../src/forge/layoutFile`), so another browser opens the whole map.
  it('Download writes a file that carries the geometry, and that file opened in a browser without it puts the geometry back', async () => {
    const pair = await syntheticPair(3);                           // its own geometry: the store's module outlives a test
    const blobs: Blob[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { blobs.push(b); return 'blob:forge'; }, revokeObjectURL: () => undefined }));
    const api = await mount({ available: () => true, read: pair.read, revision: pair.revision });
    choose(await openNew(), VALUE);
    await vi.waitFor(() => expect(api.read().layout!.name).toBe('Frostroads'), { timeout: MAP_LOAD_WAIT });
    // The open is over once its autosave is written: a Download pressed while the page still opens is refused and said.
    await vi.waitFor(async () => expect((await readStoredList('autosave')).text ?? '').toContain('Frostroads'), { timeout: LOADED_WAIT });
    pressMenubar(document, 'File', 'Download');
    await vi.waitFor(() => expect(blobs).toHaveLength(1), { timeout: LOADED_WAIT });
    const text = await blobs[0]!.text();
    const file = JSON.parse(text) as { schema: string; version: number; layout: CreatorLayoutRecord; geometry: { id: string; gzip: string } };
    expect(file.schema).toBe('forge-layout-file');
    expect(file.layout.name).toBe('Frostroads');
    expect(file.layout.pieces).toHaveLength(2);
    expect(file.layout.geometry).toBe(pair.ref);
    expect(file.geometry.id).toBe(pair.ref);
    const { readLayoutFile } = await import('../../src/forge/layoutFile');
    expect(Array.from((await readLayoutFile(text, 'x')).geometry!.bytes)).toEqual(Array.from(pair.geometry));
    const log = (): string[] => {
      const list = document.querySelector('.fx-notify-log');
      if (list?.hasAttribute('hidden') !== false) document.querySelector<HTMLButtonElement>('.fx-log-btn')!.click();
      return [...document.querySelectorAll('.fx-notify-log__item')].map((li) => li.textContent ?? '');
    };
    expect(log().some((m) => /does not carry/.test(m))).toBe(false);   // the old warning is gone: the file carries them
    // Another browser: a page with empty stores opens the file, and the geometry is in its store before the layout.
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    for (const e of Array.from(document.body.children)) e.remove();
    freshSavesDb();
    vi.resetModules();                                             // the page and its geometry store made again, on the fresh database
    const { getGeometry: get } = await import('../../src/forge/geometryStore');
    expect(await get(pair.ref)).toBeNull();
    const second = await mount({ available: () => false, read: pair.read, revision: pair.revision });
    const input = document.querySelector<HTMLInputElement>('.fx-group--base input[type="file"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([text], 'forge-frostroads.json', { type: 'application/json' })] });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(second.read().layout!.name).toBe('Frostroads'), { timeout: LOADED_WAIT });
    expect(second.status().map).toBe('MP72');
    expect(second.read().layout!.pieces).toHaveLength(2);
    expect(Array.from((await get(pair.ref))!)).toEqual(Array.from(pair.geometry));
    expect(log().some((m) => /geometry edits are not in this browser/.test(m))).toBe(false);
  }, 90_000);

  it('a pair that does not read opens nothing: said, and the layout open stays', async () => {
    const pair = await syntheticPair(2);                           // its own geometry: the store's module outlives a test
    const api = await mount({ available: () => true, read: pair.read, revision: '0'.repeat(64) });
    choose(await openNew(), VALUE);
    const log = (): string[] => {
      const list = document.querySelector('.fx-notify-log');
      if (list?.hasAttribute('hidden') !== false) document.querySelector<HTMLButtonElement>('.fx-log-btn')!.click();
      return [...document.querySelectorAll('.fx-notify-log__item')].map((li) => li.textContent ?? '');
    };
    await vi.waitFor(() => expect(log().some((m) => /Frostroads could not be opened/.test(m))).toBe(true), { timeout: 5000 });
    expect(api.status().map).toMatch(/^blank:/);
    expect(await getGeometry(pair.ref)).toBeNull();
  }, 90_000);
});
