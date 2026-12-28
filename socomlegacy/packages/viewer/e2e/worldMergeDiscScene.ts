import { Box3, BufferAttribute, BufferGeometry, Color, EqualDepth, Frustum, Matrix4, Mesh, MeshBasicMaterial, OneFactor, PerspectiveCamera, Scene, type Sphere, Vector3, type Material, type Object3D } from 'three';
import { HttpAssetSource } from '@s2u/archive';
import { GRENADE_BLAST, type LodBand, type ZAnimLight } from '@s2u/scene';
import { loadMap, type LoadedMap, type LoadedMesh } from '../src/loadMap';
import { buildWorld, type WorldView } from '../src/world';
import { createRenderer, type ViewerRenderer } from '../src/renderer';
import { applyFog, ELF_DEFAULT_FOGCOL, fogForExtent, type FogSettings } from '../src/fog';
import { flickerOf, majorityFrame } from '../src/frameDiff';
import { under } from '../src/mapMeta';
import { drawPlaces, PROP_RUN_DRAW, PROP_RUN_MEMBER, propBindsPass, propRunKey, propRuns, setWorldMerge, worldMergeOn } from '../src/worldMerge';
import { MarkClipper, markClipGeometry, markFrame, MARK_CLIP_MAX_TRIANGLES_READING, type MarkFrame } from '../src/markClip';
import { DECAL_OFFSET, WALK_DECAL_RENDER_ORDER } from '../src/fire';
import { PERM_DECAL_TRIANGLES } from '../src/markLimits';
import type { EffectTexture } from '../src/effectData';
import { offerRunDraw, runOfReceivers, stepCounts } from './worldMergeFault';
import { indexStateOf, mapOpening, SERVED_INDEX, type IndexAnswer, type IndexState } from './worldMergeCover';

/**
 * XBOX-PERF piece 5 task 3, the world merge's pixel instruments (product track: a test instrument, a browser adaptation
 * with no original; it changes nothing the page does). The disc's map loaded in the page from the served tree, and the
 * world built by `buildWorld` in three arms, a FRESH world each under the world merge's switch (`../src/worldMerge`
 * `setWorldMerge`, put back after the build): OFF (one mesh a packet, today's picture), OFF AGAIN (a second fresh OFF
 * world: the base's own flicker), ON (a single-placement prop's consecutive same-key packets one mesh, carrying
 * `userData.propPieces`). Every arm's reveal queues are run as the match page runs them (`matchMount.ts:1386`).
 *
 * What is set before a render, as the match page sets it:
 * - the fog (`../src/fog` `applyFog` on the arm's scene): the page's starting settings (`matchMount.ts:763`), the map's own
 *   camera fog through `CameraFog.load` (`matchMount.ts:1358`), else `fogForExtent` of the world's extent
 *   (`matchMount.ts:1392`); the clear colour is the fog colour (`liftFog`, followed in a match). NOT applied: the
 *   brighten's lift of that colour (`liftFog`'s gain) -- the same in every arm;
 * - the camera: a `PerspectiveCamera` of the fly camera's 49 degrees (`../src/camera` `FOV`, module-private, restated),
 *   the map's near plane (`map.camera.nearPlane`, else 4) and far `max(2000, extent * 1.6)` (`matchMount.ts:1390-1391`);
 *   an entry view's near is brought in to half its gap to the entry's bound where that is nearer (an instrument's
 *   framing, the same in every arm);
 * - the frame: `view.frame(camera, 0)` once per view before its reads (`world.ts` `frame`: the facades turned to the
 *   camera, every LOD band and the detail gate at the camera's range, the alpha pass ranked, the fog's view range; dt 0
 *   so no texture scroll moves between arms), with the default render view (magnification 1, no far extra).
 *
 * Views (`views`): each spawn slot's eye (`map.slots`: the slot's position plus `../src/mover` `EYE_HEIGHT` over the
 * feet, looking level along its facing, eighth turns from -z toward +x: `@s2u/scene` aimaps `SpawnSlot.step`), and the
 * ten single-placement prop entries with the most packets in merged runs (`../src/worldMerge` `propRuns` over
 * `map.props`, keyed by `propRunKey`, cut by `drawPlaces`), each framed from two sides at a distance set by its bound.
 * Each view is the per-channel majority of five reads (`../src/frameDiff` `majorityFrame`: the base itself flickers at
 * depth ties). Drawn through the page's renderer (`createRenderer`; `?renderer=xbox`: WebGL2, antialiasing off) at 480 x
 * 270 and read back with `readPixels` (rows bottom-up).
 *
 * Memory and time (a box draws in software GL): at most two worlds alive at once -- OFF is shot and disposed before OFF
 * AGAIN is built; OFF AGAIN is kept beside ON only for the id pass; each world disposed when its comparison is done;
 * only OFF's majorities are kept between arms (480 x 270 x 4 bytes a view). One map a call, one page a map.
 */

export const WORLD_MAPS = ['MP2', 'MP6', 'MP71', 'MP72'] as const;

const W = 480;
const H = 270;
const READS = 5;
/** The fly camera's vertical field of view, degrees (`../src/camera` `FOV`, `camera.ts:73`, not exported). */
const FOV = 49;
/** The ten entries with the most merged packets (the plan's section C, task 3). */
const TOP_ENTRIES = 10;
/** The two sides an entry is framed from: yaw (radians about +y) and the elevation. */
const ENTRY_SIDES: readonly number[] = [0.6, 0.6 + Math.PI];
const ENTRY_ELEVATION = 0.35;
/** The differing pixels a located row lists (every one is tallied). */
const LISTED = 20;

type Rgb = [number, number, number];

interface Bench {
  name: string; map: LoadedMap; app: ViewerRenderer; gl: WebGL2RenderingContext; canvas: HTMLCanvasElement;
  fog: FogSettings | null; near: number; far: number; eyeHeight: number;
  source: HttpAssetSource; file: string;
  /** Every arm's own extent, far plane and fog, as built (`armWorld`): each arm's own, never the first's (Codex B(i)). */
  extents: ExtentRow[];
}

/** One arm's world extent and what the page takes from it (`matchMount.ts:1390-1392`). */
export interface ExtentRow { on: boolean; min: Rgb; max: Rgb; extent: number; far: number; fog: FogSettings }

export interface Skipped { map: string; skipped: string }

/**
 * The served index's state (`./worldMergeCover` `indexStateOf`: absent, listed, or unreadable), ONE reader for the benches
 * and the walk (Codex's re-read of a974f78839: every error was caught into "no maps"). Asked as JSON (`accept:
 * application/json`, as the launcher's `servedTree` asks it, `src/console/launcherEntry.ts`), so the dev server's HTML
 * fallback never answers for it -- Vite's `htmlFallbackMiddleware` answers only an accept naming `text/html` or `*\/*` --
 * and a missing index is the server's 404, not a page of HTML read as a parse error.
 */
export async function servedIndex(): Promise<IndexState> {
  let answer: IndexAnswer;
  try {
    const response = await fetch(SERVED_INDEX, { headers: { accept: 'application/json' } });
    answer = { status: response.status, body: response.ok ? await response.text() : '' };
  } catch (e) {
    answer = { error: String(e) };
  }
  return indexStateOf(answer);
}

/**
 * The map loaded from the served tree and the page's renderer; a map the served index does not name, or no index (a 404),
 * is skipped, said; an index that could not be read or parsed THROWS (`mapOpening`): a failure, never a skip.
 */
async function openBench(name: string): Promise<Bench | Skipped> {
  const opening = mapOpening(await servedIndex(), name);
  if ('skipped' in opening) return { map: name, skipped: opening.skipped };
  const file = opening.file;
  const source = new HttpAssetSource('/maps');
  const map = await loadMap(source, file);
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const app = await createRenderer(canvas);
  app.resize(W, H); app.setPixelRatio(1);
  const gl = canvas.getContext('webgl2');
  if (!gl) throw new Error('worldMergeDiscScene: no WebGL2 context (open the page with ?renderer=xbox)');
  const { EYE_HEIGHT } = await import('../src/mover');
  return { name, map, app, gl, canvas, fog: null, near: map.camera?.nearPlane ?? 4, far: 2000, eyeHeight: EYE_HEIGHT, source, file, extents: [] };
}

function closeBench(b: Bench): void {
  b.app.renderer.dispose();
  b.canvas.remove();
}

/** The page's clear: the fog's colour (`liftFog`, followed in a match), unlifted. */
const clearOf = (b: Bench): Rgb => { const c = b.fog!.color; return [c[0], c[1], c[2]]; };

/**
 * A world's own fog and far plane from ITS extent, as the match page takes them (`matchMount.ts:763, 1358, 1390-1392`):
 * the far `max(2000, extent * 1.6)`; the fog the map's camera record's, else `fogForExtent(extent)`.
 */
async function fogOf(b: Bench, view: WorldView): Promise<{ fog: FogSettings; far: number; extent: number }> {
  const { CameraFog } = await import('../src/matchCore');
  const fog: FogSettings = { enabled: true, ...fogForExtent(1200), color: [...ELF_DEFAULT_FOGCOL], altitude: null };
  new CameraFog(fog.color).load(fog, b.map);
  const extent = view.box.min.distanceTo(view.box.max);
  if (!b.map.camera) { Object.assign(fog, fogForExtent(extent)); fog.altitude = null; }
  return { fog, far: Math.max(2000, extent * 1.6), extent };
}

/** The bench's first fog (its colour the clear, `liftFog` unlifted) and far (the views' cameras are made with it). */
function settleFog(b: Bench, own: { fog: FogSettings; far: number }): void {
  if (b.fog) return;
  b.far = own.far;
  b.fog = own.fog;
  b.app.setClearColor(clearOf(b));
}

interface Arm { view: WorldView; scene: Scene; on: boolean; labels: Map<Object3D, Label> | null; far: number }

/**
 * A fresh world under the arm's switch (put back after), revealed whole, in its own scene with its OWN fog and far plane
 * (Codex B(i): from its own built extent, never the first world's, so an extent the merge moved would show), recorded.
 */
async function armWorld(b: Bench, on: boolean): Promise<Arm> {
  const was = worldMergeOn();
  setWorldMerge(on);
  let view: WorldView;
  try { view = buildWorld(b.map); } finally { setWorldMerge(was); }
  const scene = new Scene();
  scene.add(view.group);
  for (const add of [...view.revealWorld, ...view.revealProps]) { try { add(); } catch { /* as the page: one object's failure is not the world's */ } }
  const own = await fogOf(b, view);
  settleFog(b, own);
  applyFog(scene, own.fog);
  scene.updateMatrixWorld(true);
  b.extents.push({ on, min: [view.box.min.x, view.box.min.y, view.box.min.z], max: [view.box.max.x, view.box.max.y, view.box.max.z], extent: own.extent, far: own.far, fog: own.fog });
  return { view, scene, on, labels: null, far: own.far };
}

function disposeArm(a: Arm): void {
  a.scene.remove(a.view.group);
  a.view.dispose();
}

const isMesh = (o: Object3D): o is Mesh => (o as { isMesh?: boolean }).isMesh === true;
const isPass = (o: Object3D): boolean => o.name.endsWith(' (detail)') || o.name.endsWith(' (env)') || o.userData['effectLightPass'] === true;
/**
 * A base draw: a mesh (an instanced one too) that is not a detail, environment or effect pass hung under another, nor a
 * merged run's MEMBER (`PROP_RUN_MEMBER`, since 214da086f3: one mesh a packet under the run for the scene's readers, on no
 * camera layer -- never drawn, so never a draw here).
 */
const isMember = (o: Object3D): boolean => o.userData[PROP_RUN_MEMBER] === true;
const isBase = (o: Object3D): o is Mesh => isMesh(o) && !isPass(o) && !isMember(o);
const piecesOf = (o: Object3D): number => (o.userData['propPieces'] as number | undefined) ?? 1;
const shownUp = (o: Object3D): boolean => { for (let p: Object3D | null = o; p; p = p.parent) if (!p.visible) return false; return true; };

function baseMeshes(root: Object3D): Mesh[] {
  const out: Mesh[] = [];
  root.traverse((o) => { if (isBase(o)) out.push(o); });
  return out;
}

/** The world's base meshes and the sum of their `propPieces` (1 a mesh where unset). */
function worldCounts(a: Arm): { meshes: number; pieces: number; merged: number } {
  let meshes = 0, pieces = 0, merged = 0;
  for (const m of baseMeshes(a.view.group)) { meshes++; pieces += piecesOf(m); if (piecesOf(m) > 1) merged++; }
  return { meshes, pieces, merged };
}

/** The base meshes drawn in a view: shown up their chain, on the camera's layers, and in its frustum (or never culled). */
function viewCounts(a: Arm, camera: PerspectiveCamera): { meshes: number; pieces: number } {
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  let meshes = 0, pieces = 0;
  for (const m of baseMeshes(a.view.group)) {
    if (!shownUp(m) || !m.layers.test(camera.layers)) continue;
    if (m.frustumCulled && !frustum.intersectsObject(m)) continue;
    meshes++; pieces += piecesOf(m);
  }
  return { meshes, pieces };
}

// ---- views ----

export type ViewKind = 'slot' | 'entry';
export interface ViewSpec { id: string; kind: ViewKind; eye: Rgb; target: Rgb; near: number; prop: number | null }

type Prop = LoadedMap['props'][number];
const placementsOf = (prop: Prop): number => prop.matrices.length / 16;

/** Each single-placement, non-facade entry's packets in merged runs (`propRuns`, the arm's rule), most first. */
export function predictedEntries(map: LoadedMap): { prop: number; model: string; packets: number; runs: number }[] {
  const places = drawPlaces(map);
  const out: { prop: number; model: string; packets: number; runs: number }[] = [];
  map.props.forEach((prop, index) => {
    if (prop.facade !== 0 || placementsOf(prop) !== 1) return;
    // The arm's own rule (`world.ts` props loop), its pass refusal included (`propBindsPass`, Codex B(iii)/(iv)).
    const runs = propRuns(prop.parts, (p) => (propBindsPass(p, map.detail) ? null : propRunKey(p, prop, map.detail)), places).filter((r) => r.key !== null && r.members.length > 1);
    const packets = runs.reduce((n, r) => n + r.members.length, 0);
    if (packets > 0) out.push({ prop: index, model: prop.modelName, packets, runs: runs.length });
  });
  return out.sort((x, y) => y.packets - x.packets || x.prop - y.prop);
}

/**
 * The entry's world-space box: every part's positions through the SAME transform that draws them -- the world group's
 * (`world.ts:644`: the group at the map's origin, no turn) times the placement's column-major matrix (Codex on
 * 3d74cd8ef6: the placement alone left a camera offset from the drawn entry on a map whose origin is not zero).
 */
function entryBox(map: LoadedMap, prop: Prop, placement = 0): Box3 {
  const box = new Box3();
  const m = new Matrix4().makeTranslation(map.origin[0], map.origin[1], map.origin[2]).multiply(new Matrix4().fromArray(prop.matrices, placement * 16));
  const v = new Vector3();
  for (const part of prop.parts) {
    for (let i = 0; i + 2 < part.positions.length; i += 3) box.expandByPoint(v.set(part.positions[i]!, part.positions[i + 1]!, part.positions[i + 2]!).applyMatrix4(m));
  }
  return box;
}

/** An entry framed alone from each side: its bounding sphere filling the vertical field of view. */
function entryViews(b: Bench, prop: number): ViewSpec[] {
  const box = entryBox(b.map, b.map.props[prop]!);
  if (box.isEmpty()) return [];
  const centre = box.getCenter(new Vector3());
  const r = Math.max(box.getSize(new Vector3()).length() / 2, 0.01);
  const dist = (r / Math.sin((FOV * Math.PI) / 360)) * 1.05;
  const near = Math.max(0.01, Math.min(b.near, (dist - r) * 0.5));
  return ENTRY_SIDES.map((yaw, side) => {
    const dir = new Vector3(Math.cos(ENTRY_ELEVATION) * Math.sin(yaw), Math.sin(ENTRY_ELEVATION), Math.cos(ENTRY_ELEVATION) * Math.cos(yaw));
    const eye = centre.clone().addScaledVector(dir, dist);
    return { id: `entry ${prop} side ${side}`, kind: 'entry' as const, eye: [eye.x, eye.y, eye.z] as Rgb, target: [centre.x, centre.y, centre.z] as Rgb, near, prop };
  });
}

/** Each spawn slot's eye, level, along its facing (`SpawnSlot.step`: eighth turns from -z toward +x). */
function slotViews(b: Bench): ViewSpec[] {
  return [...b.map.slots].sort((x, y) => x.side - y.side || x.index - y.index).map((s) => {
    const a = ((s.step % 8) * Math.PI) / 4;
    const eye: Rgb = [s.position[0], s.position[1] + b.eyeHeight, s.position[2]];
    return { id: `slot ${s.side === 0 ? 'A' : 'B'}${s.index + 1}`, kind: 'slot' as const, eye, target: [eye[0] + Math.sin(a), eye[1], eye[2] - Math.cos(a)] as Rgb, near: b.near, prop: null };
  });
}

function cameraOf(b: Bench, v: ViewSpec): PerspectiveCamera {
  const camera = new PerspectiveCamera(FOV, W / H, v.near, b.far);
  camera.position.set(...v.eye);
  camera.lookAt(...v.target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return camera;
}

// ---- reads ----

/**
 * Three's draw-call counter as `../src/frameHash` reads it (`frameHash.ts:27-30, 119`): `info.render.drawCalls`, which
 * three resets only in its animation loop -- never inside a `render`, and this bench runs no loop -- so it accumulates
 * over the bench's renders; `render.calls` (the classic renderer's) only where no `drawCalls` is kept.
 */
const drawCallsOf = (b: Bench): number => {
  const r = (b.app.renderer.info as unknown as { render?: { drawCalls?: number; calls?: number } }).render;
  return r?.drawCalls ?? r?.calls ?? 0;
};

/** The last `readOnce`'s draw calls: the counter's change across that one render, the view's own. */
let lastDraws = -1;

function readOnce(b: Bench, a: Arm, camera: PerspectiveCamera): Uint8Array {
  // The arm's own far plane (Codex B(i)): a camera made with the first world's takes this world's before it draws.
  if (camera.far !== a.far) { camera.far = a.far; camera.updateProjectionMatrix(); }
  const before = drawCallsOf(b);
  b.app.render(a.scene, camera);
  lastDraws = drawCallsOf(b) - before;
  const pixels = new Uint8Array(W * H * 4);
  b.gl.readPixels(0, 0, W, H, b.gl.RGBA, b.gl.UNSIGNED_BYTE, pixels);
  return pixels;
}

/** `draws`: the draw calls of ONE render of the view (the last of its reads), not a running total. */
interface Shot { pixels: Uint8Array; flicker: number; draws: number }

/** The view's frame set once (`world.ts` `frame`), then five reads and their per-channel majority. */
function shoot(b: Bench, a: Arm, camera: PerspectiveCamera, framed = false): Shot {
  if (!framed) a.view.frame(camera, 0);
  const reads: Uint8Array[] = [];
  let draws = -1;
  for (let i = 0; i < READS; i++) { reads.push(readOnce(b, a, camera)); draws = lastDraws; }
  const pixels = majorityFrame(reads);
  return { pixels, flicker: flickerOf(reads, pixels, W, H).pixels, draws };
}

interface Diff { differing: number; max: number }

/** RGB of `x` against `y`: differing pixels and the largest channel step; `mask` (one byte a pixel) marked. */
function diff(x: Uint8Array, y: Uint8Array, mask: Uint8Array | null = null): Diff {
  let differing = 0, max = 0;
  for (let i = 0, px = 0; i < x.length; i += 4, px++) {
    const d = Math.max(Math.abs(x[i]! - y[i]!), Math.abs(x[i + 1]! - y[i + 1]!), Math.abs(x[i + 2]! - y[i + 2]!));
    if (d) { differing++; if (mask) mask[px] = 1; }
    if (d > max) max = d;
  }
  return { differing, max };
}

/** Pixels whose RGB is not the clear colour. */
function litOf(x: Uint8Array, clear: readonly number[]): number {
  let n = 0;
  for (let i = 0; i < x.length; i += 4) if (x[i] !== clear[0] || x[i + 1] !== clear[1] || x[i + 2] !== clear[2]) n++;
  return n;
}

// ---- labels: which entry and packets a mesh draws ----

export interface Label {
  kind: 'chunk' | 'prop' | 'flare' | 'line' | 'other';
  name: string;
  prop: number | null; model: string | null;
  /** The packets the mesh draws, [first, end) in the entry's stored order; null where the mapping did not hold. */
  packets: [number, number] | null;
  textures: (string | null)[]; nodes: (string | null)[];
  pieces: number;
}

/** `world.ts:792`, restated (as `test/worldMergeCensus.test.ts`): a band whose fades are ramps, a mesh a placement. */
const lodRamped = (band: LodBand): boolean => band.nearFade[0] !== band.nearFade[1] || band.farFade[0] !== band.farFade[1];
/** Whether any placement sits under a scrolled path (`world.ts:1690-1697`): then a mesh a placement a part. */
const scrolledEntry = (map: LoadedMap, prop: Prop): boolean => {
  const scrolled = map.meta?.motion?.scrolled ?? [];
  return Array.from({ length: placementsOf(prop) }, (_, i) => prop.paths?.[i]).some((p) => p !== undefined && scrolled.some((e) => under(p, e)));
};

/**
 * Each prop mesh's packets, by the order `buildWorld` adds an entry's meshes (`world.ts:1642-1799`, `propObjects` in
 * order). One placement: each mesh takes `propPieces` packets in turn (1 unmerged). Several (never merged by the arm): a
 * part a mesh a placement where scrolled or ramp-banded, else one (instanced) mesh a part. Null when the count is not
 * the parts'.
 */
function packetRanges(map: LoadedMap, prop: Prop, meshes: readonly Object3D[]): ([number, number] | null)[] {
  const n = placementsOf(prop);
  const out: ([number, number] | null)[] = [];
  if (n === 1) {
    let at = 0;
    for (const m of meshes) { const k = piecesOf(m); out.push([at, at + k]); at += k; }
    return at === prop.parts.length ? out : meshes.map(() => null);
  }
  const scrolled = scrolledEntry(map, prop);
  prop.parts.forEach((part, i) => {
    const band = part.lod ?? prop.lod;
    const copies = scrolled || (band !== null && lodRamped(band)) ? n : 1;
    for (let c = 0; c < copies; c++) out.push([i, i + 1]);
  });
  return out.length === meshes.length ? out : meshes.map(() => null);
}

function labelsOf(map: LoadedMap, a: Arm): Map<Object3D, Label> {
  if (a.labels) return a.labels;
  const labels = new Map<Object3D, Label>();
  const byProp = new Map<number, Object3D[]>();
  for (const o of a.view.propObjects) {
    const base = o.userData['forgeBaseProp'] as { prop: number } | undefined;
    if (base) byProp.set(base.prop, [...(byProp.get(base.prop) ?? []), o]);
  }
  for (const [index, meshes] of byProp) {
    const prop = map.props[index]!;
    const ranges = packetRanges(map, prop, meshes);
    meshes.forEach((m, j) => {
      const r = ranges[j] ?? null;
      const parts: LoadedMesh[] = r ? prop.parts.slice(r[0], r[1]) : [];
      labels.set(m, { kind: 'prop', name: m.name, prop: index, model: prop.modelName, packets: r,
        textures: parts.map((p) => p.textureName), nodes: parts.map((p) => p.node ?? null), pieces: piecesOf(m) });
    });
  }
  a.view.group.traverse((o) => {
    if (labels.has(o) || isPass(o) || isMember(o)) return;
    const line = (o as { isLine?: boolean }).isLine === true;
    if (!line && !isMesh(o)) return;
    const part = o.userData['worldPart'] as LoadedMesh | undefined;
    const kind: Label['kind'] = line ? 'line' : o.userData['worldDraw'] === true ? 'chunk' : o.name.endsWith(' (flare)') ? 'flare' : 'other';
    const at = part ? map.world.indexOf(part) : -1;
    labels.set(o, { kind, name: o.name, prop: null, model: null, packets: at >= 0 ? [at, at + 1] : null,
      textures: part ? [part.textureName] : [], nodes: part ? [part.node ?? null] : [], pieces: piecesOf(o) });
  });
  a.labels = labels;
  return labels;
}

// ---- the id pass ----

/**
 * Each base mesh of the arm drawn in one flat colour (its index + 1 as 24-bit RGB; `MeshBasicMaterial`, unfogged, its own
 * face culling kept), the passes and line strips hidden, over a black clear: the mesh nearest the camera at each pixel.
 * Visibility is the view's own (`frame` has run); every material and visibility put back. Blended and cut-out draws are
 * drawn solid here, so the id is the nearest geometry's, not always the texel's.
 */
function idShot(b: Bench, a: Arm, camera: PerspectiveCamera): { ids: Int32Array; meshes: Mesh[] } {
  a.view.frame(camera, 0);
  const meshes = baseMeshes(a.view.group);
  const kept: { mesh: Mesh; material: Material | Material[] }[] = [];
  const hidden: Object3D[] = [];
  const made: Material[] = [];
  a.view.group.traverse((o) => { if (o.visible && (isPass(o) || (o as { isLine?: boolean }).isLine === true)) { o.visible = false; hidden.push(o); } });
  meshes.forEach((m, i) => {
    const id = i + 1;
    const side = (Array.isArray(m.material) ? m.material[0] : m.material)?.side;
    const flat = new MeshBasicMaterial({ color: new Color().setRGB(((id >> 16) & 255) / 255, ((id >> 8) & 255) / 255, (id & 255) / 255), fog: false });
    if (side !== undefined) flat.side = side;
    kept.push({ mesh: m, material: m.material });
    m.material = flat;
    made.push(flat);
  });
  try {
    b.app.setClearColor([0, 0, 0]);
    const pixels = readOnce(b, a, camera);
    const ids = new Int32Array(W * H);
    for (let px = 0; px < W * H; px++) ids[px] = ((pixels[px * 4]! << 16) | (pixels[px * 4 + 1]! << 8) | pixels[px * 4 + 2]!) - 1;
    return { ids, meshes };
  } finally {
    b.app.setClearColor(clearOf(b));
    for (const { mesh, material } of kept) mesh.material = material;
    for (const o of hidden) o.visible = true;
    for (const m of made) m.dispose();
  }
}

export interface LabelOut { kind: Label['kind'] | 'clear' | 'unknown'; name: string | null; prop: number | null; model: string | null; packets: [number, number] | null; textures: (string | null)[]; nodes: (string | null)[]; pieces: number }
export interface Located {
  pairs: { on: LabelOut; off: LabelOut; pixels: number }[];
  pixels: { x: number; y: number; on: Rgb; off: Rgb; onMesh: number; offMesh: number }[];
}

const outOf = (labels: Map<Object3D, Label>, meshes: readonly Mesh[], id: number): LabelOut => {
  if (id < 0) return { kind: 'clear', name: null, prop: null, model: null, packets: null, textures: [], nodes: [], pieces: 0 };
  const m = meshes[id];
  const l = m ? labels.get(m) : undefined;
  if (!m || !l) return { kind: 'unknown', name: m?.name ?? null, prop: null, model: null, packets: null, textures: [], nodes: [], pieces: 0 };
  return { ...l };
};
const rgbAt = (x: Uint8Array, px: number): Rgb => [x[px * 4]!, x[px * 4 + 1]!, x[px * 4 + 2]!];

/** Every pixel of `mask` named by the mesh drawing it in ON and in OFF (`idShot`), tallied by pair. */
function locate(b: Bench, on: Arm, off: Arm, camera: PerspectiveCamera, mask: Uint8Array, xOn: Uint8Array, xOff: Uint8Array): Located {
  const lOn = labelsOf(b.map, on), lOff = labelsOf(b.map, off);
  const sOn = idShot(b, on, camera), sOff = idShot(b, off, camera);
  const tally = new Map<string, { a: number; o: number; pixels: number }>();
  const pixels: Located['pixels'] = [];
  for (let px = 0; px < W * H; px++) {
    if (!mask[px]) continue;
    const a = sOn.ids[px]!, o = sOff.ids[px]!;
    const k = `${a}|${o}`;
    const t = tally.get(k) ?? { a, o, pixels: 0 };
    t.pixels++;
    tally.set(k, t);
    if (pixels.length < LISTED) pixels.push({ x: px % W, y: Math.floor(px / W), on: rgbAt(xOn, px), off: rgbAt(xOff, px), onMesh: a, offMesh: o });
  }
  const pairs = [...tally.values()].sort((x, y) => y.pixels - x.pixels).slice(0, LISTED)
    .map((t) => ({ on: outOf(lOn, sOn.meshes, t.a), off: outOf(lOff, sOff.meshes, t.o), pixels: t.pixels }));
  return { pairs, pixels };
}

// ---- the disc comparison ----

export interface DiscRow {
  map: string; view: string; kind: ViewKind; prop: number | null;
  /** OFF AGAIN against OFF, and ON against OFF: differing pixels (majorities) and the largest step. */
  offOff: number; onOff: number; offOffMax: number; onOffMax: number;
  /** Each arm's own flicker around its majority (pixels where a read left it). */
  flickerOff: number; flickerOffAgain: number; flickerOn: number;
  lit: number;
  /** The draw calls of one render of the view (the counter's change across it), and the base meshes in view with their `propPieces` sum. */
  drawsOff: number; drawsOn: number; meshesOff: number; piecesOff: number; meshesOn: number; piecesOn: number;
  located: Located | null;
  /** ON-vs-OFF pixels at places where OFF AGAIN equals OFF (the control's own places): the by-place rule's count, and up to `LISTED` of them. */
  beyond: number;
  beyondAt: { x: number; y: number; off: Rgb; on: Rgb }[];
}
export interface RedRow { map: string; view: string; prop: number | null; model: string | null; mesh: string | null; packets: [number, number] | null; differing: number; note: string | null }
export interface DiscSummary {
  map: string; backend: string; views: number; slots: number; entries: { prop: number; model: string; packets: number; runs: number }[];
  worldOff: { meshes: number; pieces: number; merged: number }; worldOn: { meshes: number; pieces: number; merged: number };
  near: number; far: number; fog: FogSettings | null; size: [number, number]; reads: number;
}
export interface DiscResult { summary: DiscSummary; rows: DiscRow[]; red: RedRow[]; extents: ExtentRow[] }

/**
 * THE RED CHECK's damage: a copy of `mesh`'s geometry (`clone`: the world's is not touched) whose second member's indices
 * are left as that member's own -- the merged index's entries [n0, n0 + n1) less the first member's vertex count -- as a
 * merge that forgot to rebase would make them. Null, with why, when the mesh's index is not its members' concatenation.
 */
function unrebased(mesh: Mesh, members: readonly LoadedMesh[]): BufferGeometry | string {
  const index = mesh.geometry.getIndex();
  if (!index) return 'no index';
  if (members.length < 2) return 'fewer than two members';
  const total = members.reduce((n, p) => n + p.indices.length, 0);
  if (index.count !== total) return `index ${index.count} entries, members ${total}`;
  const n0 = members[0]!.indices.length, n1 = members[1]!.indices.length, v0 = members[0]!.positions.length / 3;
  if (v0 <= 0) return 'first member has no vertices';
  const copy = mesh.geometry.clone();
  const ix = copy.getIndex()!;
  for (let k = n0; k < n0 + n1; k++) ix.setX(k, ix.getX(k) - v0);
  ix.needsUpdate = true;
  return copy;
}

/** The red check on ON: the first predicted entry holding a merged mesh, its two views, ON against ON with that damage. */
function redCheck(b: Bench, on: Arm, entries: readonly { prop: number }[]): RedRow[] {
  const labels = labelsOf(b.map, on);
  for (const { prop } of entries) {
    const meshes = [...labels].filter(([, l]) => l.prop === prop && l.pieces > 1 && l.packets !== null).map(([o]) => o).filter(isMesh);
    const mesh = meshes[0];
    if (!mesh) continue;
    const l = labels.get(mesh)!;
    const members = b.map.props[prop]!.parts.slice(l.packets![0], l.packets![1]);
    const rows: RedRow[] = [];
    for (const v of entryViews(b, prop)) {
      const camera = cameraOf(b, v);
      const clean = shoot(b, on, camera);
      const damaged = unrebased(mesh, members);
      if (typeof damaged === 'string') { rows.push({ map: b.name, view: v.id, prop, model: l.model, mesh: mesh.name, packets: l.packets, differing: 0, note: damaged }); continue; }
      const kept = mesh.geometry;
      mesh.geometry = damaged;
      try {
        rows.push({ map: b.name, view: v.id, prop, model: l.model, mesh: mesh.name, packets: l.packets, differing: diff(clean.pixels, shoot(b, on, camera, true).pixels).differing, note: null });
      } finally {
        mesh.geometry = kept;
        damaged.dispose();
      }
    }
    return rows;
  }
  return [{ map: b.name, view: '-', prop: null, model: null, mesh: null, packets: null, differing: 0, note: 'no merged run in the ON world among the predicted entries: the red check has no teeth here' }];
}

/**
 * OFF, OFF AGAIN and ON on every view (`slotViews`, then `entryViews` of the top predicted entries); a view where ON
 * differs from OFF in more pixels than OFF AGAIN does is located (`locate`, ON's and OFF AGAIN's id passes); then the red
 * check on ON.
 */
export async function compareWorldMergeDisc(name: string): Promise<DiscResult | Skipped> {
  const opened = await openBench(name);
  if ('skipped' in opened) return opened;
  const b = opened;
  try {
    const entries = predictedEntries(b.map).slice(0, TOP_ENTRIES);
    const slots = slotViews(b);
    const views = [...slots, ...entries.flatMap((e) => entryViews(b, e.prop))];
    const off = await armWorld(b, false);
    const cameras = views.map((v) => cameraOf(b, v));   // after the first world: the far plane is the extent's
    const offShots: Shot[] = [];
    const offCounts: { meshes: number; pieces: number }[] = [];
    let worldOff: DiscSummary['worldOff'] = { meshes: 0, pieces: 0, merged: 0 };
    try {
      worldOff = worldCounts(off);
      for (const camera of cameras) { offShots.push(shoot(b, off, camera)); offCounts.push(viewCounts(off, camera)); }
    } finally {
      disposeArm(off);
    }
    const rows: DiscRow[] = [];
    let red: RedRow[] = [];
    let worldOn: DiscSummary['worldOn'] = { meshes: 0, pieces: 0, merged: 0 };
    const again = await armWorld(b, false);
    try {
      const againShots = cameras.map((camera) => { const s = shoot(b, again, camera); return { flicker: s.flicker, pixels: s.pixels }; });
      const on = await armWorld(b, true);
      try {
        worldOn = worldCounts(on);
        views.forEach((v, i) => {
          const camera = cameras[i]!, x = offShots[i]!, y = againShots[i]!;
          const s = shoot(b, on, camera);
          const mask = new Uint8Array(W * H), control = new Uint8Array(W * H);
          const oo = diff(y.pixels, x.pixels, control), no = diff(s.pixels, x.pixels, mask);
          // BY PLACE (the lane reader's finding on the count rule): an ON-vs-OFF pixel counts unless that same pixel also
          // differs OFF AGAIN against OFF in this view -- the control's own places, never its count.
          const beyondMask = new Uint8Array(W * H);
          const beyondAt: DiscRow['beyondAt'] = [];
          let beyond = 0;
          for (let px = 0; px < W * H; px++) {
            if (!mask[px] || control[px]) continue;
            beyondMask[px] = 1;
            beyond++;
            if (beyondAt.length < LISTED) beyondAt.push({ x: px % W, y: Math.floor(px / W), off: rgbAt(x.pixels, px), on: rgbAt(s.pixels, px) });
          }
          const c = viewCounts(on, camera);
          const row: DiscRow = {
            map: b.name, view: v.id, kind: v.kind, prop: v.prop,
            offOff: oo.differing, onOff: no.differing, offOffMax: oo.max, onOffMax: no.max, beyond, beyondAt,
            flickerOff: x.flicker, flickerOffAgain: y.flicker, flickerOn: s.flicker, lit: litOf(s.pixels, b.fog!.color),
            drawsOff: x.draws, drawsOn: s.draws, meshesOff: offCounts[i]!.meshes, piecesOff: offCounts[i]!.pieces, meshesOn: c.meshes, piecesOn: c.pieces,
            located: beyond > 0 ? locate(b, on, again, camera, beyondMask, s.pixels, x.pixels) : null,
          };
          rows.push(row);
        });
        red = redCheck(b, on, entries);
      } finally {
        disposeArm(on);
      }
    } finally {
      disposeArm(again);
    }
    const summary: DiscSummary = {
      map: b.name, backend: b.app.backend, views: views.length, slots: slots.length, entries, worldOff, worldOn,
      near: b.near, far: b.far, fog: b.fog, size: [W, H], reads: READS,
    };
    return { summary, rows, red, extents: b.extents };
  } finally {
    closeBench(b);
  }
}

// ---- the isolate ----

export interface IsoRow {
  map: string; view: string; prop: number; model: string;
  differing: number; max: number; litOff: number; litOn: number; flickerOff: number; flickerOn: number;
  /** The entry's base meshes in each arm and ON's `propPieces` sum. */
  meshesOff: number; meshesOn: number; piecesOn: number;
}
/** An entry the arm merged that no view showed alone (Codex B(iii)): printed and counted, never passed silently. */
export interface IsoUntested { map: string; entry: number; model: string; why: string }
export interface IsoResult { map: string; backend: string; entries: number; predicted: number; rows: IsoRow[]; untested: IsoUntested[]; notAtRest: IsoUntested[];
  /** Entries the map's record says are off at rest that an arm draws at rest: a failure. */
  restMismatch: IsoUntested[]; extents: ExtentRow[] }

/** The least of an entry's own pixels a view must draw alone, in each arm, to count the entry as shown. */
const ISO_MIN_PIXELS = 16;
/** The isolate's sides: the entry views' two, then the six axis sides (+x, -x, +z, -z, above, below). */
const ISO_AXES: readonly [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]];
/** The entry's own band (its first part's, or the entry's), or null. */
const bandOf = (prop: Prop): LodBand | null => prop.parts.map((p) => p.lod ?? prop.lod).find((x) => x) ?? null;
/**
 * The isolate's views of an entry: framed on its own placement's box (`entryBox`: every part through its matrix), from the
 * two entry sides and the six axis sides; a banded entry is seen from inside its full-opacity plateau (the camera's range
 * to the placement's origin between the near fade's end and the far fade's start: `lodOpacity`).
 */
function isoViews(b: Bench, prop: number): ViewSpec[] {
  const box = entryBox(b.map, b.map.props[prop]!);
  if (box.isEmpty()) return [];
  const centre = box.getCenter(new Vector3());
  const r = Math.max(box.getSize(new Vector3()).length() / 2, 0.01);
  const dist = (r / Math.sin((FOV * Math.PI) / 360)) * 1.05;
  const dirs = [
    ...ENTRY_SIDES.map((yaw) => new Vector3(Math.cos(ENTRY_ELEVATION) * Math.sin(yaw), Math.sin(ENTRY_ELEVATION), Math.cos(ENTRY_ELEVATION) * Math.cos(yaw))),
    ...ISO_AXES.map(([x, y, z]) => new Vector3(x + 0.013, y + 0.017, z + 0.011).normalize()),   // off the axis: lookAt's up stays defined
  ];
  return dirs.map((dir, i) => {
    const eye = centre.clone().addScaledVector(dir, dist);
    return { id: `iso ${prop} side ${i}`, kind: 'entry' as const, eye: v3(eye), target: v3(centre), near: Math.max(0.01, Math.min(b.near, (dist - r) * 0.5)), prop };
  });
}
/** `v` brought `scale` of the way to its target, kept inside the entry's band; null where the band forbids it. */
function scaledView(b: Bench, v: ViewSpec, scale: number): ViewSpec | null {
  const prop = b.map.props[v.prop!]!;
  const target = new Vector3(...v.target), eye0 = new Vector3(...v.eye);
  const dir = eye0.clone().sub(target);
  let d = dir.length() * scale;
  dir.normalize();
  const band = bandOf(prop);
  if (band) {
    const origin = new Vector3().setFromMatrixPosition(new Matrix4().fromArray(prop.matrices, 0)).add(new Vector3(...b.map.origin));
    const lo = band.nearFade[1] + 0.5, hi = band.farFade[0] - 0.5;
    if (!(hi > lo)) return scale === 1 ? v : null;
    // The range is to the placement's origin; solve along `dir` from the target for a range inside [lo, hi].
    const rangeAt = (t: number): number => target.clone().addScaledVector(dir, t).distanceTo(origin);
    if (rangeAt(d) < lo || rangeAt(d) > hi) {
      let best: number | null = null;
      for (let t = 0.25; t < hi * 2; t *= 1.25) if (rangeAt(t) >= lo && rangeAt(t) <= hi && (best === null || Math.abs(t - d) < Math.abs(best - d))) best = t;
      if (best === null) return null;
      d = best;
    }
  }
  const eye = target.clone().addScaledVector(dir, d);
  return { ...v, id: `${v.id} x${scale}`, eye: v3(eye), near: Math.max(0.01, Math.min(b.near, d * 0.25)) };
}

/** Only `keep` (top-level objects of the world's group) drawn; returns the put-back. */
function only(a: Arm, keep: ReadonlySet<Object3D>): () => void {
  const was = a.view.group.children.map((o) => [o, o.visible] as const);
  for (const [o] of was) if (!keep.has(o)) o.visible = false;
  return () => { for (const [o, v] of was) o.visible = v; };
}

/**
 * The entries the arm merges (an ON mesh with `propPieces` above 1), each drawn ALONE -- every other object of the world
 * hidden after the view's frame -- from both sides, OFF against ON: the arm's own arithmetic, apart from the scene.
 */
export async function compareWorldMergeIsolate(name: string): Promise<IsoResult | Skipped> {
  const opened = await openBench(name);
  if ('skipped' in opened) return opened;
  const b = opened;
  try {
    const predicted = predictedEntries(b.map).length;
    const off = await armWorld(b, false);
    try {
      const on = await armWorld(b, true);
      try {
        const lOn = labelsOf(b.map, on), lOff = labelsOf(b.map, off);
        const ofProp = (labels: Map<Object3D, Label>, prop: number): Object3D[] => [...labels].filter(([, l]) => l.prop === prop).map(([o]) => o);
        // Codex B(iii): the entries from the BUILT view's own runs (`PROP_RUN_DRAW`: the arm's real refusals decided them),
        // never the predictor's.
        const merged = [...new Set(on.view.group.children.filter((o) => o.userData[PROP_RUN_DRAW] === true)
          .map((o) => (o.userData['forgeBaseProp'] as { prop: number } | undefined)?.prop).filter((p): p is number => p !== undefined))].sort((x, y) => x - y);
        const rows: IsoRow[] = [];
        const untested: IsoUntested[] = [], notAtRest: IsoUntested[] = [], restMismatch: IsoUntested[] = [];
        for (const prop of merged) {
          const entry = b.map.props[prop]!;
          const mOff = ofProp(lOff, prop), mOn = ofProp(lOn, prop);
          // NOT AT REST (the first T4 run: MP71's `access_point`, `access_frontgate`, MP72's `crates_weapons`,
          // `crates_hospital` lit nothing in any view): an entry the page itself does not draw at rest -- an alternate state
          // (`world.ts` `later`: `off` while `alternate`, shown only after its trigger) -- cannot differ in a frame nobody
          // draws. Counted apart, never as untested.
          // Codex on 3d74cd8ef6: the gate is a FACT of the world's own record, never what a camera saw -- the loaded map's
          // entry is an alternate state (`LoadedMap.props[].alternate`, the loader's alternate split; `world.ts` `later`
          // queues it `off`), and BOTH built arms honour it: every mesh of the entry hidden at rest in OFF and in ON.
          if (entry.alternate) {
            // Codex on 849928a93c: a NONEMPTY, fully accounted set in each arm -- the map's record says the entry draws one
            // mesh a part (a single placement); OFF must hold exactly that many meshes, ON that many packets (a run counted
            // as its members' packets, `propPieces`), every one hidden at rest. An arm short of that is untested, said.
            const want = entry.parts.length;
            const offMeshes = mOff.filter(isMesh), onMeshes = mOn.filter(isMesh);
            const offCount = offMeshes.length, onCount = onMeshes.reduce((n, o) => n + piecesOf(o), 0);
            const hiddenOff = offMeshes.every((o) => !o.visible), hiddenOn = onMeshes.every((o) => !o.visible);
            const row = { map: b.name, entry: prop, model: entry.modelName,
              why: `an alternate state (the map's own record): off at rest -- parts ${want}; OFF ${offCount} meshes hidden ${hiddenOff}; ON ${onCount} packets hidden ${hiddenOn}` };
            if (offCount === 0 || onCount === 0 || offCount !== want || onCount !== want) {
              untested.push({ ...row, why: `${row.why}: the meshes are not fully accounted in both arms` });
              continue;
            }
            if (hiddenOff && hiddenOn) { notAtRest.push(row); continue; }
            restMismatch.push(row);                                     // an arm that draws it at rest: a failure, not an exemption
          }
          const before = rows.length;
          for (const v of isoViews(b, prop)) {
            // Stepped nearer (x 1/2, x 1/4) until both arms draw `ISO_MIN_PIXELS` of the entry alone, within its band.
            for (const scale of [1, 0.5, 0.25]) {
              const vs = scaledView(b, v, scale);
              if (!vs) break;
              const camera = cameraOf(b, vs);
              const shotOf = (a: Arm, keep: Object3D[]): { shot: Shot } => {
                a.view.frame(camera, 0);
                const back = only(a, new Set(keep));
                try { return { shot: shoot(b, a, camera, true) }; } finally { back(); }
              };
              const x = shotOf(off, mOff), y = shotOf(on, mOn);
              const d = diff(x.shot.pixels, y.shot.pixels);
              const row: IsoRow = { map: b.name, view: vs.id, prop, model: entry.modelName, differing: d.differing, max: d.max,
                litOff: litOf(x.shot.pixels, b.fog!.color), litOn: litOf(y.shot.pixels, b.fog!.color), flickerOff: x.shot.flicker, flickerOn: y.shot.flicker,
                meshesOff: mOff.filter(isMesh).length, meshesOn: mOn.filter(isMesh).length, piecesOn: mOn.reduce((n, o) => n + piecesOf(o), 0) };
              rows.push(row);
              if (row.litOff >= ISO_MIN_PIXELS && row.litOn >= ISO_MIN_PIXELS) break;
            }
          }
          // Tested only where a view drew the entry's OWN pixels in both arms: the entry drawn alone (`only`, every other
          // object of the world hidden), so a lit pixel is the entry's -- at least `ISO_MIN_PIXELS` of them.
          // Everything else that shows nothing -- an empty box, no admissible camera, a band hiding it at every distance
          // tried, a node switched off -- is UNTESTED with its reason, and counts against the bound.
          const own = rows.slice(before);
          if (!own.some((r) => r.litOff >= ISO_MIN_PIXELS && r.litOn >= ISO_MIN_PIXELS)) {
            untested.push({ map: b.name, entry: prop, model: entry.modelName,
              why: own.length === 0 ? 'no view: its box empty, or its band admits no camera distance'
                : `no view drew ${ISO_MIN_PIXELS} px of it alone: lit OFF ${own.map((r) => r.litOff).join('/')}, ON ${own.map((r) => r.litOn).join('/')}` });
          }
        }
        return { map: b.name, backend: b.app.backend, entries: merged.length, predicted, rows, untested, notAtRest, restMismatch, extents: b.extents };
      } finally {
        disposeArm(on);
      }
    } finally {
      disposeArm(off);
    }
  } finally {
    closeBench(b);
  }
}

// ---- the effect light ----

/**
 * The two passes a light draws (`../src/effectLights` `EffectLights.begin`: `adds` is `blend === 0x48`): `add`, the
 * additive pass, at 0x48 as `heldMergeScene.ts` and `lodPoolDiscScene.ts` place their light; `mix`, the lerped (blended)
 * pass -- the one whose order over coincident packets a merge could change -- at 0x44, the muzzle light's blend
 * (`test/muzzleTrack.test.ts`, `test/lightStartCost.bench.ts`). One light a read, of one blend.
 */
export type LightBlend = 'add' | 'mix';
const LIGHT_BLENDS: readonly LightBlend[] = ['add', 'mix'];
const BLEND_OF: Record<LightBlend, number> = { add: 0x48, mix: 0x44 };

type Fx = typeof import('../src/effectLights');
type Lights = InstanceType<Fx['EffectLights']>;
interface LightSpec { at: Rgb; reach: number }

/**
 * The light within reach of the entry: half its bound out from its centre toward the view's eye and a quarter up, its
 * reach one and a half bounds (at least 4 units) -- the entry inside the sphere, its neighbours where they stand near.
 */
function lightFor(b: Bench, prop: number, v: ViewSpec): LightSpec | null {
  const box = entryBox(b.map, b.map.props[prop]!);
  if (box.isEmpty()) return null;
  const centre = box.getCenter(new Vector3());
  const r = Math.max(box.getSize(new Vector3()).length() / 2, 0.01);
  const toEye = new Vector3(...v.eye).sub(centre).normalize();
  const at = centre.clone().addScaledVector(toEye, r * 0.5).add(new Vector3(0, r * 0.25, 0));
  return { at: [at.x, at.y, at.z], reach: Math.max(r * 1.5, 4) };
}

/**
 * The light texture the page selects (Codex B(ii)): `../src/effects` `setData` gives the lights the map's effects'
 * `light_map.tif` (`this.textures.get('light_map.tif') ?? null`, `effects.ts:534`), the effects read as the match page asks
 * its worker for them (`effectsFromDisc(source, path, archive)`, `matchMount.ts:2511`, no borrow); the fallback spot only
 * where the map has none, as the page.
 */
interface LightTexture { name: string; texture: EffectTexture | null }
async function lightTextureOf(b: Bench): Promise<LightTexture> {
  const { effectsFromDisc } = await import('../src/effectData');
  const data = await effectsFromDisc(b.source, b.file, b.map.archive);
  const texture = new Map(data.textures).get('light_map.tif') ?? null;
  return { name: texture ? 'light_map.tif' : 'fallback spot (the map has no light_map.tif)', texture };
}

/** The arm's lights, made once (as the page keeps one `EffectLights` a world): the world's group its receivers, the page's texture. */
function lightsOf(fx: Fx, a: Arm, texture: LightTexture): Lights {
  const lights = new fx.EffectLights();
  lights.setReceivers(() => [a.view.group]);
  lights.setTexture(texture.texture);
  return lights;
}

/**
 * The merged meshes (`propPieces` above 1; of `prop` alone when given) with an overlay shown now. A run is never a
 * receiver; its members are, and a member's overlay stands beside the run on the member's own geometry
 * (`../src/effectLights` `pair`), so a run is reached when an overlay on one of its members' geometries is shown.
 */
function mergedReached(a: Arm, labels: Map<Object3D, Label>, prop: number | null): number {
  const runOf = new Map<BufferGeometry, Object3D>();
  for (const m of baseMeshes(a.view.group)) {
    if (piecesOf(m) <= 1) continue;
    if (prop !== null && labels.get(m)?.prop !== prop) continue;
    for (const c of m.children) if (isMember(c) && isMesh(c)) runOf.set(c.geometry, m);
  }
  const reached = new Set<Object3D>();
  a.view.group.traverse((o) => {
    if (!isMesh(o) || o.userData['effectLightPass'] !== true || !o.visible) return;
    const run = runOf.get(o.geometry);
    if (run) reached.add(run);
  });
  return reached.size;
}

interface LitShot extends Shot { overlays: number; reached: number; reachedEntry: number }

/** The view framed, one light begun and stepped (as `heldMergeScene.ts` does), five reads, the light cleared. */
function lightShot(b: Bench, a: Arm, lights: Lights, camera: PerspectiveCamera, spec: LightSpec, blend: LightBlend, prop: number): LitShot {
  a.view.frame(camera, 0);
  lights.begin({ flags: 0x10 | 0x40 | 0x80, node: null, atContext: false, offset: [0, 0, 0], rgb: [255, 200, 120], opacity: 96, blend: BLEND_OF[blend],
    ranges: [[0, 0, spec.reach]], duration: 10 }, spec.at, () => true);
  lights.update(1 / 60);
  try {
    const labels = labelsOf(b.map, a);
    const overlays = lights.stats().overlays;
    const reached = mergedReached(a, labels, null), reachedEntry = mergedReached(a, labels, prop);
    return { ...shoot(b, a, camera, true), overlays, reached, reachedEntry };
  } finally {
    lights.clear();
  }
}

/**
 * Where `mesh` (a top-level object of the arm's group) covers the view drawn alone, unlit, every other object hidden:
 * one byte a pixel. Visibility and material put back.
 */
function coverOne(b: Bench, a: Arm, camera: PerspectiveCamera, mesh: Mesh): Uint8Array {
  a.view.frame(camera, 0);
  const was = a.view.group.children.map((o) => [o, o.visible] as const);
  const passes = mesh.children.filter((o) => o.visible);
  const kept = mesh.material;
  const flat = new MeshBasicMaterial({ color: 0xffffff, fog: false });
  const side = (Array.isArray(kept) ? kept[0] : kept)?.side;
  if (side !== undefined) flat.side = side;
  try {
    for (const [o] of was) if (o !== mesh) o.visible = false;
    for (const o of passes) o.visible = false;
    mesh.material = flat;
    b.app.setClearColor([0, 0, 0]);
    const x = readOnce(b, a, camera);
    const mask = new Uint8Array(W * H);
    for (let px = 0; px < W * H; px++) if (x[px * 4] || x[px * 4 + 1] || x[px * 4 + 2]) mask[px] = 1;
    return mask;
  } finally {
    b.app.setClearColor(clearOf(b));
    mesh.material = kept;
    for (const o of passes) o.visible = true;
    for (const [o, v] of was) o.visible = v;
    flat.dispose();
  }
}

export interface LightPixel {
  map: string; view: string; blend: LightBlend; x: number; y: number; off: Rgb; on: Rgb;
  meshOn: LabelOut; meshOff: LabelOut;
  /** The packets of ON's merged run at the pixel that cover it, each drawn alone in OFF AGAIN (its own mesh there). */
  covering: { packet: number; texture: string | null; node: string | null }[];
  explained: boolean;
}
export interface LightRow {
  map: string; view: string; blend: LightBlend; prop: number; model: string; light: LightSpec;
  /** Overlays shown in each arm (`EffectLights.stats().overlays`): one a receiver in reach, in the light's pass. */
  overlaysOff: number; overlaysAgain: number; overlaysOn: number;
  /** ON's merged meshes with an overlay shown: any, and this entry's. 0: the light reached no merged receiver here. */
  reached: number; reachedEntry: number;
  offOff: number; onOff: number; max: number; flickerOff: number; flickerOffAgain: number; flickerOn: number;
  /** ON-vs-OFF pixels where OFF AGAIN equals OFF (beyond the control), and of them the explained and the unexplained. */
  beyond: number; explained: number; unexplained: number;
}
export interface LightResult { map: string; backend: string; entries: number; predicted: number; rows: LightRow[]; pixels: LightPixel[]; extents: ExtentRow[]; lightTexture: string }

/**
 * Each pixel of `beyond` named: ON's and OFF AGAIN's mesh there (`idShot`), and, where ON's is a merged run, which of the
 * run's packets cover the pixel -- each packet drawn alone in OFF AGAIN, where it is its own mesh (`coverOne`, cached a
 * view). Explained only when two or more packets of that SAME run cover it: overlapping packets of one run, the one class
 * the merge can change (their overlays' order). Up to `LISTED` pixels a view listed; every one counted.
 */
function locateLight(b: Bench, on: Arm, again: Arm, camera: PerspectiveCamera, beyond: Uint8Array, xOn: Uint8Array, xOff: Uint8Array,
  row: LightRow, out: LightPixel[]): void {
  const lOn = labelsOf(b.map, on), lAgain = labelsOf(b.map, again);
  const sOn = idShot(b, on, camera), sAgain = idShot(b, again, camera);
  const covers = new Map<Object3D, Uint8Array>();
  const coverOf = (m: Mesh): Uint8Array => { let c = covers.get(m); if (!c) { c = coverOne(b, again, camera, m); covers.set(m, c); } return c; };
  /** OFF AGAIN's mesh drawing packet `i` of entry `prop`. */
  const offMesh = (prop: number, i: number): Mesh | null => {
    for (const [o, l] of lAgain) if (l.prop === prop && l.packets && l.packets[0] === i && l.packets[1] === i + 1 && isMesh(o)) return o;
    return null;
  };
  let listed = 0;
  for (let px = 0; px < W * H; px++) {
    if (!beyond[px]) continue;
    const a = sOn.ids[px]!, o = sAgain.ids[px]!;
    const meshOn = outOf(lOn, sOn.meshes, a);
    const covering: LightPixel['covering'] = [];
    if (meshOn.prop !== null && meshOn.pieces > 1 && meshOn.packets) {
      const parts = b.map.props[meshOn.prop]!.parts;
      for (let i = meshOn.packets[0]; i < meshOn.packets[1]; i++) {
        const m = offMesh(meshOn.prop, i);
        if (m && coverOf(m)[px]) covering.push({ packet: i, texture: parts[i]?.textureName ?? null, node: parts[i]?.node ?? null });
      }
    }
    const explained = covering.length >= 2;
    if (explained) row.explained++; else row.unexplained++;
    if (listed < LISTED) {
      listed++;
      out.push({ map: b.name, view: row.view, blend: row.blend, x: px % W, y: Math.floor(px / W), off: rgbAt(xOff, px), on: rgbAt(xOn, px),
        meshOn, meshOff: outOf(lAgain, sAgain.meshes, o), covering, explained });
    }
  }
}

/**
 * The top predicted entries (`count`, all when null), each framed in its WHOLE-MAP context from the isolate's first side,
 * under one effect light of each blend within reach of it; OFF, OFF AGAIN and ON (fresh worlds, at most two alive), each
 * view the majority of five reads. ON's pixels beyond the control (ON differs from OFF where OFF AGAIN does not) are
 * located (`locateLight`).
 */
export async function compareWorldMergeLight(name: string, count: number | null): Promise<LightResult | Skipped> {
  const opened = await openBench(name);
  if ('skipped' in opened) return opened;
  const b = opened;
  const fx = await import('../src/effectLights');
  try {
    const texture = await lightTextureOf(b);
    const all = predictedEntries(b.map);
    const entries = count === null ? all : all.slice(0, count);
    const off = await armWorld(b, false);
    // After the first world: the far plane is the extent's.
    const views = entries.flatMap((e) => {
      const v = entryViews(b, e.prop)[0];
      const spec = v ? lightFor(b, e.prop, v) : null;
      return v && spec ? LIGHT_BLENDS.map((blend) => ({ v, spec, blend, prop: e.prop, model: e.model, camera: cameraOf(b, v) })) : [];
    });
    const offShots: LitShot[] = [];
    try {
      const lights = lightsOf(fx, off, texture);
      for (const s of views) offShots.push(lightShot(b, off, lights, s.camera, s.spec, s.blend, s.prop));
    } finally {
      disposeArm(off);
    }
    const rows: LightRow[] = [], pixels: LightPixel[] = [];
    const again = await armWorld(b, false);
    try {
      const lightsAgain = lightsOf(fx, again, texture);
      const againShots = views.map((s) => lightShot(b, again, lightsAgain, s.camera, s.spec, s.blend, s.prop));
      const on = await armWorld(b, true);
      try {
        const lightsOn = lightsOf(fx, on, texture);
        views.forEach((s, i) => {
          const x = offShots[i]!, y = againShots[i]!;
          const z = lightShot(b, on, lightsOn, s.camera, s.spec, s.blend, s.prop);
          const offMask = new Uint8Array(W * H), onMask = new Uint8Array(W * H);
          const oo = diff(y.pixels, x.pixels, offMask), no = diff(z.pixels, x.pixels, onMask);
          const beyond = new Uint8Array(W * H);
          let n = 0;
          for (let px = 0; px < W * H; px++) if (onMask[px] && !offMask[px]) { beyond[px] = 1; n++; }
          const row: LightRow = {
            map: b.name, view: s.v.id, blend: s.blend, prop: s.prop, model: s.model, light: s.spec,
            overlaysOff: x.overlays, overlaysAgain: y.overlays, overlaysOn: z.overlays, reached: z.reached, reachedEntry: z.reachedEntry,
            offOff: oo.differing, onOff: no.differing, max: no.max, flickerOff: x.flicker, flickerOffAgain: y.flicker, flickerOn: z.flicker,
            beyond: n, explained: 0, unexplained: 0,
          };
          if (n > 0) locateLight(b, on, again, s.camera, beyond, z.pixels, x.pixels, row, pixels);
          rows.push(row);
        });
      } finally {
        disposeArm(on);
      }
    } finally {
      disposeArm(again);
    }
    return { map: b.name, backend: b.app.backend, entries: entries.length, predicted: all.length, rows, pixels, extents: b.extents, lightTexture: texture.name };
  } finally {
    closeBench(b);
  }
}

// ---- the readers: a moving light, both blends at once, marks across a seam (the fresh review's F1 and F2) ----

/**
 * The fresh review of a006c208b7 found two faults no view above could see: an effect light picks its receivers ONCE, at
 * `begin`, by each mesh's sphere (`../src/effectLights` `begin`), so a merged run offered as one receiver let a light that
 * began on packet A light B and C as it moved; and the marks' clip keeps the first 32 candidates in its stack walk's order
 * (`../src/markClip` `clip`), so a run walked as one mesh could keep another set and take another tint. 214da086f3 offers
 * one MEMBER a packet to those readers and never the run (`PROP_RUN_DRAW`, `PROP_RUN_MEMBER`). These three arms hold it in
 * pixels and values, OFF against ON on the same poses, each with OFF AGAIN as the control:
 * (1) MOVE: a light whose sphere touches packet A of a run alone at `begin`, its `where` stepped along the run's packets'
 *     centres to the last of the first three in four steps, a frame read at each of the five places, once additive (0x48)
 *     and once lerped (0x44, the muzzle light's blend);
 * (2) BOTH: an additive and a lerped light live at once over two packets of one run that lie on one plane where they
 *     overlap (the nearest case built, and said, where the map has none);
 * (3) MARK: a bullet mark (`../src/fire` `placeClipped`'s frame, side 3.4: a mark's largest) and a grenade scorch
 *     (`../src/grenade` `scorchClipped`'s frame unturned, STONE's largest side, the permanent pool's limit) clipped through
 *     the page's `MarkClipper` on a dense seam (the most candidates the OFF world gives among the runs' packet seams) and
 *     on the layer-gap seam of (2), each mark drawn in vertex colour; the kept triangles and the tint compared as values.
 *     NOT the page's `Fire` and `GrenadeThrower` objects: they reach the clip only through a collision hit, and a seam of a
 *     run's drawn packets is not one; their own clip calls are restated (frame, lift, limit), cited in each.
 * THE RED CHECK: the fault of a006c208b7 injected in ON (`./worldMergeFault` `offerRunDraw`: a run's `PROP_RUN_DRAW`
 * taken off and its members hidden -- the run offered to every reader, the members to none) into the item's OWN run
 * alone, the built run holding its pair (`runOfReceivers`, the run `builtRunOf` confirms; C99's finding 2: it went into
 * every run, so a neighbour could supply every pixel it moved); the moving light's frames must then differ from ON's own
 * clean frames beyond OFF AGAIN's control (`stepCounts`), and the dense seam's bullet mark its kept triangles.
 */

interface Tri { a: Vector3; b: Vector3; c: Vector3; n: Vector3; d: number; centroid: Vector3 }
/** A packet where it stands: its own box and sphere as three computes a geometry's (`geometryOf`), through its placement. */
interface PacketPlace { part: number; box: Box3; sphere: Sphere; tris: Tri[] | null; positions: Float32Array; indices: Uint32Array; m: Matrix4 }
interface RunPick { prop: number; model: string; first: number; end: number; places: PacketPlace[] }

/** The group's matrix (`world.ts:644`: the map's origin) times the placement's. */
const placementOf = (map: LoadedMap, prop: Prop): Matrix4 =>
  new Matrix4().makeTranslation(map.origin[0], map.origin[1], map.origin[2]).multiply(new Matrix4().fromArray(prop.matrices, 0));

function placeOf(part: LoadedMesh, index: number, m: Matrix4): PacketPlace {
  const g = new BufferGeometry().setAttribute('position', new BufferAttribute(part.positions, 3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return { part: index, box: g.boundingBox!.clone().applyMatrix4(m), sphere: g.boundingSphere!.clone().applyMatrix4(m), tris: null,
    positions: part.positions, indices: part.indices, m };
}

/** A packet's triangles in the world, each with its unit face normal (CCW front) and plane offset. */
function trisOf(p: PacketPlace): Tri[] {
  if (p.tris) return p.tris;
  const out: Tri[] = [];
  const at = (v: number): Vector3 => new Vector3(p.positions[v * 3]!, p.positions[v * 3 + 1]!, p.positions[v * 3 + 2]!).applyMatrix4(p.m);
  for (let t = 0; t + 2 < p.indices.length; t += 3) {
    const a = at(p.indices[t]!), b = at(p.indices[t + 1]!), c = at(p.indices[t + 2]!);
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a));
    if (n.lengthSq() < 1e-12) continue;
    n.normalize();
    out.push({ a, b, c, n, d: n.dot(a), centroid: new Vector3().add(a).add(b).add(c).divideScalar(3) });
  }
  p.tris = out;
  return out;
}

/** Whether `p` (on the triangle's plane) lies inside triangle `t` (barycentric, edges included). */
function inside(t: Tri, p: Vector3): boolean {
  const v0 = new Vector3().subVectors(t.c, t.a), v1 = new Vector3().subVectors(t.b, t.a), v2 = new Vector3().subVectors(p, t.a);
  const d00 = v0.dot(v0), d01 = v0.dot(v1), d02 = v0.dot(v2), d11 = v1.dot(v1), d12 = v1.dot(v2);
  const den = d00 * d11 - d01 * d01;
  if (Math.abs(den) < 1e-12) return false;
  const u = (d11 * d02 - d01 * d12) / den, v = (d00 * d12 - d01 * d02) / den;
  return u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6;
}

/** Every run the arm merges by its own rule (`world.ts` props loop: one placement, `propBindsPass`, `propRunKey`, `propRuns`). */
function mergedRunsOf(map: LoadedMap): RunPick[] {
  const places = drawPlaces(map);
  const out: RunPick[] = [];
  map.props.forEach((prop, index) => {
    if (prop.facade !== 0 || placementsOf(prop) !== 1) return;
    const m = placementOf(map, prop);
    const runs = propRuns(prop.parts, (p) => (propBindsPass(p, map.detail) ? null : propRunKey(p, prop, map.detail)), places);
    for (const r of runs) {
      if (r.key === null || r.members.length < 2) continue;
      out.push({ prop: index, model: prop.modelName, first: r.first, end: r.first + r.members.length, places: r.members.map((p, j) => placeOf(p, r.first + j, m)) });
    }
  });
  return out;
}

const v3 = (v: Vector3): Rgb => [v.x, v.y, v.z];
const round3 = (v: Vector3): Rgb => [Math.round(v.x * 1000) / 1000, Math.round(v.y * 1000) / 1000, Math.round(v.z * 1000) / 1000];

interface MovePick {
  run: RunPick; reach: number; path: Vector3[]; gaps: number[];
  /** The packets: A the light is admitted to at `begin`, B it misses then and reaches as it moves. */
  a: PacketPlace; b: PacketPlace;
  /** At `begin`: the light's sphere into A's (negative: it meets A's sphere by that much), and its margin to B's sphere. */
  graze: { intoA: number; clear: number[] };
}
/**
 * The least reach a moving light is given (units). Not the old half-unit floor: the positive control decides whether the
 * light lit anything (A's own overlay drawn in every read at the start, `firstDrew`, and the fault's frames differing);
 * this floor only keeps the light's sphere and its overlay cull (`LIGHT_BOUND` times the reach) above float noise.
 */
const MOVE_REACH_FLOOR = 0.05;
/** The reach is at most this (units): the light stays local to its pair, as a muzzle light is. */
const MOVE_REACH_MOST = 20;
/**
 * The pair for the moving light (Codex on 4b7f6c874e, the fault's own shape: a light whose sphere meets SOME packet A of
 * a run at `begin` and misses ANOTHER packet B, then reaches B): every ORDERED pair (A, B) of every run. The light begins
 * at A's centre (inside A's sphere: admitted), its reach half the clearance `|cA - cB| - rB` (so its sphere misses B's by
 * the other half), at least `MOVE_REACH_FLOOR`, at most `MOVE_REACH_MOST`; other packets of the run may be admitted too
 * (the fault is about B). The pair with the largest clearance over all runs. Its path: A's centre, then B's.
 */
function pickMoves(runs: readonly RunPick[], most = 10): MovePick[] {
  const out: MovePick[] = [];
  for (const run of runs) {
    for (const a of run.places) {
      for (const b of run.places) {
        if (a === b) continue;
        const clearance = a.sphere.center.distanceTo(b.sphere.center) - b.sphere.radius;
        const reach = Math.min(clearance / 2, MOVE_REACH_MOST);
        if (!(reach >= MOVE_REACH_FLOOR)) continue;
        const start = a.sphere.center.clone();
        const intoA = start.distanceTo(a.sphere.center) - a.sphere.radius - reach;
        const clear = [start.distanceTo(b.sphere.center) - b.sphere.radius - reach];
        if (!(intoA < 0) || !(clear[0]! > 0)) continue;
        out.push({ run, reach, path: [start, b.sphere.center.clone()], gaps: [clearance], a, b, graze: { intoA, clear } });
      }
    }
  }
  return out.sort((x, y) => y.gaps[0]! - x.gaps[0]!).slice(0, most);
}

/** B's own pixels at least, from the moving light's view, for the fault to have something to show. */
const B_PIXELS_MIN = 16;
/**
 * THE MOVING LIGHT's VIEW (the first RTX run: the injected fault moved no pixel on 13 maps -- the camera framed A, and B's
 * lit faces were not in the frame): over the box of both packets, the eight sides `isoViews` uses (the two entry sides and
 * the six axis sides), the one where packet B drawn ALONE in the OFF arm (its own mesh, `coverOne`) shows the most
 * pixels. Its count is the row's `bPixels`.
 */
function moveView(b: Bench, off: Arm, pick: MovePick): { camera: PerspectiveCamera; bPixels: number; side: number } | null {
  const mb = receiverOf(b, off, pick.run.prop, pick.b.part);
  if (!mb || mb.parent !== off.view.group) return null;
  const box = new Box3().union(pick.a.box).union(pick.b.box);
  const centre = box.getCenter(new Vector3());
  const r = Math.max(box.getSize(new Vector3()).length() / 2, 0.5);
  const dist = (r / Math.sin((FOV * Math.PI) / 360)) * 1.05;
  const dirs = [
    ...ENTRY_SIDES.map((yaw) => new Vector3(Math.cos(ENTRY_ELEVATION) * Math.sin(yaw), Math.sin(ENTRY_ELEVATION), Math.cos(ENTRY_ELEVATION) * Math.cos(yaw))),
    ...ISO_AXES.map(([x, y, z]) => new Vector3(x + 0.013, y + 0.017, z + 0.011).normalize()),
  ];
  let best: { camera: PerspectiveCamera; bPixels: number; side: number } | null = null;
  dirs.forEach((dir, side) => {
    const eye = centre.clone().addScaledVector(dir, dist);
    const camera = cameraOf(b, { id: 'move', kind: 'entry', eye: v3(eye), target: v3(centre), near: Math.max(0.01, Math.min(b.near, (dist - r) * 0.5)), prop: null });
    const mask = coverOne(b, off, camera, mb);
    let n = 0;
    for (let px = 0; px < W * H; px++) if (mask[px]) n++;
    if (!best || n > best.bPixels) best = { camera, bPixels: n, side };
  });
  return best;
}
/** The path at `t` in [0, 1]: equal shares of the polyline's segments. */
function along(path: readonly Vector3[], t: number): Vector3 {
  if (path.length === 1) return path[0]!.clone();
  const s = t * (path.length - 1), i = Math.min(Math.floor(s), path.length - 2);
  return path[i]!.clone().lerp(path[i + 1]!, s - i);
}

interface PlanePick { run: RunPick; a: number; b: number; point: Vector3; normal: Vector3; gap: number; exact: boolean; tested: number }
/** The plane gap within which two drawn surfaces are one surface's layers (`../src/markClip` and `../src/surfaceShade`'s `LAYER_GAP`). */
const LAYER_GAP = 0.05;
/** The triangle pairs the coplanar search tests at most, over the map. */
const PLANE_BUDGET = 4_000_000;
/**
 * Two packets of one run on one plane where they overlap: a triangle of one whose centroid lies inside a triangle of the
 * other, facing the same way, the centroid within `LAYER_GAP` of the other's plane -- the least gap first. Where the map
 * has none, the nearest case: the least gap among such pairs at any distance (said by `exact` false).
 */
function pickPlane(runs: readonly RunPick[]): PlanePick | null {
  let best: PlanePick | null = null, budget = PLANE_BUDGET, tested = 0;
  for (const run of runs) {
    for (let i = 0; i < run.places.length && budget > 0; i++) {
      for (let j = i + 1; j < run.places.length && budget > 0; j++) {
        const pa = run.places[i]!, pb = run.places[j]!;
        if (!pa.box.clone().expandByScalar(LAYER_GAP).intersectsBox(pb.box)) continue;
        for (const ta of trisOf(pa)) {
          for (const tb of trisOf(pb)) {
            if (--budget <= 0) break;
            tested++;
            if (ta.n.dot(tb.n) < 0.999) continue;
            const gap = Math.abs(tb.n.dot(ta.centroid) - tb.d);
            if (best && gap >= best.gap) continue;
            const onB = ta.centroid.clone().addScaledVector(tb.n, -(tb.n.dot(ta.centroid) - tb.d));
            if (!inside(tb, onB) || !inside(ta, ta.centroid)) continue;
            best = { run, a: pa.part, b: pb.part, point: ta.centroid.clone(), normal: ta.n.clone(), gap, exact: gap <= LAYER_GAP, tested: 0 };
          }
          if (budget <= 0) break;
        }
      }
    }
  }
  if (best) best.tested = tested;
  return best;
}

/**
 * Every LAYER-GAP pair the marks may use (Codex on 4b7f6c874e: each mark its own seam): two packets of a run, a triangle of
 * one whose centroid lies inside a triangle of the other facing the same way within `LAYER_GAP` of its plane -- each pair
 * once, at its least gap, the least gaps first, at most `most`.
 */
function pickLayerGaps(runs: readonly RunPick[], most = 20): SeamPick[] {
  const found = new Map<string, SeamPick & { gap: number }>();
  let budget = PLANE_BUDGET;
  for (const run of runs) {
    for (let i = 0; i < run.places.length && budget > 0; i++) {
      for (let j = i + 1; j < run.places.length && budget > 0; j++) {
        const pa = run.places[i]!, pb = run.places[j]!;
        if (!pa.box.clone().expandByScalar(LAYER_GAP).intersectsBox(pb.box)) continue;
        const k = `${run.prop}:${pa.part}:${pb.part}`;
        for (const ta of trisOf(pa)) {
          for (const tb of trisOf(pb)) {
            if (--budget <= 0) break;
            if (ta.n.dot(tb.n) < 0.999) continue;
            const gap = Math.abs(tb.n.dot(ta.centroid) - tb.d);
            if (gap > LAYER_GAP || (found.get(k)?.gap ?? Infinity) <= gap) continue;
            const onB = ta.centroid.clone().addScaledVector(tb.n, -(tb.n.dot(ta.centroid) - tb.d));
            if (!inside(tb, onB)) continue;
            found.set(k, { run, a: pa.part, b: pb.part, point: ta.centroid.clone(), normal: ta.n.clone(), gap });
          }
          if (budget <= 0) break;
        }
      }
    }
  }
  return [...found.values()].sort((x, y) => x.gap - y.gap).slice(0, most);
}

/**
 * A TRUE coplanar pair for both blends (Codex on 598fba42d0; the layer-gap pick above is the marks' tolerance, not a tie
 * in depth): two packets' triangles facing one way with normals equal within `COPLANAR_NORMAL` (1 - n.n'), every vertex
 * of the one within `COPLANAR_OFFSET` of the other's plane, and their overlap in that plane larger than
 * `OVERLAP_AREA_FLOOR` square units -- the largest overlap first. Null where the map has none.
 */
const COPLANAR_NORMAL = 1e-6;
const COPLANAR_OFFSET = 1e-5;
const OVERLAP_AREA_FLOOR = 0.01;
interface CoplanarPick { run: RunPick; a: number; b: number; point: Vector3; normal: Vector3; area: number; tested: number }

/** The area (and the centroid) of triangle `ta` clipped to triangle `tb`, both taken onto `tb`'s plane. */
function overlapOf(ta: Tri, tb: Tri): { area: number; centre: Vector3 } {
  const [t1, t2] = tangents(tb.n);
  const flat = (p: Vector3): [number, number] => [p.dot(t1), p.dot(t2)];
  let poly = [ta.a, ta.b, ta.c].map(flat);
  const clipTri = [tb.a, tb.b, tb.c].map(flat);
  const signed = (q: [number, number][]): number => q.reduce((s, p, i) => { const r = q[(i + 1) % q.length]!; return s + p[0] * r[1] - r[0] * p[1]; }, 0) / 2;
  const orient = signed(clipTri) >= 0 ? 1 : -1;
  for (let e = 0; e < 3 && poly.length; e++) {
    const p0 = clipTri[e]!, p1 = clipTri[(e + 1) % 3]!;
    const side = (p: [number, number]): number => orient * ((p1[0] - p0[0]) * (p[1] - p0[1]) - (p1[1] - p0[1]) * (p[0] - p0[0]));
    const out: [number, number][] = [];
    for (let i = 0; i < poly.length; i++) {
      const cur = poly[i]!, nxt = poly[(i + 1) % poly.length]!;
      const sc = side(cur), sn = side(nxt);
      if (sc >= 0) out.push(cur);
      if ((sc >= 0) !== (sn >= 0)) { const t = sc / (sc - sn); out.push([cur[0] + (nxt[0] - cur[0]) * t, cur[1] + (nxt[1] - cur[1]) * t]); }
    }
    poly = out;
  }
  const area = poly.length >= 3 ? Math.abs(signed(poly)) : 0;
  const c2 = poly.reduce((s, p) => [s[0] + p[0] / poly.length, s[1] + p[1] / poly.length], [0, 0]);
  const centre = t1.clone().multiplyScalar(c2[0]).addScaledVector(t2, c2[1]).addScaledVector(tb.n, tb.d);
  return { area, centre };
}

function pickCoplanar(runs: readonly RunPick[]): CoplanarPick | null {
  let best: CoplanarPick | null = null, budget = PLANE_BUDGET, tested = 0;
  for (const run of runs) {
    for (let i = 0; i < run.places.length && budget > 0; i++) {
      for (let j = i + 1; j < run.places.length && budget > 0; j++) {
        const pa = run.places[i]!, pb = run.places[j]!;
        if (!pa.box.clone().expandByScalar(COPLANAR_OFFSET).intersectsBox(pb.box)) continue;
        for (const ta of trisOf(pa)) {
          for (const tb of trisOf(pb)) {
            if (--budget <= 0) break;
            tested++;
            if (1 - ta.n.dot(tb.n) > COPLANAR_NORMAL) continue;
            if ([ta.a, ta.b, ta.c].some((v) => Math.abs(tb.n.dot(v) - tb.d) > COPLANAR_OFFSET)) continue;
            const o = overlapOf(ta, tb);
            if (o.area <= OVERLAP_AREA_FLOOR || (best && o.area <= best.area)) continue;
            best = { run, a: pa.part, b: pb.part, point: o.centre, normal: tb.n.clone(), area: o.area, tested: 0 };
          }
          if (budget <= 0) break;
        }
      }
    }
  }
  if (best) best.tested = tested;
  return best;
}

/** The arm's receiver drawing `packet` of entry `prop`: OFF's packet mesh, or ON's run member for it. */
function receiverOf(b: Bench, a: Arm, prop: number, packet: number): Mesh | null {
  for (const [o, l] of labelsOf(b.map, a)) {
    if (l.prop !== prop || !l.packets || !isMesh(o) || packet < l.packets[0] || packet >= l.packets[1]) continue;
    if (l.pieces <= 1) return o;
    const member = o.children.filter((c) => isMember(c))[packet - l.packets[0]];
    return member && isMesh(member) ? member : null;
  }
  return null;
}
/**
 * The BUILT run holding `packets` in the ON arm (Codex on 849928a93c): every packet's receiver a `PROP_RUN_MEMBER` child of
 * ONE `PROP_RUN_DRAW` mesh -- its name and packet range; null in an OFF arm, or where any packet is drawn apart.
 */
function builtRunOf(b: Bench, a: Arm, prop: number, packets: readonly number[]): { name: string; packets: [number, number] | null } | null {
  const run = builtRunObjectOf(b, a, prop, packets);
  return run ? { name: run.name, packets: labelsOf(b.map, a).get(run)?.packets ?? null } : null;
}
/** `builtRunOf`'s run itself (`./worldMergeFault` `runOfReceivers`): what the red check faults, and no other run. */
function builtRunObjectOf(b: Bench, a: Arm, prop: number, packets: readonly number[]): Object3D | null {
  return a.on ? runOfReceivers(packets.map((p) => receiverOf(b, a, prop, p))) : null;
}

/** For each packet: whether an additive and a lerped overlay on its receiver are drawn now (themselves and their parents). */
function overlaysOn(b: Bench, a: Arm, prop: number, packets: readonly number[]): { packet: number; add: boolean; mix: boolean }[] {
  a.view.group.updateMatrixWorld(true);
  return packets.map((packet) => {
    const r = receiverOf(b, a, prop, packet);
    let add = false, mix = false;
    if (r) a.view.group.traverse((o) => {
      if (!isMesh(o) || o.userData['effectLightPass'] !== true || o.geometry !== r.geometry || !shownUp(o)) return;
      if ((o.material as Material).blendDst === OneFactor) add = true; else mix = true;
    });
    return { packet, add, mix };
  });
}

/** three's draws of one object in one `readOnce` (one `render` of one camera, no second pass): the count each read requires. */
const DRAWS_PER_READ = 1;
/** One overlay's draws in each of the compared frame's reads. */
export interface OverlayDraws { packet: number; blend: LightBlend; found: boolean; perRead: number[]; exact: boolean }
/**
 * DRAWS (Codex on b3adb5f862, 4b7f6c874e): each receiver's OWN overlays, reached by OBJECT through the runtime's own pairing
 * (`EffectLights.pairs`, private, read only: `effectLights.ts:306` keys a receiver to its `{ add, mix }`), each counting
 * the times three draws it -- `onBeforeRender`, called for an object that passed its projection (its frustum hook,
 * `overlayOf`'s `intersectsFrustum`, included) -- separately in EACH of the five reads of the compared frame (the counter
 * reset before each). `exact`: `DRAWS_PER_READ` in every read. The frame is `shoot`'s (majority of five), its reads here;
 * the hooks put back after.
 */
function shootCountingOverlays(b: Bench, a: Arm, lights: Lights, camera: PerspectiveCamera, prop: number, packets: readonly number[]): { shot: Shot; draws: OverlayDraws[] } {
  const pairs = (lights as unknown as { pairs: Map<Mesh, { add: Mesh; mix: Mesh }> }).pairs;
  const watched: { o: Mesh | null; row: OverlayDraws }[] = [];
  for (const packet of packets) {
    const r = receiverOf(b, a, prop, packet);
    const p = r ? pairs.get(r) : undefined;
    for (const blend of LIGHT_BLENDS) {
      const o = p ? (blend === 'add' ? p.add : p.mix) : null;
      watched.push({ o, row: { packet, blend, found: !!o, perRead: [], exact: false } });
    }
  }
  const hooked: { o: Mesh; own: boolean; was: Mesh['onBeforeRender'] }[] = [];
  const now = new Map<Mesh, number>();
  for (const w of watched) {
    if (!w.o) continue;
    const o = w.o;
    hooked.push({ o, own: Object.prototype.hasOwnProperty.call(o, 'onBeforeRender'), was: o.onBeforeRender });
    o.onBeforeRender = () => { now.set(o, (now.get(o) ?? 0) + 1); };
  }
  try {
    const reads: Uint8Array[] = [];
    let draws = -1;
    for (let i = 0; i < READS; i++) {
      now.clear();
      reads.push(readOnce(b, a, camera));
      draws = lastDraws;
      for (const w of watched) w.row.perRead.push(w.o ? now.get(w.o) ?? 0 : 0);
    }
    for (const w of watched) w.row.exact = w.row.found && w.row.perRead.every((n) => n === DRAWS_PER_READ);
    const pixels = majorityFrame(reads);
    return { shot: { pixels, flicker: flickerOf(reads, pixels, W, H).pixels, draws }, draws: watched.map((w) => w.row) };
  } finally {
    for (const h of hooked.reverse()) {
      if (h.own) h.o.onBeforeRender = h.was;
      else delete (h.o as unknown as { onBeforeRender?: unknown }).onBeforeRender;
    }
  }
}

/** The covered pixels where two packets tie in depth to the bit, at least (`depthTie`). */
const TIE_PIXELS_MIN = 16;
/**
 * DEPTH TIE (Codex on b3adb5f862, 4b7f6c874e), on the OFF arm (each packet a mesh of its own), every other object hidden,
 * each packet keeping its own face culling: first A ALONE (red): its coverage mask; then A (red, writing depth) and B
 * (white) after it with the depth test EQUAL -- B lands only where its depth equals the buffer's, to the bit. A pixel is
 * TIED only inside A's mask and white; `tiedOutsideA` counts white outside it (B at the clear's depth: the renderer's
 * default clear depth 1.0 is kept -- the far plane's own value, which only a fragment exactly on the far plane equals --
 * and the mask excludes those pixels whatever the clear). The row counts only with `tiedOutsideA` 0.
 */
function depthTie(b: Bench, a: Arm, camera: PerspectiveCamera, prop: number, pa: number, pb: number): { tied: number; cover: number; tiedOutsideA: number } | null {
  const ma = receiverOf(b, a, prop, pa), mb = receiverOf(b, a, prop, pb);
  if (!ma || !mb || ma.parent !== a.view.group || mb.parent !== a.view.group) return null;
  a.view.frame(camera, 0);
  const was = a.view.group.children.map((o) => [o, o.visible] as const);
  const passes = [...ma.children, ...mb.children].filter((o) => o.visible);
  const kept = [[ma, ma.material, ma.renderOrder], [mb, mb.material, mb.renderOrder]] as const;
  const flatOf = (m: Mesh, colour: number, equal: boolean): MeshBasicMaterial => {
    const f = new MeshBasicMaterial({ color: colour, fog: false });
    const side = (Array.isArray(m.material) ? m.material[0] : m.material)?.side;
    if (side !== undefined) f.side = side;
    if (equal) f.depthFunc = EqualDepth;
    return f;
  };
  const fa = flatOf(ma, 0xff0000, false), fb = flatOf(mb, 0xffffff, true);
  try {
    for (const [o] of was) o.visible = o === ma || o === mb;
    for (const o of passes) o.visible = false;
    ma.material = fa; mb.material = fb; ma.renderOrder = 0; mb.renderOrder = 1;
    b.app.setClearColor([0, 0, 0]);
    // A's coverage, A alone.
    mb.visible = false;
    const alone = readOnce(b, a, camera);
    mb.visible = true;
    const maskA = new Uint8Array(W * H);
    let cover = 0;
    for (let px = 0; px < W * H; px++) if (alone[px * 4] === 255) { maskA[px] = 1; cover++; }
    // The tie pass.
    const x = readOnce(b, a, camera);
    let tied = 0, tiedOutsideA = 0;
    for (let px = 0; px < W * H; px++) {
      const white = x[px * 4] === 255 && x[px * 4 + 1] === 255 && x[px * 4 + 2] === 255;
      if (!white) continue;
      if (maskA[px]) tied++; else tiedOutsideA++;
    }
    return { tied, cover, tiedOutsideA };
  } finally {
    b.app.setClearColor(clearOf(b));
    for (const [m, material, order] of kept) { m.material = material; m.renderOrder = order; }
    for (const o of passes) o.visible = true;
    for (const [o, v] of was) o.visible = v;
    fa.dispose(); fb.dispose();
  }
}

interface SeamPick { run: RunPick; a: number; b: number; point: Vector3; normal: Vector3 }
/** The densest-first seams to try: each touching pair of a run's packets, at its packets' triangle nearest their boxes' meeting. */
function seamsOf(runs: readonly RunPick[], most = 40): SeamPick[] {
  const out: (SeamPick & { tris: number })[] = [];
  for (const run of runs) {
    for (let i = 0; i + 1 < run.places.length; i++) {
      const pa = run.places[i]!, pb = run.places[i + 1]!;
      const meet = pa.box.clone().expandByScalar(LAYER_GAP).intersect(pb.box.clone().expandByScalar(LAYER_GAP));
      if (meet.isEmpty()) continue;
      const c = meet.getCenter(new Vector3());
      let near: Tri | null = null, d = Infinity;
      for (const t of [...trisOf(pa), ...trisOf(pb)]) { const e = t.centroid.distanceToSquared(c); if (e < d) { d = e; near = t; } }
      if (near) out.push({ run, a: pa.part, b: pb.part, point: near.centroid.clone(), normal: near.n.clone(), tris: trisOf(pa).length + trisOf(pb).length });
    }
  }
  return out.sort((x, y) => y.tris - x.tris).slice(0, most);
}

/** `../src/grenade` `tangents` (module-private, restated): t1 the world x laid on the plane (z when the normal is near x), t2 = n x t1. */
function tangents(n: Vector3): [Vector3, Vector3] {
  const a = Math.abs(n.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
  const t1 = a.clone().addScaledVector(n, -a.dot(n)).normalize();
  return [t1, new Vector3().crossVectors(n, t1)];
}
/** A bullet mark's side, the largest (`../src/markClip`'s header: a mark 0.75-3.4 units across). */
const BULLET_SIDE = 3.4;
export type MarkKind = 'bullet' | 'scorch';
/**
 * The page's frame and clip for each kind: the bullet's `markFrame(point, n, -n, side)` with `DECAL_OFFSET` and the
 * default limit (`fire.ts` `placeClipped`); the scorch's frame unturned (`grenade.ts` `scorchClipped`, its random turn 0)
 * at STONE's largest side (`GRENADE_BLAST.STONE`), lift 0.05, the permanent pool's limit on an empty pool.
 */
function markPlan(kind: MarkKind, point: Vector3, n: Vector3): { frame: MarkFrame; lift: number; limit: number } {
  if (kind === 'bullet') return { frame: markFrame(v3(point), v3(n), [-n.x, -n.y, -n.z], BULLET_SIDE), lift: DECAL_OFFSET, limit: MARK_CLIP_MAX_TRIANGLES_READING };
  const [t1, t2] = tangents(n);
  return { frame: { origin: v3(point), right: v3(t1), up: v3(t2), forward: [-n.x, -n.y, -n.z], side: GRENADE_BLAST['STONE']![1] }, lift: 0.05, limit: PERM_DECAL_TRIANGLES };
}

export interface MarkValues {
  kept: number; candidates: number; centreFound: boolean; tint: number[]; node: string | null; positions: number[]; colours: number[];
  /** Each kept triangle's SOURCE triangle, its three world corners (`keptSources`); null where it could not be restated. */
  sources: number[][] | null;
}
/** One clip through a fresh `MarkClipper` over the arm's group (as the page's), its values, and its geometry to draw. */
function clipMark(a: Arm, kind: MarkKind, point: Vector3, n: Vector3): { values: MarkValues; geometry: BufferGeometry } {
  a.view.group.updateMatrixWorld(true);
  const clipper = new MarkClipper(a.view.group);
  const { frame, lift, limit } = markPlan(kind, point, n);
  const geometry = markClipGeometry();
  // PROVENANCE at the acceptance (`watchAcceptance`): every candidate the build tries, recorded as it is tried.
  const watch = watchAcceptance(clipper);
  const kept = ((): number => { try { return clipper.clip(frame, geometry, lift, limit); } finally { watch.restore(); } })();
  const count = Math.min(geometry.drawRange.count, geometry.getIndex()!.count);
  const index = geometry.getIndex()!, p = geometry.getAttribute('position'), c = geometry.getAttribute('color');
  const positions: number[] = [], colours: number[] = [];
  for (let i = 0; i < count; i++) {
    const v = index.getX(i);
    positions.push(p.getX(v), p.getY(v), p.getZ(v));
    colours.push(c.getX(v), c.getY(v), c.getZ(v), c.getW(v));
  }
  const candidates = (clipper as unknown as { candidateCount: number }).candidateCount;   // the instrument reads the private count
  const sources = watch.accepted(kept);
  return { values: { kept, candidates, centreFound: clipper.centreFound, tint: Array.from(clipper.centre), node: clipper.lastNodePath, positions, colours, sources }, geometry };
}

/** The clipper's privates the watch reads: its candidates (`markClip.ts` layout: 3 x (x y z u v r g b a d) ...) and the clip to the square. */
interface ClipperInside { candidates: Float64Array; clipToSquare(b: number): number }
/**
 * PROVENANCE AT THE ACCEPTANCE (Codex on b3adb5f862, 4b7f6c874e). In `MarkClipper.build` (`markClip.ts:479-488`) the
 * acceptance itself is INLINE (`kept++`); the one call made with the candidate in hand just before it is
 * `this.clipToSquare(b)` (`:485`), made only from that loop, once for each of the chosen node's candidates in order. That
 * call is wrapped on the clipper INSTANCE for this one clip (an own property shadowing the class's; deleted after): each
 * call records the candidate's source triangle (its three world corners, read at the call) and the corner count it
 * returned. The accepted candidates are then exactly the first `kept` calls that returned 3 or more: after such a return
 * the loop either accepts it or (the room full) breaks and makes no further call, so no reconstruction of the node or the
 * room is needed. (The one-line hook that would record it inside the acceptance -- a dev-only `this.onAccept?.(b)` after
 * `kept++` at `markClip.ts:488` -- is a `src/` change, not made.)
 */
function watchAcceptance(clipper: MarkClipper): { restore: () => void; accepted: (kept: number) => number[][] | null } {
  const k = clipper as unknown as ClipperInside;
  const tried: { corners: number[]; count: number }[] = [];
  const own = Object.prototype.hasOwnProperty.call(k, 'clipToSquare');
  const original = k.clipToSquare;
  k.clipToSquare = function (this: ClipperInside, b: number): number {
    const c = this.candidates;
    const corners = [c[b]!, c[b + 1]!, c[b + 2]!, c[b + 10]!, c[b + 11]!, c[b + 12]!, c[b + 20]!, c[b + 21]!, c[b + 22]!];
    const count = original.call(this, b);
    tried.push({ corners, count });
    return count;
  };
  return {
    restore: () => { if (own) k.clipToSquare = original; else delete (k as unknown as { clipToSquare?: unknown }).clipToSquare; },
    accepted: (kept) => {
      const out = tried.filter((t) => t.count >= 3).slice(0, kept).map((t) => t.corners);
      return out.length === kept ? out : null;
    },
  };
}
/** The kept triangles as a multiset (each corner rounded to 1e-4), order aside. */
const keptSet = (v: MarkValues): string => {
  const tris: string[] = [];
  for (let i = 0; i + 8 < v.positions.length; i += 9) tris.push(v.positions.slice(i, i + 9).map((x) => x.toFixed(4)).join(','));
  return tris.sort().join('|');
};

function lightOf(blend: LightBlend, reach: number): ZAnimLight {
  return { flags: 0x10 | 0x40 | 0x80, node: null, atContext: false, offset: [0, 0, 0], rgb: [255, 200, 120], opacity: 96, blend: BLEND_OF[blend],
    ranges: [[0, 0, reach]], duration: 10 } as unknown as ZAnimLight;
}

/** A camera framing `box` from the entry views' first side, in the whole map. */
function cameraOnBox(b: Bench, box: Box3): PerspectiveCamera {
  const centre = box.getCenter(new Vector3());
  const r = Math.max(box.getSize(new Vector3()).length() / 2, 0.5);
  const dist = (r / Math.sin((FOV * Math.PI) / 360)) * 1.05;
  const yaw = ENTRY_SIDES[0]!;
  const dir = new Vector3(Math.cos(ENTRY_ELEVATION) * Math.sin(yaw), Math.sin(ENTRY_ELEVATION), Math.cos(ENTRY_ELEVATION) * Math.cos(yaw));
  const eye = centre.clone().addScaledVector(dir, dist);
  return cameraOf(b, { id: 'box', kind: 'entry', eye: v3(eye), target: v3(centre), near: Math.max(0.01, Math.min(b.near, (dist - r) * 0.5)), prop: null });
}
/** A camera looking down `n` onto `point` from `dist` (a surface seen face-on). */
function cameraOnto(b: Bench, point: Vector3, n: Vector3, dist: number): PerspectiveCamera {
  const eye = point.clone().addScaledVector(n, dist).add(new Vector3(0.013, 0.017, 0.011).multiplyScalar(dist));   // off the axis: lookAt's up stays defined
  return cameraOf(b, { id: 'onto', kind: 'entry', eye: v3(eye), target: v3(point), near: Math.max(0.01, Math.min(b.near, dist * 0.25)), prop: null });
}

/** What one arm gives for each item: frames (majorities) and, for a mark, its values. */
interface ItemOut { frames: Uint8Array[]; marks: MarkValues | null; checks?: Record<string, unknown> }
interface Item { id: string; arm: 'move' | 'both' | 'mark'; run: RunPick; detail: Record<string, unknown>; exec: (a: Arm, lights: Lights) => ItemOut }

/** The moving light: begun at A, five frames as its `where` steps along the path (the frame set once, the light updated at 1/60 s a step). */
function moveItem(b: Bench, pick: MovePick, blend: LightBlend, view: { camera: PerspectiveCamera; bPixels: number; side: number } | null): Item {
  const box = new Box3().union(pick.a.box).union(pick.b.box);    // the pair the light starts at and moves to
  const camera = view?.camera ?? cameraOnBox(b, box);              // from B's lit side (`moveView`), else the first side
  const steps = [0, 0.25, 0.5, 0.75, 1].map((t) => along(pick.path, t));
  return {
    id: `move ${blend}`, arm: 'move', run: pick.run,
    detail: { blend, reach: pick.reach, steps: steps.map(round3), packets: [pick.a.part, pick.b.part], bPixels: view?.bPixels ?? null, side: view?.side ?? null },
    exec: (a, lights) => {
      a.view.frame(camera, 0);
      const cur = steps[0]!.clone();
      lights.begin(lightOf(blend, pick.reach), v3(cur), () => true, () => v3(cur));
      const frames: Uint8Array[] = [];
      // DRAWS: packet A's own overlay of this blend (the receiver the light admitted), by object, counted in each read.
      const drawn: { step: number; draws: OverlayDraws | null }[] = [];
      const a0 = pick.a.part;
      try {
        steps.forEach((at, step) => {
          cur.copy(at);
          lights.update(1 / 60);                                   // `step` moves the light to `where` (dt > 0)
          const { shot, draws } = shootCountingOverlays(b, a, lights, camera, pick.run.prop, [a0]);
          frames.push(shot.pixels);
          drawn.push({ step, draws: draws.find((d) => d.blend === blend) ?? null });
        });
      } finally { lights.clear(); }
      return { frames, marks: null, checks: { packet: a0, drawn, perRead: DRAWS_PER_READ, firstDrew: drawn[0]?.draws?.exact === true,
        run: builtRunOf(b, a, pick.run.prop, [pick.a.part, pick.b.part]) } };
    },
  };
}

/**
 * Both blends live at once: the additive and the lerped light at one place a unit off the surface, over a TRUE coplanar
 * pair (`coplanar`) or, where the map has none, the nearest case (the layer-gap pick, said). Each arm's checks say, for
 * each of the two packets, whether its additive and its lerped overlay are drawn (`overlaysOn`).
 */
function bothItem(b: Bench, pick: { run: RunPick; a: number; b: number; point: Vector3; normal: Vector3 }, coplanar: boolean, note: Record<string, unknown>): Item {
  const reach = 4;
  const at = pick.point.clone().addScaledVector(pick.normal, 1);
  const camera = cameraOnto(b, pick.point, pick.normal, 12);
  return {
    id: 'both', arm: 'both', run: pick.run, detail: { at: round3(at), reach, point: round3(pick.point), normal: round3(pick.normal), coplanar, ...note, packets: [pick.a, pick.b] },
    exec: (a, lights) => {
      a.view.frame(camera, 0);
      lights.begin(lightOf('add', reach), v3(at), () => true);
      lights.begin(lightOf('mix', reach), v3(at), () => true);
      try {
        lights.update(1 / 60);
        const reached = overlaysOn(b, a, pick.run.prop, [pick.a, pick.b]);
        // DRAWS: each packet's own additive and lerped overlay, by object, counted in each read of the compared frame.
        const { shot, draws: drawn } = shootCountingOverlays(b, a, lights, camera, pick.run.prop, [pick.a, pick.b]);
        const value = shot.pixels;
        const all = drawn.length === 4 && drawn.every((d) => d.exact);
        // DEPTH TIE: on the OFF arm (each packet its own mesh), the packets' depths compared to the bit at covered pixels.
        const tie = a.on ? null : depthTie(b, a, camera, pick.run.prop, pick.a, pick.b);
        return { frames: [value], marks: null, checks: { reached, drawn, perRead: DRAWS_PER_READ, all, tie, tieMin: TIE_PIXELS_MIN,
          run: builtRunOf(b, a, pick.run.prop, [pick.a, pick.b]) } };
      } finally { lights.clear(); }
    },
  };
}

/** A source corner matches a packet triangle's corner within this, per coordinate (the two world transforms round apart). */
const SOURCE_MATCH = 1e-4;
/**
 * The draws the marks' clip reads, as `../src/markClip` `isClipDraw` and `clip`'s walk choose them (restated: the clipper
 * exports neither): a mesh with a `color` attribute, shown up its chain, not a pass on its base's geometry, not a flare,
 * not an effect light's overlay, not a merged run's camera draw (`PROP_RUN_DRAW`).
 */
function clipDraws(a: Arm): Mesh[] {
  const out: Mesh[] = [];
  a.view.group.traverse((o) => {
    if (!isMesh(o) || !o.geometry.getAttribute('color') || !shownUp(o)) return;
    const parent = o.parent;
    if (parent && isMesh(parent) && parent.geometry === o.geometry) return;
    if (o.name.endsWith('(flare)') || o.userData['effectLightPass'] === true || o.userData[PROP_RUN_DRAW] === true) return;
    out.push(o);
  });
  return out;
}
/**
 * Whether draw `m` holds a triangle with `s`'s three world corners, in index order: its corners computed as the clipper
 * computes a candidate's (`markClip.ts` `test`: each placement's world matrix times the local corner, per instance for an
 * instanced draw), within `SOURCE_MATCH`.
 */
function drawHolds(m: Mesh, s: number[]): boolean {
  const g = m.geometry, p = g.getAttribute('position'), index = g.getIndex();
  if (!p) return false;
  const count = Math.floor((index ? index.count : p.count) / 3);
  const inst = m as unknown as { isInstancedMesh?: boolean; count: number; getMatrixAt(i: number, out: Matrix4): void };
  const placements = inst.isInstancedMesh ? inst.count : 1;
  const w = new Matrix4(), at = new Matrix4();
  for (let n = 0; n < placements; n++) {
    if (inst.isInstancedMesh) { inst.getMatrixAt(n, at); w.multiplyMatrices(m.matrixWorld, at); } else w.copy(m.matrixWorld);
    const e = w.elements;
    for (let t = 0; t < count; t++) {
      let all = true;
      for (let k = 0; k < 3 && all; k++) {
        const v = index ? index.getX(t * 3 + k) : t * 3 + k;
        const lx = p.getX(v), ly = p.getY(v), lz = p.getZ(v);
        const x = e[0]! * lx + e[4]! * ly + e[8]! * lz + e[12]!, y = e[1]! * lx + e[5]! * ly + e[9]! * lz + e[13]!, z = e[2]! * lx + e[6]! * ly + e[10]! * lz + e[14]!;
        all = Math.abs(x - s[k * 3]!) <= SOURCE_MATCH && Math.abs(y - s[k * 3 + 1]!) <= SOURCE_MATCH && Math.abs(z - s[k * 3 + 2]!) <= SOURCE_MATCH;
      }
      if (all) return true;
    }
  }
  return false;
}
/**
 * The kept triangles each packet of the WHOLE RUN gave, by PROVENANCE (Codex on b3adb5f862, 4b7f6c874e, 849928a93c). The
 * clipper's candidate carries no mesh (only its corners and its node id), so each accepted SOURCE triangle
 * (`MarkValues.sources`, recorded at the acceptance) is matched against EVERY draw the clip reads in this arm
 * (`clipDraws`: the whole world's, not only the run's packets). Held by exactly one draw: that draw's -- a packet of the
 * run when the draw is its receiver (OFF: the packet's mesh; ON: its member). Held by more than one draw: AMBIGUOUS,
 * counted for none (`ties`). Held by one draw that is no packet of the run: `elsewhere`. Null where provenance was not recorded.
 */
function keptByPacket(b: Bench, a: Arm, v: MarkValues, run: RunPick): { packet: number; kept: number | null; ties: number; elsewhere: number }[] {
  if (!v.sources) return run.places.map((p) => ({ packet: p.part, kept: null, ties: 0, elsewhere: 0 }));
  a.view.group.updateMatrixWorld(true);
  const receivers = run.places.map((p) => receiverOf(b, a, run.prop, p.part));
  const draws = clipDraws(a);
  const boxes = new Map<Mesh, Box3>();
  const boxOf = (m: Mesh): Box3 => { let x = boxes.get(m); if (!x) { x = new Box3().setFromObject(m).expandByScalar(SOURCE_MATCH * 10); boxes.set(m, x); } return x; };
  const counts = run.places.map(() => 0);
  let ties = 0, elsewhere = 0;
  for (const s of v.sources) {
    const sBox = new Box3().setFromPoints([new Vector3(s[0]!, s[1]!, s[2]!), new Vector3(s[3]!, s[4]!, s[5]!), new Vector3(s[6]!, s[7]!, s[8]!)]);
    const owners = draws.filter((m) => boxOf(m).intersectsBox(sBox) && drawHolds(m, s));
    if (owners.length > 1) { ties++; continue; }
    const at = owners.length === 1 ? receivers.indexOf(owners[0]!) : -1;
    if (at < 0) { elsewhere++; continue; }
    counts[at]!++;
  }
  return run.places.map((p, i) => ({ packet: p.part, kept: counts[i]!, ties, elsewhere }));
}

/** A mark clipped at the seam, drawn in vertex colour after the walk's decals' place (`WALK_DECAL_RENDER_ORDER`), one frame. */
function markItem(b: Bench, seam: string, run: RunPick, packets: [number, number], point: Vector3, n: Vector3, kind: MarkKind, exact: boolean): Item {
  const side = kind === 'bullet' ? BULLET_SIDE : GRENADE_BLAST['STONE']![1];
  const camera = cameraOnto(b, point, n, side * 2 + 4);
  return {
    id: `mark ${seam} ${kind}`, arm: 'mark', run, detail: { seam, kind, point: round3(point), normal: round3(n), packets, exact },
    exec: (a) => {
      const { values, geometry } = clipMark(a, kind, point, n);
      const byPacket = keptByPacket(b, a, values, run);
      const builtRun = builtRunOf(b, a, run.prop, packets);
      const material = new MeshBasicMaterial({ vertexColors: true, fog: false, depthWrite: false });
      const mesh = new Mesh(geometry, material);
      mesh.renderOrder = WALK_DECAL_RENDER_ORDER;
      a.scene.add(mesh);
      try {
        a.view.frame(camera, 0);
        return { frames: [shoot(b, a, camera, true).pixels], marks: values, checks: { byPacket, run: builtRun } };
      } finally {
        a.scene.remove(mesh);
        geometry.dispose();
        material.dispose();
      }
    },
  };
}

export interface ReaderRow {
  map: string; id: string; arm: 'move' | 'both' | 'mark'; step: number;
  prop: number; model: string; packets: [number, number]; detail: Record<string, unknown>;
  /** OFF AGAIN vs OFF, ON vs OFF (pixels), and ON's beyond the control (ON differs where OFF AGAIN does not). */
  offOff: number; onOff: number; beyond: number;
  /**
   * ON with the fault of a006c208b7 injected into the item's own run alone, against ON's own clean frame, beyond the control
   * (C99's finding 2, `./worldMergeFault`); null where the arm has no red check or its pair is no built ON run.
   */
  fault: number | null;
  /** Each arm's own checks (both blends: which packets' additive and lerped overlays were drawn; a mark: kept by packet). */
  checks: { off: Record<string, unknown> | null; on: Record<string, unknown> | null };
}
export interface MarkRow {
  map: string; id: string; seam: string; kind: MarkKind; point: Rgb; packets: [number, number];
  off: Omit<MarkValues, 'positions' | 'colours' | 'sources'>; on: Omit<MarkValues, 'positions' | 'colours' | 'sources'>;
  /** ON's kept triangles and their colours equal OFF's, in order; the kept multiset equal. */
  same: boolean; sameSet: boolean;
  /** With the fault injected (the dense seam's bullet only): its kept triangles equal OFF's, in order and as a set. */
  faultSame: boolean | null; faultSameSet: boolean | null;
  /** The kept triangles each packet of the seam gave, OFF and ON (`keptByPacket`). */
  /** The whole run's packets (`keptByPacket`): the seam's two are `packets`. */
  byPacketOff: { packet: number; kept: number | null; ties: number; elsewhere: number }[];
  byPacketOn: { packet: number; kept: number | null; ties: number; elsewhere: number }[];
}
export interface ReaderPixel { map: string; id: string; step: number; x: number; y: number; off: Rgb; on: Rgb; prop: number; packets: [number, number] }
export interface ReadersResult { map: string; backend: string; picks: Record<string, unknown>[]; rows: ReaderRow[]; marks: MarkRow[]; pixels: ReaderPixel[]; extents: ExtentRow[] }

const omitArrays = (v: MarkValues): Omit<MarkValues, 'positions' | 'colours' | 'sources'> => ({ kept: v.kept, candidates: v.candidates, centreFound: v.centreFound, tint: v.tint, node: v.node });
const sameValues = (x: MarkValues, y: MarkValues): boolean =>
  x.kept === y.kept && x.positions.length === y.positions.length && x.positions.every((v, i) => v === y.positions[i]) && x.colours.every((v, i) => v === y.colours[i]);

/**
 * The three readers' arms on one map: picks made from the map's data by the arm's own rule (printed), the dense seam
 * chosen in OFF by the clip's candidates; OFF, OFF AGAIN and ON (fresh worlds, at most two alive), every item's frames
 * the majority of five reads; then the red check on ON with the fault injected.
 */
export async function compareWorldMergeReaders(name: string): Promise<ReadersResult | Skipped> {
  const opened = await openBench(name);
  if ('skipped' in opened) return opened;
  const b = opened;
  const fx = await import('../src/effectLights');
  try {
    const texture = await lightTextureOf(b);
    // Codex on 849928a93c: a pick is made only on a run the builder actually BUILT -- the predicted runs (`mergedRunsOf`,
    // the arm's rule) kept only where a probe ON world holds a `PROP_RUN_DRAW` mesh of that entry over exactly those
    // packets (`mergePropRun` can refuse a predicted run, drawing its packets apart); each item checks it again in ON.
    const predicted = mergedRunsOf(b.map);
    const built = new Set<string>();
    const probe = await armWorld(b, true);
    try {
      for (const [o, l] of labelsOf(b.map, probe)) if (o.userData[PROP_RUN_DRAW] === true && l.prop !== null && l.packets) built.add(`${l.prop}:${l.packets[0]}:${l.packets[1]}`);
    } finally { disposeArm(probe); }
    // Not an alternate entry (the first RTX run, MP52's coplanar pair: an alternate entry is off at rest, never admitted as
    // a receiver, so its overlays are never paired nor drawn -- `perRead` all 0).
    const runs = predicted.filter((r) => built.has(`${r.prop}:${r.first}:${r.end}`) && !b.map.props[r.prop]!.alternate);
    const moves = pickMoves(runs);
    let move: MovePick | null = moves[0] ?? null;
    const plane = pickPlane(runs), coplanar = pickCoplanar(runs), seams = seamsOf(runs);
    const picks: Record<string, unknown>[] = [{ pick: 'runs', count: runs.length, predicted: predicted.length, refusedByBuilder: predicted.length - runs.length,
      packets: runs.reduce((n, r) => n + r.places.length, 0), lightTexture: texture.name }];
    picks.push(plane
      ? { pick: 'plane', prop: plane.run.prop, model: plane.run.model, packets: [plane.a, plane.b], point: round3(plane.point), normal: round3(plane.normal),
        gap: plane.gap, exact: plane.exact, tested: plane.tested, note: plane.exact ? 'two packets on one plane, overlapping' : 'NO coplanar overlap on this map: the nearest case (the least plane gap)' }
      : { pick: 'plane', none: 'no two packets of a run facing one way with a centroid inside the other' });
    picks.push(coplanar
      ? { pick: 'coplanar', prop: coplanar.run.prop, model: coplanar.run.model, packets: [coplanar.a, coplanar.b], point: round3(coplanar.point),
        normal: round3(coplanar.normal), area: coplanar.area, tested: coplanar.tested, tolerance: { normal: COPLANAR_NORMAL, offset: COPLANAR_OFFSET, areaFloor: OVERLAP_AREA_FLOOR } }
      : { pick: 'coplanar', none: `no two packets of a run tie in depth over an overlap above ${OVERLAP_AREA_FLOOR} (normals within ${COPLANAR_NORMAL}, planes within ${COPLANAR_OFFSET}): both blends run on the nearest case` });

    const off = await armWorld(b, false);
    const items: Item[] = [];
    const offOut = new Map<string, ItemOut>();
    try {
      // The moving light's pair: of the ranked pairs (`pickMoves`, the largest clearance first), the first whose packet B,
      // drawn alone in OFF, shows at least `B_PIXELS_MIN` from its best side (`moveView`); else the one showing the most.
      let view: ReturnType<typeof moveView> = null, tried = 0;
      for (const m of moves) {
        tried++;
        const v = moveView(b, off, m);
        if (v && (!view || v.bPixels > view.bPixels)) { view = v; move = m; }
        if (view && view.bPixels >= B_PIXELS_MIN) break;
      }
      picks.push(move
        ? { pick: 'move', prop: move.run.prop, model: move.run.model, run: [move.run.first, move.run.end], packets: [move.a.part, move.b.part],
          reach: move.reach, clearance: move.gaps[0], start: round3(move.path[0]!), intoA: move.graze.intoA, clearOfB: move.graze.clear[0],
          a: { centre: round3(move.a.sphere.center), radius: move.a.sphere.radius }, b: { centre: round3(move.b.sphere.center), radius: move.b.sphere.radius },
          floor: MOVE_REACH_FLOOR, most: MOVE_REACH_MOST, bPixels: view?.bPixels ?? null, side: view?.side ?? null, tried, of: moves.length }
        : { pick: 'move', none: `no ordered pair of a run's packets whose clearance gives a reach of at least ${MOVE_REACH_FLOOR}` });
      // Each MARK's own seam (Codex on 4b7f6c874e): the seams tried in order of the bullet clip's candidates in OFF (the
      // densest first); for each kind the first where OFF keeps, by provenance, a triangle of EACH of the seam's two packets
      // (the bullet's dense seam also over 32 candidates); none such: the first in that order, run and said.
      const seamValues = (kind: MarkKind, s: SeamPick): MarkValues => { const { values, geometry } = clipMark(off, kind, s.point, s.normal); geometry.dispose(); return values; };
      const keepsBoth = (v: MarkValues, s: SeamPick): boolean => {
        const by = keptByPacket(b, off, v, s.run);
        return [s.a, s.b].every((p) => (by.find((x) => x.packet === p)?.kept ?? 0) > 0);
      };
      const byDensity = seams.map((s) => ({ s, bullet: seamValues('bullet', s) })).sort((x, y) => y.bullet.candidates - x.bullet.candidates);
      const chosen = (kind: MarkKind, list: readonly { s: SeamPick; bullet?: MarkValues }[], over32: boolean): { s: SeamPick; both: boolean; tried: number } | null => {
        let tried = 0;
        for (const c of list) {
          tried++;
          const v = kind === 'bullet' && c.bullet ? c.bullet : seamValues(kind, c.s);
          if ((!over32 || v.candidates > MARK_CLIP_MAX_TRIANGLES_READING) && keepsBoth(v, c.s)) return { s: c.s, both: true, tried };
        }
        return list[0] ? { s: list[0].s, both: false, tried } : null;
      };
      const layerGaps = pickLayerGaps(runs).map((s) => ({ s }));
      const marksChosen: { seam: string; kind: MarkKind; pick: { s: SeamPick; both: boolean; tried: number } | null; exact: boolean }[] = [
        { seam: 'dense', kind: 'bullet', pick: chosen('bullet', byDensity, true), exact: true },
        { seam: 'dense', kind: 'scorch', pick: chosen('scorch', byDensity, false), exact: true },
        ...(['bullet', 'scorch'] as const).map((kind) => {
          const p = chosen(kind, layerGaps, false);
          return p ? { seam: 'layer gap', kind, pick: p, exact: true }
            : { seam: 'layer gap', kind, pick: plane ? { s: plane as SeamPick, both: false, tried: 0 } : null, exact: false };
        }),
      ];
      for (const m of marksChosen) {
        picks.push(m.pick
          ? { pick: `${m.seam} seam ${m.kind}`, prop: m.pick.s.run.prop, model: m.pick.s.run.model, packets: [m.pick.s.a, m.pick.s.b], point: round3(m.pick.s.point),
            keepsBoth: m.pick.both, tried: m.pick.tried, exact: m.exact, of: m.seam === 'dense' ? byDensity.length : layerGaps.length,
            candidatesOff: m.seam === 'dense' ? byDensity.find((c) => c.s === m.pick!.s)?.bullet.candidates ?? null : null,
            // The disc's figures (`WORLD-READERS-DISC-MAX`): the most bullet candidates of any built seam; the seam's gap.
            densest: byDensity[0]?.bullet.candidates ?? null, gap: (m.pick.s as SeamPick & { gap?: number }).gap ?? null }
          : { pick: `${m.seam} seam ${m.kind}`, none: m.seam === 'dense' ? 'no two packets of a run touching' : 'no layer-gap pair and no nearest case' });
      }
      if (move) for (const blend of LIGHT_BLENDS) items.push(moveItem(b, move, blend, view));
      if (coplanar) items.push(bothItem(b, coplanar, true, { area: coplanar.area }));
      else if (plane) items.push(bothItem(b, plane, false, { gap: plane.gap, note: 'the nearest case: no true coplanar overlap' }));
      for (const m of marksChosen) {
        if (m.pick) items.push(markItem(b, m.seam, m.pick.s.run, [m.pick.s.a, m.pick.s.b], m.pick.s.point, m.pick.s.normal, m.kind, m.exact));
      }
      const lights = lightsOf(fx, off, texture);
      for (const it of items) offOut.set(it.id, it.exec(off, lights));
    } finally {
      disposeArm(off);
    }
    const rows: ReaderRow[] = [], marks: MarkRow[] = [], pixels: ReaderPixel[] = [];
    const again = await armWorld(b, false);
    try {
      const lightsAgain = lightsOf(fx, again, texture);
      const againOut = new Map(items.map((it) => [it.id, it.exec(again, lightsAgain)] as const));
      const on = await armWorld(b, true);
      try {
        const lightsOn = lightsOf(fx, on, texture);
        for (const it of items) {
          const x = offOut.get(it.id)!, y = againOut.get(it.id)!, z = it.exec(on, lightsOn);
          // The red check: the moving light, and the dense seam's bullet mark, again with the fault injected -- into the item's
          // OWN run alone (C99's finding 2), the built run holding its pair (`builtRunObjectOf`); none such, no fault (null).
          const red = it.arm === 'move' || it.id === 'mark dense bullet';
          const packets: [number, number] = (it.detail['packets'] as [number, number] | undefined) ?? [it.run.first, it.run.end];
          const own = red ? builtRunObjectOf(b, on, it.run.prop, packets) : null;
          let f: ItemOut | null = null;
          if (own) { const undo = offerRunDraw(on.view.group, (r) => r === own); try { f = it.exec(on, lightsOn); } finally { undo(); } }
          z.frames.forEach((zf, step) => {
            const xf = x.frames[step]!, yf = y.frames[step]!;
            // The control (OFF AGAIN against OFF), ON against OFF and beyond the control, and the fault's own pixels: its
            // frame against ON's clean one beyond the same control (`./worldMergeFault` `stepCounts`).
            const c = stepCounts({ off: xf, offAgain: yf, on: zf, faulted: f ? f.frames[step]! : null }, W * H);
            for (const px of c.beyond.slice(0, LISTED)) pixels.push({ map: b.name, id: it.id, step, x: px % W, y: Math.floor(px / W), off: rgbAt(xf, px), on: rgbAt(zf, px), prop: it.run.prop, packets });
            rows.push({ map: b.name, id: it.id, arm: it.arm, step, prop: it.run.prop, model: it.run.model, packets, detail: it.detail,
              offOff: c.offOff, onOff: c.onOff, beyond: c.beyond.length, fault: c.fault, checks: { off: x.checks ?? null, on: z.checks ?? null } });
          });
          if (it.arm === 'mark' && x.marks && z.marks) {
            const d = it.detail as { seam: string; kind: MarkKind; point: Rgb };
            marks.push({ map: b.name, id: it.id, seam: d.seam, kind: d.kind, point: d.point, packets,
              off: omitArrays(x.marks), on: omitArrays(z.marks), same: sameValues(x.marks, z.marks), sameSet: keptSet(x.marks) === keptSet(z.marks),
              faultSame: f?.marks ? sameValues(x.marks, f.marks) : null, faultSameSet: f?.marks ? keptSet(x.marks) === keptSet(f.marks) : null,
              byPacketOff: (x.checks?.['byPacket'] as MarkRow['byPacketOff'] | undefined) ?? [], byPacketOn: (z.checks?.['byPacket'] as MarkRow['byPacketOn'] | undefined) ?? [] });
          }
        }
      } finally {
        disposeArm(on);
      }
    } finally {
      disposeArm(again);
    }
    return { map: b.name, backend: b.app.backend, picks, rows, marks, pixels, extents: b.extents };
  } finally {
    closeBench(b);
  }
}
