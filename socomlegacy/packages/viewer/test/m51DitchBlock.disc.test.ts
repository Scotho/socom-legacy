// @vitest-environment node
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { GameFrameAccumulator } from '@s2u/scene';
import { groundPolygons, TICK, Walker } from '../src/mover';
import { Traversal } from '../src/traversal';
import { loadSimMap } from '../src/simMap';

/**
 * MV-PARITY (b2), the ditch block on M51 (a dev-disc test: `RUN/M51.ZDB` through `loadSimMap`; it skips without
 * `SOCOM_DISC`). The emulator parity harness's incline-prone replays (EPH runs 20261031T154035Z, 154148Z, 154254Z and
 * Scotho's live run 014055Z, 17.6-23.4 s) put the original at the ditch's bottom (x 981-986, y about -150) pushed -x by
 * the full stick: it stays blocked by the far side's 7-unit step, slides -z along it (z 843 -> 834) and every jump
 * there (19051, 19213, 19349) leaves it where it was. The page slid +z, met the step where it is lower and climbed out.
 *
 * The cause: three faces of the step meet at (980.3, -143.3, 839.3), and the body pushed -x is within its radius of
 * that corner. `Walker.slide` pushed it away from the corner (+x, +z) and took the velocity's part along that
 * direction, so the body drifted +z at about 30 a second -- fast enough (`RUNNING_JUMP_SPEED` 15) that a jump there was
 * the running jump, whose rise clears the step. The original takes the hit polygon's own normal, never a direction
 * from a corner (`FUN_005483d0` D:L413533-413597: the frame displacement `+0xf44`, the port's move and velocity, loses
 * its part along each hit's normal, D:L413557-413567); every face there turns a -x push to -z. [reading, pending review]
 *
 * Those replays ran build r0001 (their `record.json`: `build` and `revision.detected` r0001), whose stored contact turns
 * the jump standing (`FUN_0057e1b0` D:L440815-440819) -- the rejected reading (research 217 s2.9). The r0004 spec's
 * own trace is ac's ditch capture (2026-11-04, RESULTS.md beside its CSVs): from (990, -140, 841.5) facing 180, held
 * right, the body stalls at (982.40, -150.84, 841.50) and every press is the running jump, which rises +13.17 and lands
 * back in the ditch. [proven: a memory trace of the original running]
 */
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
/** LATER 1194B: r0004's ditch stall z (ac's capture, case 1 x3). */
const DITCH_STALL_Z = 841.5;
const HAVE_M51 = !!DISC && existsSync(resolve(DISC, 'RUN', 'M51.ZDB'));

describe.skipIf(!HAVE_M51)(`M51's ditch holds a body pushed into its far side${HAVE_M51 ? '' : ' (SOCOM_DISC absent)'}`, () => {
  const push = async () => {
    const map = await loadSimMap(new FsAssetSource(DISC), 'RUN/M51.ZDB');
    const w = new Walker(map.grid);
    w.driver = new Traversal(map.grid, groundPolygons(map.ground));
    expect(w.place(990, -140, 841.5)).toBe(true);
    w.state.yaw = 180;                                           // the replays' facing: the stick's right is -x
    // LATER 1194B: the port's frames numbered from 2 (`commandSeq`): counted from the placing the Walker's first frame spans THREE ticks
    // (`throttleFrameEnds(2)` is false; `GROUND_FRAME_TICKS_READING`, mover.ts, the review of 42550490c1 finding 8), which
    // puts every later frame end one tick off the capture's, where each of the original's frames is one update.
    let seq = 2;
    const tick = w.tick.bind(w);
    w.tick = (input, dt) => { w.commandSeq = seq++; tick(input, dt); };
    let zMax = -Infinity, xMin = Infinity, xMax = -Infinity, yMax = -Infinity, fastest = 0, running = 0, ticks = 0, zLate = Infinity;
    let stepLate = 0;                                            // LATER 1194B: the largest tick's displacement, last 20 ticks
    for (let i = 0; i < 90; i++) {
      const x0 = w.state.x, z0 = w.state.z;
      w.tick({ forward: 0, right: 1, boost: false });
      if (i >= 70) stepLate = Math.max(stepLate, Math.hypot(w.state.x - x0, w.state.z - z0));
      if (i < 20) continue;                                      // the run down the bank to the step
      if (i === 69) zLate = w.state.z;                             // LATER 1194B: z 20 ticks before the end
      zMax = Math.max(zMax, w.state.z); xMin = Math.min(xMin, w.state.x); xMax = Math.max(xMax, w.state.x); yMax = Math.max(yMax, w.state.y);
      fastest = Math.max(fastest, Math.hypot(w.state.vx, w.state.vz));
      ticks++;
      const kept = w.saveState();                                // a jump pressed on this tick, undone after
      if (w.jump() && w.airborne) running++;
      w.restoreState(kept);
    }
    expect(xMin).toBeGreaterThan(980);                           // never past the step's foot
    // SEGMENT-BODY (re-judged; was yMax under -147): the strafe's centre segment (5.39 + the move at the feet + 6.5, no
    // 1.75: the body-frame z is none) holds it 2 to 5 off the step's foot, inside the replays' x 981-986, and the slide
    // -z runs it up the near bank's foot to -146 at z 834 -- the near side, not the far (x stays over 980).
    expect(yMax).toBeLessThan(-145);                             // never up on the far side (its top is -143 .. -145)
    expect(xMax).toBeLessThan(986.5);                            // within the replays' x 981-986 once at the step
    // LATER 1194B (research 444 s10): re-pinned to r0004. The slide -z (843 -> 834; was `z < 838`) is the r0001
    // replays' (their `record.json`, above), the build whose rejected readings research 217 s2.9 records. ac's r0004
    // ditch capture (case 1 x3, RESULTS.md beside its CSVs, 2026-11-04; proven) STALLS at (982.40, -150.84, 841.50),
    // the body moving 0.00 u/s against a clip velocity of 65: no slide. So the r0004 pins: never +z of the start (z 841.5),
    // and stalled -- over the push's last 20 ticks (a third of a second) z moves under 0.01 -- AT the capture's z 841.50,
    // within 0.1: the capture's value widened by 0.1 each way, the band rule of weaponLine's g19733 spec (its trials agree;
    // the spread not on this host). Counted from the placing the port stalled at 840.35 (research 444 s10); numbered from 2
    // not measured here (no disc): the box decides, and a red here is LATER 690's z, filed, never widened.
    expect(zMax).toBeLessThanOrEqual(841.5);                     // never +z of the start (r0004 holds z 841.50)
    expect(Math.abs(w.state.z - zLate), `stalled: z ${zLate.toFixed(3)} -> ${w.state.z.toFixed(3)}`).toBeLessThan(0.01);
    expect(Math.abs(w.state.z - DITCH_STALL_Z), `the stall's z ${w.state.z.toFixed(3)}`).toBeLessThanOrEqual(0.1);
    // LATER 1194B (the controller's ruling, 2026-11-21): the stall's two speeds, from the same r0004 capture [proven: a
    // memory trace of the original running] -- agent-mail/evidence/eph-hunt-2026-11-01/segment-body/ditch-capture/
    // RESULTS.md (archived 2026-11-14 under agent-mail-archive-2026-11-14/evidence/), case 1 t1-t3: "actual plane
    // displacement 0.00 u/s (stalled)" and "clip velocity +0x2c = 65.0". Was `fastest > 0`: the r0001 replays' slide -z
    // (the body moving along the step), which that capture contradicts -- the original's body does not move at the step.
    // The body does not move at the step: its displacement each tick over the last 20 (what the capture's "0.00 u/s"
    // measures) and its cut velocity (`state.vx/vz`, the walls' cut) both under 0.01, and it stands at the capture's x
    // 982.40 within 0.1 (the fresh review's finding 1). The velocity before the walls (`preWallVelocity`, what the running
    // jump reads: LATER 676 below) is the clip's 65.0 within 0.1, all of it along the strafe: `+0x2c` is the clip's
    // body-frame lateral axis (case 2's walk at yaw 100.6 shows only `+0x34`), which at yaw 180 is world -x, so the world
    // speed is 65 and its z part none (the review's finding 2). (The trials' mean |v| 63.6 counts the 1-2 startup frames.)
    expect(stepLate, 'the body\'s displacement a tick at the step: the capture\'s 0.00 u/s').toBeLessThan(0.01);
    expect(fastest, 'the cut velocity at the step').toBeLessThan(0.01);
    expect(Math.abs(w.state.x - 982.4), `the stall's x ${w.state.x.toFixed(3)} (the capture's 982.40)`).toBeLessThanOrEqual(0.1);
    const pre = w.preWallVelocity;
    expect(pre, 'a velocity before the walls').not.toBeNull();
    expect(Math.abs(Math.hypot(pre![0], pre![1]) - 65), `the clip's 65.0: pre-wall (${pre![0].toFixed(3)}, ${pre![1].toFixed(3)})`).toBeLessThanOrEqual(0.1);
    expect(Math.abs(pre![1]), 'the pre-wall velocity along the strafe (no z part at yaw 180)').toBeLessThan(0.1);
    return { running, ticks, walker: w };
  };
  it('pushed -x into the step at (984, -150, 841.5): blocked, stalled at z 841.50 (the r0004 capture: 0.00 u/s, the clip 65)', async () => {
    await push();
  }, 120_000);
  // LATER 676, closed as faithful: the running jump is offered on every tick at the step. `FUN_0057e1b0` squares the
  // clip's velocity `+0x2c..+0x34` (D:L440812-440814; r0004 0x583668-0x583694), which the walls never cut
  // (`FUN_005483d0` cuts only `+0xf44` and `+0x1350`, D:L413533-413597): the port reads the tick's velocity before the
  // walls (`Walker.jump`, `RUNNING_JUMP_SPEED`). Proven by ac's r0004 ditch capture (agent-mail/evidence/
  // eph-hunt-2026-11-01/segment-body/ditch-capture/RESULTS.md, case 1 x3, 2026-11-04): from this start, held right until
  // blocked at (982.40, -150.84, 841.50), the body moving 0.00 a second against a clip velocity of 65 and `+0x10ac` set,
  // every press gave the running jump (type 8), never the standing jump (178). Was `it.fails` "no tick offers", which
  // rested on r0001 replays (research 217 s2.9, the rejected reading).
  it('every tick at the step offers the running jump: 70 of 70 (the r0004 ditch capture)', async () => {
    const { running, ticks } = await push();
    expect(ticks).toBe(70);
    expect(running).toBe(70);
  }, 120_000);
  // The owner's concern (6d, 2026-11-04): nobody is stuck in the ditch. From where the push leaves the body (the step's
  // foot), the stick forward up the near bank (+x, yaw 270) or across it (yaw 225, 315) reaches ground 15 over the
  // ditch's floor (-150) and outside its x within 2 s. Measured: yaw 270 at (1002.8, -133.5) after 0.5 s, (1024.7,
  // -117.3) after 1 s; yaw 225 (1021.5, -128.1) and yaw 315 (1011.6, -117.5) after 1 s.
  it('a body at the step walks out up the near bank within 2 s', async () => {
    const { walker } = await push();
    const kept = walker.saveState();
    for (const yaw of [270, 225, 315]) {
      walker.restoreState(kept);
      walker.state.yaw = yaw;
      let out = false;
      for (let i = 0; i < 120 && !out; i++) {
        walker.tick({ forward: 1, right: 0, boost: false });
        out = walker.state.x > 1000 && walker.state.y > -135 && !walker.airborne;
      }
      expect(out, `yaw ${yaw}`).toBe(true);
    }
  }, 120_000);
  // LATER 690 (reading, pending review -- atlas-parity's read, non-author Opus, w-later690-jump/reading.md sha256
  // 8fdc3ddd6084a001061197844e32277a670f07e23cc173170a1c6fd986d22ea3, its section 7): the take-off carries the UNCUT clip
  // velocity -- `+0x38..+0x40` into `+0x1354..+0x135c` (D4:L481403-481405), `+0x38` from `+0x64` = the clip's velocity
  // `+0x2c` in the world at the resolution's tail (D4:L454198-454200); the wall cut and the jam touch only the displacement
  // `+0xf44`. The first air solve removes the carry's into-face part the same frame (D4:L453823-453828), leaving
  // (-4.3026, 0, -16.1603), the frame's move into the face stopped; the pop of ~4.32 along the face's levelled normal
  // (0.96634, 0, -0.25728) comes the frame after. ac's ditch capture (ditch-c1-t1, sha256 ddf465e1...; t3 6ff01fee...): the
  // press at (982.40, -150.84, 841.50); the 2nd frame after it at (986.41, -152.18, 839.74); the apex +13.17 (+13.12).
  // From the capture's own set-up (`push`: from (990, -140, 841.5), frames from 2, stalled at z 841.50 as the capture; the
  // old GAP's 92 ticks counted from the placing stalled at 840.35, the instrument fault LATER 681 had), the port at this
  // fix (PC 4, 2026-11-28): the carry after air frame 1 (-4.303, -16.160); the pop 4.42 along n, on air frame 1; the apex
  // +13.377; the landing (983.863, -145.527, 829.590) against the capture's (984.03, -145.62, 830.15).
  const jumpFromStall = async () => {
    const { walker: w } = await push();
    const right = { forward: 0, right: 1, boost: false };
    const p0 = [w.state.x, w.state.y, w.state.z] as const;
    expect(w.jump() && w.airborne).toBe(true);
    const frames: { x: number; y: number; z: number; carry: [number, number] }[] = [];
    let apex = w.state.y;
    const clock = new GameFrameAccumulator();                    // LATER 1713: the Walker's air clock, reset at the take-off
    for (let i = 0; i < 120 && w.airborne; i++) {
      w.tick(right);
      apex = Math.max(apex, w.state.y);
      // LATER 1713: the air frames sampled where the Walker's air clock ends them (a game frame is 525/15734 s, a hair over
      // two 60 Hz ticks, so the flight's first frame spans THREE ticks -- the clock reset at the take-off, `airClock`), not
      // every second tick: with the walls met once a game frame the take-off frame's hold and cut land on tick 3, the
      // pop on frame 2's end, tick 5 (the port trace of 2026-11-29, the LATER 1713 row).
      if (clock.advance(TICK) > 0) frames.push({ x: w.state.x, y: w.state.y, z: w.state.z, carry: [w.carriedAir.x, w.carriedAir.z] });
    }
    // The levelled normal (0.96634, 0, -0.25728) is the read's, FITTED from the capture's step (the review's F6), not read
    // off log1's face.
    const along = (f: { x: number; z: number }) => (f.x - p0[0]) * 0.96634 + (f.z - p0[2]) * -0.25728;
    return { w, p0, frames, apex: apex - p0[1], along };
  };

  it("LATER 690: the running jump from the stall carries the clip's velocity, cut to the face's tangent on air frame 1, pops out along the normal and lands back in the ditch", async () => {
    const { w, p0, frames, along } = await jumpFromStall();
    expect(Math.abs(p0[2] - DITCH_STALL_Z), "pressed at the capture's stall").toBeLessThanOrEqual(0.1);
    const [cx, cz] = frames[0]!.carry;
    expect(Math.abs(cx - -4.3026), `air 1: the carry, x ${cx.toFixed(4)}`).toBeLessThanOrEqual(0.05);
    expect(Math.abs(cz - -16.1603), `air 1: the carry, z ${cz.toFixed(4)}`).toBeLessThanOrEqual(0.05);
    // The capture's net pop by air 2 (4.32): 2|d| - 1 of the one record that hits on air frame 2, the mirrored side line
    // (atlas-parity's follow-up read w-later690-followup/reading.md sha256 42b5c4db...: D4:L453784-453788 + D4:L453847-453849).
    expect(Math.abs(along(frames[1]!) - 4.32), `by air 2: out along the normal, ${along(frames[1]!).toFixed(3)}`).toBeLessThanOrEqual(0.3);
    expect(w.airborne).toBe(false);                              // the old GAP's landing criterion: back in the ditch
    expect(w.state.x).toBeGreaterThan(979);
    expect(w.state.x).toBeLessThan(986);
    expect(w.state.y).toBeLessThan(-143);
    // LATER 690's re-check F2: the landing's z pinned -- the port's own, the capture's 830.15 (ditch-c1-t1) beside it: the
    // carry slides the flight along -z in both. LATER 1713 re-pinned it 829.590 -> 830.057 (the hub, 2026-11-29): with the
    // walls met once a game frame the pop comes a frame later, from the held take-off point, 0.09 from the capture's (was 0.56).
    // Round 2 (the review folds, 'frame-dt'): 830.058 (D:/s2u-records/AIR-WALLS-PORTLOG-hub trace2-per-frame.txt (1b330c8d...), TRACE M51), the pin holds.
    expect(w.state.z, 'the landing z, the port').toBeCloseTo(830.057, 1);
  }, 120_000);

  // GAP (LATER 690's remainder; the AIR-WALLS-PER-FRAME step): the capture holds air frame 1's x/z and pops on air frame 2
  // (ditch-c1-t1: the press row and the next at x 982.404, the 2nd at 986.406); the port pops on air frame 1. The cause
  // (atlas-parity's follow-up read w-later690-followup/reading.md sha256 42b5c4db...): the take-off frame's move, built from the uncut carry, is put back by the three-hit jam
  // (D4:L453837-453846); the port meets the air walls each 60 Hz tick, so the cut carry pops it on air tick 2, inside
  // game frame 1. Split in two (the review's F6).
  it('LATER 1713 (was GAP, LATER 690): from the stall, air frame 1 holds x/z (the capture: the pop on air frame 2)', async () => {
    const { p0, frames } = await jumpFromStall();
    expect(Math.hypot(frames[0]!.x - p0[0], frames[0]!.z - p0[2]), 'air 1: x/z held').toBeLessThan(0.05);
  }, 120_000);

  // GAP (LATER 690's remainder; the AIR-WALLS-PER-FRAME step): the port's apex +13.377 against the capture's +13.17
  // (+13.12 on t3), within the 690 read's 0.1 (its section 7). The cause (atlas-parity's follow-up read w-later690-followup/reading.md sha256 42b5c4db...): the arc's start, the
  // impulse frame's lift column (D4:L497338-497347) 0.28 u further up the bank in the port; the rise itself matches.
  it("LATER 1713 (was GAP, LATER 690): from the stall, the apex is the capture's 13.17 +- 0.1", async () => {
    const { apex } = await jumpFromStall();
    expect(Math.abs(apex - 13.17), `the apex ${apex.toFixed(3)}`).toBeLessThanOrEqual(0.1);
  }, 120_000);
});
