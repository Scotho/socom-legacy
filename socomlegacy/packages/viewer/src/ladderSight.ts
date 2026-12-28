import type { Ladder } from '@s2u/scene';
import { TRAVERSAL_CLIP, TRAVERSAL_CLIPS } from './traversal';

/**
 * R4-LADDER head 2's review F4 (the main controller's ruling R2836, 2026-12-16: no new wire; research 391 s2.9): the other
 * bodies' ladder holds as one console counts them -- the original's `+0x1c` for a body that console does not run.
 *
 * In r0004 the take's mount (`FUN_005b7f80`) reaches the foot's or the head's mount (`FUN_00584de0`, `FUN_00584bb0`;
 * the calls D4:L509547, D4:L509576), which -- on the console that runs the climber, online -- sends the mount to every
 * console (`FUN_002bd790`, D4:L482212, D4:L482119; the send D4:L169587); that message's handler (`FUN_002bd720`,
 * registered for its type at D4:L167788, run in play only, D4:L169545-169562) runs `FUN_0058d710`'s case 5 or 6
 * (D4:L486465-486470) on its copy of the climber, the same mount, which counts it on the ladder, sets its hold and empties
 * the holder (D4:L509617-509624). The message carries the ladder's id (the mount's second argument). So every console
 * counts every climber, from the climber's mount frame plus the message's delivery, and the offer (`FUN_005b9ff0`
 * D4:L510524-510531; r0001 `FUN_005b3ce0` D:L469166-469172), the ask's and the tick's eligibility read that count.
 *
 * SEEN_LADDER_HOLD_ADAPTATION (a labelled adaptation of the transport, no original): the port sends no per-body mount
 * message (no new wire, R2836), so a page counts the climbers its snapshots draw -- a body whose snapshot traversal clip
 * is one of the ladder's (`ladderTravCodes`) holds the ladder nearest its feet (`nearestLadder`; the original's
 * message names it). The page reads the snapshot its view stands on (`NetClient.ladderSeen`); the room reads the same
 * snapshot of its body history for the page's command (match `room.ts` `seenLadders`), so the page and the room's mirror
 * of it count alike, command by command. What it changes against the original: the count arrives a snapshot's delivery
 * plus the view's interpolation delay after the mount (the original: the message's delivery), and lasts while the body
 * plays a ladder clip (the original: from the mount to the hold's drop, `FUN_005a3270`). Measured under a live link's
 * delay: match `roomLadderSight.test.ts`.
 */
export const SEEN_LADDER_HOLD_ADAPTATION = 'the drawn ladder clip at the ladder nearest the feet' as const;

let travCodes: ReadonlySet<number> | null = null;
/**
 * The snapshot's traversal clip codes (`./net/body` `travCode`: the clip's index + 1) of a body on a ladder: the mount,
 * the climb, the climb off (and the head's reversed mount), the slide's start, the slide and its landing, and the "180"
 * a head mount plays first (`./traversal` `mountTop`, the only move that plays it; the hold is the take's, before it --
 * head 2's second review L2). Made at the first call (`./traversal` imports this module).
 */
export function ladderTravCodes(): ReadonlySet<number> {
  return travCodes ??= new Set([
    TRAVERSAL_CLIP.toLadder, TRAVERSAL_CLIP.ladder, TRAVERSAL_CLIP.offLadder,
    TRAVERSAL_CLIP.toSlide, TRAVERSAL_CLIP.slide, TRAVERSAL_CLIP.slideLand, TRAVERSAL_CLIP.turn180,
  ].map((c) => TRAVERSAL_CLIPS.indexOf(c) + 1));
}

/** One other body as a console sees it for the count: its id, its snapshot traversal clip code and its feet. */
export interface SeenBody { readonly id: number; readonly trav: number; readonly feet: readonly [number, number, number] }

/**
 * The index of the ladder nearest `feet` in `ladders` (the map's list, `@s2u/scene` `findLadders`, the same on the page
 * and in the room): the distance to the span -- across its width on its plane, and below its foot or above its cap's
 * head -- the least; the first on a tie; -1 with none.
 */
export function nearestLadder(ladders: readonly Ladder[], feet: readonly [number, number, number]): number {
  let best = -1, most = Infinity;
  for (let i = 0; i < ladders.length; i++) {
    const l = ladders[i]!;
    const dx = feet[0] - l.x, dz = feet[2] - l.z;
    const along = dx * -l.nz + dz * l.nx;                      // across the width, on the plane
    const off = dx * l.nx + dz * l.nz;                         // out from the plane
    const over = Math.max(0, Math.abs(along) - l.halfWidth);
    const below = Math.max(0, l.bottom - feet[1], feet[1] - l.capTop);
    const d = Math.hypot(over, off, below);
    if (d < most) { most = d; best = i; }
  }
  return best;
}

/** The bodies in `seen` on ladder `ladder` (`SEEN_LADDER_HOLD_ADAPTATION`), every body but `self`. */
export function seenOnLadder(seen: readonly SeenBody[], ladders: readonly Ladder[], ladder: number, self = -1): number {
  let n = 0;
  for (const b of seen) if (b.id !== self && ladderTravCodes().has(b.trav) && nearestLadder(ladders, b.feet) === ladder) n++;
  return n;
}

/**
 * The console's count of OTHER bodies on a ladder, as a body's ladder functions ask it (`./ladderRequest` `ownConsole`'s
 * `others`): `seen` (a page, the room's mirror of a page) the bodies its view draws, counted by `seenOnLadder`; `held`
 * (the room's own bodies, the host's console: it runs every body and counts each at its mount) the holds themselves.
 */
export interface LadderSight {
  /** The bodies drawn for command `seq` (the command being run: made, or run again -- head 2's second review L3). */
  seen?(seq: number): readonly SeenBody[];
  held?(ladder: number): number;
}
