import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildGrid, DEFAULT_RIFLE, GAME_FRAME_DT, type CollisionOwner, type Grid, type GridParams, type WorldPoly,
} from '@s2u/scene';
import { Fire } from '../src/fire';
import { RAISE_REFUSAL_FRAMES, WeaponRaise } from '../src/weaponRaise';

/**
 * LATER 1485, the half that holds whatever the gate (the main controller's ruling, 2026-11-29: no gate wired before
 * AimWeapon's chase law is read). Capture-scored against RIFLE-RANGE-F-r0004 (a memory trace of the original under PCSX2,
 * 27 trials, a PC run, BLIND; the M4A1 on single fire from a lowered rifle, stand / crouch / prone x F1 R1 pressed during
 * a fast full-stick turn, F2 on the update the stick is released, F3 still). The record is EXTERNAL, never in git: set
 * S2U_RIFLE_RANGE_F_RECORD to the unzipped record's folder, the one holding RECORD.md and trials/ (zip sha256
 * c98225d7240f631b41db65976ee8a3b072d1128265440ba1deff5a264a7357cc; RECORD.md sha256 7f4adb51...056b). Without it this
 * file SKIPS, and a skip is not a pass.
 *
 * What it holds, per trial (each trial's `trials/<name>.round.tsv`, the rows n >= -1):
 * - the raise (research 443 s1a): the ask is the update the trigger word C+0x118 leaves 0, the weapon state A+0xf74
 *   2 -> 17 there; the round (the magazine one less) leaves on the first update at least the PORT's raise wait past the
 *   ask -- `RAISE_REFUSAL_FRAMES` game frames, measured here off the port's own Fire + WeaponRaise. Two updates in 26 of
 *   27; F-M4-F1st-1 holds a short 0.0167 s update in the gap and fires on the third (the wait runs on time, 443 fact 3).
 * - HandleFireWeapon's gate (r0004 `FUN_005c5550` D4:L517236-517245; atlas-parity's reading 5e316a33..., reading,
 *   pending review) passed in every trial: the target-valid bit body+0x105c & 4 set on every row, the mount +0xeb8 0,
 *   and outside prone the aim dot (aim_dir +0x1440 . aim_goal +0x144c) over 0.9 on the round's own update.
 * - THE SIX THIN-MARGIN TRIALS: the dot crosses 0.9 only on the round's update (F1cr-2, F1st-2, F1st-3, F2st-1, F2st-2,
 *   F2st-3; lowest 0.9031). A gate that read the PREVIOUS update's direction would drop these six; the gate's build
 *   (owed, the chase law first) must read the current update's -- the current row's `m_aim_dir`, which is the PREVIOUS
 *   update's pose (`AimDirLag`; AimWeapon runs in WeaponsTick in the body's PreTick, r0001 D:L494226-494228, before the
 *   kit). The port's `aim_dir` is `Play.aimDir` (`../src/aimSettle`); no dot of the port is asserted here.
 */
const RECORD_DIR = process.env.S2U_RIFLE_RANGE_F_RECORD;
const RECORD = RECORD_DIR ? join(RECORD_DIR, 'RECORD.md') : null;
const present = RECORD !== null && existsSync(RECORD);
if (!present) console.warn('rifleRangeF.capture: SKIPPED -- S2U_RIFLE_RANGE_F_RECORD is not set to the record (RIFLE-RANGE-F-r0004)');

const CELLS = ['F1st', 'F1cr', 'F1pr', 'F2st', 'F2cr', 'F2pr', 'F3st', 'F3cr', 'F3pr'];
const TRIALS = CELLS.flatMap((c) => [1, 2, 3].map((t) => `F-M4-${c}-${t}`));
const THIN = ['F-M4-F1cr-2', 'F-M4-F1st-2', 'F-M4-F1st-3', 'F-M4-F2st-1', 'F-M4-F2st-2', 'F-M4-F2st-3'];

interface Row { n: number; clock: number; trigger: number; mag: number; weaponState: number; dot: number; b105c: number; mount: number; posture: number }
function trial(dir: string, name: string): Row[] {
  const lines = readFileSync(join(dir, 'trials', `${name}.round.tsv`), 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
  const head = lines[0]!.split('\t');
  const col = (k: string): number => { const i = head.indexOf(k); if (i < 0) throw new Error(`${name}: no column ${k}`); return i; };
  const c = { n: col('n'), clock: col('clock'), trigger: col('trigger'), mag: col('mag'), ws: col('weapon_state'), dot: col('aim_dot'), b: col('b105c'), mount: col('mount'), posture: col('posture') };
  return lines.slice(1).map((l) => l.split('\t')).map((f) => ({
    n: Number(f[c.n]), clock: Number(f[c.clock]), trigger: Number(f[c.trigger]), mag: Number(f[c.mag]), weaponState: Number(f[c.ws]),
    dot: Number(f[c.dot]), b105c: Number(f[c.b]), mount: Number(f[c.mount]), posture: Number(f[c.posture]),
  })).filter((r) => r.n >= -1);
}

/** The ask, the round and the round's dot (and the update before) of one trial. */
function scored(rows: Row[]): { ask: Row; round: Row; before: Row; rounds: number } {
  const ask = rows.find((r) => r.trigger !== 0)!;
  const fired = rows.filter((r, i) => i > 0 && r.mag === rows[i - 1]!.mag - 1);
  const round = fired[0]!;
  return { ask, round, before: rows[rows.indexOf(round) - 1]!, rounds: fired.length };
}

/** The port's raise wait in seconds: from the update the raise is asked (the press's second read) to the round. */
function portWaitSeconds(): number {
  const quad = (p: number[]): WorldPoly => ({ modelName: 'worldmodel', path: 'worldmodel/q', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(p) });
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const polys = [quad([-50, 0, -30, 50, 0, -30, 50, 50, -30, -50, 50, -30])];
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  const g: Grid = buildGrid(params, [], [], polys, owners);
  const raise = new WeaponRaise();                                            // lowered: a state load's rifle (443 fact 1)
  const fire = new Fire({ grid: () => g, aim: () => ({ eye: [0, 20, 0], far: [0, 20, -1000] }), raiseRefused: () => raise.weight() < 1 },
    { ...DEFAULT_RIFLE, magazine: 100, fireWait: 10 }, undefined, () => 0.5);
  let ask = -1, round = -1;
  for (let f = 0; f < 20 && round < 0; f++) {
    if (f === 0 && fire.pull()) round = f;
    const held = fire.padHeldRead(GAME_FRAME_DT);
    if (held && ask < 0) ask = f;                                             // the raise asked up (the held answer)
    raise.frame(GAME_FRAME_DT, { trigger: held, aiming: false });
    if (fire.update(GAME_FRAME_DT) > 0 && round < 0) round = f;
  }
  expect(ask, 'the port asks the raise').toBeGreaterThanOrEqual(0);
  expect(round - ask, 'the port: RAISE_REFUSAL_FRAMES game frames from the ask').toBe(RAISE_REFUSAL_FRAMES);
  return (round - ask) * GAME_FRAME_DT;
}

describe.skipIf(!present)('LATER 1485 against RIFLE-RANGE-F-r0004 (capture-scored; external record)', () => {
  const dir = RECORD_DIR as string;

  it('every trial: one round, on the first update at least the port\'s raise wait past the ask (2 updates; 3 across a short one)', () => {
    const wait = portWaitSeconds();
    const gaps: Record<string, number> = {};
    for (const name of TRIALS) {
      const rows = trial(dir, name);
      const { ask, round, rounds } = scored(rows);
      expect(rounds, `${name}: one round`).toBe(1);
      expect(ask.weaponState, `${name}: the raise asked on the trigger's first update (2 -> 17)`).toBe(17);
      const firstPast = rows.find((r) => r.n > ask.n && r.clock - ask.clock >= wait - 2e-3)!;
      expect(round.n, `${name}: the round on the first update past ${wait.toFixed(4)} s`).toBe(firstPast.n);
      gaps[name] = round.n - ask.n;
    }
    expect(Object.entries(gaps).filter(([, g]) => g !== 2)).toEqual([['F-M4-F1st-1', 3]]);
  });

  it("HandleFireWeapon's gate passed in every trial: target bit set, not mounted, outside prone the dot over 0.9 on the round's update", () => {
    for (const name of TRIALS) {
      const rows = trial(dir, name);
      for (const r of rows) {
        expect(r.b105c & 4, `${name} row ${r.n}: body+0x105c & 4`).toBe(4);
        expect(r.mount, `${name} row ${r.n}: mount +0xeb8`).toBe(0);
      }
      const { round } = scored(rows);
      if (round.posture !== 2) expect(round.dot, `${name}: dot on the round's update`).toBeGreaterThan(0.9);
    }
  });

  it("the six thin-margin trials cross 0.9 only on the round's own update: a gate on the previous update's direction would drop them", () => {
    const thin = TRIALS.filter((name) => {
      const { round, before } = scored(trial(dir, name));
      return round.posture !== 2 && before.dot <= 0.9 && round.dot > 0.9;
    });
    expect(thin.sort()).toEqual([...THIN].sort());
    const lowest = Math.min(...THIN.map((name) => scored(trial(dir, name)).round.dot));
    expect(lowest).toBeCloseTo(0.9031, 4);
  });
});
