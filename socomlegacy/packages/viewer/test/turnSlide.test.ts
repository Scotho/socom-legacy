// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildGrid, GAME_FRAME_DT, SEAL_TUNING, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { probeLiftOf, TICK, TURN_IN_PLACE, Walker } from '../src/mover';
import { MoverSim } from '../src/net/moverSim';
import { Button, type Command } from '../src/net/protocol';
import { turnStepSpeed } from '../src/animator';
import { FootPlant, plantedFoot, setTurnStepClips, stepSpeedStanding, TURN_STEP_CLIP_NAMES, TURN_STEP_CLIPS_READING } from '../src/footPlant';
import { clipsFromPack } from '../src/motionTable';
import { LookLaw } from '../src/look';

/**
 * R4P-301 (LATER 1416; ATLAS L176): the standing turn in place with the rifle lowered slides the feet -- the foot plant
 * (r0004 `FUN_00553870`, D4:L455508-455563; `../src/footPlant`). Reading, pending review; the capture score (IQ-178,
 * C8 / IQ-063 / C7 on the original: path ~4.9, net ~1.85 over a 1.5 s full look turn) is owed before the merge.
 *
 * The turn is driven as the room drives it: commands through `MoverSim` (the look gate, `Walker.raised`), on a flat
 * floor. The mechanics tests turn at the full look rate 2.0 x 1.118 rad/s from the first tick (D4:L363369, D4:L457044;
 * `+0x23c` 1.118 carried from C7B); the parity test turns a full push through the page's own look law (`LookLaw`, its
 * ramp: 2.90 rad over 1.5 s), as a player's turn is, against IQ-178 (A).
 */

/**
 * IQ-178 (A), the original (PC 3, r0004 x2, 13 trials, rifle down, a 1.5 s full look turn in place): net 1.743 sd 0.180,
 * path 4.688 sd 0.262; rifle up, crouched and prone exactly 0. The main controller's bar (2026-11-24): (A)'s mean +/- 2 sd.
 */
const IQ178_A = Object.freeze({ net: [1.38, 2.10] as const, path: [4.17, 5.21] as const });

/**
 * IQ-178 A2, the original's stick-LEFT turn (16 trials, bimodal): its low cluster (6) net 0.387 sd 0.061, path per
 * degree 0.03228 sd 0.00034; its high cluster (10) net 2.617 sd 0.105, path per degree 0.03044 sd 0.00069. The
 * controller's bar: each in its cluster's mean +/- 2 sd (path per degree under the confound rule: the page's turn
 * sweeps ~4-5 degrees more than the original's on the same push, a look-law finding of its own).
 */
const IQ178_A2 = Object.freeze({ lowNet: [0.27, 0.51] as const, lowPerDeg: [0.03160, 0.03296] as const, highNet: [2.41, 2.83] as const, highPerDeg: [0.02906, 0.03182] as const });

/** The clips the plant poses the leg from, as the page and the room load them (`setTurnStepClips`): the fixtures' pack. */
const PACK = resolve(__dirname, '../../../test-fixtures/RUN/MOTION_P.ZAR');
const HAVE_PACK = existsSync(PACK);

function floor(): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-400, 0, 400, 400, 0, 400, 400, 0, -400, -400, 0, -400]),
  };
}
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 4, cellsZ: 4, originX: -400, originZ: -400 };
const OWNERS: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
const plain = buildGrid(PARAMS, [], [], [floor()], OWNERS);

const FULL_TURN = 2.0 * 1.118;
const BASE: Command = { seq: 0, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };

interface Run { path: number; net: number; steps: [number, number][]; yaws: number[]; at: [number, number][]; phase0: number; turns: number[] }

/** Stand `idle` seconds, then turn `turn` rad/s (left positive) for `secs`; `stance` 1 crouched, 2 prone (settled first). */
function run(opts: { raised?: boolean; idle?: number; secs?: number; turn?: number; stance?: 0 | 1 | 2; replayAt?: number } = {}): Run {
  const { raised = false, idle = 3, secs = 1.5, turn = FULL_TURN, stance = 0 } = opts;
  const w = new Walker(plain);
  w.place(0, 10, 0);
  let sim = new MoverSim(w, null);
  let seq = 0, yaw = 0;
  const apply = (c: Partial<Command>): void => { sim.apply({ ...BASE, seq: ++seq, yaw, raised, ...c }); };
  if (stance !== 0) {
    apply({ buttons: Button.Stance, stance });
    for (let i = 0; i < 180; i++) apply({});
  }
  for (let i = 0; i < Math.round(idle / TICK); i++) apply({});
  const steps: [number, number][] = [], yaws: number[] = [w.state.yaw], at: [number, number][] = [], turns: number[] = [];
  let path = 0;
  const x0 = w.state.x, z0 = w.state.z, phase0 = w.footPlant.phase;
  const n = Math.round(secs / TICK);
  for (let i = 0; i < n; i++) {
    if (opts.replayAt === i) { const gate = sim.gate; sim = new MoverSim(w, null); sim.gate = gate; sim.seq = seq; }
    yaw += (turn * TICK * 180) / Math.PI;
    const bx = w.state.x, bz = w.state.z;
    at.push([bx, bz]);
    apply({ yaw: ((yaw % 360) + 360) % 360, turn });
    const d: [number, number] = [w.state.x - bx, w.state.z - bz];
    steps.push(d);
    yaws.push(w.state.yaw);
    turns.push(w.turn);
    path += Math.hypot(d[0], d[1]);
  }
  return { path, net: Math.hypot(w.state.x - x0, w.state.z - z0), steps, yaws, at, phase0, turns };
}

/** Stand `idleTicks`, then a full look push for 1.5 s through the page's `LookLaw`, laid on commands: `sign` 1 the stick
 * pushed RIGHT (yaw decreasing, -166.4 degrees over the 1.5 s: IQ-178 (A)'s turn, dyaw -161..-166), -1 pushed left. */
function lawRun(idleTicks: number, sign: 1 | -1): { net: number; path: number; angle: number } {
  const w = new Walker(plain);
  w.place(0, 10, 0);
  const sim = new MoverSim(w, null), law = new LookLaw();
  let seq = 0, yaw = 0, path = 0, angle = 0;
  for (let i = 0; i < idleTicks; i++) sim.apply({ ...BASE, seq: ++seq, yaw, raised: false });
  const x0 = w.state.x, z0 = w.state.z;
  for (let k = 0; k < Math.round(1.5 / TICK); k++) {
    const turn = law.frame(TICK, sign, 0).yaw;
    yaw += (turn * TICK * 180) / Math.PI;
    angle += Math.abs(turn * TICK);
    const bx = w.state.x, bz = w.state.z;
    sim.apply({ ...BASE, seq: ++seq, yaw: ((yaw % 360) + 360) % 360, turn, raised: false });
    path += Math.hypot(w.state.x - bx, w.state.z - bz);
  }
  return { net: Math.hypot(w.state.x - x0, w.state.z - z0), path, angle };
}

describe.skipIf(!HAVE_PACK)(`R4P-301: the standing turn in place slides the feet with the rifle lowered (the foot plant)${HAVE_PACK ? '' : ' (no test-fixtures/RUN/MOTION_P.ZAR: skipped)'}`, () => {
  beforeAll(() => { setTurnStepClips(clipsFromPack(new Uint8Array(readFileSync(PACK)), [...TURN_STEP_CLIP_NAMES])); });
  afterAll(() => { setTurnStepClips(null); });

  it("the walker's standing step speed is the animator's (FUN_00588f60), every turn", () => {
    for (let t = -3; t <= 3; t += 0.05) expect(stepSpeedStanding(t)).toBeCloseTo(turnStepSpeed(t, 'stand'), 12);
  });

  it('the planted foot: inside 0.65 +/- 0.2499 the right, outside it the left, inclusive', () => {
    expect(plantedFoot(0.65)).toBe('right');
    expect(plantedFoot(0.401)).toBe('right');
    expect(plantedFoot(0.899)).toBe('right');
    expect(plantedFoot(0.4)).toBe('left');
    expect(plantedFoot(0.9)).toBe('left');
    expect(plantedFoot(0.1)).toBe('left');
  });

  it("rifle lowered, standing, the stick pushed right for 1.5 s through the look law: the feet's net and path inside IQ-178 (A)'s bar", () => {
    // 52 start phases across the lowered rifle's idle (5.5 s on; the trials' phases are not in the record), the stick
    // pushed RIGHT as in every (A) trial: the ensemble's mean inside (A)'s mean +/- 2 sd. The stick-left turn is scored
    // per direction against its own original leg (TURNSLIDE-SCORE-A2-PC3, the controller's ruling), not asserted here.
    const nets: number[] = [], paths: number[] = [];
    for (let idle = 330; idle < 330 + 360; idle += 7) {
      const r = lawRun(idle, 1);
      expect(r.angle).toBeCloseTo(2.90, 1);
      nets.push(r.net); paths.push(r.path);
    }
    const mean = (a: number[]): number => a.reduce((t, v) => t + v, 0) / a.length;
    expect(mean(nets)).toBeGreaterThanOrEqual(IQ178_A.net[0]);
    expect(mean(nets)).toBeLessThanOrEqual(IQ178_A.net[1]);
    expect(mean(paths)).toBeGreaterThanOrEqual(IQ178_A.path[0]);
    expect(mean(paths)).toBeLessThanOrEqual(IQ178_A.path[1]);
    expect(lawRun(400, -1).path).toBeGreaterThan(4);              // the stick-left turn slides too
  });

  it('the walker moves by exactly the plant: a FootPlant fed the same ticks gives the same steps', () => {
    const r = run();
    const p = new FootPlant();
    const dt = TICK;
    p.tick({ standingStill: true, turn: 0, raised: false, player: true, yaw: 0, prevYaw: 0, x: 0, z: 0, dt });
    p.phase = r.phase0;                                          // the idle's clock where the walker's stood
    for (let i = 0; i < r.steps.length; i++) {
      // The walker's own facing each tick (the command's yaw, quantised to 1/182 degree, through the look gate).
      const d = p.tick({ standingStill: true, turn: r.turns[i]!, raised: false, player: true, yaw: r.yaws[i + 1]!, prevYaw: r.yaws[i]!, x: r.at[i]![0], z: r.at[i]![1], dt })!;
      expect(d).not.toBeNull();
      expect(r.steps[i]![0]).toBeCloseTo(d[0], 4);
      expect(r.steps[i]![1]).toBeCloseTo(d[1], 4);
    }
  });

  it('rifle raised: the feet stay put (the raise gate, TURN_SLIDE_RIFLE_UP_READING)', () => {
    expect(run({ raised: true }).path).toBe(0);
  });

  it('crouched and prone: the feet stay put (posture 0 only)', () => {
    expect(run({ stance: 1 }).path).toBe(0);
    expect(run({ stance: 2 }).path).toBe(0);
  });

  it('page and room agree tick for tick: a replay that builds a new MoverSim mid-turn keeps the plant (its state is the walker\'s)', () => {
    const a = run(), b = run({ replayAt: 45 });
    expect(b.steps).toEqual(a.steps);
  });

  it("no turn, no slide: standing still with the rifle lowered doesn't move", () => {
    expect(run({ turn: 0 }).path).toBe(0);
  });
  it('a placing mid-turn starts no half-step: the plant forgets its anchor (every placement path runs `reset`)', () => {
    const w = new Walker(plain);
    w.place(0, 10, 0);
    const sim = new MoverSim(w, null);
    let seq = 0, yaw = 0;
    const apply = (c: Partial<Command>): void => { sim.apply({ ...BASE, seq: ++seq, yaw, raised: false, ...c }); };
    for (let i = 0; i < Math.round(3 / TICK); i++) apply({});
    const turnTick = (): void => { yaw += (FULL_TURN * TICK * 180) / Math.PI; apply({ yaw: ((yaw % 360) + 360) % 360, turn: FULL_TURN }); };
    for (let i = 0; i < 40; i++) turnTick();
    expect(w.place(100, 10, 100)).toBe(true);
    for (let i = 0; i < 3; i++) {
      const bx = w.state.x, bz = w.state.z;
      turnTick();
      expect(Math.hypot(w.state.x - bx, w.state.z - bz), `tick ${i} after the placing`).toBeLessThan(0.5);
    }
  });
  it("a slide's exit tick does not leave the plant's step to a later tick (the review's F1: 1.26 u back up the ramp)", () => {
    const poly = (path: string, pts: number[]): WorldPoly => ({ modelName: 'worldmodel', path, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(pts) });
    const h = 200 * Math.tan((55 * Math.PI) / 180);
    const g = buildGrid(PARAMS, [], [], [
      poly('worldmodel/flat', [0, 0, 400, 400, 0, 400, 400, 0, -400, 0, 0, -400]),
      poly('worldmodel/ramp', [-200, h, -400, 0, 0, -400, 0, 0, 400, -200, h, 400]),
    ], [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 2 }]);
    const w = new Walker(g);
    expect(w.place(-60, 60 * Math.tan((55 * Math.PI) / 180) + 5, 0)).toBe(true);
    const sim = new MoverSim(w, null);
    // R0004-MOVER HandleSliding (research 391 s16), the re-pin.
    // - *Pinned before*: this ramp meeting the flat at its foot slid the turning body onto the flat and its exit LANDED
    //   (r0001's exit, over `land_fall_rate`: `FUN_0054edf0` D:L417102-417103); the case measured the landing's ticks
    //   (each under 0.5 back).
    // - *Why r0004 no longer lands here*: its floor search zeroes the slide speed the frame the destination reaches the
    //   walkable flat (`r0004:0x00553be0` D4:L455792-455795), so the next frame's exit (D4:L455699-455703) lands nothing.
    // - What F1 asks still holds: each exit tick (the tick after a stop, the slide let go) takes the plant's step itself,
    //   so no other tick draws the body back 0.5 or more. That says nothing of the exit tick's own draw-back.
    // - NOT PINNED (the controller's ruling on H2; research 391 s16.3): the exit ticks' draw-back and the re-slides it
    //   causes are the port's plant, run through the slide with its anchor kept (`FOOT_PLANT_SLIDE_READING`); r0004's
    //   plant does not run under the one-shot `Slide` this speed pushes (D4:L455524-455531, the loop bit D4:L142957-142959),
    //   and what it does once `Slide` pops is not read to a conclusion (the `it.todo` after this case).
    // - *The control that still lands*: below.
    let yaw = 0, seq = 0, landed = false, laterBack = 0, prevSpeed = 0, exit = false;
    for (let i = 0; i < 400; i++) {
      yaw += (FULL_TURN * TICK * 180) / Math.PI;
      const bx = w.state.x;
      sim.apply({ ...BASE, seq: ++seq, yaw: ((yaw % 360) + 360) % 360, turn: FULL_TURN, raised: false });
      if (w.action?.name.startsWith('land')) landed = true;
      if (!exit) laterBack = Math.max(laterBack, bx - w.state.x);
      exit = prevSpeed > 0 && w.slideSpeed === 0;
      prevSpeed = w.slideSpeed;
    }
    expect(landed, 'no landing at the foot (r0004: the stop, D4:L455792-455795)').toBe(false);
    expect(laterBack, 'no tick but an exit tick draws the body back 0.5 or more').toBeLessThan(0.5);

    // The control: the ramp ends on a 3-tall step of its slope (ground only, ditype 1, faces wound up), so the exit lands in
    // BOTH builds. The step is steep (no stop) and under SLIDE_SPAN_MIN (the exit lands on it); the body starts at x -20, so
    // it meets the step at about 87 u/s, where a game frame's horizontal slide step (about 1.36 u) is under the step's
    // width (3 / tan 55 = 2.10 u): r0004's once-a-frame probe meets the step in every phase too. (From x -60, about 160
    // u/s, a frame's step is about 2.5 u and r0004's probe can reach past the step to the flat and stop: a review lens on
    // 43be8fe26c; research 391 s16.1.) Ditype 1: on a ditype-3 face wound up, the walk's once-a-frame ground move
    // (`groundFrameMove`) puts the body back 1.23-1.26 u during the landing, the same with the turn at 0 (no plant) and with
    // or without the stop (measured 2026-12-14; research 391 s16.3) -- not F1's.
    const up = (path: string, pts: number[]): WorldPoly => ({ ...poly(path, pts), ditype: 1 });
    const t55 = Math.tan((55 * Math.PI) / 180), sx = -3 / t55, top = 3 + (200 + sx) * t55;
    const cg = buildGrid(PARAMS, [], [], [
      up('worldmodel/flat', [0, 0, 400, 400, 0, 400, 400, 0, -400, 0, 0, -400]),
      up('worldmodel/step', [sx, 3, 400, 0, 0, 400, 0, 0, -400, sx, 3, -400]),
      up('worldmodel/ramp', [-200, top, 400, sx, 3, 400, sx, 3, -400, -200, top, -400]),
    ], [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 3 }]);
    const cw = new Walker(cg);
    expect(cw.place(-20, 3 + (20 + sx) * t55 + 5, 0)).toBe(true);
    const csim = new MoverSim(cw, null);
    let cyaw = 0, cseq = 0, clanded = false, landingBack = 0;
    for (let i = 0; i < 400; i++) {
      cyaw += (FULL_TURN * TICK * 180) / Math.PI;
      const bx = cw.state.x;
      csim.apply({ ...BASE, seq: ++cseq, yaw: ((cyaw % 360) + 360) % 360, turn: FULL_TURN, raised: false });
      if (cw.action?.name.startsWith('land')) { clanded = true; landingBack = Math.max(landingBack, bx - cw.state.x); }
    }
    expect(clanded, 'the control lands').toBe(true);
    expect(cw.landing!.speed, 'the exit speed: a frame\'s horizontal step under the step\'s width').toBeLessThan(2.1 / (GAME_FRAME_DT * Math.cos((55 * Math.PI) / 180) * Math.sin((55 * Math.PI) / 180)));
    expect(cw.landing!.speed).toBeGreaterThan(40);
    expect(landingBack).toBeLessThan(0.5);
  });
  // R0004-MOVER HandleSliding (research 391 s16.3; the controller's ruling on H2: a fix before landing, STOPPED on the
  // source). Measured, the port's output on F1's ramp (not pinned): each exit tick draws the turning body back toward the
  // plant's anchor -- the first by the slide's last move, 1.256 u -- onto the ramp's foot; it re-slides and stops again,
  // 15 stops in 400 ticks (later draw-backs up to 1.162 u), the body ending on the ramp at x -0.450. r0004, as read: the
  // plant runs only under a looped play (`0x00553870` D4:L455524-455531; the play's bit is the clip's loop bit,
  // D4:L142957-142959) and `seal_slide` is a one-shot, so it does not run while `Slide` is on top; its latches (`+0x1060`
  // bits 6, 7) are written only by the plant (D4:L455542-455554) and TurnSetup `0x005be840` (D4:L512899-512900), which
  // StandTurning `0x0058b680` calls only when it pushes a new Step, the Step (0x10) not on top (D4:L485327-485354); the
  // exit pops one play (`0x0058f040`, D4:L455693-455698). Unread: whether the `Slide` push removes the Step (`0x0058e160`
  // pops to a base only for listed types, D4:L486755-486941; `Slide`'s id is registered by name at load,
  // r0001 D:L495203), whether the Step's phase moves under `Slide`, and so whether the first foot planted after the pop
  // reuses the anchor latched before `Slide` (a longer draw-back than the port's) or latches afresh (none).
  it.todo("after a stop at the slope's foot the turning body is drawn back as r0004's plant does after `Slide` pops (owed: the capture of research 391 s16.5's turning case)");
  it("R0004-MOVER part (1) (research 391 s16.10): a standing body turning right down a 0.45 face on to a flat reaches the flat with its slide speed KEPT -- the floor search rides the plant's rise; not turning, it stops on the ramp's foot (the search's zero)", () => {
    // r0004: the caller writes the frame's vector fresh (D4:L455115) and the plant overwrites the whole of it, y included
    // (D4:L455116-455118 -> D4:L455545-455547, D4:L455556-455558), before HandleSliding, which rewrites only its x and z
    // (D4:L455757-455758): the search steps from the feet along the plant's y (D4:L455759-455766). The anchor latched up
    // the face, the search's point stays over the flat as the body reaches it, and its zero (D4:L455791-455794) does not
    // fire. Under 58.75 throughout (no `Slide`, the plant's looped play stays on top: D4:L455524-455531).
    const poly = (path: string, pts: number[]): WorldPoly => ({ modelName: 'worldmodel', path, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(pts) });
    const t = Math.tan(Math.acos(0.45));
    const g = buildGrid(PARAMS, [], [], [
      poly('worldmodel/flat', [0, 0, 400, 400, 0, 400, 400, 0, -400, 0, 0, -400]),
      poly('worldmodel/ramp', [-200, 200 * t, -400, 0, 0, -400, 0, 0, 400, -200, 200 * t, 400]),
    ], [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 2 }]);
    const run = (turn: number): { kept: boolean; peak: number } => {
      const w = new Walker(g);
      expect(w.place(-4, 4 * t + 2, 0)).toBe(true);
      const sim = new MoverSim(w, null);
      let yaw = 0, peak = 0;
      for (let i = 0; i < 60; i++) {
        yaw += (turn * TICK * 180) / Math.PI;
        sim.apply({ ...BASE, seq: i + 1, yaw: ((yaw % 360) + 360) % 360, turn, raised: false });
        peak = Math.max(peak, w.slideSpeed);
        if (w.state.x > 0) return { kept: w.slideSpeed > 0, peak };    // the first tick on the flat: the speed kept?
      }
      return { kept: false, peak };
    };
    const turned = run(-FULL_TURN), still = run(0);
    expect(turned.peak, 'under g/4: no Slide').toBeLessThan(58.75);
    expect(still.kept, 'not turning: the search\'s zero on the ramp\'s foot').toBe(false);
    expect(turned.kept, 'turning: the flat reached with the speed kept').toBe(true);
  });
  it("trap (a) (the review of 9e398e541c, L1; of 59e0f235cc, F2): the plant's rise is the search's alone -- a turning body's slide down a 0.45 face under a SHELF takes, tick for tick to the flat, the path of the same slide with no plant, its rise by then enough to reach the shelf", () => {
    // r0004's driver rewrites `+0xf48` from its hit before the move (D4:L455785): the slide's move never takes the
    // plant's y. A rise fed into the slide's `move` would lift the floor's pick (`move`'s `lift`) -- with the fall measured
    // from the frame's start (C112's rule) it shows only where a floor lies within the rise above the face: a shelf at 16
    // over the face's last 1.5 u, out of the normal pick's reach (the feet + `probeLiftOf('stand')`, at most 14.46 there)
    // and within a leaked one's (the feet + the rise + the lift). A leak puts the body on the shelf and the two paths part.
    // (*Was*, at 34510b6af7: "a leak launches the body", true only while the fall was measured from the lifted feet.)
    const poly = (path: string, pts: number[]): WorldPoly => ({ modelName: 'worldmodel', path, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(pts) });
    const t = Math.tan(Math.acos(0.45)), SHELF = 16;
    const g = buildGrid(PARAMS, [], [], [
      poly('worldmodel/flat', [0, 0, 400, 400, 0, 400, 400, 0, -400, 0, 0, -400]),
      poly('worldmodel/ramp', [-200, 200 * t, -400, 0, 0, -400, 0, 0, 400, -200, 200 * t, 400]),
      poly('worldmodel/shelf', [-1.5, SHELF, -50, -1.5, SHELF, 50, -0.05, SHELF, 50, -0.05, SHELF, -50]),
    ], [
      { modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 2 },
      { modelName: 'worldmodel', path: 'worldmodel/shelf0', first: 2, count: 1 },   // its own object: the probe takes one hit an object
    ]);
    const path = (turn: number): { at: number[][]; reach: number; normal: number } => {
      const w = new Walker(g);
      expect(w.place(-5, 5 * t + 2, 0)).toBe(true);
      const sim = new MoverSim(w, null);
      const at: number[][] = [];
      let yaw = 0, reach = -Infinity, normal = -Infinity;
      for (let i = 0; i < 60; i++) {
        yaw += (turn * TICK * 180) / Math.PI;
        const feet = w.state.y;
        sim.apply({ ...BASE, seq: i + 1, yaw: ((yaw % 360) + 360) % 360, turn, raised: false });
        if (w.state.x > 0) break;                                    // the flat
        at.push([w.state.x, w.state.y, w.state.z, w.airborne ? 1 : 0]);
        if (w.state.x > -1.5) {                                     // over the shelf's span: the pick's top, normal and leaked
          normal = Math.max(normal, feet + probeLiftOf('stand'));
          if (w.footPlant.rise !== null) reach = Math.max(reach, feet + w.footPlant.rise + probeLiftOf('stand'));
        }
      }
      return { at, reach, normal };
    };
    const turned = path(-FULL_TURN), still = path(0);
    expect(turned.at.length, 'slide ticks on the face').toBeGreaterThan(10);
    expect(turned.normal, 'the normal pick never reaches the shelf').toBeLessThan(SHELF);
    expect(turned.reach, 'a leaked lift would reach the shelf').toBeGreaterThan(SHELF);
    expect(turned.at).toEqual(still.at);
  });
  it("STEP_PUSH_AFTER_LANDING_READING (SLIDE4-PC1): after a slide exit's landing the phase HOLDS under the landing (the base keeps the popped Step's), and the new Step starts at 0.5 when trunc(phase x 60) is in 17..47, else at that phase", () => {
    // r0004: the landing's pop hands the Step's phase to the base (the play list's pop `FUN_0028ed90`, D4:L142880-142885,
    // both looped), frozen while covered; StandTurning's count is trunc(that x 60) (`FUN_0028d5b0`, D4:L141903-141912) and
    // PushBlend copies it (D4:L142905-142910, D4:L142975-142978) unless the count lies in 17..47 (D4:L485347-485353).
    // SLIDE4-PC1 t3: land 1 the base 0.6975 (41: the new Step 0.5308 on its first frame), land 2 0.8080 (48: 0.8388);
    // SLIDE3-PC1 t1's third, 0.225 (13: about 0.256). *Was* the popped Step's phase carried on under the landing.
    const tick = (p: FootPlant, still: boolean, covered = false): void => {
      p.tick({ standingStill: still, turn: -FULL_TURN, raised: false, player: true, yaw: 0, prevYaw: 0, x: 0, z: 0, dt: TICK, covered });
    };
    const step = stepSpeedStanding(-FULL_TURN) * TURN_STEP_CLIPS_READING.stepRate * TICK;
    for (const [at, snapped] of [[0.6975, true], [0.8080, false], [0.225, false]] as const) {
      const p = new FootPlant();
      tick(p, true);                                                 // the Step pushed
      expect(p.stepping).toBe(true);
      p.phase = at;                                                  // the Step's phase on the landing tick
      p.landed();
      tick(p, false, true); tick(p, false, true);                    // the landing on top: the phase held
      expect(p.phase, `${at}: held under the landing`).toBeCloseTo(at, 12);
      tick(p, true);                                                 // StandTurning's new push, then the tick's advance
      expect(p.phase, `${at}: ${snapped ? 'snapped to 0.5' : 'the base copied'}`).toBeCloseTo((snapped ? 0.5 : at) + step, 12);
    }
  });
  it("stick LEFT from a start the push snaps to phase 0.5: IQ-178 A2's low cluster, net and path per degree (the bones' cross-fade)", () => {
    const r = lawRun(600, -1);                                    // 10 s of idle: phase 0.67, trunc(x 60) = 40, snapped
    const perDeg = r.path / ((r.angle * 180) / Math.PI);
    expect(r.net).toBeGreaterThanOrEqual(IQ178_A2.lowNet[0]);
    expect(r.net).toBeLessThanOrEqual(IQ178_A2.lowNet[1]);
    expect(perDeg).toBeGreaterThanOrEqual(IQ178_A2.lowPerDeg[0]);
    expect(perDeg).toBeLessThanOrEqual(IQ178_A2.lowPerDeg[1]);
  });
  it("the idle's clock runs at seal_stand's rate raised or lowered: the Fire idle is an overlay on the same play (AddOverlay FUN_0028d160)", () => {
    // atlas-waves (r0004): Tick_0 FUN_0057f580 attaches the clip's Fire version as an overlay on the play's node, copying
    // its speed (D4:L479363, D4:L479393, D4:L141720-141731) -- the raise re-pushes no play. 3 s at 1/6 a second: 0.5.
    for (const raised of [true, false]) {
      const p = new FootPlant();
      for (let i = 0; i < Math.round(3 / TICK); i++) p.tick({ standingStill: true, turn: 0, raised, player: true, yaw: 0, prevYaw: 0, x: 0, z: 0, dt: TICK });
      expect(p.phase, `raised ${raised}`).toBeCloseTo(0.5, 3);
    }
  });
});

// LATER 1881 (FOOTPLANT-UNGATED-TURN; TURN-CLIP-GATE's Fable review F1): the turn in place's Step is pushed only PAST the
// turn word's 0.025f gate -- r0001 `FUN_00586570` (gate D:L444863: `FUN_0052eb60(word, 0, DAT_003f3420)`, inclusive,
// D:L397713-397722) / r0004 `FUN_0058bba0` (`FUN_00531c80(word, 0x64ecb8, DAT_0041eb00)` D4:L485525, predicate
// D4:L435981-435991): within it the standing idle (`FUN_00586240` / r0004 `FUN_0058b870`) and no StandTurning push
// (`FUN_00586050` / r0004 `FUN_0058b680`). The animator and the traversal seam gate on it (TURN-CLIP-GATE); the plant did
// not: any non-zero turn pushed a Step. Clip-free: the Step's push and the idle's clock are the plant's own state.
describe('LATER 1881: the foot plant pushes its Step only past the 0.025f turn gate', () => {
  const tick = (p: FootPlant, word: number) =>
    p.tick({ standingStill: true, turn: word * SEAL_TUNING.turnMaxRate, raised: false, player: true, yaw: 0, prevYaw: 0, x: 0, z: 0, dt: TICK });
  it("a still body turning within the gate, either way, keeps the idle: no Step, its clock at seal_stand's rate", () => {
    for (const word of [Math.fround(0.025), -Math.fround(0.025), 0.01, -0.01]) {
      const p = new FootPlant();
      tick(p, 0);                                                  // still: the idle from phase 0
      for (let i = 0; i < 30; i++) expect(tick(p, word), `word ${word}`).toBeNull();
      expect(p.stepping, `word ${word}`).toBe(false);
      expect(p.phase).toBeCloseTo(31 * (1 / 6) * TICK, 9);          // the still tick + 30: TURN_STEP_CLIPS_READING.standRate, the idle's
    }
  });
  it('just past the gate, either way, the Step is pushed', () => {
    const next = Math.fround(0.025) + 2 ** -28;                     // above 0.025f (0x3ccccccd)
    expect(next).toBeGreaterThan(TURN_IN_PLACE);
    for (const word of [next, -next]) {
      const p = new FootPlant();
      tick(p, 0);
      tick(p, word);
      expect(p.stepping, `word ${word}`).toBe(true);
    }
  });
});
