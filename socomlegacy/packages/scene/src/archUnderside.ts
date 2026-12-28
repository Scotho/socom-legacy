import { polygonNormal, type WorldPoly } from './collision';
import type { CollisionOwner } from './grid';
import type { ClutterPrototype } from './clutterCollision';

/**
 * CROSSROADS-ARCH-UNDERSIDE -- THE OWNER'S DEPARTURE from the original (MISSION OT.R236 (1), the owner, 2026-12-10, his
 * choice verbatim: "Solid for everything"; his word on the Forge's copies, verbatim: "sure on the arch", R1690; research
 * 171 s11). NOT parity, and not a reading: the original lets all of it through, as below; the port departs on his word.
 * A player's report (2026-12-04): grenades going off under Crossroads' arch walkways kill the players standing on them,
 * and rounds go up through them too.
 *
 * What the original does there (a READING, research 281 s4.3 and research 171 s11; no capture of it): the hull's
 * colliders clear their `+0x80` bit 1 (`FUN_00316e30` D:L215827-215828), so a query starts each in side mode 0x20
 * (`FUN_002d2890` D:L174831-174837) and meets a face only entered from its front. Crossroads (MP72) has two bridge arches,
 * `worldmodel/seal_demo_1` and `worldmodel/terrorist_demo_1`, the one model each (research 171 s3). Each arch's intact
 * owner holds six faces facing up -- the walkway's floor at 89.5 (two) and the parapets' tops at 97.38 (four), 47 u and
 * more over the street at 42.5 -- and under the walkway nothing facing down: the arch's ceiling is drawn, not collided
 * (MP72_GEO.ZED through `worldCollision`; `viewer/test/crossroadsArchUnderside.disc.test.ts`). So from the street under
 * the arch a round's line (`segmentHits(..., true)`), a blast's (`'blast'`), a thrown grenade's or a launched round's
 * flight (`gridCast`, one-sided on a hull node), the third-person camera's probe and the walk's overhead casts
 * (`cameraClassClear`: the jump's and the headroom's) all pass up through the walkway.
 *
 * The departure: each of the owner's upward faces gets a twin facing down -- the same points, the winding reversed --
 * appended to the arch's own intact owner (`.../arch=arch/healthy`), so the twins are switched with the bridge (its
 * destruction takes the healthy owner away, the twins with it; the round's reset brings both back). Every query that
 * meets a face one-sided now meets the walkway from below as it does from above; a two-sided query (the bots' sight,
 * the eye's aim pick) met it from below already and is unchanged.
 *
 * The SEAL flat (the same player's screenshots, 2026-12-05: "under the archway ... grenades are getting through and kill
 * people above"): the building `worldmodel/b1_wc04` stands over a covered passage, entered from an arch at its south end,
 * walled on the east and the north (the north wall shuts off the space under the flat's stairs) and arcaded on the west.
 * The passage's ceiling is one face facing up, at 87.78, x 1329.3-1359.9, z 1704.7-1877.3, 45 u over the street (42.5), and the flat's
 * floor (`.../di_extfloor_b1_wc04`, 89.72) lies over it, with nothing between them and the street facing down: so from
 * the passage, or from the street beside it in through the arcade, a blast or a round went up into the flat. That one
 * face gets its downward twin, in its own owner (`CROSSROADS_SEAL_FLAT_CEILING_OWNER`, chosen by the box every
 * vertex lies in); the rest of the building is as read. Nothing else on MP72 is touched, and no other map.
 *
 * Where it is applied: `mapCollision` (the page's `loadMap` and the room's `simMapFromBytes`, so the page and the room
 * hold one hull) and the room's Forge reading of an archive's own hull (`match/src/forgeSimMap.ts` `archiveParts`), so a
 * Forge copy of an arch or of the flat carries the twins in the room as on the page (`viewer/src/forge/ground.ts`
 * `prototypePolygons` cuts a piece's polygons from that hull, its owners' runs whole). A copy of the arch placed as
 * clutter takes its walk from the model itself, not from the hull: `clutterUndersidePatch` gives that walk the same twins
 * (LATER 2433). The flat is a node of the world and no model, so no piece can be a copy of it as clutter.
 */
export const CROSSROADS_ARCH_UNDERSIDE_OWNER =
  'OT.R236 (1): MP72\'s arch walkways and the SEAL flat\'s passage ceiling solid from below for everything, the Forge\'s copies too' as const;

/**
 * The arches' intact owners whose upward faces are twinned (CROSSROADS_ARCH_UNDERSIDE_OWNER): the paths as the hull
 * names them (MP72_GEO.ZED's scene graph through `collisionOwners`; research 171 s3, s4).
 */
export const CROSSROADS_ARCH_WALKWAYS_OWNER: readonly string[] = [
  'worldmodel/seal_demo_1/arch=arch/healthy',
  'worldmodel/terrorist_demo_1/arch=arch/healthy',
];

/** World bounds (units) that every vertex of a face lies within. */
export interface UndersideBox { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }

/**
 * The SEAL flat's passage ceiling (CROSSROADS_ARCH_UNDERSIDE_OWNER): owner `worldmodel/b1_wc04`, the upward faces lying
 * wholly within the box -- on the disc, the one face at 87.78 (x 1329.3-1359.9, z 1704.7-1877.3: MP72_GEO.ZED through
 * `worldCollision`). The box is a selection, not a value of the game's: those bounds with a margin under 1 u on each
 * side (y 87.5-88 around 87.78), so the flat's floor at 89.72 and every other face of the building stay out; the disc
 * test pins the one face it selects (`viewer/test/crossroadsArchUnderside.disc.test.ts`).
 */
export const CROSSROADS_SEAL_FLAT_CEILING_OWNER: { readonly owner: string; readonly box: UndersideBox } = {
  owner: 'worldmodel/b1_wc04',
  box: { minX: 1329, maxX: 1360.5, minY: 87.5, maxY: 88, minZ: 1704, maxZ: 1878 },
};

/** The map the departure is on: Crossroads. */
const CROSSROADS_STEM = 'MP72';

/**
 * An upward face (CROSSROADS_ARCH_UNDERSIDE_OWNER's selection, not a value of the game's): its normal's y past this --
 * the arch's six and the flat's ceiling read 1.00 on the disc; the arch's slanted faces, -0.34 to -0.98, face down already.
 */
const UP = 0.99;

/** `points` with its winding reversed: the same polygon, facing the other way. */
function reversed(points: Float32Array): Float32Array {
  const n = points.length / 3, out = new Float32Array(points.length);
  for (let i = 0; i < n; i++) out.set(points.subarray((n - 1 - i) * 3, (n - i) * 3), i * 3);
  return out;
}

/** Whether every vertex of `points` lies within `box`. */
function within(points: Float32Array, box: UndersideBox): boolean {
  for (let k = 0; k < points.length; k += 3) {
    const x = points[k]!, y = points[k + 1]!, z = points[k + 2]!;
    if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY || z < box.minZ || z > box.maxZ) return false;
  }
  return true;
}

/** `polys`' upward faces' downward twins (those within `box`, when one is given). */
function twinsOf(polys: readonly WorldPoly[], box: UndersideBox | null): WorldPoly[] {
  return polys.filter((p) => (polygonNormal(p.points)?.[1] ?? 0) > UP && (box === null || within(p.points, box)))
    .map((p): WorldPoly => ({ ...p, points: reversed(p.points) }));
}

/**
 * A model's clutter walk (`./clutterCollision` `clutterPrototype`) with CROSSROADS-ARCH-UNDERSIDE applied, for the Forge's
 * own clutter (`Piece.clutter`): on MP72 the arch's intact owner -- the walkways' (CROSSROADS_ARCH_WALKWAYS_OWNER) below the
 * model's root, `arch/healthy` -- gets its upward faces' downward twins at the end of its run, as its copy placed as a
 * prop has them. Any other stem or model, or none, comes back as given.
 */
export function clutterUndersidePatch(walk: ClutterPrototype | null, stem: string): ClutterPrototype | null {
  if (!walk || stem.toUpperCase() !== CROSSROADS_STEM) return walk;
  const named = new Set(CROSSROADS_ARCH_WALKWAYS_OWNER.map((path) => path.slice(path.indexOf('=') + 1)));
  if (!walk.owners.some((o) => named.has(o.path))) return walk;
  return { ...walk, owners: walk.owners.map((o) => (named.has(o.path) ? { ...o, polys: [...o.polys, ...twinsOf(o.polys, null)] } : o)) };
}

/**
 * The hull with CROSSROADS-ARCH-UNDERSIDE applied (CROSSROADS_ARCH_UNDERSIDE_OWNER; `mapCollision` calls it before the
 * clutter is appended, `archiveParts` on the room's Forge reading of an archive): on MP72, each
 * named owner's upward faces' downward twins (the SEAL flat's: only those within its box) appended at the end of the
 * owner's run (`CollisionOwner.added` counts them), every later owner's `first` moved on by the faces added before it.
 * Any other stem, or an MP72 whose owners are not found as named, comes back as given.
 */
export function archUndersidePatch(polys: WorldPoly[], owners: CollisionOwner[], stem: string): { polys: WorldPoly[]; owners: CollisionOwner[] } {
  if (stem.toUpperCase() !== CROSSROADS_STEM) return { polys, owners };
  // Each named owner, with the box its twinned faces must lie in (null: all its upward faces).
  const named = new Map<string, UndersideBox | null>(CROSSROADS_ARCH_WALKWAYS_OWNER.map((path) => [path, null]));
  named.set(CROSSROADS_SEAL_FLAT_CEILING_OWNER.owner, CROSSROADS_SEAL_FLAT_CEILING_OWNER.box);
  // Each named owner's twins, keyed by the index of the owner's last face: they go in right after it.
  const after = new Map<number, WorldPoly[]>();
  for (const o of owners) {
    if (!named.has(o.path) || o.count === 0) continue;
    const box = named.get(o.path)!;
    const twins = twinsOf(polys.slice(o.first, o.first + o.count), box);
    if (twins.length) after.set(o.first + o.count - 1, twins);
  }
  if (after.size === 0) return { polys, owners };
  const out: WorldPoly[] = [];
  const shiftAt: number[] = new Array(polys.length);           // the twins put in before index i
  let shift = 0;
  for (let i = 0; i < polys.length; i++) {
    shiftAt[i] = shift;
    out.push(polys[i]!);
    const twins = after.get(i);
    if (twins) { out.push(...twins); shift += twins.length; }
  }
  return {
    polys: out,
    owners: owners.map((o) => {
      const first = o.first + (o.first < polys.length ? shiftAt[o.first]! : shift);
      const twins = o.count > 0 && named.has(o.path) ? after.get(o.first + o.count - 1) : undefined;
      return twins ? { ...o, first, count: o.count + twins.length, added: twins.length } : first === o.first ? o : { ...o, first };
    }),
  };
}
