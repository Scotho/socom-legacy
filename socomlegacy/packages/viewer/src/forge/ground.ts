import { Matrix4, Vector3 } from 'three';
import type { CollisionOwner, Footprint, GridParams, WorldPoly } from '@s2u/scene';
import type { LoadedMap } from '../loadMap';
import { cellRange, CLUTTER_PATH_ROOT, clutterInstanceCollision, probeGround, uprightFrame, type ClutterPrototype, type Grid } from '@s2u/scene';
import { groundPolygons, packGround, type GroundData } from '../mover';
import { walkOrder } from './hide';
import { archiveStem, parseAssetId } from './layout';
import { contentPieceHull, type ContentMiss, type ContentPiece, type ContentResolver } from '../packs/content/collision';

export type { ContentMiss, ContentPiece, ContentResolver } from '../packs/content/collision';

/**
 * FORGE play (a browser adaptation, no original): the ground the walk stands on in a layout. The mover, the probe and
 * the grid are the test room's (`../mover`, `@s2u/scene`); only what they are given is the forge's -- the base map's own
 * hull (`LoadedMap.ground`), or a blank floor, plus each piece's own collision polygons: the disc's `di` polygons of
 * the prototype (socomlegacy/docs/research/72 §6), lifted from one placement the archive's map makes and carried to the
 * piece's matrix.
 */

/** The blank floor's grid cell (the engine's default dimension, `DEFAULT_GRID_PARAMS`). */
const FLOOR_CELL = 640;

/** One square ground polygon (ditype 3) of side `size` at y = 0, centred on the origin: the blank floor's hull. */
export function floorGround(size: number): GroundData {
  const h = size / 2;
  const cells = Math.ceil(size / FLOOR_CELL);
  const grid: GridParams = { atomCount: 8192, posts: 16, cellDim: FLOOR_CELL, cellsX: cells, cellsZ: cells, originX: -cells * FLOOR_CELL / 2, originZ: -cells * FLOOR_CELL / 2 };
  const points = new Float32Array([-h, 0, -h, h, 0, -h, h, 0, h, -h, 0, h]);
  const floor: WorldPoly = { modelName: 'forge_floor', path: 'forge_floor', region: 0, ditype: 3, material: 0, ptcount: 4, cameratype: 0, points };
  return packGround(grid, [floor], [{ modelName: 'forge_floor', path: 'forge_floor', first: 0, count: 1 }]);
}

/**
 * `model`'s collision polygons in its own model space: the polygons of the hull's nodes at or under its first
 * placement (`paths`; a prototype's `di` may sit on the instance node or on a child of it), taken back through that
 * placement's matrix. Every placement of a prototype can carry the same path (Frostfire's 13 `container_blue01` all
 * name `worldmodel/container_blue01=container_blue01`), and the hull's owners follow the scene walk as the placements
 * do, so the owners under a path are shared out in order: the first placement's are the first equal share. FG-31: the
 * placements are taken in the walk's order (`./hide` `walkOrder`), not the draw entries', so the first share is carried
 * back through the walk's first placement's matrix. Null when none of it has any (a prop with no `di`: nothing to stand
 * on or bump into).
 *
 * LATER 146 (web research 313 section 8.10; reading, pending review): each polygon's `frame` is its collider's frame in
 * that model space (`modelFrame`) -- never the base placement's world frame, which `groundPolygons` gives the base's
 * polygons -- for `layoutGround` to compose with the piece's matrix.
 */
export function prototypePolygons(map: LoadedMap, model: string): WorldPoly[] | null {
  return prototypeCut(map, model)?.polys ?? null;
}

/**
 * `prototypePolygons` and where they were cut from: `clutter` when that placement is one of the archive's `CLUTTER.ZAR`
 * records (its path under `CLUTTER_PATH_ROOT`; `walkOrder` takes the world's placements first), so its own map holds the
 * model solid only as clutter -- another map's is a lent tree (`PieceHull.lentTree`, LATER 3289).
 */
export function prototypeCut(map: LoadedMap, model: string): { polys: WorldPoly[]; clutter: boolean } | null {
  if (!map.ground) return null;
  for (const { prop, index } of walkOrder(map, model)) {
    const entry = map.props[prop]!;
    const path = entry.paths![index]!;
    const owners = map.ground.owners.filter((o) => o.count > 0 && (o.path === path || o.path.startsWith(`${path}/`)));
    if (owners.length === 0) continue;
    // Every placement under this path (in this entry and any other of the same name); this one is the walk's first of them.
    const placements = walkOrder(map, model, path).length;
    const share = placements > 1 && owners.length % placements === 0 ? owners.length / placements : owners.length;
    const all = groundPolygons(map.ground);
    const inverse = new Matrix4().fromArray(entry.matrices, index * 16).invert();
    const polys = owners.slice(0, share).flatMap((o) => {
      const frame = modelFrame(o, path, entry.matrices.subarray(index * 16, index * 16 + 16), inverse);
      return all.slice(o.first, o.first + o.count).map(({ frame: _world, ...p }) => ({ ...p, points: carry(p.points, inverse), ...(frame ? { frame } : {}) }));
    });
    return { polys, clutter: path.startsWith(CLUTTER_PATH_ROOT) };
  }
  return null;
}

/**
 * LATER 146: an owner's collider frame (LATER 142's `CollisionOwner.frame`, row-major as `../climb` `intoFrame` reads it:
 * three's `Matrix4.elements`) in its prototype's model space -- the placement's inverse times the owner's frame. Decided
 * upright by structure, never by a tolerance: the owner the placement node itself (its frame the placement's matrix:
 * the identity in model space), or an owner with no frame under an upright placement, gives none. Where the owner has
 * no frame under a tilted placement, its frame is upright in the world -- a turn about y, a uniform scale and a shift --
 * which moves neither the column nor the cut, so the identity stands in for it. A door's owner carries no `frame` (LATER
 * 142: the walk's is the live world one) but its rest frame (`restFrame`, LATER 146's review F1), read here in its stead:
 * the piece stands still, and the room's raw owners of a library archive carry the same frame as `frame`, so the page's
 * piece and the room's come out alike.
 */
function modelFrame(o: CollisionOwner, path: string, placement: Float32Array, inverse: Matrix4): Float32Array | null {
  const own = o.frame ?? o.restFrame;
  if (o.path === path || (!own && uprightFrame(placement))) return null;
  const local = own ? inverse.clone().multiply(new Matrix4().fromArray(own)) : inverse;
  return Float32Array.from(local.elements);
}

function carry(points: Float32Array, m: Matrix4): Float32Array {
  const out = new Float32Array(points.length);
  const v = new Vector3();
  for (let i = 0; i < points.length; i += 3) {
    v.set(points[i]!, points[i + 1]!, points[i + 2]!).applyMatrix4(m);
    out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z;
  }
  return out;
}

export interface PieceHull {
  /** The piece's owner path (what a probe hit names). */
  owner: string;
  /** Its prototype's polygons in model space (`prototypePolygons`). */
  polys: readonly WorldPoly[];
  /** Its column-major 4x4. */
  m: readonly number[];
  /**
   * Its collision off (`Piece.collision` false): placed with no polygons -- a node drawn with no `di` of its own, as the
   * disc's drawn-only geometry is (research 400: 1.7-5.1% of Desert Glory's drawn faces). Not a cleared `m_hasDI`: the
   * engine computes that bit from the polygons a node owns (`FUN_003130b0` D:L213593-213635, re-run at the level's
   * finalisation; research 422 section 3), so a node with polygons always collides. Absent: its polygons, as before.
   */
  noCollision?: true;
  /**
   * LATER 3289: a model its own map holds solid only as clutter (`prototypeCut` `clutter`), lent to another map as a prop
   * (`lentTreesHome`): solid within `openLentTrees`'s limits, drawn and open past them.
   */
  lentTree?: true;
}

/** The most collision polygons a layout's pieces carry in all: the room's own cap (match `FORGE_PIECE_POLYS_MAX`; a test holds them equal). */
export const PIECE_POLY_BUDGET = 20_000;

/**
 * LATER 3289 (a Forge adaptation, no original; the main controller's decision, 2026-12-22): the most polygons of lent
 * trees (`PieceHull.lentTree`) one grid cell holds, beside `PIECE_POLY_BUDGET` for all the pieces; past either a tree is
 * drawn and open, never a refusal. A ray tests every polygon filed in each cell it crosses (`@s2u/scene` `castRay`), so
 * the cell and not the layout's sum is what it costs. A 20-unit ray, on the scene code alone (no room; an i7-14700K with
 * other work running, 2026-12-22): the busiest cells of the disc's 22 multiplayer maps (526 to 3,232 polygons) 22 to
 * 326 us; 1,600 of these in one cell 79 to 136 us, 3,200 211 to 254 us; 2,000 trees of 8 in 600 x 600 about 4,700 us.
 */
export const LENT_TREE_CELL_POLYS_ADAPTATION = 1_600;
/**
 * A footprint is read to this, and one of it wider on each side, before its cells are taken: a pose rounded in its last
 * bits is counted the same, and no cell the grid files the tree in is missed (`buildGrid` reads the unrounded one).
 */
const LENT_TREE_PLACE_STEP = 1 / 256;

/**
 * LATER 3289: the archive whose clutter-only models are solid in the room as they are, outside `openLentTrees` -- the
 * base's own (a blank floor's library's), whose hull the room holds whole. None for an authored map: its room reads its
 * library as it reads any other archive (match `composeContentForgeSimMap`).
 */
export function lentTreesHome(base: { kind: string; archive?: string; library?: string }): string | null {
  const own = base.kind === 'map' ? base.archive : base.kind === 'blank' ? base.library : undefined;
  return own ? archiveStem(own).toUpperCase() : null;
}

/**
 * A disc prop's hull as every composer hands it to `layoutGround` -- the page, the room, an authored map's, the starters'
 * checks: `clutter` is `prototypeCut`'s word on `polys`, and a clutter cut off any archive but the base's own
 * (`lentTreesHome`) is a lent tree. The one place that choice is made.
 */
export function propHull(base: Parameters<typeof lentTreesHome>[0], asset: string, cut: { polys: readonly WorldPoly[]; clutter: boolean },
  at: { owner: string; m: readonly number[]; noCollision?: boolean }): PieceHull {
  const lent = cut.clutter && parseAssetId(asset)?.archive.toUpperCase() !== lentTreesHome(base);
  return { owner: at.owner, polys: cut.polys, m: at.m, ...(at.noCollision ? { noCollision: true as const } : {}), ...(lent ? { lentTree: true as const } : {}) };
}

/** The polygons a piece gives the hull (`layoutGround`), as the room counts them. */
function polysIn(entry: PieceHull | ContentPiece | ClutterPieceHull, resolveContent: ContentResolver | null): number {
  if ('clutter' in entry) return entry.clutter?.owners.reduce((n, o) => n + o.polys.length, 0) ?? 0;
  if ('content' in entry) {
    const got = contentPieceHull(entry, resolveContent);
    return 'missing' in got ? 0 : got.hull?.polys.length ?? 0;
  }
  return entry.noCollision ? 0 : entry.polys.length;
}

/**
 * LATER 3289: the lent trees (`PieceHull.lentTree`) that stay open, by their places in `pieces`. Every other piece is
 * charged to `PIECE_POLY_BUDGET` first; the trees, in the layout's order, take what is left while each grid cell they
 * cover holds at most `LENT_TREE_CELL_POLYS_ADAPTATION` of their polygons. Pure, of the layout and the base's grid alone,
 * and called by `layoutGround` only: the page and the room open the same ones. It never refuses a layout.
 */
export function openLentTrees(params: GridParams, pieces: readonly (PieceHull | ContentPiece | ClutterPieceHull)[], resolveContent: ContentResolver | null = null): Set<number> {
  const open = new Set<number>();
  const lent = (e: PieceHull | ContentPiece | ClutterPieceHull): e is PieceHull => 'lentTree' in e && e.lentTree === true && !e.noCollision && e.polys.length > 0;
  if (!pieces.some(lent)) return open;
  let left = PIECE_POLY_BUDGET - pieces.reduce((n, e) => n + (lent(e) ? 0 : polysIn(e, resolveContent)), 0);
  const grid = { params, invCellDim: Math.fround(1 / params.cellDim) } as Grid;   // all `cellRange` reads
  const held = new Map<number, number>();
  const near = (v: number): number => Math.round(v / LENT_TREE_PLACE_STEP) * LENT_TREE_PLACE_STEP;
  for (const [i, e] of pieces.entries()) {
    if (!lent(e)) continue;
    const n = e.polys.length;
    if (n > left) { open.add(i); continue; }                   // before its points are carried: a big layout's refused trees cost nothing
    const m = new Matrix4().fromArray(e.m as number[]);
    const f: Footprint = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
    for (const p of e.polys) {
      const at = carry(p.points, m);
      for (let k = 0; k < at.length; k += 3) {
        f.minX = Math.min(f.minX, at[k]!); f.maxX = Math.max(f.maxX, at[k]!);
        f.minZ = Math.min(f.minZ, at[k + 2]!); f.maxZ = Math.max(f.maxZ, at[k + 2]!);
      }
    }
    const { x0, x1, z0, z1 } = cellRange(grid, {
      minX: near(f.minX) - LENT_TREE_PLACE_STEP, minZ: near(f.minZ) - LENT_TREE_PLACE_STEP,
      maxX: near(f.maxX) + LENT_TREE_PLACE_STEP, maxZ: near(f.maxZ) + LENT_TREE_PLACE_STEP,
    });
    const cells: number[] = [];
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) cells.push(x + z * params.cellsX);
    if (cells.some((c) => (held.get(c) ?? 0) + n > LENT_TREE_CELL_POLYS_ADAPTATION)) { open.add(i); continue; }
    left -= n;
    for (const c of cells) held.set(c, (held.get(c) ?? 0) + n);
  }
  return open;
}

/**
 * A piece placed as clutter (`Piece.clutter`; research 422 section 3): an instance of its model's master prototype, no
 * node of its own, its collision the engine's for a `CLUTTER.ZAR` record -- every owner of the model's walk
 * (`@s2u/scene` `clutterPrototype`: an instance enters the cells' clutter lists exactly when its model or a child owns
 * polygons, `FUN_002d7b00` D:L177843-177860), carried by the piece's matrix and filed by the master root's box
 * (`clutterInstanceCollision`, `clutterFiled`). It has no collision switch: the model decides it.
 */
export interface ClutterPieceHull {
  /** The instance's root path (`clutterPieceOwner`): its owners are named under it, as a map record's are. */
  owner: string;
  /** Its model's realised walk (`clutterPrototype`); null when the library's scene graph has no such model. */
  clutter: ClutterPrototype | null;
  /** The model's name (the prototype's root, which the owners' paths are taken below). */
  modelName: string;
  /** Its column-major 4x4 (three's `Matrix4.elements`: the record's row-major, row-vector floats as they are). */
  m: readonly number[];
}

/**
 * A layout's clutter instance's root path, `clutter/<model>#piece_<n>` (browser adaptation: the disc's records are
 * numbered by their place in `CLUTTER.ZAR`, `clutter/<model>#<record>`; a layout's have no record, so they are named by
 * the piece's place among the editor's placements instead -- under `CLUTTER_PATH_ROOT`, which the projectile's node
 * sides read as an instance's, GRENADE_INSTANCE_NODE_SIDES_READING).
 */
export const clutterPieceOwner = (model: string, n: number): string => `${CLUTTER_PATH_ROOT}${model}#piece_${n}`;

/**
 * The record's `scale_inverse` for a clutter piece's matrix: 1 / its uniform scale (the length of its first basis row).
 * A record holds one scale (`ClutterInstance.scaleInverse`), so a clutter piece is scaled evenly (`Piece.clutter`,
 * `evenlyScaled`).
 */
export function clutterScaleInverse(m: readonly number[]): number {
  return 1 / Math.hypot(m[0]!, m[1]!, m[2]!);
}

/**
 * The base's hull and every piece's, one ground: the base's owners as they were, then each piece's -- one owner a run of
 * its polygons that share a model-space frame (`prototypePolygons`), all named by the piece. LATER 146 (web research 313
 * section 8.10; reading, pending review): each owner carries its collider's frame, as the base's hull does (LATER 142):
 * the piece's matrix composed with the run's model-space frame, or the piece's matrix alone where the run has none. None
 * when both are upright -- the piece turning about y alone, read exactly off its stored matrix (`uprightFrame`: three's
 * `compose` leaves the four off-axis terms exactly 0 when the quaternion's x and z are), and no model-space frame.
 *
 * FCW-09 (product track; a browser adaptation): a creator pack's piece (`ContentPiece`, its `content` reference) is
 * turned into its `PieceHull` by `resolveContent` through the content provider (`../packs/content/collision`
 * `contentPieceHull`) and composed as any other piece. One left out -- unresolved, or placed other than by a turn about
 * +Y -- adds no polygon and is pushed onto `missing`, the caller's count of pieces left out (as a missing archive is).
 * A disc piece (`PieceHull`) takes exactly the path it took before.
 *
 * LATER 3289: a lent tree past the limits (`openLentTrees`) adds no polygon, and its owner's name goes onto `open`.
 */
export function layoutGround(base: GroundData, pieces: readonly (PieceHull | ContentPiece | ClutterPieceHull)[], resolveContent: ContentResolver | null = null,
  missing?: ContentMiss[], open?: string[]): GroundData {
  const openTrees = openLentTrees(base.grid, pieces, resolveContent);
  const polys = groundPolygons(base);
  const owners: CollisionOwner[] = base.owners.map((o) => ({ ...o }));
  for (const [at, entry] of pieces.entries()) {
    if (openTrees.has(at)) { open?.push(entry.owner); continue; }
    // A clutter piece (`ClutterPieceHull`): composed as the map's own records are (`clutterInstanceCollision`).
    if ('clutter' in entry) {
      if (!entry.clutter) continue;
      const one = clutterInstanceCollision(entry.clutter, entry.modelName, entry.owner, Float32Array.from(entry.m), clutterScaleInverse(entry.m), polys.length);
      polys.push(...one.polys);
      owners.push(...one.owners);
      continue;
    }
    let p: PieceHull;
    if ('content' in entry) {
      const got = contentPieceHull(entry, resolveContent);
      if ('missing' in got) { missing?.push({ owner: entry.owner, content: entry.content, reason: got.missing }); continue; }
      if (!got.hull) continue;
      p = got.hull;
    } else p = entry;
    if (p.polys.length === 0) continue;
    if ('noCollision' in entry && entry.noCollision) continue;   // collision off: placed with no polygons (`PieceHull.noCollision`)
    const m = new Matrix4().fromArray(p.m as number[]);
    let run: Float32Array | undefined | null = null;
    for (const { frame: local, ...poly } of p.polys) {
      if (run === null || local !== run) {
        run = local;
        const frame = local ? Float32Array.from(m.clone().multiply(new Matrix4().fromArray(local)).elements) : uprightFrame(p.m) ? null : Float32Array.from(p.m);
        owners.push({ modelName: poly.modelName, path: p.owner, first: polys.length, count: 0, ...(frame ? { frame } : {}) });
      }
      owners[owners.length - 1]!.count++;
      polys.push({ ...poly, path: p.owner, points: carry(poly.points, m) });
    }
  }
  return packGround(base.grid, polys, owners, base.defaultMaterial);   // FLE-2: the map's default soil
}

/**
 * Where Play stands the SEAL when no spawn marker is placed: the highest floor under the first of `around` (x, z)
 * that has one at or below `below` (the camera, the disc's slot, the map's middle); else the centre of the hull's first
 * ground polygon (what the walk can stand on, ditype bit 0). Null when the hull has no ground at all. A map with no
 * measured opening stand opens its camera off its own extent (`../matchCore` `standOf`), with nothing under it.
 */
export function standingSpot(grid: Grid, ground: GroundData, around: readonly (readonly [number, number])[], below = Infinity): [number, number, number] | null {
  for (const [x, z] of around) {
    const y = probeGround(grid, x, z).map((h) => h.y).filter((h) => h <= below).sort((a, b) => b - a)[0];
    if (y !== undefined) return [x, y, z];
  }
  for (const p of groundPolygons(ground)) {
    if ((p.ditype & 1) === 0 || p.ptcount < 3) continue;
    let x = 0, z = 0;
    for (let i = 0; i < p.ptcount; i++) { x += p.points[i * 3]!; z += p.points[i * 3 + 2]!; }
    x /= p.ptcount; z /= p.ptcount;
    const y = probeGround(grid, x, z).map((h) => h.y).sort((a, b) => b - a)[0];
    if (y !== undefined) return [x, y, z];
  }
  return null;
}
