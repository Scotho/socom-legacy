// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GAME_FRAME_DT, type Grid } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { cameraPass, isPeekCameraSurface, lookHeight, newPassState, type Vec3 } from '../src/cameraRig';
import { groundGrid, isCameraClassSurface } from '../src/mover';
import { PlayerCamera } from '../src/playerCamera';
import { simMapFromBytes } from '../src/simMap';
import { LEAN_WALL_TRIALS, type LeanWallRow } from './cameraPassCaptureLeanWall.data';

/**
 * C110 (research 90 §10.4-§10.6): the camera against the ORIGINAL at the sweep's four leaned poses on Crossroads (S02, S05,
 * S06, S07), from CAM-LEAN-WALL-PC1 (2026-12-16; r0004 on the online pair, one machine, unscored by the harness; the
 * record private, its decoded rows in `./cameraPassCaptureLeanWall.data`): the camera object's goal eye (+0x2c), target
 * (+0x38) and placed eye (+0xd8) each game frame, with the actor's feet, yaw, input pitch and +0x174.
 *
 * What it holds, at its level (PROCESS, "Confidence"): a memory trace of the original compared value for value within a
 * stated tolerance -- PROVEN, pending review, for these eleven trials only:
 * - THE PASS (`cameraPass`, `FUN_0029bf70`; r0004 `FUN_0029d470`), fed the trace's own target and goal eye each game
 *   frame, gives the trace's placed eye within `PASS_TOLERANCE` on every frame of S05 (3 trials), S06 (2) and S07 (3).
 *   At S02 (3) it does too until the 1.5 s hold runs out, and from there one game frame EARLY: `HOLD_FRAME_TIME`, below.
 * - THE WHOLE CAMERA (`PlayerCamera`: `FUN_0029a950`'s target and goal, `FUN_00296f10`, the pass, the view from the placed
 *   eye at the target), driven by the trace's REACHED feet, yaw and pitch, with the root's height and the peek taken
 *   from the trace (the height from the target's own, `lookHeight` inverted; the peek the one whose target lies across
 *   the body where the trace's does): the placed eye within `CAMERA_TOLERANCE` at each trial's end (S02 within the
 *   hold's one frame) and the drawn line within `LINE_TOLERANCE_DEG`. Its target check is largely true by construction (the
 *   root and the peek are solved back from the trace's own target): the placed eye and the line carry the weight.
 * What it does NOT hold: the port's own lean. At the sweep's placing the port stood S02 and S05 on one spot, its root at
 * the stance's and its peek at 0.99 in 0.75 s; the original's lean moved the actor 1.1-2.6 u, held the root lower and
 * ramped the peek slower (LEAN-POSE, research 90 §10.6). So a still of the port at a sweep's leaned pose is not the
 * original's picture at that spot, and the sweep's leaned poses are no parity evidence until the lean's pose is built.
 */
const MP72 = fixture('RUN/MP72.ZDB');

/** Units: the log's four decimals, and the original's float32 arithmetic against the port's float64 over ~80 frames. */
const PASS_TOLERANCE = 0.005;
/** Units: the root and the peek solved back from a four-decimal target, at each trial's end. */
const CAMERA_TOLERANCE = 0.05;
/** Degrees: the drawn line, the placed eye to the target. */
const LINE_TOLERANCE_DEG = 0.1;
/**
 * HOLD_FRAME_TIME (a named difference; research 90 §10.6; a LATER row to come, not changed here): the pass's hold (`CAM_HOLD`, 1.5 s,
 * set on a hit, `cam+0x4c`) runs out on the 45th game frame in the port, whose camera ticks by `GAME_FRAME_DT` (525 /
 * 15734 s), and on the 46th in the trace -- what a 1/30 s decrement in float32 gives (1.5 - 45 x 1/30 stays positive);
 * so at S02, the one trial whose hold runs out inside the record, the port's let-out starts one game frame early (0.55 u
 * at worst, 0.29 at the end). The frame time the original hands `FUN_0029bf70` is unread. After the hold the shifted
 * let-out is checked at 10 x `PASS_TOLERANCE` and on the distance to the target only.
 */
const HOLD_FRAME_TIME = 1;

const dist = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
const feet = (r: LeanWallRow): Vec3 => [r[0], r[1], r[2]];
const eye = (r: LeanWallRow): Vec3 => [r[6], r[7], r[8]];
const tgt = (r: LeanWallRow): Vec3 => [r[9], r[10], r[11]];
const plc = (r: LeanWallRow): Vec3 => [r[12], r[13], r[14]];
const accept = (r: LeanWallRow) => (r[5] === 3 ? isPeekCameraSurface : isCameraClassSurface);
/** The line from `a` to `b` as (yaw, pitch), degrees, the port's yaw (0 looks down -z). */
function line(a: readonly number[], b: readonly number[]): [number, number] {
  const d = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], l = Math.hypot(d[0]!, d[1]!, d[2]!);
  return [((Math.atan2(-d[0]! / l, -d[2]! / l) * 180) / Math.PI + 360) % 360, (Math.asin(d[1]! / l) * 180) / Math.PI];
}
const turn = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);
/** A point in the actor's frame: x across (right positive), y up, z back. */
function local(r: LeanWallRow, p: readonly number[]): Vec3 {
  const y = (r[3] * Math.PI) / 180, c = Math.cos(y), s = Math.sin(y), dx = p[0]! - r[0], dz = p[2]! - r[2];
  return [dx * c - dz * s, p[1]! - r[1], dx * s + dz * c];
}
/** `lookHeight` inverted: the root whose look target stands `h` over the feet. */
function rootOf(h: number): number {
  if (h - 10 >= 5.6) return h - 10;
  let lo = 0.01, hi = 5.6;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (lookHeight(m) < h) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
/** The peek whose target lies across the body where the trace's does (the port's own target, no world). */
function peekOf(r: LeanWallRow, root: number): number {
  const across = local(r, tgt(r))[0];
  const at = (peek: number): number => { const c = new PlayerCamera(null); c.peek = peek; c.tick(feet(r), r[3], r[4], root, GAME_FRAME_DT, true); return local(r, c.view(1).aim.target)[0]; };
  let lo = -1.2, hi = 1.2;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (at(m) < across) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

describe.skipIf(!MP72)(`C110: the camera against CAM-LEAN-WALL-PC1 at the four leaned poses${MP72 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const grid = (): Grid => groundGrid(simMapFromBytes(MP72!, 'RUN/MP72.ZDB').ground!);

  it('carries the eleven trials the record holds (S06 t3 missing), each from the frame before its write', () => {
    expect(LEAN_WALL_TRIALS.map((t) => `${t.pose}-t${t.trial}`)).toEqual(['S02-t1', 'S02-t2', 'S02-t3', 'S05-t1', 'S05-t2', 'S05-t3', 'S06-t1', 'S06-t2', 'S07-t1', 'S07-t2', 'S07-t3']);
  });

  for (const trial of LEAN_WALL_TRIALS) {
    const name = `${trial.pose}-t${trial.trial}`;
    it(`${name}: the pass on the trace's own target and goal eye gives the trace's placed eye every game frame`, () => {
      const g = grid(), rows = trial.rows, state = newPassState();
      state.dist = dist(plc(rows[0]!), tgt(rows[0]!));            // the frame before the write: the distance it left
      state.hold = 0;
      const port: Vec3[] = [];
      for (const r of rows.slice(1)) port.push(cameraPass(g, tgt(r), eye(r), state, GAME_FRAME_DT, accept(r)));
      const off = port.map((p, i) => dist(p, plc(rows[i + 1]!)));
      const first = off.findIndex((e) => e > PASS_TOLERANCE);
      if (trial.pose !== 'S02') {
        expect(Math.max(...off), name).toBeLessThanOrEqual(PASS_TOLERANCE);
        return;
      }
      // HOLD_FRAME_TIME: up to the hold's end the same; from it, the port one game frame early -- its frame i the trace's i + 1.
      expect(first, `${name}: the frames agree until the hold runs out`).toBeGreaterThan(50);
      const early = port.slice(first, -HOLD_FRAME_TIME).map((p, i) => Math.abs(dist(p, tgt(rows[first + i + 1]!)) - dist(plc(rows[first + i + 1 + HOLD_FRAME_TIME]!), tgt(rows[first + i + 1 + HOLD_FRAME_TIME]!))));
      expect(Math.max(...early), `${name}: the let-out one game frame early`).toBeLessThanOrEqual(PASS_TOLERANCE * 10);
      expect(Math.max(...off), `${name}: at worst`).toBeLessThan(0.6);
      expect(off.at(-1)!, `${name}: at the end`).toBeLessThan(0.3);
    });

    it(`${name}: the whole camera at the trace's reached feet, yaw and pitch places the trace's eye and draws its line`, () => {
      // From the frame after the write: the frame before is the last pose's, and the write's own frame logs the last pose's
      // target (the camera runs before the write lands); a fresh camera, as a placing makes one.
      const g = grid(), rows = trial.rows.slice(2);
      const cam = new PlayerCamera(g);
      let last: { eye: Vec3; target: Vec3 } | null = null;
      for (const r of rows) {
        const root = rootOf(local(r, tgt(r))[1]);
        cam.peek = r[5] === 3 ? peekOf(r, root) : 0;
        cam.tick(feet(r), r[3], r[4], root, GAME_FRAME_DT, true);
        const v = cam.view(1);
        last = { eye: v.eye as Vec3, target: v.target as Vec3 };
      }
      const end = rows.at(-1)!;
      const tol = trial.pose === 'S02' ? 0.3 : CAMERA_TOLERANCE;
      expect(dist(last!.eye, plc(end)), `${name}: the placed eye`).toBeLessThanOrEqual(tol);
      expect(dist(last!.target, tgt(end)), `${name}: the target`).toBeLessThanOrEqual(CAMERA_TOLERANCE);
      const [py, pp] = line(last!.eye, last!.target), [oy, op] = line(plc(end), tgt(end));
      expect(turn(py, oy), `${name}: the drawn line's yaw`).toBeLessThanOrEqual(LINE_TOLERANCE_DEG);
      expect(Math.abs(pp - op), `${name}: the drawn line's pitch`).toBeLessThanOrEqual(LINE_TOLERANCE_DEG);
    });
  }
});
