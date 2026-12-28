// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Camera, Scene } from 'three';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import type { CollisionMesh, HullPoly } from '../../src/forge/geometry/collision';
import type { WorldGeometry } from '../../src/forge/geometry/world';
import type { LoadedMap } from '../../src/loadMap';
import { freshSavesDb } from './fakeSaves';

/**
 * A map section deleted on the Geometry layer, and one undo (the Forge review of 2026-12-22, rows 28 and 31; GUARDED:
 * what the room makes solid; a browser adaptation, the editor's own delete and undo). On the mounted Forge, driven as
 * the agent drives it: a map of two sections (a hut and a yard, a triangle each, their collision tagged by section);
 * the yard's collision is moved by hand on the Collision layer (a recorded edit, so undo knows it); the yard is deleted
 * on the Geometry layer; then one undo. The collision is read as Build makes it of what the editor holds
 * (`buildHullMesh`, then the collision objects over it, `applyHullEdits`).
 *  - the delete: none of the yard's collision is built (it was put back whole, lifted, an invisible floor);
 *  - the undo: the yard's faces are back AND its hand-edited collision, where the hand left it.
 * And the two readers' findings on the first cure, each through the editor's own delete and then Build:
 *  - A: the two sections' collision merged by hand on the Collision layer -- deleting either section takes its own
 *    collision and leaves the other solid (the first cure made the other walk-through, or left an invisible wall);
 *  - B: a blocker of the yard's own, far from its drawn faces, taken out by hand -- deleting the yard does not bring it
 *    back (the first cure handed the node back to Build, which kept the disc's far polygon).
 * The page is mounted as `./pageSavedGeometry.test.ts` mounts it (the GPU and the disc I/O replaced).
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
/** The hut's triangle and the yard's, on the floor: each drawn under its own world node, each with its own collision. */
const HUT = [0, 0, 0, 0, 0, 100, 100, 0, 0];
const YARD = [300, 0, 0, 300, 0, 100, 400, 0, 0];
/** A blocker of the yard's own, 50 up: collision with nothing drawn, far from the yard's drawn faces (case B). */
const BLOCKER = [300, 50, 0, 300, 50, 100, 400, 50, 0];
const LIFT = 4;
const withBlocker = vi.hoisted(() => ({ on: false }));
async function sectionMap(stem: string): Promise<LoadedMap> {
  const { blankLibraryMap } = await import('../../src/forge/matchMap');
  const { packGround } = await import('../../src/mover');
  const look = { lit: true, order: 1, orderEnd: 1, cull: true, alternate: false, scroll: null, fog: true };
  const draw = (positions: number[], node: number) => ({
    ...look, textureName: 'a', positions: new Float32Array(positions), uvs: new Float32Array(positions.length / 3 * 2), colors: new Float32Array(positions.length / 3 * 4).fill(1),
    normals: null, faceNormals: null, indices: new Uint32Array([...Array(positions.length / 3).keys()]), triNodes: new Uint16Array([node]),
  });
  const cell = 640;
  const grid = { atomCount: 8192, posts: 16, cellDim: cell, cellsX: 4, cellsZ: 4, originX: -2 * cell, originZ: -2 * cell };
  const poly = (path: string, points: number[], material: number) => ({ modelName: 'worldmodel', path, region: 0, ditype: 3, material, ptcount: 3, cameratype: 0, points: new Float32Array(points) });
  const yard = withBlocker.on ? [poly('worldmodel/yard', YARD, 9), poly('worldmodel/yard', BLOCKER, 9)] : [poly('worldmodel/yard', YARD, 9)];
  return {
    ...blankLibraryMap(stem, 1000), path: `synthetic/${stem}`, name: stem,
    world: [draw(HUT, 0), draw(YARD, 1)],
    worldNodes: [{ key: 'world:hut#0', name: 'hut' }, { key: 'world:yard#0', name: 'yard' }],
    ownerNodes: [0, 1],
    ground: packGround(grid, [poly('worldmodel/hut', HUT, 7), ...yard],
      [{ modelName: 'worldmodel', path: 'worldmodel/hut', first: 0, count: 1 }, { modelName: 'worldmodel', path: 'worldmodel/yard', first: 1, count: yard.length }]),
  } as unknown as LoadedMap;
}

type ToolResult = { changed: boolean; said: string | null; warned: boolean };
type Editor = { savedGeometry(): { geo: WorldGeometry; hull: WorldGeometry | null } | null; hullGeo: WorldGeometry | null };

describe('rows 28 and 31: a map section deleted on the Geometry layer, through the editor\'s own delete and then Build', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    freshSavesDb();
    history.replaceState(null, '', '/forge?floor');
    localStorage.clear();
    withBlocker.on = false;
    archiveEntries.length = 0;
    archiveEntries.push({ stem: 'MP2', path: 'synthetic/MP2', label: 'Frostfire', campaign: false });
    archiveLoad.mockReset().mockImplementation((stem) => sectionMap(stem));
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); for (const e of Array.from(document.body.children)) e.remove(); vi.unstubAllGlobals(); });

  /** The Forge mounted on the two-section map with the Collision layer open (its collision as objects, one a section). */
  async function onCollisionLayer() {
    const { GeometryEditor } = await import('../../src/forge/geometry/editor');
    const seen = vi.spyOn(GeometryEditor.prototype, 'agentState');
    const { buildHullMesh, objectFaces } = await import('../../src/forge/geometry/world');
    const { applyHullEdits } = await import('../../src/forge/geometry/hullGeometry');
    const { facePoints, liveFaces } = await import('../../src/forge/geometry/editMesh');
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
    await run('layout.base', { base: { kind: 'map', archive: 'MP2' } });
    await vi.waitFor(() => expect(api!.status().map).toBe('MP2'));
    await run('geometry.mode', { on: true, layer: 'collision' });
    const editor = seen.mock.instances[0] as unknown as Editor;
    /**
     * The collision Build makes of what the editor holds now, by where it stands (whatever owner Build files it under):
     * the heights of each polygon over the hut's ground (x under 200) and over the yard's.
     */
    const built = (): { hut: number[][]; yard: number[][] } => {
      const saved = editor.savedGeometry()!;
      const c = buildHullMesh(saved.geo)! as CollisionMesh;
      if (saved.hull) applyHullEdits(saved.geo, c, saved.hull, null);
      const at = (yard: boolean): number[][] => c.polys.filter((p: HullPoly) => (p.points[0]![0] >= 200) === yard).map((p: HullPoly) => p.points.map((q) => q[1])).sort((a, b) => a[0]! - b[0]!);
      return { hut: at(false), yard: at(true) };
    };
    const drawn = (node: number): number => { const o = editor.savedGeometry()!.geo.objects.find((x) => x.group === node); return o ? objectFaces(o).length : 0; };
    const hullOf = (node: number) => {
      const o = editor.hullGeo!.objects.find((x) => x.hullNode === node);
      expect(o, `node ${node} has a collision object of its own`).toBeDefined();
      return o!;
    };
    /** A section deleted on the Geometry layer, as the Outliner's Delete and the Delete key do. */
    const deleteSection = async (id: string): Promise<ToolResult> => {
      await run('geometry.mode', { on: true, layer: 'geometry' });
      await run('geometry.select', { mode: 'object', picks: [{ id, items: [] }] });
      const deleted = await run<ToolResult>('geometry.tool', { tool: 'delete' });
      expect(deleted).toMatchObject({ changed: true });
      return deleted;
    };
    return { run, editor, built, drawn, hullOf, deleteSection, facePoints, liveFaces };
  }
  const FLOOR = [0, 0, 0], LIFTED = [LIFT, LIFT, LIFT];
  /** The Forge's line when a delete took collision edited or made by hand (the main controller's wording, 2026-12-22). */
  const WENT = 'Collision you edited by hand went with it. Undo brings it back.';

  it('a section whose collision was never edited: the delete says nothing of hand-edited collision', async () => {
    const { run, deleteSection } = await onCollisionLayer();
    await run('geometry.mode', { on: true, layer: 'geometry' });
    expect((await deleteSection('world:yard#0')).said).not.toBe(WENT);
  }, 300_000);

  it('the delete builds none of the section\'s collision; one undo gives back its faces and its hand-edited collision', async () => {
    const { run, editor, built, drawn, hullOf, deleteSection } = await onCollisionLayer();
    // The yard's collision moved by hand: a recorded edit, so the page's undo knows it.
    await run('geometry.select', { mode: 'object', picks: [{ id: hullOf(1).id, items: [] }] });
    expect(await run<ToolResult>('geometry.move', { delta: [0, LIFT, 0] })).toMatchObject({ changed: true });
    expect(editor.hullGeo!.objects.find((o) => o.hullNode === 1)?.manual, 'edited by hand').toBe(true);
    expect(built(), 'its collision where the hand left it').toEqual({ hut: [FLOOR], yard: [LIFTED] });

    // ...and the Forge says so, in its ordinary message line: nothing a maker did by hand goes unsaid.
    expect((await deleteSection('world:yard#0')).said).toBe(WENT);
    expect(drawn(1), 'the yard is gone from view').toBe(0);
    expect(built(), 'and nothing of it blocks; the hut as it was').toEqual({ hut: [FLOOR], yard: [] });

    await run('undo', {});
    await vi.waitFor(() => expect(drawn(1), 'the yard drawn again').toBeGreaterThan(0));
    expect(built(), 'its hand-edited collision back, where the hand left it').toEqual({ hut: [FLOOR], yard: [LIFTED] });
  }, 300_000);

  it.each([
    ['the first of the two (whose object holds both)', 'world:hut#0', { hut: [], yard: [FLOOR] }],
    ['the second', 'world:yard#0', { hut: [FLOOR], yard: [] }],
  ] as const)('A: two sections\' collision merged by hand, then %s deleted: its own collision goes, the other stays solid', async (_which, id, after) => {
    const { run, built, hullOf, deleteSection } = await onCollisionLayer();
    await run('geometry.select', { mode: 'object', picks: [{ id: hullOf(0).id, items: [] }, { id: hullOf(1).id, items: [] }] });
    expect(await run<ToolResult>('geometry.tool', { tool: 'mergemeshes' })).toMatchObject({ changed: true });
    expect(built(), 'merged: both still solid').toEqual({ hut: [FLOOR], yard: [FLOOR] });
    await deleteSection(id);
    expect(built()).toEqual(after);
  }, 300_000);

  it('B: a blocker the maker took out by hand does not come back when the section is deleted', async () => {
    withBlocker.on = true;
    const { run, built, hullOf, deleteSection, facePoints, liveFaces } = await onCollisionLayer();
    // Nothing is built yet to read: the editor holds no saved geometry before the first edit (`savedGeometry` is null),
    // so the blocker is found on the collision object itself, and Build is read after the hand edit.
    const yard = hullOf(1);
    const blocker = liveFaces(yard.mesh).find((f) => facePoints(yard.mesh, f)[0]![1] === 50);
    expect(blocker, 'the blocker is a face of the yard\'s collision object').toBeDefined();
    await run('geometry.select', { mode: 'face', picks: [{ id: yard.id, items: [blocker!] }] });
    expect(await run<ToolResult>('geometry.tool', { tool: 'delete' })).toMatchObject({ changed: true });
    expect(built(), 'the blocker gone, by the hand edit').toEqual({ hut: [FLOOR], yard: [FLOOR] });
    await deleteSection('world:yard#0');
    expect(built(), 'nothing of the yard, and no blocker back').toEqual({ hut: [FLOOR], yard: [] });
  }, 300_000);
});
