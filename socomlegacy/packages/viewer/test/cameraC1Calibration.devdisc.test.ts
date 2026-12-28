// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { segmentHit, type Grid, type WorldPoly } from '@s2u/scene';
import { groundGrid, isCameraClassSurface, STANCE } from '../src/mover';
import { GAME_ASPECT, INIT_AIM_PITCH, nearRectCorners, PlayerCamera, type Vec3 } from '../src/playerCamera';
import { simMapFromBytes } from '../src/simMap';

/**
 * CAMERA C1's step 4, its calibration (a MEASUREMENT, test only): the see-through predicate of `cameraC1Sweep.devdisc
 * .test.ts` -- a near-rectangle corner past the first camera face toward it, the removed near clearance's own test --
 * evaluated on the ORIGINAL's camera, frame by frame, from CAM-SEETHROUGH-r0004 (a capture of r0004 on PCSX2, MP72,
 * unreviewed, not harness-scored: per-frame reads of the camera's eye `+0xd8` and target `+0x38`, the feet and the look
 * quaternion; its reading.md says no frame examined shows through). Where the predicate fires on a frame the original
 * drew without a see-through, the predicate over-counts the picture (or the port's hull differs there): that bounds
 * what the sweep's count means. Also printed: the port's pass eye at the captured feet and facing (rest pitch assumed)
 * against the captured eye.
 *
 * Opt-in: SOCOM_DISC and S2U_CAM_SEETHROUGH_DIR (the record's `logs` folder on the hub); skipped otherwise (a skip is
 * not a pass). The record is not in git.
 */
const DISC = process.env.SOCOM_DISC;
const LOGS = process.env.S2U_CAM_SEETHROUGH_DIR;
const ON = !!DISC && !!LOGS && existsSync(resolve(LOGS, 'W2-west-strafe-sweep-back.tsv'));
const RUNS = ['W1-west-sweep', 'W2-west-strafe-sweep-back', 'N2-north-strafe-sweep', 'T1-west-turn', 'P1-post-sweep', 'CAL-open-strafe-away'];
const TYPE_ONE_CLEAR = 2.75;

const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const len = (a: readonly number[]): number => Math.hypot(a[0]!, a[1]!, a[2]!);
const vec = (s: string): Vec3 => s.split(',').map(Number) as Vec3;

function nearDepth(grid: Grid, eye: Vec3, target: Vec3, aspect: number, accept: (p: WorldPoly) => boolean): { depth: number; face: string } {
  let depth = 0, face = '';
  for (const corner of nearRectCorners(eye, target, aspect) ?? []) {
    const h = segmentHit(grid, eye, corner, accept);
    if (!h || h.t <= 0.001 || (h.poly.cameratype === 1 && len(sub(h.point, target)) <= TYPE_ONE_CLEAR)) continue;
    const sign = dot(sub(eye, h.point), h.normal) >= 0 ? 1 : -1;
    const pen = dot(sub(corner, h.point), h.normal) * sign;
    if (pen < 0 && -pen > depth) { depth = -pen; face = h.poly.path; }
  }
  return { depth, face };
}

describe.skipIf(!ON)('CAMERA C1 step 4 calibration: the see-through predicate on the original\'s own camera (CAM-SEETHROUGH-r0004)', () => {
  it('prints, per captured run, the frames whose near rectangle meets a face at the game\'s frame and 16:9, and the port\'s eye against the original\'s', { timeout: 120_000 }, () => {
    const sim = simMapFromBytes(new Uint8Array(readFileSync(resolve(DISC!, 'RUN/MP72.ZDB'))), 'RUN/MP72.ZDB');
    const grid = groundGrid(sim.ground!);
    const lines: string[] = [];
    let frames = 0;
    for (const run of RUNS) {
      const file = resolve(LOGS!, `${run}.tsv`);
      if (!existsSync(file)) { lines.push(`${run}: absent`); continue; }
      const rows = readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
      const head = rows.shift()!.split('\t');
      const col = (name: string): number => head.indexOf(name);
      const [iT, iE, iF, iQ, iP] = [col('cam38'), col('eye_d8'), col('feet'), col('quat50'), col('posture174')];
      let n = 0, metGame = 0, met16 = 0, worst = 0, worstFace = '', eyeOff = 0, eyeOffMax = 0;
      for (const r of rows) {
        const c = r.split('\t');
        if (c.length < head.length) continue;
        const target = vec(c[iT]!), eye = vec(c[iE]!), feet = vec(c[iF]!), q = c[iQ]!.split(',').map(Number);
        if (![...target, ...eye, ...feet].every(Number.isFinite)) continue;
        n++;
        const g = nearDepth(grid, eye, target, GAME_ASPECT, isCameraClassSurface);
        const w = nearDepth(grid, eye, target, 16 / 9, isCameraClassSurface);
        if (g.depth > 0) metGame++;
        if (w.depth > 0) met16++;
        if (g.depth > worst) { worst = g.depth; worstFace = g.face; }
        // the port's pass eye at the captured feet and facing (the look quaternion's yaw), standing, at the rest pitch
        const yaw = (2 * Math.atan2(q[1]!, q[3]!) * 180) / Math.PI;
        const cam = new PlayerCamera(grid);
        const root = Number(c[iP]) === 0 ? STANCE.stand.rootY : STANCE.crouch.rootY;
        for (let i = 0; i < 3; i++) cam.tick(feet, yaw, INIT_AIM_PITCH, root);
        const off = len(sub(cam.view(1).aim.eye, eye));
        eyeOff += off; eyeOffMax = Math.max(eyeOffMax, off);
      }
      frames += n;
      lines.push(`${run}: ${n} frames; the original's near rectangle meets a face at the game's frame in ${metGame}, at 16:9 in ${met16};`
        + ` worst ${worst.toFixed(2)} u (${worstFace || '-'}); the port's pass eye off the original's by ${(eyeOff / Math.max(1, n)).toFixed(2)} u mean, ${eyeOffMax.toFixed(2)} max`);
    }
    console.log(`C1-CALIBRATION\n${lines.join('\n')}`);
    expect(frames).toBeGreaterThan(0);
  });
});
