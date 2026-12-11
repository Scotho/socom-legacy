import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { GAME_FRAME_DT, type WeaponRecord, type WeaponStanceName } from '@s2u/scene';
import { Accuracy, RADIUS_FACTOR, fireFrames, tangentPerPixel, type AccuracyInput } from '../src/accuracy';

/**
 * Full automatic at a flat wall 350 u out -- the round's spacing, the size through the bursts, the knock and the cone
 * word -- the port's `Accuracy` (`FUN_005c2670`'s tick, `FUN_005c3360`'s round, `FUN_005bd100`'s cone) and its fire
 * timer (`fireFrames`) scored against the capture RIFLE-RANGE-A-r0004 (measured: a PCSX2 PC run of r0004, OFFLINE, a LAN
 * game alone on MP5; the AK-47, the M4A1, the M4A1 SD and the 552SD in hand, unscoped, fire mode 3; 30 cell trials;
 * blind to the port). Capture-scored; SEAT-CAPTESTS (the main controller, 2026-11-29). The record is EXTERNAL, never in
 * git or test-fixtures: set S2U_RIFLE_RANGE_A_RECORD to the unzipped record's folder (the one holding RECORD.md and
 * trials/; the v2 zip, sha256 95a66b6e...ffc2, with the scoring scripts of research 443 s1a). Without it this file
 * SKIPS, and a skip is not a pass. Its companion is `rifleRangeS.capture.test.ts` (the same kit, by stance, no fire).
 *
 * What is read: each cell trial's `trials/<name>.tsv.gz` (one row per value of the frame counter) from the assertion row
 * n = -1: the frame counter `fc`, the size `ret_size`, its goal, the knock `ret_off` (kit +0x20 / +0x24), the cone word
 * `cone` (A+0x5dc: its x and y offsets and its radius), the stance row `row_match`, the posture, the body velocity
 * `vel_w`, the round count `shots_fired` and the pull's `pull_count`. The CONE-SAMPLE trials (CS-*) are not cells: their
 * debugger breakpoints stop the emulator, so their timing is not the game's. The records are the pin's.
 *
 * What is scored (each its own test, so a mutation names its red):
 * 1. the spacing (research 443 s1a fact 6, PROVEN there, held here): the gap from a round to the next within one pull,
 *    in frame-counter steps, is the port's `fireFrames(FireWait, 3)` on most gaps of each weapon (`SPACING_SHARE`) and
 *    within one step of it on every gap but those named; the M4A1's 3 updates = 0.100102 s;
 * 2. the step: the size AND the knock's y, row to row, are reached together by the port's own tick over one sequence of
 *    at most two updates, each a whole number of H-blanks (`UPDATE_HBLANKS`; the 552SD's running rows hold 787-788), on
 *    either row's inputs, `Accuracy.round` among them on a round's row (up to two updates before it, one after). Where two
 *    sequences end alike (262 + 788 and 525 + 525), the one whose updates began at the size the row's cone word sampled
 *    is taken. Every step fits but those named, or is a clamped round (test 3): the size fits and the row's knock is one
 *    a clamp at ReticuleKnockMax x f makes from the port's f = 1 knock -- short of it, or (where the next cone word shows
 *    f < 0) the negative cap itself. A knock law that gives TOO LITTLE knock cannot hide there (a row's knock past the
 *    port's is no clamp at 0 < f < 1); one that gives TOO MUCH is moved to test 3 as a clamp, and is caught there, not
 *    here (the review's F5) -- so test 2 alone does not hold the knock's size from above;
 * 3. the clamp: with f read off the next row's cone word (its y offset is the knock x the tangent over f, the tangent
 *    the one its radius implies; LATER 1141, research 441: f 0.8-0.9 at this wall standing, 0.2 prone at the grass, below
 *    0 running), the port's round with that depth reaches the row's knock within `F_DRIFT` (still cells: an exact fit,
 *    six named) or `F_DRIFT_MOVING` (A6). CONSISTENT, not proven: f is read from the very knock it is then checked
 *    against, through the next update's word, so the check is partly circular and is no measure of f (the review's F3).
 *    The rounds with f < 0 turn the knock's sign (`clampKnock`'s negative-cap branch) and the port turns it with them.
 *    On the walking and running cells the clamp's tolerance and the cone word's order (test 4's lags) are a NAMED MODEL
 *    GAP, not proven (F4): the rounds whose next word samples another update are capped at `CROSS_UPDATE_CAP`;
 * 4. the cone's radius is the size of the row BEFORE x the per-pixel factor (the cone is sampled before the frame's
 *    tick: SWAPFIRE-CONE-ORDER, research 321, here measured) -- a named TENSION, `CONE_FACTOR`: the original's factor is
 *    0.0016840952, which is `tangentPerPixel` at a half-angle of exactly 35 degrees (0.6108652 rad); the port's
 *    `MAP_FOV.hfov` is the disc text's 0.6109, 8.7e-5 relative wider. The port must lie inside `CONE_TENSION` of the
 *    original and NOT within f32 of it, so a fix to 35 degrees turns this red until the tension is taken off.
 *
 * What it proves, for the four records (lifted to proven in research 84 s3 / s4 and 443 s1a, cited there): the
 * automatic's spacing; the knock's entry round (`ReticuleKnock x KnockEntry` on round `KnockCount`, the whole knock
 * after), its return `KnockReturn x dt`, the order tick-then-round; the sideways knock 0 (the read test); the cone
 * sampled before the tick on the still cells. READING only (the review's F1): the burst scalar's cap (the M4A1's `n` to
 * 7, the AK-47's to 15) -- the rounds reach it, but a cap one up or one down stays green, so this file does not hold
 * it. CONSISTENT only: the clamp's f (test 3). The impacts are `rifleRangeImpacts.capture.test.ts`'s.
 */
const RECORD_DIR = process.env.S2U_RIFLE_RANGE_A_RECORD;
const TRIALS = RECORD_DIR ? join(RECORD_DIR, 'trials') : null;
const present = TRIALS !== null && existsSync(TRIALS) && existsSync(join(RECORD_DIR as string, 'RECORD.md'));
if (!present) console.warn('rifleRangeA.capture: SKIPPED -- S2U_RIFLE_RANGE_A_RECORD is not set to the record (RIFLE-RANGE-A-r0004)');

const STEP_EPS = 2e-5;
const HBLANK_SCALE = 15734;
const UPDATE_HBLANKS = [262, 263, 264, 524, 525, 526, 787, 788] as const;
/** The share of each weapon's gaps that must equal the port's spacing exactly. */
const SPACING_SHARE = 0.75;
/** The cone's per-pixel factor, the original's (the radius over the row before's size, every row of every trial). */
const CONE_FACTOR = 0.0016840952;
/** The tension's band: the port's factor lies within it of the original's, and outside f32 of it. */
const CONE_TENSION = 2e-4, F32 = 2e-6;
/**
 * The clamp's f is read off the next update's cone word, and f moves with the aim point between the two. On the still
 * cells an EXACT fit (the review's F2): every still round's relative error is under 8e-4 but six, which lie at 1.2e-2
 * and over (a clean gap) and are named below. On the walking and running cells (A6) 10%, a named model gap (F4).
 */
const F_DRIFT = 1e-3, F_DRIFT_MOVING = 0.1;
/** Clamped rounds whose next cone word samples another update (not scored): at most this many (F4; 9 on the first runs). */
const CROSS_UPDATE_CAP = 9;
/**
 * Clamped rounds outside their tolerance (the first runs against the record, 2026-11-29); each must stay outside.
 * Still (over F_DRIFT, 1.2-3.5%; f moved between the round's update and the next): A-AK-A1-2:29, A-AK-A1-3:121,
 * A-AK-A3-1:113, A-AK-A3-2:16, A-AK-A3-3:113, A-SD-A30-1:108. Moving, all the M4A1 SD: A6r-1:59 (a knock of -0.144 where
 * the port's f gives -8.49: the aim point crossing an edge), and the last one or two rounds of each A6 trial's second
 * burst (rounds 8 and 9), where the body has walked off the stand's rim toward the lake (RECORD.md "To name" (4)) and f
 * jumps between the round's update and the next.
 */
const CLAMP_MISS: readonly string[] = [
  'A-AK-A1-2:29', 'A-AK-A1-3:121', 'A-AK-A3-1:113', 'A-AK-A3-2:16', 'A-AK-A3-3:113', 'A-SD-A30-1:108',
  'A-SD-A6r-1:59', 'A-SD-A6r-3:160', 'A-SD-A6w-1:160', 'A-SD-A6w-2:157', 'A-SD-A6w-2:161', 'A-SD-A6w-3:156', 'A-SD-A6w-3:160',
];
/**
 * Rows whose cone radius is none of the sizes the fit's updates began at, the step before's included (the first runs);
 * each must still miss. All ten are walking cells (A6w), the goal flipping between two values an update (10.367 /
 * 10.447 on the 552SD, 10.412 / 10.428 on the M4A1 SD): the word holds a size two updates old.
 */
const RADIUS_MISS: readonly string[] = [
  'A-552-A6w-2:82', 'A-552-A6w-2:176', 'A-552-A6w-3:28', 'A-552-A6w-3:90', 'A-552-A6w-3:91',
  'A-SD-A6w-1:126', 'A-SD-A6w-2:106', 'A-SD-A6w-2:107', 'A-SD-A6w-2:118', 'A-SD-A6w-2:119',
];
/** An f this close to 0 is not read off the next word (it moves more than F_DRIFT an update); at most F_UNREAD_CAP such. */
const F_READ = 0.05, F_UNREAD_CAP = 16;

/**
 * Gaps more than one step off the port's (the first run against the record, 2026-11-29); each must still be off.
 * A-AK-A1-1:21: 6 frame-counter steps where the port's spacing is 4 -- the one such gap of the AK-47's 192.
 */
const SPACING_MISS: readonly string[] = ['A-AK-A1-1:21'];
/**
 * Steps no sequence reaches (the first runs against the record, 2026-11-29); each must still miss. All three are the
 * 552SD walking toward the lake, its goal moving every update:
 * - A-552-A6w-1:89: the knock returns one update (-2.483974 -> -0.9157137, 47 x dt) while the size moves +0.079 to a
 *   goal no row sampled;
 * - A-552-A6w-3:149 and :150: round 5's row reads the size 20.9939 between two rows at 23.99695 and 27 -- the size word
 *   read a step out of order with the round (the logger's phase), its knock -15.72696 the round's.
 */
const STEP_MISS: readonly string[] = [
  'A-552-A6w-1:89', 'A-552-A6w-3:149', 'A-552-A6w-3:150',
  // The running cells (A6r): a round's knock out of 0 or turned in sign -- only an f <= 0 clamp makes that (the
  // negative-cap branch) -- where the next row's cone word does not show f's sign (f near 0: the aim point at the muzzle,
  // the body running past the palms; RECORD.md "To name" (4)). The clamp is not read there, so the row stays a miss.
  'A-552-A6r-2:35', 'A-SD-A6r-1:35', 'A-SD-A6r-1:43', 'A-SD-A6r-2:34', 'A-SD-A6r-2:57', 'A-SD-A6r-3:34', 'A-SD-A6r-3:57', 'A-SD-A6r-3:160',
];

const ROWS: readonly WeaponStanceName[] = ['stand', 'crouch', 'prone'];
const PIN = JSON.parse(readFileSync(join(import.meta.dirname, '../../scene/test/golden/weapon-records.json'), 'utf8')) as { records: Record<string, WeaponRecord> };
/** The capture's item ids and the pin's names (RECORD.md "Set-up": 58 AK-47, 54 M4A1, 62 M4A1 SD, 67 552SD). */
const WEAPONS: Readonly<Record<number, string>> = { 58: 'AK-47', 54: 'M4A1', 62: 'M4A1 SD', 67: '552SD' };
const CELL_TRIALS = { AK: 12, M4: 3, SD: 9, '552': 6 } as const;

type Vec3 = [number, number, number];
interface Row { n: number; fc: number; size: number; offY: number; offX: number; cone: Vec3; row: WeaponStanceName; posture: WeaponStanceName; vel: Vec3; air: boolean; shots: number; pull: number; item: number }
interface Trial { name: string; w: WeaponRecord; rows: Row[] }

const nums = (s: string, k: number): number[] => { const v = s.trim().split(/\s+/).map(Number); if (v.length !== k || v.some((x) => !Number.isFinite(x))) throw new Error(`"${s}"`); return v; };

function readTrial(path: string, name: string): Trial {
  const lines = gunzipSync(readFileSync(path)).toString('utf8').split(/\r?\n/).filter((l) => l.length > 0 && !l.startsWith('#'));
  const header = lines[0]!.split('\t');
  const col = (h: string) => { const i = header.indexOf(h); if (i < 0) throw new Error(`${name}: no column ${h}`); return i; };
  const c = Object.fromEntries(['n', 'fc', 'ret_size', 'ret_off', 'cone', 'row_match', 'posture', 'vel_w', 'air_bit', 'shots_fired', 'pull_count', 'item_id'].map((h) => [h, col(h)])) as Record<string, number>;
  const rows: Row[] = [];
  for (const l of lines.slice(1)) {
    const f = l.split('\t');
    const n = Number(f[c.n!]);
    if (n < -1) continue;
    const row = ROWS[Number(f[c.row_match!])], posture = ROWS[Number(f[c.posture!])];
    if (!row || !posture) throw new Error(`${name}:${n}: row ${f[c.row_match!]}`);
    const [offX, offY] = nums(f[c.ret_off!]!, 2);
    rows.push({
      n, fc: Number(f[c.fc!]), size: Number(f[c.ret_size!]), offX: offX!, offY: offY!, cone: nums(f[c.cone!]!, 3) as Vec3, row, posture,
      vel: nums(f[c.vel_w!]!, 3) as Vec3, air: f[c.air_bit!] !== '0', shots: Number(f[c.shots_fired!]), pull: Number(f[c.pull_count!]), item: Number(f[c.item_id!]),
    });
  }
  const item = rows[0]!.item, wname = WEAPONS[item];
  const w = wname ? Object.values(PIN.records).find((r) => r.name === wname) : undefined;
  if (!w) throw new Error(`${name}: item ${item} is not one of the capture's weapons`);
  return { name, w, rows };
}

const inputOf = (r: Row): AccuracyInput => ({ stance: r.row, rawStance: r.posture, velocity: r.vel, airborne: r.air, yawRate: 0, pitchRate: 0, zoomState: 0 });

function kitAt(w: WeaponRecord, r: Row, burst: number): Accuracy {
  const a = new Accuracy(w);
  a.load({ ...a.save(), size: r.size, target: r.size, offX: r.offX, offY: r.offY, burst });
  return a;
}

type Update = { h: number; on: 'before' | 'this' };
const SEQUENCES: readonly Update[][] = (() => {
  const one: Update[] = UPDATE_HBLANKS.flatMap((h) => (['before', 'this'] as const).map((on) => ({ h, on })));
  return [[], ...one.map((u) => [u]), ...one.flatMap((u) => one.filter((v) => !(u.on === 'this' && v.on === 'before')).map((v) => [u, v]))];
})();
const rank = (seq: readonly Update[]): number => Math.abs(seq.reduce((s, u) => s + u.h, 0) - 525) + seq.length;

interface Fit {
  seq: readonly Update[];
  /** Updates of `seq` run before the round (a round's row), the rest after it. */
  pre: number;
  err: number; sizeErr: number; offY: number;
  /** The size as each update of `seq` began (the cone samples it before the tick), and the size at the end. */
  sizes: number[];
  /** 1 when the row's cone word sampled none of `sizes` (`coneMisses`). */
  cone: number;
  /**
   * A round's row: some sequence that fits the size puts the f = 1 knock where a clamp at KnockMax x f could bring it
   * to the row's word -- past it (0 < f < 1), or the row's of the other sign or out of a 0 (f <= 0, `clampKnock`'s
   * negative-cap branch). Judged over every size-fitting sequence, not the best's alone (the size at its clamp does not
   * pick the sequence).
   */
  clampable: boolean;
}
/**
 * The row's knock is one a clamp at KnockMax x f can make from the f = 1 knock `port`: with 0 < f < 1 only a knock
 * short of the port's; with f < 0 (`fNegative`, read off the next row's cone word, the knock's own sign against the
 * cone's) the cap itself, whatever its size. Without the cone's f < 0 a knock past the port's is no clamp (test 2's).
 */
const clampCan = (port: number, row: number, fNegative: boolean): boolean =>
  fNegative ? Math.abs(row - port) > STEP_EPS : Math.abs(row) < Math.abs(port) - STEP_EPS && Math.sign(row) * Math.sign(port) >= 0;
/** The port's kit run over `seq`, its round after `pre` updates (a round's row); `depth` the round's f (none: f = 1). */
function runStep(w: WeaponRecord, before: Row, now: Row, seq: readonly Update[], round: boolean, pre: number, depth?: number) {
  const a = kitAt(w, before, round ? now.pull - 1 : before.pull);
  const sizes: number[] = [];
  seq.forEach((u, i) => {
    if (round && i === pre) a.round(0, now.row, w, depth);
    sizes.push(a.state().size);
    a.update(u.h / HBLANK_SCALE, inputOf(u.on === 'before' ? before : now));
  });
  if (round && pre === seq.length) a.round(0, now.row, w, depth);
  const s = a.state();
  sizes.push(s.size);
  return { size: s.size, offY: s.offset[1], sizes };
}
/** The step's best sequence: the port's tick over it (and the round, on a round's row), the size and the knock together. */
function fitStep(w: WeaponRecord, before: Row, now: Row, round: boolean, prevSizes: readonly number[], after: Row | undefined): Fit {
  let best: Fit | null = null;
  let clampable = false;
  // f's sign off the next row's cone word: its y offset is -knock x tangent / f (`Accuracy.cone`).
  const fNegative = after !== undefined && now.offY !== 0 && after.cone[1] !== 0 && Math.sign(-now.offY) * Math.sign(after.cone[1]) < 0;
  const tries = round
    ? SEQUENCES.flatMap((seq) => [...Array(seq.length + 1).keys()].filter((pre) => seq.length - pre <= 1).map((pre) => ({ seq, pre })))
    : SEQUENCES.map((seq) => ({ seq, pre: 0 }));
  for (const { seq, pre } of tries) {
    const r = runStep(w, before, now, seq, round, pre);            // depth not given: f = 1 (the clamp is test 3's)
    const sizeErr = Math.abs(r.size - now.size);
    const err = Math.max(sizeErr, Math.abs(r.offY - now.offY));
    if (round && sizeErr <= STEP_EPS && clampCan(r.offY, now.offY, fNegative)) clampable = true;
    // On a round's row the size decides first (its knock may be clamped at KnockMax x f, which f = 1 cannot reach).
    const key = (e: number, z: number) => (round ? (z <= STEP_EPS ? 0 : 1e6 + z) : 0) + e;
    // Among the fits, the one whose updates began at the size the row's cone word sampled (test 4): two sequences
    // with one end (262 + 788 and 525 + 525 H-blanks) are told apart by it; then the frame's update, the fewest.
    const cone = coneMisses(seq.length === 0 ? [...prevSizes, ...r.sizes] : r.sizes, now) ? 1 : 0;
    const k = key(err, sizeErr), kb = best ? key(best.err, best.sizeErr) : Infinity;
    const better = !best || k < kb - STEP_EPS / 4
      || (Math.abs(k - kb) <= STEP_EPS / 4 && (cone < best.cone || (cone === best.cone && rank(seq) < rank(best.seq))));
    if (better) best = { seq, pre, err, sizeErr, offY: r.offY, sizes: r.sizes, cone, clampable: false };
  }
  return { ...best!, clampable };
}
/** The cone word's size (its radius over `CONE_FACTOR`) is none of the sizes the step's updates began at, nor its end. */
const coneMisses = (sizes: readonly number[], now: Row): boolean => {
  const size = now.cone[2] / CONE_FACTOR;
  return !sizes.some((z) => Math.abs(z - size) <= F32 * 4 * Math.max(1, z));
};
/**
 * A round's row whose size fits and whose knock alone does not at f = 1, the row's knock one a clamp at KnockMax x f
 * could make (test 3): LESS than the port's f = 1 knock (0 < f < 1), or of the other sign (f < 0, `clampKnock`'s
 * negative-cap branch). A knock the port puts short of the row's is no clamp: it stays test 2's miss, so a wrong knock
 * law reds test 2 and is never moved here.
 */
const clampedRound = (s: { round: boolean; fit: Fit }): boolean => s.round && s.fit.err > STEP_EPS && s.fit.clampable;

describe.skipIf(!present)('full automatic against RIFLE-RANGE-A-r0004 (capture-scored; external record)', () => {
  // `present` guards every read; `as string`, not `!`, so BL-7's collection-time scan (tools/test/skipIfFactories.test.ts) passes.
  const names = present ? readdirSync(TRIALS as string).filter((f) => /^A-(AK|M4|SD|552)-.+\.tsv\.gz$/.test(f)).sort() : [];
  const trials = names.map((f) => readTrial(join(TRIALS as string, f), f.replace(/\.tsv\.gz$/, '')));
  // In order, trial by trial: a row with no update keeps the cone word the last update sampled (the step before's).
  const steps = trials.flatMap((t) => {
    let prev: readonly number[] = [];
    return t.rows.slice(1).map((now, i) => {
      const before = t.rows[i]!, round = now.shots > before.shots;
      const fit = fitStep(t.w, before, now, round, prev, t.rows[i + 2]);
      const step = { t, before, now, after: t.rows[i + 2], round, fit, prevSizes: prev };
      prev = fit.seq.length === 0 ? [...prev, ...fit.sizes] : fit.sizes;
      return step;
    });
  });

  it('reads every cell trial: 30 (AK-47 12, M4A1 3, M4A1 SD 9, 552SD 6), each from its assertion row, one weapon each', () => {
    expect(trials.length).toBe(30);
    for (const [k, count] of Object.entries(CELL_TRIALS)) expect(trials.filter((t) => t.name.startsWith(`A-${k}-`)).length).toBe(count);
    for (const t of trials) {
      expect(t.rows[0]!.n).toBe(-1);
      expect(new Set(t.rows.map((r) => r.item)).size).toBe(1);
    }
    expect(steps.filter((s) => s.round).every((s) => s.now.shots - s.before.shots === 1)).toBe(true);
    // The sideways knock (kit +0x20) reads 0 on every row; the port's round adds none (`Accuracy.round` steps only y).
    expect(trials.flatMap((t) => t.rows).filter((r) => r.offX !== 0).map((r) => r.n)).toEqual([]);
    expect(steps.filter((s) => s.round).map((s) => {
      const a = kitAt(s.t.w, s.before, s.now.pull - 1);
      a.round(0, s.now.row, s.t.w);
      return a.state().offset[0];
    }).filter((x) => x !== 0)).toEqual([]);
  });

  it("the spacing: within a pull, each weapon's gaps are the port's fireFrames on most and within one step on all but SPACING_MISS (443 s1a fact 6)", () => {
    const wrong: string[] = [];
    const lines: string[] = [];
    for (const name of new Set(trials.map((t) => t.w.name))) {
      const ts = trials.filter((t) => t.w.name === name);
      const want = fireFrames(ts[0]!.w.fireWait, 3);
      const gaps: { id: string; gap: number }[] = [];
      for (const t of ts) {
        const rounds = t.rows.filter((r, i) => i > 0 && r.shots > t.rows[i - 1]!.shots);
        for (let i = 1; i < rounds.length; i++) if (rounds[i]!.pull > 1) gaps.push({ id: `${t.name}:${rounds[i]!.n}`, gap: rounds[i]!.fc - rounds[i - 1]!.fc });
      }
      const exact = gaps.filter((g) => g.gap === want).length;
      const hist = new Map<number, number>();
      for (const g of gaps) hist.set(g.gap, (hist.get(g.gap) ?? 0) + 1);
      lines.push(`${name.padEnd(8)} port ${want} frames (${(want * GAME_FRAME_DT).toFixed(6)} s): ${[...hist].sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k}:${v}`).join(' ')}`);
      if (exact < SPACING_SHARE * gaps.length) wrong.push(`${name}: ${exact} of ${gaps.length} gaps at the port's ${want}`);
      for (const g of gaps) {
        const off = Math.abs(g.gap - want) > 1;
        if (off !== SPACING_MISS.includes(g.id)) wrong.push(`${g.id} ${name}: gap ${g.gap}, port ${want}${off ? '' : ' -- named off, now within one: take it off SPACING_MISS'}`);
      }
    }
    console.log(['rifleRangeA.capture: the spacing', ...lines].join('\n'));
    expect(fireFrames(Object.values(PIN.records).find((r) => r.name === 'M4A1')!.fireWait, 3) * GAME_FRAME_DT).toBeCloseTo(0.100102, 6);
    expect(wrong).toEqual([]);
  });

  it("the step: the port's tick (then its round) reaches every row's size and knock together by at most two whole-H-blank updates; STEP_MISS still misses", () => {
    const wrong: string[] = [];
    const byUpdates = new Map<string, number>();
    let n = 0, clamped = 0;
    for (const s of steps) {
      const id = `${s.t.name}:${s.now.n}`;
      const ok = s.fit.err <= STEP_EPS;
      if (clampedRound(s)) { clamped++; continue; }              // the knock alone off, past the word: test 3's clamp
      n++;
      if (ok === STEP_MISS.includes(id)) wrong.push(`${id} ${s.t.w.name}: size ${s.before.size} -> ${s.now.size}, knock ${s.before.offY} -> ${s.now.offY}${s.round ? ` (round ${s.now.pull})` : ''}; best ${s.fit.seq.map((u) => `${u.h}@${u.on}`).join('+') || 'none'} off by ${s.fit.err.toExponential(2)}${ok ? ' -- named a miss, now fits' : ''}`);
      if (ok) { const k = s.fit.seq.map((u) => u.h).join('+') || '0'; byUpdates.set(k, (byUpdates.get(k) ?? 0) + 1); }
    }
    console.log(`rifleRangeA.capture: ${n} steps scored (${clamped} clamped rounds to test 3); updates per step ${[...byUpdates].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join(', ')}`);
    expect(clamped).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });

  it("the clamp: with f the depth ratio the next row's cone word divides the knock by, the port's round clamps at ReticuleKnockMax x f within F_DRIFT", () => {
    const wrong: string[] = [];
    const fUnread: string[] = [];
    const worst = [0, 0];
    let n = 0, unread = 0, negative = 0;
    for (const s of steps) {
      if (!clampedRound(s)) continue;
      // f from the cone word: its y offset is the knock over f in tangents (`Accuracy.cone`), the tangent the one its
      // radius implies (test 4). The next row's cone samples this row's knock only when that row holds one update.
      const next = steps.find((x) => x.t === s.t && x.before === s.now);
      if (!s.after || !next || next.fit.err > STEP_EPS || next.fit.seq.length !== 1 || s.after.cone[1] === 0) { unread++; continue; }
      const ty = s.after.cone[2] / (s.now.size * RADIUS_FACTOR);
      const f = (-s.now.offY * ty) / s.after.cone[1];
      // f near 0 (the aim point at the muzzle: the 552SD running past the palms) moves faster than one update: unread.
      if (!(Math.abs(f) >= F_READ)) { fUnread.push(`${s.t.name}:${s.now.n} (f ${f.toFixed(4)})`); continue; }
      n++;
      // The size alone does not pick the sequence when it sits at its clamp: the best knock among those that fit the size.
      let port = NaN, off = Infinity;
      for (const seq of SEQUENCES) for (let pre = Math.max(0, seq.length - 1); pre <= seq.length; pre++) {
        const r = runStep(s.t.w, s.before, s.now, seq, true, pre, f);
        if (Math.abs(r.size - s.now.size) > STEP_EPS) continue;
        const e = Math.abs(r.offY / s.now.offY - 1);
        if (e < off) { off = e; port = r.offY; }
      }
      const id = `${s.t.name}:${s.now.n}`;
      const moving = /-A6[wr]-/.test(s.t.name);
      const bad = !(Math.abs(f) <= 1) || off > (moving ? F_DRIFT_MOVING : F_DRIFT);
      if (bad !== CLAMP_MISS.includes(id)) wrong.push(`${id} ${s.t.w.name} round ${s.now.pull}: f ${f.toFixed(4)}, knock ${s.now.offY}, the port's ${port.toFixed(5)} (${(off * 100).toFixed(2)}%)${bad ? '' : ' -- named, now inside: take it off CLAMP_MISS'}`);
      if (f < 0) negative++;
      worst[moving ? 1 : 0] = Math.max(worst[moving ? 1 : 0]!, bad ? 0 : off);
    }
    console.log(`rifleRangeA.capture: ${n} clamped rounds scored (${negative} with f < 0: clampKnock's negative-cap branch, the knock's sign turned); worst still ${(worst[0]! * 100).toFixed(2)}%, moving ${(worst[1]! * 100).toFixed(2)}%; ${unread} whose next cone word samples another update and ${fUnread.length} whose f is under F_READ not scored: ${fUnread.join(' ')}`);
    expect(n).toBeGreaterThan(30);
    expect(unread).toBeLessThanOrEqual(CROSS_UPDATE_CAP);
    expect(negative).toBeGreaterThan(0);
    expect(fUnread.length).toBeLessThanOrEqual(F_UNREAD_CAP);
    expect(wrong).toEqual([]);
  });

  it("the cone's radius is the row before's size x the original's factor (sampled before the tick); the port's factor a named tension of hfov 0.6109 against 35 degrees", () => {
    // The radius is the size as an update BEGAN (before its tick); a row's cone word may be one update newer than its
    // size word, so the candidates are the sizes the step's fit began each update at, and its end (test 2's fit).
    const wrong: string[] = [];
    const which = new Map<string, number>();
    let n = 0;
    for (const s of steps) {
      if (s.fit.err > STEP_EPS && !clampedRound(s)) continue;     // an unfitted step names no sizes
      n++;
      const size = s.now.cone[2] / CONE_FACTOR;
      const near = (z: number) => Math.abs(z - size) <= F32 * 4 * Math.max(1, z);
      const k = s.fit.sizes.findIndex(near);
      // No update in the row: the last update's sample, held. Otherwise the word may be one update older than the size.
      const held = k < 0 && s.prevSizes.some(near);
      const id = `${s.t.name}:${s.now.n}`;
      if ((k < 0 && !held) !== RADIUS_MISS.includes(id)) wrong.push(`${id}: radius ${s.now.cone[2]} = size ${size.toFixed(6)}; the step's sizes ${s.fit.sizes.map((z) => z.toFixed(6)).join(', ')}${k >= 0 || held ? ' -- named, now fits: take it off RADIUS_MISS' : ''}`);
      if (k < 0 && !held) continue;
      const tag = held ? (s.fit.seq.length === 0 ? 'held from the step before (no update)' : 'one update older than the size') : k === 0 ? 'the row before' : k === s.fit.sizes.length - 1 ? 'the row itself' : 'an update between';
      which.set(tag, (which.get(tag) ?? 0) + 1);
    }
    console.log(`rifleRangeA.capture: the radius's size: ${[...which].map(([k, v]) => `${k} ${v}`).join(', ')}`);
    const port = tangentPerPixel().y * RADIUS_FACTOR;
    const at35 = Math.tan((2 * Math.tan((35 * Math.PI) / 180) * 448 / 640) * 0.5) / 224 * RADIUS_FACTOR;
    const gap = port / CONE_FACTOR - 1;
    console.log(`rifleRangeA.capture: cone radius on ${n} rows; the original's factor ${CONE_FACTOR}, at 35 degrees ${at35.toPrecision(8)}, the port's ${port.toPrecision(8)} (${(gap * 1e5).toFixed(2)}e-5 relative: the named TENSION)`);
    expect(wrong).toEqual([]);
    expect(Math.abs(at35 / CONE_FACTOR - 1)).toBeLessThan(F32);   // the original's factor IS the 35 degree one
    expect(Math.abs(gap)).toBeLessThan(CONE_TENSION);              // the port near it ...
    expect(Math.abs(gap)).toBeGreaterThan(F32);                    // ... and not on it: take this off when hfov is fixed
  });
});

