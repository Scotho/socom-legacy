import type { Stance } from './walk';

/**
 * LATER 711 -- the push-apart between bodies, step (1): the CONTACT SLIDE (research 426 s2, s4; simulation track;
 * reading, pending review). `FUN_0054f7e0` (D:L417351-417668), run for each moving SEAL once a frame, online from the
 * actor's update (D:L416574-416576) and offline from the task "body_collide_tick" (`FUN_0054f570`, D:L417278-417314):
 * for each other SEAL already inside the two radii's sum (the neighbour list's distance at the frame's start,
 * D:L417582), the two cylinders are swept over the frame's displacement (`FUN_00550330`, D:L417669-417755) and, on a hit
 * moving inward, the inward part of the displacement is removed (r0001 0x550074-0x550104). Head-on that stops the body;
 * off-centre it slides round; nothing pushes it back out (unflagged). It writes only the moving body.
 *
 * The muzzle push (research 426 s3, the local human's) is step (2): not here (`PUSH_APART_MUZZLE_REACH_READING`).
 */

/** The cylinder's radius by the stance word `+0x174` (`Walker.stance`; r0001 0x54f99c-0x54f9cc own, 0x54fbb8-0x54fc2c other). */
export const PUSH_APART_RADIUS_READING: Readonly<Record<Stance, number>> = { stand: 6, crouch: 7, prone: 8 };

/**
 * Two AI bodies (both controllers' vtable `+0x30` answering 1): both radii x 0.65 (`DAT_0064fcc0`, read in the image)
 * for the sweep, after the gate is formed with the unscaled radii (r0001 0x54fe68-0x54fee8; research 426 s3).
 */
export const PUSH_APART_AI_PAIR_SCALE_READING = 0.65;

/**
 * The page's other bodies' stance: the posture the snapshot carries (`BodyState.stance`), not the other body's own stance
 * word `+0x174`, which the original indexes (r1 0x54fb68 the radius, 0x550000 the height) and which is not on the wire.
 * A remote copy in a crouch run (stance word crouch, posture stand) is taken at stand's 6 / 19.1 where the original
 * takes crouch's 7 / 15: a gap in the port's wire. Settled by the stance word on the wire, or the rig's crouch-run
 * contact leg.
 */
export const PUSH_APART_REMOTE_STANCE_PLACEHOLDER = 'the drawn posture' as const;

/**
 * The order the bodies are taken in when two or more are in contact at once: the original's neighbour list's sort
 * order by its comparator -- NEAREST FIRST by 3-D distance squared (`+0xd8`, built by `FUN_002a0a10` D:L145876-145985,
 * sorted by `FUN_002a12e0`, the comparator at 0x2a1140 comparing entry `+0x10`; 8f's second read). The removals do not
 * commute when two normals are not orthogonal.
 */
export const PUSH_APART_ORDER_READING = 'nearest first' as const;

/**
 * The original's list is not kept sorted every frame (the fold check's reading of `FUN_002a0a10`, 2026-11-15): a full
 * sort happens only on a rebuild (the object count changed, D:L145893-145899) and only when the call's third argument is
 * set (the 3-object window, `DAT_003de2e8` 3, D:L145749-145776); otherwise a re-sort is triggered only when an entry is
 * nearer than its predecessor by more than 100 in distance squared (`DAT_003de2f0`) and inside `+0xcc`
 * (D:L145935-145983). Two standing bodies both in contact differ by less than 100 in distance squared (both under 144),
 * so an inversion between them can last until the next rebuild. The port sorts fresh every call.
 */
export const PUSH_APART_ORDER_STALE_PLACEHOLDER = 'sorted fresh each call' as const;
/** The cylinder's height by the stance word (r0001 0x54f9d4-0x54fa10; 0x4198cccd is 19.1), passed to `FUN_00550330` on the stack. */
export const PUSH_APART_HEIGHT_READING: Readonly<Record<Stance, number>> = { stand: 19.1, crouch: 15, prone: 6 };

/**
 * The x1.75 on a body's radius while its weapon-raised envelope (`+0x1160`) is over 0.05 (D:L417451-417454,
 * D:L417499-417502; research 426 s5): not applied. The port does not carry the envelope on its bodies, and the rig's
 * teammate legs (research 426 s6) fit the plain radii; what raises the envelope (a pad button, D:L453520) is unread.
 */
export const PUSH_APART_RAISED_PLACEHOLDER = 'not applied' as const;

/**
 * An UPRIGHT body meeting a prone (or state-8) one: the original skips it and sets the mover's `+0x21c` to value 2
 * (r1 D:L417485-417489, kept in r0004 at r4 0x554b58-0x554ba4). What reads that value -- the "floor on prone bodies" of
 * LATER 711's row -- is unread, so the port only skips (research 426 s2, s8, s10). Settled by the reader of `+0x21c`'s
 * value 2, and the rig's Q22-WP legs P1/P2 (a walk and a run into a prone teammate).
 */
export const PUSH_APART_PRONE_PLACEHOLDER = 'an upright mover skips a prone body; +0x21c value 2 unread' as const;

/**
 * A PRONE moving body (r0004's flag: own stance word `+0x174` 2, or action 0x13 / 0x19 on top, r4 0x554888-0x5548cc --
 * the port flags the prone stance only; those two actions are unnamed): it skips every body not in state 2 or 8
 * (r4 0x554ba8-0x554bb4), and on an inward hit against a prone one the displacement is zeroed and the dot floored at
 * -1 before the normal's part is taken off (r4 0x5551f0-0x555250; research 426 s5.2, re-read by the bodies seat): the
 * move is replaced by an outward step of min(|dot|, this) along the normal, with no tangential part. Per game frame in
 * the original; the port applies it per 60 Hz tick (its moves are a tick's), which binds at no crawl speed:
 * `seal_prone_crawl`'s 11 u/s is 0.18 u a tick. A DIVE: the port's stance is prone from the dive's start (viewer
 * `traversal.ts`), so the flag holds through a dive's carry -- a dive into a prone body meets the cap (up to 1 u a tick
 * pushed back, 60 u/s, against the original's 1 u a 30 Hz frame) and a dive passes through an upright one (the flag's
 * skip). Whether the original's diver holds the flag (`+0x174` 2, or 0x13 / 0x19 on top through the dive) is unread
 * (research 426 s10.2; the fresh review's finding 1). [reading, pending review]
 */
export const PUSH_APART_PRONE_STEP_READING = 1;

/**
 * HOSTAGE-SOLID (the owner's order, 2026-12-05; reading, pending review): the hostages are offered as bodies, both ways
 * -- a seat's walker against the living hostages, a hostage's walker against the living seats and the other living
 * hostages (an AI pair: `PUSH_APART_AI_PAIR_SCALE_READING`) -- since `FUN_0054f7e0` takes every neighbour that is a
 * SEAL-type object (type byte 2) with its node's `+0x5c` bit 0 (D:L417475-417479) and a hostage is a `CSealCtrlAi` on a
 * `CZSealBody` (research 189 row 1, 191 Q1). A dead hostage is offered to nobody, as a dead seat.
 * - READING, BACKED BY A CAPTURE (HOSTAGE-SOLID-r0004: r0004, lone offline rounds, every logic frame; relayed, not
 *   harness-scored; reading.md cases 1-4, (a), (b)): no living hostage is passed through, waiting, held or following; a LEADER AND HIS OWN FOLLOWER COLLIDE (running
 *   into his own follower he stops dead at 11.50 u; walking he is deflected round it at 11.05-12 u; on MP71 his own two
 *   followers stop him at 11.1-12.0 u); a dead hostage is walked over (closest 1.76 u). So this is false: the escort link
 *   (`Hostage.leader`) is no skip, and the room, the extraction's hostage walkers and the page all offer the pair.
 * - UNREAD (why it stays a placeholder): the pair linked at a body's `+0xeac` IS skipped, either way (D:L417479-417480);
 *   what `+0xeac` holds is unread (research 201 s26 guessed the controlled-hostage link -- the capture rules that out for
 *   the leader and his follower). Settled by a read of the writers of `+0xeac`, or a memory trace of it on a leader, his
 *   follower and a carried or mounted body. Not capturable in a lone round: another player's follower against this one.
 * - Also unread: whether a live hostage's node carries the `+0x5c` bit 0 the neighbour test asks -- consistent with the
 *   capture (the hostages collide), not read.
 */
export const HOSTAGE_ESCORT_PAIR_SKIP_PLACEHOLDER: boolean = false;

/** The snapshot's stance code (`STANCE_CODES`: 0 stand, 1 crouch, 2 prone; a hostage's `HostageAi.stance`) as a posture. */
export function stanceOfCode(code: number): Stance {
  return code === 1 ? 'crouch' : code === 2 ? 'prone' : 'stand';
}

/**
 * Another body as the push-apart reads it: its feet, its stance word and whether its controller is an AI's (`+0x30`).
 * `shove` (HOSTAGE-SOLID, `PUSH_APART_HOSTAGE_SHOVE_PLACEHOLDER`): told, each time an upright mover's slide takes an
 * inward part off against it, that part (`dx, dz`, pointing from the mover into it) and the mover's intended move this
 * tick (`hx, hz`, its heading); absent, the body is never moved.
 */
export interface OtherBody {
  x: number; y: number; z: number; stance: Stance; ai?: boolean;
  shove?: (dx: number, dz: number, hx: number, hz: number) => void;
}

/**
 * HOSTAGE-SOLID round 3 (the review's F1, 2026-12-05): a STILL hostage a seat walks or runs into is MOVED, as in the
 * original -- the capture HOSTAGE-SOLID-r0004 (reading, backed by a capture: relayed, not harness-scored): a waiting
 * hostage shoved 4.6-5.3 u (9.7 u on an unfresh load), 2.6-4.6 u after HOLD, a following one 1.5-2.6 u running into it
 * and not at all walking (deflected round it); its `+0x38` jumps to about 17-18 u/s and decays x0.81 a frame, in one to
 * five impulses; in a doorway a follower held the player 2.6 s until it moved off. THE ORIGINAL'S MECHANISM, read in
 * outline only: `FUN_0054f7e0` writes only the mover (its `+0xf44` and `+0x1350`, D:L417609-417626) and is run only
 * for a moving body (`FUN_0054f570` D:L417294-417308: the displacement under `DAT_0064fcd0` skips it), so a still body
 * never separates itself; on a contact with an AI on either side it hands the AI's controller the other body
 * (`FUN_00558440` into the record at controller `+0x324`, D:L417633-417648; D:L421737-421768), whose obstacle tick sends
 * a physical (not probe) actor contact past its age gate to `FUN_00557190` (`FUN_00556370` D:L420744-420799) -- an
 * avoidance steer built from both bodies' `+0x38` and positions (D:L421006-421408), its constants (`DAT_006504d8`,
 * `DAT_0064ff98`, `DAT_006504d0`) and its command's path into the body not transcribed. So the hostage moves itself,
 * through its own move and collision, as its AI's reaction. NOT BUILT; this stands in, SHAPED TO THE CAPTURE
 * HOSTAGE-PUSH-r0004 (MP71, LAN Extraction, a waiting hostage, per logic frame; relayed, not harness-scored; research
 * 426 s8 names each trial): when an upright seat MOVING into a still, living, visible hostage has an inward part taken
 * off (`OtherBody.shove`; stq1: a seat standing in contact starts nothing), a CYCLE begins for her, unless one began
 * under `periodFrames` logic frames ago: one step a logic frame, the first `first` u, the next `second` u, each after
 * it x`decay`, for `periodFrames` frames; every step heads `angleDeg` off the heading of the seat that began the cycle,
 * OUTWARD on the side of his line of travel she stands on when it begins (by `atan2(dx, dz)`, +`angleDeg` is toward +x
 * for travel +z, the player's LEFT; -`angleDeg` toward -x, his RIGHT -- HOSTAGE-PUSH-r0004's side settled 2026-12-05,
 * the table's "clockwise" having described a map drawn with +x to the right); she on his line (nearer than `onLine` u),
 * +`angleDeg`, the named default, not captured. THE SIDE RULE IS A CANDIDATE, NOT A READING: the capture seat's own
 * arithmetic, approximate, on four trials -- pf1 (she 0.8 u to one side: stepped to that side, about 64 deg off his
 * travel), door1 (8.2 u to his left: +64), door7b (0.9 u to his right: about -64), door3 (to the side he slid toward,
 * about 16 deg off, at a doorway node: not built). The side is kept for the cycle. Where her walker's wall check
 * refuses a step, or slides it to under `mirrorBelow` of its length, the mirror (the other side) is tried in the same
 * frame, and if that fails too she does not move. Each step goes through her own walker (`HostageFollow.shove`: `glideAi`'s hull; refused where her floor drops
 * more than a step, at the target or at the slide's end). The numbers, each by its trial:
 * - `angleDeg` 75: the shove heading less the pusher's, "mostly +60..+90" over the table; pf1 +64..+86, pb1 +79,
 *   ps1 +63..+106 (the middle of the table's band; the spread is not modelled);
 * - `first` 1.07: pf1's 1.074, 1.076, 1.075 and the walk cycles' summary;
 * - `second` 0.385, `decay` 0.81: the walk cycles' summary (1.07 then 0.385, 0.31, 0.25, 0.20, 0.165: x0.81 from the
 *   SECOND step; pb1 1.269 then 0.483 and x0.85); about 2.5 u a cycle;
 * - `periodFrames` 7: pf1's steps "7 frames apart", the summary's "cycles 7 frames apart";
 * - `mirrorBelow` 0.25: no trial -- the port's rule for "refused" (the brief's), the mirror not yet captured at a wall;
 * - `onLine` 0.05 u: no trial -- the port's "on his line" (her distance from it, from his feet to hers when the cycle
 *   begins); the trials' smallest offsets, 0.8 u (pf1) and 0.9 u (door7b), lie far outside it.
 * `angleDeg` stays 75 against the four side trials' "about 64": the per-step headings do not settle it -- prf1 +64, door1
 * +64 and door7b -64..-59 against his +2 sit near 64, while pb1 +79 and prs1 +72..+74 sit near 75, and pf1 +64..+86 and
 * ps1 +63..+106 straddle both (their single frames not given).
 * A placeholder: settled by transcribing `FUN_00557190` and the controller command it issues, then a capture-scored
 * spec on these numbers. Not built: her turn to track a seat within about 35 u (action 16, up to 7.6 deg a frame, the
 * feet drifting 0.01-0.9 u a frame), the run trials' first backward frame (prs1 -153, prf1 -164 deg), pr1's turning.
 */
export const PUSH_APART_HOSTAGE_SHOVE_PLACEHOLDER = {
  angleDeg: 75, first: 1.07, second: 0.385, decay: 0.81, periodFrames: 7, mirrorBelow: 0.25, onLine: 0.05,
} as const;

/**
 * One displacement `[dx, dy, dz]` of a body at `(x, y, z)` in `stance` against the other bodies: each body already inside
 * the radii's sum takes the inward part off, in the list's order (the original's loop, D:L417473-417655). An upright
 * body skips a prone one (`+0x21c` value 2, D:L417485-417489). Coincident centres give a zero normal, which the
 * original's normalise leaves zero (`FUN_00309110`), so nothing acts. Returns the displacement to move by.
 */
export function contactSlide(
  x: number, y: number, z: number, stance: Stance, d: readonly [number, number, number], bodies: readonly OtherBody[],
  ai = false, carried?: [number, number],
): [number, number, number] {
  let [dx, dy, dz] = d;
  const hx = d[0], hz = d[2];                                          // the mover's intended move: the shove's heading
  const proneFlag = stance === 'prone';                                // r0004's flag (PUSH_APART_PRONE_STEP_READING)
  const rA0 = PUSH_APART_RADIUS_READING[stance], hA = PUSH_APART_HEIGHT_READING[stance];
  // Nearest first (`PUSH_APART_ORDER_READING`): a sorted copy when two or more are offered.
  const d2 = (b: OtherBody): number => (x - b.x) ** 2 + (y - b.y) ** 2 + (z - b.z) ** 2;
  const order = bodies.length > 1 ? [...bodies].sort((p, q) => d2(p) - d2(q)) : bodies;
  for (const b of order) {
    if (proneFlag ? b.stance !== 'prone' : b.stance === 'prone') continue;   // the flag's skip; the upright body's prone skip (PUSH_APART_PRONE_PLACEHOLDER)
    const rB0 = PUSH_APART_RADIUS_READING[b.stance], hB = PUSH_APART_HEIGHT_READING[b.stance];
    const px = x - b.x, py = y - b.y, pz = z - b.z;
    const gate = rA0 + rB0;
    if (px * px + py * py + pz * pz >= gate * gate) continue;          // not yet inside: the neighbour list's gate, unscaled
    const k = ai && b.ai ? PUSH_APART_AI_PAIR_SCALE_READING : 1;        // two AI bodies: both radii x 0.65 for the sweep
    const R = gate * k;
    // The height slabs over the frame (`FUN_00550330`'s first half): level, they must overlap; else the entry and exit times.
    let t0 = 0, t1 = 1;
    if (dy === 0) {
      if (b.y + hB < y || y + hA < b.y) continue;
    } else {
      const enter = (dy > 0 ? (b.y - y) - hA : (b.y + hB) - y) / dy;
      const exit = (dy > 0 ? (b.y + hB) - y : (b.y - y) - hA) / dy;
      if (exit < 0 || enter > 1) continue;
      t0 = Math.max(0, enter); t1 = Math.min(1, exit);
    }
    // The horizontal circle of radius R swept over the displacement; inside at the start, the contact time is the slab's entry.
    const a = dx * dx + dz * dz, half = px * dx + pz * dz, c = px * px + pz * pz - R * R;
    let t = t0;
    if (a > 0) {
      const disc = half * half - a * c;
      if (disc < 0) continue;
      const root = Math.sqrt(disc);
      const lo = (-half - root) / a, hi = (-half + root) / a;
      if (hi < t0 || lo > t1) continue;
      t = Math.max(lo, t0);
    } else if (c > 0) continue;
    const nx = px + t * dx, nz = pz + t * dz, n = Math.hypot(nx, nz);
    if (n === 0) continue;                                             // FUN_00309110: a zero normal stays zero
    const ux = nx / n, uz = nz / n, dot = dx * ux + dz * uz;
    if (dot < 0) {
      if (proneFlag) {                                                 // r4 0x5551f0-0x555250: zeroed, the dot floored, an outward step
        const f = Math.max(dot, -PUSH_APART_PRONE_STEP_READING);
        dx = -f * ux; dy = 0; dz = -f * uz;
      } else {
        dx -= dot * ux; dz -= dot * uz;                                // the inward part removed
        b.shove?.(dot * ux, dot * uz, hx, hz);                         // PUSH_APART_HOSTAGE_SHOVE_PLACEHOLDER: handed to a still hostage
      }
    }
    // The velocity carried through the air and a landing (`+0x1350`): its inward part removed too (0x550108-0x550174).
    if (carried) { const into = carried[0] * ux + carried[1] * uz; if (into < 0) { carried[0] -= into * ux; carried[1] -= into * uz; } }
  }
  return [dx, dy, dz];
}

