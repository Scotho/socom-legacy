// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Camera, Scene } from 'three';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import type { LoadedMap } from '../../src/loadMap';
import { freshSavesDb } from './fakeSaves';
import { pressMenubar } from './helpers/editor';

/**
 * The geometry tools on the mounted Forge, driven as the agent drives them (`geometry.mode`, `.create`, `.select`,
 * `.tool`): the findings of the Forge review of 2026-12-22 that are the EDITOR's own (product track; no game value and
 * nothing the room makes solid). Each case failed first. The page is mounted as `./pageSavedGeometry.test.ts` mounts it
 * (only the GPU and the disc I/O replaced).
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
  return { ...blankLibraryMap(stem, 1000), path: `synthetic/${stem}`, name: stem, world: [floorMesh(1000)],
    props: [{ modelName: 'crate', parts: [floorMesh(4)], matrices: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), order: 0, alternate: false, facade: 0, lod: null, paths: ['world/crate'] }] } as unknown as LoadedMap;
}

type Mesh = { id: string; verts: number[]; faces: (number[] | null)[] };
type ToolResult = { changed: boolean; said: string | null; warned: boolean; made?: string[]; state: { objects: { id: string; kind: string }[]; selection: { objects: string[] } } };

describe('the Forge review of 2026-12-22: the geometry tools on the mounted page', () => {
  beforeEach(() => {
    vi.resetModules();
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

  /** The Forge mounted with Geometry mode on, and one operation run as the agent runs it (its answer's data). */
  async function geometryOn() {
    const { mountForge } = await import('../../src/forge/page');
    let api: ForgeAgentApi | null = null;
    await mountForge(document, { onAgentReady: (a) => { api = a; } });
    await vi.waitFor(() => expect(api).not.toBeNull());
    await vi.waitFor(() => expect(api!.status().map).toMatch(/^(blank:|MP)/));
    for (const e of document.querySelectorAll<HTMLElement>('.fx-viewport, .fx-input')) e.getBoundingClientRect = () => RECT;
    const run = async <T>(operation: string, args: Record<string, unknown>): Promise<T> => {
      const answer = await api!.execute(operation, args, api!.read().revision);
      expect(answer, `${operation}: ${JSON.stringify(answer).slice(0, 400)}`).toMatchObject({ ok: true });
      return (answer as unknown as { data: T }).data;
    };
    await run('geometry.mode', { on: true });
    /** A block on the floor, `height` high: its id. */
    const block = async (from: [number, number], to: [number, number], height: number): Promise<string> => {
      const made = await run<ToolResult>('geometry.create', { shape: 'block', from, to, height });
      expect(made).toMatchObject({ changed: true });
      return made.made![0]!;
    };
    const mesh = (id: string): Promise<Mesh> => run<Mesh>('geometry.read', { id });
    /** The face of `m` whose points all stand at height `y`. */
    const faceAt = (m: Mesh, y: number): number => m.faces.findIndex((f) => !!f && f.every((v) => Math.abs(m.verts[v * 3 + 1]! - y) < 1e-6));
    return { run, block, mesh, faceAt };
  }

  // Row 34: Bridge merged its second object into the first BEFORE it knew whether the bridge could be made. Refused, the
  // second object was gone all the same: no undo step, no redraw, the selection still naming it; and where one side was
  // a section of the map, the person's own object had been taken into the map.
  it('row 34: a Bridge between two objects that is refused leaves both objects as they were', async () => {
    const { run, block, mesh, faceAt } = await geometryOn();
    const a = await block([0, 0], [10, 10], 10), b = await block([20, 0], [30, 10], 10);
    const wasA = await mesh(a), wasB = await mesh(b);
    const topA = faceAt(wasA, 10), topB = faceAt(wasB, 10);
    expect([topA, topB].every((f) => f >= 0)).toBe(true);
    await run('geometry.select', { mode: 'face', picks: [{ id: a, items: [topA] }, { id: b, items: [topB] }] });
    // Two tops at one height lie in one plane: no bridge can be made between them.
    const bridged = await run<ToolResult>('geometry.tool', { tool: 'bridge' });
    expect(bridged, JSON.stringify(bridged).slice(0, 400)).toMatchObject({ changed: false, warned: true });
    // Both objects stand, each with its own points and its six faces, and the selection names what is there.
    expect(bridged.state.objects.map((o) => o.id)).toEqual(expect.arrayContaining([a, b]));
    const nowA = await mesh(a), nowB = await mesh(b);
    expect(nowA).toEqual(wasA);
    expect(nowB).toEqual(wasB);
    expect(bridged.state.selection.objects.slice().sort()).toEqual([a, b].sort());
  }, 300_000);

  // Row 33: Ctrl+Z pressed while the paint button is still held. The undo put the step's geometry back, so the paint was
  // gone, but the stroke stayed open: on release the editor said "5 faces painted" and recorded a step holding none of
  // them, which emptied the redo list -- the edit just undone could not be brought back.
  it('row 33: an undo while a paint stroke is open drops the stroke: nothing is recorded on release, and the redo is still there', async () => {
    const { GeometryEditor } = await import('../../src/forge/geometry/editor');
    const seen = vi.spyOn(GeometryEditor.prototype, 'agentState');
    const { run, block } = await geometryOn();
    const a = await block([0, 0], [10, 10], 10), b = await block([20, 0], [30, 10], 10);
    const ids = async (): Promise<string[]> => (await run<{ objects: { id: string }[] }>('geometry.read', {})).objects.map((o) => o.id);
    expect(await ids()).toEqual(expect.arrayContaining([a, b]));
    // A stroke in progress, as a held paint button keeps it (a button cannot be held from here, so the stroke's own
    // record is set as the brush sets it at the press: five faces painted so far).
    type Painting = { stroke: { pointerId: number; lastX: number; lastY: number; done: Set<string>; faces: number; twins: () => never[] } | null; endStroke(): void };
    const editor = seen.mock.instances[0] as unknown as Painting;
    editor.stroke = { pointerId: 1, lastX: 0, lastY: 0, done: new Set(['painted']), faces: 5, twins: () => [] };
    pressMenubar(document, 'Edit', 'Undo');                          // the second block's making, undone in mid-stroke
    await vi.waitFor(async () => expect(await ids()).not.toContain(b), { timeout: 10_000 });
    expect(editor.stroke).toBeNull();                                // the open stroke went with the undo
    editor.endStroke();                                              // the button let go
    // Nothing was recorded at the release, so the redo is still there and brings the block back.
    pressMenubar(document, 'Edit', 'Redo');
    await vi.waitFor(async () => expect(await ids()).toContain(b), { timeout: 10_000 });
    expect(await ids()).toEqual(expect.arrayContaining([a, b]));
  }, 300_000);
});
