// @vitest-environment node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import {
  flattenScene, itemClass, parseSceneGraph, transformPoint, weaponLibrary, type CollisionOwner, type GridParams, type MotionClip, type WorldPoly,
} from '@s2u/scene';
import type { LoadedBody } from '../src/body';
import { Animator, PLAY_CLIPS, type MoverSnapshot } from '../src/animator';
import { heldSkeleton, mountMatrix } from '../src/heldItem';
import { loadMap } from '../src/loadMap';
import { clipsFromPack, motionTableFromArchive, type MotionTable } from '../src/motionTable';
import { groundGrid, moverSnapshot, packGround, Walker } from '../src/mover';
import { actorToWorld, bodySkeleton } from '../src/play';
import { FIRE_VERSIONS, PISTOL_FIRE_VERSIONS, WEAPON_CLIPS, WeaponPose } from '../src/weaponPose';
import {
  frameOf, fromWorldAxes, gaitRowAt, GAIT_STILL_STICK, poseRowAt, toWorldAxes, twistPivots, WEAPON_POINTS_BLEND_ERROR_READING, WEAPON_POINTS_GAIT_ERROR_READING,
  WEAPON_POINTS_GAIT_READING, WEAPON_POINTS_READING, weaponPoints, weaponPointsBody, type GaitRow, type NodeFrame, type PoseHand, type PoseRow,
  type PoseStance, type Vec3, type WeaponPointsGaitTable, type WeaponPointsTable,
} from '../src/weaponPoints';

/**
 * LATER 1578 B, THE POSE TABLE (`../src/weaponPoints`): the held weapon's two points -- its `aimpoint` and `firepoint`,
 * the offsets from the feet the original caches as `+0x14a0` / `+0x14b0` (UpdateAimParams r0004 `FUN_005e6c20` ->
 * `FUN_005e7100`, D4:L536056-536073, D4:L536222-536296) -- computed from what the page and the room both hold (the hand,
 * the stance, the eased raise weight, the held model's name, the yaw), by a table of the PORT's pose.
 *
 * The disc half REGENERATES `WEAPON_POINTS_READING` and fails when the committed table differs: the page's own body as
 * `Play.setBody` builds it (`heldSkeleton(bodySkeleton(MP2's body))`), its `Animator` (draws at 0, as the room's poser)
 * and the Fire layer (`WeaponPose.fireLayer` at `fireWeight` = `aimWeight` = the row's weight, as `Play.frame` feeds
 * them), pitch 0 (the twist's direction is the model's forward: no turn), still, per hand x stance x weight, at the idle's
 * first key (the sample of least frame over one whole cycle after a 3 s settle); the held node's frame as the page draws
 * it (`mountMatrix` 'hand' with `Animator.heldLocal`), `spinelo`, `spinehi` and `skel_root`'s origins; every `WEAP_GEO`
 * model's own `aimpoint` and `firepoint` (`weaponLibrary(...).decode`'s points, the names exact), the same over every map
 * archive that holds it. Then it holds the function to the posed skeleton (at the rows and between them) and the
 * world-axes turn to `play.ts`' `actorToWorld`. Skipped -- and said so -- without the dev disc; `WEAPON_POINTS_OUT` writes
 * the regenerated table's literal.
 *
 * The disc-free half compares the committed table with every pose the console logged (`LOGGED`) and states each
 * difference; it fits nothing.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const NEEDS = ['RUN/MP2.ZDB', 'RUN/MOTION_P.ZAR', 'RUN/READERC.ZAR'];
const HAVE_DISC = DISC !== '' && NEEDS.every((p) => existsSync(join(DISC, p)));
const read = (p: string): Uint8Array => new Uint8Array(readFileSync(join(DISC, p)));

const DT = 1 / 60;
/** The settle before the cycle is sampled, and the cycle (the longest still idle, `seal_stand`'s 16 keys, is 6 s). */
const WARM_STEPS = 180, CYCLE_STEPS = 400;
const HANDS: readonly PoseHand[] = ['rifle', 'pistol'];
const STANCES: readonly PoseStance[] = ['stand', 'crouch', 'prone'];
/** The table's stored precision (5 places) and float noise: what "the committed table differs" means. */
const SAME = 1.5e-5;
/** A point through the stored frame: 3 x 5e-6 x the farthest model point (the M82A1A's firepoint, 10.5) and the place. */
const POINT_SAME = 2e-4;

type Num3 = [number, number, number];
const sub = (a: readonly number[], b: readonly number[]): Num3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const len = (v: readonly number[]): number => Math.hypot(v[0]!, v[1]!, v[2]!);
const f3 = (v: readonly number[]): string => `(${v.map((x) => x.toFixed(3)).join(', ')})`;

// ---------------------------------------------------------------------------------------------------------------
// The console's logged words (r0004 on PCSX2; offsets from the feet in WORLD axes, as `+0x14a0` aimpoint and `+0x14b0`
// firepoint are kept) and the heading each was logged at. Every one is with the rifle up (W = 1 by the rows' envelope).
// None logged the item: the PRONE-WALL row fits the M4A1 (`m4Acarbine`) to the words' own rounding and the M4A1 SD's
// firepoint 2.3 u off, so all are compared with the M4A1.
// ---------------------------------------------------------------------------------------------------------------
interface Logged {
  id: string; src: string; stance: PoseStance; heading: number; aim: Num3 | null; fire: Num3;
  /** What the original laid on the pose that the table leaves out (the twist, PitchAnim, runs standing and crouched). */
  twist: string;
}
const WALLS = 'agent-mail pilot/walls';
const LOGGED: readonly Logged[] = [
  { id: 'SNAP-TICKS f0', src: `${WALLS}/L1578-snap-law-read-atlas.md, CAPTURE CHECK (08:07:57Z, record fa5b3348)`, stance: 'stand', heading: 180,
    aim: [-1.77, 15.22, 5.48], fire: [-1.24, 14.64, 13.45], twist: 'parked level; T not logged' },
  { id: 'SNAP-YAW2 y15.7 rest', src: `${WALLS}/L1578-snap-law-read-atlas.md, CAPTURE CHECK 5 (record 7af93763)`, stance: 'stand', heading: 164.3,
    aim: [-3.328, 15.083, 4.832], fire: [-4.939, 14.184, 12.616], twist: 'at a wall, the resolve probe set the rest; T not logged' },
  { id: 'SNAP-YAW-TICKS y30.7 f36 rest', src: `${WALLS}/L1578-snap-law-read-atlas.md, CAPTURE CHECK 3 (record b98cae7e)`, stance: 'stand', heading: 149.3,
    aim: [-4.361, 15.087, 3.877], fire: [-8.028, 14.203, 10.932], twist: 'at a wall; T not logged' },
  { id: 'SNAP-YAW2 y45.8 rest', src: `${WALLS}/L1578-snap-law-read-atlas.md, CAPTURE CHECK 5 (record 7af93763)`, stance: 'stand', heading: 134.2,
    aim: [-5.189, 15.043, 1.74], fire: [-11.993, 13.696, 5.726], twist: 'at a wall 45.8 deg off; T not logged' },
  { id: 'PRONE-WALL p2 rest', src: `${WALLS}/L1578-snap-law-read-atlas.md, CAPTURE CHECK 4 (record c2217c84)`, stance: 'prone', heading: 180,
    aim: [-1.69, 2.73, 5.98], fire: [-1.64, 2.82, 13.98], twist: 'none: PitchAnim does not run prone (D:L465123)' },
  { id: 'MIRROR f0 heading 150', src: `${WALLS}/L1578-PREDICTIONS-seat-walls.md, L1578-MIRROR-r0004 (PC 4)`, stance: 'stand', heading: 150,
    aim: null, fire: [-7.5, 14.85, 11.1], twist: 'before the push; T not logged' },
  { id: 'MIRROR f0 heading 210', src: `${WALLS}/L1578-PREDICTIONS-seat-walls.md, L1578-MIRROR-r0004 (PC 4)`, stance: 'stand', heading: 210,
    aim: null, fire: [5.24, 13.89, 12.53], twist: 'before the push; T not logged' },
  { id: 'PULLIN (b) D30', src: `${WALLS}/L1578-PREDICTIONS-seat-walls.md, PC 2 legs (b)-(e) (record 5e99cb2e)`, stance: 'stand', heading: 180,
    aim: null, fire: [-0.89, 15.45, 13.26], twist: 'turned up toward T on the wall 30 u out (y 116.16)' },
  { id: 'PULLIN (b) D15', src: `${WALLS}/L1578-PREDICTIONS-seat-walls.md, PC 2 legs (b)-(e) (record 5e99cb2e)`, stance: 'stand', heading: 180,
    aim: null, fire: [-0.12, 17.66, 12.38], twist: 'turned up toward T on the wall 15 u out (y 118.58)' },
];
/** Logged forward parts only (`+0x14b0` z at heading 180): PC 4's L1578-WEAPONLINE-PUSH f0 rows (PREDICTIONS, "PC 4 CSV check"). */
const LOGGED_REACH: readonly { id: string; stance: PoseStance; reach: readonly [number, number] }[] = [
  { id: 'WEAPONLINE-PUSH f0 standing', stance: 'stand', reach: [13.5, 13.52] },
  { id: 'WEAPONLINE-PUSH f0 crouched', stance: 'crouch', reach: [11.65, 11.65] },
];
/** The model every logged row is compared with (above), and the pistol's for the disc half's bands. */
const LOGGED_MODEL = 'm4Acarbine';
const BAND_MODEL: Readonly<Record<PoseHand, string>> = { rifle: LOGGED_MODEL, pistol: 'a_mark23' };

/** Barrel pitch and yaw (degrees; yaw + to the body's left) of the aimpoint -> firepoint line in the body frame. */
function barrel(aim: readonly number[], fire: readonly number[]): { pitch: number; yaw: number } {
  const d = sub(fire, aim);
  return { pitch: (Math.atan2(d[1], Math.hypot(d[0], d[2])) * 180) / Math.PI, yaw: (Math.atan2(-d[0], -d[2]) * 180) / Math.PI };
}

/** Rodrigues: `v` turned by `a` radians about the unit `n`. */
function rot(v: readonly number[], n: readonly number[], a: number): Num3 {
  const c = Math.cos(a), s = Math.sin(a), d = n[0]! * v[0]! + n[1]! * v[1]! + n[2]! * v[2]!;
  const x: Num3 = [n[1]! * v[2]! - n[2]! * v[1]!, n[2]! * v[0]! - n[0]! * v[2]!, n[0]! * v[1]! - n[1]! * v[0]!];
  return [v[0]! * c + x[0] * s + n[0]! * d * (1 - c), v[1]! * c + x[1] * s + n[1]! * d * (1 - c), v[2]! * c + x[2] * s + n[2]! * d * (1 - c)];
}

/**
 * A DIAGNOSTIC: the aim twist's closed form (LATER 1578's twist read s2.2; lane-twist-a's r0004 re-read: X' = p_lo +
 * R(0.2 s)(p_hi - p_lo) + R(s)(X - p_hi) about n = forward x dir, s = W sin(theta), the forward turned TOWARD dir), W 1,
 * about `piv`, toward the direction `pitch` (+ up) / `yaw` (+ left), degrees.
 */
function twistTurn(p: Vec3, piv: { spinelo: Vec3; spinehi: Vec3 }, pitch: number, yaw: number): Num3 {
  const P = (pitch * Math.PI) / 180, Y = (yaw * Math.PI) / 180;
  const dir: Num3 = [-Math.sin(Y) * Math.cos(P), Math.sin(P), -Math.cos(Y) * Math.cos(P)];
  const ax: Num3 = [dir[1], -dir[0], 0];                         // (0, 0, -1) x dir
  const s = Math.hypot(ax[0], ax[1]);
  if (s < 1e-12) return [p[0], p[1], p[2]];
  const n: Num3 = [ax[0] / s, ax[1] / s, 0];
  const hiLo = rot(sub(piv.spinehi, piv.spinelo), n, 0.2 * s), xHi = rot(sub(p, piv.spinehi), n, s);
  return [piv.spinelo[0] + hiLo[0] + xHi[0], piv.spinelo[1] + hiLo[1] + xHi[1], piv.spinelo[2] + hiLo[2] + xHi[2]];
}

/** The one twist-shaped turn (its direction's two angles, by a grid; nothing else free) taking `port` nearest `logged`. */
function solveTurn(port: { aim: Vec3; fire: Vec3 }, piv: { spinelo: Vec3; spinehi: Vec3 }, logged: { aim: Vec3; fire: Vec3 }):
  { before: number; after: number; pitch: number; yaw: number; turn: number } {
  const rms = (p: number, y: number): number => {
    const e = [...sub(logged.aim, twistTurn(port.aim, piv, p, y)), ...sub(logged.fire, twistTurn(port.fire, piv, p, y))];
    return Math.sqrt(e.reduce((a, v) => a + v * v, 0) / e.length);
  };
  let best = { e: rms(0, 0), p: 0, y: 0 }, step = 4;
  for (let round = 0; round < 8; round++, step /= 4) {
    const c = best;
    for (let i = -10; i <= 10; i++) for (let j = -10; j <= 10; j++) {
      const e = rms(c.p + i * step, c.y + j * step);
      if (e < best.e) best = { e, p: c.p + i * step, y: c.y + j * step };
    }
  }
  const theta = Math.acos(Math.cos((best.p * Math.PI) / 180) * Math.cos((best.y * Math.PI) / 180));
  return { before: rms(0, 0), after: best.e, pitch: best.p, yaw: best.y, turn: (Math.sin(theta) * 180) / Math.PI };
}

describe('LATER 1578 B: the pose table, the function (no disc)', () => {
  const t = WEAPON_POINTS_READING;

  it('has one row per hand x stance x weight, the weights rising from 0 to 1, and a model entry with both or either point', () => {
    expect(t.weights[0]).toBe(0);
    expect(t.weights[t.weights.length - 1]).toBe(1);
    for (let k = 1; k < t.weights.length; k++) expect(t.weights[k]!).toBeGreaterThan(t.weights[k - 1]!);
    for (const h of HANDS) for (const s of STANCES) expect(t.poses[h][s]).toHaveLength(t.weights.length);
    expect(Object.keys(t.models).length).toBeGreaterThan(0);
    // the M4A1's points as WEAP_GEO holds them (research 79 s2.2: the barrel along +x), 8.0 apart
    const m4 = t.models[LOGGED_MODEL]!;
    expect(len(sub(m4.fire!, m4.aim!))).toBeCloseTo(8, 4);
  });

  it('is the row at each table weight, a straight lerp between rows, clamped outside [0, 1]', () => {
    for (const h of HANDS) for (const s of STANCES) {
      const rows = t.poses[h][s];
      t.weights.forEach((w, k) => expect(poseRowAt(h, s, w)).toEqual(rows[k]));
      expect(poseRowAt(h, s, -0.5)).toEqual(rows[0]);
      expect(poseRowAt(h, s, 7)).toEqual(rows[rows.length - 1]);
      const w = (t.weights[1]! + t.weights[2]!) / 2, mid = poseRowAt(h, s, w);
      const a = rows[1]!, b = rows[2]!;
      for (const key of ['x', 'y', 'z', 't'] as const) {
        for (let i = 0; i < 3; i++) expect(mid.node[key][i]).toBeCloseTo((a.node[key][i]! + b.node[key][i]!) / 2, 12);
      }
      for (let i = 0; i < 3; i++) expect(twistPivots(h, s, w).spinehi[i]).toBeCloseTo((a.spinehi[i]! + b.spinehi[i]!) / 2, 12);
    }
  });

  it('turns the body-frame points into world axes by the yaw as play.ts actorToWorld does, and back', () => {
    for (const yaw of [0, 37.5, 90, 180, 251, -30]) {
      for (const h of HANDS) for (const s of STANCES) {
        const body = weaponPointsBody(h, s, 0.8, LOGGED_MODEL)!;
        const world = weaponPoints(h, s, 0.8, LOGGED_MODEL, yaw)!;
        const ref = actorToWorld([0, 0, 0], yaw, body.fire as Num3);
        for (let i = 0; i < 3; i++) expect(world.fire![i]).toBeCloseTo(ref[i]!, 10);
        const back = fromWorldAxes(yaw, toWorldAxes(yaw, body.aim!));
        for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(body.aim![i]!, 10);
      }
    }
  });

  it('finds a model case aside, gives null for a model it does not hold, and null for a point a model names none of', () => {
    expect(weaponPointsBody('rifle', 'stand', 1, 'IW80A2')).toEqual(weaponPointsBody('rifle', 'stand', 1, 'iw80a2'));
    expect(weaponPointsBody('rifle', 'stand', 1, 'IW80A2')).not.toBeNull();
    expect(weaponPointsBody('rifle', 'stand', 1, 'no_such_gun')).toBeNull();
    // the RPG-7 spells its muzzle `firepont`: the original's name lookup (`FUN_005a60d0`, the string "firepoint") finds none
    const rpg = weaponPointsBody('rifle', 'stand', 1, 'RPG7')!;
    expect(rpg.fire).toBeNull();
    expect(rpg.aim).not.toBeNull();
  });

  it("against the console's logged words: prone to the words' own rounding; every other difference stated (nothing fitted)", () => {
    const lines: string[] = [];
    for (const r of LOGGED) {
      const port = weaponPointsBody('rifle', r.stance, 1, LOGGED_MODEL)!;
      const fire = fromWorldAxes(r.heading, r.fire), aim = r.aim ? fromWorldAxes(r.heading, r.aim) : null;
      const dF = sub(fire, port.fire!), dA = aim ? sub(aim, port.aim!) : null;
      const reachD = -fire[2] - -port.fire![2];
      const bl = aim ? barrel(aim, fire) : null, bp = barrel(port.aim!, port.fire!);
      lines.push(`${r.id} [${r.stance}, heading ${r.heading}; ${r.twist}]: logged body-frame F ${f3(fire)} A ${aim ? f3(aim) : '-'}; `
        + `table F ${f3(port.fire!)} A ${f3(port.aim!)}; logged - table F ${f3(dF)} |${len(dF).toFixed(3)}| reach ${reachD >= 0 ? '+' : ''}${reachD.toFixed(3)}`
        + (dA ? `; A ${f3(dA)} |${len(dA).toFixed(3)}|` : '')
        + (bl ? `; barrel pitch ${bl.pitch.toFixed(2)} v ${bp.pitch.toFixed(2)}, yaw ${bl.yaw.toFixed(2)} v ${bp.yaw.toFixed(2)} deg` : ''));
      for (const v of [...dF, ...(dA ?? [])]) expect(Number.isFinite(v)).toBe(true);
      // The anchor: prone, where no twist is laid on either side, the table is the console's pose within the words' 0.005
      if (r.stance === 'prone') for (const v of [...dF, ...dA!]) expect(Math.abs(v)).toBeLessThanOrEqual(0.006);
    }
    for (const r of LOGGED_REACH) {
      const reach = -weaponPointsBody('rifle', r.stance, 1, LOGGED_MODEL)!.fire![2];
      lines.push(`${r.id}: logged reach ${r.reach.join('-')}, table ${reach.toFixed(3)}; logged - table ${(r.reach[0] - reach).toFixed(3)}..${(r.reach[1] - reach).toFixed(3)}`);
    }
    console.log(`LATER 1578 B, the table against the logged words (M4A1, W = 1):\n${lines.join('\n')}`);
  });

  it("a DIAGNOSTIC of the standing difference's cause: one twist-shaped turn about the rows' own pivots takes the table to each standing row", () => {
    // What it shows: the difference has the twist's SHAPE (`solveTurn`); nothing in the table is changed by it.
    const piv = twistPivots('rifle', 'stand', 1), port = weaponPointsBody('rifle', 'stand', 1, LOGGED_MODEL)!;
    const lines: string[] = [];
    for (const r of LOGGED.filter((q) => q.stance === 'stand' && q.aim)) {
      const t = solveTurn({ aim: port.aim!, fire: port.fire! }, piv, { aim: fromWorldAxes(r.heading, r.aim!), fire: fromWorldAxes(r.heading, r.fire) });
      lines.push(`${r.id}: untwisted rms ${t.before.toFixed(3)} -> ${t.after.toFixed(3)} u after a turn of ${t.turn.toFixed(2)} deg `
        + `(dir ${t.pitch.toFixed(2)} deg pitch, + up; ${t.yaw.toFixed(2)} deg yaw, + left)`);
      expect(t.after, r.id).toBeLessThanOrEqual(0.07);
      expect(t.after, r.id).toBeLessThan(t.before / 4);
    }
    console.log(`LATER 1578 B, the standing rows as the table plus one twist-shaped turn (a diagnostic, W 1, the read's s = sin theta):\n${lines.join('\n')}`);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// THE GAIT (the coordinator's brief after PC 1's walk-in, mail lines 8951 and 8956): the raised walk and run.
// ---------------------------------------------------------------------------------------------------------------
/**
 * PC 1's logged means (r0004 on PCSX2, M51's guardwall, slot 18; the item measured by its model's bounds: the M4A1 SD;
 * seat-shadow's means over every frame of each window, all trials pooled, 2026-12-14T06:29:18Z, mail line 8956; the
 * walk-in read by lane-mover-8, line 8951): `+0x14a0` and `+0x14b0` in world axes, `*(+0x2e8)`'s y, the window's largest
 * one-word spread, the look's pitch and what `+0x1470` held there (the capture's 05:59Z line). The heading is INFERRED
 * from the walk's `+0x64` (-60.80, 0, 13.57): the quat's mean was not posted.
 */
const PC1_HEADING = (Math.atan2(60.8, -13.57) * 180) / Math.PI;
const PC1_MODEL = 'm4Acarbine_sd';
const LOGGED_GAIT: readonly { id: string; stick: number; look: string; aim: Num3; fire: Num3; root: number; spread: number }[] = [
  { id: 'L3 hold, FULL stick', stick: 1, look: '-9.2 (T on the guardwall, +0x105f bit 1)', aim: [-6.144, 14.013, 0.014], fire: [-13.748, 12.32, 1.829], root: 10.0195, spread: 1.01 },
  { id: 'L3 hold, HALF stick (0.376)', stick: 0.376, look: '-9.2 (T on the guardwall)', aim: [-5.039, 14.59, -0.936], fire: [-12.692, 13.334, 1.021], root: 10.3702, spread: 1.06 },
  { id: 'L3 hold, FULL stick', stick: 1, look: '+20.3 (T above the wall, normal (0.965, 0, 0.263), bit 1 clear)', aim: [-4.559, 16.308, -0.346], fire: [-12.015, 18.599, 1.426], root: 10.0195, spread: 0.83 },
  { id: 'L3 hold, FULL stick', stick: 1, look: '-20.5 (T on the floor, normal (0, 1, 0))', aim: [-5.806, 14.759, 0.339], fire: [-13.396, 14.223, 2.802], root: 10.0195, spread: 0.69 },
  { id: 'L1 hold, STILL (rest d 16.08)', stick: 0, look: '-9.2', aim: [-8.102, 14.591, -0.025], fire: [-15.729, 13.237, 1.971], root: 10.7969, spread: 0.18 },
];

describe('LATER 1578 B, THE GAIT: the raised walk and run (no disc)', () => {
  const g = WEAPON_POINTS_GAIT_READING;

  it('has a cycle of phases per hand x stance x weight x stick: the stand rows by stick 0.1 to 1.0, the crouch walk and the crawl one each', () => {
    expect(g.weights).toEqual([0, 0.5, 1]);
    expect(g.phases).toBe(12);
    for (const h of HANDS) for (const s of STANCES) {
      expect(g.gaits[h][s]).toHaveLength(g.weights.length);
      for (const rows of g.gaits[h][s]) {
        expect(rows.map((r) => r.stick)).toEqual(s === 'stand' ? [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1] : s === 'crouch' ? [0.5] : [1]);
        for (const r of rows) expect(r.frames).toHaveLength(g.phases);
      }
    }
  });

  it("is the stored frame at a stored stick, weight and phase, wraps the phase, gives the cycle's mean with no phase, the still table under the dead zone", () => {
    const rows = g.gaits.rifle.stand[2]!, r = rows[9]!;
    const close = (a: NodeFrame, b: NodeFrame): void => {
      for (const k of ['x', 'y', 'z', 't'] as const) for (let i = 0; i < 3; i++) expect(a[k][i]).toBeCloseTo(b[k][i]!, 10);
    };
    for (let j = 0; j < g.phases; j++) close(gaitRowAt('rifle', 'stand', 1, { stick: 1, phase: j / g.phases }).node, frameOf(r.frames[j]!));
    close(gaitRowAt('rifle', 'stand', 1, { stick: 1, phase: 1 + 3 / g.phases }).node, frameOf(r.frames[3]!));
    close(gaitRowAt('rifle', 'stand', 1, { stick: 1, phase: -0.25 }).node, frameOf(r.frames[9]!));
    const mean = gaitRowAt('rifle', 'stand', 1, { stick: 1, phase: null }).node;
    for (let i = 0; i < 3; i++) expect(mean.t[i]).toBeCloseTo(r.frames.reduce((a, f) => a + f[9 + i]!, 0) / g.phases, 10);
    close(gaitRowAt('rifle', 'stand', 1, { stick: 0.05, phase: 0 }).node, frameOf(rows[0]!.frames[0]!));   // under the first row: its row
    expect(GAIT_STILL_STICK).toBe(0.03);
    expect(weaponPointsBody('rifle', 'stand', 1, PC1_MODEL, { stick: 0.02, phase: 0 })).toEqual(weaponPointsBody('rifle', 'stand', 1, PC1_MODEL));
    expect(weaponPointsBody('rifle', 'stand', 1, PC1_MODEL, { stick: 1, phase: null })).not.toEqual(weaponPointsBody('rifle', 'stand', 1, PC1_MODEL));
    const w = weaponPoints('rifle', 'stand', 1, PC1_MODEL, 33, { stick: 0.7, phase: 0.4 })!, b = weaponPointsBody('rifle', 'stand', 1, PC1_MODEL, { stick: 0.7, phase: 0.4 })!;
    for (let i = 0; i < 3; i++) expect(w.fire![i]).toBeCloseTo(toWorldAxes(33, b.fire!)[i]!, 10);
  });

  it("scores PC 1's holds: the table (the gait's cycle mean, W 1, the M4A1 SD, untwisted) against the logged means; the root to the word; the twist's share stated", () => {
    const lines: string[] = [];
    for (const r of LOGGED_GAIT) {
      const gait = r.stick > 0 ? { stick: r.stick, phase: null } : null;
      const port = weaponPointsBody('rifle', 'stand', 1, PC1_MODEL, gait)!, piv = twistPivots('rifle', 'stand', 1, gait);
      const aim = fromWorldAxes(PC1_HEADING, r.aim), fire = fromWorldAxes(PC1_HEADING, r.fire);
      const dF = sub(port.fire!, fire), dA = sub(port.aim!, aim), bl = barrel(aim, fire), bp = barrel(port.aim!, port.fire!);
      const t = solveTurn({ aim: port.aim!, fire: port.fire! }, piv, { aim, fire });
      lines.push(`${r.id}, look ${r.look}: table - logged F ${f3(dF)} |${len(dF).toFixed(3)}| reach ${(-port.fire![2] - -fire[2]).toFixed(3)}; `
        + `A ${f3(dA)} |${len(dA).toFixed(3)}|; barrel pitch ${bp.pitch.toFixed(2)} v ${bl.pitch.toFixed(2)}, yaw ${bp.yaw.toFixed(2)} v ${bl.yaw.toFixed(2)} deg; `
        + `root ${piv.root[1].toFixed(4)} v ${r.root} (${(piv.root[1] - r.root).toFixed(4)}); the twist's share: one turn of ${t.turn.toFixed(2)} deg `
        + `(dir ${t.pitch.toFixed(2)} up, ${t.yaw.toFixed(2)} left) takes rms ${t.before.toFixed(3)} -> ${t.after.toFixed(3)} (logged spread ${r.spread})`);
      for (const v of [...dF, ...dA]) expect(Number.isFinite(v)).toBe(true);
      // the root agrees with the word where a row sits on the stick (full stick, still); the half stick is a lerp of two rows
      expect(Math.abs(piv.root[1] - r.root), r.id).toBeLessThanOrEqual(r.stick === 0 || r.stick === 1 ? 0.001 : 0.02);
    }
    console.log(`LATER 1578 B, THE GAIT against PC 1's means (heading ${PC1_HEADING.toFixed(2)} inferred; body frame, -z ahead; reach + = table further):\n${lines.join('\n')}`);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The disc half: the table regenerated.
// ---------------------------------------------------------------------------------------------------------------
/** A walker on one flat floor (`airborneBloom.test.ts`' `flatWalker`): the gait's own snapshot, as the page's walk makes it. */
function flatWalker(): Walker {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const w = new Walker(groundGrid(packGround(params, [floor], owners)));
  w.place(0, 20, 0);
  w.settle();
  return w;
}

/** The gait row's rounded store: a frame's 12 numbers (x, y, z, t), 4 places. */
const r4 = (v: number): number => { const x = Math.round(v * 1e4) / 1e4; return x === 0 ? 0 : x; };
const GAIT_SAME = 1.2e-4;

interface Walked { frames: number[][]; lo: Num3[]; hi: Num3[]; root: Num3[]; posture: string; clips: string[]; speed: number; m: number }

/**
 * The page's own body walking: the `Walker` on a flat floor driven straight ahead at `stick` (its `ground` and speed the
 * walk's own; `raised` with a weight), its `moverSnapshot` stepping the `Animator` with the Fire layer at `weight` (pitch
 * 0, no twist), 60 Hz; after the stance is reached and the gait settled, the held node's frame (as drawn), the pivots and
 * the root at each of `phases` (the play's shared phase, `Animator.drawnPlay`), each the lerp of the two ticks around it.
 */
function walk(env: Env, hand: PoseHand, stance: PoseStance, weight: number, stick: number, phases: readonly number[]): Walked {
  const w = flatWalker();
  w.stance = stance;
  w.raised = weight > 0;
  const sk = heldSkeleton(bodySkeleton(env.body));
  const anim = new Animator(sk, env.clips, env.table, { random: () => 0 });
  const wp = new WeaponPose(env.byName, env.table);
  anim.setWeapon(hand);
  wp.item = hand;
  anim.addPoseLayer(wp.fireLayer);
  anim.addPoseLayer(wp.reloadLayer);
  const tick = (forward: number): void => {
    w.tick({ forward, right: 0, boost: false });
    wp.fireWeight = weight; wp.step(DT);
    anim.step(DT, { ...moverSnapshot(w, null, 0, 0), pitch: 0, aimWeight: weight });
    sk.update();
  };
  for (let i = 0; i < 240; i++) tick(0);
  for (let i = 0; i < 120; i++) tick(stick);
  const lo = sk.indexOf('spinelo'), hi = sk.indexOf('spinehi'), root = sk.indexOf('skel_root');
  const at = (i: number): Num3 => { const m = sk.world[i]!; return [m[12]!, m[13]!, m[14]!]; };
  const snap = (): { p: number; m: number[]; lo: Num3; hi: Num3; root: Num3 } => {
    const m = mountMatrix(sk, hand, 'hand', null, anim.heldLocal(hand));
    if (!m) throw new Error(`no ${hand} node posed`);
    return { p: anim.drawnPlay()!.phase, m: [m[0]!, m[1]!, m[2]!, m[4]!, m[5]!, m[6]!, m[8]!, m[9]!, m[10]!, m[12]!, m[13]!, m[14]!], lo: at(lo), hi: at(hi), root: at(root) };
  };
  const out: Walked = { frames: [], lo: [], hi: [], root: [], posture: w.posture, clips: [], speed: Math.hypot(w.state.vx, w.state.vz), m: Math.abs(w.ground.forward) };
  const clips = new Set<string>();
  const want = phases.map(() => null as null | { m: number[]; lo: Num3; hi: Num3; root: Num3 });
  let prev = snap();
  for (let i = 0; i < 900 && want.some((x) => x === null); i++) {
    tick(stick);
    clips.add((anim.stats() as unknown as { clip: string }).clip);
    const cur = snap();
    const a = prev.p, b = cur.p < prev.p ? cur.p + 1 : cur.p;
    phases.forEach((ph, k) => {
      if (want[k]) return;
      for (const target of [ph, ph + 1]) {
        if (target < a || target > b || b <= a) continue;
        const f = (target - a) / (b - a), mix = <T extends number[]>(u: T, v: T): T => u.map((x, j) => x + (v[j]! - x) * f) as T;
        want[k] = { m: mix(prev.m, cur.m), lo: mix(prev.lo, cur.lo), hi: mix(prev.hi, cur.hi), root: mix(prev.root, cur.root) };
        return;
      }
    });
    prev = cur;
  }
  if (want.some((x) => x === null)) throw new Error(`${hand} ${stance} W ${weight} stick ${stick}: the phases were not all crossed`);
  for (const x of want) { out.frames.push(x!.m); out.lo.push(x!.lo); out.hi.push(x!.hi); out.root.push(x!.root); }
  out.clips = [...clips];
  return out;
}

const meanOf = (vs: readonly Num3[]): Num3 => [0, 1, 2].map((i) => vs.reduce((a, v) => a + v[i]!, 0) / vs.length) as Num3;
const pointThrough = (f: readonly number[], p: readonly number[]): Num3 => [
  f[0]! * p[0]! + f[3]! * p[1]! + f[6]! * p[2]! + f[9]!, f[1]! * p[0]! + f[4]! * p[1]! + f[7]! * p[2]! + f[10]!, f[2]! * p[0]! + f[5]! * p[1]! + f[8]! * p[2]! + f[11]!,
];

/** The regenerated gait table as the literal `WEAPON_POINTS_GAIT_READING` holds (written to `WEAPON_POINTS_GAIT_OUT`). */
function gaitLiteral(t: WeaponPointsGaitTable): string {
  const v = (a: readonly number[]): string => `[${a.map(r4).join(', ')}]`;
  const row = (r: GaitRow): string => `{ stick: ${r.stick}, spinelo: ${v(r.spinelo)}, spinehi: ${v(r.spinehi)}, root: ${v(r.root)}, frames: [\n${r.frames.map((f) => `            ${v(f)},`).join('\n')}\n          ] }`;
  const hands = HANDS.map((h) => `    ${h}: {\n${STANCES.map((s) => `      ${s}: [\n${t.gaits[h][s].map((rows) => `        [\n${rows.map((r) => `          ${row(r)},`).join('\n')}\n        ],`).join('\n')}\n      ],`).join('\n')}\n    },`).join('\n');
  return `{\n  weights: [${t.weights.join(', ')}],\n  phases: ${t.phases},\n  gaits: {\n${hands}\n  },\n}`;
}

/** The sticks each stance's rows are generated at (`WEAPON_POINTS_GAIT_READING`). */
const GAIT_STICKS: Readonly<Record<PoseStance, readonly number[]>> = { stand: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], crouch: [0.5], prone: [1] };
/** The clip each stance's gait plays straight ahead (the forward set by the stick's band; the crouch walk; the crawl). */
const GAIT_CLIPS: Readonly<Record<PoseStance, readonly string[]>> = {
  stand: ['seal_walk_alert', 'seal_jog_alert', 'seal_run'], crouch: ['seal_crouchwalk'], prone: ['seal_prone_crawl'],
};

interface Env { body: LoadedBody; clips: MotionClip[]; byName: Map<string, MotionClip>; table: MotionTable | null }
interface Posed { row: PoseRow; m: Float32Array; clip: string; frame: number; band: { min: Num3; max: Num3 } | null }

const still = (stance: PoseStance, weight: number): MoverSnapshot => ({
  vx: 0, vz: 0, vy: 0, yaw: 0, airborne: false, crouched: stance === 'crouch', landing: null, jumps: 0, stance,
  ground: { state: 'idle', forward: 0, right: 0, cls: -1 }, action: null, turnRate: 0, pitch: 0, aimWeight: weight,
});

/** One posed body: `hand` up at `weight` in `stance`, still, at the idle's first key; `band` the model point's range over the cycle. */
function pose(env: Env, hand: PoseHand, stance: PoseStance, weight: number, bandAt: readonly number[] | null): Posed {
  const sk = heldSkeleton(bodySkeleton(env.body));
  const anim = new Animator(sk, env.clips, env.table, { random: () => 0 });
  const wp = new WeaponPose(env.byName, env.table);
  anim.setWeapon(hand);
  wp.item = hand;
  anim.addPoseLayer(wp.fireLayer);
  anim.addPoseLayer(wp.reloadLayer);
  const snap = still(stance, weight);
  const step = (): void => { wp.fireWeight = weight; wp.step(DT); anim.step(DT, snap); sk.update(); };
  for (let k = 0; k < WARM_STEPS; k++) step();
  const lo = sk.indexOf('spinelo'), hi = sk.indexOf('spinehi'), root = sk.indexOf('skel_root');
  const at = (i: number): Vec3 => { const w = sk.world[i]!; return [w[12]!, w[13]!, w[14]!]; };
  let best: Posed | null = null;
  const min: Num3 = [Infinity, Infinity, Infinity], max: Num3 = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < CYCLE_STEPS; k++) {
    step();
    const m = mountMatrix(sk, hand, 'hand', null, anim.heldLocal(hand));
    if (!m) throw new Error(`no ${hand} node posed`);
    if (bandAt) {
      const p = transformPoint(m, bandAt[0]!, bandAt[1]!, bandAt[2]!);
      for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i]!, p[i]!); max[i] = Math.max(max[i]!, p[i]!); }
    }
    const st = anim.stats() as unknown as { clip: string; frame: number };
    if (best && st.frame >= best.frame) continue;
    best = {
      row: { node: { x: [m[0]!, m[1]!, m[2]!], y: [m[4]!, m[5]!, m[6]!], z: [m[8]!, m[9]!, m[10]!], t: [m[12]!, m[13]!, m[14]!] }, spinelo: at(lo), spinehi: at(hi), root: at(root) },
      m: Float32Array.from(m), clip: st.clip, frame: st.frame, band: null,
    };
  }
  best!.band = bandAt ? { min, max } : null;
  return best!;
}

/** A model's points by the port's reader, the names exact (the original's lookup by name, `FUN_005a60d0`). */
function pointsOf(points: readonly { name: string; at: readonly number[] }[]): { aim: Vec3 | null; fire: Vec3 | null } {
  const of = (name: string): Vec3 | null => { const p = points.find((q) => q.name === name); return p ? [p.at[0]!, p.at[1]!, p.at[2]!] : null; };
  return { aim: of('aimpoint'), fire: of('firepoint') };
}

/** The same points by the scene graph alone (`decodeWeapon`'s rule: every visual-less node under the model's root). */
function graphPoints(geo: Zar): Record<string, { aim: Vec3 | null; fire: Vec3 | null }> {
  const models = parseSceneGraph(geo), out: Record<string, { aim: Vec3 | null; fire: Vec3 | null }> = {};
  for (const model of models) {
    const own = flattenScene(models, model.name).filter((f) => f.modelName === model.name && f.node.visuals === 0 && f.node !== model);
    out[model.name] = pointsOf(own.map((f) => ({ name: f.node.name, at: transformPoint(f.world, 0, 0, 0) })));
  }
  return out;
}

const r5 = (v: number): number => { const x = Math.round(v * 1e5) / 1e5; return x === 0 ? 0 : x; };
const lit = (v: readonly number[] | null): string => (v ? `[${v.map(r5).join(', ')}]` : 'null');

/** The regenerated table as the literal `WEAPON_POINTS_READING` holds (written to `WEAPON_POINTS_OUT`). */
function literal(t: WeaponPointsTable): string {
  const row = (r: PoseRow): string => `{ node: { x: ${lit(r.node.x)}, y: ${lit(r.node.y)}, z: ${lit(r.node.z)}, t: ${lit(r.node.t)} }, `
    + `spinelo: ${lit(r.spinelo)}, spinehi: ${lit(r.spinehi)}, root: ${lit(r.root)} }`;
  const hands = HANDS.map((h) => `    ${h}: {\n${STANCES.map((s) => `      ${s}: [\n${t.poses[h][s].map((r) => `        ${row(r)},`).join('\n')}\n      ],`).join('\n')}\n    },`).join('\n');
  const models = Object.entries(t.models).map(([n, p]) => `    ${JSON.stringify(n)}: { aim: ${lit(p.aim)}, fire: ${lit(p.fire)} },`).join('\n');
  return `{\n  weights: [${t.weights.join(', ')}],\n  poses: {\n${hands}\n  },\n  models: {\n${models}\n  },\n}`;
}

const near = (a: readonly number[] | null, b: readonly number[] | null, tol: number): boolean =>
  a === null || b === null ? a === b : a.every((v, i) => Math.abs(v - b[i]!) <= tol);

describe.skipIf(!HAVE_DISC)(`LATER 1578 B: the pose table regenerated from the disc${HAVE_DISC ? '' : ' (no dev disc -- skipped)'}`, () => {
  let env: Env;
  let regenerated: WeaponPointsTable;
  let regeneratedGait: WeaponPointsGaitTable;
  /** Each gait row's walk (`walk`), by `${hand}/${stance}/${weight}/${stick}`. */
  const walked = new Map<string, Walked>();
  /** The models each hand can hold (the kit table's items by class, lower case): the pistol's node a pistol's, the rifle's the rest. */
  const handModels: Record<PoseHand, Set<string>> = { rifle: new Set(), pistol: new Set() };
  const posed = new Map<string, Posed>();
  const key = (h: PoseHand, s: PoseStance, w: number): string => `${h}/${s}/${w}`;

  beforeAll(async () => {
    const map = await loadMap(new FsAssetSource(DISC), 'RUN/MP2.ZDB');
    if (!map.body) throw new Error('MP2 loaded no body');
    const clips = clipsFromPack(read('RUN/MOTION_P.ZAR'), [...new Set([...PLAY_CLIPS, ...WEAPON_CLIPS, ...Object.values(FIRE_VERSIONS), ...Object.values(PISTOL_FIRE_VERSIONS)])]);
    for (const [id, rec] of map.arsenal?.table.arsenal.items ?? []) {
      const model = (rec as { model?: string }).model, cls = itemClass(id as number);
      if (!model) continue;
      if (cls === 'pistol') handModels.pistol.add(model.toLowerCase());
      else if (['rifle', 'smg', 'shotgun', 'mg', 'sniper', 'grenadeLauncher'].includes(cls)) handModels.rifle.add(model.toLowerCase());
    }
    env = { body: map.body, clips, byName: new Map(clips.map((c) => [c.name, c])), table: motionTableFromArchive(read('RUN/READERC.ZAR')) };
    const b = read('RUN/MP2.ZDB'), zdb = parseZdb(b);
    const lib = weaponLibrary(Zar.parse(zdbMember(b, zdb, 'WEAP_GEO.ZED')), Zar.parse(zdbMember(b, zdb, 'WEAP_MDL.ZED')));
    const models: Record<string, { aim: Vec3 | null; fire: Vec3 | null }> = {};
    for (const name of lib.names()) models[name] = pointsOf(lib.decode(name).points);
    const weights = WEAPON_POINTS_READING.weights;
    const poses = {} as Record<PoseHand, Record<PoseStance, PoseRow[]>>;
    for (const h of HANDS) {
      poses[h] = {} as Record<PoseStance, PoseRow[]>;
      for (const s of STANCES) {
        poses[h][s] = weights.map((w) => {
          const p = pose(env, h, s, w, models[BAND_MODEL[h]]!.fire);
          posed.set(key(h, s, w), p);
          return p.row;
        });
      }
    }
    regenerated = { weights, poses, models };
    if (process.env.WEAPON_POINTS_OUT) writeFileSync(process.env.WEAPON_POINTS_OUT, literal(regenerated));
    // THE GAIT: every row walked, its frames at the K phases k/K, its pivots and root the means over them
    const gw = WEAPON_POINTS_GAIT_READING.weights, K = WEAPON_POINTS_GAIT_READING.phases;
    const phases = Array.from({ length: K }, (_, k) => k / K);
    const gaits = {} as Record<PoseHand, Record<PoseStance, GaitRow[][]>>;
    for (const h of HANDS) {
      gaits[h] = {} as Record<PoseStance, GaitRow[][]>;
      for (const s of STANCES) gaits[h][s] = gw.map((w) => GAIT_STICKS[s].map((stick) => {
        const x = walk(env, h, s, w, stick, phases);
        walked.set(`${h}/${s}/${w}/${stick}`, x);
        return { stick, frames: x.frames, spinelo: meanOf(x.lo), spinehi: meanOf(x.hi), root: meanOf(x.root) };
      }));
    }
    regeneratedGait = { weights: gw, phases: K, gaits };
    if (process.env.WEAPON_POINTS_GAIT_OUT) writeFileSync(process.env.WEAPON_POINTS_GAIT_OUT, gaitLiteral(regeneratedGait));
  }, 300_000);

  it('regenerates WEAPON_POINTS_READING: every row (hand x stance x weight) and every model, to the stored 5 places', () => {
    const t = WEAPON_POINTS_READING, bad: string[] = [];
    expect(t.weights).toEqual([0, 0.25, 0.5, 0.75, 1]);
    for (const h of HANDS) for (const s of STANCES) t.weights.forEach((w, k) => {
      const a = t.poses[h][s][k]!, b = regenerated.poses[h][s][k]!;
      for (const [name, u, v] of [['x', a.node.x, b.node.x], ['y', a.node.y, b.node.y], ['z', a.node.z, b.node.z], ['t', a.node.t, b.node.t],
        ['spinelo', a.spinelo, b.spinelo], ['spinehi', a.spinehi, b.spinehi], ['root', a.root, b.root]] as const) {
        if (!near(u, v, SAME)) bad.push(`${h} ${s} W ${w} ${name}: table ${lit(u)} disc ${lit(v)}`);
      }
    });
    expect(Object.keys(t.models).sort()).toEqual(Object.keys(regenerated.models).sort());
    for (const [n, p] of Object.entries(regenerated.models)) {
      const q = t.models[n]!;
      if (!near(q.aim, p.aim, SAME) || !near(q.fire, p.fire, SAME)) bad.push(`${n}: table ${lit(q.aim)} ${lit(q.fire)} disc ${lit(p.aim)} ${lit(p.fire)}`);
    }
    expect(bad).toEqual([]);
    // where the rows were taken: each stance's idle at its first key (the Fire version laid over it at the row's weight)
    const at = [...posed.entries()].map(([k, p]) => `${k} ${p.clip}@${p.frame.toFixed(4)}`);
    console.log(`LATER 1578 B rows taken at: ${at.join('; ')}`);
    for (const [k, p] of posed) expect(p.clip, k).toBe(`seal_${k.split('/')[1]}`);
  });

  it("every map archive's WEAP_GEO names the same aimpoint and firepoint for every model as MP2's (the reader's points = the graph's)", () => {
    const mp2 = read('RUN/MP2.ZDB');
    const mp2Graph = graphPoints(Zar.parse(zdbMember(mp2, parseZdb(mp2), 'WEAP_GEO.ZED')));
    for (const [n, p] of Object.entries(regenerated.models)) {
      expect(near(mp2Graph[n]!.aim, p.aim, 1e-6) && near(mp2Graph[n]!.fire, p.fire, 1e-6), n).toBe(true);
    }
    const maps = readdirSync(join(DISC, 'RUN')).filter((f) => /\.zdb$/i.test(f)).sort();
    const differ: string[] = [], absent: string[] = [];
    for (const f of maps) {
      const b = read(`RUN/${f}`), zdb = parseZdb(b);
      let geo: Zar;
      try { geo = Zar.parse(zdbMember(b, zdb, 'WEAP_GEO.ZED')); } catch { absent.push(f); continue; }
      const g = graphPoints(geo);
      for (const [n, p] of Object.entries(regenerated.models)) {
        const q = g[n];
        if (!q || !near(q.aim, p.aim, 1e-6) || !near(q.fire, p.fire, 1e-6)) differ.push(`${f} ${n}`);
      }
      for (const n of Object.keys(g)) if (!(n in regenerated.models)) differ.push(`${f} ${n} (not in MP2's)`);
    }
    console.log(`LATER 1578 B WEAP_GEO points: ${maps.length - absent.length} map archives read (${absent.length} hold none: ${absent.join(', ') || '-'})`);
    expect(maps.length - absent.length).toBeGreaterThan(30);
    expect(differ).toEqual([]);
  });

  it("weaponPointsBody at each row's weight is the posed skeleton's own point, the page's way (mountMatrix x the model's point), every model", () => {
    let worst = 0;
    for (const h of HANDS) for (const s of STANCES) for (const w of WEAPON_POINTS_READING.weights) {
      const m = posed.get(key(h, s, w))!.m;
      for (const [n, p] of Object.entries(regenerated.models)) {
        const got = weaponPointsBody(h, s, w, n)!;
        for (const [mine, at] of [[got.aim, p.aim], [got.fire, p.fire]] as const) {
          expect(mine === null, `${h} ${s} ${w} ${n}`).toBe(at === null);
          if (!mine || !at) continue;
          worst = Math.max(worst, len(sub(mine, transformPoint(m, at[0], at[1], at[2]))));
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(POINT_SAME);
  });

  it('between the rows the lerp stays within WEAPON_POINTS_BLEND_ERROR_READING of the posed skeleton (the midpoints, every model the hand holds)', () => {
    const t = WEAPON_POINTS_READING, lines: string[] = [];
    const worst = { d: 0, at: '' }, straight = { d: 0, at: '' }, any = { d: 0, at: '' }, low = { d: 0, at: '' }, high = { d: 0, at: '' };
    expect(handModels.rifle.size).toBeGreaterThan(20);
    expect(handModels.pistol.size).toBeGreaterThan(5);
    for (const h of HANDS) for (const s of STANCES) {
      const row: string[] = [];
      for (let k = 0; k + 1 < t.weights.length; k++) {
        const w = (t.weights[k]! + t.weights[k + 1]!) / 2;
        const m = pose(env, h, s, w, null).m;
        const m0 = posed.get(key(h, s, 0))!.m, m1 = posed.get(key(h, s, 1))!.m;
        let cell = 0;
        for (const [n, p] of Object.entries(t.models)) {
          const got = weaponPointsBody(h, s, w, n)!, held = handModels[h].has(n.toLowerCase());
          for (const [mine, at] of [[got.aim, p.aim], [got.fire, p.fire]] as const) {
            if (!mine || !at) continue;
            const truth = transformPoint(m, at[0], at[1], at[2]);
            const d = len(sub(mine, truth));
            if (d > any.d) { any.d = d; any.at = `${h} ${s} W ${w} ${n}`; }
            if (!held) continue;
            cell = Math.max(cell, d);
            if (d > worst.d) { worst.d = d; worst.at = `${h} ${s} W ${w} ${n}`; }
            const part = w < t.weights[1]! ? low : high;
            if (d > part.d) { part.d = d; part.at = `${h} ${s} W ${w} ${n}`; }
            // beside it, what a two-row (0 and 1) lerp would miss by
            const a = transformPoint(m0, at[0], at[1], at[2]), b = transformPoint(m1, at[0], at[1], at[2]);
            const two = len(sub([a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w], truth));
            if (two > straight.d) { straight.d = two; straight.at = `${h} ${s} W ${w} ${n}`; }
          }
        }
        row.push(`W ${w} ${cell.toFixed(3)}`);
      }
      lines.push(`${h} ${s}: ${row.join(', ')}`);
    }
    console.log(`LATER 1578 B blend, the lerp's worst miss per midpoint (the models the hand holds):\n${lines.join('\n')}\n`
      + `worst ${worst.d.toFixed(3)} u (${worst.at}): under W ${t.weights[1]} ${low.d.toFixed(3)} (${low.at}), from it ${high.d.toFixed(3)} (${high.at}); a 0-1 lerp would miss by ${straight.d.toFixed(3)} u (${straight.at}); `
      + `any model in any hand ${any.d.toFixed(3)} u (${any.at})`);
    expect(low.d).toBeLessThanOrEqual(WEAPON_POINTS_BLEND_ERROR_READING.low);
    expect(high.d).toBeLessThanOrEqual(WEAPON_POINTS_BLEND_ERROR_READING.high);
  });

  it("states the idle's sway over its cycle at W = 1 (the clip phase the rows leave out): the M4A1 and the Mark 23 firepoint's range", () => {
    const lines: string[] = [];
    for (const h of HANDS) for (const s of STANCES) {
      const b = posed.get(key(h, s, 1))!.band!;
      lines.push(`${h} ${s}: ${BAND_MODEL[h]} firepoint x ${b.min[0].toFixed(3)}..${b.max[0].toFixed(3)}, y ${b.min[1].toFixed(3)}..${b.max[1].toFixed(3)}, reach ${(-b.max[2]).toFixed(3)}..${(-b.min[2]).toFixed(3)}`);
      for (const v of [...b.min, ...b.max]) expect(Number.isFinite(v)).toBe(true);
    }
    console.log(`LATER 1578 B, the idle's sway at W = 1 over one cycle:\n${lines.join('\n')}`);
  });
  it('THE GAIT: regenerates WEAPON_POINTS_GAIT_READING (every hand x stance x weight x stick x phase, to the stored 4 places), each row in its gait', () => {
    const t = WEAPON_POINTS_GAIT_READING, bad: string[] = [], seen: string[] = [];
    for (const h of HANDS) for (const s of STANCES) t.weights.forEach((w, wi) => GAIT_STICKS[s].forEach((stick, si) => {
      const a = t.gaits[h][s][wi]![si]!, b = regeneratedGait.gaits[h][s][wi]![si]!;
      if (a.stick !== b.stick) bad.push(`${h} ${s} W ${w}: stick ${a.stick} v ${b.stick}`);
      a.frames.forEach((f, j) => { if (!near(f, b.frames[j]!, GAIT_SAME)) bad.push(`${h} ${s} W ${w} stick ${stick} phase ${j}: ${lit(f)} v ${lit(b.frames[j]!)}`); });
      for (const [n, u, v] of [['spinelo', a.spinelo, b.spinelo], ['spinehi', a.spinehi, b.spinehi], ['root', a.root, b.root]] as const) {
        if (!near(u, v, GAIT_SAME)) bad.push(`${h} ${s} W ${w} stick ${stick} ${n}: ${lit(u)} v ${lit(v)}`);
      }
      const x = walked.get(`${h}/${s}/${w}/${stick}`)!;
      expect(x.posture, `${h} ${s} ${stick}`).toBe(s);
      for (const c of x.clips) expect(GAIT_CLIPS[s].some((g) => c === g || c === g.replace(/^seal_/, 'seal_p_')), `${h} ${s} ${stick}: ${c}`).toBe(true);
      if (h === 'rifle' && w === 1) seen.push(`${s} ${stick}: ${x.clips.join('+')} m ${x.m.toFixed(3)} ${x.speed.toFixed(2)} u/s`);
    }));
    console.log(`LATER 1578 B, THE GAIT rows (rifle, W 1): ${seen.join('; ')}`);
    expect(bad).toEqual([]);
  });

  it("THE GAIT: weaponPointsBody at a stored row's phase is the walking skeleton's own point (every model the hand holds)", () => {
    const t = WEAPON_POINTS_GAIT_READING;
    let worst = 0;
    for (const h of HANDS) for (const s of STANCES) for (const w of t.weights) for (const stick of GAIT_STICKS[s]) {
      const x = walked.get(`${h}/${s}/${w}/${stick}`)!;
      for (let j = 0; j < t.phases; j++) {
        const got = (n: string) => weaponPointsBody(h, s, w, n, { stick, phase: j / t.phases })!;
        for (const n of handModels[h]) {
          const p = regenerated.models[Object.keys(regenerated.models).find((k) => k.toLowerCase() === n)!];
          if (!p) continue;
          const mine = got(n);
          for (const [m, at] of [[mine.aim, p.aim], [mine.fire, p.fire]] as const) if (m && at) worst = Math.max(worst, len(sub(m, pointThrough(x.frames[j]!, at))));
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(2e-3);
  });

  it('THE GAIT: between the stored phases, sticks and weights the lerp stays within WEAPON_POINTS_GAIT_ERROR_READING; the cycle mean against the instant stated', () => {
    const t = WEAPON_POINTS_GAIT_READING, K = t.phases;
    const half = Array.from({ length: K }, (_, k) => (k + 0.5) / K), whole = Array.from({ length: K }, (_, k) => k / K);
    const worst = {
      phase: { d: 0, at: '' }, phaseRaised: { d: 0, at: '' }, stick: { d: 0, at: '' }, weight: { d: 0, at: '' }, weightRaised: { d: 0, at: '' },
      mean: { d: 0, at: '' }, meanRaised: { d: 0, at: '' }, phaseFull: { d: 0, at: '' }, meanFull: { d: 0, at: '' },
    };
    const score = (kind: keyof typeof worst, h: PoseHand, s: PoseStance, w: number, stick: number, phs: readonly number[], x: Walked): void => {
      phs.forEach((ph, j) => {
        for (const n of handModels[h]) {
          const key = Object.keys(regenerated.models).find((k) => k.toLowerCase() === n);
          const p = key ? regenerated.models[key]! : null;
          if (!p) continue;
          const mine = weaponPointsBody(h, s, w, key!, { stick, phase: kind === 'mean' ? null : ph })!;
          for (const [m, at] of [[mine.aim, p.aim], [mine.fire, p.fire]] as const) {
            if (!m || !at) continue;
            const d = len(sub(m, pointThrough(x.frames[j]!, at))), where = `${h} ${s} W ${w} stick ${stick} phase ${ph.toFixed(3)} ${key}`;
            if (d > worst[kind].d) { worst[kind].d = d; worst[kind].at = where; }
            // where the pushes act (the eased weight at least 0.5, D4:L454534, D4:L454389)
            const raised = `${kind}Raised` as keyof typeof worst;
            if (w >= 0.5 && raised in worst && d > worst[raised].d) { worst[raised].d = d; worst[raised].at = where; }
            // and at W 1 with the M4A1 SD (PC 1's rifle; stated, not bounded)
            const full = `${kind}Full` as keyof typeof worst;
            if (w === 1 && key === PC1_MODEL && full in worst && d > worst[full].d) { worst[full].d = d; worst[full].at = where; }
          }
        }
      });
    };
    for (const h of HANDS) {
      for (const s of STANCES) for (const w of t.weights) for (const stick of GAIT_STICKS[s]) {
        score('phase', h, s, w, stick, half, walk(env, h, s, w, stick, half));
        score('mean', h, s, w, stick, whole, walked.get(`${h}/${s}/${w}/${stick}`)!);
      }
      for (const stick of [0.15, 0.25, 0.35, 0.376, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95]) score('stick', h, 'stand', 1, stick, whole, walk(env, h, 'stand', 1, stick, whole));
      for (const w of [0.25, 0.75]) for (const stick of [0.4, 1]) score('weight', h, 'stand', w, stick, whole, walk(env, h, 'stand', w, stick, whole));
    }
    console.log(`LATER 1578 B, THE GAIT's lerp against the walking skeleton (every model the hand holds; "Raised" at W 0.5 and over): `
      + (['phase', 'phaseRaised', 'stick', 'weight', 'weightRaised'] as const).map((k) => `${k} ${worst[k].d.toFixed(3)} u (${worst[k].at})`).join('; ')
      + `; the cycle mean strays from the instant pose by up to ${worst.mean.d.toFixed(3)} u (${worst.mean.at}), raised ${worst.meanRaised.d.toFixed(3)} u (${worst.meanRaised.at})`
      + `; the M4A1 SD at W 1: phase ${worst.phaseFull.d.toFixed(3)} u (${worst.phaseFull.at}), the mean ${worst.meanFull.d.toFixed(3)} u (${worst.meanFull.at})`);
    const E = WEAPON_POINTS_GAIT_ERROR_READING;
    expect(worst.phase.d).toBeLessThanOrEqual(E.phase);
    expect(worst.phaseRaised.d).toBeLessThanOrEqual(E.phaseRaised);
    expect(worst.stick.d).toBeLessThanOrEqual(E.stick);
    expect(worst.weight.d).toBeLessThanOrEqual(E.weight);
    expect(worst.weightRaised.d).toBeLessThanOrEqual(E.weightRaised);
  }, 300_000);
});
