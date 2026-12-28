import { isGroundSurface, isLiquidSurface, planeHeightAt, polygonNormal, surfaceWord, SURFACE_GROUND, SURFACE_SKIP, type WorldPoly } from './collision';
import { cellAt, type CollisionObject, type CollisionOwner, type Grid } from './grid';

/**
 * The engine's ground probe, over the grid (`grid.ts`): what stands under a point, and which of it is the floor.
 *
 * The call chain is research 23 section 1.1's, read off the decomp and replayed against 1,152 recorded actor rows
 * by research 24 section 3 (median residual 0.004):
 *
 * 1. **The query** (`FUN_002d3cf0` -> `FUN_002d3030`). A type-1 record is a vertical line `(x, +-50000, z)`. It
 *    marks the one cell holding `(x, z)` and walks that cell's atoms, testing each model: the gate (`m_active`,
 *    `m_hasDI`, the layer against the record's mask), the model's bbox, then its surfaces in order -- a surface
 *    with bit 18 set is skipped, a type-1 probe wants bit 0 -- and **the loop stops at the model's first hit**.
 *    The recursion into children (`+0x70`) is the grid's collision owners here: `collisionOwners` gives every
 *    realised node that carries polygons its own owner, linked into the cells its polygons cover.
 *    **The line is cast from the top, one-sided** (`firstHit`; research 281 s8): a node's polygon whose own normal
 *    points down is a back face from above and is never a candidate.
 * 2. **The selection** (`FUN_005b5d40`): the highest candidate at or under the origin's y + 1, else the lowest;
 *    rejected when it is more than 20 over the actor's feet. The origin is the actor's x, z and its y plus the
 *    root bone's lift, about 5 (research 23 section 1.2: +4.7 / +5.5 in the images; research 24 takes 5). Only x
 *    and z reach the query; y only feeds this window.
 *
 * **World space, not model space.** The engine carries the line into each model's space with the inverse of the
 * model's matrix (`FUN_00308160`, `FUN_003085c0`), tests it there, and carries the hit back (`vcallms 0x80`). The
 * viewer keeps its polygons in world space (`worldCollision`, the same composed matrices) and tests the world line
 * against them. An invertible affine map preserves which polygon a line crosses and where, so the two find the
 * same polygons at the same points; what differs is float rounding, far below the selection window. The line's
 * +-50000 is every height on every map either way.
 *
 * **The bbox reject** (`FUN_003124f0`, the model-space line against the node's bbox) is the owner's footprint
 * here: every `di` polygon of all 22 maps lies inside its own node's `nparams` bbox in x and z (measured
 * 2026-09-28), so the reject can only drop a line that misses every polygon of the node, and the footprint test
 * drops the same lines and no others.
 *
 * **What is not modelled**, because the viewer has none of it: the self skip (`+0x3c`) and the characters flag
 * (`*(top+0xa1) & 4`), which concern actors; the material table's VOLUMETRIC and LIQUID candidates
 * (`0x44f358[m]+0x3c`, from the SOILS reader, which is not in a map's archive -- no Frostfire ground polygon uses
 * one, research 24 section 1.2); and `CDIBBox` surfaces, which on disc do not exist (socomlegacy/docs/research/72 section 6).
 */

/** One candidate (research 23 section 1.3's 0x20-byte slot): the hit, its surface, its normal and its model. */
export interface Hit {
  x: number;
  /** The height of the surface's plane at (x, z). */
  y: number;
  z: number;
  /**
   * The surface's unit normal, world space, pointing up (`n_y > 0`): the polygon's own on a node's hit (`firstHit`),
   * turned up on an owner made without a node (`GRAPHLESS_OWNER_SIDES_ADAPTATION`).
   */
  normal: [number, number, number];
  poly: WorldPoly;
  owner: CollisionOwner;
}

/**
 * The record's layer mask (`+0x44`, research 23 section 1.3) when it takes every layer: the constructor's default
 * (r0004 D4:L201046), and `SetMask` over `GetRegion` when the actor has no last polygon (`FUN_002f91a0`
 * D4:L200803-200813 returns all-ones with none; `FUN_002f9650` D4:L200995-201004; LATER 1005, `regionMask`).
 */
export const ALL_LAYERS = 0xffffffff;
/**
 * LATER 1005 (reading, pending review; research 382 s10): a record's layer mask from a stood-on polygon's region word --
 * `DiIntersect::SetMask` (`FUN_002f9650`, r0004 D4:L200995-201004; r0001 `FUN_002dc660` D:L180480-180490) over
 * `IntersectStruct::GetRegion` (`FUN_002f91a0`, D4:L200803-200813; r0001 `FUN_002dc1b0` D:L180286-180300): no polygon or
 * a word of 0 is every layer, any other word or-ed with 1. The walker's record takes it from the last altitude pick's
 * polygon (`FUN_005b6620` D4:L508510-508511); the batch walk tests each model's `1 << m_region_shift` against it
 * (`modelGate`; `FUN_002eff40` D4:L195585-195587, `TestMask` `FUN_002f9610` D4:L200983-200990).
 */
export function regionMask(region: number | null | undefined): number {
  return !region ? ALL_LAYERS : (region | 1) >>> 0;
}
/** The probe origin over the feet (research 24 section 2; research 23 section 1.2 reads +4.7 and +5.5). */
export const PROBE_LIFT = 5;
/** A candidate this far over the origin still counts as under it (`FUN_005b5d40`, research 23 section 1.1). */
export const SELECT_ABOVE = 1;
/** A pick more than this over the actor's feet is rejected (`FUN_005b5d40`, research 23 section 1.1). */
export const REJECT_ABOVE = 20;

/** `tag_NODE_PARAMS` (`zNode/znode.h:78-90`): `m_active` bit 0, `m_hasDI` bit 12, `m_region_shift` bits 13-17. */
const NODE_ACTIVE = 1 << 0, NODE_HAS_DI = 1 << 12, REGION_SHIFT_AT = 13;

/**
 * `FUN_002d3030`'s model gate (research 23 section 1.1): `+0x5c` bit 0 and `+0x5d` bit 4 -- `m_active` and
 * `m_hasDI` of the node's flag word, which sits at `+0x5c` in memory as at +92 in `nparams` -- and the layer
 * test `FUN_002dc620(rec, 1 << m_region_shift)` against the record's mask. An owner inferred without the graph
 * has no flags, and passes. Every node that carries polygons on all 22 maps is active with `m_hasDI` set
 * (counted 2026-09-28), so on the disc's data the gate is the layer test alone.
 */
export function modelGate(owner: CollisionOwner, layers: number = ALL_LAYERS): boolean {
  const flags = owner.flags;
  if (flags === undefined) return true;
  if ((flags & NODE_ACTIVE) === 0 || (flags & NODE_HAS_DI) === 0) return false;
  const layer = (flags >>> REGION_SHIFT_AT) & 31;
  return ((layers >>> layer) & 1) === 1;
}

/**
 * Whether (x, z) is inside a polygon's footprint, edges included: the vertical line crosses it. A convex
 * polygon's edges all turn one way round a point inside it; either winding is taken here, as research 24 section 2
 * took it. Which winding the ground probe takes is `firstHit`'s test of the polygon's own normal (research 281 s8);
 * the water line (`probeWater`) still takes either.
 */
function lineCrosses(points: Float32Array, x: number, z: number): boolean {
  const n = points.length / 3;
  let left = false, right = false;
  for (let i = 0; i < n; i++) {
    const a = i * 3, b = ((i + 1) % n) * 3;
    const cross = (points[b]! - points[a]!) * (z - points[a + 2]!) - (points[b + 2]! - points[a + 2]!) * (x - points[a]!);
    if (cross > 1e-7) left = true;
    else if (cross < -1e-7) right = true;
    if (left && right) return false;
  }
  return left || right;
}

/** The cached per-polygon facts the probe and the mover read, so a tick does not redo Newell's sum. */
const normals = new WeakMap<WorldPoly, [number, number, number] | null>();
/** The polygons whose OWN normal points down (`polygonNormal`'s y under 0): those `upNormal` turned, kept as it computes. */
const turned = new WeakSet<WorldPoly>();
/** A polygon's unit normal, turned up, computed once. */
export function upNormal(poly: WorldPoly): [number, number, number] | null {
  let n = normals.get(poly);
  if (n === undefined) {
    const raw = polygonNormal(poly.points);
    if (raw !== null && raw[1] < 0) turned.add(poly);
    n = raw === null ? null : raw[1] < 0 ? [-raw[0], -raw[1], -raw[2]] : raw;
    normals.set(poly, n);
  }
  return n;
}

/**
 * MP61-SLIDE-FALL [adaptation: the port's own owners, no original]: an owner the PORT made without a node of a scene
 * graph -- no flag word (`CollisionOwner.flags` absent, as `modelGate` reads it: `collisionRuns`' inferred owners, the
 * Forge's blank floor, its authored solids and its copies of pieces, a content map's regions, a floor built by hand)
 * -- has no collider of the original's and no winding by the original's convention: the Forge's floor
 * (`viewer/src/forge/ground.ts` `floorGround`) is written corner by corner in the order that convention reads as
 * face-DOWN. Such an owner is met from either side with its normal turned up, as every owner was before the fix --
 * which is the original's own TWO-SIDED collider mode (side word 0x30, `+0x80` bit 1: both ways, the hit's normal
 * turned to the line's start; research 281 s4.3), given to owners that carry no collider byte at all. It never
 * changes the game's own hulls: every collider of the disc's 34 maps as `loadSimMap` builds them -- the hull's nodes,
 * r0004's patch nodes, clutter's instances -- carries its node's flag word and is one-sided
 * (`viewer/test/downFaceCensus.devdisc.test.ts`: no owner of any map lacks its flags, and `probeGround` is the
 * one-sided rule at 1,201,817 columns). Kept on the main controller's ruling (2026-12-14). What it costs: the Forge's
 * floors and solids and a content map's regions are met from either side, so a content map can still stand a body on
 * the back of its own geometry. What would retire it: the port's own floors re-wound to face up (the Forge's
 * `floorGround` and solids, content maps' regions as they load, the tests' hand-built floors) and the Forge's copies
 * of disc pieces given their nodes' flags.
 */
export const GRAPHLESS_OWNER_SIDES_ADAPTATION = 'an owner made without a node is met from either side, as the original\'s two-sided collider is' as const;

/**
 * The first hit of one model's polygons in surface order, or null: `FUN_002d3030`'s surface loop.
 *
 * **One-sided, from above** (MP61-SLIDE-FALL, research 281 s8; reading, pending review -- measured on one face by a
 * capture of the original at MP61's ledge, its private record MP61-SLIDE-PC1). The original's column is a SEGMENT
 * cast from y +50000 down to y -50000 (the type-1 branch, r0001 `FUN_002d3030` D:L175113-175123; r0004 `FUN_002eff40`
 * D4:L195604-195614) and each collider is tested in side mode 0x20 unless its `+0x80` bit 1 is set (D:L175151-175158;
 * D4:L195642-195649), in which the polygon test (the class's `+0x14`, D:L175326-175328; r0004 `FUN_002fa140`
 * D4:L201417-201459) meets only a segment that starts in front of the polygon's own normal and ends behind it
 * (research 281 s4.3; research 80, L208). The start is the top, so **a node's polygon is a floor candidate only when
 * its own normal's y is over 0**; one whose own normal points down, however little, is a back face from above: never
 * met, never the model's first hit, and it hides no polygon after it. No node is excepted: bit 1 is on no ground
 * collider of the disc or of r0004's patch (research 281 s8). The one owner taken from either side is the port's own,
 * made without a node (`GRAPHLESS_OWNER_SIDES_ADAPTATION`).
 * The own normal is `polygonNormal`'s (Newell's sum; the sign of the original's plane, research 281 s4.3), cached with
 * `upNormal`'s: a moving owner (`CollisionOwner.sweep`: a door's turn about the vertical, a gate's or a hook's slide)
 * keeps its sign. Until this the probe took every polygon with its normal turned up, either winding: it stood and
 * slid bodies on r0004's down-wound patch faces (MP61's ledge, a fall death; MP1's ceiling under the dredge's deck)
 * and on clutter's undersides -- `viewer/test/downFaceCensus.devdisc.test.ts` counts them on every map.
 */
function firstHit(object: CollisionObject, x: number, z: number): Hit | null {
  // The one decision: a node of the graph is the original's collider, side mode 0x20; an owner made without a node
  // is met from either side (GRAPHLESS_OWNER_SIDES_ADAPTATION, retired when the port's own floors are wound up).
  const node = object.owner.flags !== undefined;
  for (const poly of object.polys) {
    if (!isGroundSurface(poly)) continue;                 // bit 18 skipped, bit 0 wanted (type 1)
    const normal = upNormal(poly);
    if (normal === null || normal[1] < 1e-6) continue;    // a vertical polygon has no one height under a line
    if (node && turned.has(poly)) continue;               // its own normal points down: a back face from above
    if (!lineCrosses(poly.points, x, z)) continue;
    const y = planeHeightAt(poly.points, x, z);
    if (y === null) continue;
    return { x, y: y + 0, z, normal, poly, owner: object.owner };      // + 0: a plane through the origin gives -0
  }
  return null;
}

/**
 * Every candidate under (x, z): the cell's collision atoms in link order, each model gated, its first hit in
 * surface order (research 23 section 1.1). `layers` is the record's mask (`ALL_LAYERS` when the actor has no last
 * hit). The order is the grid's, which the selection does not depend on.
 */
export function probeGround(grid: Grid, x: number, z: number, layers: number = ALL_LAYERS): Hit[] {
  const out: Hit[] = [];
  for (const atom of cellAt(grid, x, z).atoms) {
    const object = atom.object;
    if (object.kind !== 'collision') continue;
    const f = object.footprint;
    if (x < f.minX || x > f.maxX || z < f.minZ || z > f.maxZ) continue;   // the bbox reject (see the file's comment)
    if (!modelGate(object.owner, layers)) continue;
    const hit = firstHit(object, x, z);
    if (hit) out.push(hit);
  }
  return out;
}

/**
 * `FUN_005b5d40`'s pick (research 23 section 1.1 item 9, research 24 section 2): the highest candidate at or under
 * `originY + 1`, else the lowest; null when there is none, or when the pick is more than 20 over `actorY` (the
 * actor matrix's y, the feet; the origin less the lift by default). The window bounds a pick *over* the feet: a
 * floor below is taken however far below it is, which in the game is a fall (research 24 section 7.4).
 */
export function selectFloor(hits: readonly Hit[], originY: number, actorY: number = originY - PROBE_LIFT): Hit | null {
  let under: Hit | null = null, lowest: Hit | null = null;
  for (const h of hits) {
    if (h.y <= originY + SELECT_ABOVE && (under === null || h.y > under.y)) under = h;
    if (lowest === null || h.y < lowest.y) lowest = h;
  }
  const pick = under ?? lowest;
  if (pick === null || pick.y > actorY + REJECT_ABOVE) return null;
  return pick;
}

/**
 * The water surfaces over (x, z), highest first: the water polygons (`MATERIAL_WATER`, bit 0, bit 18 clear) whose
 * footprint holds the point -- `FUN_005b52b0`'s water line (web research 86 section 5).
 */
export function probeWater(grid: Grid, x: number, z: number): number[] {
  const out: number[] = [];
  for (const atom of cellAt(grid, x, z).atoms) {
    const object = atom.object;
    if (object.kind !== 'collision') continue;
    const f = object.footprint;
    if (x < f.minX || x > f.maxX || z < f.minZ || z > f.maxZ) continue;
    for (const poly of object.polys) {
      if (!isLiquidSurface(poly) || (surfaceWord(poly) & (SURFACE_GROUND | SURFACE_SKIP)) !== SURFACE_GROUND) continue;
      const normal = upNormal(poly);
      if (normal === null || normal[1] < 1e-6 || !lineCrosses(poly.points, x, z)) continue;
      const y = planeHeightAt(poly.points, x, z);
      if (y !== null) out.push(y);
    }
  }
  return out.sort((a, b) => b - a);
}

/** The floor an actor with its feet at (x, y, z) stands on: the probe, then the pick from the origin y + 5. */
export function probeFloor(grid: Grid, x: number, y: number, z: number, layers: number = ALL_LAYERS): Hit | null {
  return selectFloor(probeGround(grid, x, z, layers), y + PROBE_LIFT, y);
}
