import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { buildGrid, probeGround, type Grid, type WorldPoly } from '@s2u/scene';
import {
  AIR_PROBE_ROOT_READING, CROUCH_RUN_PROBE_ROOT_READING, PROBE_LIFT_FLOOR_R0004, probeLiftFor, PROBE_LIFT_PRONE_READING, PROBE_LIFT_TRANSITION_READING, PRONE_ROOT,
  probeLiftOf, RUNNING_JUMP_ROOT, STANCE, STANDING_JUMP_PROBE_ROOT_READING, Walker,
} from '../src/mover';
import { wadingDepth } from '../src/equipment';
import { loadSimMap } from '../src/simMap';

/**
 * PROBE-ORIGIN (LATER 785; research 80 s7): the floor probe's origin over the feet is r0004's floored root for the ground
 * and every airborne pick -- max(the skeleton root's posed height on the previous frame, C(posture)), C 11.48 standing,
 * 5.0 crouched, else 0 (r0004's twin of `FUN_005b0840`, 0x5b67f8-0x5b6844). The r0004 memory trace
 * (`agent-mail/evidence/jump-air/ORIGIN-TRACE.md`, 3 trials) reads 11.480 standing, walking and running and in the running
 * jump's launch, 5.504 crouched. The pick (`FUN_005b5d40`) keeps the highest floor at or under the origin + 1.
 */

const quad = (pts: number[], ditype: number, path: string): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(pts),
});
function world(polys: WorldPoly[]): Grid {
  const owners = polys.map((p, first) => ({ modelName: p.modelName, path: p.path, first, count: 1 }));
  return buildGrid({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 }, [], [], polys, owners);
}
/** A floor at 0 and a plank `h` over it with no face (a floor polygon alone) from z -50 to -150: only the pick reaches it. */
const plankWorld = (h: number): Grid => world([
  quad([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200], 3, 'worldmodel/floor'),
  quad([-50, h, -50, 50, h, -50, 50, h, -150, -50, h, -150], 3, 'worldmodel/plank'),
]);
const STILL = { forward: 0, right: 0, boost: false };

/** A body in `stance` walked from z -40 (beside the plank) to under it at z -70: the height it ends at. */
function walkUnder(h: number, stance: 'stand' | 'crouch' | 'prone', forward: number): number {
  const w = new Walker(plankWorld(h));
  expect(w.place(0, 1, -40)).toBe(true);
  w.stance = stance;
  w.state.yaw = 0;                                              // forward is -z
  for (let i = 0; i < 2000 && w.state.z > -70; i++) w.tick({ forward, right: 0, boost: false });
  expect(w.state.z).toBeLessThan(-60);
  expect(w.posture).toBe(stance);
  return w.state.y;
}
const lift = (w: Walker): number => w['probeLift']();

describe('PROBE-ORIGIN (LATER 785): the probe lift is r0004\'s floored root, per posture', () => {
  it('the floors are r0004\'s (0x5b67f8-0x5b6844: 11.48 posture 0, 5.0 posture 1, else 0) and the root terms the trace\'s', () => {
    expect(PROBE_LIFT_FLOOR_R0004).toEqual({ stand: 11.48, crouch: 5.0, prone: 0 });
    expect(PROBE_LIFT_PRONE_READING).toBe(PRONE_ROOT);
    expect(probeLiftOf('stand')).toBeCloseTo(11.480, 3);         // the trace: standing, walking, running 11.480
    expect(probeLiftOf('crouch')).toBeCloseTo(5.504, 3);         // the trace: crouched 5.504 (the root over the 5.0 floor)
    expect(probeLiftOf('crouch')).toBe(STANCE.crouch.rootY);
    expect(probeLiftOf('prone')).toBeCloseTo(2.168, 3);          // untraced: the prone root over the 0 floor
    expect(Math.max(RUNNING_JUMP_ROOT, PROBE_LIFT_FLOOR_R0004.stand)).toBeCloseTo(11.480, 3);
  });

  it('the untraced cases are named readings', () => {
    expect(STANDING_JUMP_PROBE_ROOT_READING).toBe('floor');
    expect(AIR_PROBE_ROOT_READING).toBe('stance-root');
    expect(CROUCH_RUN_PROBE_ROOT_READING).toBe(10.02);              // the trace's lowest run root (action 2: 10.02-10.79)
    expect(PROBE_LIFT_TRANSITION_READING).toBe('target');
  });

  it('a standing body on the ground takes a floor up to 12.48 over its feet (11.48 + the pick\'s 1.0), not one at 12.6', () => {
    expect(walkUnder(12.4, 'stand', 1)).toBeCloseTo(12.4, 4);
    expect(walkUnder(12.6, 'stand', 1)).toBe(0);
  });

  it('a crouched body takes a floor up to 6.504 over its feet', () => {
    expect(walkUnder(6.502, 'crouch', 0.5)).toBeCloseTo(6.502, 4);
    expect(walkUnder(6.51, 'crouch', 0.5)).toBe(0);
  });

  it('a prone body takes a floor up to 3.168 over its feet (PROBE_LIFT_PRONE_READING)', () => {
    expect(walkUnder(3.1, 'prone', 1)).toBeCloseTo(3.1, 4);
    expect(walkUnder(3.25, 'prone', 1)).toBe(0);
  });

  it('a standing fall (posture 0, not the launch) takes a floor up to 12.48 over its feet', () => {
    const w = new Walker(plankWorld(20));
    expect(w.place(0, 1, -100)).toBe(true);
    Object.assign(w.state, { x: 0, y: 8, z: -100, vx: 0, vz: 0 });
    w.setAirborne(true, 0);
    expect(lift(w)).toBeCloseTo(11.48, 6);
    w.tick(STILL);
    for (let i = 0; i < 120 && w.airborne; i++) w.tick(STILL);
    expect(w.state.y).toBe(20);                                   // 8 + 11.48 + 1 >= 20: the plank (5.5 left it at 0)
  });

  it('in the air the stance root stays under max() (AIR_PROBE_ROOT_READING): crouched 5.504, prone 2.168', () => {
    const w = new Walker(plankWorld(20));
    expect(w.place(0, 1, -100)).toBe(true);
    w.stance = 'crouch';
    w.setAirborne(true, 0);
    expect(lift(w)).toBeCloseTo(5.504, 6);
    w.stance = 'prone';
    expect(lift(w)).toBeCloseTo(PRONE_ROOT, 6);
  });

  // Review 1 F2: the floor is keyed on the stance word (`actor+0x174`, the mover's `stance`), which a crouch run keeps at 1
  // (D:L444175-444187) while the standing run's body plays: max(the run root, 5.0), the run root
  // `CROUCH_RUN_PROBE_ROOT_READING` 10.02 -- not posture 0's 11.48.
  it('a crouch-running body (stance word 1 on the run) lifts by the run root 10.02: no top at 11.5, a top at 10.9', () => {
    const run = (h: number): { y: number; w: Walker } => {
      const w = new Walker(plankWorld(h));
      expect(w.place(0, 1, -40)).toBe(true);
      w.stance = 'crouch';
      w.state.yaw = 0;
      for (let i = 0; i < 2000 && w.state.z > -70; i++) w.tick({ forward: 1, right: 0, boost: false });
      expect(w.state.z).toBeLessThan(-60);
      expect(w.stance).toBe('crouch');
      expect(w.posture).toBe('stand');                              // the crouch run: the standing run's body
      return { y: w.state.y, w };
    };
    const low = run(10.9);
    expect(lift(low.w)).toBeCloseTo(10.02, 6);
    expect(low.y).toBeCloseTo(10.9, 4);
    expect(run(11.5).y).toBe(0);
  });

  it('probeLiftFor keys on the stance word and the drawn body: a crouch run 10.02, a crouch 5.504, standing 11.48 (the local mover; a remote body keys on the drawn stance, REMOTE_PROBE_STANCE_READING)', () => {
    expect(probeLiftFor('crouch', 'stand')).toBeCloseTo(10.02, 6);
    expect(probeLiftFor('crouch', 'crouch')).toBeCloseTo(5.504, 6);
    expect(probeLiftFor('stand', 'stand')).toBeCloseTo(11.48, 6);
    expect(probeLiftFor('prone', 'prone')).toBeCloseTo(PRONE_ROOT, 6);
  });

  it('the ground lift follows the posture: standing 11.48, crouched 5.504, prone 2.168', () => {
    const w = new Walker(plankWorld(20));
    expect(w.place(0, 1, 30)).toBe(true);
    expect(lift(w)).toBeCloseTo(11.48, 6);
    w.stance = 'crouch';
    expect(lift(w)).toBeCloseTo(5.504, 6);
    w.stance = 'prone';
    expect(lift(w)).toBeCloseTo(PRONE_ROOT, 6);
  });

  it('a stance transition takes the target posture\'s value at once (PROBE_LIFT_TRANSITION_READING)', () => {
    const w = new Walker(plankWorld(20));
    expect(w.place(0, 1, 30)).toBe(true);
    w.tick(STILL);
    w.changeStance('crouch');
    expect(w.action?.name).toBe('standToCrouch');
    expect(lift(w)).toBeCloseTo(5.504, 6);
    w.tick(STILL);
    expect(lift(w)).toBeCloseTo(5.504, 6);
  });
});

/** The disc (`SOCOM_DISC`): MP64 for `MP64_RESPAWN_181_READING`; skipped where absent. */
const DISC_DIR = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const HAVE_MP64 = !!DISC_DIR && existsSync(join(DISC_DIR, 'RUN', 'MP64.ZDB'));

describe.skipIf(!HAVE_MP64)(`MP64_RESPAWN_181_READING (research 80 s7): respawn 181 under the standing lift${HAVE_MP64 ? '' : ' (SOCOM_DISC absent -- skipped)'}`, () => {
  // The record (1386.04, 9.32, 2435) is under water; the standing lift's window (the record lifted a unit + 12.48) takes
  // `inv_di` at 18.16 (mat 3 INVISIBLE_DI, normal y 0.067) -- kept as read (`FUN_005b5d40` filters no normal); whether the
  // original's GetIntersect hits it is VU0 microcode (0x2dd130, vcallms 0x70), unread. The body leaves the face in its
  // first tick (r0004's near-vertical push, 4.19 units, a displacement only since LATER 833: research 217 s2.8), moves
  // 2.30 more across in its second (velocity 0; not traced), then falls straight to the floor under the record, about
  // 6.5 from it, still under water (research 80 s7). (Before LATER 833 the push was carried as 251 u/s and the body
  // flew to a rest about 89 east, (1474.96, 15.105, 2438.84) -- the launch LATER 833 removed.)
  // LATER 1148 (research 444; research 80 s7): the push off the face is the first game frame's end, the third tick after
  // the placing (the first frame after a placing spans three ticks, `GROUND_FRAME_TICKS_READING`): the two ticks before it
  // hold (the frame end would take off), so the body takes off two ticks later than before and rests where it did.
  // A regression pin of the port's own values (research 80 s7), not a reading of the original.
  // LATER 1713 (`AIR_WALLS_PER_TICK_READING` 'per-frame', 2026-11-29, seat-movement; traced, D:/s2u-records/AIR-WALLS-PORTLOG-hub (trace-per-tick.txt vs trace-per-frame.txt, SHA256SUMS)): the flight's walls
  // met once a game frame (round 2, with 'frame-dt': D:/s2u-records/AIR-WALLS-PORTLOG-hub (round 2: trace2-per-tick.txt 6f43b50d... vs trace2-per-frame.txt 1b330c8d..., SHA256SUMS)), the rest moves back: (1391.296, 9.321, 2438.795) ->
  // (1390.440, 9.321, 2438.177). The port's own values.
  it('placed on inv_di at 18.16, off the face at the end of the first game frame (the third tick), at rest at (1390.44, 9.321, 2438.18) under water', async () => {
    const map = await loadSimMap(new FsAssetSource(DISC_DIR), 'RUN/MP64.ZDB');
    const r = map.respawns.find((q) => q.index === 181 && q.side === 0)!;
    expect(r.position[1]).toBeCloseTo(9.32, 2);
    const w = new Walker(map.grid);
    expect(w.place(r.position[0], r.position[1] + 1 + probeLiftOf('stand'), r.position[2])).toBe(true);
    expect(w.state.y).toBeCloseTo(18.162, 3);
    for (let i = 0; i < 2; i++) { w.tick(STILL); expect(w.airborne, `tick ${i + 1}`).toBe(false); }
    w.tick(STILL);
    expect(w.airborne).toBe(true);
    for (let i = 3; i < 240; i++) w.tick(STILL);
    expect(w.airborne).toBe(false);
    expect(w.state.x).toBeCloseTo(1390.440, 1);
    expect(w.state.y).toBeCloseTo(9.321, 2);
    expect(w.state.z).toBeCloseTo(2438.177, 1);
    // Wet either way: 6.42 under the water line here, on the floor the record names (y 9.32).
    expect(wadingDepth(map.grid, [w.state.x, w.state.y, w.state.z])).toBeCloseTo(6.417, 2);
  }, 120_000);
});

const HAVE_MP8 = !!DISC_DIR && existsSync(join(DISC_DIR, 'RUN', 'MP8.ZDB'));

describe.skipIf(!HAVE_MP8)(`MP8_RESPAWN_326_READING (research 80 s7): respawn 0/326 under the standing lift${HAVE_MP8 ? '' : ' (SOCOM_DISC absent -- skipped)'}`, () => {
  // The record (1065.85, 102.86, 484.24) stands on `land35/g3341` (mat 19, normal y 0.054). The body slides off and takes
  // the near-vertical push on both builds; under the standing window the air pick takes `land35/g3343` (normal y 0.611) and
  // it rests at 111.92, where the former +6.5 let it fall to 18.83. Whether the original's GetIntersect hits the record's
  // near-vertical floor (VU0 microcode, 0x2dd130 vcallms 0x70) is unread. LATER 1148 (research 444; research 80 s7): the
  // floor tested once a game frame at its end, with no lower bound on the pick (`FUN_005b5d40`), the body slides on the
  // record's face, leaves it on its 17th tick and falls about 84 to `land36/g3344` (normal y 0.982), not the 111.92 rest
  // on `land35/g3343`. A regression pin of the port's own values (research 80 s7), not a reading of the original.
  // LATER 1194B (the walls trial, 2026-11-21; re-measured on the hub at agent/walls a6af3e96f4): with the walls met once a
  // game frame the slide off the record's face leaves in frame steps (feet (1066.05, 104.26, 483.93) at tick 4, (1067.69,
  // 102.36, 481.35) at 16, (1069.04, 92.94, 477.66) at 32, falling to 19.38 by tick 68) and rests at (1068.951, 19.376,
  // 476.936), still on land36/g3344, grounded and dry -- was (1065.58, 18.965, 475.77). The port's own values.
  // LATER 690 (2026-11-28, seat-movement, agent/ditch690; traced on PC 4, the old carry against the new, the same walk): the
  // walk-off carries the clip's velocity before the walls (`bodyVelocity_`), here (0, 0) with the stick at rest, where it
  // took the face slide's cut drift (-0.13, -0.10). The body walks off the record's face on tick 14 as before, then falls
  // straight down: it no longer meets the wall push the drift met on tick 31 (feet to (1069.04, 92.94, 477.66)); it lands
  // on the record's own face lower down (land35/g3341, y 38.47, tick 61), slides off it and rests at (1067.788, 19.134,
  // 479.988) -- still on land36/g3344, grounded and dry. The port's own values. SETTLED (atlas-parity's read
  // w-later690-faceslide/reading.md sha256 319068fa...): the original's face slide writes only the displacement `+0xf44`
  // (D4:L453794-453799, D4:L453834-453836), `+0x64` is written by ComputeNextPosition alone (D4:L455110-455114), so the
  // walk-off (D4:L481283-481285) carries the clip's velocity, (0, 0) at rest -- the port's new value, not the drift.
  // R0004-MOVER HandleSliding (research 391 s16; traced 2026-12-14 at b3daa8056b, the search's stop forced off against
  // on): the second slide, off the record's face from its landing at y 38.47 (tick 61), meets land36/g3344 (walkable,
  // normal y 0.982) under its destination on tick 87, at 88.8 u/s, and r0004's search zeroes the speed there
  // (`r0004:0x00553be0` D4:L455792-455795): the next frame's exit lands nothing (D4:L455699-455703) and the body rests
  // where that tick left it, (1067.787, 19.129, 479.931). Was (r0001's exit over `land_fall_rate`, D:L417102-417103): the
  // exit landed `Jump land` at 92.4 u/s on tick 88, the landing's root travel put the body back on the face (y 19.49 on
  // tick 90), it slid again and rested at (1067.788, 19.134, 479.988). Still the port's own values. THE ORIGINAL DIFFERS
  // (a capture, PC 1, 2026-12-14T22:43Z, r0004, two trials; research 391 s16.5): it slides on g3341 too, then goes up 8.2
  // and out of the rock column and falls clear 91 u to land36/g3344, health 1.0 -> 0.327 -- this pin is the port's.
  it('placed at 102.86, rests on land36/g3344 at (1067.79, 19.129, 479.93), grounded and dry', async () => {
    const map = await loadSimMap(new FsAssetSource(DISC_DIR), 'RUN/MP8.ZDB');
    const r = map.respawns.find((q) => q.index === 326 && q.side === 0)!;
    expect(r.position[1]).toBeCloseTo(102.86, 2);
    const w = new Walker(map.grid);
    expect(w.place(r.position[0], r.position[1] + 1 + probeLiftOf('stand'), r.position[2])).toBe(true);
    expect(w.state.y).toBeCloseTo(102.86, 2);
    for (let i = 0; i < 240; i++) w.tick(STILL);
    expect(w.airborne).toBe(false);
    expect(w.state.x).toBeCloseTo(1067.787, 1);
    expect(w.state.y).toBeCloseTo(19.129, 2);
    expect(w.state.z).toBeCloseTo(479.931, 1);
    expect(probeGround(map.grid, w.state.x, w.state.z).some((h) => h.poly.path === 'worldmodel/land36/g3344' && Math.abs(h.y - w.state.y) < 0.01)).toBe(true);
    expect(wadingDepth(map.grid, [w.state.x, w.state.y, w.state.z])).toBe(0);
  }, 120_000);
});
