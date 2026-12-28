// @vitest-environment node
// XBOX-PERF piece 5, the world merge's fourth fold: THE GENERAL GUARD (simulation track: what the game draws). Off the disc:
// it SKIPS without the disc's maps, and a skip is said, never a pass.
//
// Under the engine order a merged run is not drawn; its MEMBERS are, one a packet, in its place (`../src/world`
// `drawRunsAsMembers`, D2). So each member must be drawn exactly as its packet's own mesh was with the merge off. For every
// map of the disc, both arms of the merge through the same page sequence -- the world chunks revealed, a frame, the page's
// own warm-up of the props (`../src/renderer` `prepare`, as `main.ts` asks it: every draw compiled one at a time, its
// `visible` saved, set and put back) with the world in its build state (each alternate piece hidden, each band as the
// camera finds it), the props revealed, the engine order on, then every alternate shown (`setAlternate`) and a frame --
// every merged run's members are paired, in packet order, with the merge-off arm's meshes of the same entry and must
// stand and be drawn as they are: the same world matrix, the same world-space bounding sphere (within `SPHERE_TOLERANCE`),
// the same `visible` and chain, the same layer test against the camera, the same frustum flag and verdict, the same
// `renderOrder`, and the same triangles in world space. Again after the alternates are hidden (the build's state).
// three's backend is a stand-in (each compile resolves at once); the queue, the jobs and their save-and-restore are the
// page's. The fault it holds (XP-WORLDMERGE-PC4): a member's `visible` written back while its run was hidden stayed off
// once the run was shown, so the engine order drew none of its packets (`worldMergeEngineSky.devdisc.test.ts`).
import { existsSync, readdirSync } from 'node:fs';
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
import { createRenderer, type ViewerRenderer } from '../src/renderer';
import { PROP_RUN_DRAW, PROP_RUN_MEMBER, setWorldMerge, worldMergeOn } from '../src/worldMerge';

const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP81.ZDB')));
const SKIP = DISC ? '' : ': SOCOM_DISC / SOCOM_PC_ROOT with the disc\'s RUN maps absent -- SKIPPED, not passed';
/**
 * How far (world units) a member's world-space bounding sphere may stand from its packet's mesh's, centre and radius: both
 * are three's `computeBoundingSphere` over the same f32 positions through the same matrix, so they agree to rounding.
 */
const SPHERE_TOLERANCE = 1e-3;
/** A vertex key's grid (world units), as `worldMergeEngineSky.devdisc.test.ts`'s. */
const KEY_GRID = 1e-3;

const one = (m: Material | Material[]): Material => (Array.isArray(m) ? m[0]! : m);
const isRun = (o: Object3D): boolean => o.userData[PROP_RUN_DRAW] === true;
const isMember = (o: Object3D): boolean => o.userData[PROP_RUN_MEMBER] === true;
/** Whether `o` and every object above it is `visible`: three passes over an object not visible with everything under it. */
const chainShown = (o: Object3D): boolean => { for (let q: Object3D | null = o; q; q = q.parent) if (!q.visible) return false; return true; };
function trianglesOf(m: Mesh): string[] {
  const pos = m.geometry.getAttribute('position'), index = m.geometry.getIndex()!;
  const v = new Vector3(), out: string[] = [];
  const key = (i: number): string => v.fromBufferAttribute(pos, index.getX(i)).applyMatrix4(m.matrixWorld).toArray().map((x) => Math.round(x / KEY_GRID)).join(',');
  for (let t = 0; t < index.count; t += 3) {
    const c = [key(t), key(t + 1), key(t + 2)];
    const s = c.indexOf([...c].sort()[0]!);
    out.push([c[s], c[(s + 1) % 3], c[(s + 2) % 3]].join(' '));
  }
  return out;
}

let renderers: Promise<ViewerRenderer> | null = null;
const rendererOf = (): Promise<ViewerRenderer> => (renderers ??= createRenderer({} as HTMLCanvasElement).then((r) => { r.resize(1280, 720); return r; }));

/** One arm through the page's sequence, up to the warm-up of the props and their reveal. */
async function armOf(map: LoadedMap, merge: boolean) {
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
  const camera = new PerspectiveCamera(49, 640 / 448, map.camera?.nearPlane ?? 4, Math.max(2000, view.box.min.distanceTo(view.box.max) * 1.6));
  const centre = view.box.getCenter(new Vector3());
  /** One frame of the page from the extent's centre: the camera, the world's step (its holds), the view's frame. */
  const frame = (): void => {
    camera.position.copy(centre);
    camera.rotation.set(0, 0, 0, 'YXZ');
    camera.updateMatrixWorld();
    page?.world.setCamera(camera.position.toArray(), camera.matrixWorld.elements);
    page?.world.step(1 / 60);
    view.frame(camera, 1 / 60);
    scene.updateMatrixWorld();
  };
  frame();
  const r = await rendererOf();
  await r.prepare(view.propObjects, scene, camera);       // the page's warm-up of the props (`main.ts`), the world as built
  for (let i = 0; i < 400 && (r.compilesBusy?.() ?? 0) > 0; i++) await new Promise((res) => setTimeout(res, 0));
  for (let i = 0; i < 50; i++) await new Promise((res) => setTimeout(res, 0));   // the glow tail, behind the canvas's jobs
  for (const task of view.revealProps) task();
  return { view, scene, camera, frame };
}
type Arm = Awaited<ReturnType<typeof armOf>>;

/**
 * Each prop entry's packet draws in packet order: a merged run's members, else the mesh itself -- for the single placements
 * (`userData.forgeBaseProp`, `index` 0), the only entries the merge reaches (`../src/world` the props loop).
 */
function packetsOf(arm: Arm): Map<number, Mesh[]> {
  const out = new Map<number, Mesh[]>();
  for (const o of arm.view.propObjects) {
    const base = o.userData['forgeBaseProp'] as { prop: number; index?: number } | undefined;
    if (!base || base.index !== 0 || !(o instanceof Mesh)) continue;
    const list = out.get(base.prop) ?? [];
    if (isRun(o)) list.push(...o.children.filter((c): c is Mesh => c instanceof Mesh && isMember(c)));
    else list.push(o);
    out.set(base.prop, list);
  }
  return out;
}

/** Every disagreement between each run member of `on` and its packet's mesh in `off`, named; and the members compared. */
function compare(stem: string, state: string, on: Arm, off: Arm): { faults: string[]; members: number } {
  const frustumOf = (c: Camera): Frustum => new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
  const fOn = frustumOf(on.camera), fOff = frustumOf(off.camera);
  const a = packetsOf(on), b = packetsOf(off);
  const faults: string[] = [];
  let members = 0;
  for (const [prop, list] of a) {
    if (!list.some(isMember)) continue;
    const twins = b.get(prop) ?? [];
    if (twins.length !== list.length) { faults.push(`${stem} ${state} prop ${prop}: ${list.length} packets on, ${twins.length} off`); continue; }
    list.forEach((m, i) => {
      if (!isMember(m)) return;
      members++;
      const t = twins[i]!;
      const at = `${stem} ${state} prop ${prop} packet ${i} (${m.name})`;
      const sm = m.geometry.boundingSphere!.clone().applyMatrix4(m.matrixWorld), st = t.geometry.boundingSphere!.clone().applyMatrix4(t.matrixWorld);
      const listed = (o: Mesh, c: Camera, f: Frustum): boolean => chainShown(o) && o.layers.test(c.layers) && (!o.frustumCulled || o.intersectsFrustum(f)) && one(o.material).visible;
      const checks: [string, unknown, unknown][] = [
        ['world matrix', m.matrixWorld.equals(t.matrixWorld), true],
        ['sphere centre', sm.center.distanceTo(st.center) <= SPHERE_TOLERANCE, true],
        ['sphere radius', Math.abs(sm.radius - st.radius) <= SPHERE_TOLERANCE, true],
        ['visible', m.visible, t.visible],
        ['chain shown', chainShown(m), chainShown(t)],
        ['layer test', m.layers.test(on.camera.layers), t.layers.test(off.camera.layers)],
        ['frustumCulled', m.frustumCulled, t.frustumCulled],
        ['in the frustum', m.intersectsFrustum(fOn), t.intersectsFrustum(fOff)],
        ['listed by three', listed(m, on.camera, fOn), listed(t, off.camera, fOff)],
        ['renderOrder', m.renderOrder, t.renderOrder],
      ];
      for (const [what, x, y] of checks) if (x !== y) faults.push(`${at}: ${what} ${String(x)} on, ${String(y)} off`);
      if (trianglesOf(m).sort().join('|') !== trianglesOf(t).sort().join('|')) faults.push(`${at}: its triangles in world space differ`);
    });
  }
  // No run itself is on the camera's layer under the engine order: its members are the draw (D2).
  on.view.group.traverse((o) => { if (isRun(o) && o.layers.test(on.camera.layers)) faults.push(`${stem} ${state}: run ${o.name} on the camera's layer`); });
  return { faults, members };
}

describe.skipIf(!DISC)(`the world merge under the engine order: every member drawn as its packet's own mesh, every map of the disc${SKIP}`, () => {
  it('after the page\'s warm-up of the props with the world as built: the alternates shown, then hidden again', async () => {
    const stems = readdirSync(join(DISC!, 'RUN')).filter((f) => /^M(P)?\d+\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '')).sort();
    expect(stems.length, 'the disc\'s maps').toBe(34);
    const faults: string[] = [];
    let members = 0, mapsWithRuns = 0;
    for (const stem of stems) {
      const map = await loadMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`);
      const on = await armOf(map, true), off = await armOf(map, false);
      try {
        for (const [state, alternate] of [['alternates shown', true], ['alternates hidden', false]] as const) {
          for (const arm of [on, off]) { arm.view.setEngineOrder(true); arm.view.setAlternate(alternate); arm.frame(); }
          const c = compare(stem, state, on, off);
          faults.push(...c.faults);
          members += c.members;
          if (state === 'alternates shown' && c.members > 0) mapsWithRuns++;
        }
      } finally { on.view.dispose(); off.view.dispose(); }
    }
    console.log(`WORLD-MEMBERS maps ${stems.length} with a run ${mapsWithRuns} members compared ${members} (both states) disagreements ${faults.length}`);
    expect(mapsWithRuns, 'maps with a merged run').toBeGreaterThan(0);
    expect(members, 'members compared').toBeGreaterThan(0);
    const kinds: Record<string, number> = {};
    for (const f of faults) { const k = `${f.split(' ')[0]} ${f.includes('alternates shown') ? 'shown' : 'hidden'}: ${f.slice(f.lastIndexOf('): ') + 3).replace(/ (true|false|-?[\d.e+-]+) on, .*$/, '')}`; kinds[k] = (kinds[k] ?? 0) + 1; }
    expect(faults.slice(0, 40), `${faults.length} disagreements, by map, state and check ${JSON.stringify(kinds)} (the first 40)`).toEqual([]);
  }, 600_000);
});
