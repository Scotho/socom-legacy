import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { GAME_FRAME_DT, type WeaponRecord, type WeaponStanceName } from '@s2u/scene';
import { Accuracy, type AccuracyInput } from '../src/accuracy';

/**
 * The two terms of the reticle's movement target that `rifleRangeS.capture.test.ts` left unproven (research 84 s3's
 * "not proven" list) -- the TURN term and the AIRBORNE term -- the port's `Accuracy` target (`FUN_005c2670`'s clamp of
 * `movementSize`) scored row by row against the rows of two captures that hold them (measured: PCSX2 PC runs of r0004,
 * OFFLINE, a LAN game alone on MP5; blind to the port). Capture-scored; SEAT-CAPTESTS (the main controller, 2026-11-29).
 * The records are EXTERNAL, never in git:
 * - RIFLE-RANGE-F-r0004 (zip sha256 c98225d7...57cc; S2U_RIFLE_RANGE_F_RECORD): its rows with a non-zero turn rate
 *   `vel_r` (A+0x44..+0x4c; only its yaw component moves: the turn);
 * - RIFLE-RANGE-T-r0004 (zip sha256 7433bc8e...20dd; S2U_RIFLE_RANGE_T_RECORD): its rows with the airborne bit set
 *   (A+0x105e bit 0x20; the walking and running jumps), with the carried vector `carried_vel` (A+0x1354..+0x135c).
 * Without one, its half SKIPS, and a skip is not a pass.
 *
 * What is scored, each its own test:
 * 1. the turn: on every F row whose `vel_r` is not zero (no pitch, on the ground), the goal `ret_goal` (A+0xe4c) is the
 *    port's target with the yaw rate `vel_r`'s y, within f32. PROVEN at TWO yaw rates only (the fresh review's F2): the
 *    36 unclamped rows are all at 0.1783 or 0.3566 rad/s, the M4A1 only, the body still (|v| 0) -- the coefficient `TURN_FACTOR` and the
 *    square there. Above about 0.36 rad/s the rows sit at the clamp: consistent only. The turn BESIDE a move term is not
 *    measured (no unclamped row moves while it turns);
 * 2. the air: on every T row with the airborne bit, the goal is the port's target with `airborne` set, the body velocity
 *    the word A+0x2c (`vel_m`) and the carried vector `carried_vel`, within f32. A READING WITH A CONSISTENT CAPTURE,
 *    NOT PROVEN (the fresh review's F1): on all 131 rows `carried_vel` equals `vel_w` (A+0x38) and the M4A1's standing
 *    `TargetDilateUponMovementMult` is 1, so "+0x38 and the ordinary move term, no airborne term" fits all 131 too -- T
 *    cannot tell the airborne term from the move term, nor +0x2c from +0x38 as the body word. The 66 unclamped rows are
 *    the WALKING jump's alone; the running jump's 65 sit at the clamp throughout. What T does show: +0x2c reads 0 on
 *    every airborne row while +0x38 still reads the move (test 3) -- the body zeroed at the launch on the walking jump
 *    as on the running one (named to the controller: the port's `airBloomFeed` zeroes the running jump's alone,
 *    `AIR_BODY_VELOCITY_READING`; not tested here). A cell that would discriminate: a flight whose carried vector is not
 *    the body's -- a walk-off fall from a ledge, or a running jump with the stick let go or turned in the air -- or a
 *    weapon row whose move multiplier is not 1 (named to the controller for atlas-maps).
 *
 * NOT scored: the PITCH term (`TURN_FACTOR x pitchRate^2`) -- no row of any rifle-range record has a non-zero pitch
 * rate, so no record here holds it (the capture cell that would is named to the controller).
 */
const F_DIR = process.env.S2U_RIFLE_RANGE_F_RECORD;
const T_DIR = process.env.S2U_RIFLE_RANGE_T_RECORD;
const has = (d: string | undefined): boolean => d !== undefined && existsSync(join(d, 'RECORD.md')) && existsSync(join(d, 'trials'));
const presentF = has(F_DIR), presentT = has(T_DIR);
if (!presentF) console.warn('rifleRangeTurnAir.capture: TURN SKIPPED -- S2U_RIFLE_RANGE_F_RECORD is not set to the record (RIFLE-RANGE-F-r0004)');
if (!presentT) console.warn('rifleRangeTurnAir.capture: AIR SKIPPED -- S2U_RIFLE_RANGE_T_RECORD is not set to the record (RIFLE-RANGE-T-r0004)');

const F32 = 2e-6;
const ROWS: readonly WeaponStanceName[] = ['stand', 'crouch', 'prone'];
const PIN = JSON.parse(readFileSync(join(import.meta.dirname, '../../scene/test/golden/weapon-records.json'), 'utf8')) as { records: Record<string, WeaponRecord> };

type Vec3 = [number, number, number];
interface Row { trial: string; n: number; goal: number; row: WeaponStanceName; posture: WeaponStanceName; velM: Vec3; velW: Vec3; turn: Vec3; pitch: number; air: boolean; carried: Vec3; item: number }

const vec = (s: string): Vec3 => { const v = s.trim().split(/\s+/).map(Number); if (v.length !== 3 || v.some((x) => !Number.isFinite(x))) throw new Error(`vector "${s}"`); return v as Vec3; };

function readRows(dir: string): Row[] {
  return readdirSync(join(dir, 'trials')).filter((f) => f.endsWith('.tsv.gz')).sort().flatMap((f) => {
    const trial = f.replace(/\.tsv\.gz$/, '');
    const lines = gunzipSync(readFileSync(join(dir, 'trials', f))).toString('utf8').split(/\r?\n/).filter((l) => l.length > 0 && !l.startsWith('#'));
    const header = lines[0]!.split('\t');
    const col = (h: string) => { const i = header.indexOf(h); if (i < 0) throw new Error(`${trial}: no column ${h}`); return i; };
    const c = Object.fromEntries(['n', 'ret_goal', 'row_match', 'posture', 'vel_m', 'vel_w', 'vel_r', 'pitch_rate', 'air_bit', 'carried_vel', 'item_id'].map((h) => [h, col(h)])) as Record<string, number>;
    return lines.slice(1).map((l) => l.split('\t')).filter((x) => Number(x[c.n!]) >= -1).map((x) => {
      const row = ROWS[Number(x[c.row_match!])], posture = ROWS[Number(x[c.posture!])];
      if (!row || !posture) throw new Error(`${trial}:${x[c.n!]}: row ${x[c.row_match!]}`);
      return {
        trial, n: Number(x[c.n!]), goal: Number(x[c.ret_goal!]), row, posture, velM: vec(x[c.vel_m!]!), velW: vec(x[c.vel_w!]!), turn: vec(x[c.vel_r!]!),
        pitch: Number(x[c.pitch_rate!]), air: x[c.air_bit!] !== '0' && x[c.air_bit!] !== '', carried: x[c.carried_vel!]!.trim() ? vec(x[c.carried_vel!]!) : [0, 0, 0], item: Number(x[c.item_id!]),
      };
    });
  });
}

const weaponOf = (item: number): WeaponRecord => {
  const w = PIN.records[String(item)];
  if (!w) throw new Error(`item ${item}: not in the pin`);
  return w;
};

/** The port's target for a row: one tick of its inputs (the size seeded at the row's goal: the target ignores it). */
function portGoal(r: Row, input: Partial<AccuracyInput>): number {
  const a = new Accuracy(weaponOf(r.item));
  a.load({ ...a.save(), size: r.goal, target: r.goal });
  a.update(GAME_FRAME_DT, { stance: r.row, rawStance: r.posture, velocity: r.velM, airborne: false, yawRate: 0, pitchRate: 0, zoomState: 0, ...input });
  return a.state().target;
}
const fits = (port: number, goal: number): boolean => Math.abs(port - goal) <= F32 * Math.max(1, Math.abs(goal));
const unclamped = (r: Row): boolean => { const s = weaponOf(r.item).stances[r.row]; return r.goal > s.targetMin && r.goal < s.targetMax; };

describe.skipIf(!presentF)('the turn term against RIFLE-RANGE-F-r0004 (capture-scored; external record)', () => {
  // `present` guards the reads; `as string`, not `!`, so BL-7's collection-time scan (tools/test/skipIfFactories.test.ts) passes.
  const rows = presentF ? readRows(F_DIR as string).filter((r) => r.turn.some((x) => x !== 0)) : [];

  it("every turning row: the goal is the port's target with the yaw rate vel_r.y (TURN_FACTOR x rate^2), within f32", () => {
    expect(rows.length).toBe(276);
    expect(rows.every((r) => r.turn[0] === 0 && r.turn[2] === 0 && r.pitch === 0 && !r.air)).toBe(true);   // the yaw alone
    const wrong = rows.filter((r) => !fits(portGoal(r, { velocity: r.velW, yawRate: r.turn[1] }), r.goal));
    const free = rows.filter(unclamped).length;
    console.log(`rifleRangeTurnAir.capture: turn rows ${rows.length}, unclamped ${free}; yaw rates ${Math.min(...rows.map((r) => Math.abs(r.turn[1]))).toFixed(4)} .. ${Math.max(...rows.map((r) => Math.abs(r.turn[1]))).toFixed(4)} rad/s`);
    expect(free).toBeGreaterThan(20);
    expect(wrong.map((r) => `${r.trial}:${r.n} goal ${r.goal}`)).toEqual([]);
    // What the proof rests on (F2): the unclamped rows' rates and speeds -- two rates, the body still.
    const at = new Set(rows.filter(unclamped).map((r) => `${Math.abs(r.turn[1]).toFixed(4)} |v| ${Math.hypot(...r.velW).toFixed(3)}`));
    expect([...at].sort()).toEqual(['0.1783 |v| 0.000', '0.3566 |v| 0.000']);
  });
});

describe.skipIf(!presentT)('the airborne term against RIFLE-RANGE-T-r0004 (capture-scored; external record)', () => {
  const rows = presentT ? readRows(T_DIR as string).filter((r) => r.air) : [];

  it("every airborne row is CONSISTENT with the port's target in the air (+0x2c and the carried vector) -- a reading, not proven", () => {
    expect(rows.length).toBe(131);
    const wrong = rows.filter((r) => !fits(portGoal(r, { velocity: r.velM, airborne: true, carried: r.carried }), r.goal));
    const free = rows.filter(unclamped);
    console.log(`rifleRangeTurnAir.capture: airborne rows ${rows.length}, unclamped ${free.length} (cells ${[...new Set(free.map((r) => r.trial.replace(/-\d$/, '')))].join(', ')})`);
    expect(free.length).toBeGreaterThan(50);
    expect(free.every((r) => /-T1walk-/.test(r.trial))).toBe(true);           // the running jump sits at the clamp
    expect(wrong.map((r) => `${r.trial}:${r.n} goal ${r.goal}`)).toEqual([]);
    // Why it is not proven (F1): the carried vector IS +0x38 on every row, and the row's move multiplier is 1, so the
    // ground's model -- +0x38 and the move term, no airborne term -- fits every row as well.
    expect(rows.filter((r) => r.carried.every((x, i) => Math.abs(x - r.velW[i]!) < 1e-4)).length).toBe(rows.length);
    expect(rows.filter((r) => fits(portGoal(r, { velocity: r.velW }), r.goal)).length).toBe(rows.length);
  });

  it('the body word +0x2c reads 0 on every airborne row, where +0x38 still reads the move (the body zeroed at the launch)', () => {
    const zeroed = rows.filter((r) => r.velM.every((x) => x === 0) && r.velW.some((x) => x !== 0));
    console.log(`rifleRangeTurnAir.capture: airborne rows with +0x2c zero and +0x38 not: ${zeroed.length} of ${rows.length}`);
    expect(zeroed.length).toBe(rows.length);
  });
});
