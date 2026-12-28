import { Box3, BufferAttribute, Mesh, OrthographicCamera, Raycaster, Scene, Sphere, Vector2, Vector3, type BufferGeometry, type Group, type Object3D } from 'three';
import { HttpAssetSource } from '@s2u/archive';
import { loadMap, type LoadedMap } from '../src/loadMap';
import { buildWorld, type WorldView } from '../src/world';
import { createRenderer, type ViewerRenderer } from '../src/renderer';
import { heldCanBlend, heldMergeOn, heldOrderExempt, setHeldMerge } from '../src/heldMerge';
import { tagHeldOrder } from '../src/bodyNodeOrder';
import { heldPartDrawn, setHeldBandEye } from '../src/heldBand';
import { SILENCER_NODE, THERMAL_SCOPE_NODE, showScopeNodes } from '../src/sights';
import { clearRunMembers, RUN_DRAW } from '../src/runMembers';
import { effectsFromDisc, type EffectTexture } from '../src/effectData';
import type { ZAnimLight } from '@s2u/scene';
import { controlEdgeSteps, countEdgePixel, edgeLevel, edgePixelCounts, type EdgeSchedule, type EdgeStepCounts } from './heldEdgeCount';

/**
 * XBOX-PERF piece 1's pixel instruments (product track: a test instrument, a browser adaptation with no original; it
 * changes nothing the page does). The disc's held weapons -- Frostfire (`RUN/MP2.ZDB`) loaded from the served tree in the
 * page -- each built by `buildWorld`'s `held` in three arms, a FRESH world each (`held` caches a model):
 *   A  the held-merge switch off: today's picture (one mesh a decoded packet, untagged, three's own opaque order);
 *   B  ORDER ONLY: built with the switch off, then each child `i` of the weapon's group tagged `tagHeldOrder(child, i)`
 *      unless `heldOrderExempt(child.userData.node)` or its packet's material can blend (`heldCanBlend`) -- the arm's
 *      own tag predicate, the same one `../src/world` `held` applies, so B against C compares the merge alone;
 *   C  the switch on: tagged in stored order and merged in consecutive runs.
 * Each view is framed by an orthographic camera from one of two sides, with the kit as the game sets it (`scope`: the
 * `thermal_scope` node hidden; `thermal`: the `scope` node hidden) and the LOD band's eye set on the scene root
 * (`./heldBand` `setHeldBandEye`) about 10 units (near) or 100 units (far) from the weapon; the camera's framing does not
 * change with the range. Drawn through the page's renderer (`createRenderer`, which installs the node-order sort) at
 * 384 x 384 -- `?renderer=xbox`: WebGL2, antialiasing off (LATER 2273) -- and read back. The method is the earlier
 * review's (`weaponSlotsDiscScene.ts`, `weaponFoldOrderScene.ts`, `bodyMergeDiscScene.ts` on `agent/cfb-review`).
 *
 * Memory: a box draws in software GL, so every world is disposed when its comparison is done, and no comparison keeps
 * more than two worlds alive at once.
 */

export type Arm = 'A' | 'B' | 'C';
export type Kit = 'scope' | 'thermal';
export type Range = 'near' | 'far';
export interface View { kit: Kit; side: number; range: Range }

const SIZE = 384;
const KITS: readonly Kit[] = ['scope', 'thermal'];
const SIDES: readonly number[] = [0, 1];
const RANGES: readonly Range[] = ['near', 'far'];
/** The band's eye distance from the weapon's centre, in world units: the near band and the far band (`./heldBand`). */
const EYE_DISTANCE: Record<Range, number> = { near: 10, far: 100 };

interface Bench { map: LoadedMap; models: string[]; app: ViewerRenderer; gl: WebGL2RenderingContext; canvas: HTMLCanvasElement }

async function openBench(): Promise<Bench> {
  const map = await loadMap(new HttpAssetSource('/maps'), 'RUN/MP2.ZDB');
  const models = Object.keys(map.weapons ?? {});
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const app = await createRenderer(canvas);
  app.resize(SIZE, SIZE); app.setPixelRatio(1); app.setClearColor([0, 0, 0]);
  const gl = canvas.getContext('webgl2');
  if (!gl) throw new Error('heldMergeScene: no WebGL2 context (open the page with ?renderer=xbox)');
  return { map, models, app, gl, canvas };
}

function closeBench(b: Bench): void {
  b.app.renderer.dispose();
  b.canvas.remove();
}

interface ArmWorld { view: WorldView; held: Map<string, Group | null> }

/** A fresh world for one arm, every model's `held` built now under the arm's switch; the switch put back after. */
function armWorld(b: Bench, arm: Arm): ArmWorld {
  const was = heldMergeOn();
  setHeldMerge(arm === 'C');
  try {
    const view = buildWorld(b.map);
    const held = new Map(b.models.map((m) => [m, view.held(m)] as const));
    if (arm === 'B') {
      // The arm's own tag predicate, the same in both paths (`../src/world` `held`'s `one`; Codex's review of 564d0b25a5,
      // finding 1): a piece is tagged unless its node is exempt OR its material can blend (`heldCanBlend`). Child `i` is
      // packet `i` only for a decoded weapon built one mesh a packet; a group of another shape (a model pack) is left as
      // the switch-off build made it, untagged, and the order comparison reports it as not located.
      for (const [model, g] of held) {
        const parts = b.map.weapons?.[model]?.parts ?? [];
        if (!g || g.children.length !== parts.length) continue;
        g.children.forEach((child, i) => {
          const part = parts[i]!;
          const flags = part.textureName === null ? undefined : b.map.textureFlags[part.textureName];
          if (!heldOrderExempt(child.userData['node'] as string | undefined) && !heldCanBlend(part, flags)) tagHeldOrder(child, i);
        });
      }
    }
    return { view, held };
  } finally {
    setHeldMerge(was);
  }
}

const isMesh = (o: Object3D): o is Mesh => (o as { isMesh?: boolean }).isMesh === true;
// A held run's members (`../src/runMembers`) are in no scene graph: a walk of the weapon meets its own meshes and the lights' overlays alone.
const ownMesh = (o: Object3D): o is Mesh => isMesh(o) && o.userData['effectLightPass'] !== true;
const piecesOf = (o: Object3D): number => (o.userData['heldPieces'] as number | undefined) ?? 1;

/** A weapon group's mesh count and the sum of its meshes' `heldPieces` (1 a mesh where unset). */
export function countsOf(g: Object3D): { meshes: number; pieces: number } {
  let meshes = 0, pieces = 0;
  g.traverse((o) => { if (ownMesh(o)) { meshes++; pieces += piecesOf(o); } });
  return { meshes, pieces };
}

/** Whether the mesh draws in this view: visible up its chain, and its band passes (`heldPartDrawn`). */
function drawn(o: Object3D): boolean {
  for (let p: Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return heldPartDrawn(o);
}

/** The packets drawn in the posed copy: the sum of `heldPieces` over its drawn meshes. */
function drawnPieces(copy: Object3D): number {
  let n = 0;
  copy.traverse((o) => { if (ownMesh(o) && drawn(o)) n += piecesOf(o); });
  return n;
}

/** A view's camera and band eye, taken once from one arm's copy and reused for the others, so every arm is framed alike. */
interface Frame { camera: OrthographicCamera; eye: Vector3; mid: Vector3; r: number }

interface Posed { scene: Scene; copy: Group; frame: Frame }

/**
 * The weapon copied (`clone(true)`: the shared model is never touched), turned to the view's side, its kit set, its band
 * eye set on the scene root; `only`: just that node's meshes shown (the isolate).
 */
interface Turn { pitch: number; yaw: number }

function pose(g: Group, view: View, frame: Frame | null, only: string | null = null, turn: Turn | null = null): Posed {
  const scene = new Scene();
  const copy = g.clone(true);
  // `turn`: the kit-node sweep's direction (pitch and yaw in radians, the roll kept); else the view's side, as before.
  if (turn) copy.rotation.set(turn.pitch, turn.yaw, 0.1);
  else copy.rotation.set(0.3, view.side * 1.9, 0.1);
  scene.add(copy);
  // The kit as the game sets it with no thermal scope fitted (`./sights` `scopeNodeVisible`), or the reverse.
  // The shared kit function (`./sights` `showScopeNodes`), not a hand-applied copy of it: a sniper (101) with the thermal scope
  // (195) in the kit, or no thermal scope.
  if (view.kit === 'scope') showScopeNodes(copy, [], -1); else showScopeNodes(copy, [101, 15, 195], 101);
  if (only) copy.traverse((o) => { if (isMesh(o) && o.userData['node'] !== only) o.visible = false; });
  scene.updateMatrixWorld(true);
  let f = frame;
  if (!f) {
    const box = new Box3().setFromObject(copy, true);
    const mid = box.getCenter(new Vector3()), size = box.getSize(new Vector3());
    const r = Math.max(size.x, size.y, size.z) * 0.55 || 1;
    const camera = new OrthographicCamera(-r, r, r, -r, 0.01, r * 8);
    camera.position.set(mid.x, mid.y, mid.z + r * 4); camera.lookAt(mid); camera.updateMatrixWorld(true);
    f = { camera, eye: new Vector3(mid.x, mid.y, mid.z + EYE_DISTANCE[view.range]), mid, r };
  }
  setHeldBandEye(scene, f.eye);
  return { scene, copy, frame: f };
}

function shoot(b: Bench, p: Posed): Uint8Array {
  b.app.render(p.scene, p.frame.camera);
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  b.gl.readPixels(0, 0, SIZE, SIZE, b.gl.RGBA, b.gl.UNSIGNED_BYTE, pixels);
  return pixels;
}

interface Diff { lit: number; differing: number; max: number }

/** `x` against `y`: lit pixels of `x`, differing pixels, the largest channel difference; `mask` (one byte a pixel) marked. */
function diff(x: Uint8Array, y: Uint8Array, mask: Uint8Array | null = null): Diff {
  let lit = 0, differing = 0, max = 0;
  for (let i = 0, px = 0; i < x.length; i += 4, px++) {
    if (x[i] || x[i + 1] || x[i + 2]) lit++;
    const d = Math.max(Math.abs(x[i]! - y[i]!), Math.abs(x[i + 1]! - y[i + 1]!), Math.abs(x[i + 2]! - y[i + 2]!));
    if (d) { differing++; if (mask) mask[px] = 1; }
    if (d > max) max = d;
  }
  return { lit, differing, max };
}

function views(): View[] {
  const out: View[] = [];
  for (const kit of KITS) for (const side of SIDES) for (const range of RANGES) out.push({ kit, side, range });
  return out;
}

const hasTexSlot = (g: Object3D): boolean => {
  let any = false;
  g.traverse((o) => { if (isMesh(o) && o.geometry.hasAttribute('texSlot')) any = true; });
  return any;
};

/**
 * THE RED CHECK's damage: every merged mesh of the posed COPY given a copy of its geometry whose `texSlot` lane is all
 * zeros (the cached world's geometry is not touched). Returns the copies, to be disposed.
 */
function zeroTexSlots(copy: Object3D): BufferGeometry[] {
  const made: BufferGeometry[] = [];
  copy.traverse((o) => {
    if (!isMesh(o) || !o.geometry.hasAttribute('texSlot')) return;
    const count = o.geometry.getAttribute('texSlot').count;
    const geometry = o.geometry.clone();
    geometry.setAttribute('texSlot', new BufferAttribute(new Float32Array(count), 1));
    o.geometry = geometry;
    made.push(geometry);
  });
  return made;
}

export interface DiscRow extends Diff, View {
  model: string;
  meshesA: number; piecesA: number; meshesB: number; piecesB: number; meshesC: number; piecesC: number;
  drawnB: number; drawnC: number; multiTexture: boolean;
}
export interface RedRow extends Diff, View { model: string }

/**
 * B against C on every view (the merge moves no pixel once the order is the same), with A's counts; and THE RED CHECK:
 * C against C with every `texSlot` lane zeroed, for every weapon that has a multi-texture run.
 */
export async function compareHeldMergeDisc(): Promise<{ backend: string; models: number; rows: DiscRow[]; red: RedRow[] }> {
  const b = await openBench();
  const rows: DiscRow[] = [], red: RedRow[] = [];
  try {
    const countsA = new Map<string, { meshes: number; pieces: number }>();
    const a = armWorld(b, 'A');
    try { for (const [m, g] of a.held) if (g) countsA.set(m, countsOf(g)); } finally { a.view.dispose(); }
    const bw = armWorld(b, 'B'), cw = armWorld(b, 'C');
    try {
      for (const model of b.models) {
        const gb = bw.held.get(model), gc = cw.held.get(model), ca = countsA.get(model);
        if (!gb || !gc || !ca) continue;
        const cb = countsOf(gb), cc = countsOf(gc), multiTexture = hasTexSlot(gc);
        for (const view of views()) {
          const pb = pose(gb, view, null), pc = pose(gc, view, pb.frame);
          const xb = shoot(b, pb), xc = shoot(b, pc);
          rows.push({ model, ...view, ...diff(xb, xc), meshesA: ca.meshes, piecesA: ca.pieces, meshesB: cb.meshes, piecesB: cb.pieces,
            meshesC: cc.meshes, piecesC: cc.pieces, drawnB: drawnPieces(pb.copy), drawnC: drawnPieces(pc.copy), multiTexture });
          if (multiTexture) {
            const made = zeroTexSlots(pc.copy);
            try { red.push({ model, ...view, ...diff(xc, shoot(b, pc)) }); } finally { for (const g of made) g.dispose(); }
          }
        }
      }
    } finally {
      bw.view.dispose(); cw.view.dispose();
    }
    return { backend: b.app.backend, models: b.models.length, rows, red };
  } finally {
    closeBench(b);
  }
}

/**
 * Each listed piece's coverage (one byte a pixel): where it, drawn alone and unlit by any effect, changes the empty
 * picture under a black or a white clear -- so a black or a white texel still counts. `meshes` are the posed copy's
 * children (one a packet); their visibility is put back.
 */
function coverages(b: Bench, posed: Posed, meshes: readonly Mesh[], pieces: readonly number[]): Map<number, Uint8Array> {
  const PIXELS = SIZE * SIZE;
  const shown = meshes.map((m) => m.visible);
  const only = (keep: readonly number[]): void => { meshes.forEach((m, i) => { m.visible = keep.includes(i); }); };
  const cover = new Map<number, Uint8Array>();
  const clears: [number, number, number][] = [[0, 0, 0], [255, 255, 255]];
  try {
    const empty: Uint8Array[] = [];
    for (const clear of clears) { b.app.setClearColor(clear); only([]); empty.push(shoot(b, posed)); }
    for (const i of pieces) {
      const mask = new Uint8Array(PIXELS);
      only([i]);
      clears.forEach((clear, k) => { b.app.setClearColor(clear); diff(shoot(b, posed), empty[k]!, mask); });
      cover.set(i, mask);
    }
  } finally {
    b.app.setClearColor([0, 0, 0]);
    meshes.forEach((m, i) => { m.visible = shown[i]!; });
  }
  return cover;
}

export interface OrderPair { p: number; q: number; textures: [string | null, string | null]; nodes: [string | null, string | null]; footprint: number }
/**
 * A changed view's four PNGs (base64, no data-URL prefix), made in the page for the owner: `off` arm A's frame, `on`
 * arm B's, `diff` A's at a third of its brightness with every differing pixel solid magenta, `zoom` the differing
 * pixels' box grown by `IMAGE_ZOOM_MARGIN` cut from the three, scaled up nearest-neighbour and laid off | on | diff.
 * `box` is `[x0, y0, x1, y1]`, inclusive, in the upright image (y 0 the top).
 */
export interface OrderImages { off: string; on: string; diff: string; zoom: string; box: [number, number, number, number] }
export interface OrderRow extends Diff, View {
  model: string; drawnPieces: number; candidates: number; pairs: OrderPair[]; unexplained: number; note: string | null;
  images: OrderImages | null;
}

/** The images' tunables (a test instrument's choices, no game value): the zoom's margin, its longer side, the gutter. */
const IMAGE_ZOOM_MARGIN = 12;
const IMAGE_ZOOM_SIDE = 384;
const IMAGE_GUTTER = 4;
const SHEET_LABEL_HEIGHT = 16;
const MAGENTA: [number, number, number] = [255, 0, 255];

const canvas2d = (w: number, h: number): { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D } => {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('heldMergeScene: no 2D canvas context');
  g.imageSmoothingEnabled = false;
  return { canvas, g };
};
const pngOf = (canvas: HTMLCanvasElement): string => canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');

/**
 * A read frame as an upright canvas (`readPixels` rows run bottom-up: flipped), alpha opaque; `paint` may change each
 * pixel (its `rgb`, and its index in the READ frame, as the masks hold it) before it is put.
 */
function frameCanvas(pixels: Uint8Array, paint: ((rgb: [number, number, number], readIndex: number) => [number, number, number]) | null = null): HTMLCanvasElement {
  const { canvas, g } = canvas2d(SIZE, SIZE);
  const image = g.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    const from = (SIZE - 1 - y) * SIZE;
    for (let x = 0; x < SIZE; x++) {
      const px = from + x, o = (y * SIZE + x) * 4;
      let rgb: [number, number, number] = [pixels[px * 4]!, pixels[px * 4 + 1]!, pixels[px * 4 + 2]!];
      if (paint) rgb = paint(rgb, px);
      image.data[o] = rgb[0]; image.data[o + 1] = rgb[1]; image.data[o + 2] = rgb[2]; image.data[o + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

/** The four images of a changed view (`OrderImages`), and the zoom strip's canvas for the contact sheet. */
function orderImages(xa: Uint8Array, xb: Uint8Array, differs: Uint8Array): { images: OrderImages; strip: HTMLCanvasElement } {
  let x0 = SIZE, y0 = SIZE, x1 = -1, y1 = -1;
  for (let px = 0; px < SIZE * SIZE; px++) {
    if (!differs[px]) continue;
    const x = px % SIZE, y = SIZE - 1 - Math.floor(px / SIZE);   // upright
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const off = frameCanvas(xa), on = frameCanvas(xb);
  const marked = frameCanvas(xa, (rgb, px) => (differs[px] ? MAGENTA : [Math.round(rgb[0] / 3), Math.round(rgb[1] / 3), Math.round(rgb[2] / 3)]));
  const zx0 = Math.max(0, x0 - IMAGE_ZOOM_MARGIN), zy0 = Math.max(0, y0 - IMAGE_ZOOM_MARGIN);
  const zx1 = Math.min(SIZE - 1, x1 + IMAGE_ZOOM_MARGIN), zy1 = Math.min(SIZE - 1, y1 + IMAGE_ZOOM_MARGIN);
  const w = zx1 - zx0 + 1, h = zy1 - zy0 + 1;
  const scale = Math.max(1, Math.round(IMAGE_ZOOM_SIDE / Math.max(w, h)));
  const { canvas: strip, g } = canvas2d(3 * w * scale + 2 * IMAGE_GUTTER, h * scale);
  g.fillStyle = '#000'; g.fillRect(0, 0, strip.width, strip.height);
  [off, on, marked].forEach((source, i) => { g.drawImage(source, zx0, zy0, w, h, i * (w * scale + IMAGE_GUTTER), 0, w * scale, h * scale); });
  return { images: { off: pngOf(off), on: pngOf(on), diff: pngOf(marked), zoom: pngOf(strip), box: [x0, y0, x1, y1] }, strip };
}

/** FNV-1a over the differing pixels' indices: one view's differing-pixel set, for the sheet's grouping. */
function differingSet(differs: Uint8Array): string {
  let h = 0x811c9dc5, n = 0;
  for (let px = 0; px < differs.length; px++) {
    if (!differs[px]) continue;
    n++;
    for (const byte of [px & 0xff, (px >>> 8) & 0xff, (px >>> 16) & 0xff]) h = Math.imul(h ^ byte, 0x01000193) >>> 0;
  }
  return `${n}:${h.toString(16)}`;
}

/** One contact-sheet row: the views it stands for (one model, one side, one differing-pixel set) and its zoom strip. */
interface SheetRow { model: string; side: number; set: string; kits: Kit[]; ranges: Range[]; differing: number; max: number; strip: HTMLCanvasElement }

/** The contact sheet: each row's label (white 12 px monospace on black) above its zoom strip, top to bottom. */
function contactSheet(sheet: readonly SheetRow[]): string | null {
  if (!sheet.length) return null;
  const width = Math.max(...sheet.map((r) => r.strip.width));
  const height = sheet.reduce((n, r) => n + SHEET_LABEL_HEIGHT + r.strip.height, 0);
  const { canvas, g } = canvas2d(width, height);
  g.fillStyle = '#000'; g.fillRect(0, 0, width, height);
  g.font = '12px monospace'; g.textBaseline = 'top'; g.fillStyle = '#fff';
  let y = 0;
  for (const r of sheet) {
    g.fillText(`${r.model} ${r.kits.join('+')} side ${r.side} ${r.ranges.join('+')}: ${r.differing} px, max ${r.max}`, 2, y + 2);
    y += SHEET_LABEL_HEIGHT;
    g.drawImage(r.strip, 0, y);
    y += r.strip.height;
  }
  return pngOf(canvas);
}

/**
 * A against B, recorded and located. For a view where they differ, the coincident pairs are found by a pair isolate on
 * A's pieces (for two pieces `p`, `q` drawn alone: `p` before `q` against `q` before `p`, by `renderOrder`); a pair whose
 * two orders differ is coincident, its differing pixels its footprint. Every differing pixel of A against B must lie in
 * some footprint; those that do not are `unexplained`.
 *
 * Bounded: only views that differ; only the pieces drawn in that view; and only the pairs whose coverages (each piece
 * drawn alone, over two clear colours) overlap on a differing pixel -- a pair's footprint lies inside its overlap, so no
 * other pair can explain a pixel.
 */
export async function compareHeldOrder(): Promise<{ backend: string; models: number; rows: OrderRow[]; sheet: string | null }> {
  const b = await openBench();
  const rows: OrderRow[] = [];
  const sheet: SheetRow[] = [];
  const PIXELS = SIZE * SIZE;
  try {
    const aw = armWorld(b, 'A'), bw = armWorld(b, 'B');
    try {
      for (const model of b.models) {
        const ga = aw.held.get(model), gb = bw.held.get(model), parts = b.map.weapons?.[model]?.parts;
        if (!ga || !gb || !parts) continue;
        for (const view of views()) {
          const pa = pose(ga, view, null), pb = pose(gb, view, pa.frame);
          const xa = shoot(b, pa), xb = shoot(b, pb);
          const differs = new Uint8Array(PIXELS);
          const d = diff(xa, xb, differs);
          const row: OrderRow = { model, ...view, ...d, drawnPieces: drawnPieces(pa.copy), candidates: 0, pairs: [], unexplained: 0, note: null, images: null };
          rows.push(row);
          if (!d.differing) continue;
          // The owner's images of the changed view; one contact-sheet row per (model, side, differing-pixel set).
          const made = orderImages(xa, xb, differs);
          row.images = made.images;
          const set = differingSet(differs);
          const same = sheet.find((r) => r.model === model && r.side === view.side && r.set === set);
          if (same) {
            if (!same.kits.includes(view.kit)) same.kits.push(view.kit);
            if (!same.ranges.includes(view.range)) same.ranges.push(view.range);
            same.max = Math.max(same.max, d.max);
          } else {
            sheet.push({ model, side: view.side, set, kits: [view.kit], ranges: [view.range], differing: d.differing, max: d.max, strip: made.strip });
          }
          Object.assign(row, locatePairs(b, pa, parts, differs, d.differing));
        }
      }
    } finally {
      aw.view.dispose(); bw.view.dispose();
    }
    return { backend: b.app.backend, models: b.models.length, rows, sheet: contactSheet(sheet) };
  } finally {
    closeBench(b);
  }
}

/**
 * The pair isolate of one differing view (`compareHeldOrder`'s method, shared with the kit sweep): on A's posed copy,
 * every pair of drawn pieces whose coverages overlap on a differing pixel drawn alone in both orders; a pair whose two
 * pictures differ is coincident, its differing pixels its footprint; the differing pixels in no footprint are
 * `unexplained`. Visibility and `renderOrder` are put back.
 */
function locatePairs(b: Bench, pa: Posed, parts: readonly { textureName: string | null; node?: string }[], differs: Uint8Array, differing: number):
  { candidates: number; pairs: OrderPair[]; unexplained: number; note: string | null } {
  const PIXELS = SIZE * SIZE;
  const out = { candidates: 0, pairs: [] as OrderPair[], unexplained: 0, note: null as string | null };
  const children = pa.copy.children;
  if (children.length !== parts.length || !children.every(isMesh)) {
    out.note = 'not one mesh a packet (a model pack?): no pair search'; out.unexplained = differing; return out;
  }
  const meshes = children as Mesh[];
  const shown = meshes.map((m) => m.visible);
  const pieces = meshes.map((m, i) => (drawn(m) ? i : -1)).filter((i) => i >= 0);
  const only = (keep: readonly number[]): void => { meshes.forEach((m, i) => { m.visible = keep.includes(i); }); };
  const cover = coverages(b, pa, meshes, pieces);
  const explained = new Uint8Array(PIXELS);
  try {
    for (let s = 0; s < pieces.length; s++) {
      for (let t = s + 1; t < pieces.length; t++) {
        const p = pieces[s]!, q = pieces[t]!, mp = cover.get(p)!, mq = cover.get(q)!;
        let touches = false;
        for (let px = 0; px < PIXELS && !touches; px++) if (mp[px] && mq[px] && differs[px]) touches = true;
        if (!touches) continue;
        out.candidates++;
        only([p, q]);
        meshes[p]!.renderOrder = 0; meshes[q]!.renderOrder = 1;
        const pFirst = shoot(b, pa);
        meshes[p]!.renderOrder = 1; meshes[q]!.renderOrder = 0;
        const qFirst = shoot(b, pa);
        meshes[p]!.renderOrder = 0; meshes[q]!.renderOrder = 0;
        const foot = diff(pFirst, qFirst, explained);
        if (foot.differing) {
          out.pairs.push({ p, q, textures: [parts[p]!.textureName ?? null, parts[q]!.textureName ?? null],
            nodes: [parts[p]!.node ?? null, parts[q]!.node ?? null], footprint: foot.differing });
        }
      }
    }
  } finally {
    meshes.forEach((m, i) => { m.visible = shown[i]!; m.renderOrder = 0; });
  }
  for (let px = 0; px < PIXELS; px++) if (differs[px] && !explained[px]) out.unexplained++;
  return out;
}

/** One sweep direction: its name, and the copy's pitch and yaw in radians (the roll 0.1, as every view). */
export interface KitDirection { name: string; pitch: number; yaw: number }
const DEG = Math.PI / 180;
/**
 * The kit sweep's twelve directions: yaw every 45 degrees at the scenes' usual pitch (0.3 rad, about 17 degrees), and
 * the four diagonal yaws (45, 135, 225, 315) from 35 degrees above (pitch +35: the model's top turned to the camera) at
 * 45 and 225, and from 35 degrees below (pitch -35) at 135 and 315 -- each diagonal once, above and below twice each.
 */
export const KIT_DIRECTIONS: readonly KitDirection[] = [
  ...[0, 45, 90, 135, 180, 225, 270, 315].map((yaw) => ({ name: `yaw${yaw}`, pitch: 0.3, yaw: yaw * DEG })),
  { name: 'above-yaw45', pitch: 35 * DEG, yaw: 45 * DEG }, { name: 'above-yaw225', pitch: 35 * DEG, yaw: 225 * DEG },
  { name: 'below-yaw135', pitch: -35 * DEG, yaw: 135 * DEG }, { name: 'below-yaw315', pitch: -35 * DEG, yaw: 315 * DEG },
];

export interface KitPair extends OrderPair { kitPair: boolean }
export interface KitRow extends Diff {
  model: string; node: string; kit: Kit; direction: string; unexplained: number; candidates: number; note: string | null;
  pairs: KitPair[]; images: OrderImages | null;
}

/**
 * THE KIT NODES FROM MORE SIDES (a review finding on the arm): the exempt nodes' pieces (`heldOrderExempt`: the thermal
 * scope, the silencer) stay untagged, so against their weapon's tagged rest their order is three's depth key against the
 * group's -- a mixed order that may depend on the view. For every weapon with an exempt packet, per exempt node, with the
 * kit that shows it (`thermal_scope`: the `thermal` kit; `silencer`: the `scope` kit, which `pose` never hides it under,
 * as `compareHeldIsolate` draws it), A against B from `KIT_DIRECTIONS`, the near range; a differing view located by the
 * same pair isolate and bound as `compareHeldOrder` (only differing views, only drawn pieces, only pairs whose coverages
 * overlap on a differing pixel), each pair marked `kitPair` when either packet's node is exempt, and its four images.
 */
export async function compareHeldOrderKit(): Promise<{ backend: string; rows: KitRow[] }> {
  const b = await openBench();
  const rows: KitRow[] = [];
  try {
    const aw = armWorld(b, 'A'), bw = armWorld(b, 'B');
    try {
      for (const model of b.models) {
        const ga = aw.held.get(model), gb = bw.held.get(model), parts = b.map.weapons?.[model]?.parts;
        if (!ga || !gb || !parts) continue;
        const exempt = [...new Set(parts.map((p) => p.node).filter((n): n is string => typeof n === 'string' && heldOrderExempt(n)))];
        for (const node of exempt) {
          const kit: Kit = node === THERMAL_SCOPE_NODE ? 'thermal' : 'scope';
          for (const dir of KIT_DIRECTIONS) {
            const view: View = { kit, side: 0, range: 'near' };
            const turn = { pitch: dir.pitch, yaw: dir.yaw };
            const pa = pose(ga, view, null, null, turn), pb = pose(gb, view, pa.frame, null, turn);
            const xa = shoot(b, pa), xb = shoot(b, pb);
            const differs = new Uint8Array(SIZE * SIZE);
            const d = diff(xa, xb, differs);
            const row: KitRow = { model, node, kit, direction: dir.name, ...d, unexplained: 0, candidates: 0, note: null, pairs: [], images: null };
            rows.push(row);
            if (!d.differing) continue;
            row.images = orderImages(xa, xb, differs).images;
            const found = locatePairs(b, pa, parts, differs, d.differing);
            row.unexplained = found.unexplained; row.candidates = found.candidates; row.note = found.note;
            row.pairs = found.pairs.map((p) => ({ ...p, kitPair: heldOrderExempt(p.nodes[0] ?? undefined) || heldOrderExempt(p.nodes[1] ?? undefined) }));
          }
        }
      }
    } finally {
      aw.view.dispose(); bw.view.dispose();
    }
    return { backend: b.app.backend, rows };
  } finally {
    closeBench(b);
  }
}

export interface IsoRow extends Diff, View { node: string; model: string; meshesA: number; meshesC: number }

/**
 * The thermal scope's node drawn alone (kit `thermal`) and the silencer's node drawn alone (kit `scope`), A against C:
 * those nodes are untagged and unmerged (`heldOrderExempt`), so alone they are today's picture. Only the weapons that
 * carry the node; both sides, both ranges.
 */
export async function compareHeldIsolate(): Promise<{ backend: string; rows: IsoRow[] }> {
  const b = await openBench();
  const rows: IsoRow[] = [];
  try {
    const aw = armWorld(b, 'A'), cw = armWorld(b, 'C');
    try {
      for (const model of b.models) {
        const ga = aw.held.get(model), gc = cw.held.get(model);
        if (!ga || !gc) continue;
        for (const [node, kit] of [[THERMAL_SCOPE_NODE, 'thermal'], [SILENCER_NODE, 'scope']] as [string, Kit][]) {
          const nodeMeshes = (g: Object3D): number => { let n = 0; g.traverse((o) => { if (ownMesh(o) && o.userData['node'] === node) n++; }); return n; };
          const meshesA = nodeMeshes(ga), meshesC = nodeMeshes(gc);
          if (!meshesA && !meshesC) continue;
          for (const side of SIDES) {
            for (const range of RANGES) {
              const view: View = { kit, side, range };
              const pa = pose(ga, view, null, node), pc = pose(gc, view, pa.frame, node);
              rows.push({ node, model, ...view, ...diff(shoot(b, pa), shoot(b, pc)), meshesA, meshesC });
            }
          }
        }
      }
    } finally {
      aw.view.dispose(); cw.view.dispose();
    }
    return { backend: b.app.backend, rows };
  } finally {
    closeBench(b);
  }
}

export type LightCase = 'effect' | 'nvg' | 'thermal';
/** A packet covering a pixel: its index in the weapon's stored order, its texture and node. */
export interface LightPacket { index: number; texture: string | null; node: string | null }
/** One differing pixel of B against C under the effect light (`x`, `y` from the bottom left, readPixels' origin). */
export interface LightPixel {
  x: number; y: number; b: [number, number, number]; c: [number, number, number]; covering: LightPacket[];
  explained: boolean;
  /** The pair that reproduces it, and how: `merged` (C's meshes holding the pair, alone) or `order` (B's pair, overlays swapped). */
  by: { p: number; q: number; how: 'merged' | 'order' } | null;
}
/** Where an effect view's differing pixels lie (`locateLight`). */
export interface LightAt { located: number; unexplained: number; pixels: LightPixel[]; note: string | null }
export interface LightRow extends Diff, View { case: LightCase; model: string; overlaysB: number; overlaysC: number; at: LightAt | null }

/** The pixels listed in a `LightAt` (every differing pixel is judged; only these many are printed). */
const LIGHT_AT_LISTED = 20;

const rgbAt = (x: Uint8Array, px: number): [number, number, number] => [x[px * 4]!, x[px * 4 + 1]!, x[px * 4 + 2]!];
const sameAt = (x: Uint8Array, y: Uint8Array, px: number): boolean =>
  x[px * 4] === y[px * 4] && x[px * 4 + 1] === y[px * 4 + 1] && x[px * 4 + 2] === y[px * 4 + 2];

/**
 * The lane's rule for the effect light: a difference is located on a named surface pair, never waved through. For each
 * pixel where B and C differ: the packets whose own coverage (`coverages`, drawn alone, unlit) holds it; where two or more
 * do, each pair of them is drawn alone UNDER THE SAME LIGHT -- B's way (the two meshes, two overlays, in stored order) and
 * C's way (C's meshes that hold the two packets, alone: the merged draw the arm built) -- and, failing that, B's two
 * meshes with their two overlays in the swapped order (the opaque meshes' order kept). The pixel is `explained` when
 * B's pair alone gives B's value there and C's meshes alone, or the swapped order, give C's value. One covering
 * packet, or none, or no pair reproducing both values: unexplained. C's meshes are mapped to packets by the cumulative
 * `heldPieces` of C's children in order (the arm adds its meshes in stored order); when that sum is not the packet
 * count the merged way is skipped and only the order way is tried.
 */
function locateLight(b: Bench, gb: Group, gc: Group, view: View, frame: Frame, parts: readonly { textureName: string | null; node?: string }[],
  xb: Uint8Array, xc: Uint8Array, differs: Uint8Array, shot: (p: Posed, prepare?: (p: Posed) => void) => { pixels: Uint8Array }): LightAt {
  const PIXELS = SIZE * SIZE;
  const at: LightAt = { located: 0, unexplained: 0, pixels: [], note: null };
  const list: number[] = [];
  for (let px = 0; px < PIXELS; px++) if (differs[px]) list.push(px);
  const posedB = pose(gb, view, frame);
  const children = posedB.copy.children;
  if (children.length !== parts.length || !children.every(isMesh)) {
    at.note = 'B is not one mesh a packet (a model pack?): not located'; at.unexplained = list.length; return at;
  }
  const meshesB = children as Mesh[];
  const pieces = meshesB.map((m, i) => (drawn(m) ? i : -1)).filter((i) => i >= 0);
  const cover = coverages(b, posedB, meshesB, pieces);
  // C's children as packet ranges [first, first + heldPieces).
  const rangesC: [number, number][] = [];
  let next = 0;
  for (const child of gc.children) { const n = piecesOf(child); rangesC.push([next, next + n]); next += n; }
  const mergedWay = next === parts.length && gc.children.every(isMesh);
  let fewer = 0, noPair = 0;   // the unexplained pixels by reason, for the note
  const pairs = new Map<string, { bPair: Uint8Array; bSwap: Uint8Array; cPair: Uint8Array | null }>();
  const pairDraws = (p: number, q: number): { bPair: Uint8Array; bSwap: Uint8Array; cPair: Uint8Array | null } => {
    const name = `${p}/${q}`;
    const seen = pairs.get(name);
    if (seen) return seen;
    const alone = (g: Group, keep: (i: number) => boolean): Posed => {
      const posed = pose(g, view, frame);
      posed.copy.children.forEach((m, i) => { if (!keep(i)) m.visible = false; });
      return posed;
    };
    const bPair = shot(alone(gb, (i) => i === p || i === q)).pixels;
    // The swapped overlay order: p's overlays (`./effectLights` makes them siblings of their receiver, on its geometry,
    // `renderOrder` 10) a half step after q's; the opaque meshes keep their own order. Set once the light has made them.
    const swapped = alone(gb, (i) => i === p || i === q);
    const geometryP = (swapped.copy.children[p] as Mesh).geometry;
    const bSwap = shot(swapped, (posed) => {
      for (const o of posed.copy.children) if (isMesh(o) && o.userData['effectLightPass'] === true && o.geometry === geometryP) o.renderOrder += 0.5;
    }).pixels;
    const holds = (i: number): boolean => { const r = rangesC[i]; return !!r && ((p >= r[0] && p < r[1]) || (q >= r[0] && q < r[1])); };
    const cPair = mergedWay ? shot(alone(gc, holds)).pixels : null;
    const made = { bPair, bSwap, cPair };
    pairs.set(name, made);
    return made;
  };
  for (const px of list) {
    const covering = pieces.filter((i) => cover.get(i)![px]);
    let by: LightPixel['by'] = null;
    for (let s = 0; s < covering.length && !by; s++) {
      for (let t = s + 1; t < covering.length && !by; t++) {
        const p = covering[s]!, q = covering[t]!;
        const d = pairDraws(p, q);
        if (!sameAt(d.bPair, xb, px)) continue;
        if (d.cPair && sameAt(d.cPair, xc, px)) by = { p, q, how: 'merged' };
        else if (sameAt(d.bSwap, xc, px)) by = { p, q, how: 'order' };
      }
    }
    const explained = covering.length >= 2 && by !== null;
    if (explained) at.located++; else at.unexplained++;
    if (covering.length < 2) fewer++; else if (!by) noPair++;
    if (at.pixels.length < LIGHT_AT_LISTED) {
      at.pixels.push({ x: px % SIZE, y: Math.floor(px / SIZE), b: rgbAt(xb, px), c: rgbAt(xc, px),
        covering: covering.map((i) => ({ index: i, texture: parts[i]!.textureName ?? null, node: parts[i]!.node ?? null })), explained, by });
    }
  }
  // The note says what happened: null when every pixel is explained; else each reason with its count.
  const reasons: string[] = [];
  if (fewer) reasons.push(`${fewer} px covered by fewer than two packets`);
  if (noPair) reasons.push(`${noPair} px no covering pair reproduces both values`);
  if (noPair && !mergedWay) reasons.push(`C's heldPieces sum ${next} is not the ${parts.length} packets: only the swapped-order way was tried`);
  at.note = at.unexplained === 0 ? null : reasons.join('; ');
  return at;
}

/**
 * B against C for every weapon, side 0, the near range, the `scope` kit, under one condition: `effect`, one effect light
 * placed as the earlier body review placed it (`bodyMergeDiscScene.ts`: `EffectLights` paired onto the weapon's meshes);
 * `nvg`, the night-vision row on all four rows; `thermal`, the thermal row (row 2) as `bodyMergeLens.spec.ts` set it.
 * The lens is set before the worlds are built and cleared after.
 */
export async function compareHeldLight(which: LightCase): Promise<{ backend: string; rows: LightRow[] }> {
  const fx = await import('../src/effectLights');
  const nv = await import('../src/nightVision');
  if (which === 'nvg') nv.setNightVision([0.2, 0.9, 0.3, 12]);
  else if (which === 'thermal') nv.setLensRows([null, null, [0.95, 0.35, 0.1, 20], null]);
  else nv.setLensRows(null);
  const b = await openBench();
  const rows: LightRow[] = [];
  try {
    const bw = armWorld(b, 'B'), cw = armWorld(b, 'C');
    try {
      const view: View = { kit: 'scope', side: 0, range: 'near' };
      // `prepare`: a last change to the posed copy once the light has made its overlays (the locating's swapped order).
      const shot = (p: Posed, prepare?: (p: Posed) => void): { pixels: Uint8Array; overlays: number } => {
        if (which !== 'effect') { prepare?.(p); return { pixels: shoot(b, p), overlays: 0 }; }
        const { mid, r } = p.frame;
        const lights = new fx.EffectLights();
        lights.setReceivers(() => [p.copy]);
        lights.setTexture(null);
        lights.begin({ flags: 0x10 | 0x40 | 0x80, node: null, atContext: false, offset: [0, 0, 0], rgb: [255, 200, 120], opacity: 96, blend: 0x48,
          ranges: [[0, 0, r * 3]], duration: 10 }, [mid.x + r * 0.4, mid.y + r * 0.2, mid.z + r * 0.6], () => true);
        lights.update(1 / 60);
        prepare?.(p);
        try { return { pixels: shoot(b, p), overlays: lights.stats().overlays }; } finally { lights.clear(); }
      };
      for (const model of b.models) {
        const gb = bw.held.get(model), gc = cw.held.get(model), parts = b.map.weapons?.[model]?.parts;
        if (!gb || !gc || !parts) continue;
        const pb = pose(gb, view, null), pc = pose(gc, view, pb.frame);
        const sb = shot(pb), sc = shot(pc);
        const differs = new Uint8Array(SIZE * SIZE);
        const d = diff(sb.pixels, sc.pixels, differs);
        // The effect light's differences located (`locateLight`); the lens rows are held to 0 by the spec, not located.
        const at = which === 'effect' && d.differing ? locateLight(b, gb, gc, view, pb.frame, parts, sb.pixels, sc.pixels, differs, shot) : null;
        rows.push({ case: which, model, ...view, ...d, overlaysB: sb.overlays, overlaysC: sc.overlays, at });
      }
    } finally {
      bw.view.dispose(); cw.view.dispose();
    }
    return { backend: b.app.backend, rows };
  } finally {
    nv.setLensRows(null);
    closeBench(b);
  }
}

/**
 * THE INJECTED FAULT of the red check: the lights' refusal of every run in the posed copy switched off (the run no longer
 * says it is a run) and its member list emptied (`../src/runMembers` `clearRunMembers`: the members are in no scene graph, so
 * there is nothing to hide) -- the landed arm exactly: a run chosen as ONE receiver by the union of its pieces'
 * bounds, once, at the light's begin.
 */
function injectRunFault(p: Posed): void {
  p.copy.traverse((o) => {
    if (o.userData[RUN_DRAW] !== true || !isMesh(o)) return;
    clearRunMembers(o);
    delete o.userData[RUN_DRAW];
  });
}

/**
 * THE HELD-LIGHT EDGE PROBE (product track: a test instrument, no game value; it changes nothing the page does).
 *
 * `../src/effectLights` `begin()` chooses a light's receivers once: each rigid mesh whose OWN bounds meet the light's widest
 * sphere. Merged (arm C), a run of consecutive same-key pieces is ONE mesh and so one receiver with the union of its pieces'
 * bounds; unmerged (arm B: the same stored order, no merge), each piece is a receiver of its own. So a light whose reach
 * takes one piece of a run and not its neighbour at its begin, or a light or weapon that moves after the begin, can light a
 * piece the unmerged draws left unlit. This measures it; it gates on nothing. Arm B is the OFF arm (the order tags the merge
 * landed with are in both, so B against C is the merge alone, as `compareHeldLight`); OFF-AGAIN is arm B drawn a second time
 * under a fresh begin of the same light, the render's own noise.
 *
 * For each disc weapon, each run (a C mesh of two or more pieces), each pair of the run's drawn pieces whose bounding spheres
 * stand apart (`EDGE_PAIRS` of them: the nearest approach and the adjacent pairs, nearest first), the light's reach `R` =
 * the larger of the gap and a quarter of the smaller radius, and, for each of the two pieces as the target `t` (the other
 * `o`): the NEAR place (on the line of the two centres, `o`'s sphere missed by `EDGE_EPS R`, `t`'s met) and the FAR place
 * (beyond `t`, `t`'s sphere met by `EDGE_EPS R`, `o`'s far away: that end of the run); the additive 0x48 and the lerped
 * 0x44; static. The MOVING LIGHT is the same begin at the far place of the first piece, its `where` stepped over the run's
 * line to the far place of the last in `EDGE_STEPS` frames; the MOVING WEAPON is that light held still and the weapon's
 * group moved by the opposite steps (as the page moves a held weapon: its group's transform). Every scenario is drawn off,
 * off-again, on, at 384 x 384 through the page's renderer, in a frame `EDGE_WIDE` times the weapon's so the moves stay in it.
 */
type V3 = [number, number, number];
const EDGE_STEPS = 5;
const EDGE_WIDE = 2;
const EDGE_EPS = 0.002;
const EDGE_AT_LISTED = 12;
const EDGE_BLENDS = [0x48, 0x44] as const;
/** A blend as a row names it; the schedule the result carries names its blends by this same function. */
const edgeBlendName = (blend: number): string => `0x${blend.toString(16)}`;
const EDGE_VIEW: View = { kit: 'scope', side: 0, range: 'near' };

/** `fault`: the red pass -- C's runs are made the receivers again (`injectRunFault`), the landed arm exactly. */
export interface EdgeOptions { weapons: number; pairs: number; fault?: boolean }
export interface EdgeRow {
  weapon: string; run: string; pair: string; scenario: string; blend: string; step: number;
  differing: number; beyondControl: number; largestLevel: number; litOnOnly: number; litOffOnly: number;
  controlDiffering: number; overlaysOff: number; overlaysOn: number; weaponPixels: number; litOff: number; litOn: number;
  /** The positive control's evidence: pixels the light changed (lit frame against the same arm's unlit one) inside the begin piece's own coverage. */
  targetLitOff: number; targetLitOn: number;
  /** The scenario's kind, the piece the light begins on, and the pieces carried as targets (the begin piece; for a moving scenario also the piece it moves to). */
  kind: EdgeKind; target: number; targets: number[];
  /** Per carried target (in `targets` order): pixels this step whose FRONT-MOST piece is the target and that the light changed beyond OFF-twice, in each arm. */
  targetFrontOff: number[]; targetFrontOn: number[];
  /** OFF lit a carried target at this step and ON did not (`lost`), or the reverse (`gained`): failures, never uncontrolled. */
  lost: boolean; gained: boolean;
  /** AT THIS STEP one carried target is seen lit in both arms and the weapon has pixels (`heldEdgeCount.ts`): what every gate reads. */
  controlled: boolean;
  /** The earlier, pooled verdict (a target seen in each arm at ANY step of the scenario), printed beside the new one; no gate reads it. */
  controlledPooled: boolean;
}
export type EdgeKind = 'static-edge' | 'moving-light' | 'moving-weapon';
/**
 * Whether each kind's scenario MOVES (its light or its weapon). `satisfies Record<EdgeKind, boolean>` refuses, at the
 * typecheck, a kind added to `EdgeKind` and not classified here; every scenario's `kind` is an `EdgeKind`.
 */
const EDGE_KIND_MOVES = { 'static-edge': false, 'moving-light': true, 'moving-weapon': true } as const satisfies Record<EdgeKind, boolean>;
/**
 * THE SCHEDULE the edge run uses, returned in its result for the red check's required cells (`heldEdgeCount.ts`
 * `redEdgeVerdict`): the moving kinds, and `EDGE_BLENDS` -- the very array every scenario's blend loop reads -- each named
 * as a row names its blend. Built from the constants, never from the scenarios or rows that came to be.
 */
const EDGE_SCHEDULE: EdgeSchedule = {
  movingKinds: (Object.keys(EDGE_KIND_MOVES) as EdgeKind[]).filter((k) => EDGE_KIND_MOVES[k]),
  blends: EDGE_BLENDS.map(edgeBlendName),
};
export interface EdgeGeom {
  weapon: string; run: string; pair: string; place: string; target: number; other: number;
  spheres: Record<string, { at: V3; r: number }>; gap: number; reach: number; light: V3; metPieces: number[]; metRunMesh: boolean;
}
export interface EdgeAt {
  weapon: string; run: string; scenario: string; blend: string; step: number; located: number; differing: number;
  pixels: { x: number; y: number; off: V3; offAgain: V3; on: V3; unlit: V3; level: number; covering: { index: number; inRun: boolean; metAtBegin: boolean }[] }[];
}
export interface EdgeUntested { weapon: string; run?: string; scenario?: string; reason: string }
export interface EdgeResult {
  header: { renderer: string; backend: string; lightTexture: string; weaponsInDisc: number; weaponsRun: number; view: View; wide: number; steps: number; reachRule: string };
  rows: EdgeRow[]; geoms: EdgeGeom[]; ats: EdgeAt[]; untested: EdgeUntested[]; weaponsWithARun: string[];
  /** The schedule this run used (`EDGE_SCHEDULE`): the red check's required cells are its moving kinds crossed with its blends. */
  schedule: EdgeSchedule;
}

interface EdgeScenario {
  name: string; pair: string; blend: number; reach: number;
  kind: EdgeKind; target: number; targets: number[];
  /** The light's place a step, and the weapon group's offset a step (one entry: held still). */
  light: V3[]; weapon: V3[]; steps: number;
}

const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const v3of = (v: Vector3): V3 => [r4(v.x), r4(v.y), r4(v.z)];
const worldSphere = (m: Mesh): Sphere | null => {
  if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
  return m.geometry.boundingSphere ? new Sphere().copy(m.geometry.boundingSphere).applyMatrix4(m.matrixWorld) : null;
};

/** The same frame, its orthographic box `k` times as wide (the camera's place and the band eye as they were). */
function wideFrame(f: Frame, k: number): Frame {
  const r = f.r * k;
  const camera = new OrthographicCamera(-r, r, r, -r, 0.01, f.r * 8 * k);
  camera.position.copy(f.camera.position); camera.lookAt(f.mid); camera.updateMatrixWorld(true);
  return { ...f, camera };
}

function rendererOf(gl: WebGL2RenderingContext): string {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : `no WEBGL_debug_renderer_info (${String(gl.getParameter(gl.RENDERER))})`;
}

export async function compareHeldEdge(opts: EdgeOptions): Promise<EdgeResult> {
  const fx = await import('../src/effectLights');
  const nv = await import('../src/nightVision');
  nv.setLensRows(null);
  const b = await openBench();
  const rows: EdgeRow[] = [], geoms: EdgeGeom[] = [], ats: EdgeAt[] = [], untested: EdgeUntested[] = [], weaponsWithARun: string[] = [];
  try {
    // The page's own light-texture choice (`../src/effects` `setData`): the map's `light_map.tif`, else the computed spot.
    let texture: EffectTexture | null = null;
    try {
      const data = await effectsFromDisc(new HttpAssetSource('/maps'), 'RUN/MP2.ZDB', 'MP2');
      texture = data.textures.find(([name]) => name.toLowerCase() === 'light_map.tif')?.[1] ?? null;
    } catch { texture = null; }
    const header: EdgeResult['header'] = {
      renderer: rendererOf(b.gl), backend: b.app.backend, lightTexture: texture ? 'light_map.tif (the map\'s EFFE_TXR)' : 'the computed spot (light_map.tif not read)',
      weaponsInDisc: b.models.length, weaponsRun: 0, view: EDGE_VIEW, wide: EDGE_WIDE, steps: EDGE_STEPS,
      reachRule: 'R = max(gap, 0.25 min(radius)); near/far margin 0.002 R',
    };
    const lights = new fx.EffectLights();
    let current: Posed | null = null;
    lights.setReceivers(() => (current ? [current.copy] : []));
    lights.setTexture(texture);
    const lightOf = (blend: number, reach: number): ZAnimLight => ({
      flags: 0x10 | 0x40 | 0x80, node: null, atContext: false, offset: [0, 0, 0], rgb: [255, 200, 120], opacity: 96, blend,
      ranges: [[0, 0, reach]], duration: 10,
    });
    interface Step { pixels: Uint8Array; overlays: number }
    /** One arm's scenario: the light begun at the first place with the weapon at its first offset, then each step. */
    const runArm = (p: Posed, sc: EdgeScenario): Step[] => {
      current = p;
      const out: Step[] = [];
      const at = (k: number): { light: V3; weapon: V3 } => ({ light: sc.light[Math.min(k, sc.light.length - 1)]!, weapon: sc.weapon[Math.min(k, sc.weapon.length - 1)]! });
      const put = (k: number): V3 => { const w = at(k).weapon; p.copy.position.set(w[0], w[1], w[2]); p.scene.updateMatrixWorld(true); return at(k).light; };
      let where = put(0);
      try {
        lights.begin(lightOf(sc.blend, sc.reach), where, () => true, sc.light.length > 1 ? () => where : null);
        for (let k = 0; k < sc.steps; k++) {
          if (k > 0) where = put(k);
          lights.update(1 / 60);
          out.push({ pixels: shoot(b, p), overlays: lights.stats().overlays });
        }
      } finally {
        lights.clear();
        p.copy.position.set(0, 0, 0); p.scene.updateMatrixWorld(true);
        current = null;
      }
      return out;
    };

    const bw = armWorld(b, 'B'), cw = armWorld(b, 'C');
    try {
      const models = opts.weapons > 0 ? b.models.slice(0, opts.weapons) : b.models;
      for (const model of models) {
        const gb = bw.held.get(model), gc = cw.held.get(model), parts = b.map.weapons?.[model]?.parts;
        if (!gb || !gc || !parts) { untested.push({ weapon: model, reason: 'no held group or no parts' }); continue; }
        header.weaponsRun++;
        const pb = pose(gb, EDGE_VIEW, null);
        pb.frame = wideFrame(pb.frame, EDGE_WIDE);
        const pc = pose(gc, EDGE_VIEW, pb.frame);
        if (opts.fault) {
          // The red pass: only a weapon whose C copy has a run to turn back into a receiver can show the fault.
          let runDraws = 0;
          pc.copy.traverse((o) => { if (o.userData[RUN_DRAW] === true) runDraws++; });
          if (runDraws === 0) { untested.push({ weapon: model, reason: 'red pass: no run mesh in C to inject the fault into' }); continue; }
          injectRunFault(pc);
        }
        const meshesB = pb.copy.children.filter(isMesh), meshesC = pc.copy.children.filter(isMesh);
        if (meshesB.length !== parts.length) { untested.push({ weapon: model, reason: 'B is not one mesh a packet (a model pack?)' }); continue; }
        // C's runs: a mesh of two or more pieces, the pieces' indices in stored order by the cumulative `heldPieces`.
        const runs: { first: number; n: number; mesh: Mesh }[] = [];
        let next = 0;
        for (const m of meshesC) { const n = piecesOf(m); if (n >= 2) runs.push({ first: next, n, mesh: m }); next += n; }
        if (next !== parts.length) { untested.push({ weapon: model, reason: `C's heldPieces sum ${next} is not the ${parts.length} packets` }); continue; }
        if (runs.length === 0) { untested.push({ weapon: model, reason: 'no merged run of two or more pieces' }); continue; }

        const unlitCache = new Map<string, Uint8Array>();
        const unlit = (arm: 'B' | 'C', p: Posed, w: V3): Uint8Array => {
          const cell = `${arm}${w.join(',')}`;
          let x = unlitCache.get(cell);
          if (!x) { p.copy.position.set(w[0], w[1], w[2]); p.scene.updateMatrixWorld(true); x = shoot(b, p); p.copy.position.set(0, 0, 0); p.scene.updateMatrixWorld(true); unlitCache.set(cell, x); }
          return x;
        };
        const coverCache = new Map<string, Map<number, Uint8Array>>();
        /** Each drawn packet alone, unlit, at the weapon's offset `w` (B's meshes: the same silhouettes as C's). */
        const coverAt = (w: V3): Map<number, Uint8Array> => {
          const cell = w.join(',');
          let cover = coverCache.get(cell);
          if (!cover) {
            pb.copy.position.set(w[0], w[1], w[2]); pb.scene.updateMatrixWorld(true);
            try { cover = coverages(b, pb, meshesB, drawnIds); } finally { pb.copy.position.set(0, 0, 0); pb.scene.updateMatrixWorld(true); }
            coverCache.set(cell, cover);
          }
          return cover;
        };
        const drawnIds = meshesB.map((m, i) => (drawn(m) ? i : -1)).filter((i) => i >= 0);
        // FRONT-MOST: no id or depth readback exists in this scene, so a pixel's front-most piece is read by a ray through the
        // pixel's centre (the page's orthographic camera) against B's drawn meshes, the weapon at its step offset `w` (the
        // group's pure translation, applied as the opposite shift of the ray); the nearest hit's mesh is the front-most piece.
        const drawnMeshes = drawnIds.map((i) => meshesB[i]!);
        const caster = new Raycaster(), ndc = new Vector2();
        const frontCache = new Map<string, Map<number, boolean>>();
        const frontIs = (w: V3, t: number, px: number): boolean => {
          const cell = `${w.join(',')}|${t}`;
          let seen = frontCache.get(cell);
          if (!seen) { seen = new Map(); frontCache.set(cell, seen); }
          const known = seen.get(px);
          if (known !== undefined) return known;
          ndc.set(((px % SIZE) + 0.5) / SIZE * 2 - 1, (Math.floor(px / SIZE) + 0.5) / SIZE * 2 - 1);
          caster.setFromCamera(ndc, pb.frame.camera);
          caster.ray.origin.addScaledVector(caster.ray.direction, -pb.frame.r * 16);
          caster.ray.origin.set(caster.ray.origin.x - w[0], caster.ray.origin.y - w[1], caster.ray.origin.z - w[2]);
          const first = caster.intersectObjects(drawnMeshes, false)[0];
          const result = first?.object === meshesB[t];
          seen.set(px, result);
          return result;
        };
        let weaponHasPair = false;

        for (const run of runs) {
          const label = `${run.first}-${run.first + run.n - 1}`;
          const ids = Array.from({ length: run.n }, (_, k) => run.first + k).filter((i) => drawn(meshesB[i]!));
          const sph = new Map<number, Sphere>();
          for (const i of ids) { const s = worldSphere(meshesB[i]!); if (s) sph.set(i, s); }
          const runSphere = worldSphere(run.mesh);
          // The pairs whose spheres stand apart: the nearest approach, then the adjacent ones, nearest first, `opts.pairs` of them.
          const all: { a: number; b: number; gap: number; adjacent: boolean }[] = [];
          for (let s = 0; s < ids.length; s++) for (let t = s + 1; t < ids.length; t++) {
            const sa = sph.get(ids[s]!), sb = sph.get(ids[t]!);
            if (!sa || !sb) continue;
            const gap = sa.center.distanceTo(sb.center) - sa.radius - sb.radius;
            if (gap > 0) all.push({ a: ids[s]!, b: ids[t]!, gap, adjacent: t === s + 1 });
          }
          if (all.length === 0) { untested.push({ weapon: model, run: label, reason: `no two of the run's ${ids.length} drawn pieces have spheres that stand apart` }); continue; }
          all.sort((x, y) => x.gap - y.gap);
          const chosen = [all[0]!, ...all.filter((x, i) => i > 0 && x.adjacent)].slice(0, Math.max(1, opts.pairs));
          weaponHasPair = true;

          for (const pr of chosen) {
            const sa = sph.get(pr.a)!, sb = sph.get(pr.b)!;
            const R = Math.max(pr.gap, 0.25 * Math.min(sa.radius, sb.radius)), eps = EDGE_EPS * R;
            const pairName = `${pr.a}+${pr.b}`;
            const metAt = (at: Vector3): { pieces: number[]; run: boolean } => {
              const reach = new Sphere(at, R);
              return { pieces: ids.filter((i) => sph.get(i)?.intersectsSphere(reach)), run: !!runSphere?.intersectsSphere(reach) };
            };
            // The place beside `t` (the target) on the line to `o`: near (o's sphere just missed) or far (t's just met, the end).
            const place = (kind: 'near' | 'far', t: number, o: number): Vector3 => {
              const st = sph.get(t)!, so = sph.get(o)!;
              const u = so.center.clone().sub(st.center).normalize();
              return kind === 'near' ? so.center.clone().addScaledVector(u, -(R + so.radius + eps)) : st.center.clone().addScaledVector(u, -(R + st.radius - eps));
            };
            const scenarios: EdgeScenario[] = [];
            for (const [t, o] of [[pr.a, pr.b], [pr.b, pr.a]] as const) {
              for (const kind of ['near', 'far'] as const) {
                const at = place(kind, t, o), met = metAt(at);
                geoms.push({ weapon: model, run: label, pair: pairName, place: `${kind} ${t}>${o}`, target: t, other: o,
                  spheres: { [`piece${pr.a}`]: { at: v3of(sa.center), r: r4(sa.radius) }, [`piece${pr.b}`]: { at: v3of(sb.center), r: r4(sb.radius) } },
                  gap: r4(pr.gap), reach: r4(R), light: v3of(at), metPieces: met.pieces, metRunMesh: met.run });
                if (!met.pieces.includes(t) || (kind === 'near' && met.pieces.includes(o))) {
                  untested.push({ weapon: model, run: label, scenario: `edge-${kind} ${t}>${o}`, reason: `the place does not meet ${t}${kind === 'near' ? ' and miss ' + o : ''}: met ${met.pieces.join(',') || 'none'}` });
                  continue;
                }
                for (const blend of EDGE_BLENDS) scenarios.push({ name: `edge-${kind} ${t}>${o}`, pair: pairName, kind: 'static-edge', target: t, targets: [t], blend, reach: R, light: [[at.x, at.y, at.z]], weapon: [[0, 0, 0]], steps: 1 });
              }
            }
            // Moving: from the far place of the first piece to the far place of the second, by `EDGE_STEPS` frames.
            const from = place('far', pr.a, pr.b), to = place('far', pr.b, pr.a);
            const lightPath: V3[] = Array.from({ length: EDGE_STEPS }, (_, k) => { const q = from.clone().lerp(to, k / (EDGE_STEPS - 1)); return [q.x, q.y, q.z]; });
            geoms.push({ weapon: model, run: label, pair: pairName, place: `moving ${pr.a}>${pr.b}`, target: pr.a, other: pr.b,
              spheres: { [`piece${pr.a}`]: { at: v3of(sa.center), r: r4(sa.radius) }, [`piece${pr.b}`]: { at: v3of(sb.center), r: r4(sb.radius) } },
              gap: r4(pr.gap), reach: r4(R), light: v3of(from), metPieces: metAt(from).pieces, metRunMesh: metAt(from).run });
            for (const blend of EDGE_BLENDS) {
              scenarios.push({ name: `moving-light ${pr.a}>${pr.b}`, pair: pairName, kind: 'moving-light', target: pr.a, targets: [pr.a, pr.b], blend, reach: R, light: lightPath, weapon: [[0, 0, 0]], steps: EDGE_STEPS });
              scenarios.push({ name: `moving-weapon ${pr.a}>${pr.b}`, pair: pairName, kind: 'moving-weapon', target: pr.a, targets: [pr.a, pr.b], blend, reach: R, light: [lightPath[0]!],
                weapon: lightPath.map((q) => [lightPath[0]![0] - q[0], lightPath[0]![1] - q[1], lightPath[0]![2] - q[2]] as V3), steps: EDGE_STEPS });
            }

            for (const sc of scenarios) {
              const blend = edgeBlendName(sc.blend);
              const off = runArm(pb, sc), offAgain = runArm(pb, sc), on = runArm(pc, sc);
              const made: { row: EdgeRow; beyond: number[]; step: number }[] = [];
              const counted: EdgeStepCounts[] = [];
              const begin = sc.light[0]!, met = new Set(metAt(new Vector3(begin[0], begin[1], begin[2])).pieces);
              for (let k = 0; k < sc.steps; k++) {
                const w = sc.weapon[Math.min(k, sc.weapon.length - 1)]!;
                const cov = coverAt(w);
                const onBegin = (px: number): boolean => { for (const i of met) if (cov.get(i)?.[px]) return true; return false; };
                const xb = off[k]!.pixels, xb2 = offAgain[k]!.pixels, xc = on[k]!.pixels, ub = unlit('B', pb, w), uc = unlit('C', pc, w);
                let weaponPixels = 0, litOff = 0, litOn = 0, tOff = 0, tOn = 0;
                const frontOff = sc.targets.map(() => 0), frontOn = sc.targets.map(() => 0);
                const n = edgePixelCounts();
                for (let px = 0; px < SIZE * SIZE; px++) {
                  const o = px * 4;
                  const d = edgeLevel(xb, xc, o), c = edgeLevel(xb, xb2, o);
                  const offLevel = edgeLevel(xb, ub, o), onLevel = edgeLevel(xc, uc, o);
                  const lightedB = offLevel > 0, lightedC = onLevel > 0;
                  if (ub[o] || ub[o + 1] || ub[o + 2]) weaponPixels++;
                  if (lightedB) { litOff++; if (onBegin(px)) tOff++; }
                  if (lightedC) { litOn++; if (onBegin(px)) tOn++; }
                  // THE TARGET's own pixels: the target alone covers it, no other piece is nearer, and the light changed it in
                  // this arm's own lit frame against its own unlit one by more than OFF-twice's noise at the pixel.
                  const changedB = offLevel > c, changedC = onLevel > c;
                  if (changedB || changedC) {
                    for (let j = 0; j < sc.targets.length; j++) {
                      const t = sc.targets[j]!;
                      if (!cov.get(t)?.[px] || !frontIs(w, t, px)) continue;
                      if (changedB) frontOff[j]!++;
                      if (changedC) frontOn[j]!++;
                    }
                  }
                  countEdgePixel(n, px, d, c, offLevel, onLevel);
                }
                counted.push({ weaponPixels, litOff, litOn, frontOff, frontOn });
                // `controlled`, `lost` and `gained` are set below, once the scenario's control is read.
                made.push({ step: k, beyond: n.beyond, row: {
                  weapon: model, run: label, pair: sc.pair, scenario: sc.name, blend, step: k, differing: n.differing, beyondControl: n.beyond.length, largestLevel: n.largest,
                  litOnOnly: n.onOnly, litOffOnly: n.offOnly, controlDiffering: n.control, overlaysOff: off[k]!.overlays, overlaysOn: on[k]!.overlays,
                  weaponPixels, litOff, litOn, targetLitOff: tOff, targetLitOn: tOn, controlled: false, controlledPooled: false,
                  kind: sc.kind, target: sc.target, targets: sc.targets, targetFrontOff: frontOff, targetFrontOn: frontOn, lost: false, gained: false,
                } });
              }
              // THE CONTROL (`heldEdgeCount.ts` `controlEdgeSteps`): a row is controlled only if AT ITS OWN STEP the light is SEEN
              // on ONE carried target piece in BOTH arms -- in each arm, a pixel whose front-most piece is that target and that
              // the light changed (this arm's lit frame against its own unlit one at the same pose) by more than OFF-twice's
              // noise there -- and the weapon has pixels at the step. An overlapping piece cannot supply it, and neither can
              // another step of the scenario: the earlier verdict, pooled over the scenario's steps, is kept on the row as
              // `controlledPooled` and gates nothing. A row where OFF lit a target and ON did not (`lost`), or the reverse
              // (`gained`), is a FAILURE the spec gates on, never filed as untested.
              const control = controlEdgeSteps(sc.targets, counted);
              for (const m of made) {
                const verdict = control.steps[m.step]!;
                m.row.controlled = verdict.controlled; m.row.controlledPooled = verdict.controlledPooled;
                m.row.lost = verdict.lost; m.row.gained = verdict.gained;
                rows.push(m.row);
                if (!m.row.controlled && !m.row.lost && !m.row.gained) {
                  untested.push({ weapon: model, run: label, scenario: `${sc.name} ${blend} step ${m.step}`,
                    reason: `at step ${m.step} the light changed no front-most pixel of one target piece in both arms (off: ${verdict.seenOff.join(',') || 'none'}, on: ${verdict.seenOn.join(',') || 'none'}; weapon pixels ${m.row.weaponPixels}, lit pixels off ${m.row.litOff} on ${m.row.litOn}, overlays off ${m.row.overlaysOff} on ${m.row.overlaysOn})` });
                }
                if (!m.beyond.length) continue;
                // LOCATE: which packets cover each differing pixel (each drawn alone, unlit, over two clears), the weapon at this step's offset.
                const w = sc.weapon[Math.min(m.step, sc.weapon.length - 1)]!;
                const cover = coverAt(w);
                const k = m.step;
                ats.push({ weapon: model, run: label, scenario: sc.name, blend, step: k, located: m.beyond.length, differing: m.row.differing,
                  pixels: m.beyond.slice(0, EDGE_AT_LISTED).map((px) => ({
                    x: px % SIZE, y: Math.floor(px / SIZE), off: rgbAt(off[k]!.pixels, px), offAgain: rgbAt(offAgain[k]!.pixels, px), on: rgbAt(on[k]!.pixels, px),
                    unlit: rgbAt(unlit('B', pb, w), px), level: Math.max(...[0, 1, 2].map((c) => Math.abs(off[k]!.pixels[px * 4 + c]! - on[k]!.pixels[px * 4 + c]!))),
                    covering: drawnIds.filter((i) => cover!.get(i)![px]).map((i) => ({ index: i, inRun: i >= run.first && i < run.first + run.n, metAtBegin: met.has(i) })),
                  })) });
              }
            }
          }
        }
        if (weaponHasPair) weaponsWithARun.push(model);
      }
    } finally {
      lights.clear();
      bw.view.dispose(); cw.view.dispose();
    }
    return { header, rows, geoms, ats, untested, weaponsWithARun, schedule: EDGE_SCHEDULE };
  } finally {
    nv.setLensRows(null);
    closeBench(b);
  }
}
