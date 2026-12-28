import { describe, expect, it } from 'vitest';
import { WEAPON_LINE_PUSH_LAW_READING, weaponLinePush, type Vec3 } from '../src/weaponLinePush';

/**
 * LATER 1578 (research 391 section 11; simulation track, reading, pending review): THE WEAPON LINE'S WALL PUSH, the
 * law alone -- C1 `r0004:0x0054ebf0` (D4:L454441-454579; r0001 `FUN_00549f30` D:L414176-414310) and C2/C3
 * `r0004:0x0054e8d0` (D4:L454324-454434; r0001 `FUN_00549c30` D:L414067-414174), called by the displacement builder
 * on the weapon line's hit (`r0004:0x00552790`, D4:L455272-455281).
 *
 * Kinds of evidence, apart. The first block is a transcription unit test: the two functions' arithmetic and gates,
 * value for value against the source. The second holds the law against FRAMES LOGGED FROM THE ORIGINAL (r0004 on
 * PCSX2, PC 2, 2026-11-25: L1578-SNAP-TICKS record fa5b3348, L1578-SNAP-MORE record 4959104f, L1578-PRONE-WALL record
 * c2217c84; and IQ-241C, LATER 1578's row) -- readings of captures, unscored, one machine each: the cached weapon
 * points the rig logged go in, the displacement it logged must come out. No disc and no capture file is read here; the
 * numbers are the rig's lines as research 391 section 11.3 records them. The mover's wiring is not this file's.
 *
 * The set-up of every captured case: MP2 face 454, the plane z = 740 with the normal (0, 0, -1), the body at x 812.1
 * facing it (yaw 180), so a distance D from the face is the feet's z = 740 - D and a push out is a NEGATIVE z.
 */
const N: Vec3 = [0, 0, -1];
const WALL = { point: [812.1, 110.8, 740] as Vec3, normal: N };
const COS50 = Math.cos((50 * Math.PI) / 180);
const feetAt = (d: number): Vec3 => [812.1, 100, 740 - d];
const ZERO: Vec3 = [0, 0, 0];
const push = (
  d: number, aim: Vec3, fire: Vec3, weight = 1, stance: 'stand' | 'crouch' | 'prone' = 'stand', step: Vec3 = ZERO, record = WALL,
): Vec3 => weaponLinePush(step, feetAt(d), aim, fire, record, weight, stance, COS50);
/** A weapon square to the face: the aimpoint 5 and the firepoint 13 ahead of the feet, 15 up (c = 1, L = 8). */
const AIM: Vec3 = [0, 15, 5], FIRE: Vec3 = [0, 15, 13];

describe('the weapon line\'s wall push, transcribed (r0004 FUN_0054ebf0, FUN_0054e8d0)', () => {
  it('holds the law\'s numbers: 0.3 the clearance, 0.85 the gain, 0.5 the raise weight both functions want', () => {
    // D4:L454517 / D4:L454524 (0.3), D4:L454555 / D4:L454416 (0.85), D4:L454535 / D4:L454389 (0.5)
    expect(WEAPON_LINE_PUSH_LAW_READING).toMatchObject({ clearance: 0.3, gain: 0.85, weight: 0.5 });
  });

  it('C1 alone: the step gains the normal x 0.85 x (the firepoint\'s depth behind the plane + 0.3 x c)', () => {
    // 13.2 out the firepoint stands 0.2 in FRONT of the plane, inside the 0.3: C1 eases it to 0.3 (D4:L454545-454557),
    // and C2 returns at once -- the firepoint is not behind the plane (D4:L454406-454408).
    const out = push(13.2, AIM, FIRE);
    expect(out[2]).toBeCloseTo(-0.85 * (13 + 0.3 - 13.2), 12);
    expect(out[0]).toBe(0);
    expect(out[1]).toBe(0);
    // past the fixed point (the firepoint 0.3 in front of the plane, D = 13.3) nothing moves
    expect(push(13.31, AIM, FIRE)).toEqual([0, 0, 0]);
    expect(push(14, AIM, FIRE)).toEqual([0, 0, 0]);               // neither point within 0.3 of the plane (D4:L454515-454521)
  });

  it('C2 then adds 0.85 x what the firepoint still has behind the plane, from the feet C1 moved (D4:L455277-455281)', () => {
    // From D 6: C1 takes 0.85 x (7 + 0.3) = 6.205, to 12.205; the firepoint is 0.795 behind still, C2 adds 0.85 x 0.795.
    const c1 = 0.85 * (13 + 0.3 - 6), c2 = 0.85 * (13 - (6 + c1));
    expect(weaponLinePush(ZERO, feetAt(6), AIM, FIRE, WALL, 1, 'stand', COS50, { c1Only: true })[2]).toBeCloseTo(-c1, 12);
    expect(push(6, AIM, FIRE)[2]).toBeCloseTo(-(c1 + c2), 12);
    // the closed form the two make, square on: D' = 0.0225 D + 0.9775 F + 0.03825 c
    expect(6 + c1 + c2).toBeCloseTo(0.0225 * 6 + 0.9775 * 13 + 0.03825, 12);
  });

  it('C3: the aimpoint too, while behind the plane, measured from the SAME feet as C2 -- not from where C2 left them', () => {
    // From D 1: C1 takes 0.85 x 12.3 = 10.455, to 11.455; C2: the firepoint 1.545 behind. The aimpoint (5 ahead) is
    // in front of the plane there: no C3.
    expect(push(1, AIM, FIRE)[2]).toBeCloseTo(-(10.455 + 0.85 * 1.545), 12);
    // A short weapon held far forward (aim 12.4, fire 13) from D 12: C1 0.85 x 1.3 puts the firepoint in front, and C2
    // returns before the aimpoint is looked at (D4:L454406-454408).
    expect(push(12, [0, 15, 12.4], FIRE)[2]).toBeCloseTo(-0.85 * 1.3, 12);
    // The feet 60 PAST the plane: C1 leaves them 2.305 out, the firepoint 10.695 and the aimpoint 2.695 behind. C2 and
    // C3 each add 0.85 x its own depth, both from the one copy of the feet made before the loop (D4:L454385-454386).
    const a1 = -60 + 0.85 * (13 + 0.3 + 60);
    expect(-60 - push(-60, AIM, FIRE)[2]).toBeCloseTo(a1 + 0.85 * (13 - a1) + 0.85 * (5 - a1), 9);
    // 40 past: C1 leaves them 5.305 out, the aimpoint 0.305 in FRONT: C2 alone.
    const b1 = -40 + 0.85 * (13 + 0.3 + 40);
    expect(-40 - push(-40, AIM, FIRE)[2]).toBeCloseTo(b1 + 0.85 * (13 - b1), 9);
  });

  it('c is signed, -n.u: a weapon leaning off the normal is placed 0.3 x c off, and 0.3c..0.3 in front pushes nothing', () => {
    // u 30 degrees off the face's normal (level): the firepoint 13 ahead, the aimpoint 8 back along u.
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    const aim: Vec3 = [-8 * s, 15, 13 - 8 * c];
    expect(push(12, aim, FIRE)[2]).toBeCloseTo(-0.85 * (13 + 0.3 * c - 12), 12);   // lands 0.07 in front: no C2
    expect(push(13.1, aim, FIRE)[2]).toBeCloseTo(-0.85 * (13 + 0.3 * c - 13.1), 12);
    // 0.28 in front: inside the entry test's 0.3 along n, outside the target's 0.3 along u (0.2598 along n): no push
    expect(push(13.28, aim, FIRE)).toEqual([0, 0, 0]);
    // a weapon pointing AWAY from the face (c < 0) is never pushed by C1
    expect(weaponLinePush(ZERO, feetAt(13.2), FIRE, AIM, WALL, 1, 'stand', COS50, { c1Only: true })).toEqual([0, 0, 0]);
  });

  it('the raise weight: under 0.5 neither function moves anything, at 0.5 both do (D4:L454534-454538, D4:L454387-454389)', () => {
    expect(push(6, AIM, FIRE, 0)).toEqual([0, 0, 0]);
    expect(push(6, AIM, FIRE, 0.49)).toEqual([0, 0, 0]);
    expect(push(6, AIM, FIRE, 0.5)[2]).toBeCloseTo(push(6, AIM, FIRE, 1)[2], 12);
  });

  it('a face flatter than max_slope (its normal\'s y over the cosine) takes no push from either (D4:L454539-454543, D4:L454409-454411)', () => {
    const lean = (deg: number): { point: Vec3; normal: Vec3 } => {
      const a = (deg * Math.PI) / 180;
      return { point: WALL.point, normal: [0, Math.sin(a), -Math.cos(a)] };   // deg = the normal's angle over the level
    };
    expect(push(6, AIM, FIRE, 1, 'stand', ZERO, lean(45))).toEqual([0, 0, 0]);    // n.y 0.707 > 0.6428: a floor
    const steep = push(6, AIM, FIRE, 1, 'stand', ZERO, lean(30));                 // n.y 0.5: a wall, pushed along its normal
    expect(steep[2]).toBeLessThan(0);
    expect(steep[1] / steep[2]).toBeCloseTo(Math.sin(Math.PI / 6) / -Math.cos(Math.PI / 6), 9);   // all three components
    expect(steep[0]).toBe(0);
  });

  it('a normal not of unit length is refused by both (D4:L454480-454483, D4:L454358-454361)', () => {
    expect(push(6, AIM, FIRE, 1, 'stand', ZERO, { point: WALL.point, normal: [0, 0, -1.1] })).toEqual([0, 0, 0]);
  });

  it('prone: C1 only (C2/C3 refuse the state 2, D4:L454376-454378)', () => {
    const aim: Vec3 = [0, 2.8, 6], fire: Vec3 = [0, 2.8, 14];
    expect(push(11.3, aim, fire, 1, 'prone')[2]).toBeCloseTo(-0.85 * (14 + 0.3 - 11.3), 12);
  });

  it('prone with the plane behind the whole weapon (t < 0) at a wall: the frame\'s displacement is ZEROED, whatever the weight (D4:L454528, D4:L454560-454564)', () => {
    const aim: Vec3 = [0, 2.8, 6], fire: Vec3 = [0, 2.8, 14];
    expect(push(5.9, aim, fire, 1, 'prone', [0.2, 0, 0.368])).toEqual([0, 0, 0]);   // the aimpoint 0.1 past the plane
    expect(push(5.9, aim, fire, 0, 'prone', [0.2, 0, 0.368])).toEqual([0, 0, 0]);   // taken before the weight is read
    expect(push(5.9, aim, fire, 1, 'stand', [0.2, 0, 0.368])[0]).toBe(0.2);         // standing: pushed, the step's other axis kept
  });

  it('adds to the step it is handed and leaves its other axes alone (D4:L454556, D4:L454417)', () => {
    const out = push(6, AIM, FIRE, 1, 'stand', [0.5, 0, 0.25]);    // 0.25 toward the face: the feet handed in are 5.75 out
    expect(out[0]).toBe(0.5);
    const d = 5.75, c1 = 0.85 * (13 + 0.3 - d);
    expect(out[2]).toBeCloseTo(0.25 - (c1 + 0.85 * (13 - (d + c1))), 12);
  });
});

describe('the law against frames logged from the original (r0004, PC 2, 2026-11-25; readings of captures, unscored, one machine each)', () => {
  // The rig logged the cached points to two decimals: half a unit of the last place on the firepoint moves C1 by
  // 0.85 x 0.005 = 0.004 and C1 + C2 by 0.005. So a logged displacement is held to 0.01 -- no fitted number.
  const TOL = 0.01;

  it('L1578-SNAP-TICKS f0 (standing, parked level, set 6 u from the face): C1 -6.582, C2/C3 -0.734, the feet at 13.316', () => {
    const aim: Vec3 = [-1.77, 15.22, 5.48], fire: Vec3 = [-1.24, 14.64, 13.45];   // +0x14a0, +0x14b0 as logged on f0
    const c1 = weaponLinePush(ZERO, feetAt(6), aim, fire, WALL, 1, 'stand', COS50, { c1Only: true });
    expect(Math.abs(c1[2] - -6.582)).toBeLessThan(TOL);            // at bp 0x553164
    const out = push(6, aim, fire);
    expect(Math.abs(out[2] - -7.316)).toBeLessThan(TOL);           // at bp 0x5531d0
    expect(Math.abs(out[2] - c1[2] - -0.734)).toBeLessThan(TOL);
    expect(out[0]).toBe(0);                                        // +0xf44 x and y read 0 at every stop (SNAP-MORE)
    expect(out[1]).toBe(0);
    expect(Math.abs(6 - out[2] - 13.316)).toBeLessThan(TOL);
  });

  it('L1578-SNAP-TICKS f1 (the pose turned: c 0.874, the firepoint 13.72 ahead): one C1 step of -0.566 to 13.882, no C2', () => {
    const c = 0.874, fire: Vec3 = [-1.24, 14.64, 13.72];
    const aim: Vec3 = [fire[0], fire[1] + 8 * Math.sqrt(1 - c * c), fire[2] - 8 * c];   // the rig gave c and the firepoint
    const out = push(13.316, aim, fire);
    expect(Math.abs(out[2] - -0.566)).toBeLessThan(TOL);
    expect(Math.abs(13.316 - out[2] - 13.882)).toBeLessThan(TOL);
  });

  it('L1578-SNAP-MORE (k), crouched, set 6 u out (the firepoint 11.48 ahead, c 0.9966): C1 -4.915, C2/C3 -0.483', () => {
    const c = 0.9966, fire: Vec3 = [-2.2, 9.1, 11.48];
    const aim: Vec3 = [fire[0], fire[1] + 8 * Math.sqrt(1 - c * c), fire[2] - 8 * c];
    const c1 = weaponLinePush(ZERO, feetAt(6), aim, fire, WALL, 1, 'crouch', COS50, { c1Only: true });
    expect(Math.abs(c1[2] - -4.915)).toBeLessThan(TOL);
    expect(Math.abs(push(6, aim, fire, 1, 'crouch')[2] - c1[2] - -0.483)).toBeLessThan(TOL);
  });

  it('L1578-PRONE-WALL (p2), prone, set 11.3 u out: -2.534 with no second correction, then -0.380, -0.057, -0.009, -0.001 to rest at 14.281', () => {
    const aim: Vec3 = [-1.69, 2.73, 5.98], fire: Vec3 = [-1.64, 2.82, 13.98];     // the settled words, as logged
    let d = 11.3;
    for (const logged of [-2.534, -0.380, -0.057, -0.009, -0.001]) {
      const out = push(d, aim, fire, 1, 'prone');
      expect(Math.abs(out[2] - logged), `the step from ${d.toFixed(3)}`).toBeLessThan(TOL);
      d -= out[2];
    }
    expect(Math.abs(d - 14.281)).toBeLessThan(TOL);
  });

  it('IQ-241C frame 0 (standing, set 6, 9 and 11 u out): 12.682, 12.749 and 12.794 -- ONE firepoint for all three (fitted: 12.797 ahead)', () => {
    // The capture logged no weapon points. One number, the firepoint's reach on the placing frame, is FITTED to the
    // three rows (12.797, the weapon square: c 1); the law then holds all three to the rig's third decimal. What the
    // capture shows by it: the snap is the law on the pose the body held BEFORE the set-feet, not a property of the
    // wall -- from a level park the same placing snapped to 13.316 (SNAP-TICKS). A consistency check, not a prediction.
    const fire: Vec3 = [0, 15, 12.797], aim: Vec3 = [0, 15, 4.797];
    for (const [d, logged] of [[6, 12.682], [9, 12.749], [11, 12.794]] as const) {
      expect(Math.abs(d - push(d, aim, fire)[2] - logged), `placed ${d} u out`).toBeLessThan(0.002);
    }
  });
});

describe('the law on the points PC 1 logged in its holds (r0004, 2026-12-14, M51\'s guardwall, the M4A1 SD; readings of a capture, unscored, one machine)', () => {
  // The rig's legs L3 (a walk-in, rifle up) and L1 (standing still), in lockstep, three trials alike a leg: the hold's or
  // rest's distance from the guardwall's plane, the walk's velocity `+0x64`, and the MEAN of the cached points
  // `+0x14a0` / `+0x14b0` over each hold (its mail lines of 2026-12-14T05:59Z, 06:19Z and 06:29Z; the records are on the
  // rig). Nothing is fitted: the logged points and the logged walk go in, the law is stepped a game frame at a time,
  // and where it settles must be where the original stood. The tolerance is 0.06 u: the points are means over a gait
  // cycle (one word swings 0.7 to 1.1 u through it) and each hold itself ranges 0.15 to 0.41 u about its mean.
  const NL = Math.hypot(0.983, 0.184);
  const GN: Vec3 = [0.983 / NL, 0, -0.184 / NL];                  // the guardwall's normal, as logged at `+0x1150`
  const GUARDWALL = { point: [0, 0, 0] as Vec3, normal: GN };
  const settle = (aim: Vec3, fire: Vec3, velocity: Vec3, from: number): number => {
    let feet: Vec3 = [GN[0] * from, 0, GN[2] * from];
    const walk: Vec3 = [velocity[0] / 30, 0, velocity[2] / 30];    // a game frame's displacement
    for (let i = 0; i < 200; i++) {
      const out = weaponLinePush(walk, feet, aim, fire, GUARDWALL, 1, 'stand', COS50);
      feet = [feet[0] + out[0], 0, feet[2] + out[2]];
    }
    return feet[0] * GN[0] + feet[2] * GN[2];
  };
  const FULL: Vec3 = [-60.80, 0, 13.57], HALF: Vec3 = [-24.33, 0, 5.43];   // `+0x64` in the full- and half-stick holds

  it('L3, the walk-in at full stick (held 13.79 [13.57-13.96]): the law holds the logged walk on the logged points at 13.78', () => {
    expect(Math.abs(settle([-6.144, 14.013, 0.014], [-13.748, 12.320, 1.829], FULL, 30) - 13.79)).toBeLessThan(0.06);
  });

  it('L3 at half stick (held 12.76 [12.68-12.83]): 12.81', () => {
    expect(Math.abs(settle([-5.039, 14.590, -0.936], [-12.692, 13.334, 1.021], HALF, 30) - 12.76)).toBeLessThan(0.06);
  });

  it('L3 looking 20 degrees up (held 12.01) and 20 down (held 13.62): 11.99 and 13.61 -- the walk taken as the full stick\'s (its velocity is not in the rig\'s line: inferred)', () => {
    expect(Math.abs(settle([-4.559, 16.308, -0.346], [-12.015, 18.599, 1.426], FULL, 30) - 12.01)).toBeLessThan(0.06);
    expect(Math.abs(settle([-5.806, 14.759, 0.339], [-13.396, 14.223, 2.802], FULL, 30) - 13.62)).toBeLessThan(0.06);
  });

  it('L1, standing still (the feet 6.186 -> 10.35, 14.05, 15.78, 16.04, 16.07, 16.08): the rest on the logged points is 16.12, approached from below', () => {
    const rest = settle([-8.102, 14.591, -0.025], [-15.729, 13.237, 1.971], [0, 0, 0], 6.186);
    expect(Math.abs(rest - 16.08)).toBeLessThan(0.06);
    expect(rest).toBeGreaterThan(16.08);                           // an ease's limit: the capture's last frame is still closing on it
  });

  it('so every stand-off the port missed on 2026-12-14 was its POINTS, not the law: the same walk on a still raised pose (the firepoint 15.5 ahead) holds 1.6 u further out', () => {
    const stillPose = settle([-8.102, 14.591, -0.025], [-15.729, 13.237, 1.971], FULL, 30);
    expect(stillPose - 13.79).toBeGreaterThan(1.5);
  });
});
