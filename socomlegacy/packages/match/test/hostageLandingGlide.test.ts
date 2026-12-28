import { describe, expect, it } from 'vitest';
import { buildGrid, GAME_FRAME_DT, type AiLoc, type GridParams, type WorldPoly } from '@s2u/scene';
import { ACTION_CLIPS, Walker } from '../../viewer/src/mover';
import { HostageFollow, type FollowPlanner, type FollowPoint } from '../src/hostageFollow';

/**
 * R0004-MOVER row 7, Codex C86 (2) (simulation track; reading, pending review): an escorted hostage's floor move AFTER
 * A LANDING, through the follower (`HostageFollow`: the drop is ticked while `thrown`, the floor moves are `glideAi`'s).
 *
 * - The response. While the body's action is Jump launch / Jump fall (`FUN_0058d580`, ids 8 and 9, D4:L486308-486321),
 *   Jump land / Jump land hard (`FUN_0058d540`, ids 10 and 11, D4:L486290-486303) or a knock's fall (`FUN_0058d660`),
 *   `FUN_0054cf30` takes the flag at D4:L453705-453714 and, for each kept hit, puts the displacement OUT by the record's
 *   depth behind the face -- `(end - hit) . n` under 0 adds its negation along `n` (D4:L453777-453790) -- instead of
 *   taking the displacement's part along the face's normal off (D4:L453791-453803). For a wall met head on, the record's
 *   end is held on the face: the body stops the line's reach short of it, where the projection stops it dead.
 * - The lifetime. The body's Tick advances its action stack every frame (r0004 `FUN_00556050` -> `FUN_0057f580` at
 *   D4:L457158; r0001 `FUN_00550ef0` -> `FUN_0057a330` at D:L418454) for a body past its returns (`+0x105c` bit 6,
 *   D4:L456765-456767; no controller, D4:L456775-456778; the controller's +0x10 answering 0, D4:L456782-456785, which
 *   `CSealCtrlAi`'s never does, r0001 `FUN_0056fd00` D:L433519; posture 8, dead, D4:L456804-456806), so a STILL
 *   follower's landing comes off at its clip's end; a commanded one's is cut by its command first (the F1 block below).
 *   The follower ticked its walker only while `thrown`, so the landing stood on top for the rest of the round (the deep
 *   review's F-C).
 */

const DT = GAME_FRAME_DT;
const quad = (path: string, pts: number[], ditype = 2): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags: 0, points: Float32Array.from(pts),
});
const FLOOR = quad('worldmodel/floor', [-100, 0, 100, 100, 0, 100, 100, 0, -100, -100, 0, -100], 3);
/** A wall across +x at x 5, facing -x (the hostage's side). */
const WALL = quad('worldmodel/wall', [5, -10, -10, 5, -10, 10, 5, 60, 10, 5, 60, -10]);
const cell = (x: number): AiLoc => ({ map: 0, x, z: 0 });
const point = (x: number): FollowPoint => ({ ...cell(x), link: false, action: false, width: 0 });

function follower(): { f: HostageFollow; w: Walker } {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const polys = [FLOOR, WALL];
  const grid = buildGrid(params, [], [], polys, polys.map((p, i) => ({ modelName: p.modelName, path: p.path, first: i, count: 1 })));
  const planner: FollowPlanner = {
    locate: () => cell(0), point: (p) => [p.x * 10, 0, 0], traversable: () => true, canTravel: () => true,
    plan: (a, b) => ({ points: [point(a.x), point(b.x)], cost: 0 }), correctMotion: (_l, at) => [at[0], at[1], at[2]],
  };
  const f = new HostageFollow(planner, grid, [0, 0, 0], -90);
  return { f, w: (f as unknown as { walker: Walker }).walker };
}

/** Lifts the hostage `height` over the floor and lets it fall through the follower's own frames until it lands. */
function drop(f: HostageFollow, w: Walker, height: number): void {
  w.state.y += height;
  w.setAirborne(true);
  for (let i = 0; i < 240 && w.airborne; i++) f.physics(DT);
  expect(w.airborne, 'landed').toBe(false);
}

describe("R0004-MOVER row 7 (C86 (2)): the follower's floor glide under a landing puts the move out by the record's depth (D4:L453705-453714, D4:L453777-453790)", () => {
  for (const [name, height] of [['landHard', 130], ['land', 2]] as const) {
    it(`Jump ${name === 'land' ? 'land' : 'land hard'}: a shove into a wall stops with the line's end on the face (0.1 short of the projection's 0)`, () => {
      const { f, w } = follower();
      drop(f, w, height);
      expect(w.action?.name).toBe(name);
      // The line: the feet + step_height, 1 + 4.9 long; the wall at 5 holds its end there: x 1 - (5.9 - 5) = 0.1.
      const moved = f.shove(1, 0);
      expect(w.wallHits().map((h) => h.poly.path)).toEqual(['worldmodel/wall']);
      expect(moved).toBeCloseTo(0.1, 6);
      expect(w.state.x).toBeCloseTo(0.1, 6);
    });
  }
});

describe("R0004-MOVER row 7 (C86 (2)): the landing comes off at its clip's end through the follower's frames (r0004 FUN_00556050 -> FUN_0057f580, D4:L457158)", () => {
  it('Jump land hard: on top for its clip, then off; the floor glide projects again after it', () => {
    const { f, w } = follower();
    drop(f, w, 130);
    const a = w.action!;
    expect(a.name).toBe('landHard');
    expect(a.seconds).not.toBeNull();
    const frames = Math.ceil(a.seconds! / DT);
    for (let i = 0; i < frames - 2; i++) f.physics(DT);
    expect(w.action?.name, 'still landing before its end').toBe('landHard');
    for (let i = 0; i < 3; i++) f.physics(DT);
    expect(w.action?.name ?? null, 'off at its end').not.toBe('landHard');
    expect(f.shove(1, 0), 'the projection: the wall takes the whole move').toBeCloseTo(0, 9);
  });
});

/**
 * R0004-MOVER row 7, the fresh review's F1 (reading, pending review): the landing is CUT by the hostage's own command.
 * Each frame r0004's Tick reads the body's stick (`FUN_005b5660`, D4:L456861) and, while the top action is the one the
 * frame began with and CanInterrupt allows (`FUN_0058d250`, D4:L486176-486238: past the clip's NoInterrupt; its AI branch,
 * D4:L486197-486207, refuses ids 100, 99, 0x19, 0x13, 0x11 and one run-time id, so Jump land (10) and Jump land hard
 * (11) stay cuttable), any axis past 0.1 cuts it (D4:L456866-456895), before the clock (D4:L457158). An AI body's stick
 * is its controller's command, copied in PreTick (r0004 `FUN_00557080` D4:L457317-457319; r0001 `FUN_00551ec0`
 * D:L418613-418615). The clip's NoInterrupt and phase are the player's table and test (`ACTION_CLIPS`, `pastNoInterrupt`,
 * LATER 1710): Jump land's 0 cuts on the first frame after the touchdown, Jump land hard's 0.35 of 0.95 s (playback 1 x
 * 19/20) once its clock passes 0.3325 s -- the tenth frame after the touchdown at the game frame. And the stick reaches
 * the landing's own still test: `FUN_005b5660` zeroes it in the air (D4:L508006-508009) but not on the frame its probe
 * finds the floor, so a follower landing while it commands a move pushes no Jump land (`FUN_005b52b0`, D4:L508117).
 */
type Driven = { steering: { forward: number; side: number; turn: number }; move(dt: number, forward: number, side: number, raw: AiLoc | null, here: AiLoc): void };
describe("R0004-MOVER row 7 (F1): the hostage's own command cuts its landing (FUN_00556050 D4:L456861-456895; FUN_0058d250 D4:L486197-486207)", () => {
  it('Jump land hard, then a follower moving into a wall: put out while the landing is on top, cut at its NoInterrupt (the 10th frame), projected after', () => {
    const { f, w } = follower();
    drop(f, w, 130);
    expect(w.action?.name).toBe('landHard');
    const d = f as unknown as Driven;
    d.steering.forward = 1;
    const c = ACTION_CLIPS.landHard, span = c.playback * (c.frames - 1) / c.frames;
    let cutAt = 1;
    while (!(cutAt * DT / span > c.noInterrupt)) cutAt++;
    expect(cutAt).toBe(10);
    for (let k = 1; k <= cutAt + 2; k++) {
      f.physics(DT);
      w.state.x = 0;
      d.move(DT, 1, 0, cell(0), cell(0));
      const onTop = w.action?.name === 'landHard';
      expect(onTop, `frame ${k}: on top`).toBe(k < cutAt);
      // The move 2.17 ahead, the line 4.9 past it: put out, the line's end held on the wall at 5 (x 0.1); projected, 0.
      expect(w.state.x, `frame ${k}: the response`).toBeCloseTo(onTop ? 0.1 : 0, 6);
    }
  });
  it('Jump land (a soft landing with no command), then the follower moves: cut on the first frame after the touchdown, projected', () => {
    const { f, w } = follower();
    drop(f, w, 2);
    expect(w.action?.name).toBe('land');
    const d = f as unknown as Driven;
    d.steering.forward = 1;
    f.physics(DT);
    w.state.x = 0;
    d.move(DT, 1, 0, cell(0), cell(0));
    expect(w.action).toBeNull();
    expect(w.state.x).toBeCloseTo(0, 6);
  });
  it('a soft landing while the follower commands a move pushes no Jump land (the still test reads the command)', () => {
    const { f, w } = follower();
    (f as unknown as Driven).steering.forward = 1;
    drop(f, w, 2);
    expect(w.action).toBeNull();
  });
  it('a STILL follower keeps Jump land to its clip\'s end: a zero command never cuts', () => {
    const { f, w } = follower();
    drop(f, w, 2);
    const a = w.action!;
    expect(a.name).toBe('land');
    const d = f as unknown as Driven;
    const frames = Math.ceil(a.seconds! / DT);
    for (let k = 1; k < frames - 1; k++) {
      f.physics(DT);
      d.move(DT, 0, 0, cell(0), cell(0));
      expect(w.action?.name, `frame ${k}`).toBe('land');
    }
  });
});
