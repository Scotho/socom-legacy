// @vitest-environment node
// XBOX-PERF piece 5, the world merge's fourth fold (simulation track: what the game draws). Off the disc: it SKIPS without
// MP81, and a skip is said, never a pass.
//
// THE DEFECT (a rendered browser run on a GPU PC, record XP-WORLDMERGE-PC4 at 67352baa0f, both renderers): on MP81 at the
// roof spawn (research 436's sky-drawn control pose; `sceneRegionGate.devdisc.test.ts`'s ROOF_EYE) with the world merge ON
// and the engine order ON, the sky is not drawn -- 0 draws under `worldmodel/sky_follow=sky_follow/skyplane` where the
// merge off drew 6, and the engine order off with the merge on drew the run. Under the engine order a run's MEMBERS are
// drawn in its place (`../src/world` `drawRunsAsMembers`, D2).
//
// What this file holds, at the roof pose, the merge on against the merge off, the engine order on, through the page's own
// frame (`buildPageWorld`'s hold, `view.frame`, the region gate) and three's own projection (`projected`, below):
// - MEASURED, with no warm-up: each sky member on the cameras' layer, shown, hung under its run, at its run's world matrix,
//   its own bounding sphere holding every vertex its index range draws, and three's frustum verdict on it the packet's own
//   mesh's -- the members draw exactly the merge-off arm's sky triangles.
// - THE FAULT, with the page's own warm-up (`../src/renderer` `prepare`, as `main.ts` asks it for the props while the world
//   is shown: every draw of the list compiled one at a time, `compileOne`, its `visible` saved, set and put back), run while
//   the sky is refused by the region gate (a body in the drydock pit): the drawn sky triangles must still be the merge-off
//   arm's. three's backend is a stand-in (`FakeRenderer`: each compile resolves at once); the queue, the jobs and the
//   save-and-restore are the page's.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('three/webgpu', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three/webgpu')>();
  /** three's renderer with no GPU: every compile resolves at once (the page's queue and its jobs run as they do). */
  class FakeRenderer {
    samples = 0; stencil = false; outputColorSpace = ''; autoClear = true; target: unknown = null;
    backend = { isWebGPUBackend: true, utils: { getPreferredCanvasFormat: () => 'bgra8unorm' }, has: () => false, get: () => ({}), createRenderPipeline() {} };
    async init() {} setClearColor() {} setPixelRatio() {} setSize() {} setDrawingBufferSize() {}
    getRenderTarget() { return this.target; } setRenderTarget(t: unknown) { this.target = t; }
    getDrawingBufferSize(v: { set(x: number, y: number): unknown }) { return v.set(1280, 720); }
    initRenderTarget() {} render() {}
    compileAsync() { return Promise.resolve(); }
    async dispose() {}
  }
  return { ...actual, WebGPURenderer: FakeRenderer };
});

import { Frustum, Matrix4, Mesh, PerspectiveCamera, Scene, Vector3, type Camera, type Material, type Object3D } from 'three';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap, type LoadedMap } from '../src/loadMap';
import { buildWorld } from '../src/world';
import { buildPageWorld } from '../src/matchWorld';
import { under } from '../src/mapMeta';
import { groundGrid } from '../src/mover';
import { RegionCull } from '../src/regionCull';
import { createRenderer, type ViewerRenderer } from '../src/renderer';
import { PROP_RUN_DRAW, PROP_RUN_MEMBER, setWorldMerge, worldMergeOn } from '../src/worldMerge';

const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP81.ZDB')));
const SKIP = DISC ? '' : ': SOCOM_DISC / SOCOM_PC_ROOT with RUN/MP81 absent -- SKIPPED, not passed';

const SKY = 'worldmodel/sky_follow=sky_follow/skyplane';
/** `sceneRegionGate.devdisc.test.ts`'s poses: a body in the pit (the sky refused) and the roof spawn (the sky drawn). */
const PIT = { feet: [1280, -76.5, 1418], eye: [1280, -58.5, 1418], pitch: 30, yaw: 180 } as const;
const ROOF = { feet: [1253.5, 246.1, 1231.57], eye: [1253.5, 263.9, 1256.4], pitch: 0, yaw: 0 } as const;
/** A vertex key's grid (world units): the two arms transform the same f32 positions by the same matrix. */
const KEY_GRID = 1e-3;

const isSky = (o: Object3D): boolean => typeof o.userData.nodePath === 'string' && under(o.userData.nodePath, SKY);
const one = (m: Material | Material[]): Material => (Array.isArray(m) ? m[0]! : m);

/**
 * The meshes three's renderer lists for `camera`, walked as three 0.186 walks (`Renderer.js` `_projectObject` :3242-3396;
 * `WebGLRenderer.js` `projectObject`): an object not `visible` is passed over with everything under it; one whose layers
 * test the camera's and that is not frustum-culled, or whose world bounds meet the frustum (`intersectsFrustum`), with a
 * visible material, is listed; its children are walked whatever its own layers.
 */
function projected(root: Object3D, camera: Camera): Mesh[] {
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const out: Mesh[] = [];
  const walk = (o: Object3D): void => {
    if (o.visible === false) return;
    if (o.layers.test(camera.layers) && o instanceof Mesh && (!o.frustumCulled || o.intersectsFrustum(frustum)) && one(o.material).visible) out.push(o);
    for (const c of o.children) walk(c);
  };
  walk(root);
  return out;
}
/** Each triangle a mesh draws (its index whole; a member's is its packet's), its corners in world space, keyed. */
function trianglesOf(m: Mesh): string[] {
  const pos = m.geometry.getAttribute('position'), index = m.geometry.getIndex()!;
  const v = new Vector3(), out: string[] = [];
  const key = (i: number): string => v.fromBufferAttribute(pos, index.getX(i)).applyMatrix4(m.matrixWorld).toArray().map((x) => Math.round(x / KEY_GRID)).join(',');
  for (let t = 0; t < index.count; t += 3) {
    const c = [key(t), key(t + 1), key(t + 2)];
    const s = c.indexOf([...c].sort()[0]!);                // the same winding, started at its least corner
    out.push([c[s], c[(s + 1) % 3], c[(s + 2) % 3]].join(' '));
  }
  return out;
}
const skyTriangles = (drawn: readonly Mesh[]): string[] => drawn.filter(isSky).flatMap(trianglesOf).sort();

let maps: Promise<LoadedMap> | null = null;
const mp81 = (): Promise<LoadedMap> => (maps ??= loadMap(new FsAssetSource(DISC!), 'RUN/MP81.ZDB'));
let renderers: Promise<ViewerRenderer> | null = null;
const rendererOf = (): Promise<ViewerRenderer> => (renderers ??= createRenderer({} as HTMLCanvasElement).then((r) => { r.resize(1280, 720); return r; }));

/** One page on the world merge's arm `merge`: built, its world chunks revealed, the page world wired as `matchMount` wires it. */
function pageOf(map: LoadedMap, merge: boolean) {
  const was = worldMergeOn();
  setWorldMerge(merge);
  const view = ((): ReturnType<typeof buildWorld> => { try { return buildWorld(map); } finally { setWorldMerge(was); } })();
  const scene = new Scene();
  scene.add(view.group);
  for (const task of view.revealWorld) task();
  const page = buildPageWorld(map, {
    setNodeActive: (p, on) => { view.setNodeActive(p, on); },
    setNodeOpacity: (p, f) => { view.setNodeOpacity(p, f); },
    setNodeUvOffset: (p, u, v) => { view.setNodeUvOffset(p, u, v); },
    moveNode: (p, d) => { view.moveNode(p, d); },
    sound: () => {}, effect: () => {}, log: () => {},
  });
  const grid = groundGrid(map.ground!);
  const camera = new PerspectiveCamera(49, map.camera ? Math.tan(map.camera.hfov) / Math.tan(map.camera.vfov) : 640 / 448,
    map.camera?.nearPlane ?? 4, Math.max(2000, view.box.min.distanceTo(view.box.max) * 1.6));
  /** The region cull's own mask for a body at `feet` under an eye at `eye`. */
  const maskOf = (pose: { feet: readonly number[]; eye: readonly number[] }): number => {
    const cull = new RegionCull();
    cull.frame(grid, { viewed: pose.feet, eye: pose.eye, spectator: false, bodies: [] });
    return cull.mask >>> 0;
  };
  /** One frame of the page at a pose, in its order: the camera, the world's step (the sky's hold), the view's frame, the gate. */
  const frame = (pose: { feet: readonly number[]; eye: readonly number[]; pitch: number; yaw: number }): void => {
    camera.position.set(pose.eye[0]!, pose.eye[1]!, pose.eye[2]!);
    camera.rotation.set((pose.pitch * Math.PI) / 180, (pose.yaw * Math.PI) / 180, 0, 'YXZ');
    camera.updateMatrixWorld();
    page?.world.setCamera(camera.position.toArray(), camera.matrixWorld.elements);
    page?.world.step(1 / 60);
    view.frame(camera, 1 / 60);
    view.setRegionMask(maskOf(pose));
    scene.updateMatrixWorld();                            // the renderer's own walk: nothing forced
  };
  /** The props revealed, as `main.ts` reveals them after their warm-up. */
  const revealProps = (): void => { for (const task of view.revealProps) task(); };
  return { view, scene, camera, frame, revealProps };
}
type Page = ReturnType<typeof pageOf>;

/**
 * The page's warm-up of the props (`main.ts`: `prepared(built0.propObjects)` -> `ViewerRenderer.prepare`, the canvas's jobs,
 * then the glow context's on the queue's tail), run to its end.
 */
async function warmProps(p: Page): Promise<void> {
  const r = await rendererOf();
  await r.prepare(p.view.propObjects, p.scene, p.camera);
  for (let i = 0; i < 200 && (r.compilesBusy?.() ?? 0) > 0; i++) await new Promise((res) => setTimeout(res, 0));
  for (let i = 0; i < 50; i++) await new Promise((res) => setTimeout(res, 0));   // the glow tail, behind the canvas's jobs
}

describe.skipIf(!DISC)(`the world merge under the engine order: MP81's sky at the roof spawn${SKIP}`, () => {
  it('MEASURED, no warm-up: each sky member is on the camera\'s layer, shown, at its run\'s matrix, bounded by its own sphere, culled as its packet\'s mesh; the drawn sky triangles are the merge-off arm\'s', async () => {
    const map = await mp81();
    const on = pageOf(map, true), off = pageOf(map, false);
    try {
      for (const p of [on, off]) { p.revealProps(); p.view.setEngineOrder(true); p.frame(ROOF); p.frame(ROOF); }
      const runs: Mesh[] = [];
      on.view.group.traverse((o) => { if (o instanceof Mesh && isSky(o) && o.userData[PROP_RUN_DRAW] === true) runs.push(o); });
      expect(runs.length, 'sky runs, the merge on').toBeGreaterThan(0);
      const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(on.camera.projectionMatrix, on.camera.matrixWorldInverse));
      const offSky: Mesh[] = [];
      off.view.group.traverse((o) => { if (o instanceof Mesh && isSky(o)) offSky.push(o); });
      for (const run of runs) {
        expect([run.visible, run.layers.test(on.camera.layers)], 'the run: shown, off the camera\'s layer').toEqual([true, false]);
        for (const m of run.children.filter((c): c is Mesh => c instanceof Mesh && c.userData[PROP_RUN_MEMBER] === true)) {
          const at = `member at ${m.renderOrder}`;
          expect([m.visible, m.layers.test(on.camera.layers), m.parent === run, m.matrixWorld.equals(run.matrixWorld)], at).toEqual([true, true, true, true]);
          // its own sphere (from its packet's positions) holds every vertex its index range draws, through its world matrix
          const sphere = m.geometry.boundingSphere!.clone().applyMatrix4(m.matrixWorld);
          const pos = m.geometry.getAttribute('position'), index = m.geometry.getIndex()!, v = new Vector3();
          let out = 0;
          for (let i = 0; i < index.count; i++) if (v.fromBufferAttribute(pos, index.getX(i)).applyMatrix4(m.matrixWorld).distanceTo(sphere.center) > sphere.radius + 1e-3) out++;
          expect(out, `${at}: vertices outside its own sphere`).toBe(0);
          // three's frustum verdict on it is its packet's mesh's (the merge off: the mesh at the same number)
          const twin = offSky.find((o) => o.renderOrder === m.renderOrder);
          expect(twin, `${at}: the packet's own mesh, the merge off`).toBeDefined();
          expect(m.intersectsFrustum(frustum), `${at}: in the frustum`).toBe(twin!.intersectsFrustum(frustum));
        }
      }
      const want = skyTriangles(projected(off.scene, off.camera));
      expect(want.length, 'sky triangles drawn, the merge off').toBeGreaterThan(0);
      expect(skyTriangles(projected(on.scene, on.camera)), 'sky triangles drawn, the merge on').toEqual(want);
    } finally { on.view.dispose(); off.view.dispose(); }
  }, 180_000);

  it('THE FAULT: the page\'s warm-up of the props run while a body in the pit has the sky refused -- then at the roof spawn under the engine order, the sky triangles drawn with the merge on are the merge-off arm\'s', async () => {
    const map = await mp81();
    const on = pageOf(map, true), off = pageOf(map, false);
    try {
      const drawn: Record<'on' | 'off', string[]> = { on: [], off: [] };
      const members: Mesh[] = [];
      for (const [arm, p] of [['on', on], ['off', off]] as const) {
        p.frame(PIT);                                      // a body in the pit: the gate refuses the sky
        const sky: Mesh[] = [];
        for (const o of p.view.propObjects) o.traverse((c) => { if (c instanceof Mesh && isSky(c)) sky.push(c); });
        expect(sky.filter((m) => m.userData[PROP_RUN_MEMBER] !== true).every((m) => !m.visible), `${arm}: the sky refused in the pit`).toBe(true);
        await warmProps(p);                                // the page's warm-up of the props, the sky refused meanwhile
        p.revealProps();
        p.view.setEngineOrder(true);
        p.frame(ROOF);                                     // the roof spawn: the sky's zone in the mask, the sky drawn
        p.frame(ROOF);
        expect(sky.filter((m) => m.userData[PROP_RUN_MEMBER] !== true).every((m) => m.visible), `${arm}: each sky draw shown at the roof`).toBe(true);
        members.push(...sky.filter((c) => c.userData[PROP_RUN_MEMBER] === true));
        drawn[arm] = skyTriangles(projected(p.scene, p.camera));
      }
      expect(drawn.off.length, 'sky triangles drawn, the merge off').toBeGreaterThan(0);
      expect(drawn.on, 'sky triangles drawn, the merge on').toEqual(drawn.off);
      // each member reads its run's state, as a packet's own mesh would
      expect(members.length, 'sky members, the merge on').toBeGreaterThan(0);
      for (const m of members) expect(m.visible, `member at ${m.renderOrder}, shown with its run`).toBe((m.parent as Mesh).visible);
    } finally { on.view.dispose(); off.view.dispose(); }
  }, 180_000);
});
