// @vitest-environment node
/**
 * LATER 1713 (`AIR_WALLS_PER_TICK_READING` 'per-frame'): the bookkeeping of `Walker.airFrameWalls`, the air frame met
 * once from its start. The Codex second read cx-1713 (FAIL high, 2026-11-29): F1, a provisional correction made on a
 * tick between two frame ends survived a frame end whose resolve met no wall; F2, the next frame started from a height
 * recorded before the tick's floor correction. No disc: a flat world, the walls' resolve stubbed where a case needs a
 * between-tick hit (the bookkeeping is under test, not the geometry).
 */
import { describe, expect, it } from 'vitest';
import { buildGrid, GameFrameAccumulator, type Grid, type WorldPoly } from '@s2u/scene';
import { AIR_FRAME_CAST_READING, AIR_WALLS_PER_TICK_READING, TICK, Walker } from '../src/mover';
import { GAME_FRAME_DT } from '@s2u/scene';

const quad = (pts: number[], path: string): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(pts),
});
function world(polys: WorldPoly[]): Grid {
  const owners = polys.map((p, first) => ({ modelName: p.modelName, path: p.path, first, count: 1 }));
  return buildGrid({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 }, [], [], polys, owners);
}
const STILL = { forward: 0, right: 0, boost: false };
type Resolve = (d: [number, number, number]) => [number, number, number];
const inner = (w: Walker) => w as unknown as { resolveSegments: Resolve; airFrom_: [number, number, number] | null; resolvedNormals_: [number, number, number][]; resolvedStop_: boolean };

describe('LATER 1713: the air frame met once from its start (airFrameWalls)', () => {
  it("F1: a between tick's provisional hold is undone when the frame end meets no wall -- the frame ends at its start plus its moves (RED: one tick short)", () => {
    expect(AIR_WALLS_PER_TICK_READING).toBe('per-frame');
    const w = new Walker(world([quad([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200], 'worldmodel/floor')]));
    expect(w.place(0, 1, 0)).toBe(true);
    Object.assign(w.state, { y: 80, vx: 30, vz: 0 });
    w.setAirborne(true, 0);
    const x0 = w.state.x;
    // The first resolve (the flight's first tick, between two frame ends) is held by a wall that is not there at the frame
    // end (as a wind-up's slant down meeting a low face the impulse then clears); every later resolve meets nothing.
    const real = inner(w).resolveSegments.bind(w);
    let calls = 0;
    inner(w).resolveSegments = (d) => (++calls === 1 ? [0, d[1], 0] : real(d));
    // The flight's first game frame spans three ticks (the air clock reset at the take-off: 525/15734 s > 2/60).
    w.tick(STILL); w.tick(STILL); w.tick(STILL);
    expect(w.airborne).toBe(true);
    expect(w.state.x - x0, 'the frame end: its start + its three ticks of carry').toBeCloseTo(30 * 3 * TICK, 6);
  });

  it('F2: a frame end records the next frame start where the tick left the body, after the floor ridden (RED: the height before the ride)', () => {
    // A floor at 0 for x < 10 and a raised one at 4 from x 10 (its face under the feet + step height: no wall record meets
    // it); the body rising slowly over the edge on a frame-end tick (the third: the first frame spans three) rides the
    // raised floor up and stays in the air (FUN_0059ad30) -- the next frame's walls start from there.
    const w = new Walker(world([
      quad([-200, 0, 200, 10, 0, 200, 10, 0, -200, -200, 0, -200], 'worldmodel/low'),
      quad([10, 4, 200, 200, 4, 200, 200, 4, -200, 10, 4, -200], 'worldmodel/high'),
      quad([10, 0, 200, 10, 4, 200, 10, 4, -200, 10, 0, -200], 'worldmodel/face'),
    ]));
    expect(w.place(7.5, 1, 0)).toBe(true);
    Object.assign(w.state, { y: 1, vx: 60, vz: 0 });
    w.setAirborne(true, 40);
    const clock = new GameFrameAccumulator();
    let checked = 0;
    for (let i = 0; i < 9 && w.airborne; i++) {
      w.tick(STILL);
      const ends = clock.advance(TICK) > 0;
      if (!ends || !w.airborne) continue;
      const from = inner(w).airFrom_!, s = w.state;
      expect([from[0], from[1], from[2]].map((v) => +v.toFixed(6)), `tick ${i + 1}: the next frame starts where this one left the body`)
        .toEqual([s.x, s.y, s.z].map((v) => +v.toFixed(6)));
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
    expect(w.state.y, 'the body rode the raised floor').toBeGreaterThanOrEqual(4 - 1e-6);
  });

  it('F2: a body moved in height between two ticks (a correction, a placing) starts a new frame there (RED: the old height)', () => {
    const w = new Walker(world([quad([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200], 'worldmodel/floor')]));
    expect(w.place(0, 1, 0)).toBe(true);
    Object.assign(w.state, { y: 80, vx: 30, vz: 0 });
    w.setAirborne(true, 0);
    w.tick(STILL); w.tick(STILL); w.tick(STILL);                     // the first frame, ended
    w.tick(STILL);                                                   // into the second
    w.state.y += 3;                                                  // moved up between two ticks, x and z as they were
    const at: number[] = [];
    const real = inner(w).resolveSegments.bind(w);
    inner(w).resolveSegments = (d) => { at.push(w.state.y); return real(d); };
    const y = w.state.y;
    w.tick(STILL);
    expect(at[0], "the resolve's origin: the moved body's height").toBeCloseTo(y, 6);
  });

  it("AIR_FRAME_CAST_READING 'frame-dt' (the Fable re-review's N2): every resolve of the flight's first frame -- three ticks -- is cast on ONE game frame's displacement, the carry x GAME_FRAME_DT", () => {
    expect(AIR_FRAME_CAST_READING).toBe('frame-dt');
    const w = new Walker(world([quad([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200], 'worldmodel/floor')]));
    expect(w.place(0, 1, 0)).toBe(true);
    Object.assign(w.state, { y: 80, vx: 30, vz: 0 });
    w.setAirborne(true, 0);
    const cast: number[] = [];
    const real = inner(w).resolveSegments.bind(w);
    inner(w).resolveSegments = (d) => { cast.push(d[0]); return real(d); };
    w.tick(STILL); w.tick(STILL); w.tick(STILL);                     // the first frame: three ticks, the last its end
    expect(cast.length).toBe(3);
    // Summed, the frame's x would be 30 x 3 / 60 = 1.5 (was, 5dc8d8f320); one game frame's is 30 x 525/15734 = 1.0010.
    for (const x of cast) expect(x).toBeCloseTo(30 * GAME_FRAME_DT, 6);
  });

  // R93 (`AIR_FRAME_BRIDGE_READING` 'once-slide'; was R2's scale-back, 84d3ce97ae: 0.75): the resolve is applied once and the
  // excess beyond one game frame added on top (no face kept here to slide it along): half the cast + 30 x (3 TICK - GAME_FRAME_DT).
  it("AIR_FRAME_BRIDGE_READING 'once-slide' (R93): a frame-end resolve that halves the cast moves the body that half once, plus the frame's excess beyond one game frame", () => {
    const w = new Walker(world([quad([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200], 'worldmodel/floor')]));
    expect(w.place(0, 1, 0)).toBe(true);
    Object.assign(w.state, { y: 80, vx: 30, vz: 0 });
    w.setAirborne(true, 0);
    const x0 = w.state.x;
    // The two between ticks meet nothing; the frame end's resolve (the third) keeps half the cast (a wall's slide).
    let calls = 0;
    const real = inner(w).resolveSegments.bind(w);
    inner(w).resolveSegments = (d) => (++calls === 3 ? [d[0] / 2, d[1], d[2] / 2] : real(d));
    w.tick(STILL); w.tick(STILL); w.tick(STILL);
    expect(w.state.x - x0).toBeCloseTo(0.5 * 30 * GAME_FRAME_DT + 30 * (3 * TICK - GAME_FRAME_DT), 6);
  });

  // R87 (the controller's ruling, 2026-11-29, provisional, medium: the scaled bridge (A), the only option matching the
  // r0004 ditch capture 6/6) and the Codex re-read cx-1713-fix's ask: a NON-JAMMING side contact, pinned at the port's
  // value. A body in the air moving along a wall 2.5 u to its side (x 1.5, the face at x 4; vz 30) is put out along the
  // face's normal on the flight's first frame end: 3.5963 u under 'frame-dt' (the push-out scaled back by 1 / k, k = 2/3:
  // 1.498 x the once-applied 2.4000 of 'per-tick') -- the named cost of the bridge (`AIR_FRAME_CAST_READING`); then held
  // there, the carry along the face untouched. The port's own value, no capture (a side-contact take-off at a jam
  // threshold is queued). The hub, 2026-11-29.
  // R93 (the controller, on the second fresh Fable review: FUN_0054cf30 applies the put-out ONCE, as a distance; the 1.5 x
  // was a deviation): the bridge applies the frame's resolve once and adds only the excess move beyond one game frame, slid
  // along the kept faces -- so the side put-out is the once-applied 2.400 (per-tick's), not 3.596. RED at 84d3ce97ae.
  it('R87 / R93: a non-jamming side contact on the first air frame -- put out ONCE, 2.400 u along the normal (as per-tick), then held; the carry along the face kept', () => {
    const w = new Walker(world([
      quad([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200], 'worldmodel/floor'),
      { ...quad([4, -10, -100, 4, -10, 100, 4, 100, 100, 4, 100, -100], 'worldmodel/wall'), ditype: 2 },
    ]));
    expect(w.place(1.5, 1, 0)).toBe(true);
    Object.assign(w.state, { x: 1.5, y: 30, z: 0, vx: 0, vz: 30, yaw: 0 });
    w.setAirborne(true, 0);
    const xs: number[] = [];
    for (let i = 0; i < 6; i++) { w.tick(STILL); xs.push(w.state.x); }
    expect(xs[2]!, 'the first frame end (tick 3)').toBeCloseTo(-0.9, 3);
    expect(xs[5]!, 'held after it').toBeCloseTo(-0.9, 3);
    expect(w.state.z).toBeCloseTo(6 * 30 / 60, 6);
    expect(w.carriedAir.z).toBeCloseTo(30, 6);
  });

  // The Fable final-sha delta (F1): the excess's projection off the kept faces (the delta re-read's D1) held by a case.
  // The frame end's resolve is stubbed to keep the cast changed (a wall met) and to report its kept normals; what the
  // tick adds beyond the frame's resolve is the excess. Two faces in a wedge, (0,0,1) checked first then (-0.8,0,-0.6):
  // one pass leaves the excess into the first (by 0.48 of it), so it needs the further passes -- it ends going into neither
  // (cleared, or reduced to its crease part, or dropped); a perpendicular pair: cleared in one pass.
  const excessWith = (normals: [number, number, number][], vz = 0): [number, number] => {
    const w = new Walker(world([quad([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200], 'worldmodel/floor')]));
    expect(w.place(0, 1, 0)).toBe(true);
    Object.assign(w.state, { y: 80, vx: 30, vz });
    w.setAirborne(true, 0);
    const x0 = w.state.x, z0 = w.state.z;
    let calls = 0;
    const real = inner(w).resolveSegments.bind(w);
    inner(w).resolveSegments = (d) => {
      if (++calls < 3) return real(d);
      inner(w).resolvedNormals_ = normals; inner(w).resolvedStop_ = false;
      return [d[0] * 0.5, d[1], d[2] * 0.5];                         // the frame's resolve: half the cast kept
    };
    w.tick(STILL); w.tick(STILL); w.tick(STILL);
    const metX = 0.5 * 30 * GAME_FRAME_DT, metZ = 0.5 * vz * GAME_FRAME_DT;
    return [w.state.x - x0 - metX, w.state.z - z0 - metZ];
  };
  it("AIR_FRAME_BRIDGE_READING's excess: off a wedge's two faces it goes into neither (more than one pass); off a perpendicular pair it is cleared in one pass", () => {
    const into = (e: [number, number], n: [number, number, number]): number => e[0] * n[0] + e[1] * n[2];
    const acute: [number, number, number][] = [[0, 0, 1], [-0.8, 0, -0.6]];
    const ea = excessWith(acute);
    for (const n of acute) expect(into(ea, n), `excess into ${n}`).toBeGreaterThanOrEqual(-1e-9);
    const square: [number, number, number][] = [[-1, 0, 0], [0, 0, 1]];
    const es = excessWith(square);
    expect(es[0]).toBeCloseTo(0, 9);                                  // the excess was along +x: wholly into the first face
    expect(es[1]).toBeCloseTo(0, 9);
  });

  // The Codex delta re-read cx-1713-d15 (F1, FAIL medium): the fallback must keep the travel neither face blocks. Two faces
  // whose crease is the z axis, (-0.6,0.8,0) and (-0.6,-0.8,0), and an excess along +x and +z: the projections converge
  // slowly in x/y, so a whole-vector stop after four passes drops the z travel too. The excess's z must be kept (as with no
  // face at all), its x cleared.
  it("AIR_FRAME_BRIDGE_READING's excess between two faces keeps its travel along their crease (cx-1713-d15 F1)", () => {
    const free = excessWith([], 30);
    expect(Math.abs(free[1]), 'the harness has an excess along z').toBeGreaterThan(1e-3);
    const crease = excessWith([[-0.6, 0.8, 0], [-0.6, -0.8, 0]], 30);
    expect(crease[1]).toBeCloseTo(free[1], 6);
    expect(crease[0]).toBeCloseTo(0, 6);
  });

  // LATER 1887 (AIR-WALLS-SINGLE-FACE-SLIDE-PIN; the Codex re-read cx-1713-d15-fix's finding and the Fable delta's G1 / G4):
  // the excess's projection and its crease fallback held face by face, in 3-D. `disp` is a three-tick flight's displacement
  // with the frame end's resolve stubbed (half the cast kept, the given normals reported). A box of six faces drops the
  // excess whole (each axis projected out), so its displacement is the met part alone and anything else minus it is that
  // run's x and z as kept. ONLY x and z: under AIR_HEIGHT_READING 'altitude' the bridge's y never reaches the state (mover.ts,
  // `s.y = from + dy`, the frames' own altitude step), so the y it keeps or drops is unobservable here; internally the excess
  // has a y part Y < 0 (gravity on the third tick) beside its +x (Codex cx-1887 F1).
  // G1: a tilted normal reaches the bridge in play in two cases only: a knock's fall (`fallForward` / `fallBackwards`:
  // segmentHit keeps a floor-like face, `fallOver`) and a face EXACTLY at the slope (segmentHit admits ny <= slope,
  // resolveSegments zeroes y only when ny < slope). Every other kept normal is levelled, so its creases are vertical and
  // the fallback moves no x or z; with either of the two a crease can tilt (LATER 1887's reviews: F1, cx-1887 F2).
  const disp = (normals: [number, number, number][], vx: number, vz: number): [number, number, number] => {
    const w = new Walker(world([quad([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200], 'worldmodel/floor')]));
    expect(w.place(0, 1, 0)).toBe(true);
    Object.assign(w.state, { y: 80, vx, vz });
    w.setAirborne(true, 0);
    const x0 = w.state.x, y0 = w.state.y, z0 = w.state.z;
    let calls = 0;
    const real = inner(w).resolveSegments.bind(w);
    inner(w).resolveSegments = (d) => {
      if (++calls < 3) return real(d);
      inner(w).resolvedNormals_ = normals; inner(w).resolvedStop_ = false;
      return [d[0] * 0.5, d[1], d[2] * 0.5];
    };
    w.tick(STILL); w.tick(STILL); w.tick(STILL);
    return [w.state.x - x0, w.state.y - y0, w.state.z - z0];
  };
  const BOX: [number, number, number][] = [[-1, 0, 0], [1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const kept = (normals: [number, number, number][], vx = 30, vz = 0): [number, number, number] => {
    const d = disp(normals, vx, vz), met = disp(BOX, vx, vz);
    return [d[0] - met[0], d[1] - met[1], d[2] - met[2]];
  };

  it("LATER 1887: off ONE kept face the excess slides along it -- its into-face part removed, the rest kept", () => {
    const [ex, , ez] = kept([]);                                  // the free excess's x and z: along +x
    expect(ex).toBeGreaterThan(0.1);
    expect(Math.abs(ez)).toBeLessThan(1e-9);
    const slid = kept([[-0.6, 0, 0.8]]);                          // into it by 0.6 of the excess: (1,0,0) -> (0.64, 0, 0.48)
    expect(slid[0]).toBeCloseTo(0.64 * ex, 6);                    // the face has no y, so the excess's Y does not enter
    expect(slid[2]).toBeCloseTo(0.48 * ex, 6);
  });

  it("LATER 1887 (Fable G4): three faces whose only admissible crease is vertical: no x or z of the excess is kept", () => {
    // Still into a face after the four passes (the excess (E, Y, 0), Y < 0). The longest crease part, along faces 1 x 3,
    // ~(0.36E - 0.48Y, -0.48E + 0.64Y, 0), goes into face 2 and is refused by the guard; faces 2 x 3 meet along y, and that
    // part (0, Y, 0) goes into none, so it is the one kept -- vertical, so x and z are dropped (and its y is the altitude's
    // to discard, above). With the guard dropped the 1 x 3 part is kept and x moves.
    const k = kept([[-0.8, -0.6, 0], [-0.8, 0, -0.6], [0, 0, 1]]);
    expect(k[0]).toBeCloseTo(0, 6);
    expect(k[2]).toBeCloseTo(0, 6);
  });
});
