import { Box3, PerspectiveCamera, Scene, Sphere, Vector3, type BufferAttribute, type Material, type Mesh, type Object3D } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { float, uniform, vec4 } from 'three/tsl';
import { HttpAssetSource } from '@s2u/archive';
import { lodOpacity, type LodBand } from '@s2u/scene';
import { loadMap, type LoadedMap } from '../src/loadMap';
import { buildWorld, type WorldView } from '../src/world';
import { createRenderer, type ViewerRenderer } from '../src/renderer';
import { LOD_POOL_RULES, groupLodPool, lodPoolOn, setLodPool, type LodPoolDraw, type LodPoolRule } from '../src/lodPool';
import { LOD_POOL_DRAW, LOD_POOLED } from '../src/drawAlone';
import { majorityFrame } from '../src/frameDiff';

/**
 * XBOX-PERF piece 2, T8 -- the level-of-detail pool's pixel instrument (product track: a test instrument, a browser
 * adaptation with no original; it changes nothing the page does). Frostfire (`RUN/MP2.ZDB`) loaded in the page from the
 * served tree and built three times, a FRESH `buildWorld(map)` an arm, one world alive at a time:
 *   ON    the pool's switch on (`../src/lodPool` `setLodPool(true)` around the build; `startLodPool?.()` after the
 *         reveal where the world has it) -- also the SURVEY: the poses are computed from its census;
 *   OFF   the switch off: today's picture;
 *   OFF2  the switch off again, a second fresh world: THE CONTROL (a pixel OFF and OFF2 disagree on is not judged; a
 *         pose whose control differs at all is not usable, and the spec says so).
 * The switch is put back after each build. Every world is revealed whole (`revealWorld`, `revealProps`) and its frame
 * driven as the page drives it -- `frame(camera, 0, { magnification: 1, farExtra: 0 })` a few times at each eye, dt 0 so
 * no clock steps -- so the pool admits its resting members (`makeLodPool` `sync`, run at the end of `frame`).
 *
 * Each pose: a priming render, then five renders read back, their per-channel majority the frame (`../src/frameDiff`
 * `majorityFrame`; `e2e/zz-frame-identity.spec.ts`'s header: the GPU's race on a box); then an ID PASS -- every mesh of
 * the world drawn in one flat colour of its own (its alpha test kept, so a cut-out keeps its edge), what does not write
 * depth not drawn -- which names the mesh under each pixel. Drawn through the page's renderer (`createRenderer`,
 * `?renderer=xbox`: WebGL2, antialiasing off; the native presentation) at 480 x 270 into the canvas, read with
 * `readPixels` (rows bottom-up: `y` 0 is the bottom row).
 *
 * The classes of a pixel where ON differs from OFF and the control does not: `outline` when, in either arm's id image,
 * one of its 8 neighbours belongs to another mesh (or to none); `inside` otherwise; `pooled` when ON's mesh there is a
 * pool's draw (`userData.lodPoolDraw`, `../src/drawAlone`; at a head where the pool does not flag its draw yet, the
 * world's group's mesh named `lod pool ...`), or OFF's mesh there is a census draw the ON arm pools at that pose (the
 * census's indices are the build's order, the same in every fresh world of one map).
 *
 * The poses, from the ON world's census (`WorldView.lodPoolStats`) and the built pools, not by eye (plan section 4):
 *   P1        close and grazing: the eye 15 units from the end member of the largest pool whose members' band is on its
 *             plateau at 15 units, looking along the row (the members' principal axis on the ground);
 *   P2        mid: 150 units back (farther if the pool would not fit the view) from the largest pool on its plateau at 150,
 *             the whole pool framed; THE RED CHECK is drawn here;
 *   P3-*      the band's edge: three eyes on one line through one member's anchor (its node's origin,
 *             `LOD_BAND_ANCHOR_READING`), on the plateau, mid-ramp (halfway in range squared, `@s2u/scene` `lodOpacity`)
 *             and beyond the ramp;
 *   P5-base   overlap: the member standing lowest, framed close against the ground under it;
 *   P5-joint  overlap: the two members nearest each other, their joint framed close;
 *   P6        an effect light (`../src/effectLights` `EffectLights`, placed as `heldMergeScene.ts` places one: a
 *             static range, additive) within reach of P1's members, from P1's eye: a pooled pixel must be no brighter
 *             ON than OFF.
 * P4 (the own shadow), P7 (a pass-bearing part) and P8 (a map change) are not posed here (the plan's bench ask).
 *
 * THE RED CHECK: in the ON world at P2, a copy of the pool's geometry with one pooled member's vertices moved by one unit
 * up (the layout read back from the census and checked against the copy's first vertex), drawn in the pool's stead,
 * against ON -- it must differ, or the comparison could not see a wrong matrix.
 */

const W = 480, H = 270;
const PIXELS = W * H;
const READS = 5;
const SETTLE = 4;
const FOV = 49;                                    // `../src/camera.ts`' FOV: an adaptation, the same in every arm
const RENDER_VIEW = { magnification: 1, farExtra: 0 };
const UP = new Vector3(0, 1, 0);
/** The pixels listed in a pose's `POOL-PIX-AT` line (every pixel is classed; only these many are printed). */
const AT_LISTED = 200;

export type Arm = 'ON' | 'OFF' | 'OFF2';
/** The pool's rule the ON arm builds with (`../src/lodPool` `setLodPool`). */
export type PoolRule = 'partBare' | 'gapless';
type Vec = [number, number, number];
type Target = 'pooled' | 'unpooled' | 'hidden';

export interface Pose {
  name: string;
  eye: Vec;
  look: Vec;
  /** The census index the pose is built round (P1's end member, P3's member, ...), or -1. */
  target: number;
  /** What the target must be in the ON arm (null: not judged). */
  expectTarget: Target | null;
  /** Whether the ON arm must pool something at this pose. */
  expectPooled: boolean;
  /** The target's band opacity at the eye (`lodOpacity`, range to its anchor), and that range. */
  opacity: number;
  range: number;
  light: { at: Vec; reach: number } | null;
  note: string;
}

interface Bench { map: LoadedMap; app: ViewerRenderer; gl: WebGL2RenderingContext; canvas: HTMLCanvasElement }

async function openBench(): Promise<Bench> {
  const map = await loadMap(new HttpAssetSource('/maps'), 'RUN/MP2.ZDB');
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const app = await createRenderer(canvas);
  app.setPresentation('native');
  app.resize(W, H); app.setPixelRatio(1); app.setClearColor([0, 0, 0]);
  const gl = canvas.getContext('webgl2');
  if (!gl) throw new Error('lodPoolDiscScene: no WebGL2 context (open the page with ?renderer=xbox)');
  return { map, app, gl, canvas };
}

/** The page's renderer string (the unmasked one where the browser gives it): printed so a run names its GPU. */
function rendererOf(gl: WebGL2RenderingContext): string {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

function closeBench(b: Bench): void {
  b.app.renderer.dispose();
  b.canvas.remove();
}

const isMesh = (o: Object3D): o is Mesh => (o as { isMesh?: boolean }).isMesh === true;
const isRenderable = (o: Object3D): boolean => {
  const r = o as { isMesh?: boolean; isLine?: boolean; isPoints?: boolean; isSprite?: boolean };
  return r.isMesh === true || r.isLine === true || r.isPoints === true || r.isSprite === true;
};
/** The pool's draw: flagged by the pool (`LOD_POOL_DRAW`), or, before the pool flags it, the group's `lod pool ...` mesh. */
const isPoolDraw = (o: Object3D, group: Object3D): boolean =>
  isMesh(o) && (o.userData[LOD_POOL_DRAW] === true || (o.parent === group && o.name.startsWith('lod pool ')));
/** A member the pool draws now: taken off the camera's layers (`makeLodPool` `sync`), or flagged (`LOD_POOLED`). */
const isPooled = (m: Object3D): boolean => m.layers.mask === 0 || m.userData[LOD_POOLED] === true;
const shownChain = (o: Object3D): boolean => { for (let p: Object3D | null = o; p; p = p.parent) if (!p.visible) return false; return true; };

/** One arm's world, shown in its own scene, revealed whole; the switch set for the build alone. */
interface ArmWorld {
  arm: Arm; view: WorldView; scene: Scene; camera: PerspectiveCamera;
  draws: readonly LodPoolDraw[]; censusOf: Map<Object3D, number>;
  /** Mesh ids for the id pass: `infos[id]`, id 0 none; `colourOf` the id's flat colour. */
  infos: MeshInfo[]; colourOf: WeakMap<Object3D, Vector3>;
}
export interface MeshInfo { id: number; name: string; census: number; pool: boolean }

function armWorld(b: Bench, arm: Arm, rule: PoolRule = 'partBare'): ArmWorld {
  const was = lodPoolOn();
  // The ON arm's rule: `partBare` (today's, baked) or `gapless` (the exact pool: a member's own matrix in the shader).
  setLodPool(arm === 'ON' ? (rule === 'gapless' ? 'gapless' : true) : false);
  const view = ((): WorldView => { try { return buildWorld(b.map); } finally { setLodPool(was); } })();
  const scene = new Scene();
  scene.add(view.group);
  for (const task of view.revealWorld) task();
  for (const task of view.revealProps) task();
  // T5 (a later head): the world is told its scene is warm before anything is pooled. Absent at this head: a no-op.
  if (arm === 'ON') (view as WorldView & { startLodPool?: () => void }).startLodPool?.();
  scene.updateMatrixWorld(true);
  const box = view.box;
  const camera = new PerspectiveCamera(FOV, W / H, b.map.camera?.nearPlane ?? 4, Math.max(2000, box.min.distanceTo(box.max) * 1.6));
  const stats = view.lodPoolStats?.();
  if (!stats) throw new Error('lodPoolDiscScene: the world has no lodPoolStats (the census head is needed)');
  const draws = stats.draws;
  const censusOf = new Map<Object3D, number>(draws.map((d, i) => [d.mesh, i]));
  const infos: MeshInfo[] = [{ id: 0, name: '(none)', census: -1, pool: false }];
  const colourOf = new WeakMap<Object3D, Vector3>();
  view.group.traverse((o) => {
    if (!isMesh(o) || o.userData['effectLightPass'] === true) return;
    const id = infos.length;
    if (id >= 1 << 24) throw new Error('lodPoolDiscScene: more meshes than 24-bit ids');
    infos.push({ id, name: o.name, census: censusOf.get(o) ?? -1, pool: isPoolDraw(o, view.group) });
    colourOf.set(o, new Vector3((id & 255) / 255, ((id >> 8) & 255) / 255, ((id >> 16) & 255) / 255));
  });
  return { arm, view, scene, camera, draws, censusOf, infos, colourOf };
}

function closeArm(a: ArmWorld): void {
  a.scene.remove(a.view.group);
  a.view.dispose();
}

/** The eye and the world's frame driven at it, as the page does each frame (dt 0: no clock steps). */
function standAt(a: ArmWorld, pose: Pose): void {
  a.camera.position.set(...pose.eye);
  a.camera.up.copy(UP);
  a.camera.lookAt(new Vector3(...pose.look));
  a.camera.updateMatrixWorld(true);
  for (let i = 0; i < SETTLE; i++) a.view.frame(a.camera, 0, RENDER_VIEW);
  a.scene.updateMatrixWorld(true);
}

function readCanvas(b: Bench): Uint8Array {
  const out = new Uint8Array(PIXELS * 4);
  b.gl.readPixels(0, 0, W, H, b.gl.RGBA, b.gl.UNSIGNED_BYTE, out);
  return out;
}

function drawCalls(b: Bench): number {
  const r = b.app.renderer.info.render as unknown as { drawCalls?: number; calls?: number };
  return r.drawCalls ?? r.calls ?? 0;
}

/** A priming render, then `READS` renders read back; their majority, and the first counted render's draws. */
function majorityShot(b: Bench, a: ArmWorld): { colour: Uint8Array; draws: number } {
  b.app.render(a.scene, a.camera);
  readCanvas(b);
  const reads: Uint8Array[] = [];
  let draws = 0;
  for (let i = 0; i < READS; i++) {
    const before = drawCalls(b);
    b.app.render(a.scene, a.camera);
    if (i === 0) draws = drawCalls(b) - before;
    reads.push(readCanvas(b));
  }
  return { colour: majorityFrame(reads), draws };
}

// The id pass's materials: one a source material (its side, alpha test and depth function kept), the colour a uniform
// read off the drawn object (`onObjectUpdate`), so the programs are as many as the source materials, not the meshes.
const NONE = new Vector3(0, 0, 0);
let idUniform: ReturnType<typeof makeIdUniform> | null = null;
let currentColours: WeakMap<Object3D, Vector3> | null = null;
function makeIdUniform() {
  return uniform(new Vector3()).onObjectUpdate(({ object }) => (object && currentColours?.get(object)) || NONE);
}
const idMaterials = new Map<Material, MeshBasicNodeMaterial>();
let nothing: MeshBasicNodeMaterial | null = null;

function idMaterialFor(src: Material): MeshBasicNodeMaterial {
  let m = idMaterials.get(src);
  if (m) return m;
  idUniform ??= makeIdUniform();
  m = new MeshBasicNodeMaterial();
  const srcColour = (src as Material & { colorNode?: unknown }).colorNode;
  // A cut-out keeps its edge: the source's own colour graph's alpha, under the source's alpha test. Otherwise alpha 1.
  const alpha = src.alphaTest > 0 && srcColour ? (vec4(srcColour as never) as unknown as { a: ReturnType<typeof float> }).a : float(1);
  m.colorNode = vec4(idUniform, alpha);
  m.alphaTest = src.alphaTest;
  m.side = src.side;
  m.depthTest = src.depthTest;
  m.depthFunc = src.depthFunc;
  m.depthWrite = true;
  m.transparent = false;
  m.fog = false;
  m.name = `id pass of ${src.name || src.type}`;
  idMaterials.set(src, m);
  return m;
}

function nothingMaterial(): MeshBasicNodeMaterial {
  if (!nothing) {
    nothing = new MeshBasicNodeMaterial();
    nothing.colorWrite = false; nothing.depthWrite = false; nothing.depthTest = false;
    nothing.name = 'id pass: not drawn';
  }
  return nothing;
}

/**
 * The id image (one id a pixel, 0 none): every mesh with an id and a depth-writing material drawn in its flat colour,
 * every other mesh (a blended pass, a fade's twin, an effect overlay) drawn with no colour and no depth, every line,
 * point and sprite hidden; all put back after. Never between a `frame` and its render: `sync` reads the materials.
 */
function idShot(b: Bench, a: ArmWorld): Uint32Array {
  const swapped: [Mesh, Material | Material[]][] = [];
  const hidden: Object3D[] = [];
  a.scene.traverse((o) => {
    if (!isRenderable(o)) return;
    if (!isMesh(o)) { if (o.visible) { o.visible = false; hidden.push(o); } return; }
    const src = Array.isArray(o.material) ? o.material[0] : o.material;
    const drawsId = !!src && a.colourOf.has(o) && !Array.isArray(o.material) && src.depthWrite && o.userData['effectLightPass'] !== true;
    swapped.push([o, o.material]);
    o.material = drawsId ? idMaterialFor(src!) : nothingMaterial();
  });
  currentColours = a.colourOf;
  try {
    b.app.render(a.scene, a.camera);
    const rgba = readCanvas(b);
    const ids = new Uint32Array(PIXELS);
    for (let p = 0; p < PIXELS; p++) ids[p] = rgba[p * 4]! | (rgba[p * 4 + 1]! << 8) | (rgba[p * 4 + 2]! << 16);
    return ids;
  } finally {
    currentColours = null;
    for (const [o, m] of swapped) o.material = m;
    for (const o of hidden) o.visible = true;
  }
}

/** The meshes drawn by the camera's layers (visible up the chain; effect overlays apart), whatever the frustum. */
function meshCount(a: ArmWorld): number {
  let n = 0;
  a.view.group.traverse((o) => {
    if (isMesh(o) && o.userData['effectLightPass'] !== true && o.layers.test(a.camera.layers) && shownChain(o)) n++;
  });
  return n;
}

export interface Shot {
  colour: Uint8Array; ids: Uint32Array; draws: number; meshes: number;
  pools: number; pooled: number; pooledCensus: number[]; poolsVisible: number;
  target: Target | null; overlays: number;
}

function shoot(b: Bench, a: ArmWorld, pose: Pose, overlays = 0): Shot {
  const { colour, draws } = majorityShot(b, a);
  const stats = a.view.lodPoolStats!();
  const pooledCensus: number[] = [];
  a.draws.forEach((d, i) => { if (isPooled(d.mesh)) pooledCensus.push(i); });
  let poolsVisible = 0;
  for (const o of a.view.group.children) if (isPoolDraw(o, a.view.group) && o.visible) poolsVisible++;
  let target: Target | null = null;
  if (pose.target >= 0) {
    const m = a.draws[pose.target]!.mesh;
    target = !shownChain(m) ? 'hidden' : isPooled(m) ? 'pooled' : 'unpooled';
  }
  const meshes = meshCount(a);
  const ids = idShot(b, a);
  return { colour, ids, draws, meshes, pools: stats.pools, pooled: stats.pooled, pooledCensus, poolsVisible, target, overlays };
}

// ---- the census: the built pools' layout, the bands, the poses ----

interface PoolLayout { mesh: Mesh; rule: LodPoolRule; members: number[]; starts: number[]; counts: number[] }

const positionsOf = (m: Mesh): BufferAttribute => m.geometry.getAttribute('position') as BufferAttribute;

/**
 * Each built pool's members, in its vertex order: the census grouped by the rule whose groups match every built pool --
 * the same material, the same vertex total, and the first member's first vertex through its matrix at the pool's first
 * vertex (`makeLodPool` copies the members in the order it is handed them). Null when no rule matches.
 */
function layouts(a: ArmWorld): PoolLayout[] | null {
  const pools = a.view.group.children.filter((o): o is Mesh => isPoolDraw(o, a.view.group));
  const index = new Map<LodPoolDraw, number>(a.draws.map((d, i) => [d, i]));
  const v = new Vector3(), w = new Vector3();
  for (const rule of LOD_POOL_RULES) {
    const groups = groupLodPool(a.draws, rule);
    const out: PoolLayout[] = [];
    const used = new Set<number>();
    for (const pool of pools) {
      const total = positionsOf(pool).count;
      const at = groups.findIndex((g, gi) => {
        if (used.has(gi) || g[0]!.material !== pool.material) return false;
        if (g.reduce((s, d) => s + positionsOf(d.mesh).count, 0) !== total) return false;
        v.fromBufferAttribute(positionsOf(g[0]!.mesh), 0).applyMatrix4(g[0]!.mesh.matrix);
        w.fromBufferAttribute(positionsOf(pool), 0);
        return v.distanceTo(w) < 1e-3;
      });
      if (at < 0) break;
      used.add(at);
      const g = groups[at]!;
      const starts: number[] = [], counts: number[] = [];
      let s = 0;
      for (const d of g) { starts.push(s); counts.push(positionsOf(d.mesh).count); s += positionsOf(d.mesh).count; }
      out.push({ mesh: pool, rule, members: g.map((d) => index.get(d)!), starts, counts });
    }
    if (out.length === pools.length) return out;
  }
  return null;
}

/** A census draw's band: its part's (`LoadedMesh.lod`), else its entry's (`./world`: `part.lod ?? prop.lod`). */
function bandOf(map: LoadedMap, d: LodPoolDraw): LodBand | null {
  const at = d.mesh.userData['forgeBaseProp'] as { prop: number } | undefined;
  const prop = at ? map.props[at.prop] : undefined;
  if (!prop) return null;
  const part = prop.parts.find((p) => p.order === d.order && (p.textureName ?? null) === d.texture) ?? prop.parts.find((p) => p.order === d.order);
  return part?.lod ?? prop.lod ?? null;
}

const anchorOf = (m: Object3D): Vector3 => new Vector3().setFromMatrixPosition(m.matrixWorld);
function boundsOf(m: Mesh): Box3 {
  if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
  return m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld);
}
const vec = (v: Vector3): Vec => [v.x, v.y, v.z];
const opacityAt = (band: LodBand | null, range: number): number => (band ? lodOpacity(band, range * range, false) : 1);
const onPlateau = (band: LodBand | null, range: number): boolean => opacityAt(band, range) === 1;

/** The members' principal axis on the ground (x, z), unit; and its horizontal perpendicular. */
function rowAxis(points: readonly Vector3[]): { axis: Vector3; side: Vector3 } {
  const n = points.length;
  const mx = points.reduce((s, p) => s + p.x, 0) / n, mz = points.reduce((s, p) => s + p.z, 0) / n;
  let xx = 0, xz = 0, zz = 0;
  for (const p of points) { const dx = p.x - mx, dz = p.z - mz; xx += dx * dx; xz += dx * dz; zz += dz * dz; }
  const angle = 0.5 * Math.atan2(2 * xz, xx - zz);
  const axis = new Vector3(Math.cos(angle), 0, Math.sin(angle));
  return { axis, side: new Vector3(-axis.z, 0, axis.x) };
}

export interface Survey {
  rule: LodPoolRule | null; pools: number; candidates: number;
  p1Pool: string | null; p1Members: number; p2Pool: string | null; p2Members: number;
  bandP1: LodBand | null; bandP3: LodBand | null; notes: string[];
}

/** The poses, from the ON world's census and built pools (its frame not yet driven: placements and bounds only). */
function poses(b: Bench, a: ArmWorld, lay: PoolLayout[]): { poses: Pose[]; survey: Survey; p2Layout: PoolLayout | null } {
  const notes: string[] = [];
  const survey: Survey = { rule: lay[0]?.rule ?? null, pools: lay.length, candidates: a.draws.length, p1Pool: null, p1Members: 0,
    p2Pool: null, p2Members: 0, bandP1: null, bandP3: null, notes };
  const out: Pose[] = [];
  if (lay.length === 0) { notes.push('no pool built: no pose'); return { poses: out, survey, p2Layout: null }; }
  const band = (i: number): LodBand | null => bandOf(b.map, a.draws[i]!);
  /** The pool with the most members on their plateau at `range`, and those members. */
  const largestAt = (range: number): { pool: PoolLayout; members: number[] } => {
    let best = { pool: lay[0]!, members: [] as number[] };
    for (const pool of lay) {
      const members = pool.members.filter((i) => onPlateau(band(i), range));
      if (members.length > best.members.length) best = { pool, members };
    }
    return best;
  };
  const p = (name: string, eye: Vector3, look: Vector3, target: number, expectTarget: Target | null, expectPooled: boolean, note: string,
    light: Pose['light'] = null): Pose => {
    const range = target >= 0 ? eye.distanceTo(anchorOf(a.draws[target]!.mesh)) : 0;
    return { name, eye: vec(eye), look: vec(look), target, expectTarget, expectPooled, opacity: target >= 0 ? opacityAt(band(target), range) : 1,
      range, light, note };
  };

  // P1: close and grazing, 15 units from the row's end member, looking along the row.
  const near = largestAt(15);
  const row = near.members.length >= 2 ? near.members : near.pool.members;
  if (near.members.length < 2) notes.push(`P1: no pool has two members on their plateau at 15 units; the largest pool (${near.pool.mesh.name}) used`);
  survey.p1Pool = near.pool.mesh.name; survey.p1Members = row.length;
  const anchors = row.map((i) => anchorOf(a.draws[i]!.mesh));
  const centres = row.map((i) => boundsOf(a.draws[i]!.mesh).getCenter(new Vector3()));
  const { axis, side } = rowAxis(anchors);
  let end = 0;
  for (let k = 1; k < row.length; k++) if (anchors[k]!.dot(axis) < anchors[end]!.dot(axis)) end = k;
  const m0 = row[end]!, c0 = centres[end]!;
  survey.bandP1 = band(m0);
  // 15 units from its anchor: back along the row 14.8, aside 2, up 1.5 (|(14.8, 2, 1.5)| = 15.01).
  const eye1 = anchors[end]!.clone().addScaledVector(axis, -14.8).addScaledVector(side, 2).addScaledVector(UP, 1.5);
  const look1 = c0.clone().addScaledVector(axis, 40);
  out.push(p('P1', eye1, look1, m0, 'pooled', true, 'close and grazing: 15 units from the row\'s end member, looking along the row'));

  // P2: mid, 150 units back, the largest pool on its plateau at 150 framed whole.
  const mid = largestAt(150);
  const farRow = mid.members.length >= 2 ? mid.members : mid.pool.members;
  if (mid.members.length < 2) notes.push(`P2: no pool has two members on their plateau at 150 units; the largest pool (${mid.pool.mesh.name}) used`);
  survey.p2Pool = mid.pool.mesh.name; survey.p2Members = farRow.length;
  const box2 = new Box3();
  for (const i of farRow) box2.union(boundsOf(a.draws[i]!.mesh));
  const c2 = box2.getCenter(new Vector3());
  const r2 = box2.getBoundingSphere(new Sphere()).radius;
  const half = Math.min((FOV / 2) * (Math.PI / 180), Math.atan(Math.tan((FOV / 2) * (Math.PI / 180)) * (W / H)));
  const fit = r2 / Math.sin(half);
  const back = Math.max(150, fit);
  if (back > 150) notes.push(`P2: the pool needs ${back.toFixed(1)} units to be whole in view; the eye stands there`);
  const side2 = rowAxis(farRow.map((i) => anchorOf(a.draws[i]!.mesh))).side;
  const eye2 = c2.clone().addScaledVector(side2, back * Math.cos(0.2)).addScaledVector(UP, back * Math.sin(0.2));
  out.push(p('P2', eye2, c2, -1, null, true, `mid: ${back.toFixed(1)} units from the pool's middle, the pool whole in view`));

  // P3: the band's edge, through one member's fade: the row's member nearest its middle with a ramp, its far ramp first.
  const ramped = (bd: LodBand | null): 'far' | 'near' | null =>
    !bd ? null : bd.farFade[0] < bd.farFade[1] ? 'far' : bd.nearFade[0] < bd.nearFade[1] ? 'near' : null;
  const middle = anchors.reduce((s, v) => s.add(v), new Vector3()).multiplyScalar(1 / anchors.length);
  const order = row.map((_, k) => k).sort((x, y) => anchors[x]!.distanceTo(middle) - anchors[y]!.distanceTo(middle));
  const k3 = order.find((k) => ramped(band(row[k]!)) !== null);
  if (k3 === undefined) notes.push('P3: no member of the row has a ramped band: not posed');
  else {
    const m3 = row[k3]!, b3 = band(m3)!, at3 = anchors[k3]!;
    survey.bandP3 = b3;
    const which = ramped(b3)!;
    const [lo, hi] = which === 'far' ? b3.farFade : b3.nearFade;
    const rampMid = Math.sqrt((lo * lo + hi * hi) / 2);   // halfway in range squared, where the ramp is at half
    const plateau = which === 'far' ? Math.max(b3.nearFade[1] + 1, lo - 10) : hi + 10;
    const beyond = which === 'far' ? hi + 10 : Math.max(0, lo - 10);
    const lift = 3;
    const eyeAt = (r: number): Vector3 => at3.clone().addScaledVector(side, Math.sqrt(Math.max(0, r * r - lift * lift))).addScaledVector(UP, lift);
    const look3 = boundsOf(a.draws[m3]!.mesh).getCenter(new Vector3());
    out.push(p('P3-plateau', eyeAt(plateau), look3, m3, 'pooled', true, `the band's ${which} edge: on the plateau, ${plateau.toFixed(1)} units`));
    out.push(p('P3-ramp', eyeAt(rampMid), look3, m3, 'unpooled', true, `the band's ${which} edge: mid-ramp, ${rampMid.toFixed(1)} units`));
    if (which === 'far' || beyond > lift) {
      out.push(p('P3-beyond', eyeAt(beyond), look3, m3, 'hidden', false, `the band's ${which} edge: beyond, ${beyond.toFixed(1)} units`));
    } else notes.push('P3-beyond: the near ramp starts at 0: no eye beyond it');
  }

  // P5: overlap. The member standing lowest, against the ground; the two members nearest each other, their joint.
  let low = 0;
  const lows = row.map((i) => boundsOf(a.draws[i]!.mesh).min.y);
  for (let k = 1; k < row.length; k++) if (lows[k]! < lows[low]!) low = k;
  const base = new Vector3(centres[low]!.x, lows[low]!, centres[low]!.z);
  const eye5 = base.clone().addScaledVector(side, 18).addScaledVector(UP, 10);
  out.push(p('P5-base', eye5, base.clone().addScaledVector(UP, 1), row[low]!, 'pooled', true, 'overlap: the lowest member against the ground under it'));
  let pair: [number, number] | null = null, best = Infinity;
  for (let s = 0; s < row.length; s++) for (let t = s + 1; t < row.length; t++) {
    const d = anchors[s]!.distanceTo(anchors[t]!);
    if (d < best) { best = d; pair = [s, t]; }
  }
  if (pair) {
    const joint = centres[pair[0]]!.clone().add(centres[pair[1]]!).multiplyScalar(0.5);
    const eye6 = joint.clone().addScaledVector(side, 12).addScaledVector(UP, 4).addScaledVector(axis, 3);
    out.push(p('P5-joint', eye6, joint, row[pair[0]]!, 'pooled', true, `overlap: the joint of the two nearest members (${best.toFixed(2)} units apart)`));
  }

  // P6: an effect light within reach of P1's members, seen from P1's eye.
  const lightAt = c0.clone().addScaledVector(axis, 6).addScaledVector(UP, 2);
  out.push(p('P6', eye1, look1, m0, null, true, 'an effect light 6 units along the row from its end member, reach 25', { at: vec(lightAt), reach: 25 }));

  return { poses: out, survey, p2Layout: mid.pool };
}

// ---- the effect light (P6), as `heldMergeScene.ts` places one ----

type Fx = typeof import('../src/effectLights');
interface Lit { overlays: number; membersInReach: number; pooledInReach: number; clear(): void }

function lightUp(fx: Fx, a: ArmWorld, pose: Pose, row: readonly number[]): Lit {
  const light = pose.light!;
  const lights = new fx.EffectLights();
  lights.setReceivers(() => [a.view.group]);
  lights.setTexture(null);
  lights.begin({ flags: 0x10 | 0x40 | 0x80, node: null, atContext: false, offset: [0, 0, 0], rgb: [255, 200, 120], opacity: 96, blend: 0x48,
    ranges: [[0, 0, light.reach]], duration: 10 }, light.at, () => true);
  lights.update(1 / 60);
  const sphere = new Sphere(new Vector3(...light.at), light.reach);
  let membersInReach = 0, pooledInReach = 0;
  for (const i of row) {
    const m = a.draws[i]!.mesh;
    if (!boundsOf(m).intersectsSphere(sphere)) continue;
    membersInReach++;
    if (isPooled(m)) pooledInReach++;
  }
  return { overlays: lights.stats().overlays, membersInReach, pooledInReach, clear: () => lights.clear() };
}

// ---- the comparison ----

export interface PixelAt {
  x: number; y: number; cls: 'outlinePooled' | 'insidePooled' | 'elsewhere';
  off: Vec; on: Vec; meshOff: MeshInfo; meshOn: MeshInfo;
}
export interface PoseRow {
  pose: string; note: string; eye: Vec; look: Vec; target: number; range: number; opacity: number;
  drawsOff: number; drawsOn: number; meshesOff: number; meshesOn: number; meshesExpected: number;
  poolsOff: number; pooledOff: number; pools: number; pooled: number; poolsVisible: number;
  targetOn: Target | null; expectTarget: Target | null; expectPooled: boolean;
  control: number; differing: number; outlinePooled: number; insidePooled: number; elsewhere: number; maxStep: number;
  brighter: number;
  light: { overlaysOff: number; overlaysOn: number; membersInReach: number; pooledInReach: number } | null;
  at: PixelAt[];
}
export interface RedRow {
  pose: string; pool: string | null; rule: LodPoolRule | null; member: number; start: number; count: number;
  firstVertexError: number; differing: number; maxStep: number; note: string | null;
}
export interface PoolPixResult {
  backend: string; size: [number, number]; survey: Survey; poses: Pose[]; rows: PoseRow[]; red: RedRow;
  /** The rule the ON arm was built with, the page's renderer string, and each arm's own far plane (from its own world's box). */
  rule: PoolRule; renderer: string; far: Record<Arm, number>;
}

const rgb = (x: Uint8Array, px: number): Vec => [x[px * 4]!, x[px * 4 + 1]!, x[px * 4 + 2]!];
const step = (x: Uint8Array, y: Uint8Array, px: number): number =>
  Math.max(Math.abs(x[px * 4]! - y[px * 4]!), Math.abs(x[px * 4 + 1]! - y[px * 4 + 1]!), Math.abs(x[px * 4 + 2]! - y[px * 4 + 2]!));

/** Whether a pixel has, in `ids`, a neighbour of its 8 on another mesh or on none (out of the frame: not judged). */
function onOutline(ids: Uint32Array, px: number): boolean {
  const x = px % W, y = Math.floor(px / W), id = ids[px]!;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    if (ids[ny * W + nx] !== id) return true;
  }
  return false;
}

function compare(pose: Pose, on: Shot, off: Shot, off2: Shot, onArm: ArmWorld, offArm: ArmWorld): PoseRow {
  const pooledCensus = new Set(on.pooledCensus);
  let control = 0, differing = 0, outlinePooled = 0, insidePooled = 0, elsewhere = 0, maxStep = 0, brighter = 0;
  const at: PixelAt[] = [];
  for (let px = 0; px < PIXELS; px++) {
    if (step(off.colour, off2.colour, px)) { control++; continue; }   // the control moved: not judged
    const d = step(off.colour, on.colour, px);
    if (!d) continue;
    differing++;
    if (d > maxStep) maxStep = d;
    const meshOn = onArm.infos[on.ids[px]!] ?? { id: on.ids[px]!, name: '(unknown id)', census: -1, pool: false };
    const meshOff = offArm.infos[off.ids[px]!] ?? { id: off.ids[px]!, name: '(unknown id)', census: -1, pool: false };
    const pooled = meshOn.pool || (meshOff.census >= 0 && pooledCensus.has(meshOff.census));
    const outline = onOutline(on.ids, px) || onOutline(off.ids, px);
    if (pooled) {
      if (outline) outlinePooled++; else insidePooled++;
      const o = rgb(off.colour, px), n = rgb(on.colour, px);
      if (n[0] > o[0] || n[1] > o[1] || n[2] > o[2]) brighter++;
    } else elsewhere++;
    if (at.length < AT_LISTED) {   // every class is located now: the bound is 0 for all of them (`S2U_POOL_OUTLINE_MAX` = 0)
      at.push({ x: px % W, y: Math.floor(px / W), cls: pooled ? (outline ? 'outlinePooled' : 'insidePooled') : 'elsewhere', off: rgb(off.colour, px), on: rgb(on.colour, px), meshOff, meshOn });
    }
  }
  return {
    pose: pose.name, note: pose.note, eye: pose.eye, look: pose.look, target: pose.target, range: pose.range, opacity: pose.opacity,
    drawsOff: off.draws, drawsOn: on.draws, meshesOff: off.meshes, meshesOn: on.meshes, meshesExpected: off.meshes - on.pooled + on.poolsVisible,
    poolsOff: off.pools, pooledOff: off.pooled, pools: on.pools, pooled: on.pooled, poolsVisible: on.poolsVisible,
    targetOn: on.target, expectTarget: pose.expectTarget, expectPooled: pose.expectPooled,
    control, differing, outlinePooled, insidePooled, elsewhere, maxStep, brighter,
    light: pose.light ? { overlaysOff: off.overlays, overlaysOn: on.overlays, membersInReach: 0, pooledInReach: 0 } : null,
    at,
  };
}

/** THE RED CHECK: at P2 in the ON world, the pool's draw given a copy of its geometry with one member moved up a unit. */
function redCheck(b: Bench, a: ArmWorld, pose: Pose | undefined, layout: PoolLayout | null, onColour: Uint8Array | null): RedRow {
  const row: RedRow = { pose: pose?.name ?? '(none)', pool: layout?.mesh.name ?? null, rule: layout?.rule ?? null, member: -1, start: -1, count: 0,
    firstVertexError: NaN, differing: 0, maxStep: 0, note: null };
  if (!pose || !layout || !onColour) { row.note = 'no pose, pool layout or ON frame: no red check'; return row; }
  // The pooled member of the pool nearest the frame's middle, in view.
  const centre = new Vector3(...pose.look);
  let pick = -1, bestD = Infinity;
  layout.members.forEach((i, k) => {
    const m = a.draws[i]!.mesh;
    if (!isPooled(m)) return;
    const c = boundsOf(m).getCenter(new Vector3());
    const ndc = c.clone().project(a.camera);
    if (Math.abs(ndc.x) > 0.9 || Math.abs(ndc.y) > 0.9 || ndc.z > 1) return;
    const d = c.distanceTo(centre);
    if (d < bestD) { bestD = d; pick = k; }
  });
  if (pick < 0) { row.note = 'no pooled member of the pool in view: no red check'; return row; }
  const member = layout.members[pick]!, start = layout.starts[pick]!, count = layout.counts[pick]!;
  row.member = member; row.start = start; row.count = count;
  const m = a.draws[member]!.mesh;
  const pool = layout.mesh;
  const original = pool.geometry;
  const copy = original.clone();
  try {
    const pos = copy.getAttribute('position') as BufferAttribute;
    const v = new Vector3().fromBufferAttribute(positionsOf(m), 0).applyMatrix4(m.matrix);
    row.firstVertexError = v.distanceTo(new Vector3().fromBufferAttribute(pos, start));
    if (!(row.firstVertexError < 1e-3)) { row.note = 'the member\'s first vertex is not at its start in the pool: the layout is wrong'; return row; }
    for (let k = start; k < start + count; k++) pos.setY(k, pos.getY(k) + 1);   // its matrix dropped: one unit up
    pos.needsUpdate = true;
    pool.geometry = copy;
    const moved = majorityShot(b, a).colour;
    for (let px = 0; px < PIXELS; px++) {
      const d = step(onColour, moved, px);
      if (d) { row.differing++; if (d > row.maxStep) row.maxStep = d; }
    }
  } finally {
    pool.geometry = original;
    copy.dispose();
  }
  return row;
}

/**
 * The whole instrument: the ON world (the survey, every pose, the red check), then OFF, then OFF2 (the control); one
 * world alive at a time; the frames kept per pose (ON's and OFF's colour and ids, about 1 MB a pose an arm).
 */
export async function comparePoolDisc(rule: PoolRule = 'gapless'): Promise<PoolPixResult> {
  const fx = await import('../src/effectLights');
  const b = await openBench();
  try {
    const shots: Record<'ON' | 'OFF', Shot[]> = { ON: [], OFF: [] };
    let posed: Pose[] = [];
    let survey!: Survey;
    let red!: RedRow;
    let row: number[] = [];
    const far = {} as Record<Arm, number>;
    const lit: Record<Arm, { membersInReach: number; pooledInReach: number }[]> = { ON: [], OFF: [], OFF2: [] };
    const runPoses = (a: ArmWorld, each: (k: number, s: Shot) => void): void => {
      far[a.arm] = a.camera.far;    // each arm's far plane (and the fog the frame extends in its own scene) is its own world's
      posed.forEach((pose, k) => {
        standAt(a, pose);
        let light: Lit | null = null;
        if (pose.light) {
          light = lightUp(fx, a, pose, row);
          for (let i = 0; i < SETTLE; i++) a.view.frame(a.camera, 0, RENDER_VIEW);   // a later head unpools a lit member here
          lit[a.arm][k] = { membersInReach: light.membersInReach, pooledInReach: light.pooledInReach };
        }
        try { each(k, shoot(b, a, pose, light?.overlays ?? 0)); } finally { light?.clear(); }
      });
    };

    // ON: the survey, every pose, the red check at P2.
    // A closed arm keeps its `infos` (the id table the classing reads); its world is disposed.
    const on = armWorld(b, 'ON', rule);
    try {
      const lay = layouts(on);
      if (!lay) {
        survey = { rule: null, pools: 0, candidates: on.draws.length, p1Pool: null, p1Members: 0, p2Pool: null, p2Members: 0,
          bandP1: null, bandP3: null, notes: ['no grouping rule reproduces the built pools: no layout, no pose'] };
        red = { pose: '(none)', pool: null, rule: null, member: -1, start: -1, count: 0, firstVertexError: NaN, differing: 0, maxStep: 0, note: 'no layout' };
        return { backend: b.app.backend, size: [W, H], survey, poses: [], rows: [], red, rule, renderer: rendererOf(b.gl), far };
      }
      const made = poses(b, on, lay);
      posed = made.poses; survey = made.survey;
      const p1 = posed.find((x) => x.name === 'P1');
      row = p1 ? lay.find((l) => l.members.includes(p1.target))?.members ?? [] : [];
      const held: { red: RedRow | null } = { red: null };
      runPoses(on, (k, s) => {
        shots.ON[k] = s;
        // Drawn while the world still stands at P2, its frame settled and its ON frame just read.
        if (posed[k]!.name === 'P2') held.red = redCheck(b, on, posed[k], made.p2Layout, s.colour);
      });
      red = held.red ?? redCheck(b, on, undefined, null, null);
    } finally {
      closeArm(on);
    }

    // OFF, then OFF2 (the control), one at a time; the rows made as OFF2's frames come.
    const off = armWorld(b, 'OFF', rule);
    try { runPoses(off, (k, s) => { shots.OFF[k] = s; }); } finally { closeArm(off); }
    const rows: PoseRow[] = [];
    const off2 = armWorld(b, 'OFF2', rule);
    try {
      runPoses(off2, (k, s) => {
        const r = compare(posed[k]!, shots.ON[k]!, shots.OFF[k]!, s, on, off);
        if (r.light) {
          r.light.membersInReach = lit.ON[k]?.membersInReach ?? 0;
          r.light.pooledInReach = lit.ON[k]?.pooledInReach ?? 0;
        }
        rows.push(r);
      });
    } finally { closeArm(off2); }
    return { backend: b.app.backend, size: [W, H], survey, poses: posed, rows, red, rule, renderer: rendererOf(b.gl), far };
  } finally {
    for (const m of idMaterials.values()) m.dispose();
    idMaterials.clear();
    nothing?.dispose(); nothing = null;
    closeBench(b);
  }
}
