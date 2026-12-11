import { segmentHits, surfaceWord, SURFACE_SIDE, SURFACE_SKIP, type Grid, type WorldPoly } from '@s2u/scene';

/**
 * LATER 413 (research 84 section 13, the round's own query; reading, pending review): the polygons a round's flight can
 * meet. The projectile's segment runs in the collision world's batch (`FUN_0031dd90` queues it, `FUN_002d3cf0` runs it)
 * through `FUN_002d3030` at the query class 0 (D:L175299-175312): a polygon with surface-word bit 18 (`m_cameratype` 1 or
 * 3: the camera-only faces) is passed, and the type-2 branch records only a polygon with surface-word bit 1
 * (`SURFACE_SIDE`, `m_ditype` bit 1) set (D:L175350-175352; LATER 413's review).
 *
 * BULLET_LINE_ONE_SIDED_READING (research 386 §3.2, review 3 F2; LATER 1636 leg C): the function's crossing mode is the
 * collider's, not the query's -- `DAT_003df270` 0x20 for a hull collider (its +0x80 bit 1 clear, `FUN_00316e30`
 * D:L215827-215828; D:L175276-175281), which meets a face only from its front (research 281 §4.3) -- so a round's segment
 * is one-sided, as the blast's lines (`./net/blast` `blastSeen`, `./sceneHealth` `blastLine`) and the weapon line
 * (`./weaponLine` WEAPON_LINE_ONE_SIDED_READING, whose census finds the bit set on no map node) are. MEASURED for polygons
 * on clutter: AK-CLUTTER-r0004 (a capture of the original, r0004, MP5; hub record zip sha256 65770b4a...), 9 rounds
 * launched behind a palm or banana trunk polygon's plane never listed it, 12 launched in front always stopped on it
 * (`test/roundOneSided.devdisc.test.ts` fires them). The hull's own nodes and r0004's added ones are the same mode by the
 * reading (the constructor's bit), not yet measured -- the r0004 patch's added nodes included (the controller's ruling
 * (a) on the review's F1, 2026-11-27), where the grenade's flight keeps them two-sided as a named departure
 * (`@s2u/scene` GRENADE_PATCH_NODE_SIDES_READING): a round fired down onto MP72's face-down patch quad passes it
 * (`roundOneSided.devdisc.test.ts`; AK-HULL-r0004 did not fire its patch leg). MEASURED on the hull's own nodes by
 * AK-HULL-r0004 (a capture of the original, r0004; hub D:/s2u-records/AK-HULL-r0004/x/capture/RECORD.md, zip sha256
 * 029e894ff21283aebb345cc52dcf8665621bab96ea67360983b6fe61f7c44f66; 'measured; capture worker not blind to readings;
 * verdicts recounted blind', the recount PASS WITH FINDINGS; not capture-scored): 35 rounds, 69 listed hits, every one a face met against its normal, no exit face listed or charged; a
 * penetrable barrel charges once at its entry (reach 7999.99951 of 10000) and passes unmarked when crossed only from behind
 * (H2). Its one exception is BULLET_FRONT_FACE_SKIP_READING's, below. The round's start lines
 * (`./net/startLine` `roundStartAdmits`) and the page's other round casts (`./fireCore`) take the same side.
 * `segmentHits`' `frontOnly` true is the port's hull test (`crossing`: the Newell plane through p0, the sides on the raw
 * plane through p1); the decoded micro rule is `'blast'` (`blastHits`, with the original's cell walk), which by the
 * reading the round's type-2 record meets too (D:L175350-175353). Measured on MP5 by the review (a dev-disc probe, 6,000
 * random lines): the stop polygon never differed, the stop distance by at most 0.138 u, 2 lines' lists by 3 polygons --
 * kept `true` (the broad phase unchanged); one map only. The bodies (`extra`) are not polygons and keep their own entry.
 * Was 'two-sided-departure' (2026-11-07 to LATER 1636).
 */
export const BULLET_LINE_ONE_SIDED_READING = 'one-sided' as const;

/**
 * BULLET_FRONT_FACE_SKIP_READING (LATER 1641 ROUND-FRONT-FACE-SKIP; the cause unread): which admitted front faces the
 * original's round passes without listing them. AK-HULL-r0004 (above; RESULT 7, trials H2f-1 and H2f-3, 4 rounds, MP64):
 * each round met the FRONT of node lean_to's polygon 0x006b5288 (word 0x44000012, material byte 0 -- MP64's record 0,
 * 'UNKNOWN', penetration 0; normal (0.1227, -0.4708, 0.8736)) 15.50-15.75 u along, listed it in none of the four lists,
 * did not stop there, and went on to the lean_to's FABRIC_HEAVY 0x006b2dbc (24.4 u) and the hillside (93.7 u); the game's
 * own pip ray, the same frames, does list it. The port's round stops on it (a dev-disc probe of H2f-1's line, seat-kill
 * 2026-11-27: `worldmodel/lean_to`, material 0, UNKNOWN, 15.498 u). Candidates, none read: the material-0 / word
 * difference (the listed hits carry material bytes 0x78 and 0x10), the node's flags, its broad phase. 'none': the port
 * passes no admitted front face; a departure the original shows on one polygon, held for LATER 1641.
 */
export const BULLET_FRONT_FACE_SKIP_READING = 'none' as const;

/** LATER 413: whether the round's query admits the polygon (the side bit set, the camera-only bit clear). */
export function roundAdmits(poly: Pick<WorldPoly, 'ditype' | 'ptcount' | 'material' | 'cameratype'>): boolean {
  const w = surfaceWord(poly);
  return (w & SURFACE_SIDE) !== 0 && (w & SURFACE_SKIP) === 0;
}
import { penetrate } from './accuracy';

/**
 * One round's path through the world, headless (web sprint 3, M2: the shared sim). The page's `Fire` (`./fire`) and the
 * multiplayer server both walk a round with it: from where it leaves, along its direction, the whole range, every
 * surface in order through research 84 section 13's penetration (`penetrate`, `HandleIntersections` 0x3c9b70). The
 * server adds the other players' hit volumes as surfaces of their own (`extra`), so a body behind a thin wall is struck
 * by the same rule that marks the wall.
 */

export type Vec3 = [number, number, number];

/** A surface the round struck: where, its normal turned toward the shooter, how far along, and what it is. */
export interface RoundSurface {
  point: Vec3; normal: Vec3; distance: number;
  /** The polygon's `material` byte (the SOILS table), when it is the world's. */
  material?: number;
  /** The polygon's collision owner's path, when it is the world's (MAP-06: the scene destructible it may be). */
  owner?: string;
  /** An extra surface's tag (the server's body hits), when it is not the world's. */
  tag?: unknown;
}

/** A surface the caller adds to the world's (a body's hit volume): distance along the round, and its `PENETRATION`. */
export interface ExtraSurface { distance: number; penetration: number; point: Vec3; normal: Vec3; tag: unknown }

/** Where the round went: the surfaces struck in order, where it stopped (null: in the air) and the segment's end. */
export interface RoundPath { struck: RoundSurface[]; hit: RoundSurface | null; through: RoundSurface[]; end: Vec3 }

/**
 * The round from `from` along the unit `dir` for `reach` units: the world's polygons (`segmentHits`) with their
 * `PENETRATION` (`penetrationOf`), plus `extra`, walked nearest first by `penetrate` with the weapon's `piercing`.
 */
export function roundPath(
  grid: Grid, from: Vec3, dir: Vec3, reach: number,
  penetrationOf: (material: number | undefined) => number, piercing: number,
  extra: readonly ExtraSurface[] = [],
): RoundPath {
  const far: Vec3 = [from[0] + dir[0] * reach, from[1] + dir[1] * reach, from[2] + dir[2] * reach];
  // BULLET_LINE_ONE_SIDED_READING (LATER 1636 leg C): the hull's one-sided test, a face met from its front only.
  const world = segmentHits(grid, from, far, roundAdmits, undefined, true).map((h): RoundSurface & { penetration: number } => {
    // One-sided (above), every hit is entered from the front, so `d > 0` no longer occurs; kept as the guard it was.
    const d = h.normal[0]! * dir[0] + h.normal[1]! * dir[1] + h.normal[2]! * dir[2];
    const normal: Vec3 = d > 0 ? [-h.normal[0]!, -h.normal[1]!, -h.normal[2]!] : [h.normal[0]!, h.normal[1]!, h.normal[2]!];
    return {
      point: [h.point[0]!, h.point[1]!, h.point[2]!], normal, distance: h.t * reach, material: h.poly.material, owner: h.owner.path,
      penetration: penetrationOf(h.poly.material),
    };
  });
  const all = extra.length
    ? [...world, ...extra.map((e) => ({ point: e.point, normal: e.normal, distance: e.distance, tag: e.tag, penetration: e.penetration }))]
      .sort((a, b) => a.distance - b.distance)
    : world;
  const path = penetrate(all, reach, piercing);
  const struck = path.struck.map((i) => {
    const { penetration: _, ...surface } = all[i]!;
    return surface as RoundSurface;
  });
  if (path.through) {
    const end: Vec3 = [from[0] + dir[0] * path.range, from[1] + dir[1] * path.range, from[2] + dir[2] * path.range];
    return { struck, hit: null, through: struck, end };
  }
  const hit = struck[struck.length - 1] ?? null;
  return { struck, hit, through: struck.slice(0, -1), end: hit ? [...hit.point] : far };
}
