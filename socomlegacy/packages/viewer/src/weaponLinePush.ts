/**
 * LATER 1578 (research 391 section 11; simulation track; reading, pending review): THE WEAPON LINE'S WALL PUSH -- the
 * original pushes a rifle-up body OUT of a wall its held weapon reaches into. The displacement builder
 * (`r0004:0x00552790`), in its last block (D4:L455225-455284; r0001 `FUN_0054d9a0` D:L416630-416689), casts the weapon
 * line and, on its hit, calls two functions that only ADD to the frame's displacement `+0xf44` (neither writes a
 * position): C1 `r0004:0x0054ebf0` (D4:L454441-454579; r0001 `FUN_00549f30` D:L414176-414310) and then C2/C3
 * `r0004:0x0054e8d0` (D4:L454324-454434; r0001 `FUN_00549c30` D:L414067-414174). Both read the held weapon's two cached
 * points -- the `aimpoint` node's offset `+0x14a0` and the `firepoint` node's `+0x14b0`, each from the feet in world
 * axes -- added to the feet as the displacement so far would leave them (D4:L454507-454508, D4:L454385-454386).
 *
 * - **C1.** With `A` the aimpoint, `F` the firepoint, `u` the unit vector from A to F and `L` its length
 *   (D4:L454509-454512): when A or F stands at most `clearance` over the hit's plane (D4:L454513-454521), `t` is the
 *   plane's place on A -> F (D4:L454522-454523; `r0004:0x002881b0`, `r0004:0x00288140`, D4:L138650-138665) and the
 *   function acts while `t < 1 + clearance / L` (D4:L454524-454527). Prone, with `t` under 0 at a wall, the frame's
 *   displacement is ZEROED, before the weight is read (D4:L454528, D4:L454560-454564); prone at a flat face under a
 *   full raise, nothing (D4:L454529-454533); with the raise weight under `weight`, nothing (D4:L454534-454538); at a flat
 *   face nothing moves (D4:L454539-454543); else the part of the weapon past the plane, `u x L x (1 + clearance / L -
 *   t)`, is taken along the normal and, when that is negative, the displacement gains the normal x `gain` x its size
 *   (D4:L454545-454557) -- `gain` x (the firepoint's depth behind the plane + `clearance` x c), c = -n.u.
 * - **C2 / C3.** The firepoint, then the aimpoint (D4:L454391-454401), each from ONE copy of the feet made before the
 *   loop (D4:L454385-454386: the displacement as C1 left it, not as C2 does): its height over the plane at 0 or more
 *   returns at once (D4:L454402-454408), else the displacement gains the normal x `gain` x its depth
 *   (D4:L454412-454418). Not prone (D4:L454376-454378), and only with the raise weight at `weight` or more
 *   (D4:L454387-454389); a flat face moves nothing (D4:L454409-454411).
 * - **Both** refuse a hit whose normal is not of unit length (D4:L454480-454483, D4:L454358-454361: `|n|^2` between
 *   the two words at r4 0x64e470 / 0x64e478, and 0x64e480 / 0x64e488 -- `unit`, 1 +- 1e-4, as the 2026-11-25 read of
 *   the words has them; not re-read here, the image is not on this host). A flat face is one whose normal's y is over
 *   the dynamics table's `+0x18` (r4 0x44f5f8, D4:L454495, D4:L454369): the caller's `wallCos` (`./mover`
 *   `MAX_SLOPE_COS`, the value the game runs with: research 391 section 8.1).
 * - **The caller re-makes the feet whole between the two** (D4:L455277-455281). The export shows only the copy's z
 *   remade there; the machine words do not (r4 0x553170-0x5531cc refill x, y and z: the 2026-11-25 second read,
 *   agent-mail `pilot/walls/L1578-snap-law-review-atlas.md`, a decompiler's trap) -- so C2/C3 are handed the feet C1
 *   moved, on every axis. Held by the logged frames: C2's 0.734 after C1's 6.582 fits only that.
 * - r0001 beside r0004: the two functions are the same but for r0004's owner test (`r0004:0x005a07f0`,
 *   D4:L454478, D4:L454356: no push off a SEAL's node), which the port's hull-only line never meets.
 *
 * The law is held against frames logged from the original (`test/weaponLinePush.test.ts`: PC 2's L1578-SNAP-TICKS,
 * -SNAP-MORE and -PRONE-WALL, 2026-11-25, and PC 1's holds of 2026-12-14, value for value from the logged points;
 * unscored, one machine each). The two points it is handed are `./weaponCache`'s (the walker's cache of the posed
 * weapon); *was*, until 2026-12-15, a still, untwisted table of this file's own (`WEAPON_POINTS_PROVISIONAL_READING`,
 * retired with `WEAPON_POINTS_TWIST_PLACEHOLDER` when `./weaponPoints` and `./aimTwist` came in). Taken from
 * the unmerged `agent/later-1578` `89ba1dac78` (seat-walls, 2026-11-25): this function's body, re-read here at the
 * source; NOT its wall cosine (the start-up literal 0x3f248d3b: this tree compares the running value, research 391
 * section 8.1) nor its name for the numbers.
 *
 * [reading, not built here, the caller's to gate: `+0x178` over 0 (C1, D4:L454494), the top neither looped nor the
 * action at r4 0x40a0d8 (D4:L454496-454498, D4:L454370-454374), the states 4 and 5 (D4:L454501, D4:L454379), the
 * action at r4 0x409e28 (C1 answers and moves nothing, D4:L454526-454527), the byte r4 0x66a980 (D4:L454506,
 * D4:L454384). Not built anywhere: the clears of `+0x258` bit 0 at a flat face (`./weaponRaise`
 * `RAISE_CAPABILITY_GATE_READING`) and C1's answer into `+0x258` bit 1 (D4:L455276), which nothing in the port reads.]
 */

export type Vec3 = [number, number, number];

/** The struck record: a point on its plane and its normal (`+0x0..+0x8`, `+0x10..+0x18`). */
export interface WeaponLineRecord {
  point: Readonly<Vec3>;
  normal: Readonly<Vec3>;
}

/** The body's state as the two functions test it (`+0x174`: 0, 1, 2). */
export type WeaponLinePushStance = 'stand' | 'crouch' | 'prone';

/**
 * LATER 1578 (research 391 section 11.2; reading, pending review): the law's numbers -- `clearance` 0.3 (the entry
 * test's and the target's, D4:L454517, D4:L454520, D4:L454524), `gain` 0.85 (D4:L454555, D4:L454416), `weight` 0.5 (the
 * eased raise weight `r0004:0x00287f10` on `+0x1160` both want, D4:L454535, D4:L454389), `unit` 1e-4 (`|n|^2` within
 * 1 +- this; the words at r4 0x64e470..0x64e488, carried from the 2026-11-25 read, not re-read). The same in r0001
 * (D:L414176-414310, D:L414067-414174).
 */
export const WEAPON_LINE_PUSH_LAW_READING = { clearance: 0.3, gain: 0.85, weight: 0.5, unit: 1e-4 } as const;

// The raise envelope's eased weight (`r0004:0x00287f10`, D4:L138564-138570) is `./weaponRaise` `easeF32`, in float32 as
// the original computes it; the mover hands it to this law and to the cache. A copy of it in double precision stood
// here until 2026-12-16 (the second reader's LATER on C112). Exactly 0.5 at 0.5: the functions' "at least half" is the
// linear weight's too.

const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * The frame's displacement after the weapon line's two functions. `step` is the displacement so far (`+0xf44`), `feet`
 * the body as the frame began (`+0x1c`), `aimOff` / `fireOff` the cached offsets (`+0x14a0` / `+0x14b0`), `record` the
 * weapon line's hit, `weight` the eased raise weight, `wallCos` the cosine a normal's y is over on a flat face.
 * `c1Only` stops after C1 (a test's read at the first function's return).
 */
export function weaponLinePush(
  step: Readonly<Vec3>, feet: Readonly<Vec3>, aimOff: Readonly<Vec3>, fireOff: Readonly<Vec3>,
  record: WeaponLineRecord, weight: number, stance: WeaponLinePushStance, wallCos: number, opts: { c1Only?: boolean } = {},
): Vec3 {
  const R = WEAPON_LINE_PUSH_LAW_READING, n = record.normal, H = record.point;
  let out: Vec3 = [step[0], step[1], step[2]];
  if (Math.abs(dot(n, n) - 1) > R.unit) return out;
  const flat = wallCos < n[1];
  const add = (k: number): void => { out = [out[0] + k * n[0], out[1] + k * n[1], out[2] + k * n[2]]; };
  const at = (off: Readonly<Vec3>): Vec3 => [feet[0] + out[0] + off[0], feet[1] + out[1] + off[1], feet[2] + out[2] + off[2]];
  const over = (p: Readonly<Vec3>): number => n[0] * (p[0] - H[0]) + n[1] * (p[1] - H[1]) + n[2] * (p[2] - H[2]);

  // C1 (`r0004:0x0054ebf0`).
  {
    const A = at(aimOff), F = at(fireOff);
    const hA = over(A), hF = over(F);
    const seg: Vec3 = [F[0] - A[0], F[1] - A[1], F[2] - A[2]];
    const L = Math.hypot(seg[0], seg[1], seg[2]);
    const across = dot(n, seg);                                    // n . (F - A): `r0004:0x00288140`'s divisor
    // A weapon lying in the plane's direction (or of no length) divides by zero in the original; nothing is pushed.
    if ((hA <= R.clearance || hF <= R.clearance) && L > 0 && across !== 0) {
      const t = -hA / across;
      const limit = R.clearance / L + 1;
      if (t < limit) {
        if (stance === 'prone' && t < 0 && !flat) return [0, 0, 0];
        const refused = (stance === 'prone' && weight < 1 && flat) || weight < R.weight;
        if (!refused && !flat) {
          const nv = across * (limit - t);                         // n . (u x L x (limit - t))
          if (nv < 0) add(-nv * R.gain);
        }
      }
    }
  }
  if (opts.c1Only) return out;

  // C2 / C3 (`r0004:0x0054e8d0`): the firepoint, then the aimpoint, from one copy of the feet.
  if (stance === 'prone' || !(R.weight <= weight) || flat) return out;
  const F = at(fireOff), A = at(aimOff);
  const hF = over(F);
  if (hF >= 0) return out;
  add(-hF * R.gain);
  const hA = over(A);
  if (hA < 0) add(-hA * R.gain);
  return out;
}
