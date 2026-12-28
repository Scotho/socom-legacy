// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Camera, Scene } from 'three';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import type { CollisionMesh, HullPoly } from '../../src/forge/geometry/collision';
import type { WorldGeometry } from '../../src/forge/geometry/world';
import type { LoadedMap } from '../../src/loadMap';
import { freshSavesDb } from './fakeSaves';

/**
 * Merge Meshes and the collision of what it merges (the Forge review of 2026-12-22, rows 23 and 53; GUARDED: it decides
 * what the room makes solid for a shape merged from now on; a browser adaptation, the Forge's own tool, no game value).
 *
 * A shape made with collision of its OWN -- stairs (a ramp), a ladder (its climb), a railing or a column (a box), or any
 * solid whose collision was edited by hand -- keeps that collision as a collision object beside it. Merge Meshes moved
 * the faces and never looked at those objects, so the result went by the order picked:
 *  - stairs first, then a box: Build used the stairs' ramp alone; the box was drawn, and players and shots passed through;
 *  - a box first, then stairs: the ramp was dropped and the steps collided one by one (a ladder lost its climb).
 * The merged object carries the collision of every part: a part's own where it has one, else the one its faces make.
 * The page is mounted as `./pageSavedGeometry.test.ts` mounts it; the collision is read as Build makes it
 * (`buildHullMesh`, then the collision objects over it, `applyHullEdits`).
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

type ToolResult = { changed: boolean; said: string | null; warned: boolean; made?: string[]; state: { objects: { id: string; kind: string }[] } };
type Editor = { savedGeometry(): { geo: WorldGeometry; hull: WorldGeometry | null } | null; hullGeo: WorldGeometry | null };

describe('rows 23 and 53: Merge Meshes keeps the collision of every part', () => {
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

  // Stairs 20 wide, 40 long and 20 high at the origin; a box 20 by 20 and 10 high well away from them.
  const STAIRS = { from: [0, 0] as [number, number], to: [20, 40] as [number, number], height: 20 };
  const BOX = { from: [100, 0] as [number, number], to: [120, 20] as [number, number], height: 10 };

  /** The Forge mounted, Geometry mode on, stairs and a box made; the collision Build makes of what the editor holds. */
  async function made() {
    const { GeometryEditor } = await import('../../src/forge/geometry/editor');
    const seen = vi.spyOn(GeometryEditor.prototype, 'agentState');
    const { buildHullMesh } = await import('../../src/forge/geometry/world');
    const { applyHullEdits } = await import('../../src/forge/geometry/hullGeometry');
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
    const stairs = (await run<ToolResult>('geometry.create', { shape: 'stairs', ...STAIRS })).made![0]!;
    const box = (await run<ToolResult>('geometry.create', { shape: 'block', ...BOX })).made![0]!;
    const editor = seen.mock.instances[0] as unknown as Editor;
    /** Build's collision of what the editor holds now: the solid objects' own, the collision objects over it. */
    const collision = (): HullPoly[] => {
      const saved = editor.savedGeometry()!;
      const g: WorldGeometry = saved.geo.collision ? saved.geo : { ...saved.geo, collision: { grid: {} as CollisionMesh['grid'], owners: [], polys: [] } };
      const c = buildHullMesh(g)!;
      if (saved.hull) applyHullEdits(g, c, saved.hull, null);
      return c.polys;
    };
    const merge = async (first: string, second: string): Promise<ToolResult> => {
      await run('geometry.select', { mode: 'object', picks: [{ id: first }, { id: second }] });
      const merged = await run<ToolResult>('geometry.tool', { tool: 'mergemeshes' });
      expect(merged, JSON.stringify(merged).slice(0, 300)).toMatchObject({ changed: true });
      return merged;
    };
    /**
     * A shape's collision deleted, as deleting its object on the Collision layer records it (`editor.ts`: the shape's
     * id kept in the collision layer's `clearedSolids`, so Build makes it none): the shape is drawn and walked through.
     */
    const clearCollisionOf = (id: string): void => {
      const hull = editor.hullGeo!;
      hull.objects = hull.objects.filter((h) => h.hullOf !== id);
      hull.clearedSolids = [...new Set([...(hull.clearedSolids ?? []), id])];
    };
    return { stairs, box, collision, merge, clearCollisionOf };
  }

  const within = (p: HullPoly, at: { from: [number, number]; to: [number, number] }): boolean =>
    p.points.every((q) => q[0] >= at.from[0] - 1e-3 && q[0] <= at.to[0] + 1e-3 && q[2] >= at.from[1] - 1e-3 && q[2] <= at.to[1] + 1e-3);
  const ys = (p: HullPoly): number[] => p.points.map((q) => q[1]);
  const level = (p: HullPoly): boolean => Math.max(...ys(p)) - Math.min(...ys(p)) < 1e-3;
  /** The box's top is a floor to stand on: a level polygon at its height over its footprint. */
  const boxTop = (polys: HullPoly[]): HullPoly[] => polys.filter((p) => within(p, BOX) && level(p) && Math.abs(ys(p)[0]! - BOX.height) < 1e-3);
  /** The stairs' ramp: a sloping polygon from the floor to the top over their footprint (not a side or back wall, which stands upright). */
  const ramp = (polys: HullPoly[]): HullPoly[] => polys.filter((p) => within(p, STAIRS) && Math.min(...ys(p)) < 1e-3 && Math.max(...ys(p)) > STAIRS.height - 1e-3 && !upright(p));
  const upright = (p: HullPoly): boolean => { const a = p.points[0]!, b = p.points[1]!, c = p.points[2]!; const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]); return Math.abs(ny) < 1e-6; };
  /** A step's tread: a level polygon over the stairs' footprint at a height between the floor and the top. */
  const treads = (polys: HullPoly[]): HullPoly[] => polys.filter((p) => within(p, STAIRS) && level(p) && ys(p)[0]! > 1e-3 && ys(p)[0]! < STAIRS.height - 1e-3);

  it('before any merge: the stairs collide as their ramp, not step by step, and the box as a box', async () => {
    const { collision } = await made();
    const polys = collision();
    expect(ramp(polys).length).toBeGreaterThan(0);
    expect(treads(polys)).toEqual([]);
    expect(boxTop(polys).length).toBeGreaterThan(0);
  }, 300_000);

  it('stairs first, then the box: the box is still solid, and the ramp is kept', async () => {
    const { stairs, box, collision, merge } = await made();
    const merged = await merge(stairs, box);
    expect(merged.state.objects.map((o) => o.id)).not.toContain(box);
    const polys = collision();
    expect(boxTop(polys).length, 'the box must be stood on').toBeGreaterThan(0);
    expect(ramp(polys).length, 'the ramp must be kept').toBeGreaterThan(0);
    expect(treads(polys), 'the steps must not collide one by one').toEqual([]);
  }, 300_000);

  // Reader 1 of #1236 (F1): a part whose collision its maker had DELETED must not become solid again by a merge. The
  // first cure gave such a part the collision its faces make ("as Build makes it of a solid object"), but Build makes
  // none for a shape whose collision was deleted.
  it.each([['the stairs', false], ['the box', true]] as const)('a box whose collision was deleted stays walked through after a merge (%s first), and the ramp is kept', async (_name, boxFirst) => {
    const { stairs, box, collision, merge, clearCollisionOf } = await made();
    clearCollisionOf(box);
    expect(boxTop(collision()), 'before the merge the box is walked through').toEqual([]);
    expect(ramp(collision()).length).toBeGreaterThan(0);
    await (boxFirst ? merge(box, stairs) : merge(stairs, box));
    const polys = collision();
    expect(boxTop(polys), 'the box must stay walked through').toEqual([]);
    expect(polys.filter((p) => within(p, BOX)), 'nothing of the box collides').toEqual([]);
    expect(ramp(polys).length, 'the ramp must be kept').toBeGreaterThan(0);
    expect(treads(polys)).toEqual([]);
  }, 300_000);

  it('the box first, then the stairs: the ramp is kept, not the steps one by one, and the box is still solid', async () => {
    const { stairs, box, collision, merge } = await made();
    const merged = await merge(box, stairs);
    expect(merged.state.objects.map((o) => o.id)).not.toContain(stairs);
    const polys = collision();
    expect(ramp(polys).length, 'the ramp must be kept').toBeGreaterThan(0);
    expect(treads(polys), 'the steps must not collide one by one').toEqual([]);
    expect(boxTop(polys).length, 'the box must be stood on').toBeGreaterThan(0);
  }, 300_000);
});
