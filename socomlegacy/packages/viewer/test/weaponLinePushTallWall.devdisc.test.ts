// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { simMapFromBytes } from '../src/simMap';
import { Traversal } from '../src/traversal';
import { groundGrid, groundPolygons, Walker, type WalkInput } from '../src/walk';

/**
 * LATER 1578 (research 391 section 11.9; simulation track, guarded: movement; reading, pending review): THE PORT'S
 * MOVER AT THE TALL WALL PC 2 CAPTURED -- MP2's face 454 (`warehouse/di_warehouse_ext01`, the plane z = 740, facing -z)
 * from the disc, the body at x 812.1 facing it, the plain M4A1, where the original was captured on 2026-11-25 (r0004
 * on PCSX2; IQ-241C and the L1578-SNAP-* legs; agent-mail `pilot/walls/L1578-snap-law-read-atlas.md`, LATER 1578's
 * row; the records are on the rig). A dev-disc test holding CAPTURE READINGS: unscored, one machine. The push runs
 * through the walker's seam (`Walker.wallPushHold`) whatever its hold constant says.
 *
 * This wall is TALLER than the look, so the aim twist's target is ON it and the twist's wall rule decides the pose.
 * The first block is what the port has RIGHT here: a body standing, crouched or prone and STILL, square on. The second
 * is what it has NOT, each pinned as a departure and never as an accepted tolerance: THE REASONS THE PUSH IS HELD. A
 * departure case that starts to fail because the port moved toward the capture is good news, to be re-pinned by
 * whoever moved it, with the capture beside it.
 *
 * Skipped -- and said so -- without the dev disc.
 */
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const MP2 = DISC && existsSync(join(DISC, 'RUN', 'MP2.ZDB')) ? join(DISC, 'RUN', 'MP2.ZDB') : '';
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const PLANE_Z = 740, X = 812.1;

let world: { grid: ReturnType<typeof groundGrid>; polys: ReturnType<typeof groundPolygons> } | null = null;
/** A SEAL `d` from the face, turned `off` degrees from square (the rig's headings 180 - off), the rifle down, the M4A1 in hand. */
function at(d: number, off = 0): Walker {
  if (!world) {
    const map = simMapFromBytes(new Uint8Array(readFileSync(MP2)), 'RUN/MP2.ZDB');
    world = { grid: groundGrid(map.ground), polys: groundPolygons(map.ground) };
  }
  const w = new Walker(world.grid);
  w.driver = new Traversal(world.grid, world.polys);
  expect(w.place(X, 108, PLANE_Z - d)).toBe(true);
  w.state.yaw = 180 - off; w.state.pitch = 0;
  w.heldModels = { rifle: 'm4Acarbine', pistol: 'a_mark23' };
  return w;
}
const dist = (w: Walker): number => PLANE_Z - w.state.z;
function frames(w: Walker, n: number, input: WalkInput = STILL): number[] {
  const rows: number[] = [];
  for (let i = 0; i < n; i++) {
    do w.tick(input); while (!w.startsGameFrame());
    rows.push(dist(w));
  }
  return rows;
}
/** The rig's set-up: the rifle already up (the hold still on), then the push let run -- a body SET at the wall, rifle up. */
function setRifleUp(d: number, off = 0): Walker {
  const w = at(d, off);
  w.raised = true;
  frames(w, 12);
  if (off === 0) expect(dist(w)).toBeCloseTo(d, 6);                // square on nothing else moves it; yawed, the body's own lines already do
  w.wallPushHold = 'applied';
  return w;
}

describe.skipIf(!MP2)(`LATER 1578 at MP2's face 454, beside PC 2's captures: what the port has right${MP2 ? '' : ' (no dev disc: SOCOM_DISC -- skipped)'}`, () => {
  it('IQ-241C: a still body, rifle up, set 6, 9 and 11 u out rests at 14.050, 14.108 and 14.150 -- the port within 0.06 u of each', () => {
    for (const [d, rest] of [[6, 14.050], [9, 14.108], [11, 14.150]] as const) {
      const w = setRifleUp(d);
      expect(Math.abs(frames(w, 60).pop()! - rest), `set ${d} u out`).toBeLessThan(0.06);
      expect(w.state.x).toBeCloseTo(X, 6);                         // along the face's normal only (L1578-SNAP-MORE: `+0xf44` x 0)
    }
  });

  it('L1578-PRONE-WALL (p2): prone, rifle up, set 11.3 u out: the first frame to 13.834 and the rest at 14.281 -- the port to 0.01 u', () => {
    const w = at(40);
    w.raised = true;
    w.changeStance('prone');
    frames(w, 90);
    expect(w.stance).toBe('prone');
    w.state.z = PLANE_Z - 11.3;
    w.wallPushHold = 'applied';
    const rows = frames(w, 60);
    expect(Math.abs(rows[0]! - 13.834)).toBeLessThan(0.01);        // -2.534 in one frame, no second correction (the state 2)
    expect(Math.abs(rows[59]! - 14.281)).toBeLessThan(0.01);
  });

  it('L1578-SNAP-MORE (k): crouched, set 6 u out: the rest 12.06 -- the port 0.14 u LONG, pinned (its crouched raised pose reaches further than the console\'s)', () => {
    const w = at(40);
    w.raised = true;
    w.changeStance('crouch');
    frames(w, 60);
    expect(w.stance).toBe('crouch');
    w.state.z = PLANE_Z - 6;
    w.wallPushHold = 'applied';
    const rows = frames(w, 60);
    // The capture's first frame (to 11.40) was made on the rig's parked pose and is not compared: the pose before a
    // set-feet is the rig's own. The rest is the port's crouched raised reach against the console's: not fitted.
    const long = rows[59]! - 12.06;
    expect(long).toBeGreaterThan(0.09); expect(long).toBeLessThan(0.19);
  });
});

describe.skipIf(!MP2)(`LATER 1578 at MP2's face 454: what the port has NOT -- why WEAPON_LINE_PUSH_READING is held${MP2 ? '' : ' (no dev disc: SOCOM_DISC -- skipped)'}`, () => {
  it('yawed 15.7, 30.7 and 45.8 degrees (the rig\'s set-feet: rests 13.31, 11.77, 8.66): the port rests 0.5, 1.2 and 2.6 u FURTHER OUT', () => {
    // Two things the port lacks here. (1) The capture's rests are the HEAD LINE's under the raise (1.1 x the cached
    // firepoint along the facing, less the resolve's 1: 13.28, 11.77, 8.66 from the logged words; research 391 section
    // 11.3): the port's head line takes the muzzle only prone or in a transition. (2) The twist's regime: the rig's body
    // came from a level park and kept the rifle level by the wall rule; the port's body, raised at the wall, ends with
    // the rifle turned UP at the wall point -- the other of the rule's two states. Which a player's body is in depends
    // on how it came there: uncaptured.
    for (const [off, d, rest, lo, hi] of [[15.7, 7.58, 13.305, 0.39, 0.59], [30.7, 6.2, 11.77, 1.05, 1.25], [45.8, 3.94, 8.661, 2.5, 2.75]] as const) {
      const w = setRifleUp(d, off);
      const further = frames(w, 80).pop()! - rest;
      expect(further, `${off} degrees`).toBeGreaterThan(lo); expect(further, `${off} degrees`).toBeLessThan(hi);
    }
  });

  it('WALKING IN, rifle up, full stick (one line on file: the original stops 9.84 out, the rifle turned up): the port comes to 9.3, then flips its twist and holds 11.59 out', () => {
    // The commonest case there is, and the one no capture scores: the approach turns the rifle up toward the wall point,
    // the reach shrinks, and the two states of the twist's wall rule part. The port's body ends in the level state,
    // 1.75 u further out than the one line says the original's stops. The rig's brief P1 is this leg.
    const w = at(30);
    w.raised = true;
    w.wallPushHold = 'applied';
    const rows = frames(w, 144, { forward: 1, right: 0, boost: false });
    expect(Math.min(...rows)).toBeGreaterThan(9.0); expect(Math.min(...rows)).toBeLessThan(9.6);
    const held = rows[143]! - 9.84;
    expect(held).toBeGreaterThan(1.6); expect(held).toBeLessThan(1.9);
    expect(w.weaponCacheState()!.rule).toBe('wall-last');
  });
});
