import { describe, expect, it } from 'vitest';
import type { Ladder } from '@s2u/scene';
import { ladderTravCodes, nearestLadder, seenOnLadder, type SeenBody } from '../src/ladderSight';
import { TRAVERSAL_CLIP, TRAVERSAL_CLIPS } from '../src/traversal';

/**
 * R4-LADDER head 2's review F4 (`../src/ladderSight` `SEEN_LADDER_HOLD_ADAPTATION`): the other bodies' ladder holds as a
 * page counts them from its snapshots -- a body whose traversal clip is a ladder's holds the ladder nearest its feet.
 * The original counts a climber from its take's mount (D4:L509617-509624), whatever it plays after; the port's clips from
 * the take on are the ones counted. No game data.
 */

const code = (clip: string): number => TRAVERSAL_CLIPS.indexOf(clip) + 1;
/** Research 86's ladder: the rungs on a wall at z 0.2, 6 wide, the foot at 0, the head at 40, the cap to 50. */
const LADDER: Ladder = { x: 0, z: 0.2, bottom: 0, top: 40, capTop: 50, nx: 0, nz: 1, halfWidth: 3, sided: true, path: 'worldmodel/lad/ladder' };
/** A second ladder 40 along the same wall. */
const OTHER: Ladder = { ...LADDER, x: 40, path: 'worldmodel/lad2/ladder' };
const body = (clip: string, feet: [number, number, number], id = 5): SeenBody => ({ id, trav: code(clip), feet });

describe("R4-LADDER head 2's review F4: the drawn ladder holds a page counts", () => {
  it('every clip a climber plays from the take on is counted at its ladder: the mount, the rungs, the climb off, the slide and its landing', () => {
    for (const clip of [TRAVERSAL_CLIP.toLadder, TRAVERSAL_CLIP.ladder, TRAVERSAL_CLIP.offLadder, TRAVERSAL_CLIP.toSlide, TRAVERSAL_CLIP.slide, TRAVERSAL_CLIP.slideLand]) {
      expect(seenOnLadder([body(clip, [0, 15, 1.4])], [LADDER, OTHER], 0), clip).toBe(1);
      expect(seenOnLadder([body(clip, [0, 15, 1.4])], [LADDER, OTHER], 1), `${clip}: not the other ladder`).toBe(0);
    }
  });

  it("head 2's second review L2: a climber turning at the ladder's head (the 180 before the head mount, traversal.ts mountTop) already holds it and is counted", () => {
    // The take's arrival sets the hold before the tick plays the 180 (FUN_005b6fe0, then FUN_005b76d0's mount); the turn is
    // entered only from the head mount, so its clip is a ladder's.
    expect(ladderTravCodes().has(code(TRAVERSAL_CLIP.turn180))).toBe(true);
    expect(seenOnLadder([body(TRAVERSAL_CLIP.turn180, [0, 40, -2])], [LADDER, OTHER], 0)).toBe(1);
  });

  it('no other clip and no body without a clip is counted; the page never counts itself', () => {
    expect(seenOnLadder([body(TRAVERSAL_CLIP.climbLow, [0, 0, 2]), { id: 6, trav: 0, feet: [0, 15, 1.4] }], [LADDER], 0)).toBe(0);
    expect(seenOnLadder([body(TRAVERSAL_CLIP.ladder, [0, 15, 1.4], 9)], [LADDER], 0, 9)).toBe(0);
  });

  it('the nearest ladder: across the width, out from the plane, below the foot or over the cap; the first on a tie', () => {
    expect(nearestLadder([LADDER, OTHER], [38, 10, 1])).toBe(1);
    expect(nearestLadder([LADDER, OTHER], [20, 10, 1])).toBe(0);
    expect(nearestLadder([], [0, 0, 0])).toBe(-1);
  });
});
