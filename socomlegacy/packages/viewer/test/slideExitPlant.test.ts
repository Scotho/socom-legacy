// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildGrid, polygonNormal, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { TICK, Walker } from '../src/mover';
import { MoverSim } from '../src/net/moverSim';
import { type Command } from '../src/net/protocol';
import { setTurnStepClips, TURN_STEP_CLIP_NAMES } from '../src/footPlant';
import { clipsFromPack } from '../src/motionTable';
import { SEAL_TUNING_DEFAULTS } from '../src/physics';
import { SLIDE_SPAN_MIN, slideStep, steepGroundFrame } from '../src/steepSlide';
import { poly, scene, still } from './parity/world';

/**
 * Codex C117 (2) and C118 (1)-(4) (the slide and the slide's turn, 2026-12-16): the walker's Slide clip, the push's
 * threshold, the landing's phase hand-over, the plant step's position flag and the floor pick after a blocked pull-back.
 * Synthetic geometry through the real `Walker` (its tick, the room's `MoverSim` for the turn and the raise); no
 * measurement of the original running. Every face is wound to face its user: the ground up, a wall toward the body.
 */

const DEG = Math.PI / 180;
const T60 = Math.tan(60 * DEG);
const G = SEAL_TUNING_DEFAULTS.gravity;
const FULL_TURN = 2.0 * 1.118;
const BASE: Command = { seq: 0, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };

/** A plane rising along +x from (x0, y0) at `degrees`, `run` across in x, z in [-20, 20]; ground only, wound to face up. */
function rise(name: string, x0: number, y0: number, run: number, degrees: number): WorldPoly {
  const y1 = y0 + run * Math.tan(degrees * DEG);
  return poly(name, [x0, y0, 20, x0 + run, y1, 20, x0 + run, y1, -20, x0, y0, -20], 1);
}
/** A level floor at `y` over x in [x0, x1], z in [z0, z1]; ground only, wound to face up. */
function level(name: string, y: number, x0: number, x1: number, z0 = -40, z1 = 40): WorldPoly {
  return poly(name, [x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 1);
}
/** A wall at x = `x`, y in [0, `top`], z in [-`half`, `half`], facing +x; a side face only (ditype 2). */
function wallFacingPlusX(name: string, x: number, top: number, half: number): WorldPoly {
  return poly(name, [x, 0, half, x, 0, -half, x, top, -half, x, top, half], 2);
}

/** The next double above / below `v` (finite, positive). */
function nextUp(v: number): number {
  const f = new Float64Array([v]), b = new BigInt64Array(f.buffer);
  b[0] = b[0]! + 1n;
  return f[0]!;
}
function nextDown(v: number): number {
  const f = new Float64Array([v]), b = new BigInt64Array(f.buffer);
  b[0] = b[0]! - 1n;
  return f[0]!;
}

const priv = (w: Walker): { slideTicked_: boolean; slidePushed_: boolean } => w as unknown as { slideTicked_: boolean; slidePushed_: boolean };

describe('Codex C117 (2): the Slide clip is pushed and held until the exit or the air (r0004 `0x00553be0` D4:L455680-455698)', () => {
  /**
   * r0004's driver pushes `Slide` when the speed is over g/4 and it is not on top (D4:L455797-455801) and pops it only on
   * its exit (D4:L455693-455698) or in the air (D4:L455680-455687): a stop does not pop it, nor a restart under g/4 on the
   * same face. The scene: a 60-degree slope into a wall across it; the body reaches the wall past g/4 (the clip on), the
   * tail clears the speed where it cannot descend (D4:L454150-454152), and the next tick on the same steep face restarts
   * the slide from rest -- under g/4.
   */
  it('a slide into a wall: past g/4 the clip comes on; stopped at the wall and restarted under g/4 on the same steep face, the clip stays on', () => {
    const wall = wallFacingPlusX('wall', 3, 60, 20);
    expect(polygonNormal(wall.points)![0]).toBeGreaterThan(0.99);
    const s = scene([level('flat', 0, -60, 0), rise('slope', 0, 0, 40 / T60, 60), wall]);
    expect(s.walker.place(20, 20 * T60 + 1, 0)).toBe(true);
    const rows: { sp: number; clip: boolean; pushed: boolean; air: boolean }[] = [];
    for (let i = 0; i < 90; i++) {
      s.walker.tick(still);
      rows.push({ sp: s.walker.slideSpeed, clip: s.walker.slideClip, pushed: priv(s.walker).slidePushed_, air: s.walker.airborne });
    }
    const on = rows.findIndex((r) => r.clip);
    expect(on, 'the clip comes on').toBeGreaterThan(0);
    expect(rows[on]!.sp).toBeGreaterThan(G / 4);
    const stop = rows.findIndex((r, i) => i > on && r.sp === 0);
    expect(stop, 'the wall stops the slide').toBeGreaterThan(on);
    expect(rows[stop + 1]!.sp, 'the slide restarts on the same face').toBeGreaterThan(0);
    expect(rows[stop + 1]!.sp, 'under g/4').toBeLessThan(G / 4);
    for (let i = on; i < rows.length; i++) {
      expect(rows[i]!.air, `tick ${i}: still on the face`).toBe(false);
      expect(rows[i]!.pushed, `tick ${i}: no exit (the latch held)`).toBe(true);
      expect(rows[i]!.clip, `tick ${i}: Slide stays on top until the exit or the air`).toBe(true);
    }
  });
});

describe('Codex C117 (2), C118 (3): the Slide push asks the speed STRICTLY over g/4 (D4:L455797)', () => {
  it('exactly g/4 pushes nothing; the next double over it pushes', () => {
    const a = 60 * DEG, n: [number, number, number] = [-Math.sin(a), Math.cos(a), 0], dt = TICK;
    const gain = (1 - n[1]) * G * dt;
    let s0 = G / 4 - gain;
    for (let i = 0; i < 64 && s0 + gain !== G / 4; i++) s0 = s0 + gain < G / 4 ? nextUp(s0) : nextDown(s0);
    expect(s0 + gain, 'an entry speed that steps to exactly g/4').toBe(G / 4);
    const at = slideStep(s0, n, dt, 0, 0, G);
    expect(at.speed).toBe(G / 4);
    expect(at.clip, 'exactly g/4: no Slide').toBe(false);
    const over = slideStep(nextUp(s0), n, dt, 0, 0, G);
    expect(over.speed).toBeGreaterThan(G / 4);
    expect(over.clip, 'over g/4: Slide').toBe(true);
    // The walker's own call (`steepGroundFrame`, from `Walker.slideOrMove`).
    expect(steepGroundFrame({ normalY: n[1], normal: n, span: 40, prone: false, speed: s0, dt, vx: 0, vz: 0, g: G }).clip).toBe(false);
    expect(steepGroundFrame({ normalY: n[1], normal: n, span: 40, prone: false, speed: nextUp(s0), dt, vx: 0, vz: 0, g: G }).clip).toBe(true);
  });
});

const PACK = resolve(__dirname, '../../../test-fixtures/RUN/MOTION_P.ZAR');
const HAVE_PACK = existsSync(PACK);

/** turnSlide.test.ts's part (1) scene: a 0.45 face rising to -x, meeting a flat at x = 0 (ground and side, ditype 3). */
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 4, cellsZ: 4, originX: -400, originZ: -400 };
const P = (path: string, pts: number[], ditype = 3): WorldPoly => ({ modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: pts.length / 3, cameratype: 0, points: Float32Array.from(pts) });
const T45 = Math.tan(Math.acos(0.45));
const FACE = [
  P('worldmodel/flat', [0, 0, 400, 400, 0, 400, 400, 0, -400, 0, 0, -400]),
  P('worldmodel/ramp', [-200, 200 * T45, -400, 0, 0, -400, 0, 0, 400, -200, 200 * T45, 400]),
];
function faceGrid(extra: { poly: WorldPoly; path: string }[] = []) {
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 2 }];
  extra.forEach((e, i) => owners.push({ modelName: 'worldmodel', path: e.path, first: 2 + i, count: 1 }));   // each its own object
  return buildGrid(PARAMS, [], [], [...FACE, ...extra.map((e) => e.poly)], owners);
}

/** Every `Walker.move` call a tick makes: (dx, dz, correct, parted, lift, planted). */
function movesOf(w: Walker, tick: () => void): unknown[][] {
  const proto = Walker.prototype as unknown as { move: (...a: unknown[]) => unknown };
  const orig = proto.move, got: unknown[][] = [];
  proto.move = function (this: Walker, ...a: unknown[]) { if (this === w) got.push(a); return orig.apply(this, a); };
  try { tick(); } finally { proto.move = orig; }
  return got;
}

describe.skipIf(!HAVE_PACK)(`Codex C118 (1), (2), (4): the slide exit's plant step${HAVE_PACK ? '' : ' (no test-fixtures/RUN/MOTION_P.ZAR: skipped)'}`, () => {
  beforeAll(() => { setTurnStepClips(clipsFromPack(new Uint8Array(readFileSync(PACK)), [...TURN_STEP_CLIP_NAMES])); });
  afterAll(() => { setTurnStepClips(null); });

  /**
   * C118 (2): a slide exit's landing pops the Step to the base, which takes its phase (`FUN_0028ed90` D4:L142875-142885,
   * both looped; `STEP_PUSH_AFTER_LANDING_READING`) -- the play list's pop, whatever the plant's gate: with the rifle
   * RAISED the plant writes nothing (the raise weight, D4:L455524-455531), but StandTurning's Step still plays. The scene:
   * a 60-degree slope onto a 3-tall steep step (under `SLIDE_SPAN_MIN`: no walkable stop, the exit lands), a standing body
   * turning with the rifle raised, under g/4 at the exit (no Slide).
   */
  it('C118 (2): a RAISED standing turn whose slide exit lands: the Step\'s phase is held under the landing, not reset', () => {
    const stepRun = 3 / T60;
    expect(3).toBeLessThan(SLIDE_SPAN_MIN);
    const s = scene([level('flat', 0, -60, 0), rise('step', 0, 0, stepRun, 60), rise('slope', stepRun, 3, 10, 60)]);
    expect(s.walker.place(stepRun + 5, 3 + 5 * T60 + 1, 0)).toBe(true);
    let yaw = 0, landedAt = -1, phase = NaN;
    for (let i = 0; i < 120 && landedAt < 0; i++) {
      yaw -= (FULL_TURN * TICK * 180) / Math.PI;
      const before = s.walker.landing;
      s.sim.apply({ ...BASE, seq: i + 1, yaw: ((yaw % 360) + 360) % 360, turn: -FULL_TURN, raised: true });
      if (s.walker.landing !== before && s.walker.landing !== null) { landedAt = i; phase = s.walker.footPlant.phase; }
    }
    expect(landedAt, 'the exit lands').toBeGreaterThan(0);
    expect(s.walker.landing!.speed).toBeGreaterThan(SEAL_TUNING_DEFAULTS.land_fall_rate);
    expect(s.walker.landing!.speed, 'under g/4: no Slide').toBeLessThan(G / 4);
    expect(s.walker.footPlant.stepping, 'the Step playing at the landing').toBe(true);
    expect(s.walker.footPlant.raiseWeight(), 'the rifle raised: the plant\'s gate closed').toBeGreaterThan(0);
    expect(phase).toBeGreaterThan(0);
    yaw -= (FULL_TURN * TICK * 180) / Math.PI;
    s.sim.apply({ ...BASE, seq: landedAt + 2, yaw: ((yaw % 360) + 360) % 360, turn: -FULL_TURN, raised: true });
    expect(s.walker.action?.name, 'the landing on top').toBe('land');
    expect(s.walker.footPlant.phase, 'the base holds the popped Step\'s phase').toBeCloseTo(phase, 12);
  });

  /**
   * C118 (4): the step is a POSITION when the plant wrote it on the slide's exit tick (r0004's plant writes the whole vector,
   * D4:L455542-455558, and the exit writes none, D4:L455693-455703) -- whatever its y. A fresh latch on the exit tick has
   * the anchor's height the feet's (`FOOT_PLANT_HEIGHT_READING`): its y is 0, its x and z the turned foot's.
   * The scene: the slide stops on the flat with no turn (the search's zero); the turn starts so the Step is pushed on the
   * exit tick (StandTurning's push, its anchors cleared: D4:L485327-485354, D4:L512893-512902).
   */
  it('C118 (4): a fresh latch on the exit tick (its y 0, its x and z not) is taken as the plant\'s position', () => {
    const g = faceGrid();
    const exitOf = (): number => {
      const w = new Walker(g);
      expect(w.place(-4, 4 * T45 + 2, 0)).toBe(true);
      const sim = new MoverSim(w, null);
      for (let i = 0; i < 60; i++) {
        const before = priv(w).slideTicked_;
        sim.apply({ ...BASE, seq: i + 1, yaw: 0, turn: 0, raised: false });
        if (before && !priv(w).slideTicked_) return i;
      }
      return -1;
    };
    const exit = exitOf();
    expect(exit, 'the slide exits').toBeGreaterThan(0);
    const w = new Walker(g);
    expect(w.place(-4, 4 * T45 + 2, 0)).toBe(true);
    const sim = new MoverSim(w, null);
    let yaw = 0;
    const cmd = (i: number): Command => {
      const turn = i >= exit ? -FULL_TURN : 0;                        // the turn word on the exit tick pushes the Step there
      yaw += (turn * TICK * 180) / Math.PI;
      return { ...BASE, seq: i + 1, yaw: ((yaw % 360) + 360) % 360, turn, raised: false };
    };
    for (let i = 0; i < exit; i++) sim.apply(cmd(i));
    expect(priv(w).slideTicked_, 'the tick before was a slide tick').toBe(true);
    expect(w.footPlant.stepping, 'no Step before the exit tick').toBe(false);
    const moves = movesOf(w, () => sim.apply(cmd(exit)));
    expect(priv(w).slideTicked_, 'this tick is the exit').toBe(false);
    expect(w.footPlant.stepping, 'the Step pushed on the exit tick').toBe(true);
    expect(w.footPlant.rise, 'a fresh latch: the anchor\'s height the feet\'s').toBe(0);
    expect(moves.length).toBe(1);
    const [dx, dz, , , lift, planted] = moves[0]! as [number, number, unknown, boolean, number, boolean];
    expect(Math.hypot(dx, dz), 'the plant\'s x and z step').toBeGreaterThan(1e-4);
    expect(lift).toBe(0);
    expect(planted, 'the plant\'s step on the exit tick: a position').toBe(true);
  });

  /**
   * C118 (1): r0004 applies the RESOLVED move, its y with it, before the down-probe (`FUN_005483d0` D:L413918; then
   * `FUN_005b0840`, D:L417822-417826), so a pull-back the walls stop lifts nothing. The scene: a standing body turning
   * right down the 0.45 face on to the flat keeps its speed (the search rides the plant's rise) and its exit lands, the
   * plant drawing it back up the face with a lift of about 8 u (turnSlide.test.ts's part (1)). Two walls make the walls'
   * solve stop that move (`resolveSegments`' stop, all three components 0): one at the face's foot facing the flat, which
   * the pull-back's segments cross, and one 8 u out on the flat facing back, which the look-ahead meets. A shelf 15 over
   * the foot lies within the lifted pick (the feet + the lift + the probe's lift) and out of the unlifted one.
   */
  it('C118 (1): a slide exit\'s lifted pull-back the walls stop does not stand the body on a shelf above the height it reached', () => {
    const SHELF = 15;
    const foot = P('worldmodel/foot', [0, 0, 50, 0, 0, -50, 0, 30, -50, 0, 30, 50], 2);
    expect(polygonNormal(foot.points)![0]).toBeGreaterThan(0.99);
    const far = P('worldmodel/far', [8, 0, -50, 8, 0, 50, 8, 30, 50, 8, 30, -50], 2);
    expect(polygonNormal(far.points)![0]).toBeLessThan(-0.99);
    const shelf = P('worldmodel/shelf', [-0.3, SHELF, 2, 0.6, SHELF, 2, 0.6, SHELF, -2, -0.3, SHELF, -2], 1);
    expect(polygonNormal(shelf.points)![1]).toBeGreaterThan(0.99);
    const run = (extra: { poly: WorldPoly; path: string }[]) => {
      const w = new Walker(faceGrid(extra));
      expect(w.place(-4, 4 * T45 + 2, 0)).toBe(true);
      const sim = new MoverSim(w, null);
      const path: number[][] = [];
      let yaw = 0;
      for (let i = 0; i < 40; i++) {
        yaw -= (FULL_TURN * TICK * 180) / Math.PI;
        const before = w.landing;
        const proto = Walker.prototype as unknown as { resolveSegments: (...a: unknown[]) => number[] };
        const resolve0 = proto.resolveSegments;
        let stopped = false;
        proto.resolveSegments = function (this: Walker, ...a: unknown[]) {
          const out = resolve0.apply(this, a);
          if (this === w && out[0] === 0 && out[1] === 0 && out[2] === 0) stopped = true;
          return out;
        };
        let moves: unknown[][];
        try { moves = movesOf(w, () => sim.apply({ ...BASE, seq: i + 1, yaw: ((yaw % 360) + 360) % 360, turn: -FULL_TURN, raised: false })); }
        finally { proto.resolveSegments = resolve0; }
        if (w.landing !== before && w.landing !== null) {
          const m = moves.find((a) => a[5] === true);
          return { tick: i, path, stopped, lift: m ? (m[4] as number) : 0, x: w.state.x, y: w.state.y, z: w.state.z };
        }
        path.push([w.state.x, w.state.y, w.state.z]);
      }
      return null;
    };
    const open = run([]);
    expect(open, 'the exit lands').not.toBeNull();
    expect(open!.lift, 'the plant\'s lift').toBeGreaterThan(5);
    expect(open!.x, 'unblocked, the body is drawn back up the face').toBeLessThan(-3);
    expect(open!.y, 'unblocked, its feet lifted on to the face').toBeGreaterThan(5);
    const blocked = run([{ poly: foot, path: 'worldmodel/foot0' }, { poly: far, path: 'worldmodel/far0' }, { poly: shelf, path: 'worldmodel/shelf0' }]);
    expect(blocked, 'the exit lands').not.toBeNull();
    expect(blocked!.tick, 'the same arrival').toBe(open!.tick);
    expect(blocked!.path, 'the walls and the shelf leave the slide to the flat as it was').toEqual(open!.path);
    expect(blocked!.lift).toBeGreaterThan(5);
    expect(blocked!.stopped, 'the walls stop the pull-back').toBe(true);
    expect(blocked!.y, 'the feet on the floor the stopped move reached, not on the shelf').toBeLessThan(1);
  });

  /**
   * C118 (1), its frame's LAST tick (the blind reader's gap on 4e6e9fe6bd): a game frame is two 60 Hz ticks, so a slide
   * exit can fall on the frame's FIRST tick. There the lifted pull-back is free and the body climbs; on the frame's last
   * tick the step carries no lift of its own (`lift` 0) but the frame is lifted (`plantLiftedFrame_`): the walls resolve
   * the frame's whole move from its start, the climbed height with it. If they stop it, x and z go back to the frame's
   * start, and the floor pick must start there too (the resolved move, D:L413918, D:L417822-417826) -- not from the climbed
   * feet. The scene: the start x -3.8 puts the exit on a frame's first tick; a wall at x -7 facing the flat, from 19 to 25
   * high, lies above the first tick's frame move (its segments cross x -7 at about 15.5) and across the last tick's (about
   * 20, three segments over the jam's depth: `resolveSegments`' stop); a shelf 15 over the frame's start lies within the
   * climbed feet's pick and out of the frame start's.
   */
  it('C118 (1), the frame\'s last tick: a lifted frame the walls stop on its second tick picks from the frame\'s start, not the climbed feet', () => {
    const SHELF = 15;
    const high = P('worldmodel/high', [-7, 19, 6, -7, 19, -6, -7, 25, -6, -7, 25, 6], 2);
    expect(polygonNormal(high.points)![0]).toBeGreaterThan(0.99);
    const shelf = P('worldmodel/shelf', [-0.3, SHELF, 2, 0.6, SHELF, 2, 0.6, SHELF, -2, -0.3, SHELF, -2], 1);
    const proto = Walker.prototype as unknown as {
      frameWalls: (...a: unknown[]) => number[]; resolveSegments: (...a: unknown[]) => number[];
    };
    const run = (extra: { poly: WorldPoly; path: string }[]) => {
      const w = new Walker(faceGrid(extra));
      expect(w.place(-3.8, 3.8 * T45 + 2, 0)).toBe(true);
      const sim = new MoverSim(w, null);
      const rows: { y: number; x: number; walls: unknown[][]; stopped: boolean; lifted: boolean }[] = [];
      let yaw = 0, landedAt = -1;
      for (let i = 0; i < 40 && (landedAt < 0 || i <= landedAt + 1); i++) {
        yaw -= (FULL_TURN * TICK * 180) / Math.PI;
        const before = w.landing, lifted = (w as unknown as { plantLiftedFrame_: boolean }).plantLiftedFrame_;
        const fw = proto.frameWalls, rs = proto.resolveSegments, walls: unknown[][] = [];
        let stopped = false;
        proto.frameWalls = function (this: Walker, ...a: unknown[]) { if (this === w) walls.push(a); return fw.apply(this, a); };
        proto.resolveSegments = function (this: Walker, ...a: unknown[]) {
          const out = rs.apply(this, a);
          if (this === w && out[0] === 0 && out[1] === 0 && out[2] === 0) stopped = true;
          return out;
        };
        try { sim.apply({ ...BASE, seq: i + 1, yaw: ((yaw % 360) + 360) % 360, turn: -FULL_TURN, raised: false }); }
        finally { proto.frameWalls = fw; proto.resolveSegments = rs; }
        if (w.landing !== before && w.landing !== null) landedAt = i;
        rows.push({ x: w.state.x, y: w.state.y, walls, stopped, lifted });
      }
      return { rows, landedAt };
    };
    const open = run([]);
    const L = open.landedAt;
    expect(L, 'the exit lands').toBeGreaterThan(0);
    const exitWalls = open.rows[L]!.walls[0]! as [number, number, number, number, boolean, number, number, boolean];
    expect(exitWalls[4], 'the exit on the frame\'s FIRST tick (not its end)').toBe(false);
    expect(exitWalls[6], 'the plant\'s lift').toBeGreaterThan(5);
    expect(open.rows[L]!.y, 'the first tick climbs').toBeGreaterThan(5);
    const blocked = run([{ poly: high, path: 'worldmodel/high0' }, { poly: shelf, path: 'worldmodel/shelf0' }]);
    expect(blocked.landedAt).toBe(L);
    expect(blocked.rows.slice(0, L + 1).map((r) => [r.x, r.y]), 'the wall and the shelf leave the slide and the first tick\'s climb as they were').toEqual(open.rows.slice(0, L + 1).map((r) => [r.x, r.y]));
    expect(blocked.rows[L]!.stopped, 'the first tick\'s move free').toBe(false);
    const last = blocked.rows[L + 1]!, lastWalls = last.walls[0]! as [number, number, number, number, boolean, number, number, boolean];
    expect(last.lifted, 'the frame lifted').toBe(true);
    expect(lastWalls[4], 'the frame\'s last tick').toBe(true);
    expect(lastWalls[6], 'no lift of its own').toBe(0);
    expect(last.stopped, 'the walls stop the frame\'s move').toBe(true);
    expect(last.x, 'x back near the frame\'s start').toBeGreaterThan(-1);
    expect(last.y, 'the feet on the floor at the frame\'s start, not on the shelf').toBeLessThan(1);
  });

  /**
   * THE PORT'S MODEL, NOT A READING (the review's (a) on 4099c4321d): an exit landing after `Slide` was pushed hands the
   * Step's phase on as any landing does (`FootPlant.landed`). The original's side is unread: whether the `Slide` push
   * removes the Step beneath (research 391 s16.3, U1) and whether its phase moves under `Slide` (U2); the pop hands a
   * phase on only when both plays are looped (D4:L142875-142882), and `Slide` is a one-shot (`seal_slide`, research 201
   * s3), so a Step still beneath it at the landing is the port's assumption (`FOOT_PLANT_SLIDE_READING`: the anchor, and
   * so the Step, kept through a slide). Pinned so a change to it is seen; settled by a capture of a turning slide that
   * pushes `Slide` (none under the corrected set-up: slideCapturePc1's FAST-B note).
   */
  it('the port\'s model: a rifle-down standing turn whose slide pushes Slide and whose exit lands keeps the Step\'s phase under the landing', () => {
    const stepRun = 3 / T60;
    const s = scene([level('flat', 0, -60, 0), rise('step', 0, 0, stepRun, 60), rise('slope', stepRun, 3, 10, 60)]);
    expect(s.walker.place(stepRun + 9, 3 + 9 * T60 + 1, 0)).toBe(true);
    let yaw = 0, landedAt = -1, phase = NaN, clipBefore = false;
    for (let i = 0; i < 120 && landedAt < 0; i++) {
      yaw -= (FULL_TURN * TICK * 180) / Math.PI;
      const before = s.walker.landing, clip = s.walker.slideClip;
      s.sim.apply({ ...BASE, seq: i + 1, yaw: ((yaw % 360) + 360) % 360, turn: -FULL_TURN, raised: false });
      if (s.walker.landing !== before && s.walker.landing !== null) { landedAt = i; phase = s.walker.footPlant.phase; clipBefore = clip; }
    }
    expect(landedAt, 'the exit lands').toBeGreaterThan(0);
    expect(clipBefore, 'Slide pushed before the exit').toBe(true);
    expect(s.walker.landing!.speed).toBeGreaterThan(G / 4);
    expect(s.walker.footPlant.stepping, 'the Step playing at the landing').toBe(true);
    yaw -= (FULL_TURN * TICK * 180) / Math.PI;
    s.sim.apply({ ...BASE, seq: landedAt + 2, yaw: ((yaw % 360) + 360) % 360, turn: -FULL_TURN, raised: false });
    expect(s.walker.action?.name, 'the landing on top').toBe('land');
    expect(s.walker.footPlant.phase, 'the port\'s model: the phase held').toBeCloseTo(phase, 12);
  });
});
