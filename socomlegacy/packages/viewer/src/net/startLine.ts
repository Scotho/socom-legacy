/**
 * The lines a round's start is measured on (SVC-23b, research 169 §7 measure 5 (b)): the room's refusal of a start a
 * wall stands before (`room.ts` `startRefused`) and the page's own test of its muzzle before a round leaves it
 * (`../fire` `ray`, LATER 366), one source for both (OT.R80).
 *
 * A check the port added, with no original: the console fires from the posed muzzle wherever it stands, a barrel poked
 * past a post's edge included. OT.R80 (Craig's option 1, 2026-10-23) retires that round, an intended divergence by the
 * owner's ruling: a muzzle these lines meet a wall on sends its round from the head, so the page and the room agree and
 * a round cannot pass the wall the barrel poked through.
 */
import { segmentHits, type Grid, type WorldPoly } from '@s2u/scene';
import { headEye } from '../cameraRig';
import { roundAdmits } from '../round';
import { headPoint, targetHeight, type AimFrame } from './shotCone';

type V3 = [number, number, number];

/** The body a start is measured from: the server's mover at the command (`room.ts` `startBody`), or the page's. */
export type StartBody = Pick<AimFrame, 'feet' | 'yaw' | 'posture' | 'moveRoot' | 'peek' | 'groundNormalY' | 'aimProne'> & {
  /** PRONE_EYE_LOOK: the look's pitch (degrees, up positive) the prone eye rises by; absent, level. */
  pitch?: number;
};

/**
 * The two points a start's lines leave from: the head (`headPoint`) kept on the body's side of a wall along the page's
 * own `headEye` line, every polygon (PF-05: the head stands off the body's axis, past a face a body pressed to it
 * reaches), and the body's axis at the look-at target's height (BL-3's second line).
 */
export function startLines(grid: Grid, b: StartBody): { head: V3; axis: V3 } {
  const head = headEye(grid, b.feet, headPoint({ ...b, pitch: 0 }), () => true);   // PRONE_EYE_LOOK: the start tolerance's head is level (room.ts startRefused)
  const [x, y, z] = b.feet;
  return { head, axis: [x, y + targetHeight(b.posture, b.moveRoot), z] };
}

/**
 * The polygons a start's two lines meet (`startWalled`'s `admits`): every one by default. `frontOnly` (LATER 1636 leg C,
 * BULLET_LINE_ONE_SIDED_READING): the line meets a polygon from its front only, as a round's flight does (`../round`
 * `roundPath`); set by `roundStartAdmits`, absent for every other start.
 */
export type StartAdmits = ((poly: WorldPoly) => boolean) & { readonly frontOnly?: true };

/**
 * LEAN-WALLED (issue #752 defect 2, research 390 §1-§2; reading, pending review): what a round's start lines meet --
 * only what the round's own flight can meet, so OT.R80 never refuses a round its flight would pass: the round's query
 * class (`../round` `roundAdmits`, `FUN_002d3030` class 0, LATER 413) less a surface whose PENETRATION is exactly 1,
 * which the walk passes over unmarked (`FUN_003c9b70` D:L320028-320030, r4 0x3ebf28-0x3ebf40; `../accuracy`
 * `penetrate`) -- an r0004 INVISIBLE_DI wall among them. With no material table (`null`) the round query class alone, as
 * the page's flight then stops at every admitted polygon. A throw's, a launcher round's and a rocket's starts keep every
 * polygon (research 390 §3: their flights are not the round's walk).
 */
export function roundStartAdmits(penetrationOf: ((material: number | undefined) => number) | null): StartAdmits {
  // LATER 1636 leg C's review F3: one-sided, as the round's flight -- a face its flight passes from behind walls nothing.
  const admits = penetrationOf ? (p: WorldPoly) => roundAdmits(p) && penetrationOf(p.material) !== 1 : (p: WorldPoly) => roundAdmits(p);
  return Object.assign(admits, { frontOnly: true as const });
}

/** Whether a wall -- a polygon `admits` takes, any polygon by default -- stands on the head's line or the axis's line to the start `to`. */
export function startWalled(grid: Grid, b: StartBody, to: readonly number[], admits: StartAdmits = () => true): boolean {
  const { head, axis } = startLines(grid, b);
  const end: V3 = [to[0]!, to[1]!, to[2]!];
  const front = admits.frontOnly === true;
  return segmentHits(grid, head, end, admits, undefined, front).length > 0 || segmentHits(grid, axis, end, admits, undefined, front).length > 0;
}

/**
 * DG-JAIL-DOORWAY [adaptation: an intentional divergence approved by the owner, OT.R170 (2026-11-29); a player's request
 * of 2026-11-28, "desert glory where you can lean in the c4 wall and throw nades ... its been a glitch since og s2 but we
 * should patch it"]. The collision owners that shut Desert Glory's jail at its C4 doorway (research 256 section 5.5;
 * research 175 section 5.1): the C4 wall's two intact faces (`access1/good_parts`, 6 u apart), the jail's front wall
 * either side of it, and the partition that meets them. Each wall is a hollow pair of faces wound outward, and a hand
 * throw's checks and flight start at the hand and meet a hull face from its front only (`../throwCommit` `throwClear`,
 * `handOpenCast`; `@s2u/scene` `GRENADE_FLIGHT_ONE_SIDED_READING`), so a body pressed to one puts its hand inside it --
 * the release point stands up to 10.5 u out from the feet (`THROW_ANIMS`) -- and the grenade leaves by the far face: 466
 * of the 6,678 standing throws those checks let go from the spots a body reaches here end across the wall
 * (`viewer/test/dgJailDoorwayThrow.test.ts`, the MP6 fixture). By `CollisionOwner.path`; all seven are MP6's and no
 * other archive's on the disc, the campaign's included (`viewer/test/dgJailDoorway.disc.test.ts`). The walls are named,
 * not every wall: the same release through any other thin wall is the general start rule's (LANE-KILL B-06's ruling
 * "D", research 256 section 5.2), left as it is.
 */
export const DG_JAIL_DOORWAY_OWNERS_ADAPTATION: readonly string[] = [
  'worldmodel/access1/good_parts/di_good', 'worldmodel/access1/good_parts/di_otherside',
  'worldmodel/di_outside_jail', 'worldmodel/di_jail_1', 'worldmodel/di_jail_3',
  'worldmodel/building_wc2/di_stairwall', 'worldmodel/building_wc2/di_1fl_1',
];
/**
 * DG-JAIL-DOORWAY [adaptation, as `DG_JAIL_DOORWAY_OWNERS_ADAPTATION`]: the part of those owners the rule reads, world
 * units -- the jail's front wall from 19 u left of the C4 wall to 24 u right of it (x), floor to lintel (y), and 19 u
 * either side of its faces (z), so the partition counts where a hand inside it can still send a grenade past the front
 * wall. The owners run far beyond it (`di_stairwall` 85 u up the room, `di_jail_1` the jail's whole left room); outside
 * the box they are walls like any other.
 */
export const DG_JAIL_DOORWAY_BOX_ADAPTATION: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] } = {
  min: [1604, 50, 1238], max: [1684, 87.5, 1282],
};
const DOORWAY_OWNERS: ReadonlySet<string> = new Set(DG_JAIL_DOORWAY_OWNERS_ADAPTATION);
const doorwayOwner: StartAdmits = (p) => DOORWAY_OWNERS.has(p.path);
const inDoorwayBox = (point: readonly number[]): boolean => {
  const { min, max } = DG_JAIL_DOORWAY_BOX_ADAPTATION;
  return point[0]! >= min[0] && point[0]! <= max[0] && point[1]! >= min[1] && point[1]! <= max[1] && point[2]! >= min[2] && point[2]! <= max[2];
};

/**
 * DG-JAIL-DOORWAY [adaptation, as `DG_JAIL_DOORWAY_OWNERS_ADAPTATION`; OT.R80's lines, which a hand throw has not been
 * asked since LANE-KILL B-06]: whether a hand throw's start `to` has one of the doorway's wall faces between it and the
 * body -- on the kept head's line or the axis's (`startLines`), from either side, the crossing inside the box. The hand is
 * then in the wall or through it, and the grenade is not thrown: the page skips the launch as its hand-open cast does
 * (`../grenadeCore` `letGo`: nothing spent, the item still up) and the room refuses the same start (`room.ts`
 * `throwGrenade`, `hand through wall`), one function for both. A wall no longer standing (the C4 wall blown: its owner
 * off the model gate) is no wall; no other owner, no point outside the box and no other map is read.
 */
export function throwStartWalled(grid: Grid, b: StartBody, to: readonly number[]): boolean {
  const { head, axis } = startLines(grid, b);
  const end: V3 = [to[0]!, to[1]!, to[2]!];
  return segmentHits(grid, head, end, doorwayOwner).some((h) => inDoorwayBox(h.point))
    || segmentHits(grid, axis, end, doorwayOwner).some((h) => inDoorwayBox(h.point));
}
