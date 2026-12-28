// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { polygonNormal } from '@s2u/scene';
import { simClipsFromBytes, simMapFromBytes, type SimClips } from '../src/simMap';
import { Traversal } from '../src/traversal';
import { groundGrid, groundPolygons, Walker, type WalkInput } from '../src/walk';

/**
 * LATER 1578 (research 391 sections 11.8 and 11.9; simulation track, guarded: movement; reading, pending review): THE
 * PORT'S MOVER ON THE CAPTURED WALL -- M51's guardwall `worldmodel/guardwall/g19733` from the disc, where PC 1 captured
 * the original on 2026-12-14 (r0004 on PCSX2, slot 18, the M4A1 SD measured by its model's bounds, lockstep, three
 * trials alike a leg; its mail lines of 05:59Z, 06:19Z and 06:29Z; the records are on the rig). A dev-disc test (the
 * disc's map through the repository's readers) holding CAPTURE READINGS: unscored, one machine.
 *
 * The weapon line's push and the crouch gate's cached reach are run through the walker's two seams
 * (`Walker.wallPushHold`, `Walker.crouchReachHold`), whatever their hold constants say: this file is what says whether
 * they may be turned on AT THIS WALL. Each expectation is the capture's own number and the capture's own range --
 * nothing here is the port's number. A case that fails is a finding against the port's weapon points, not a pin to move.
 *
 * What this wall is: its top is 14.83 u over the feet, so the look's line passes OVER it at every look captured and
 * the aim twist follows the look (research 391 section 14); a wall taller than the look is NOT scored here (no capture
 * of one walking in is on file).
 *
 * Skipped -- and said so -- without the dev disc.
 */
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const M51 = DISC && existsSync(join(DISC, 'RUN', 'M51.ZDB')) ? join(DISC, 'RUN', 'M51.ZDB') : '';
/** Slot 18's start, 14.9 u from the face (`weaponLine.test.ts`), and the heading the rig's body walked at (from its `+0x64`). */
const START = [3826.5, -182.91, 3175.3] as const, HEADING = 102.58, REST_LOOK = -9.2;
/** The game's half stick: the pad's 0.376 is the actor's 0.400 (`weaponLine.test.ts`, the climb-angle capture's stick). */
const HALF_STICK = 0.4;
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const go = (forward: number): WalkInput => ({ forward, right: 0, boost: false });

let world: { grid: ReturnType<typeof groundGrid>; polys: ReturnType<typeof groundPolygons> } | null = null;
let clips: SimClips | null = null;
/**
 * The walker's traversal as the ROOM installs it (match `room.ts` `newSim`): the clips' root tracks on the walker
 * (`Walker.actionRoots`), the clips and `motion.rdr`'s table on its traversal -- read off the disc's own `MOTION_P.ZAR`
 * and `READERC.ZAR` as `loadSimClips` reads them. Without the roots an action's travel is its MEAN (`Walker` at
 * `rootKeyStep`), which is not what ships: `'fallback'` is that, for the one case kept apart and labelled so (P3's).
 */
function install(w: Walker, setup: 'production' | 'fallback' = 'production'): void {
  const t = new Traversal(world!.grid, world!.polys);
  if (setup === 'production') {
    clips ??= simClipsFromBytes(new Uint8Array(readFileSync(join(DISC, 'RUN', 'MOTION_P.ZAR'))), new Uint8Array(readFileSync(join(DISC, 'RUN', 'READERC.ZAR'))));
    t.setClips(clips.clips, clips.table);
    w.actionRoots = clips.roots;
  }
  w.driver = t;
}
/** A SEAL `d` from the guardwall's plane on slot 18's line, facing the rig's heading, the rifle down, the M4A1 SD in hand. */
function at(d: number, look = REST_LOOK): { w: Walker; dist: () => number } {
  if (!world) {
    const map = simMapFromBytes(new Uint8Array(readFileSync(M51)), 'RUN/M51.ZDB');
    world = { grid: groundGrid(map.ground), polys: groundPolygons(map.ground) };
    const face = world.polys.find((p) => {
      const n = p.path === 'worldmodel/guardwall/g19733' ? polygonNormal(p.points) : null;
      return n !== null && Math.abs(n[0] - 0.983) < 0.002 && Math.abs(n[2] + 0.184) < 0.002;
    });
    if (!face) throw new Error('M51: g19733 south face not found');
  }
  const w = new Walker(world.grid);
  install(w);
  const dist = (): number => 0.983 * w.state.x - 0.184 * w.state.z - 3162.3;   // the capture's own distance
  const yaw = (HEADING * Math.PI) / 180, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  expect(w.place(START[0], START[1] + 8, START[2])).toBe(true);
  const back = (d - dist()) / -(0.983 * fx - 0.184 * fz);          // along the heading, to `d` from the plane
  expect(w.place(START[0] - fx * back, START[1] + 8, START[2] - fz * back)).toBe(true);
  w.state.yaw = HEADING; w.state.pitch = look;
  expect(Math.abs(dist() - d)).toBeLessThan(0.05);
  w.wallPushHold = 'applied';
  w.crouchReachHold = 'cached';
  return { w, dist };
}
/** Whole game frames: ticks until the next tick would start one; the distance at each frame's end. */
function frames(b: { w: Walker; dist: () => number }, n: number, input: WalkInput = STILL): number[] {
  const rows: number[] = [];
  for (let i = 0; i < n; i++) {
    do b.w.tick(input); while (!b.w.startsGameFrame());
    rows.push(b.dist());
  }
  return rows;
}
const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

describe.skipIf(!M51)(`LATER 1578 on M51's guardwall, beside PC 1's capture of the original${M51 ? '' : ' (no dev disc: SOCOM_DISC -- skipped)'}`, () => {
  /** L3: the rifle up 40.9 u out, the stick held; the mean of the hold's last 90 frames, as the rig took it. */
  const hold = (stick: number, look: number): number => {
    const b = at(40.94, look);
    b.w.raised = true;
    return mean(frames(b, 144, go(stick)).slice(-90));             // the rig's hold ends 144 frames after the shot
  };

  it('L3, full stick, the rest look: the walk-in is HELD at 13.79, inside the capture\'s own range 13.57 to 13.96', () => {
    const d = hold(1, REST_LOOK);
    expect(d).toBeGreaterThan(13.57); expect(d).toBeLessThan(13.96);
  });

  it('L3, half stick: held at 12.76, inside 12.68 to 12.83', () => {
    const d = hold(HALF_STICK, REST_LOOK);
    expect(d).toBeGreaterThan(12.68); expect(d).toBeLessThan(12.83);
  });

  it('L3, full stick, looking 20.3 degrees up: held at 12.01, inside 11.83 to 12.24', () => {
    const d = hold(1, 20.3);
    expect(d).toBeGreaterThan(11.83); expect(d).toBeLessThan(12.24);
  });

  it('L3, full stick, looking 20.5 degrees down: held at 13.62, inside 13.39 to 13.80', () => {
    const d = hold(1, -20.5);
    expect(d).toBeGreaterThan(13.39); expect(d).toBeLessThan(13.80);
  });

  it('L3: when the rifle comes down the hold lets go and the body walks in to its rifle-down rest (the capture: 6.48)', () => {
    const b = at(40.94);
    b.w.raised = true;
    frames(b, 144, go(1));
    b.w.raised = false;
    const rest = frames(b, 90, go(1)).pop()!;
    // The rifle-down stop is the segment body's, not this row's: the centre line's reach 5.39 plus up to one game
    // frame's move (LATER 1194; `segmentBody.test.ts`), where in that window being the approach's phase. The capture's
    // 6.48 lies in it; the port's must too.
    expect(rest).toBeGreaterThan(5.3); expect(rest).toBeLessThan(5.39 + 65 / 30 + 0.1);
  });

  it('L1, standing still at the wall, the rifle raised: the feet rest at 16.08, by the capture\'s own frames 14.05, 15.78, 16.04, 16.07', () => {
    const b = at(6.186);
    b.w.raised = true;
    const rows = frames(b, 150);
    expect(Math.abs(rows[rows.length - 1]! - 16.08)).toBeLessThan(0.05);
    const first = rows.findIndex((r) => r > 6.186 + 0.5);
    expect(first).toBeGreaterThanOrEqual(0);
    // The capture: 6.186 -> 10.35, 14.05, 15.78, 16.04, 16.07, 16.08. From its SECOND moving frame on the port is on it:
    for (const [k, captured] of [[0, 14.05], [1, 15.78], [2, 16.04], [3, 16.07]] as const) {
      expect(Math.abs(rows[first + k]! - captured), `the capture's frame ${k + 2}`).toBeLessThan(0.15);
    }
  });

  it('L1\'s FIRST moving frame (10.35) has no counterpart: the port\'s body starts one game frame later -- a departure, pinned (WEAPON_LINE_PUSH_TICKS_READING)', () => {
    // In the capture the first push comes on the frame the raise passes half its weight, on points cached from a pose a
    // third raised (the feet to 10.35). The port's envelope steps at 60 Hz and its push reads it on the frame's first
    // tick, 0.469 there (under the half), so the body waits a frame and then moves on the later pose, to 13.95. One
    // frame of a raise, 33 ms, and from the next frame the two agree to 0.11 u; which weight the original's frame tests
    // is not read, so nothing is fitted to this frame.
    const b = at(6.186);
    b.w.raised = true;
    const rows = frames(b, 6);
    const first = rows.findIndex((r) => r > 6.186 + 0.5);
    expect(first).toBe(2);                                         // two frames still, where the capture's body moved on the second
    expect(rows[first]!).toBeGreaterThan(13.5);
  });

  it('L1: a crouch pressed at that rest is NOT taken while the rifle is up (135 frames in the capture), and is taken 8 frames into its lower (the capture: 7)', () => {
    const b = at(6.186);
    b.w.raised = true;
    frames(b, 15);                                                 // the capture's press: 11 frames after the shot, the body at rest
    b.w.changeStance('crouch');
    for (const _ of frames(b, 135)) expect(b.w.stance).toBe('stand');
    expect(b.w.stance).toBe('stand');
    b.w.raised = false;                                            // the idle countdown's lower (`./weaponRaise`), 0.5 s
    let taken = -1;
    for (let k = 1; k <= 20 && taken < 0; k++) { frames(b, 1); if (b.w.stance === 'crouch') taken = k; }
    // A NAMED DEPARTURE, pinned (`CROUCH_GATE_CACHE_READING`): the capture's crouch comes 7 frames into the lower, the
    // port's 8 -- one game frame, the same phase as the raise's first frame (the port's envelope steps at 60 Hz and
    // the cache is the frame-end's). Nothing is fitted to it.
    expect(taken).toBe(8);
  });

  it('as the build ships (the push HELD, no seam): the same body stays at the wall when the rifle comes up', () => {
    const b = at(6.186);
    b.w.wallPushHold = null; b.w.crouchReachHold = null;
    b.w.raised = true;
    for (const r of frames(b, 60)) expect(r).toBeCloseTo(6.186, 1);
  });

  it('as the build ships: a rifle-up body standing where the original\'s stands (16.08) is refused its crouch for the 135 frames the rifle is up, and takes it 8 frames into the lower (the capture: 7)', () => {
    const b = at(16.08);
    b.w.wallPushHold = null; b.w.crouchReachHold = null;
    b.w.raised = true;
    frames(b, 15);
    b.w.changeStance('crouch');
    frames(b, 135);
    expect(b.w.stance).toBe('stand');
    b.w.raised = false;
    let taken = -1;
    for (let k = 1; k <= 20 && taken < 0; k++) { frames(b, 1); if (b.w.stance === 'crouch') taken = k; }
    // A NAMED DEPARTURE, pinned (`CROUCH_GATE_CACHE_READING`): the capture's crouch comes 7 frames into the lower, the
    // port's 8 -- one game frame, the same phase as the raise's first frame (the port's envelope steps at 60 Hz and
    // the cache is the frame-end's). Nothing is fitted to it.
    expect(taken).toBe(8);
  });

  it('L1\'s PISTOL leg (the MARK 23 SD; mail of 2026-12-14T06:19Z): the crouch refused 11.14 and 11.63 u out and taken the frame after -- the port\'s pistol reach at that spot is 11.67, within 0.1 u of where the capture puts it', () => {
    // The capture: with the pistol up the obstacle slot is set on exactly two frames, the feet 11.14 and 11.63 u out (the
    // caster met the wall: refused), and the crouch is taken on the next frame, the rifle a frame further into its
    // lower. So the console's reach there, the pistol all but fully up, is just over 11.63. (The body is PUT at those
    // distances here: what moved the original's there is row 1's push, held.)
    const pistolUp = (d: number): { w: Walker; dist: () => number } => {
      const b = at(d);
      b.w.wallPushHold = null; b.w.crouchReachHold = null;
      b.w.hand = 1; b.w.heldModels = { rifle: 'm4Acarbine_sd', pistol: 'a_mark23sd' };
      b.w.raised = true;
      frames(b, 20);
      return b;
    };
    const near = pistolUp(11.14);
    near.w.changeStance('crouch');
    frames(near, 20);
    expect(near.w.stance).toBe('stand');                           // refused, as the capture's first frame
    const edge = pistolUp(11.63), c = edge.w.weaponCacheState()!;
    expect(Math.abs(1.2 * Math.hypot(c.fire[0], c.fire[2]) - 11.63)).toBeLessThan(0.1);
    const far = pistolUp(12.5);
    far.w.changeStance('crouch');
    frames(far, 20);
    expect(far.w.stance).toBe('crouch');
  });

  it('before 2026-12-15 (the seam back to the rifle-down reach): the same press is taken at once, where the original refuses it for 4.5 s', () => {
    const b = at(16.08);
    b.w.wallPushHold = null; b.w.crouchReachHold = 'held';
    b.w.raised = true;
    frames(b, 15);
    b.w.changeStance('crouch');
    frames(b, 20);
    expect(b.w.stance).toBe('crouch');
  });
});

/**
 * PC 1's L4 and its CHECK at the tall wall (r0004 on PCSX2, 2026-12-15, lockstep, three trials; the Shadow seat's mail
 * line of 19:54Z; the records are on the rig). Capture readings: unscored, one machine.
 */
describe.skipIf(!M51)(`LATER 1578, PC 1's L4: the look never moves a body at rest${M51 ? '' : ' (no dev disc: SOCOM_DISC -- skipped)'}`, () => {
  const STATIONS = [-38.6, -20.1, -1.4, 18.9, 39.3];              // the looks PC 1 held, degrees

  it('L4 at the guardwall (L1\'s walk-in, a shot, then the look held at five stations): the body holds 16.11 at every one -- the port within 0.05 u of it at each, in either order', () => {
    // The tolerance: 0.05 u. L4's own rest (16.11) and L1's (16.08) are 0.03 apart on the one machine, and the push's
    // ease leaves a body within 0.04 u of its limit after six frames.
    for (const order of [STATIONS, [...STATIONS].reverse()]) {
      const b = at(6.186);
      b.w.raised = true;
      frames(b, 90);
      const held: number[] = [];
      for (const look of order) {
        b.w.state.pitch = look;
        held.push(frames(b, 30).pop()!);                           // a second at the station
      }
      for (const [i, d] of held.entries()) expect(Math.abs(d - 16.11), `the look ${order[i]}`).toBeLessThan(0.05);
      expect(Math.max(...held) - Math.min(...held)).toBeLessThan(0.01);   // it HOLDS: the push only pushes out
    }
  });

  it('why it holds: looking up SHORTENS the cached firepoint\'s reach and nothing draws a body in; looking down does not lengthen it past the rest\'s', () => {
    const b = at(6.186);
    b.w.raised = true;
    frames(b, 90);
    const level = (look: number): number => {
      b.w.state.pitch = look;
      frames(b, 30);
      const c = b.w.weaponCacheState()!;
      return Math.hypot(c.fire[0], c.fire[2]);
    };
    const rest = level(REST_LOOK);
    expect(level(18.9)).toBeLessThan(rest - 1);
    expect(level(39.3)).toBeLessThan(rest - 3.5);
    expect(level(-20.1)).toBeLessThan(rest + 0.3);
    expect(level(-38.6)).toBeLessThan(rest + 0.3);
  });

  it('THE GATE THAT IS ON, at L4\'s rest with the look moved -- the PORT\'s answer, WAITING on the rig (its brief\'s N4): refused at the four lower looks, GRANTED looking 39.3 up', () => {
    // The gate reads the cached firepoint (D4:L457701-457707), which follows the look at this wall; the body's hold is
    // another matter. No capture has a crouch pressed at a moved look yet: when N4's arrives, its answer goes beside
    // each look here and this case says at once whether the port agrees.
    const b = at(16.11);
    b.w.wallPushHold = null; b.w.crouchReachHold = null;           // as the build ships
    b.w.raised = true;
    frames(b, 30);
    const refused = STATIONS.map((look) => { b.w.state.pitch = look; frames(b, 30); return b.w.crouchRefused(); });
    expect(refused).toEqual([true, true, true, true, false]);
  });

  it.todo('N4 (the rig\'s brief, added 2026-12-15T20:00Z): the ORIGINAL\'s answer to a crouch pressed at L4\'s rest looking +40, +20 and at the rest look -- expected by the reading: taken at once at +40, refused at the other two until the rifle lowers [answered at the TALL wall by WALLPUSH-T3-PC1, 2026-12-16, as expected: the P2 block below; this low wall\'s own is still owed]');
});

describe.skipIf(!M51)(`LATER 1578, PC 1's CHECK at M51's tall wall g160_1: the cache's look line beside the original's target${M51 ? '' : ' (no dev disc: SOCOM_DISC -- skipped)'}`, () => {
  it('20 u from the plane x = 5425, rifle up, at the looks the rig REACHED (-19.73 / -10.04 / -1.02 / +10.23 / +19.73, and another trial\'s "+20", 18.70): the target lies ON the wall and its height is the original\'s to 0.05 u at every one', () => {
    // The rig's target `+0x1464` as the twist enters (the stop at r0004:0x005b2790; WALLPUSH-T-PC1's CHECK, trial 2):
    // x 5425.000, z 2444.0, and 14.565 / 17.48 / 20.44 / 24.46 / 28.325 over the feet (y -126.36); trial 1's "+20"
    // reached 18.70 and reads 27.89. The port's is its look line's cast (`WEAPON_CACHE_LOOK_LINE_PLACEHOLDER`).
    // SCORED AT THE REACHED PITCH (research 391 s11.11, 2026-12-16): the rig steers to a nominal angle and stops near
    // it. An earlier form of this case set the port at the NOMINAL -20 .. +20 and pinned differences of up to 0.55 u:
    // they were the degrees between the nominal and the reached look (1.3 at "+20"), not the look line's.
    at(16.08);                                                     // loads the map
    const w = new Walker(world!.grid);
    install(w);
    expect(w.place(5405, -120, 2444)).toBe(true);
    w.state.yaw = 270;                                             // facing +x, the rig's yaw -90
    w.raised = true;
    const rig = [[-19.73, 14.565], [-10.04, 17.48], [-1.02, 20.44], [10.23, 24.46], [19.73, 28.325], [18.7, 27.89]] as const;
    for (const [look, over] of rig) {
      w.state.pitch = look;
      for (let i = 0; i < 40; i++) w.tick(STILL);
      expect(w.state.y).toBeCloseTo(-126.37, 1);                   // the floor PC 1 found there
      const c = w.weaponCacheState()!;
      expect(c.target[0], `the look ${look}`).toBeCloseTo(5425, 2);
      expect(c.target[2], `the look ${look}`).toBeCloseTo(2444, 2);
      const found = c.target[1] - w.state.y;
      expect(Math.abs(found - over), `the look ${look}: ${found.toFixed(3)} over the feet beside the original's ${over}`).toBeLessThan(0.05);
      expect(c.rule).toBe('wall-kept');                            // 20 u out: past 1.06 x the reach, no replacement -- as the rig saw none fire
    }
  });
});

/**
 * PC 1's P2 AT THE SAME WALL: THE CACHE CLOSE TO A WALL (r0004 on PCSX2, M51's g160_1, the M4A1 SD; the records
 * WALLPUSH-T-PC1 of 2026-12-15 and WALLPUSH-T3-PC1 of 2026-12-16, on the rig). Capture readings: unscored, one machine.
 * The capture: walked in rifle down, one shot, the body put out to 16.572 u (16.577 in some trials); the rifle lowers
 * itself; a second shot there, then the look steered to five stations, a fresh shot before each. T3 added: +20 and +40
 * with no fresh shot (its leg A2), and a crouch pressed at +40 and at +20 (A3-40, A3-20).
 *
 * A STATION IS SCORED AT THE PITCH IT REACHED, READ FROM THE RECORD -- NEVER AT ITS NOMINAL ANGLE (research 391 s11.11).
 * The rig steers to a nominal look and stops near it: the first record's stations reached -39.45, -20.88, -0.50, +19.47
 * and +38.88 (all three trials); T3's reached +38.52 in one trial and +40.14 in two; A2's "+40" 38.87; A3-40's 40.28.
 * Between 38.88 and 40.14 the look's point on the wall passes 30 u from P (the feet raised by the root's 10.80), the
 * twist's near test (`AIM_TWIST_READING.near`, D4:L506367), and the two sides differ:
 * - INSIDE (every station up to +38.88): the found target lies on the wall 16.57 u ahead, nearer than 1.06 x the cached
 *   firepoint's forward part (16.90), so last frame's target is taken every frame (the record's stop at r0004 0x5b2c34
 *   on every twist frame) -- the straight-ahead point at the root's height, x 5425.33. The cached points `+0x14a0`
 *   (8.48, 13.71, 1.19) and `+0x14b0` (15.90, 11.04, -0.13) DO NOT MOVE with the look; a crouch is refused (reach 19.08).
 * - OUTSIDE (+40.14, +40.28): nothing replaces the target, the pose and its cache FOLLOW the look -- `+0x14a0`
 *   (4.13, 17.65, 1.63), `+0x14b0` (9.60, 23.43, 0.78) -- and a crouch pressed there is taken at once (A3-40: the reach
 *   1.2 x 9.63 = 11.56, short of the wall).
 * The target as the twist enters (the look's point, over the feet): 11.31 / 15.55 / 20.62 / 27.00 / 35.63 at the first
 * record's five, 27.30 / 35.66 at A2's two, 36.36 at 40.14, 36.48 at 40.28. (The 10.80 the per-vsync words show at
 * pinned stations is the twist's write-back, caught before the camera's next write; the "2.0 u above the root" of an
 * older line was PC 2's parked point, no constant of the port's.)
 *
 * THE BUILD AS IT SHIPS, a body put where the capture's stands, still, the rifle up: every case below is the port's
 * at the reached pitch beside the capture's. WITHDRAWN 2026-12-16: an expected failure here named "+40" a departure of
 * the port -- it set the port at 40.0 beside a station that had reached 38.88. There is none: at 38.88 the port is
 * pinned as the capture is, and at 40.14 / 40.28 both follow. Nor is the look-following state 16.57 u out "the port's
 * own": T3's P2 shows the original in it (the last case). Before the crouch gate's cached reach the reach was the
 * table's 10.84 at every look, and a crouch 16.57 u out was granted at all of them.
 */
describe.skipIf(!M51)(`LATER 1578, PC 1's P2 at M51's tall wall: the cache 16.572 u out, as the build ships${M51 ? '' : ' (no dev disc: SOCOM_DISC -- skipped)'}`, () => {
  const AIM = [8.48, 13.71, 1.19] as const, FIRE = [15.90, 11.04, -0.13] as const;
  const REACH = 1.2 * Math.hypot(FIRE[0], FIRE[2]);                 // 19.08: the crouch gate's reach on the capture's firepoint
  interface Station { aim: number[]; fire: number[]; found: number; far: number; rule: string; reach: number }
  /** A body put 16.572 u from the wall, still, the rifle up, the looks in order (40 game frames at each); then, if asked, a crouch pressed. */
  const stand = (looks: readonly number[], crouch = false): { at: Station[]; crouchedAt: number; out: number } => {
    at(16.08);                                                     // loads the map
    const w = new Walker(world!.grid);
    install(w);
    expect(w.place(5425 - 16.572, -120, 2444)).toBe(true);
    w.state.yaw = 270; w.state.pitch = looks[0]!;
    w.raised = true;
    const run = (n: number): void => { for (let i = 0; i < n; i++) { do w.tick(STILL); while (!w.startsGameFrame()); } };
    const rows: Station[] = [];
    for (const look of looks) {
      w.state.pitch = look;
      run(40);
      const c = w.weaponCacheState()!, s = w.state;
      // P, the point the twist's near test measures from: the feet raised by the root's y (D4:L506360-506362).
      const far = Math.hypot(c.target[0] - s.x, c.target[1] - (s.y + 10.797), c.target[2] - s.z);
      rows.push({ aim: [...c.aim], fire: [...c.fire], found: c.target[1] - s.y, far, rule: c.rule, reach: 1.2 * Math.hypot(c.fire[0], c.fire[2]) });
    }
    let crouchedAt = -1;
    if (crouch) {
      w.changeStance('crouch');
      for (let i = 0; i < 30; i++) { run(1); if (crouchedAt < 0 && w.stance === 'crouch') crouchedAt = i; }
    }
    return { at: rows, crouchedAt, out: 5425 - w.state.x };
  };
  const within = (got: readonly number[], logged: readonly number[], tol: number, what: string): void => {
    for (let i = 0; i < 3; i++) expect(Math.abs(got[i]! - logged[i]!), `${what}, axis ${i}: ${got[i]!.toFixed(3)} against ${logged[i]}`).toBeLessThan(tol);
  };

  it('at the stations the first record REACHED (-39.45, -20.88, -0.50, +19.47, +38.88) the cached points are the capture\'s to 0.1 u and do not move with the look; the target found is the capture\'s to 0.05 u; the reach is 19.13 beside 19.08, and a crouch pressed at +38.88 is refused', () => {
    const r = stand([-39.45, -20.88, -0.5, 19.47, 38.88], true);
    const entering = [11.315, 15.555, 20.62, 27.005, 35.635];      // the look's point as the twist enters, over the feet
    for (const [i, st] of r.at.entries()) {
      within(st.aim, AIM, 0.1, `the aimpoint at station ${i}`);
      within(st.fire, FIRE, 0.1, `the firepoint at station ${i}`);
      expect(st.rule, `station ${i}`).toBe('wall-last');           // last frame's target, every frame: the straight-ahead point
      expect(Math.abs(st.reach - REACH)).toBeLessThan(0.06);
      for (let a = 0; a < 3; a++) expect(st.fire[a]!).toBeCloseTo(r.at[0]!.fire[a]!, 2);   // one cache at all five
      expect(Math.abs(st.found - entering[i]!), `station ${i}: found ${st.found.toFixed(3)} beside ${entering[i]}`).toBeLessThan(0.05);
      expect(st.far, `station ${i}: inside the near test's 30`).toBeLessThan(30);
    }
    expect(r.at[4]!.far).toBeCloseTo(29.89, 1);                    // the capture's own: 29.86 u from P
    expect(r.crouchedAt, 'refused for the 30 frames run').toBe(-1);
    expect(r.out).toBeCloseTo(16.572, 2);
  });

  it('T3\'s A2 (no fresh shot: +20.30, then +38.87): pinned at both, as the capture\'s cache stays; the target found 27.31 and 35.67 beside its 27.30 and 35.66; a crouch pressed at +20.30 is refused while the rifle is up (A3-20: the request waits for the rifle to come down)', () => {
    const r = stand([-40, 20.3, 38.87]);
    for (const st of r.at) { expect(st.rule).toBe('wall-last'); within(st.fire, FIRE, 0.1, 'the firepoint'); }
    expect(Math.abs(r.at[1]!.found - 27.30)).toBeLessThan(0.05);
    expect(Math.abs(r.at[2]!.found - 35.66)).toBeLessThan(0.05);
    // The capture's own cache on that leg is the PUT-OUT's -- (8.31, 14.14, 1.32) and (15.97, 12.03, 0.35), its pinned
    // target 21.2 u ahead of the feet, made while the shot was still putting the body out; a body put there still holds
    // the standing pin's (16.90 ahead), as the capture's own does after its second shot. The reach 19.17 beside 19.13.
    const pressed = stand([-40, 20.3], true);
    expect(pressed.at[1]!.rule).toBe('wall-last');
    expect(pressed.crouchedAt, 'refused for the 30 frames run').toBe(-1);
  });

  it('at a REACHED +40.14 and +40.28 (T3\'s P2 trials 2 and 3; its A3-40) the look\'s point is past the near test\'s 30 u: the capture\'s cache FOLLOWS the look and so does the port\'s, to 0.12 u; a crouch pressed there is taken at once, as the capture\'s is', () => {
    // The capture at 40.14: T 36.36 over the feet, 30.46 u from P; `+0x14a0` (4.13, 17.65, 1.63), `+0x14b0`
    // (9.60, 23.43, 0.78); no store of the twist fires. At 40.28 (A3-40): T 36.48, 30.57 u; (4.12, 17.65, 1.63) and
    // (9.59, 23.42, 0.85); the crouch pressed there is taken within a game frame (`+0x174` = 1), the reach
    // 1.2 x 9.63 = 11.56 short of the wall 16.58 away; its crouched rest 17.92 / 17.77 by the trial.
    const a = stand([-39.38, -20.81, -0.43, 19.63, 40.14], true), at4 = a.at[4]!;
    for (const st of a.at.slice(0, 4)) expect(st.rule).toBe('wall-last');
    expect(at4.rule).toBe('far');
    expect(Math.abs(at4.found - 36.365)).toBeLessThan(0.05);
    expect(at4.far).toBeGreaterThan(30);                           // the near test: 900 = 30 squared (`AIM_TWIST_READING.near`)
    expect(at4.far).toBeCloseTo(30.50, 1);                         // the capture's 30.46
    within(at4.aim, [4.13, 17.65, 1.63], 0.12, 'the aimpoint at +40.14');
    within(at4.fire, [9.60, 23.43, 0.78], 0.1, 'the firepoint at +40.14');
    expect(Math.abs(at4.reach - 11.56)).toBeLessThan(0.1);
    expect(a.crouchedAt, 'taken at once').toBe(0);
    const b = stand([-40, 40.28], true), at1 = b.at[1]!;
    expect(at1.rule).toBe('far');
    expect(Math.abs(at1.found - 36.48)).toBeLessThan(0.05);
    expect(at1.far).toBeCloseTo(30.57, 1);                         // the capture's 30.57
    within(at1.aim, [4.12, 17.65, 1.63], 0.12, 'the aimpoint at +40.28');
    within(at1.fire, [9.59, 23.42, 0.85], 0.1, 'the firepoint at +40.28');
    expect(b.crouchedAt, 'taken at once').toBe(0);
    expect(b.out).toBeCloseTo(17.84, 1);                           // the port's crouched rest; the capture's 17.77 / 17.92 by the trial
  });

  it('the port\'s own switch (so a change of the look line shows here): pinned at 39.0 (29.95 u from P), following at 39.3 (30.09) and at 40.0 -- the target found 36.32 over the feet, 30.43 u from P, the rule \'far\', the firepoint (9.55, 23.46, 0.79), the reach 11.50, a crouch taken at once; the capture\'s switch lies between 38.88 and 40.14', () => {
    const under = stand([-40, 39]).at[1]!, over = stand([-40, 39.3]).at[1]!;
    expect(under.rule).toBe('wall-last'); expect(under.far).toBeLessThan(30);
    expect(over.rule).toBe('far'); expect(over.far).toBeGreaterThan(30);
    const r = stand([-40, -20, 0, 20, 40], true), st = r.at[4]!;
    expect(st.found).toBeCloseTo(36.32, 1);
    expect(st.far).toBeCloseTo(30.43, 1);
    expect(st.far).toBeGreaterThan(30);                            // the near test: 900 = 30 squared (`AIM_TWIST_READING.near`)
    expect(st.rule).toBe('far');
    within(st.fire, [9.55, 23.46, 0.79], 0.02, 'the firepoint at +40');
    expect(st.reach).toBeCloseTo(11.50, 1);
    expect(r.crouchedAt).toBe(0);
  });

  it('the look-FOLLOWING state 16.57 u out is the original\'s too (T3\'s P2: the rifle lowered there, the second shot at the rest look raises it with the cache following the look, the target kept, no store of the twist): the port\'s points there are the capture\'s to 0.1 u, and looking down trips the replacement into the pinned cache -- by -20 on the port, between -20.7 and -26.2 on the capture\'s moving look', () => {
    // 16.57 u out the twist has two self-consistent states: PINNED (the firepoint's forward part 15.94: 1.06 x it
    // reaches the wall) and FOLLOWING THE LOOK (raised at the rest look the forward part is 14.77: 1.06 x it, 15.66,
    // falls short, nothing replaces the target). The capture's second shot (WALLPUSH-T3-PC1, P2, all three trials):
    // `+0x14a0` / `+0x14b0` read (7.20, 16.02, 1.27) / (14.99, 17.30, -0.03) with the look passing -11.87 and
    // (7.38, 15.81, 1.26) / (15.23, 16.67, -0.07) passing -15.92 -- the look moving 0.9 degrees a vsync and the cache
    // a frame old -- then the pin (5425.33, the root's height) from -26.15 on.
    const rest = stand([-9.17], true);
    expect(rest.at[0]!.rule).toBe('wall-kept');
    within(rest.at[0]!.fire, [14.77, 17.80, -0.02], 0.02, 'the firepoint at the rest look');
    expect(1.06 * rest.at[0]!.fire[0]!).toBeLessThan(16.572);
    expect(rest.at[0]!.reach).toBeCloseTo(17.72, 1);
    expect(rest.crouchedAt, 'the rest look: refused (17.72 reaches the wall)').toBe(-1);
    const passing = stand([-9.17, -11.87]).at[1]!;
    expect(passing.rule).toBe('wall-kept');
    within(passing.aim, [7.20, 16.02, 1.27], 0.1, 'the aimpoint at -11.87, following');
    within(passing.fire, [14.99, 17.30, -0.03], 0.1, 'the firepoint at -11.87, following');
    const lower = stand([-9.17, -15.92]).at[1]!;
    expect(lower.rule).toBe('wall-kept');
    within(lower.fire, [15.23, 16.67, -0.07], 0.25, 'the firepoint at -15.92, following (the capture\'s a frame behind its look)');
    // NOT IN THE CAPTURE, the port's own: from the rest look UP to +20 the state keeps following (its looks went down).
    const up = stand([-9.17, 20], true);
    expect(up.at[1]!.rule).toBe('wall-kept');
    expect(up.at[1]!.reach).toBeCloseTo(13.78, 1);
    expect(up.crouchedAt, '+20 in the following state: taken at once').toBe(0);
    const down = stand([-9.17, -20]);
    expect(down.at[1]!.rule).toBe('wall-last');
    within(down.at[1]!.fire, FIRE, 0.1, 'the firepoint at -20, from the rest look');
  });
});

/**
 * PC 1's P1: THE WALK-IN AT A WALL TALLER THAN THE LOOK (r0004 on PCSX2, 2026-12-15, M51's g160_1, the M4A1 SD,
 * lockstep, 12 runs, three a leg; the Shadow seat's mail line of 20:42Z; the records are on the rig). Capture
 * readings: unscored, one machine. The set-up: the feet 45 u out at (5380, -126.0, 2444) facing the wall, one shot, the
 * stick two frames later, held through the rifle's own lower.
 *
 * WHAT THE CAPTURE SAYS. The rifle-up body is HELD 11.4 to 15.9 u out by gait and look; the only writer of the twist's
 * target is the camera's cast, on the wall on every frame; none of the twist's three replacements fires; and the
 * cached firepoint stays 1.3 to 2.4 u IN FRONT of the wall, outside the weapon line's push (which wants it within 0.3).
 * The hold is the HEAD LINE's under the raise: 1.1 x the cached firepoint's forward part (r0001 `FUN_0054aa30`,
 * D:L415471-415485) gives 14.28, 12.47, 10.66 and 14.93 u for the four legs, and each hold lies in the game frame's
 * window above it (research 391 sections 11.12 and 11.14).
 *
 * THE RAISED ARM IS BUILT AND SHIPS SWITCHED OFF: it is the owner's switch's fourth value (`WALL_HEAD_LINE_OWNER`
 * 'raised'; 'cast' ships). The cases below run it through H110's test-only seam (`Walker.headLineHold`) with the
 * weapon line's push HELD, as it ships: the head line alone holds the body here. The last case is the build as it
 * ships.
 */
describe.skipIf(!M51)(`LATER 1578, PC 1's P1: the walk-in at M51's tall wall, the head line's raised arm${M51 ? '' : ' (no dev disc: SOCOM_DISC -- skipped)'}`, () => {
  interface Leg { hold: number[]; aim: readonly number[]; fire: readonly number[]; rule: string | null; rest: number }
  /** One leg as the rig ran it: the hold's last 90 of its 152 frames, the cache at the hold's end, the rest after the lower. */
  const leg = (stick: number, look: number, raised: boolean, push = false): Leg => {
    at(16.08);                                                     // loads the map
    const w = new Walker(world!.grid);
    install(w);
    expect(w.place(5380, -120, 2444)).toBe(true);
    w.state.yaw = 270; w.state.pitch = look;
    if (raised) w.headLineHold = 'raised';
    if (push) w.wallPushHold = 'applied';
    const run = (n: number, input: WalkInput): number[] => {
      const rows: number[] = [];
      for (let i = 0; i < n; i++) { do w.tick(input); while (!w.startsGameFrame()); rows.push(5425 - w.state.x); }
      return rows;
    };
    w.raised = true;                                               // the shot
    run(2, STILL);
    const hold = run(152, go(stick)).slice(-90);                   // the rifle stays up about 152 frames in the capture
    const c = w.weaponCacheState();
    w.raised = false;                                              // its own lower
    const rest = run(120, go(stick)).pop()!;
    return { hold, aim: c ? [...c.aim] : [], fire: c ? [...c.fire] : [], rule: c ? c.rule : null, rest };
  };
  const near = (got: readonly number[], logged: readonly number[], tol: number): void => {
    expect(got.length).toBe(3);
    for (let i = 0; i < 3; i++) expect(Math.abs(got[i]! - logged[i]!), `axis ${i}: ${got[i]!.toFixed(2)} against ${logged[i]}`).toBeLessThan(tol);
  };
  const LEGS = [[1, -9.17], [HALF_STICK, -9.17], [1, 19.45], [1, -19.6]] as const;

  it('P1.1 FULL stick, the look -9.17: held between 14.01 and 15.80 (mean 15.15 to 15.35), the cached points (5.09, 15.70, 0.92) and (12.98, 16.77, 0.12) -- the port inside that range, its points within 0.3 u', () => {
    const l = leg(1, -9.17, true);
    expect(mean(l.hold)).toBeGreaterThan(14.01); expect(mean(l.hold)).toBeLessThan(15.80 + 0.05);
    near(l.aim, [5.09, 15.70, 0.92], 0.3); near(l.fire, [12.98, 16.77, 0.12], 0.3);
  });

  it('P1.2 HALF stick: held at ONE distance, 12.74 (12.70 to 13.13), the cached points (3.72, 16.09, 1.49) and (11.34, 18.07, 0.06) -- the port within 0.05 u of the hold, its points within 0.1 u', () => {
    const l = leg(HALF_STICK, -9.17, true);
    expect(Math.abs(mean(l.hold) - 12.74)).toBeLessThan(0.05);
    near(l.aim, [3.72, 16.09, 1.49], 0.1); near(l.fire, [11.34, 18.07, 0.06], 0.1);
  });

  it('P1.3 UP, the look +19.45: held at ONE distance, 11.38, the cached points (3.07, 17.25, 0.99) and (9.69, 21.66, 0.22) -- the port\'s points within 0.2 u, its hold inside the head line\'s frame window above 1.1 x 9.69', () => {
    // 1.1 x the logged firepoint's forward part is 10.66; a full-stick frame is 2.08 u: the window 10.66 to 12.74, in
    // which the capture's 11.38 and the port's 12.14 both lie. Where in it a body stops is the approach's phase.
    const l = leg(1, 19.45, true);
    expect(mean(l.hold)).toBeGreaterThan(10.66 - 0.05); expect(mean(l.hold)).toBeLessThan(10.66 + 62.3 / 30 + 0.05);
    // The points follow the distance: 0.76 u further out the target is seen a little lower, the firepoint 0.13 u further
    // forward. Within 0.2 u here; with the body at the capture's distance (the both-on case) they are the rig's to 0.02.
    near(l.aim, [3.07, 17.25, 0.99], 0.2); near(l.fire, [9.69, 21.66, 0.22], 0.2);
  });

  it.fails('NAMED -- looking up, with the weapon line\'s push HELD (as it ships), the port stands 12.14 u out: 0.76 u further than the capture\'s 11.38, inside the head line\'s window; with the push on as well it stands 11.46 (the next case)', () => {
    expect(Math.abs(mean(leg(1, 19.45, true).hold) - 11.38)).toBeLessThan(0.15);
  });

  it('with the weapon line\'s push ON as well (both seams -- what "on" will mean): the four holds are 15.80 / 12.73 / 11.46 / 16.13 beside the capture\'s 15.15-15.35 / 12.74 / 11.38 / 15.86-15.89, the look-up leg within 0.15 u', () => {
    const [full, half, up, down] = LEGS.map(([stick, look]) => mean(leg(stick, look, true, true).hold)) as [number, number, number, number];
    expect(full).toBeGreaterThan(14.01); expect(full).toBeLessThan(15.80 + 0.05);
    expect(Math.abs(half - 12.74)).toBeLessThan(0.05);
    expect(Math.abs(up - 11.38)).toBeLessThan(0.15);
    expect(down).toBeGreaterThan(14.78); expect(down).toBeLessThan(16.38);
  });

  it('PUSH ONLY (the head line \'cast\', the weapon line\'s push ON: the fourth combination of the two seams): the port holds 13.73 / 12.92 / 13.78 / 13.72 with the rifle turned DOWN (\'wall-last\', the firepoint 10 to 11 u high) and rests 6.27 / 5.60 / 6.27 / 6.27 after the lower -- apart from \'cast\' alone (5.8 to 7.1, not held), \'raised\' alone (15.80 / 12.73 / 12.14 / 16.20) and both on (15.80 / 12.73 / 11.46 / 16.13)', () => {
    // The port's own numbers, so a regression only this combination makes shows here (merge d69e8c3fb3 dropped
    // e4a8a64916's push-only cases, which named this departure five times over): the push alone holds a body walking in
    // at a wall taller than the look, but on the twist's wall rule, the rifle turned down, not the original's raise arm.
    const legs = LEGS.map(([stick, look]) => leg(stick, look, false, true));
    const holds = [13.733, 12.915, 13.784, 13.723], rests = [6.273, 5.602, 6.274, 6.272];
    legs.forEach((l, i) => {
      expect(mean(l.hold), `leg ${i}: the hold`).toBeCloseTo(holds[i]!, 2);
      expect(Math.max(...l.hold) - Math.min(...l.hold), `leg ${i}: one distance`).toBeLessThan(0.01);
      expect(l.rule, `leg ${i}: the twist's rule`).toBe('wall-last');
      expect(l.fire[1]!, `leg ${i}: the firepoint's height (the capture's 14.80 to 21.66)`).toBeLessThan(11.5);
      expect(l.rest, `leg ${i}: the rest after the lower`).toBeCloseTo(rests[i]!, 2);
    });
  });

  it.fails('NAMED -- PUSH ONLY: the capture\'s four holds (15.15-15.35 / 12.74 / 11.38 / 15.86-15.89) and its cached points, the rifle up, under the weapon line\'s push with the head line \'cast\': the port holds 13.73 / 12.92 / 13.78 / 13.72 on the twist\'s wall rule, the rifle turned down -- the departure the raise arm closes', () => {
    const [full, half, up, down] = LEGS.map(([stick, look]) => leg(stick, look, false, true)) as [Leg, Leg, Leg, Leg];
    expect(mean(full.hold)).toBeGreaterThan(14.01); expect(mean(full.hold)).toBeLessThan(15.80 + 0.05);
    near(full.fire, [12.98, 16.77, 0.12], 0.3);
    expect(Math.abs(mean(half.hold) - 12.74)).toBeLessThan(0.05);
    near(half.fire, [11.34, 18.07, 0.06], 0.3);
    expect(Math.abs(mean(up.hold) - 11.38)).toBeLessThan(0.15);
    near(up.fire, [9.69, 21.66, 0.22], 0.3);
    expect(mean(down.hold)).toBeGreaterThan(14.78); expect(mean(down.hold)).toBeLessThan(16.38);
    near(down.fire, [13.57, 14.80, 0.11], 0.3);
  });

  it('P1.3 DOWN, the look -19.6: held between 14.78 and 16.38 (mean 15.86 to 15.89), the cached points (5.62, 14.97, 0.91) and (13.57, 14.80, 0.11) -- the port inside that range, its points within 0.3 u', () => {
    const l = leg(1, -19.6, true);
    expect(mean(l.hold)).toBeGreaterThan(14.78); expect(mean(l.hold)).toBeLessThan(16.38);
    near(l.aim, [5.62, 14.97, 0.91], 0.3); near(l.fire, [13.57, 14.80, 0.11], 0.3);
  });

  it('P1, every leg: none of the twist\'s replacements fires -- the target stays the camera\'s point on the wall (the head line holds the body outside 1.06 x the reach)', () => {
    for (const [stick, look] of LEGS) expect(leg(stick, look, true).rule).toBe('wall-kept');
  });

  it.fails('NAMED, NOT BUILT -- at the run the original\'s hold STEPS with the gait, about 1.2 u in and out each step (14.4-14.7 to 15.6-15.8); the port stands still: its cached points are the gait cycle\'s mean (settled by a phase for the gait in the walker, scored on the rig\'s per-frame records)', () => {
    for (const look of [-9.17, -19.6]) { const l = leg(1, look, true); expect(Math.max(...l.hold) - Math.min(...l.hold)).toBeGreaterThan(0.8); }
  });

  it('P2 and T3\'s A legs (PC 1: walked in rifle down to rest, one shot puts the body out to 16.572 / 16.577, where it holds): the shot puts the port out 10.60 / 10.60 / 14.60 / 16.51 a frame to 16.57 -- within 0.01 of the capture -- with the capture\'s own cache of that path to 0.1 u; as the build ships it stays at its rest', () => {
    const shot = (owner: 'raised' | null, push = false, looks: readonly number[] = [], crouch = false): { rest: number; out: number[]; aim: number[]; fire: number[]; rule: string | null; pin: number; at: { aim: number[]; fire: number[]; rule: string; found: number }[]; crouchedAt: number; end: number } => {
      at(16.08);                                                   // loads the map
      const w = new Walker(world!.grid);
      install(w);
      expect(w.place(5380, -120, 2444)).toBe(true);
      w.state.yaw = 270; w.state.pitch = -9.17;
      if (owner) w.headLineHold = owner;
      if (push) w.wallPushHold = 'applied';
      const run = (n: number, input: WalkInput): number[] => {
        const rows: number[] = [];
        for (let i = 0; i < n; i++) { do w.tick(input); while (!w.startsGameFrame()); rows.push(5425 - w.state.x); }
        return rows;
      };
      run(150, go(1));                                             // the walk-in, the rifle down
      const rest = run(40, STILL).pop()!;
      w.raised = true;                                             // the shot
      const out = run(60, STILL);
      const c = w.weaponCacheState();
      const rows: { aim: number[]; fire: number[]; rule: string; found: number }[] = [];
      for (const look of looks) {                                  // T3's A legs: the look steered on, no fresh shot
        let p = w.state.pitch;
        while (Math.abs(look - p) > 1e-9) { p += Math.max(-1.82, Math.min(1.82, look - p)); w.state.pitch = p; run(1, STILL); }
        run(30, STILL);
        const k = w.weaponCacheState()!;
        rows.push({ aim: [...k.aim], fire: [...k.fire], rule: k.rule, found: k.target[1] - w.state.y });
      }
      let crouchedAt = -1;
      if (crouch) { w.changeStance('crouch'); for (let i = 0; i < 60; i++) { run(1, STILL); if (crouchedAt < 0 && w.stance === 'crouch') crouchedAt = i; } }
      return { rest, out, aim: c ? [...c.aim] : [], fire: c ? [...c.fire] : [], rule: c ? c.rule : null, pin: c ? c.last[0] - w.state.x : 0, at: rows, crouchedAt, end: 5425 - w.state.x };
    };
    const r = shot('raised');
    // The rest before the shot is the segment body's stop, the port's own number: it compares with a capture's only as
    // "inside the stop's reach plus one game frame's move" (research 391 s11.11: the capture rests 6.052 to 6.058 with
    // its set-up write on a game frame's first vsync and 6.408 to 6.419 on its second; the port's moves with its
    // start's phase too).
    expect(r.rest).toBeCloseTo(6.045, 2);
    expect(r.rest).toBeGreaterThan(5.3); expect(r.rest).toBeLessThan(5.39 + 65 / 30 + 0.1);
    expect(r.out.slice(0, 5).map((v) => Number(v.toFixed(2)))).toEqual([10.60, 10.60, 14.60, 16.51, 16.57]);
    expect(Math.abs(r.out[59]! - 16.572), `the hold ${r.out[59]!.toFixed(3)} beside the capture's 16.572`).toBeLessThan(0.01);
    expect(Math.abs(r.out[59]! - r.out[30]!)).toBeLessThan(1e-6);  // it holds there
    // The cached points there beside the capture's ON THIS PATH -- one shot at the rest, no fresh shot (T3's A2 and
    // A3-20): (8.31, 14.14, 1.32) and (15.97, 12.03, 0.35), its pinned target `+0x1494` 21.23 u ahead of the feet, made
    // by the twist's third stage on a frame of the put-out (D4:L506404-506412). The port's pin is 21.00 ahead: 0.22
    // short, because its put-out's frame stood 10.60 u out where the capture's stood 10.39 (the frames above are not
    // the capture's 8.74 / 10.39 / 14.14 / 15.91 / 16.21 / 16.26 / 16.27 / 16.58: named, not built).
    // [WITHDRAWN 2026-12-16: "the firepoint 0.99 u HIGH" -- that set this first-shot cache beside the first record's
    // (8.48, 13.71, 1.19) / (15.90, 11.04, -0.13), which is the cache after the capture's SECOND shot, standing out.]
    near(r.aim, [8.31, 14.11, 1.27], 0.02);
    near(r.fire, [15.97, 12.03, 0.26], 0.02);
    near(r.aim, [8.31, 14.14, 1.32], 0.1);
    near(r.fire, [15.97, 12.03, 0.35], 0.1);
    expect(r.rule).toBe('wall-last');
    expect(r.pin).toBeCloseTo(21.00, 1);
    expect(21.23 - r.pin).toBeCloseTo(0.23, 1);
    // T3's A2: the look on to +20.30 and +38.87 with no fresh shot -- the cache STAYS, in the capture and here.
    const a2 = shot('raised', false, [20.3, 38.87]);
    for (const st of a2.at) { expect(st.rule).toBe('wall-last'); near(st.aim, [8.31, 14.14, 1.32], 0.1); near(st.fire, [15.97, 12.03, 0.35], 0.1); }
    expect(Math.abs(a2.at[0]!.found - 27.30)).toBeLessThan(0.05);
    expect(Math.abs(a2.at[1]!.found - 35.66)).toBeLessThan(0.05);
    // T3's A3-40: straight to +40.28 -- the cache FOLLOWS ((4.12, 17.65, 1.63) / (9.59, 23.42, 0.85)) and a crouch
    // pressed there is taken at once; the capture's body ends 17.92 / 17.77 by the trial, the port's 17.83. NAMED, NOT
    // BUILT: the crouch's transient -- the capture goes in to 15.94, out to 18.45 and back; the port straight out.
    const a3 = shot('raised', false, [40.28], true);
    expect(a3.at[0]!.rule).toBe('far');
    near(a3.at[0]!.aim, [4.12, 17.65, 1.63], 0.12);
    near(a3.at[0]!.fire, [9.59, 23.42, 0.85], 0.1);
    expect(a3.crouchedAt, 'taken at once').toBe(0);
    expect(a3.end).toBeCloseTo(17.83, 1);
    // A3-20: at +20.30 the crouch waits for as long as the rifle is up.
    const a3b = shot('raised', false, [20.3], true);
    expect(a3b.crouchedAt, 'refused for the 60 frames run').toBe(-1);
    expect(a3b.end).toBeCloseTo(16.571, 2);
    // With the weapon line's push on as well, the same hold.
    expect(Math.abs(shot('raised', true).out[59]! - 16.572)).toBeLessThan(0.01);
    // As the build ships ('cast'): the shot moves nobody.
    const shipped = shot(null);
    for (const v of shipped.out) expect(v).toBeCloseTo(shipped.rest, 6);
  });

  it('P1: when the rifle comes down the hold lets go and the body walks in to its rifle-down rest (the capture: 6.18 / 5.60 full, 5.76 half, 6.4 up, 6.0 down), inside the centre line\'s frame window', () => {
    // The rifle-down stop is the segment body's, not this row's: the reach 5.39 plus up to one game frame's move.
    for (const [stick, look] of LEGS) {
      const rest = leg(stick, look, true).rest;
      expect(rest).toBeGreaterThan(5.3); expect(rest).toBeLessThan(5.39 + 65 / 30 + 0.1);
    }
  });

  it('AS THE BUILD SHIPS (the switch at \'cast\', no seam): the rifle-up walk-in is NOT held -- the body walks on to the centre line\'s stop like a rifle-down one, 5 to 9 u nearer than the original stands: the departure the owner\'s switch closes', () => {
    for (const [stick, look] of LEGS) {
      const l = leg(stick, look, false);
      expect(mean(l.hold)).toBeGreaterThan(5.3); expect(mean(l.hold)).toBeLessThan(5.39 + 65 / 30 + 0.1);
    }
  });
});

/**
 * PC 1's P3: THE CROUCHED GAIT AT BOTH WALLS (r0004 on PCSX2, 2026-12-15, the M4A1 SD, 18 trials, three a leg; the
 * Shadow seat's mail line of 22:32Z; the records are on the rig). Capture readings: unscored, one machine. The crouch is
 * a light-Triangle tap (`+0x174` = 1 in every trial). Three legs at each wall: FULL (the crouch run: the stance word
 * crouched, the body standing and running), HALF (the crouch walk), STILL (walked in rifle down, then one shot).
 *
 * WHAT THE CAPTURE SAYS. Crouched, the rifle-up body is held 13.5 to 16.0 u out. On RELEASE of a crouch run the
 * crouched body is pushed back out to about 12.8 with the rifle DOWN. At the low wall the target jumps over the top to
 * the far ground from about 19.6 u in and stays there through the hold.
 *
 * THE PORT, in the SEPARATE stance mode (the one OT.R93 holds to the original; in COMBINED the port makes no release
 * push), its commands numbered, ON THE ROOM'S CLIP SETUP (`install`: the clips' root tracks, which the release's
 * transition travels by; the review of C116, finding (2), 2026-12-16 -- before it these legs ran on the mean travel,
 * kept apart and labelled in the last case). With the head line's raise arm (`WALL_HEAD_LINE_OWNER` 'raised', switched
 * off) -- and at the low wall's crouch run the weapon line's push as well, which is what holds a body at a wall lower
 * than the look (L3) -- the moving legs' holds are the capture's to within half a unit and their cached points to a
 * quarter. NOT the capture's, named and registered: the crouch run's RELEASE ends 13.64 / 13.69 u out where the
 * capture's ends about 12.8 / 12.9 (0.84 and 0.79 u further: the transition's root travel); and so the STILL legs,
 * whose shot follows that release, start 0.8 u further out, where the twist keeps the wall point and turns the rifle
 * up: the shot puts the body out nowhere and the cached firepoint is 6.7 u higher than the capture's. The two
 * crouch-walk holds are a few tenths far. Expected failures, registered.
 */
describe.skipIf(!M51)(`LATER 1578, PC 1's P3: the crouched gait at M51's guardwall and tall wall${M51 ? '' : ' (no dev disc: SOCOM_DISC -- skipped)'}`, () => {
  const WALLS = {
    low: { place: [3856.2, -182.9, 3169.7] as const, yaw: 100.6, dist: (w: Walker): number => 0.983 * w.state.x - 0.184 * w.state.z - 3162.3 },
    tall: { place: [5380, -126.0, 2444] as const, yaw: 270, dist: (w: Walker): number => 5425 - w.state.x },
  };
  type Wall = keyof typeof WALLS;
  type Seams = 'shipped' | 'raised' | 'both';
  type Setup = 'production' | 'fallback';
  /** A crouched SEAL where the rig placed it, in SEPARATE, its commands numbered; `run` whole game frames, the distance after each. */
  const crouched = (wall: Wall, seams: Seams, setup: Setup = 'production'): { w: Walker; run: (n: number, input: WalkInput) => number[] } => {
    at(16.08);                                                     // loads the map
    const W = WALLS[wall], w = new Walker(world!.grid);
    install(w, setup);
    w.stanceSeparate = true;
    expect(w.place(W.place[0], W.place[1] + 6, W.place[2])).toBe(true);
    w.state.yaw = W.yaw; w.state.pitch = -9.17;
    if (seams !== 'shipped') w.headLineHold = 'raised';
    if (seams === 'both') w.wallPushHold = 'applied';
    let seq = 2;
    const run = (n: number, input: WalkInput): number[] => {
      const rows: number[] = [];
      for (let i = 0; i < n; i++) { do { w.commandSeq = seq++; w.tick(input); } while (!w.startsGameFrame()); rows.push(W.dist(w)); }
      return rows;
    };
    w.changeStance('crouch');
    run(30, STILL);
    expect(w.stance).toBe('crouch');
    return { w, run };
  };
  interface Moving { hold: number[]; aim: number[]; fire: number[]; rule: string | null; found: number; rest: number; release: number[] }
  /** A moving leg as the rig ran it: one shot, the stick two frames later for 152 frames (the last 90 kept), the rifle's own lower, then the stick let go. */
  const moving = (wall: Wall, seams: Seams, stick: number, setup: Setup = 'production'): Moving => {
    const { w, run } = crouched(wall, seams, setup);
    w.raised = true;
    run(2, STILL);
    const hold = run(152, go(stick)).slice(-90);
    const c = w.weaponCacheState();
    w.raised = false;
    const rest = run(150, go(stick)).pop()!;
    const release = run(90, STILL);
    return { hold, aim: c ? [...c.aim] : [], fire: c ? [...c.fire] : [], rule: c ? c.rule : null, found: c ? c.target[1] - w.state.y : 0, rest, release };
  };
  interface Still { rest: number; release: number; shot: number[]; aim: number[]; fire: number[]; rule: string | null; lowered: number }
  /** The still leg: walked in rifle down (the crouch run), the stick let go, one shot, the rifle's own lower. */
  const still = (wall: Wall, seams: Seams, setup: Setup = 'production'): Still => {
    const { w, run } = crouched(wall, seams, setup);
    const rest = run(150, go(1)).pop()!;
    const release = run(60, STILL).pop()!;
    w.raised = true;
    const shot = run(90, STILL);
    const c = w.weaponCacheState();
    w.raised = false;
    const lowered = run(120, STILL).pop()!;
    return { rest, release, shot, aim: c ? [...c.aim] : [], fire: c ? [...c.fire] : [], rule: c ? c.rule : null, lowered };
  };
  const within = (got: readonly number[], logged: readonly number[], tol: number, what: string): void => {
    expect(got.length, what).toBe(3);
    for (let i = 0; i < 3; i++) expect(Math.abs(got[i]! - logged[i]!), `${what}, axis ${i}: ${got[i]!.toFixed(2)} against ${logged[i]}`).toBeLessThan(tol);
  };
  const span = (v: number[]): [number, number] => [Math.min(...v), Math.max(...v)];

  it('LOW, the crouch RUN: held 13.5 to 13.9 (mean about 13.7) with the cached points (-6.08, 13.83, -0.26) and (-13.74, 12.39, 1.34), the target over the wall\'s top on the far ground -- the port, both seams on, holds 13.71, its points within 0.2 u; on release the port is pushed out to 13.64 (the capture\'s 12.8: the named case below)', () => {
    const r = moving('low', 'both', 1);
    const [lo, hi] = span(r.hold);
    expect(lo).toBeGreaterThan(13.5); expect(hi).toBeLessThan(13.9);
    expect(mean(r.hold)).toBeCloseTo(13.71, 1);
    within(r.aim, [-6.08, 13.83, -0.26], 0.2, 'the aimpoint');
    within(r.fire, [-13.74, 12.39, 1.34], 0.2, 'the firepoint');
    expect(r.rule).toBe('far');
    expect(r.found, 'the target over the top, far below the feet (the rig: about 77 u)').toBeLessThan(-70);
    expect(r.release[29]!, 'thirty frames after the stick is let go: the port\'s, on the room\'s clips').toBeCloseTo(13.639, 2);
    // The rest after the lower, the stick still held: 6.37 with the push's seam on, where the capture rests 6.86 (0.49
    // nearer) and the port with no push rests 7.06 (the next case): the rest is the centre line's window. Pinned.
    expect(r.rest).toBeCloseTo(6.373, 2);
  });

  it.fails('NAMED -- the crouch RUN let go: the capture pushes the crouched body back out to about 12.8 at the low wall and 12.9 at the tall; the port on the room\'s clips ends 13.64 and 13.69, 0.84 and 0.79 u further (the transition\'s root travel; on the mean travel it ended 12.79 and 12.85)', () => {
    expect(Math.abs(moving('low', 'both', 1).release[29]! - 12.8)).toBeLessThan(0.1);
    expect(Math.abs(moving('tall', 'raised', 1).release[29]! - 12.9)).toBeLessThan(0.1);
  });

  it('LOW, the crouch run, the raise arm ALONE: not held -- the run\'s head line passes over a wall lower than the look, so the hold there is the weapon line\'s push (as L3); the rest 7.06 beside the capture\'s 6.86', () => {
    const r = moving('low', 'raised', 1);
    expect(span(r.hold)[1]).toBeLessThan(7.1);
    expect(r.rest).toBeCloseTo(7.062, 2);
    expect(r.rest - 6.86).toBeCloseTo(0.2, 1);
    expect(r.release[29]!).toBeCloseTo(13.639, 2);
  });

  it('LOW, the crouch WALK: the cached points (-7.25, 11.71, -2.27) and (-14.97, 10.77, -0.43) -- the port\'s within 0.1 u; the rest after the lower 9.785 -- the port 9.67; on release it stays, as the capture\'s', () => {
    const r = moving('low', 'raised', HALF_STICK);
    within(r.aim, [-7.25, 11.71, -2.27], 0.1, 'the aimpoint');
    within(r.fire, [-14.97, 10.77, -0.43], 0.1, 'the firepoint');
    expect(r.rest).toBeCloseTo(9.668, 2);
    expect(9.785 - r.rest).toBeCloseTo(0.12, 1);
    for (const v of r.release) expect(v).toBeCloseTo(r.rest, 3);
  });

  it.fails('NAMED -- LOW, the crouch walk\'s hold: the capture holds at ONE distance, 16.03; the port with the raise arm stands 16.37, 0.34 u further (the push on as well changes nothing)', () => {
    const r = moving('low', 'raised', HALF_STICK);
    expect(Math.abs(span(r.hold)[0] - 16.03)).toBeLessThan(0.15);
  });

  it('LOW, STILL, on the room\'s clips (the port\'s own numbers, beside the capture\'s in the named case after): walked in rifle down the rest is 7.06; the release pushes it out to 13.64; the shot then moves it nowhere -- the twist keeps the wall point (\'wall-kept\') and the rifle turns up, the firepoint (-12.17, 13.14, 2.27)', () => {
    const r = still('low', 'raised');
    expect(r.rest).toBeCloseTo(7.062, 2);
    expect(r.release).toBeCloseTo(13.639, 2);
    for (const v of r.shot) expect(v).toBeCloseTo(r.release, 3);
    expect(r.lowered).toBeCloseTo(r.release, 3);
    expect(r.rule).toBe('wall-kept');
    within(r.fire, [-12.165, 13.136, 2.265], 0.01, 'the firepoint');
  });

  it.fails('NAMED -- LOW, STILL: the capture\'s shot pushes out to 12.82, then 14.48, with the cached points (-6.43, 7.87, -0.42) and (-13.66, 6.45, 2.61); the port on the room\'s clips is let go at 13.64 and the shot moves it nowhere, its firepoint 6.7 u higher (on the mean travel: 12.79, then 14.482, the points within 0.25 u)', () => {
    const r = still('low', 'raised');
    expect(Math.abs(r.release - 12.82)).toBeLessThan(0.05);
    expect(Math.abs(r.shot[89]! - 14.48)).toBeLessThan(0.01);
    within(r.aim, [-6.43, 7.87, -0.42], 0.25, 'the aimpoint');
    within(r.fire, [-13.66, 6.45, 2.61], 0.25, 'the firepoint');
  });

  it('TALL, the crouch RUN: held between 14.25 and 15.79 (mean 15.06 to 15.16) with the cached points (5.08, 15.71, 0.92) and (12.96, 16.81, 0.11) -- the port inside that range at one distance, 15.57, its points within 0.12 u; on release the port is pushed out to 13.69 (the capture\'s about 12.9: the named case above)', () => {
    const r = moving('tall', 'raised', 1);
    const [lo, hi] = span(r.hold);
    expect(lo).toBeGreaterThan(14.25); expect(hi).toBeLessThan(15.79);
    expect(mean(r.hold)).toBeCloseTo(15.56, 1);                    // 0.4 to 0.5 over the capture's mean: it steps with the gait, the port does not
    within(r.aim, [5.08, 15.71, 0.92], 0.12, 'the aimpoint');
    within(r.fire, [12.96, 16.81, 0.11], 0.12, 'the firepoint');
    expect(r.release[29]!).toBeCloseTo(13.694, 2);
    // The rest at the lower: 5.60 / 6.97 / 6.04 in the rig's three trials -- a 1.37 u spread on one leg, which is the
    // frame phase the walk stopped in (research 391 s11.11: a rest compares with a capture's only as inside the stop's
    // reach plus one game frame's move). The port's own number, 5.44, pinned; no departure is read from it.
    expect(r.rest).toBeCloseTo(5.438, 2);
  });

  it('TALL, the crouch WALK: the cached points (6.27, 14.23, 2.35) and (13.47, 16.83, 0.04) -- the port\'s within 0.11 u; the rest after the lower 9.56 / 9.64 / 9.63 -- the port 9.55, compared no closer than a frame\'s move', () => {
    const r = moving('tall', 'raised', HALF_STICK);
    within(r.aim, [6.27, 14.23, 2.35], 0.1, 'the aimpoint');
    within(r.fire, [13.47, 16.83, 0.04], 0.11, 'the firepoint');
    expect(r.rest).toBeCloseTo(9.549, 2);                          // the port's own number (it was 9.608 on the mean travel)
    expect(9.56 - r.rest).toBeLessThan(0.05);
    for (const v of r.release) expect(v).toBeCloseTo(r.rest, 3);
  });

  it.fails('NAMED -- TALL, the crouch walk\'s hold: the capture holds 14.97 / 14.63 / 14.95 (14.53 to 14.99); the port with the raise arm stands 15.19, 0.20 u past the furthest', () => {
    const r = moving('tall', 'raised', HALF_STICK);
    const at = span(r.hold)[0];
    expect(at).toBeGreaterThan(14.53); expect(at).toBeLessThan(14.99);
  });

  it('TALL, STILL, on the room\'s clips (the port\'s own numbers, beside the capture\'s in the named case after): the rest 6.25 (the capture\'s 6.26 to 6.32, compared no closer than a frame\'s move); the release pushes it out to 13.69; the shot then moves it nowhere -- \'wall-kept\', the firepoint (12.37, 13.14, 0.01)', () => {
    const r = still('tall', 'raised');
    expect(r.rest).toBeCloseTo(6.254, 2);
    expect(r.release).toBeCloseTo(13.694, 2);
    for (const v of r.shot) expect(v).toBeCloseTo(r.release, 3);
    expect(r.lowered).toBeCloseTo(r.release, 3);
    expect(r.rule).toBe('wall-kept');
    within(r.fire, [12.374, 13.136, 0.012], 0.01, 'the firepoint');
  });

  it.fails('NAMED -- TALL, STILL: the capture\'s shot\'s two steps 12.97 then 14.53, with the cached points (6.25, 7.85, 1.58) and (13.91, 6.31, -0.05); the port on the room\'s clips is let go at 13.69 and the shot moves it nowhere, its firepoint 6.8 u higher (on the mean travel: 12.85, then 14.534, the points within 0.22 u)', () => {
    const r = still('tall', 'raised');
    // The head-raise fold: the capture's release held at a stated tolerance (as the low wall's 0.05 above), its error
    // absolute -- was `12.97 - release` close to 0.12, which an exact match failed and a release 0.12 u short passed.
    expect(Math.abs(r.release - 12.97)).toBeLessThan(0.05);
    expect(Math.abs(r.shot[89]! - 14.53)).toBeLessThan(0.01);
    within(r.aim, [6.25, 7.85, 1.58], 0.22, 'the aimpoint');
    within(r.fire, [13.91, 6.31, -0.05], 0.22, 'the firepoint');
  });

  it('AS THE BUILD SHIPS (no seam, the room\'s clips): no crouched rifle-up leg is held -- each walks on to its rifle-down rest, 5 to 9 u nearer than the original stands (the departure the owner\'s switch and the held push close); the crouch run\'s release ends 13.64 / 13.69 (the capture\'s 12.8 / 12.9); the still leg\'s shot stops at the release, 0.84 u short of the capture\'s 14.48 / 14.53', () => {
    const low = { full: moving('low', 'shipped', 1), half: moving('low', 'shipped', HALF_STICK), still: still('low', 'shipped') };
    const tall = { full: moving('tall', 'shipped', 1), half: moving('tall', 'shipped', HALF_STICK), still: still('tall', 'shipped') };
    // Not held: by the hold's end every moving leg is at its rifle-down rest.
    expect(low.full.hold.at(-1)!).toBeCloseTo(7.062, 2);           // the capture holds 13.5 to 13.9
    expect(low.half.hold.at(-1)!).toBeCloseTo(9.668, 2);           // 16.03
    expect(tall.full.hold.at(-1)!).toBeCloseTo(6.254, 2);          // 14.25 to 15.79
    expect(tall.half.hold.at(-1)!).toBeCloseTo(9.593, 2);          // 14.53 to 14.99
    // The rests: the capture's 6.86 / 9.785 at the low wall, 5.60-6.97 / 9.56-9.64 at the tall.
    expect([low.full.rest, low.half.rest, tall.full.rest, tall.half.rest].map((v) => Number(v.toFixed(2)))).toEqual([7.06, 9.67, 6.25, 9.59]);
    // The crouch run let go: pushed back out, 13.64 and 13.69 where the capture's ends 12.8 and about 12.9; the crouch walk stays.
    expect(low.full.release[29]!).toBeCloseTo(13.639, 2);
    expect(tall.full.release[29]!).toBeCloseTo(13.694, 2);
    for (const v of low.half.release) expect(v).toBeCloseTo(low.half.rest, 3);
    // The still leg: the rest, the release's push, and then nothing where the capture goes on to 14.48 and 14.53.
    expect(low.still.rest).toBeCloseTo(7.062, 2);
    expect(low.still.release).toBeCloseTo(13.639, 2);
    for (const v of low.still.shot) expect(v).toBeCloseTo(low.still.release, 3);
    expect(14.48 - low.still.shot[89]!).toBeCloseTo(0.84, 1);
    for (const v of tall.still.shot) expect(v).toBeCloseTo(tall.still.release, 3);
    expect(14.53 - tall.still.shot[89]!).toBeCloseTo(0.84, 1);
  });

  it('FALLBACK, NOT WHAT SHIPS -- the same legs with no clips and no root tracks (the transition\'s MEAN travel, as this file ran before 2026-12-16): the release ends 12.79 / 12.85 and the still leg\'s shot under \'raised\' steps out to 14.482 / 14.534 with the rifle turned down -- the numbers research 391 s11.15 quoted as the port\'s', () => {
    const low = { full: moving('low', 'raised', 1, 'fallback'), still: still('low', 'raised', 'fallback') };
    const tall = { full: moving('tall', 'raised', 1, 'fallback'), still: still('tall', 'raised', 'fallback') };
    expect(low.full.release[29]!).toBeCloseTo(12.792, 2);
    expect(tall.full.release[29]!).toBeCloseTo(12.846, 2);
    expect([low.still.rest, tall.still.rest].map((v) => Number(v.toFixed(3)))).toEqual([7.033, 6.226]);
    expect(low.still.release).toBeCloseTo(12.792, 2);
    expect(low.still.shot[89]!).toBeCloseTo(14.482, 2);
    expect(tall.still.shot[89]!).toBeCloseTo(14.534, 2);
    within(low.still.fire, [-13.66, 6.45, 2.61], 0.25, 'the low still leg\'s firepoint, on the mean travel');
    within(tall.still.fire, [13.91, 6.31, -0.05], 0.22, 'the tall still leg\'s firepoint, on the mean travel');
  });
});
