import { isGroundSurface, planeHeightAt, polygonNormal, type WorldPoly } from './collision';
import type { UndersideBox } from './archUnderside';
import type { CollisionOwner } from './grid';

/**
 * RUINS-TERRACE-WEDGE -- THE OWNER'S DEPARTURE from the original (HUMAN_TASKS H543; the owner, 2026-12-16, in
 * seat-floorgap's seat, to the question "Keep the original's hole in the Ruins terrace (parity, the filed default), or
 * patch it as a departure from the original?", his answer verbatim: "Patch the hole"). NOT parity, and not a reading:
 * the original drops the body there, as below; the port departs on his word. His report (2026-12-16, a match clip of
 * v0.4.42): "falling through the floor" on The Ruins (MP12).
 *
 * What the original does there (captures of the original running, r0004 on the online pair, one machine, unscored by the
 * harness: FLOORGAP-PC1 and FLOORGAP2-PC1, private records; and a READING of why). The terrace's collider
 * `worldmodel/g403` holds, in surface order, a near-vertical wall face under the terrace that is ground-class and whose
 * own normal points a little up (n_y 0.0214; y 43.37 to 73.49, its footprint the sliver x 1385.00 to 1385.65 by z 1690
 * to 1730), and AFTER it the terrace's top (y 86.70 to 86.76, z up to 1710). The ground probe takes a model's FIRST hit
 * in surface order (`probe.ts` `firstHit`; `FUN_002d3030`'s surface loop), so in the wall's footprint under that top --
 * a wedge about half a unit wide, x 1385.0 to 1385.65 narrowing to 1385.33, z 1690 to 1710 -- the model answers the
 * wall (13 to 43 u under the feet by its plane), and never the terrace. In the original a body left still in the wedge
 * falls to the water (1 of 1), a prone crawl across it falls (4 of 4) and a walk along it falls (9 of 9); a standing
 * or crouched walk ACROSS it stays (23 of 23): up to 4 frames in the wedge, a dip of up to 1.33 u (the slow standing
 * walks 0.4 to 1.15, one crouched walk 1.33) and the terrace again on the far side; and a run with the stick let go
 * and crouch pressed carries across (3 of 3). The port, as read, fell in those cases at some facings and sticks and
 * not at others (a still body facing +x, as the capture's did, is pushed out of the wedge where the original's fell):
 * research 462 holds the record, the cases and the cost.
 *
 * The departure: in that owner, each ground-class top face the wall hides gets a face on the top's own plane over the
 * wall's footprint, put in the owner's run just BEFORE the wall, so the model's first hit in the wedge is the terrace.
 * One face on the disc. What it changes: every query that takes a model's first hit from above meets the terrace in
 * the wedge -- the body stands, crawls and walks there with no dip and no fall. What it costs against the original: the
 * walker's dip and snap back across the wedge (up to 4 frames, up to 1.33 u) is gone with the fall, and nothing can
 * drop to the water through it. Nothing else on MP12 is touched (the wall stays a wall; the added face lies within
 * the hidden top's own footprint, on its plane, with its surface fields), and no other map.
 *
 * Where it is applied: `mapCollision` (the page's `loadMap` and the room's `simMapFromBytes`, so the page and the room
 * hold one hull; `divergences: false` builds the hull as read, the original's) and the room's Forge reading of an
 * archive's own hull (`match/src/forgeSimMap.ts` `archiveParts`), beside CROSSROADS-ARCH-UNDERSIDE, so the page's
 * Forge pieces, cut from the page's hull, and the room's stay one.
 */
export const RUINS_TERRACE_WEDGE_OWNER =
  'H543 (the owner, 2026-12-16: "Patch the hole"): on MP12 the terrace holds a body in the wedge where the original drops it to the water' as const;

/** The map the departure is on: The Ruins. */
const RUINS_STEM = 'MP12';

/**
 * RUINS_TERRACE_WEDGE_OWNER's selection (not values of the game's): the collider, the box every vertex of the hiding wall
 * face lies in, and the box every vertex of a hidden top face lies in. On the disc (MP12_GEO.ZED through
 * `worldCollision`): the wall is the triangle (1385.00, 73.49, 1730) (1385.65, 73.49, 1690) (1385.00, 43.37, 1690);
 * the one top it hides is the triangle (1350, 86.70, 1710) (1422.25, 86.76, 1710) (1422.25, 86.76, 1619.92). The
 * boxes are those bounds with a margin of about a tenth of a unit; another test pins
 * the one face the selection adds.
 */
export const RUINS_TERRACE_WEDGE: { readonly owner: string; readonly wall: UndersideBox; readonly top: UndersideBox } = {
  owner: 'worldmodel/g403',
  wall: { minX: 1384.9, maxX: 1385.75, minY: 43.27, maxY: 73.59, minZ: 1689.9, maxZ: 1730.1 },
  top: { minX: 1349.9, maxX: 1422.35, minY: 86.6, maxY: 86.86, minZ: 1619.82, maxZ: 1710.1 },
};

/**
 * A hiding wall (the selection's, not a value of the game's): a floor candidate of the probe -- its own normal's y over
 * 0 -- yet near vertical, its normal's y under this. The disc's reads 0.0214.
 */
const WALL_UP_MAX = 0.1;
/** A hidden top (the selection's): its own normal's y past this. The disc's reads 1.0000. */
const TOP_UP_MIN = 0.99;
/**
 * How far past the wall's footprint box the added face reaches (the selection's, units): so a column on the wall's very
 * edge is inside the added face whatever the rounding. The reach is over the hidden top's own footprint, where the top
 * already answers at the same height: it changes no pick.
 */
const WEDGE_MARGIN = 0.01;

/** Whether every vertex of `points` lies within `box`. */
function within(points: Float32Array, box: UndersideBox): boolean {
  for (let k = 0; k < points.length; k += 3) {
    const x = points[k]!, y = points[k + 1]!, z = points[k + 2]!;
    if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY || z < box.minZ || z > box.maxZ) return false;
  }
  return true;
}

/**
 * The part of the rectangle `minX..maxX` by `minZ..maxZ` inside the convex footprint of `clip` (its points' x and z,
 * either winding), as x, z pairs in order: Sutherland-Hodgman, one pass per edge of `clip`. Empty when they do not meet.
 */
function rectangleInFootprint(minX: number, maxX: number, minZ: number, maxZ: number, clip: Float32Array): [number, number][] {
  const n = clip.length / 3;
  let turn = 0;                                        // twice the footprint's signed area: its winding
  for (let i = 0; i < n; i++) {
    const a = i * 3, b = ((i + 1) % n) * 3;
    turn += clip[a]! * clip[b + 2]! - clip[b]! * clip[a + 2]!;
  }
  if (turn === 0) return [];
  const sign = turn > 0 ? 1 : -1;
  let out: [number, number][] = [[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]];
  for (let i = 0; i < n && out.length > 0; i++) {
    const a = i * 3, b = ((i + 1) % n) * 3;
    const ax = clip[a]!, az = clip[a + 2]!, ex = clip[b]! - ax, ez = clip[b + 2]! - az;
    const side = (p: [number, number]): number => sign * (ex * (p[1] - az) - ez * (p[0] - ax));    // >= 0: inside this edge
    const next: [number, number][] = [];
    for (let k = 0; k < out.length; k++) {
      const p = out[k]!, q = out[(k + 1) % out.length]!;
      const sp = side(p), sq = side(q);
      if (sp >= 0) next.push(p);
      if ((sp > 0 && sq < 0) || (sp < 0 && sq > 0)) {
        const t = sp / (sp - sq);
        next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
    out = next;
  }
  return out;
}

/**
 * The face RUINS-TERRACE-WEDGE adds for one hidden `top` under one hiding `wall`: on the top's plane, over the wall's
 * footprint box (grown by `WEDGE_MARGIN`) where the top's own footprint holds it, facing up, with the top's surface
 * fields (its point count its own). Null when the two do not overlap by a face.
 */
function wedgeFace(wall: WorldPoly, top: WorldPoly): WorldPoly | null {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let k = 0; k < wall.points.length; k += 3) {
    minX = Math.min(minX, wall.points[k]!); maxX = Math.max(maxX, wall.points[k]!);
    minZ = Math.min(minZ, wall.points[k + 2]!); maxZ = Math.max(maxZ, wall.points[k + 2]!);
  }
  const ring = rectangleInFootprint(minX - WEDGE_MARGIN, maxX + WEDGE_MARGIN, minZ - WEDGE_MARGIN, maxZ + WEDGE_MARGIN, top.points);
  if (ring.length < 3) return null;
  let area = 0;
  for (let k = 0; k < ring.length; k++) {
    const p = ring[k]!, q = ring[(k + 1) % ring.length]!;
    area += p[0] * q[1] - q[0] * p[1];
  }
  if (Math.abs(area) < 1e-6) return null;
  const points = new Float32Array(ring.length * 3);
  for (let k = 0; k < ring.length; k++) {
    const [x, z] = ring[k]!;
    const y = planeHeightAt(top.points, x, z);
    if (y === null) return null;
    points[k * 3] = x; points[k * 3 + 1] = y; points[k * 3 + 2] = z;
  }
  const up = polygonNormal(points);
  if (up === null) return null;
  if (up[1] < 0) {                                     // wound to face up, as the top it stands in for
    const turned = new Float32Array(points.length);
    for (let k = 0; k < ring.length; k++) turned.set(points.subarray((ring.length - 1 - k) * 3, (ring.length - k) * 3), k * 3);
    return { ...top, ptcount: ring.length, points: turned };
  }
  return { ...top, ptcount: ring.length, points };
}

/**
 * The hull with RUINS-TERRACE-WEDGE applied (RUINS_TERRACE_WEDGE_OWNER; `mapCollision` calls it before the clutter is
 * appended, `archiveParts` on the room's Forge reading of an archive): on MP12, in the named owner's run, each
 * ground-class top face that lies after the hiding wall face gets its `wedgeFace` put in just before that wall
 * (`CollisionOwner.added` counts them, in `count`), every later owner's `first` moved on by the faces put in before it.
 * Any other stem, or an MP12 whose owner or faces are not found as selected, comes back as given.
 */
export function ruinsTerraceWedgePatch(polys: WorldPoly[], owners: CollisionOwner[], stem: string): { polys: WorldPoly[]; owners: CollisionOwner[] } {
  if (stem.toUpperCase() !== RUINS_STEM) return { polys, owners };
  // The added faces, keyed by the index of the wall they go in before.
  const before = new Map<number, WorldPoly[]>();
  for (const o of owners) {
    if (o.path !== RUINS_TERRACE_WEDGE.owner || o.count === 0) continue;
    const end = o.first + o.count;
    for (let i = o.first; i < end; i++) {
      const wall = polys[i]!;
      const wallUp = polygonNormal(wall.points)?.[1] ?? 0;
      if (!isGroundSurface(wall) || !(wallUp > 0 && wallUp < WALL_UP_MAX) || !within(wall.points, RUINS_TERRACE_WEDGE.wall)) continue;
      const faces: WorldPoly[] = [];
      for (let j = i + 1; j < end; j++) {
        const top = polys[j]!;
        if (!isGroundSurface(top) || !((polygonNormal(top.points)?.[1] ?? 0) > TOP_UP_MIN) || !within(top.points, RUINS_TERRACE_WEDGE.top)) continue;
        const face = wedgeFace(wall, top);
        if (face) faces.push(face);
      }
      if (faces.length) before.set(i, faces);
    }
  }
  if (before.size === 0) return { polys, owners };
  const out: WorldPoly[] = [];
  const shiftAt: number[] = new Array(polys.length);           // the faces put in before index i's own wall, if it is one
  let shift = 0;
  for (let i = 0; i < polys.length; i++) {
    shiftAt[i] = shift;
    const faces = before.get(i);
    if (faces) { out.push(...faces); shift += faces.length; }
    out.push(polys[i]!);
  }
  return {
    polys: out,
    owners: owners.map((o) => {
      const first = o.first + (o.first < polys.length ? shiftAt[o.first]! : shift);
      let added = 0;
      if (o.path === RUINS_TERRACE_WEDGE.owner) for (const [i, faces] of before) if (i >= o.first && i < o.first + o.count) added += faces.length;
      return added ? { ...o, first, count: o.count + added, added: (o.added ?? 0) + added } : first === o.first ? o : { ...o, first };
    }),
  };
}
