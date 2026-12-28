// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { GAME_FRAME_DT, probeGround, SEAL_TUNING, selectFloor, type Grid } from '@s2u/scene';
import { probeLiftOf, TICK, Walker } from '../src/mover';
import { MoverSim } from '../src/net/moverSim';
import { loadSimMap } from '../src/simMap';
import { setTurnStepClips, TURN_STEP_CLIP_NAMES } from '../src/footPlant';
import { clipsFromPack } from '../src/motionTable';

/**
 * R0004-MOVER HandleSliding (research 391 s16.5, s16.9, s16.10): the branch's mover at the rig's MP8 slide points, scored
 * against the captures of the original (PC 1, r0004 on two consoles; SLIDE-PC1 2026-12-14T23:09Z and 2026-12-15,
 * SLIDE2-PC1 and SLIDE3-PC1 2026-12-16; captures of the original, one machine, not scored by the harness). The 14th's
 * crouched values were transcribed from the rig's summary lines; its records, now on the hub, give the same numbers
 * (re-read 2026-12-16); SLIDE2's and SLIDE3's are decoded from their records. The records stay private to the rig and
 * the hub. Evidence kind: a capture of the original, scored against the branch's run on the disc's map (skipped without
 * `SOCOM_DISC`).
 *
 * THE BODY IS CROUCHED, as captured: every trial logs the stance word `+0x174` = 1 (crouch; `../src/mover` stance), the
 * crouch play 0x12 over the stand base 0x1 on top. The port is run the same (crouched from placement).
 *
 * THE FRAMES: the rig's f0 is the set-up write; at f1 the floor's normal appears and `+0x1344` is still 0; the first
 * frame of gain is f2. The port slides from its first tick. So capture frame k is the port's frame k - 2, read at that
 * frame's end (60 Hz tick 2(k - 2) + 1, `GAME_FRAME_DT` 525/15734 s, two ticks a frame here): a START offset, not a
 * different stop. Both stop in their 11th frame of gain: the original's f12 (the gain and the zeroing in one driver
 * call, so its last logged speed is the 10th frame's), the port's frame 10 (a tick of gain shown, 45.57 at PRIMARY, then
 * the stopping tick).
 */
const DISC_DIR = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const HAVE_MP8 = !!DISC_DIR && existsSync(join(DISC_DIR, 'RUN', 'MP8.ZDB'));
const PACK = resolve(__dirname, '../../../test-fixtures/RUN/MOTION_P.ZAR');
const HAVE_PACK = existsSync(PACK);
const FULL_TURN = 2.0 * 1.118;
const BASE = { seq: 0, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 1, weapon: 0 };

interface Row {
  x: number; y: number; z: number; sp: number; landed: boolean; clip: string | null; top: string | null; slideClip: boolean;
  /** The floor under the feet after the tick (the pick at or under the feet plus 1): its normal's y and its height. */
  ny: number; fy: number;
}
function floorUnder(grid: Grid, x: number, y: number, z: number): { ny: number; fy: number } {
  const f = selectFloor(probeGround(grid, x, z, 0xffffffff), y + 1, y);
  return f ? { ny: f.normal[1], fy: f.y } : { ny: NaN, fy: NaN };
}
/** The walkable limit (`SEAL_TUNING.maxSlopeDeg`): a floor whose normal's y is over it stops the slide's search. */
const WALKABLE_NY = Math.cos((SEAL_TUNING.maxSlopeDeg * Math.PI) / 180);

async function runAt(feet: readonly [number, number, number], turning: boolean, ticks: number, stance: 'crouch' | 'stand' = 'crouch'): Promise<Row[]> {
  const map = await loadSimMap(new FsAssetSource(DISC_DIR), 'RUN/MP8.ZDB');
  const w = new Walker(map.grid);
  expect(w.place(feet[0], feet[1] + 1 + probeLiftOf('stand'), feet[2])).toBe(true);
  if (stance === 'crouch') w.stance = 'crouch';
  const sim = new MoverSim(w, null);
  const rows: Row[] = [];
  let yaw = 0;
  for (let i = 0; i < ticks; i++) {
    if (turning) yaw += (FULL_TURN * TICK * 180) / Math.PI;
    const before = w.landing;
    sim.apply({ ...BASE, stance: stance === 'crouch' ? 1 : 0, seq: i + 1, yaw: ((yaw % 360) + 360) % 360, turn: turning ? FULL_TURN : 0, raised: false } as never);
    const landed = w.landing !== before && w.landing !== null;
    rows.push({ x: w.state.x, y: w.state.y, z: w.state.z, sp: w.slideSpeed, landed, clip: landed ? w.landing!.clip : null, top: w.action?.name ?? null, slideClip: w.slideClip, ...floorUnder(map.grid, w.state.x, w.state.y, w.state.z) });
  }
  return rows;
}

/**
 * SLIDE3-PC1's facing, decoded from the body's quaternion `+0x50` (yaw = 2 atan2(qy, qw)), the same in all six trials:
 * RRight held from before the write, the yaw falling 0.6817 degrees in the frame after the write and 0.3408 more each
 * frame after, to the full 4.2748 a frame (2.2360 rad/s, `FULL_TURN`) from f11. The port's yaw is that angle, a right turn
 * lowering it (research 457, "the stick pushed RIGHT (yaw decreasing"); the record's own latches agree -- at t2's f2 the
 * left foot's fresh anchor lies on the body's left and in front of it, its right foot's at f1 on its right and behind,
 * only so. (`runAt` turns the other way, positive, LEFT: the cases below that still use it say so.)
 */
const RECORD_TURN = { first: -0.6817, step: -0.3408, full: -4.2748 } as const;
function recordYaw(f: number): number {
  const rate = (k: number): number => Math.max(RECORD_TURN.full, RECORD_TURN.first + RECORD_TURN.step * k);
  const n = Math.floor(f);
  let y = 0;
  for (let k = 0; k < n; k++) y += rate(k);
  return y + (f - n) * rate(n);
}
/**
 * The record's turn from its state at capture frame `f0`: the body placed at `feet` facing the record's yaw there, each
 * tick `i` ending capture frame f0 + (i + 1) / 2 at the record's yaw and turn rate (the facing the rig REACHED, not the
 * nominal). `replayAt`: ticks at which a new `MoverSim` takes the walker over mid-run, the look gate and the sequence
 * carried (the room's replay, `turnSlide.test.ts`'s page-and-room case). `via`: `'apply'` the room's path
 * (`MoverSim.apply`, `Walker.tick`), `'advance'` the page's (`Walker.advance`, one tick, its input laid by
 * `MoverSim.prepare`).
 */
async function runRecord(feet: readonly [number, number, number], f0: number, ticks: number, stance: 'crouch' | 'stand', replayAt: readonly number[] = [], via: 'apply' | 'advance' = 'apply'): Promise<Row[]> {
  const map = await loadSimMap(new FsAssetSource(DISC_DIR), 'RUN/MP8.ZDB');
  const w = new Walker(map.grid);
  w.state.yaw = recordYaw(f0);
  expect(w.place(feet[0], feet[1] + 1 + probeLiftOf('stand'), feet[2])).toBe(true);
  if (stance === 'crouch') w.stance = 'crouch';
  let sim = new MoverSim(w, null);
  const rows: Row[] = [];
  for (let i = 0; i < ticks; i++) {
    if (replayAt.includes(i)) { const gate = sim.gate; sim = new MoverSim(w, null); sim.gate = gate; sim.seq = i; }
    const f = f0 + (i + 1) / 2, yaw = recordYaw(f);
    const turn = (((yaw - recordYaw(f - 0.5)) * 2) / GAME_FRAME_DT) * (Math.PI / 180);
    const before = w.landing;
    const cmd = { ...BASE, stance: stance === 'crouch' ? 1 : 0, seq: i + 1, yaw: ((yaw % 360) + 360) % 360, turn, raised: false } as never;
    if (via === 'apply') sim.apply(cmd);
    else w.advance(TICK, { forward: 0, right: 0, boost: false }, undefined, () => sim.prepare(cmd));
    const landed = w.landing !== before && w.landing !== null;
    rows.push({ x: w.state.x, y: w.state.y, z: w.state.z, sp: w.slideSpeed, landed, clip: landed ? w.landing!.clip : null, top: w.action?.name ?? null, slideClip: w.slideClip, ...floorUnder(map.grid, w.state.x, w.state.y, w.state.z) });
  }
  return rows;
}
/** The port's speed at the end of its frame `n` (tick 2n + 1; two ticks a frame over these 12 frames). */
const atFrameEnd = (rows: Row[], n: number): number => {
  expect(Math.floor(((2 * n + 2) * TICK + 1e-9) / GAME_FRAME_DT)).toBe(n);
  return rows[2 * n + 1]!.sp;
};
const dist = (r: Row, p: readonly number[]): number => Math.hypot(r.x - p[0]!, r.y - p[1]!, r.z - p[2]!);

describe.skipIf(!HAVE_MP8)(`the slide's captures on MP8 (PC 1, r0004), scored${HAVE_MP8 ? '' : ' (SOCOM_DISC absent -- skipped)'}`, () => {
  it('PRIMARY land36/g3344 idle: the speed frame by frame within 0.15, no landing, the stop in the 11th frame, rest within 0.2', async () => {
    // f2..f11: seven frames of +4.31 (n_y 0.450), then +4.43 (n_y 0.435) -- (1 - n_y) x 235 x 525/15734.
    const capture = [4.31, 8.62, 12.93, 17.24, 21.56, 25.87, 30.18, 34.61, 39.03, 43.46];
    const rows = await runAt([1032.22, 32.10, 402.35], false, 60);
    capture.forEach((v, j) => expect(Math.abs(atFrameEnd(rows, j) - v), `capture f${j + 2} = port frame ${j}`).toBeLessThan(0.15));
    const stop = rows.findIndex((r, i) => i > 0 && rows[i - 1]!.sp > 0 && r.sp === 0);
    expect(Math.floor(((stop + 1) * TICK + 1e-9) / GAME_FRAME_DT), 'the port stops within its 11th frame').toBe(10);
    expect(rows.some((r) => r.landed)).toBe(false);
    expect(dist(rows[rows.length - 1]!, [1031.972, 25.184, 406.118])).toBeLessThan(0.2);
  }, 120_000);

  it('SECOND land35/g3343 idle: +4.00 a frame (n_y 0.489), the 10th frame 40.03 within 0.1, no landing, rest within 0.2', async () => {
    const rows = await runAt([1067.48, 12.28, 562.02], false, 60);
    for (let j = 0; j < 10; j++) expect(atFrameEnd(rows, j)).toBeCloseTo(4.003 * (j + 1), 1);
    expect(Math.abs(atFrameEnd(rows, 9) - 40.03)).toBeLessThan(0.1);
    expect(rows.some((r) => r.landed)).toBe(false);
    expect(dist(rows[rows.length - 1]!, [1063.903, 5.898, 560.852])).toBeLessThan(0.2);
  }, 120_000);

  it.skipIf(!HAVE_PACK)('PRIMARY turning, crouched: the same slide, no draw-back up the ramp, the drift on with the turn ends within 0.25', async () => {
    setTurnStepClips(clipsFromPack(new Uint8Array(readFileSync(PACK)), [...TURN_STEP_CLIP_NAMES]));
    try {
      // Turned RIGHT, as the 14th held RRight (*was* `runAt`, a left turn; the review of 9e398e541c, L5): on SLIDE3's
      // decoded facing (`RECORD_TURN`, the same rig's hold; the 14th's own facing is not decoded), its frame n the
      // capture's f(n + 2) as below.
      const rows = await runRecord([1032.22, 32.10, 402.35], 2, 150, 'crouch');
      const idle = await runAt([1032.22, 32.10, 402.35], false, 60);
      for (let j = 0; j < 10; j++) expect(atFrameEnd(rows, j)).toBeCloseTo(atFrameEnd(idle, j), 6);   // the turn leaves the gain alone
      const stop = rows.findIndex((r, i) => i > 0 && rows[i - 1]!.sp > 0 && r.sp === 0);
      // No tick after the stop goes back UP the ramp (+y) by more than a hair, and the slide never restarts.
      for (let i = stop + 1; i < rows.length; i++) {
        expect(rows[i]!.y - rows[i - 1]!.y, `tick ${i}: no draw-back up the ramp`).toBeLessThan(0.02);
        expect(rows[i]!.sp).toBe(0);
      }
      // The original drifts from its rest to (1031.805, 24.656, 408.267) by its record's end (timing unscored).
      expect(dist(rows[rows.length - 1]!, [1031.805, 24.656, 408.267])).toBeLessThan(0.25);
    } finally { setTurnStepClips(null); }
  }, 120_000);

});

/**
 * The frame convention for every case below: f0 is the set-up write's frame; a zero written in the update that ends
 * frame k is first logged at f(k + 1); the branch's frame n is the capture's f(n + 2) (the start offset above).
 */
const PRIMARY = [1032.22, 32.10, 402.35] as const;
const withSteps = async <T>(f: () => Promise<T>): Promise<T> => {
  setTurnStepClips(clipsFromPack(new Uint8Array(readFileSync(PACK)), [...TURN_STEP_CLIP_NAMES]));
  try { return await f(); } finally { setTurnStepClips(null); }
};
const stopTick = (rows: Row[]): number => rows.findIndex((r, i) => i > 0 && rows[i - 1]!.sp > 0 && r.sp === 0);
/** Every stop (the slide speed falling to 0), with its peak and what the next four ticks did: the rise up the ramp, the landing. */
function stopsOf(rows: Row[]): { tick: number; peak: number; back: number; landing: string | null }[] {
  const out: { tick: number; peak: number; back: number; landing: string | null }[] = [];
  let peak = 0;
  for (let i = 1; i < rows.length; i++) {
    peak = Math.max(peak, rows[i - 1]!.sp);
    if (rows[i - 1]!.sp > 0 && rows[i]!.sp === 0) {
      let back = 0, landing: string | null = null;
      for (let k = i; k < Math.min(rows.length, i + 4); k++) {
        back = Math.max(back, rows[k]!.y - rows[i - 1]!.y);
        if (rows[k]!.landed) landing = rows[k]!.clip ?? 'none';
      }
      out.push({ tick: i, peak, back, landing });
      peak = 0;
    }
  }
  return out;
}

/**
 * SLIDE2-PC1 (PC 1, r0004 PINE PCSX2 on the online pair, MP8, 2026-12-16; a capture of the original, one machine, not
 * scored by the harness; its numbers decoded from the record): IDLE at PRIMARY under the corrected set-up (one write on
 * a game frame's first vsync, the foot anchors with it), STANDING x3 and CROUCHED x3 IDENTICAL frame for frame: f1 +0.013
 * u; the slide speed `+0x1344` at f2..f11 4.311, 8.622, 12.934, 17.245, 21.556, 25.867, 30.179 (+4.311 a frame on the
 * face of n_y 0.450), 34.606, 39.034, 43.461 (+4.427 on 0.435); 0 at f12, the feet at (1031.972, 25.184, 406.118) and
 * still for the 61 frames logged after; no action pushed (0x1 standing, 0x12 over 0x1 crouched). The writer, by the
 * record's words: the floor search's walkable zero (research 391 s16.9). THE BRANCH (this mover; agent/next has no slide
 * floor search): standing and crouched identical. Its differences have ONE cause, the port's 60 Hz slide step
 * (`steepGroundFrame`, on next; `SLIDE_SEARCH_READING.step`): two 1/60 s ticks are 0.033333 s against the game frame's
 * 525/15734 = 0.033367 s (0.99898). So on the face of n_y 0.45019 its gain is 4.307 a frame where the game frame gives
 * 4.3112 (the capture's 4.311); it crosses onto the 0.435 face at its frame 7's second tick (+4.365 for that frame) where
 * the original's f9 is on 0.435 whole; and its stop tick moves 0.311 u where the original's stop frame moves 0.624
 * (`+0xf4c`), leaving the rest 0.168 u off (0.163 of it along z). The bounds follow from that cause: up to 0.004 a frame
 * plus half a frame of the faces' difference (0.058), 0.102 at the peak (43.359 against 43.461): 0.11; the rest within
 * 0.2. The slide's own step cadence has no reading of its own: a named departure (SLIDE-STEP-CADENCE, research 391 s16.9).
 */
const SLIDE2_SPEEDS = [4.311, 8.622, 12.934, 17.245, 21.556, 25.867, 30.179, 34.606, 39.034, 43.461];
const SLIDE2_REST = [1031.972, 25.184, 406.118] as const;

describe.skipIf(!HAVE_MP8)(`SLIDE2-PC1: the IDLE stop standing as crouched (PC 1, r0004, 2026-12-16)${HAVE_MP8 ? '' : ' (SOCOM_DISC absent -- skipped)'}`, () => {
  it('idle, STANDING: the speed frame by frame within 0.11 of the capture\'s, the stop in the 11th frame of gain (f12), no action pushed, the rest within 0.2 and still', async () => {
    const rows = await runAt(PRIMARY, false, 120, 'stand');
    SLIDE2_SPEEDS.forEach((v, j) => expect(Math.abs(atFrameEnd(rows, j) - v), `capture f${j + 2} = the branch's frame ${j}`).toBeLessThanOrEqual(0.11));
    // The peak: 43.359 against 43.461 -- the branch crosses onto the 0.435 face mid-frame, one tick on each face.
    expect(Math.abs(atFrameEnd(rows, 9) - 43.461)).toBeLessThanOrEqual(0.11);
    const stop = stopTick(rows);
    expect(Math.floor(((stop + 1) * TICK + 1e-9) / GAME_FRAME_DT), 'the stop within the branch\'s frame 10 (f12)').toBe(10);
    expect(rows.some((r) => r.landed), 'no landing action').toBe(false);
    expect(dist(rows[stop]!, SLIDE2_REST)).toBeLessThan(0.2);
    for (let i = stop + 1; i < rows.length; i++) expect(dist(rows[i]!, [rows[stop]!.x, rows[stop]!.y, rows[stop]!.z]), `tick ${i}: still`).toBeLessThan(1e-9);
  }, 120_000);

  it('idle: the branch\'s standing and crouched slides are the same tick for tick, as the capture\'s six trials are', async () => {
    const stand = await runAt(PRIMARY, false, 60, 'stand'), crouch = await runAt(PRIMARY, false, 60, 'crouch');
    stand.forEach((r, i) => {
      expect(dist(r, [crouch[i]!.x, crouch[i]!.y, crouch[i]!.z]), `tick ${i}`).toBeLessThan(1e-9);
      expect(r.sp).toBe(crouch[i]!.sp);
    });
  }, 120_000);
});

/**
 * SLIDE3-PC1 (PC 1, 2026-12-16, the same rig and set-up, the turn RRight held from before the write; a capture of the
 * original, one machine, unscored; decoded from the record). CROUCHED TURNING (0x15 over 0x12): t2 and t3 as the idle
 * stop (43.461, f12, nothing pushed), the turn then stepping the body on to (1031.87, 24.64, 408.28) by the record's end
 * (f76); t1 began with a -1.475 u step at f1 and stopped at f11 at 39.27. STANDING TURNING (0x10 over 0x1): THE RUN'S
 * SHAPE HANGS ON THE RIG'S FIRST-FRAME TURN STEP (SLIDE4-PC1, 2026-12-16, the same set-up x3, confirms it): where it
 * lifts the feet UP the ramp (SLIDE3 t1, t2; SLIDE4 t3) the cycle below follows; where it drops them DOWN (SLIDE3 t3;
 * SLIDE4 t1, t2) the slide reaches the flat and stops with no landing (the DOWN case, its own control below). UP:
 * - The turn step's first frame moves the feet despite the written anchors (-1.68, +3.11, -1.64) to (1030.542, 35.207,
 *   400.713) (t2; t1 within 0.02): the rig's set-up, not the game's (research 391 s16.10, part (4)). These cases start
 *   from the record's state AFTER f1: those feet, and no anchor -- the rig's two anchors (both at the f0 feet) are both
 *   replaced before any arrival (the left at t2 f2 / t1 f15, a fresh plant at the body; the right at t2 f19 / t1 f31),
 *   and the port's first Step latches at the body as that fresh plant does (its left anchor (1029.04, 398.11), t2's f2
 *   (1029.05, 398.14), measured 2026-12-16). So the first-frame move can neither pass nor fail them.
 * - The body STANDS on the 0.450 face (`+0x1344` 0; the face's span over the feet under 4, `SLIDE_SPAN_MIN`) while the
 *   turn step walks it on to the 0.435 face, where the slide starts: t2 f16 (1029.24, 34.40, 401.06), t1 f29 (1029.12,
 *   34.48, 401.01) -- the same walk 13 frames apart (t2's fresh plant at f2, t1's at f15).
 * - It REACHES THE FLAT WITH ITS SPEED KEPT (t2 f27 53.13 at (1028.88, 26.10, 405.50); t1 f40 50.92), and the NEXT frame
 *   pushes Jump land (0xa), zeroes the speed and DRAWS THE FEET BACK UP THE RAMP: the feet's rise t2 +5.49, t1 +6.34 (the
 *   plant's vector `+0xf48` +7.72, +7.99, the down-probe then seating the feet on the ramp under it); the second stop
 *   (44.27 in both) lands too and rises t2 +3.46, t1 +3.96 (`+0xf48` +5.48, +6.02).
 * - The cycle: t1 9 stops (the last at f111), t2 8 (f89); SLIDE4 t3 from the same reached state 11 (f105), its first two
 *   53.13 and 44.27 landing and drawn back +5.46 and +3.34, then 30.99 to 39.85 drawn back 3.1-5.3 u, then small; every
 *   stop reached over 40 lands (t1 50.92, 44.27, 42.07; t2 53.13, 44.27, 46.49; t3 53.13, 44.27), none at 40 or under;
 *   then no slide again (the turn keeps stepping the body on the flat).
 * THE BOUNDS: the arrival within one frame's gain (4.43) of t1 and t2's 50.92-53.13 (the port's slide steps by the tick
 *   and its arrival tick falls anywhere in a frame); the rises within t1 and t2's spread, widened by it each side, the
 *   first at least 5 u (the reviewer's floor; SLIDE4 t3's +5.46 and +3.34 inside both); the stops in the three UP trials'
 *   [8, 11]; the last stop by f121 (t1's f111 + 10). Not
 *   pinned either way: which of the later arrivals the search's zero catches (two of the 23 arrivals' search points lie
 *   within half a frame's distance of the flat, where the port's 60 Hz step alone can flip them: research 391 s16.10).
 * THE BRANCH: before the cure, crouched the same and standing one stop on the ramp's foot (the search's zero, its point
 * under the flat with no rise), no landing, the body held there by the kept anchor up the ramp. The cure (LATER 2725,
 * SLIDE-TURN-PLANT; research 391 s16.11): the search rides the plant's rise; the walk takes the plant's step with its y;
 * the landing frame takes it too; after a landing the turn pushes a NEW Step, its phase the base's as SLIDE4-PC1 logs it
 * (`STEP_PUSH_AFTER_LANDING_READING`). Measured 2026-12-16: the start 0.19 from the capture's; 50.86 on to the flat, Jump
 * land, +5.99; 44.23, Jump land, +3.31; 33.17, +4.76; 39.81, no pull-back; 2.21: 5 stops, the last at f58: the length
 * HELD (it.fails below).
 */
const T2_F1 = [1030.542, 35.207, 400.713] as const;
/** SLIDE4-PC1 t2's feet after f1, the DOWN case (t1 within 0.02). */
const SLIDE4_DOWN_F1 = [1033.733, 27.125, 404.933] as const;
/** The first frame of gain, t2 f16 and t1 f29: their midpoint (each 0.08 from it). */
const SLIDE3_SLIDE_START = [1029.18, 34.44, 401.035] as const;
const SLIDE3_ARRIVAL = { t1: 50.92, t2: 53.13, frameGain: 4.43 } as const;
const SLIDE3_RISE = { first: { t1: 6.34, t2: 5.49, floor: 5 }, second: { t1: 3.96, t2: 3.46 } } as const;
const spread = (r: { t1: number; t2: number }): [number, number] => {
  const lo = Math.min(r.t1, r.t2), hi = Math.max(r.t1, r.t2), w = hi - lo;
  return [lo - w, hi + w];
};
/** The tick that ends capture frame `f` in a run from the state after f1 (`runRecord`'s f0 = 1). */
const tickOfFrame = (f: number): number => 2 * (f - 1) - 1;
let standingRun: Promise<Row[]> | null = null;
const standing = (): Promise<Row[]> => (standingRun ??= withSteps(() => runRecord(T2_F1, 1, 300, 'stand')));

describe.skipIf(!HAVE_MP8 || !HAVE_PACK)(`SLIDE3-PC1: the TURNING slide (PC 1, r0004, 2026-12-16)${HAVE_MP8 ? '' : ' (SOCOM_DISC absent -- skipped)'}`, () => {
  it('turning, CROUCHED: one stop in the 11th frame of gain, nothing pushed, the turn\'s drift ending within 0.25 of the capture\'s (1031.87, 24.64, 408.28) at its f76', async () => {
    // Turned RIGHT on the record's facing (*was* `runAt`, a left turn); the branch's frame n is the capture's f(n + 2).
    const rows = await withSteps(() => runRecord(PRIMARY, 2, 150, 'crouch'));
    const stops = stopsOf(rows);
    expect(stops.length, 'one stop').toBe(1);
    expect(Math.floor(((stops[0]!.tick) * TICK + 1e-9) / GAME_FRAME_DT)).toBe(10);
    expect(rows.some((r) => r.landed), 'no landing action').toBe(false);
    // f76 is the branch's frame 74, its tick 149 (the bound the 14th's crouched turning case holds; measured 0.006).
    expect(dist(rows[149]!, [1031.87, 24.64, 408.28])).toBeLessThan(0.25);
  }, 120_000);

  it('turning, STANDING, from the record\'s state after f1: the turn step walks the body on to the 0.435 face and the slide starts within 0.3 of the capture\'s start; through that slide the body stays ON the ramp', async () => {
    const rows = await standing();
    const s0 = rows.findIndex((r) => r.sp > 0);
    expect(s0, 'the slide starts').toBeGreaterThan(0);
    expect(dist(rows[s0]!, SLIDE3_SLIDE_START), 'where the capture\'s first frame of gain is').toBeLessThan(0.3);
    // Every slide tick before the body reaches walkable ground: the feet on the floor under them, that floor steep. NOT the
    // pin of trap (a) (a rise fed into the slide's move): the move's floor snap puts the feet back on the ramp whatever
    // the y asked, so this stays green under that mutant (the review of 9e398e541c, L1). The direct pin is `turnSlide`'s
    // part (1) pair: the slide's path with a lifted plant equal tick for tick to the same slide with no plant.
    let n = 0;
    for (let i = s0; i < rows.length && rows[i]!.sp > 0 && !(rows[i]!.ny > WALKABLE_NY); i++, n++) {
      expect(Math.abs(rows[i]!.y - rows[i]!.fy), `tick ${i}: the feet on the ramp`).toBeLessThan(0.05);
    }
    expect(n, 'slide ticks on the ramp').toBeGreaterThan(10);
  }, 120_000);

  it('turning, STANDING: the first arrival keeps its speed on to the flat (t2 53.13, t1 50.92); within the next frame the zero, Jump land, and the feet drawn back up the ramp 5 u or more (t2 +5.49, t1 +6.34)', async () => {
    const rows = await standing();
    const s0 = rows.findIndex((r) => r.sp > 0);
    const a = rows.findIndex((r, i) => i > s0 && r.ny > WALKABLE_NY);       // the first slide's first tick on the flat
    expect(a, 'the first slide reaches the flat').toBeGreaterThan(s0);
    expect(rows[a]!.sp, 'the speed kept on to the flat').toBeGreaterThan(SLIDE3_ARRIVAL.t1 - SLIDE3_ARRIVAL.frameGain);
    expect(rows[a]!.sp).toBeLessThan(SLIDE3_ARRIVAL.t2 + SLIDE3_ARRIVAL.frameGain);
    const s = rows.findIndex((r, i) => i > a && r.sp === 0);
    expect(s - a, 'the zero within the next frame').toBeLessThanOrEqual(2);
    expect(rows.slice(a + 1, s + 1).some((r) => r.landed && r.clip === 'land'), 'Jump land on the zero').toBe(true);
    const rise = Math.max(...rows.slice(s, s + 4).map((r) => r.y)) - rows[a]!.y;
    expect(rise, 'the feet drawn back up the ramp').toBeGreaterThanOrEqual(SLIDE3_RISE.first.floor);
    expect(rise).toBeLessThanOrEqual(spread(SLIDE3_RISE.first)[1]);
  }, 120_000);

  it('turning, STANDING: the second stop as the trials\' (44.27 in both: Jump land, drawn back t2 +3.46, t1 +3.96); every stop reached over 40 lands, none at 40 or under; no slide after the last', async () => {
    const rows = await standing();
    const stops = stopsOf(rows);
    expect(stops.length, 'two stops at least').toBeGreaterThanOrEqual(2);
    const [lo, hi] = spread(SLIDE3_RISE.second);
    expect(stops[1]!.back, 'the second stop\'s rise').toBeGreaterThanOrEqual(lo);
    expect(stops[1]!.back).toBeLessThanOrEqual(hi);
    expect(stops[0]!.landing, 'the first stop (t1 50.92, t2 53.13) lands').toBe('land');
    expect(stops[1]!.landing, 'the second (44.27 in both) lands').toBe('land');
    for (const st of stops) {
      const arrival = rows[st.tick - 1]!.sp;
      expect(st.landing, `the stop reached at ${arrival.toFixed(2)}`).toBe(arrival > 40 ? 'land' : null);
    }
    const last = stops[stops.length - 1]!.tick;
    expect(rows.slice(last).every((r) => r.sp === 0), 'no slide after the last stop').toBe(true);
  }, 120_000);

  /**
   * HELD (LATER 2725): the cycle's LENGTH, against both records' UP trials -- SLIDE3-PC1 t1 9 stops (the last at f111),
   * t2 8 (f89), SLIDE4-PC1 t3 11 (f105; its two landings, SLIDE3's three: the third landing is not pinned, the records
   * differ). A stop: the slide speed falling to 0 (`stopsOf`; SLIDE4's "zero-stops", the same count). Pinned to the
   * three trials' own range [8, 11] (the two-trial widening rule would reach 5, the branch's own count, and hold
   * nothing). The branch under the transcribed rule (`STEP_PUSH_AFTER_LANDING_READING`): 5 stops, the last at f58 --
   * 50.86 and 44.23 land and draw back +5.99 and +3.31 as the trials' (passing above), then 33.17 drawn back +4.76, then
   * 39.81 with no pull-back and a 2.21 tail; the records' third to seventh stops each draw back 2.5 u or more. (*Was*,
   * under the retired placeholder: 4 stops, the fourth a 41.84 landing drawn back -0.40.)
   */
  it.fails('turning, STANDING: the cycle\'s length -- 8 to 11 stops (SLIDE3 t1 9, t2 8; SLIDE4 t3 11), the last by f121', async () => {
    const rows = await standing();
    const stops = stopsOf(rows);
    expect(stops.length, 'stops (the UP trials 9, 8 and 11)').toBeGreaterThanOrEqual(8);
    expect(stops.length).toBeLessThanOrEqual(11);
    expect(stops[stops.length - 1]!.tick, 'the last stop by f121').toBeLessThanOrEqual(tickOfFrame(121));
  }, 120_000);

  /**
   * THE DOWN CASE (SLIDE4-PC1 t1 and t2; research 391 s16.11): the rig's first-frame turn step drops the feet DOWN the
   * ramp to (1033.73, 27.12, 404.93) -- the cycle above is the UP case (SLIDE3 t1 and t2, SLIDE4 t3), where it lifts them --
   * and the slide reaches the flat and stops with NO landing: 3 stops (t1 26.56, 12.73, 21.22; t2 26.33, 22.14, 8.85),
   * the first drawn back +1.75 / +1.64, none over 2 u. From that reached state the branch: the first stop 26.36 drawn back
   * +1.50, then 19.90, 6.63 and 2.21 -- no landing, every pull-back under 2 u; 4 stops to the records' 3 (not pinned).
   * The 2 u bound is SLIDE4 t1 and t2's, not the DOWN case's: SLIDE3 t3 began with the same first-frame step ((+1.54,
   * -4.97, +2.59)) and played out differently (6 stops: a 4.43 stop at f10, then a 29.70 arrival; pull-backs up to +2.68).
   */
  it('turning, STANDING, the DOWN case (SLIDE4 t1, t2): no landing; the first stop within a frame\'s gain of 26.33-26.56; every pull-back under 2 u (SLIDE4\'s bound; SLIDE3 t3 drew back up to +2.68)', async () => {
    const rows = await withSteps(() => runRecord(SLIDE4_DOWN_F1, 1, 300, 'stand'));
    const stops = stopsOf(rows);
    expect(stops.length, 'a stop').toBeGreaterThanOrEqual(1);
    expect(rows.some((r) => r.landed), 'no landing').toBe(false);
    const first = rows[stops[0]!.tick - 1]!.sp;
    expect(first).toBeGreaterThan(26.33 - SLIDE3_ARRIVAL.frameGain);
    expect(first).toBeLessThan(26.56 + SLIDE3_ARRIVAL.frameGain);
    for (const st of stops) expect(st.back, `the stop at tick ${st.tick}: drawn back under 2 u`).toBeLessThan(2);
  }, 120_000);

  it('turning, STANDING: page and room do not part across the cycle -- a MoverSim rebuilt in the first slide and again after the first stop gives the same rows', async () => {
    const page = await standing();
    const room = await withSteps(() => runRecord(T2_F1, 1, 300, 'stand', [40, 110]));
    expect(room).toEqual(page);
  }, 120_000);

  it('turning, STANDING: the page\'s own path -- a second Walker driven by `Walker.advance`, its commands laid by `MoverSim.prepare` as the page\'s walk lays them -- gives the room\'s rows tick for tick', async () => {
    // The review of 9e398e541c, L4: the room's walker takes `MoverSim.apply` (`walker.tick`); the page's walk loop runs
    // `Walker.advance` with a per-tick `beforeTick` laying the command (`walk.ts`). Two Walkers, one each way.
    const room = await standing();
    const page = await withSteps(() => runRecord(T2_F1, 1, 300, 'stand', [], 'advance'));
    expect(page).toEqual(room);
  }, 120_000);
});

/**
 * FAST-B (SLIDE4-PC1, 2026-12-16, under the corrected set-up -- the anchors written, the write on a frame's first vsync,
 * RRight held; x3, identical): the first frame's step (-2.85, -3.29, -0.02), a peak of 54.04, 3 stops, NO Slide (0xb3)
 * and NO landing; the stack only ever 0x10 over 0x1. SLIDE-PC1's FAST-B (2026-12-15, the anchors left unwritten) had
 * Slide on top at f16 and a peak of 62.3: the stale anchors' doing. RETIRED, by that record: the case 'FAST-B g3044
 * turning, standing, the part that agrees' (the 62.3 peak with Slide), the it.fails 'FAST-B g3044 turning, standing: the
 * stop at f17 ..., the pop at f18, drawn back about 7.3 u up at f19' (no Slide, no pop under the corrected set-up), and
 * the it.fails 'FAST-A g3387 turning, standing: peak 55.51 ...' (FAST-A was taken under the same old set-up and not
 * again: its numbers are the stale anchors' as FAST-A idle's were). So NO capture now shows a turning slide that pushes
 * `Slide` (`FOOT_PLANT_SLIDE_READING`'s case; LATER 2725 (b)).
 *
 * Not pinned: the branch from SLIDE4 FAST-B's state after f1 (1094.30, 58.15, 313.00) peaks 57.24 and LANDS where the
 * record's first stop (54.04) does not -- the record's Step played in the right foot's window from the write (0.505) to
 * f14 (0.890), so its plant kept the RIG's right anchor, written at the write point 13 u up the slope, through the slide;
 * the branch starts with no anchor. A start that seeds the plant's reached phase and anchors would be needed to compare
 * it.
 */
const FAST_B = [1097.15, 61.44, 313.02] as const;
/** g/4, the speed over which the slide pushes `Slide` (D4:L455797: the gravity 235 x 0.25). */
const JUMP_G_QUARTER = 58.75;

describe.skipIf(!HAVE_MP8 || !HAVE_PACK)(`FAST-B: the rise's gate, the branch's own control${HAVE_MP8 ? '' : ' (SOCOM_DISC absent -- skipped)'}`, () => {
  it('FAST-B from its write point, turning RIGHT, standing -- the branch\'s CONTROL for the rise\'s gate (no capture behind it): Slide pushed over g/4, and the first stop the floor search\'s zero (no landing)', async () => {
    // r0004's plant runs only under a looped play on top (D4:L455524-455531); once `Slide` (a one-shot) is pushed over g/4
    // (D4:L455797-455801) it stays on top until the exit pops it (D4:L455693-455698), so no plant writes the vector's y
    // and the search's zero fires on the ramp's foot as an idle body's does. A cure that let the plant's rise reach the
    // search under `Slide` would carry this body on to the flat at over 58.75 and land it. Placed at the write point with no
    // first-frame step, the branch's body reaches over g/4 here; no capture now shows the original doing so (above).
    const rows = await withSteps(() => runRecord(FAST_B, 1, 60, 'stand'));
    const stop = stopTick(rows);
    expect(stop, 'a stop').toBeGreaterThan(0);
    expect(rows[stop - 1]!.sp, 'reached over g/4').toBeGreaterThan(JUMP_G_QUARTER);
    expect(rows[stop - 1]!.slideClip, 'Slide on at the arrival').toBe(true);
    expect(rows.slice(stop, stop + 4).some((r) => r.landed), 'no landing: the search\'s zero, not the exit\'s').toBe(false);
  }, 120_000);

  it.todo('FAST-A again under the corrected set-up; FAST-B from its state after f1 with the plant\'s reached phase and anchors seeded');
});
