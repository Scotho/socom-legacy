// @vitest-environment node
// SCENE-REGION-GATE (research 436 s10; reading, pending review), off the disc. It SKIPS without the disc's maps, and a
// skip is said, never a pass.
//
// The fault it mends (the owner's, 2026-12-13, live in a match on Chain Reaction): from the drydock hall's pit the
// camera-held sky's dome stands UNDER the hall roof, nearer the eye than the roof, and the port drew it there, so the
// sky replaced the roof's centre span. The original does not draw that sky inside the hall at all: its scene walk draws
// a node only while the camera's region mask holds the node's zone (`../src/regionCull` `sceneNodeDrawn`), the mask is
// the region word of the floor under the shown body (`RegionCull`), MP81's sky hangs under a node of zone 2, and the
// floors of the hall's pit, ledges, hook-3 bay and far end do not hold bit 2 (its stair towers' and two ladder
// landings' do).
//
// What this file holds, through the repository's readers:
// - MP81's data: the sky's nodes' flag words, the floors' region words (which lack the sky's zone and which hold it),
//   the chain the loader hands the view.
// - A body standing in the pit: the sky is not drawn; at the roof spawn and in a stair tower: it is, and the picture on
//   the roof is the ungated one.
// - THE FAULT, as the page has it: MP81 built as the page builds it, the sky placed by the page's own frame
//   (`buildPageWorld`: `setCamera`, `step`, the translate hook into `moveNode`), the draws three itself would issue
//   (`intersectsFrustum`), each view ray resolved as the renderer resolves it (the opaque list by `renderOrder`, then the
//   transparent list; a depth test of LEQUAL; a depth written where the material writes one). With no mask framed the
//   sky ends on top of world geometry on a third of the view from the pit; with the body's mask on none.
// - M72 (the other sky a program holds off the eye by a vector): zone 0, never refused, unchanged under every mask.
// - Every map of the disc: MP81's sky is the only held node the gate can refuse.
// - Each world built on both arms of the world merge (`MERGE`, below): every assertion above holds on each, over every sky
//   mesh, a merged run and its members alike; the sky's count is held by mesh with the merge off, by packet with it on.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Frustum, Layers, Matrix4, Mesh, PerspectiveCamera, Raycaster, Scene, Vector3, type Material, type Object3D } from 'three';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import { flattenScene, parseSceneGraph, probeFloor } from '@s2u/scene';
import { loadMap, type LoadedMap } from '../src/loadMap';
import { buildWorld } from '../src/world';
import { buildPageWorld } from '../src/matchWorld';
import { under } from '../src/mapMeta';
import { groundGrid } from '../src/mover';
import { RegionCull } from '../src/regionCull';
import { PROP_RUN_DRAW, PROP_RUN_MEMBER, setWorldMerge, worldMergeOn } from '../src/worldMerge';

const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && ['MP81', 'M72', 'MP6'].every((s) => existsSync(join(d, `RUN/${s}.ZDB`))));
const SKIP = DISC ? '' : ': SOCOM_DISC / SOCOM_PC_ROOT with RUN/MP81, M72 and MP6 absent -- SKIPPED, not passed';

const SKY = 'worldmodel/sky_follow=sky_follow/skyplane';
/** MP81's sky's chain, the world's root down to `skyplane`: only `sky_follow`, the instance node, is of a zone (2). */
const SKY_CHAIN = [0x80000051, 0x80804051, 0x80800051, 0x82040051];
/** Where a body stands (its feet), and the region word of the floor under it. */
const PLACES = {
  pit: { feet: [1280, -76.5, 1418], region: 0x3a },
  'pit, under hook 1': { feet: [1286.3, -76.3, 1877.3], region: 0x3a },
  'west ledge': { feet: [1100, 0, 1856], region: 0x3a },
  'east ledge': { feet: [1460, 0, 1856], region: 0x3a },
  'hook-3 bay': { feet: [1222.6, 0, 1081.5], region: 0x1a },
  'terrorist spawn end': { feet: [1445, 0.3, 2370], region: 0x20a },
  'roof spawn': { feet: [1253.5, 246.1, 1231.57], region: 0x1e },
  // the recess deck the original was captured from (MP81-PIT-SKY-r0004, preliminary): no sky kicked there
  'sub recess deck': { feet: [1204.6, -20, 1298.9], region: 0x2a },
  // inside the hall's north end, floors that DO hold the sky's zone (the review's F1): the sky is drawn from them
  'stair tower, floor': { feet: [1038.5, 0, 1065.2], region: 0x16 },
  'stair tower, landing': { feet: [1028.1, 65, 1074.9], region: 0x16 },
  'ladder landing': { feet: [1136.1, 120, 1077.5], region: 0x3e },
} as const;
/** The places whose floor word holds bit 2, the sky's zone. */
const SKY_FLOORS: readonly string[] = ['roof spawn', 'stair tower, floor', 'stair tower, landing', 'ladder landing'];
/** The two pit eyes the fault was measured at (18 over the floor, looking up the hall, +z), and the roof spawn's. */
const PIT_EYES = [
  { feet: PLACES.pit.feet, eye: [1280, -58.5, 1418], pitch: 30, yaw: 180 },
  { feet: PLACES['pit, under hook 1'].feet, eye: [1286.3, -58.3, 1877.3], pitch: 30, yaw: 180 },
] as const;
const ROOF_EYE = { feet: PLACES['roof spawn'].feet, eye: [1253.5, 263.9, 1256.4], pitch: 0, yaw: 0 } as const;
/** The page's own view: `./camera` FOV, the map's aspect (`main.ts` `setAspect`), its near, the page's far (`setClipPlanes`). */
const PAGE_FOV = 49;
const RAYS = { w: 32, h: 18 } as const;
/** MP81's sky's packets: nine, each its own draw with the world merge off. */
const SKY_PACKETS = 9;
/**
 * The world merge's two arms (XBOX-PERF piece 5 task 2, `../src/worldMerge` `setWorldMerge`; a product-track adaptation).
 * ON, the release default: a single placement's consecutive packets of one key are drawn as ONE run mesh (`PROP_RUN_DRAW`;
 * `userData.propPieces`, the packets it draws), with a MEMBER mesh a packet hung under it (`PROP_RUN_MEMBER`: on no camera
 * layer, never drawn; its `visible` is its own flag and its run's together). OFF: one mesh a packet, as before the merge.
 */
const MERGE = [true, false] as const;
const arm = (merge: boolean): string => (merge ? 'the world merge on (the release default)' : 'the world merge off (one draw a packet, as before it)');
/** Every layer: a camera of any layers. */
const ANY_CAMERA = ((): Layers => { const l = new Layers(); l.enableAll(); return l; })();
/**
 * Whether three's renderer lists `o` for a camera of `layers`, its frustum aside (three 0.186 `WebGLRenderer`
 * `projectObject`: an object not `visible` is passed over with everything under it, and one whose layers miss the camera's
 * is not listed). Not listed for `ANY_CAMERA`: drawn by no camera at all.
 */
const listed = (o: Object3D, layers: Layers): boolean => {
  for (let q: Object3D | null = o; q; q = q.parent) if (!q.visible) return false;
  return o.layers.test(layers);
};
/**
 * The sky's meshes by kind, its count held on each arm. A walk over the world (`pageOf`'s `traverse`) meets a merged run
 * AND its members where it met one mesh a packet, so with the merge on the meshes are not the map's count: the PACKETS
 * are -- a run's `propPieces`, 1 for a mesh of its own; a member is one of its run's packets, counted there. With it off:
 * exactly nine meshes, none a run or a member.
 */
function skyCensus(sky: readonly Mesh[], merge: boolean): { runs: Mesh[]; members: Mesh[] } {
  const runs = sky.filter((m) => m.userData[PROP_RUN_DRAW] === true);
  const members = sky.filter((m) => m.userData[PROP_RUN_MEMBER] === true);
  if (!merge) {
    expect(sky.length, 'the sky\'s meshes, the merge off').toBe(SKY_PACKETS);
    expect([runs.length, members.length], 'the sky\'s runs and members, the merge off').toEqual([0, 0]);
    return { runs, members };
  }
  const packets = sky.filter((m) => m.userData[PROP_RUN_MEMBER] !== true).reduce((n, m) => n + ((m.userData.propPieces as number | undefined) ?? 1), 0);
  expect(packets, 'the sky\'s packets, the merge on').toBe(SKY_PACKETS);
  expect(runs.length, 'a sky run, the merge on').toBeGreaterThan(0);
  // Each member hangs under a sky run, one a packet of it, and is on no camera's layer: the meshes past the packets are the runs.
  expect(members.every((m) => runs.includes(m.parent as Mesh)), 'every member under a sky run').toBe(true);
  expect(members.length, 'members, one a run\'s packet').toBe(runs.reduce((n, r) => n + (r.userData.propPieces as number), 0));
  expect(members.filter((m) => listed(m, ANY_CAMERA)).length, 'members any camera lists').toBe(0);
  return { runs, members };
}

const one = (m: Material | Material[]): Material => (Array.isArray(m) ? m[0]! : m);
const loads = new Map<string, Promise<LoadedMap>>();
const load = (stem: string): Promise<LoadedMap> => {
  let p = loads.get(stem);
  if (!p) { p = loadMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`); loads.set(stem, p); }
  return p;
};
/** A map's own scene nodes' flag words by path, through the scene reader. */
function nodeFlags(stem: string): Map<string, number> {
  const bytes = new Uint8Array(readFileSync(join(DISC!, `RUN/${stem}.ZDB`)));
  const toc = parseZdb(bytes);
  const out = new Map<string, number>();
  for (const f of flattenScene(parseSceneGraph(Zar.parse(zdbMember(bytes, toc, `${stem}_GEO.ZED`))), 'worldmodel')) if (!out.has(f.path)) out.set(f.path, f.node.flags >>> 0);
  return out;
}
const zone = (flags: number): number => (flags >>> 13) & 31;
const enabled = (flags: number): boolean => (flags >>> 31) === 1;

/**
 * One page: the world built on the world merge's arm `merge` (set for the build alone, then put back) and revealed, in a
 * scene, with the page's world state wired to it as `matchMount` wires it.
 */
function pageOf(map: LoadedMap, merge: boolean) {
  const was = worldMergeOn();
  setWorldMerge(merge);
  const view = ((): ReturnType<typeof buildWorld> => { try { return buildWorld(map); } finally { setWorldMerge(was); } })();
  for (const task of [...view.revealWorld, ...view.revealProps]) task();
  const scene = new Scene();
  scene.add(view.group);
  const page = buildPageWorld(map, {
    setNodeActive: (p, on) => { view.setNodeActive(p, on); },
    setNodeOpacity: (p, f) => { view.setNodeOpacity(p, f); },
    setNodeUvOffset: (p, u, v) => { view.setNodeUvOffset(p, u, v); },
    moveNode: (p, d) => { view.moveNode(p, d); },
    sound: () => {}, effect: () => {}, log: () => {},
  });
  const grid = groundGrid(map.ground!);
  const meshes: Mesh[] = [];
  view.group.traverse((o) => { if (o instanceof Mesh) meshes.push(o); });
  const camera = new PerspectiveCamera(PAGE_FOV, map.camera ? Math.tan(map.camera.hfov) / Math.tan(map.camera.vfov) : 640 / 448,
    map.camera?.nearPlane ?? 4, Math.max(2000, view.box.min.distanceTo(view.box.max) * 1.6));
  /**
   * One frame of the page at a pose, in its order: the camera, the world's step (the sky's hold), the view's frame, the
   * region gate (`mask`: the camera's mask as the page framed it, null when it framed none), three's matrices.
   */
  const frame = (pose: { eye: readonly number[]; pitch: number; yaw: number }, mask: number | null): void => {
    camera.position.set(pose.eye[0]!, pose.eye[1]!, pose.eye[2]!);
    camera.rotation.set((pose.pitch * Math.PI) / 180, (pose.yaw * Math.PI) / 180, 0, 'YXZ');
    camera.updateMatrixWorld();
    page?.world.setCamera(camera.position.toArray(), camera.matrixWorld.elements);
    page?.world.step(1 / 60);
    view.frame(camera, 1 / 60);
    // Optional here alone, so that before the gate is built this file fails on what the page draws, not on a missing name.
    (view as { setRegionMask?: (m: number | null) => number }).setRegionMask?.(mask);
    scene.updateMatrixWorld();                            // the renderer's own walk: nothing forced
  };
  /** The camera's mask with a body standing at `feet` under an eye at `eye`: the region cull's own frame. */
  const maskOf = (feet: readonly number[], eye: readonly number[]): number => {
    const cull = new RegionCull();
    cull.frame(grid, { viewed: feet, eye, spectator: false, bodies: [] });
    return cull.mask >>> 0;
  };
  /** Every draw's visibility, order and depth state, in the build's order: what "the same picture" is compared on. */
  const signature = (): string[] => meshes.map((m) => {
    const s = one(m.material);
    return `${m.name}|${m.userData.nodePath ?? ''}|${m.visible}|${m.renderOrder}|${s.transparent}|${s.depthWrite}|${s.depthTest}`;
  });
  return { view, scene, grid, meshes, camera, frame, maskOf, signature };
}
type Page = ReturnType<typeof pageOf>;
const isSky = (m: Object3D): boolean => typeof m.userData.nodePath === 'string' && under(m.userData.nodePath, SKY);

/**
 * The page's view rays over the draws three itself issues from this camera (shown, on its layers, in its frustum; the
 * passes hung under a draw aside, but a run's members: under the engine order they are drawn in its place, the review of
 * 6861b9ca87's D2). `skyDrawn`: the sky's draws among them. `nearer`: rays on which a sky chunk stands
 * nearer the eye than every depth-writing draw of the world on the ray. `fault`: rays the renderer resolves to the sky
 * while depth-writing world geometry lies on them -- the sky's fragment passed the depth test, and no depth-writing
 * fragment of the world passed after it.
 */
function castPage(p: Page): { skyDrawn: number; nearer: number; fault: number } {
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(p.camera.projectionMatrix, p.camera.matrixWorldInverse));
  const shown = (o: Object3D): boolean => { for (let q: Object3D | null = o; q; q = q.parent) if (!q.visible) return false; return true; };
  const drawn = p.meshes.filter((m) => (!(m.parent instanceof Mesh) || m.userData[PROP_RUN_MEMBER] === true) && shown(m) && m.layers.test(p.camera.layers) && (!m.frustumCulled || m.intersectsFrustum(frustum)));
  const ray = new Raycaster(), forward = p.camera.getWorldDirection(new Vector3()), at = new Vector3(), dir = new Vector3();
  let nearer = 0, fault = 0;
  for (let j = 0; j < RAYS.h; j++) for (let i = 0; i < RAYS.w; i++) {
    at.set(((i + 0.5) / RAYS.w) * 2 - 1, 1 - ((j + 0.5) / RAYS.h) * 2, 0.5).unproject(p.camera);
    dir.copy(at).sub(p.camera.position).normalize();
    const cos = dir.dot(forward);
    ray.set(p.camera.position, dir); ray.near = p.camera.near / cos; ray.far = p.camera.far / cos;
    const first = new Map<Object3D, number>();           // one fragment a draw: its nearest
    for (const h of ray.intersectObjects(drawn, false)) if (!first.has(h.object)) first.set(h.object, h.distance);
    const fragments = [...first.entries()].map(([o, d]) => { const s = one((o as Mesh).material); return { sky: isSky(o), d, order: (o as Mesh).renderOrder, s }; });
    const sky = fragments.filter((f) => f.sky), world = fragments.filter((f) => !f.sky && f.s.depthWrite);
    if (sky.length === 0 || world.length === 0) continue;
    if (Math.min(...sky.map((f) => f.d)) < Math.min(...world.map((f) => f.d))) nearer++;
    // three's lists: the opaque one by `renderOrder`, front to back within one; then the transparent one, back to front
    fragments.sort((a, b) => Number(a.s.transparent) - Number(b.s.transparent) || a.order - b.order || (a.s.transparent ? b.d - a.d : a.d - b.d));
    let depth = Infinity, top = false;
    for (const f of fragments) {
      if (f.s.depthTest && f.d > depth) continue;
      if (f.sky) top = true; else if (f.s.depthWrite) top = false;
      if (f.s.depthWrite) depth = f.d;
    }
    if (top) fault++;
  }
  return { skyDrawn: drawn.filter(isSky).length, nearer, fault };
}

describe.skipIf(!DISC)(`SCENE-REGION-GATE on the disc: MP81${SKIP}`, () => {
  it('the data: the sky hangs under a node of zone 2 with the test enabled; the hall\'s own backdrops are of zone 1', () => {
    const flags = nodeFlags('MP81');
    const chain = ['worldmodel', 'worldmodel/sky_follow', 'worldmodel/sky_follow=sky_follow', SKY].map((p) => flags.get(p));
    expect(chain).toEqual(SKY_CHAIN);
    expect(SKY_CHAIN.map(zone)).toEqual([0, 2, 0, 0]);
    expect(SKY_CHAIN.every(enabled)).toBe(true);
    for (const backdrop of ['worldmodel/curtain', 'worldmodel/fan_backdrop']) {
      expect([zone(flags.get(backdrop)!), enabled(flags.get(backdrop)!)], backdrop).toEqual([1, true]);
    }
  });

  it('the data: the floors of the pit, the ledges, the hook-3 bay, the terrorist spawn end and the recess deck lack the sky\'s zone; the roof\'s, the stair towers\' and the ladder landings\' hold it', async () => {
    const map = await load('MP81');
    const grid = groundGrid(map.ground!);
    for (const [name, place] of Object.entries(PLACES)) {
      const hit = probeFloor(grid, place.feet[0], place.feet[1] + 4, place.feet[2]);
      expect(hit, `a floor under ${name}`).not.toBeNull();
      expect(hit!.poly.region >>> 0, `${name}: the floor's region word`).toBe(place.region);
      expect(((place.region >>> 2) & 1) === 1, `${name}: bit 2, the sky's zone`).toBe(SKY_FLOORS.includes(name));
    }
    // Every polygon of the hull by its region word (`GroundData.fields`: six words a polygon, the fifth the region).
    const words: Record<string, number> = {};
    const fields = map.ground!.fields;
    for (let i = 4; i < fields.length; i += 6) { const k = `0x${fields[i]!.toString(16)}`; words[k] = (words[k] ?? 0) + 1; }
    expect(words).toEqual({ '0x0': 1546, '0x3a': 1036, '0x2a': 1000, '0x16': 235, '0x20a': 159, '0x1a': 125, '0x1e': 93, '0x22a': 8, '0x3e': 2 });
    expect(Object.keys(words).filter((k) => ((parseInt(k, 16) >>> 2) & 1) === 1).sort()).toEqual(['0x16', '0x1e', '0x3e']);
  });

  it('the loader hands the view the held sky\'s chain of flag words, and only that', async () => {
    expect((await load('MP81')).meta?.motion?.regionGated).toEqual([{ path: SKY, flags: SKY_CHAIN }]);
  });

  for (const merge of MERGE) it(`a body standing in the pit: the camera's mask lacks the sky's zone and the sky is not drawn; at the roof spawn it is, and the picture there is the ungated one; ${arm(merge)}`, async () => {
    const p = pageOf(await load('MP81'), merge);
    try {
      const sky = p.meshes.filter(isSky);
      const { runs } = skyCensus(sky, merge);              // nine meshes with the merge off; nine packets with it on
      for (const pit of PIT_EYES) {
        const mask = p.maskOf(pit.feet, pit.eye);
        expect(mask).toBe(0x3b);
        p.frame(pit, mask);
        expect(sky.map((m) => m.visible), 'every sky mesh (a run and its members alike), a body in the pit').toEqual(new Array(sky.length).fill(false));
        // The run is what the renderer draws (a member's `visible` is read through its run's): itself not shown, and
        // listed by no camera of any layers.
        expect(runs.map((r) => [r.visible, listed(r, ANY_CAMERA)]), 'each sky run: shown, listed by any camera; a body in the pit').toEqual(runs.map(() => [false, false]));
        expect(castPage(p).skyDrawn).toBe(0);
        // nothing else is hidden by it
        const hidden = p.signature();
        p.frame(pit, null);
        const open = p.signature();
        expect(p.meshes.filter((m, i) => !isSky(m) && hidden[i] !== open[i]).map((m) => m.name)).toEqual([]);
      }
      // a stair tower inside the hall's north end: its floor's word holds the sky's zone, and the sky is drawn from it
      const stair = { feet: PLACES['stair tower, floor'].feet, eye: [1038.5, 18, 1065.2], pitch: 0, yaw: 0 };
      const tower = p.maskOf(stair.feet, stair.eye);
      expect(tower).toBe(0x17);
      p.frame(stair, tower);
      expect(sky.every((m) => m.visible), 'the sky, a body in a stair tower').toBe(true);
      const roof = p.maskOf(ROOF_EYE.feet, ROOF_EYE.eye);
      expect(roof).toBe(0x1f);
      p.frame(ROOF_EYE, roof);
      expect(sky.every((m) => m.visible), 'the sky, a body on the roof').toBe(true);
      expect(runs.every((r) => listed(r, p.camera.layers)), 'each sky run on the page camera\'s list, a body on the roof').toBe(true);
      expect(castPage(p).skyDrawn).toBeGreaterThan(0);
      const gated = p.signature();
      p.frame(ROOF_EYE, null);
      expect(gated).toEqual(p.signature());
    } finally { p.view.dispose(); }
  }, 120_000);

  for (const merge of MERGE) it(`THE FAULT at the two pit eyes: ungated, the sky ends on top of the hall's roof on a third of the view; with the body's mask, on no ray -- three's order, then the engine order; ${arm(merge)}`, async () => {
    const p = pageOf(await load('MP81'), merge);
    try {
      for (const engine of [false, true]) {
        p.view.setEngineOrder(engine);
        for (const pit of PIT_EYES) {
          const at = `eye ${pit.eye.join(', ')}, engine order ${engine}`;
          p.frame(pit, null);
          // The hold is the page's own: the sky stands at eye - 220 x the camera's up (research 436 s8, proven).
          const want = p.camera.position.clone().addScaledVector(new Vector3().setFromMatrixColumn(p.camera.matrixWorld, 1), -220);
          for (const m of p.meshes.filter(isSky)) expect(new Vector3().setFromMatrixPosition(m.matrixWorld).distanceTo(want), m.name).toBeLessThan(0.01);
          const open = castPage(p);
          expect(open.skyDrawn, `sky chunks three draws, no mask framed, ${at}`).toBeGreaterThan(0);
          expect(open.nearer, `rays on which the sky stands nearer than the world, ${at}`).toBeGreaterThan(100);
          expect(open.fault, `rays resolved to the sky over world geometry with no mask framed, ${at}`).toBeGreaterThan(100);

          p.frame(pit, p.maskOf(pit.feet, pit.eye));
          const gated = castPage(p);
          expect(gated.fault, `rays resolved to the sky over world geometry, a body in the pit, ${at}`).toBe(0);
          expect(gated.skyDrawn, `sky chunks three draws, a body in the pit, ${at}`).toBe(0);
        }
      }
    } finally { p.view.dispose(); }
  }, 180_000);
});

describe.skipIf(!DISC)(`SCENE-REGION-GATE on the disc: M72 and every map${SKIP}`, () => {
  for (const merge of MERGE) it(`M72: its sky (held off the eye by (0, 550, 0)) is of zone 0 on every node: never refused, and no mask changes a draw of the map; ${arm(merge)}`, async () => {
    const flags = nodeFlags('M72');
    const chain = ['worldmodel', 'worldmodel/sky_m72', 'worldmodel/sky_m72=sky_m72', 'worldmodel/sky_m72=sky_m72/m72_skydome'].map((p) => flags.get(p));
    expect(chain).toEqual([0x80000051, 0x80800451, 0x80800451, 0xa0040451]);
    expect(chain.map((f) => zone(f!))).toEqual([0, 0, 0, 0]);
    const map = await load('M72');
    expect(map.meta?.motion?.translated).toEqual(['worldmodel/sky_m72', 'worldmodel/sky_m72=sky_m72']);
    expect(map.meta?.motion?.regionGated).toBeUndefined();
    const p = pageOf(map, merge);
    try {
      const pose = { eye: [898, 20, 1786], pitch: 10, yaw: 0 };
      p.frame(pose, null);
      const open = p.signature();
      for (const mask of [1, 0x3b, 0x1f, 0xffffffff]) {
        p.frame(pose, mask);
        expect(p.signature(), `mask 0x${mask.toString(16)}`).toEqual(open);
      }
      expect(p.view.setRegionMask(1)).toBe(0);
    } finally { p.view.dispose(); }
  }, 120_000);

  it('every map of the disc: MP81\'s sky is the only node a program holds at the camera that the gate can refuse', async () => {
    const stems = readdirSync(join(DISC!, 'RUN')).filter((f) => /^M(P)?\d+\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '')).sort();
    expect(stems.length).toBe(34);
    const gated: Record<string, string[]> = {};
    let held = 0;
    for (const stem of stems) {
      const map = stem === 'MP81' || stem === 'M72' ? await load(stem) : await loadMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`);
      held += map.meta?.motion?.translated?.length ?? 0;
      const list = map.meta?.motion?.regionGated;
      if (list) gated[stem] = list.map((g) => g.path);
    }
    expect(held, 'placements of nodes held at the camera, all maps').toBe(32);
    expect(gated).toEqual({ MP81: [SKY] });
  }, 300_000);
});
