import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { GAME_FRAME_DT, type WeaponRecord, type WeaponStanceName } from '@s2u/scene';
import { Accuracy, type AccuracyInput } from '../src/accuracy';

/**
 * The reticle's size by stance -- at rest, after one round, through a 2 s move and its stop, through a stance clip --
 * the port's `Accuracy` (the kit tick `FUN_005c2670` and the round's step `FUN_005c3360`) scored row by row against the
 * capture RIFLE-RANGE-S-r0004 (measured: a PCSX2 PC run of r0004, OFFLINE, a LAN game alone on MP5; the M4A1, the M4A1
 * SD and the AK-47 in hand, unscoped, fire mode 3; 126 cell trials; blind to the port). Capture-scored; a product-track
 * test (SEAT-CAPTESTS, the main controller's order of 2026-11-29). The record is EXTERNAL, never in git or
 * test-fixtures: set S2U_RIFLE_RANGE_S_RECORD to the unzipped record's folder (the one holding RECORD.md and trials/;
 * zip sha256 b5da8a15...5571). Without it this file SKIPS, and a skip is not a pass.
 *
 * What is read: each cell trial's `trials/<name>.tsv.gz` (every row the logger took, one per value of the game's frame
 * counter), from the assertion row n = -1 on. The words: the size `ret_size` (A+0xe2c) and its goal `ret_goal` (A+0xe4c),
 * the row's limits `ret_max` / `ret_min`, the stance row the tick read `row_match` (0 stand, 1 crouch, 2 prone; a crouch
 * run reads the standing row, as `AccuracyInput.stance` says), the posture, the body velocity `vel_w`, the turn and pitch
 * rates `vel_r` / `pitch_rate`, the airborne bit, and the round count `shots_fired` / `pull_count`. The port's records are
 * the pinned disc records (`scene/test/golden/weapon-records.json`), the ones the page and the room run.
 *
 * What is scored (each a separate test, so a mutation names the one it reds):
 * 1. the limits: every row's `ret_max` / `ret_min` are the pinned record's `TargetMax` / `TargetMin` of the row in use;
 * 2. the goal: on every row with no turn, no pitch and on the ground, `ret_goal` is the port's target (`Accuracy.tick`'s
 *    clamp of `movementSize`) from that row's `vel_w`, within F32 (relative). `vel_w` is the word the goal follows: on the
 *    1298 rows where the candidates differ it fits 1297, the same row's `vel_m` (A+0x2c, the word COLUMNS.md names) 1294,
 *    the row before's under 200 -- the logger reads `vel_m` a step after the tick on a few rows. The one row it misses is
 *    named in `GOAL_ODD` and must still miss;
 * 3. the size's step, row to row, with no round: the port's own tick run from the row before's size reaches this row's
 *    within F32 (absolute) by some sequence of at most two updates, each a whole number of H-blanks
 *    (`UPDATE_HBLANKS`; the game's dt is an H-blank count over 15734, research 110) on the row before's or this row's
 *    inputs. ROWS ARE FRAME-COUNTER SAMPLES, NOT UPDATES: most rows hold one update of 525 H-blanks (`GAME_FRAME_DT`),
 *    some none, some two, a few a single field's 262-264. Every row must fit but those named in `STEP_MISS`;
 * 4. the round's step: on each row the round is counted to, the port's tick (none, or one update of `GAME_FRAME_DT`)
 *    and then `Accuracy.round` from the row before's size reaches this row's within F32;
 * 5. the update count: the updates the fits took add up, per trial, to within `UPDATES_SLACK` of the rows' share of the
 *    frame counter's steps (one game frame each) -- so a fit cannot buy a wrong rate with a wrong number of updates.
 *
 * What it proves, for these three records (lifted to proven in research note 84's rows, cited there): the limits by
 * stance; `MOVE_DIVISOR` (65) and `TargetDilateUponMovementMult` for the rows the moves reached unclamped; the rise
 * `TargetDilateMove` a whole step an update; the fall `TargetConstrict` x the update's dt; `GAME_FRAME_DT`; the round's
 * `DilateUponFire` x (1 + the burst scalar) after the tick, the scalar's first-round term (the AK-47's AccBurstCnt_Min 1:
 * 1.5 + 9 x (1 + 0.003 / 14) = 10.50193). What it does NOT prove: the turn and pitch terms (no look input ran), the
 * airborne term, the crouch row's move multiplier where no row reached it unclamped (printed per row below).
 *
 * The short updates (a single field, 262-264 H-blanks; 19 steps on the first run) are fitted by the port's own tick at
 * that dt -- its fall x dt, its rise x dt / TICK (MISSION R8) -- with nothing else: no row needs another rule.
 */
const RECORD_DIR = process.env.S2U_RIFLE_RANGE_S_RECORD;
const TRIALS = RECORD_DIR ? join(RECORD_DIR, 'trials') : null;
const present = TRIALS !== null && existsSync(TRIALS) && existsSync(join(RECORD_DIR as string, 'RECORD.md'));
if (!present) console.warn('rifleRangeS.capture: SKIPPED -- S2U_RIFLE_RANGE_S_RECORD is not set to the record (RIFLE-RANGE-S-r0004)');

/** A word's f32 rounding, relative (the logger prints '%.7g'). */
const F32 = 2e-6;
/** The size's step, absolute pixels: a few f32 ulps at 26 px, and the '%.7g' print. */
const STEP_EPS = 2e-5;
/** The H-blanks an update may take: one field, two (the frame) and their neighbours (research 110: 525 a frame). */
const UPDATE_HBLANKS = [262, 263, 264, 524, 525, 526] as const;
const HBLANK_SCALE = 15734;
/** Per trial, the fitted updates' sum against the rows' frame-counter steps. */
const UPDATES_SLACK = 4;

/** The one row the goal misses on `vel_w` (the logger's phase: its goal is the row after's speed); must still miss. */
const GOAL_ODD: readonly string[] = ['S-AK-S3crun-1:75'];
/**
 * Rows no sequence of two updates reaches (the first run against the record, 2026-11-29); each must still miss.
 * S-M4-S4ps-1:14 (prone -> stand): 14 -> 14.89601 with the goal 19.95276 -> 24 -- three updates in the row, the middle
 * one's goal 13.89601 (the clip's root slowing) sampled by no row: the size fell to it, then rose a whole step (13.89601
 * + 1). Trials 2 and 3 of the cell sample that goal (Table 6: 14:13.89601) and their rows fit.
 */
const STEP_MISS: readonly string[] = ['S-M4-S4ps-1:14'];

const ROWS: readonly WeaponStanceName[] = ['stand', 'crouch', 'prone'];
const PIN = JSON.parse(readFileSync(join(import.meta.dirname, '../../scene/test/golden/weapon-records.json'), 'utf8')) as { records: Record<string, WeaponRecord> };
/** The capture's item ids and the pin's names (RECORD.md "Set-up": 54 M4A1, 62 M4A1 SD, 58 AK-47). */
const WEAPONS: Readonly<Record<number, string>> = { 54: 'M4A1', 62: 'M4A1 SD', 58: 'AK-47' };
const CELL_TRIALS = { M4: 54, SD: 30, AK: 42 } as const;

type Vec3 = [number, number, number];
interface Row { n: number; fc: number; size: number; goal: number; max: number; min: number; row: WeaponStanceName; posture: WeaponStanceName; vel: Vec3; still: boolean; air: boolean; shots: number; pull: number; item: number }
interface Trial { name: string; rows: Row[] }

const vec = (s: string): Vec3 => { const v = s.trim().split(/\s+/).map(Number); if (v.length !== 3 || v.some((x) => !Number.isFinite(x))) throw new Error(`vector "${s}"`); return v as Vec3; };

function readTrial(path: string, name: string): Trial {
  const lines = gunzipSync(readFileSync(path)).toString('utf8').split(/\r?\n/).filter((l) => l.length > 0 && !l.startsWith('#'));
  const header = lines[0]!.split('\t');
  const col = (h: string) => { const i = header.indexOf(h); if (i < 0) throw new Error(`${name}: no column ${h}`); return i; };
  const c = Object.fromEntries(['n', 'fc', 'ret_size', 'ret_goal', 'ret_max', 'ret_min', 'row_match', 'posture', 'vel_w', 'vel_r', 'pitch_rate', 'air_bit', 'shots_fired', 'pull_count', 'item_id'].map((h) => [h, col(h)])) as Record<string, number>;
  const rows: Row[] = [];
  for (const l of lines.slice(1)) {
    const f = l.split('\t');
    const n = Number(f[c.n!]);
    if (n < -1) continue;
    const row = ROWS[Number(f[c.row_match!])], posture = ROWS[Number(f[c.posture!])];
    if (!row || !posture) throw new Error(`${name}:${n}: row ${f[c.row_match!]} posture ${f[c.posture!]}`);
    const turn = vec(f[c.vel_r!]!);
    rows.push({
      n, fc: Number(f[c.fc!]), size: Number(f[c.ret_size!]), goal: Number(f[c.ret_goal!]), max: Number(f[c.ret_max!]), min: Number(f[c.ret_min!]),
      row, posture, vel: vec(f[c.vel_w!]!), still: turn.every((x) => x === 0) && Number(f[c.pitch_rate!]) === 0, air: f[c.air_bit!] !== '0',
      shots: Number(f[c.shots_fired!]), pull: Number(f[c.pull_count!]), item: Number(f[c.item_id!]),
    });
  }
  return { name, rows };
}

function weaponOf(item: number): WeaponRecord {
  const name = WEAPONS[item];
  const w = name ? Object.values(PIN.records).find((r) => r.name === name) : undefined;
  if (!w) throw new Error(`item ${item}: not one of the capture's weapons`);
  return w;
}

const inputOf = (r: Row): AccuracyInput => ({ stance: r.row, rawStance: r.posture, velocity: r.vel, airborne: r.air, yawRate: 0, pitchRate: 0, zoomState: 0 });

/** The port's kit from a size (the target, the knock and the rest at rest), one weapon. */
function kitAt(w: WeaponRecord, size: number, burst = 0): Accuracy {
  const a = new Accuracy(w);
  a.load({ ...a.save(), size, target: size, burst });
  return a;
}

/** The port's target (the goal word) for a row: one tick of the row's inputs. */
function portGoal(w: WeaponRecord, r: Row): number {
  const a = kitAt(w, r.size);
  a.update(GAME_FRAME_DT, inputOf(r));
  return a.state().target;
}

type Update = { h: number; on: 'before' | 'this' };
/** Every sequence of at most two updates the step may hold (`UPDATE_HBLANKS`, the inputs of either row). */
const SEQUENCES: readonly Update[][] = (() => {
  const one: Update[] = UPDATE_HBLANKS.flatMap((h) => (['before', 'this'] as const).map((on) => ({ h, on })));
  return [[], ...one.map((u) => [u]), ...one.flatMap((u) => one.filter((v) => !(u.on === 'this' && v.on === 'before')).map((v) => [u, v]))];
})();

/** The port's size after `seq` (its own `update`, each at the update's dt) from the row before's size. */
function portStep(w: WeaponRecord, before: Row, now: Row, seq: readonly Update[]): number {
  const a = kitAt(w, before.size);
  for (const u of seq) a.update(u.h / HBLANK_SCALE, inputOf(u.on === 'before' ? before : now));
  return a.state().size;
}

interface Fit { seq: readonly Update[]; err: number }
function fitStep(w: WeaponRecord, before: Row, now: Row): Fit {
  let best: Fit | null = null;
  for (const seq of SEQUENCES) {
    const err = Math.abs(portStep(w, before, now, seq) - now.size);
    // Among the fits, the frame's update (525 H-blanks once) first, then the fewest updates.
    if (!best || err < best.err - STEP_EPS / 4 || (Math.abs(err - best.err) <= STEP_EPS / 4 && rank(seq) < rank(best.seq))) best = { seq, err };
  }
  return best!;
}
const rank = (seq: readonly Update[]): number =>
  Math.abs(seq.reduce((s, u) => s + u.h, 0) - 525) + seq.length + seq.filter((u) => u.on === 'before').length / 10;

describe.skipIf(!present)('the reticle size by stance against RIFLE-RANGE-S-r0004 (capture-scored; external record)', () => {
  // `present` guards every read; `as string`, not `!`, so BL-7's collection-time scan (tools/test/skipIfFactories.test.ts) passes.
  const names = present ? readdirSync(TRIALS as string).filter((f) => /^S-(M4|SD|AK)-.+\.tsv\.gz$/.test(f)).sort() : [];
  const trials = names.map((f) => readTrial(join(TRIALS as string, f), f.replace(/\.tsv\.gz$/, '')));

  it('reads every cell trial of the record: 126 (M4A1 54, M4A1 SD 30, AK-47 42), each from its assertion row, its weapon one of the three', () => {
    expect(trials.length).toBe(126);
    for (const [k, count] of Object.entries(CELL_TRIALS)) expect(trials.filter((t) => t.name.startsWith(`S-${k}-`)).length).toBe(count);
    for (const t of trials) {
      expect(t.rows[0]!.n).toBe(-1);
      expect(new Set(t.rows.map((r) => r.item)).size).toBe(1);
      weaponOf(t.rows[0]!.item);
    }
  });

  it("the limits: every row's ret_max and ret_min are the pinned record's TargetMax and TargetMin of the row in use", () => {
    const wrong: string[] = [];
    let rows = 0;
    for (const t of trials) {
      for (const r of t.rows) {
        const s = weaponOf(r.item).stances[r.row];
        rows++;
        if (Math.fround(s.targetMax) !== Math.fround(r.max) || Math.fround(s.targetMin) !== Math.fround(r.min)) wrong.push(`${t.name}:${r.n} ${r.row} record ${r.max}/${r.min}, pin ${s.targetMax}/${s.targetMin}`);
      }
    }
    console.log(`rifleRangeS.capture: limits on ${rows} rows`);
    expect(wrong).toEqual([]);
  });

  it("the goal: on every row with no turn, no pitch and on the ground, ret_goal is the port's target from the row's vel_w; GOAL_ODD still misses", () => {
    const wrong: string[] = [];
    const unclamped = new Map<string, number>();
    let rows = 0, skipped = 0;
    for (const t of trials) {
      for (const r of t.rows) {
        if (!r.still || r.air) { skipped++; continue; }
        const w = weaponOf(r.item), s = w.stances[r.row];
        rows++;
        const g = portGoal(w, r);
        const fits = Math.abs(g - r.goal) <= F32 * Math.max(1, Math.abs(r.goal));
        const id = `${t.name}:${r.n}`;
        if (fits === GOAL_ODD.includes(id)) wrong.push(`${id} ${r.row} |v| ${Math.hypot(...r.vel).toFixed(4)}: record ${r.goal}, port ${g}${fits ? ' -- named odd, now fits: take it off GOAL_ODD' : ''}`);
        if (fits && r.goal > s.targetMin && r.goal < s.targetMax) { const k = `${w.name} ${r.row}`; unclamped.set(k, (unclamped.get(k) ?? 0) + 1); }
      }
    }
    console.log(`rifleRangeS.capture: goal on ${rows} rows (${skipped} with a turn, a pitch or the air bit not scored); unclamped rows by record and row: ${[...unclamped].map(([k, v]) => `${k} ${v}`).join(', ')}`);
    expect(skipped).toBe(0);                                     // no look input ran in any cell (RECORD.md "How the cells were run")
    expect(wrong).toEqual([]);
  });

  /** Every step of every trial, fitted once (tests 3-5 read it). */
  const fits = present ? trials.map((t) => ({
    t,
    steps: t.rows.slice(1).map((now, i) => {
      const before = t.rows[i]!, w = weaponOf(now.item);
      const shots = now.shots - before.shots;
      return { before, now, w, shots, fit: shots === 0 ? fitStep(w, before, now) : null };
    }),
  })) : [];

  it("the size's step with no round: the port's tick reaches every row's size by at most two whole-H-blank updates; STEP_MISS still misses", () => {
    const wrong: string[] = [];
    const byUpdates = new Map<string, number>();
    let steps = 0;
    for (const { t, steps: ss } of fits) {
      for (const s of ss) {
        if (!s.fit) continue;
        steps++;
        const id = `${t.name}:${s.now.n}`;
        const ok = s.fit.err <= STEP_EPS;
        if (ok === STEP_MISS.includes(id)) wrong.push(`${id}: ${s.before.size} -> record ${s.now.size} (goal ${s.before.goal} -> ${s.now.goal}), best ${s.fit.seq.map((u) => `${u.h}@${u.on}`).join('+') || 'none'} off by ${s.fit.err.toExponential(2)}${ok ? ' -- named a miss, now fits: take it off STEP_MISS' : ''}`);
        if (!ok) continue;
        const k = s.fit.seq.map((u) => u.h).join('+') || '0';
        byUpdates.set(k, (byUpdates.get(k) ?? 0) + 1);
      }
    }
    console.log(`rifleRangeS.capture: ${steps} steps; updates per step ${[...byUpdates].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join(', ')}`);
    expect(wrong).toEqual([]);
  });

  it("the round's step: the port's tick then Accuracy.round from the row before's size reaches the round's row", () => {
    const wrong: string[] = [];
    let rounds = 0;
    for (const { t, steps: ss } of fits) {
      for (const s of ss) {
        if (s.shots === 0) continue;
        rounds++;
        expect(s.shots).toBe(1);
        const errs = [0, 1].map((ticks) => {
          const a = kitAt(s.w, s.before.size, s.now.pull - 1);
          for (let i = 0; i < ticks; i++) a.update(GAME_FRAME_DT, inputOf(s.now));
          a.round(0, s.now.row);
          return Math.abs(a.state().size - s.now.size);
        });
        if (Math.min(...errs) > STEP_EPS) wrong.push(`${t.name}:${s.now.n} ${s.w.name} ${s.now.row} round ${s.now.pull}: ${s.before.size} -> record ${s.now.size}, port off by ${Math.min(...errs).toExponential(2)}`);
      }
    }
    console.log(`rifleRangeS.capture: ${rounds} rounds`);
    expect(rounds).toBeGreaterThanOrEqual(3 * 3 * 3 + 4 * 3);   // S2's nine cells a weapon, S4R's four (M4A1)
    expect(wrong).toEqual([]);
  });

  it('the update count: per trial, the fitted updates add up to the frame counter steps within UPDATES_SLACK game frames', () => {
    const wrong: string[] = [];
    for (const { t, steps: ss } of fits) {
      const frames = t.rows[t.rows.length - 1]!.fc - t.rows[0]!.fc;
      const hblanks = ss.reduce((sum, s) => sum + (s.fit ? (s.fit.err <= STEP_EPS ? s.fit.seq.reduce((x, u) => x + u.h, 0) : 525) : 525), 0);
      const updates = hblanks / 525;
      if (Math.abs(updates - frames) > UPDATES_SLACK) wrong.push(`${t.name}: ${updates.toFixed(2)} updates fitted over ${frames} frame-counter steps`);
    }
    expect(wrong).toEqual([]);
  });
});
