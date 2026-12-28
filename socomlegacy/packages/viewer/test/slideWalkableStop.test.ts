import { describe, expect, it } from 'vitest';
import { GAME_FRAME_DT, polygonNormal, probeGround, type WorldPoly } from '@s2u/scene';
import { TICK } from '../src/mover';
import { SEAL_TUNING_DEFAULTS } from '../src/physics';
import { SLIDE_SEARCH_READING, SLIDE_SPAN_MIN, slideFloorSearch, slideStep } from '../src/steepSlide';
import { poly, scene, still } from './parity/world';

/**
 * R0004-MOVER, HandleSliding (`r0004:0x00553be0`, r0001 `FUN_0054edf0`; research 391 s2.5 and s16; reading, pending
 * review). Synthetic geometry; no measurement of the original running.
 *
 * Each sliding frame the driver searches for the floor along the frame's displacement: from the feet plus k times the
 * displacement (`+0xf44..+0xf4c`), k from 1 by 0.1 while under 10 and nothing is found (D4:L455762-455778), the probe
 * point lowered by the frame's distance (speed x dt, D4:L455774) and the pick's window that distance (D4:L455776-455777;
 * `FUN_005bb370`, the pick `FUN_005bc180` D4:L511631-511674). r0004 adds (D4:L455792-455795): when the floor found -- its
 * y plus its soil's offset (D4:L455784) -- is above the probe point and its normal's y is over 0 and over `max_slope`
 * (`DAT_0044f5f8`, the dynamics table's +0x18), the slide speed `+0x1344` is zeroed. The frame's displacement is already
 * written (D4:L455757-455758), so the body still moves this frame; the next frame's exit (D4:L455699-455703) finds the
 * speed 0 and plays no landing. r0001 has no such stop (D:L417181-417194): there the exit lands whenever the speed is
 * over `land_fall_rate` (D:L417102-417103).
 *
 * Every face here is wound to face up (Newell's normal y > 0): nothing stands on a back face (the MP61 lane's
 * one-sided ground probe).
 */

const DEG = Math.PI / 180;
const T60 = Math.tan(60 * DEG);

/** A plane rising along +x from (x0, y0) at `degrees`, `run` across in x, z in [-20, 20]; wound to face up. */
function rise(name: string, x0: number, y0: number, run: number, degrees: number): WorldPoly {
  const y1 = y0 + run * Math.tan(degrees * DEG);
  return poly(name, [x0, y0, 20, x0 + run, y1, 20, x0 + run, y1, -20, x0, y0, -20], 1);
}
/** A level floor at `y` over x in [x0, x1], z in [-40, 40]; wound to face up. */
function level(name: string, y: number, x0: number, x1: number): WorldPoly {
  return poly(name, [x0, y, 40, x1, y, 40, x1, y, -40, x0, y, -40], 1);
}

/** Ticks the walker idle until `done` or `max` ticks; the per-tick record. */
function run(w: ReturnType<typeof scene>['walker'], max: number) {
  const rows: { x: number; y: number; speed: number; landed: boolean }[] = [];
  for (let i = 0; i < max; i++) {
    const before = w.landing;
    w.tick(still);
    rows.push({ x: w.state.x, y: w.state.y, speed: w.slideSpeed, landed: w.landing !== before && w.landing !== null });
  }
  return rows;
}

describe('R0004-MOVER HandleSliding: the slide stops on a walkable floor ahead (research 391 s2.5, s16)', () => {
  it('every face of these scenes faces up', () => {
    for (const p of [rise('a', 0, 0, 10, 60), level('b', 0, -60, 0)]) expect(polygonNormal(p.points)![1]).toBeGreaterThan(0);
  });

  it('the reading: the frame rise at the search is the foot plant\'s y where it wrote the step, else 0 (the ground velocity has no y); the search runs on each slide step', () => {
    expect(SLIDE_SEARCH_READING).toEqual({ rise: 'plant', step: 'tick' });
  });

  it('a 60-degree slope running onto a level floor: the speed, over land_fall_rate, is zeroed and the exit plays no landing', () => {
    // r0001 lands here (the exit over 40, D:L417102-417103); r0004's search finds the level floor under the frame's
    // destination, above the probe point and walkable, and zeroes the speed first (D4:L455792-455795).
    const s = scene([level('flat', 0, -60, 0), rise('slope', 0, 0, 10, 60)]);
    const x = 8.5;
    expect(s.walker.place(x, x * T60 + 1, 0)).toBe(true);
    const rows = run(s.walker, 120);
    const peak = Math.max(...rows.map((r) => r.speed));
    expect(peak, 'the slide got past land_fall_rate').toBeGreaterThan(SEAL_TUNING_DEFAULTS.land_fall_rate);
    // The stop tick: the speed falls from its peak to 0 on a tick the body still moved downhill, from the slope.
    const stop = rows.findIndex((r, i) => i > 0 && rows[i - 1]!.speed > SEAL_TUNING_DEFAULTS.land_fall_rate && r.speed === 0);
    expect(stop, 'a tick zeroes the speed from over land_fall_rate').toBeGreaterThan(0);
    expect(rows[stop]!.x, 'the stop tick still takes its displacement').toBeLessThan(rows[stop - 1]!.x);
    expect(rows[stop - 1]!.x, 'the body was on the slope before the stop tick').toBeGreaterThan(0);
    expect(rows.some((r) => r.landed), 'no exit landing').toBe(false);
    expect(s.walker.landing).toBeNull();
    expect(s.walker.slideSpeed).toBe(0);
    expect(s.walker.state.x).toBeLessThan(0);
    expect(s.walker.state.y).toBeCloseTo(0, 6);
  });

  it('the same slope onto a 3-tall steep step: no walkable hit, so the exit over land_fall_rate still lands', () => {
    // The step is steeper than max_slope (no stop) and under SLIDE_SPAN_MIN tall (it holds a standing body, so the next
    // frame's slide test answers 0): the exit runs with the speed over 40 and lands, in both builds.
    const stepRun = 3 / T60;
    const s = scene([level('flat', 0, -60, 0), rise('step', 0, 0, stepRun, 60), rise('slope', stepRun, 3, 10, 60)]);
    expect(3).toBeLessThan(SLIDE_SPAN_MIN);
    const x = stepRun + 8.5;
    expect(s.walker.place(x, 3 + 8.5 * T60 + 1, 0)).toBe(true);
    const rows = run(s.walker, 120);
    const at = rows.findIndex((r) => r.landed);
    expect(at, 'the exit landed').toBeGreaterThan(0);
    const landing = s.walker.landing!;
    expect(landing.speed).toBeGreaterThan(SEAL_TUNING_DEFAULTS.land_fall_rate);
    expect(landing.kind).toBe('hard');
    expect(landing.clip).toBe('land');
    expect(rows[at - 1]!.speed, 'no stop before the exit').toBe(landing.speed);
    expect(s.walker.slideSpeed).toBe(0);
  });
});

describe('the stop tick keeps the slide clip; the exit pops it (Codex C84 (2))', () => {
  /**
   * The movement tail `r0004:0x0054cf30` zeroes the slide SPEED `+0x1344` when the frame's vertical travel `+0xf48` is in
   * [0, 0.01) (D4:L454150-454152; r0001 `FUN_005483d0` D:L413912-413917) -- the speed only. The `Slide` clip is popped by
   * the driver on its exit (`r0004:0x00553be0` D4:L455693-455698) or in the air (D4:L455680-455687). So a tick the search
   * stops with no vertical travel keeps the clip, and the next tick's exit pops it.
   *
   * The scene: a 60-degree slope alone is run to tick 40 (past g/4: the clip on); a level shelf is then laid 0.005 over
   * that tick's feet, from just beyond the body. The same run with the shelf steps onto it on tick 41 -- the search does
   * not stop the slide (the shelf is over the window's top, the feet; the slope under it is picked, steep), and the
   * vertical travel 0.005 is in [0, 0.01), so the tail zeroes the speed -- and exits on tick 42. (A shelf exactly at the
   * feet, where the search would stop it too, is not buildable: the shelf's height is single precision, 2.4e-7 off.)
   */
  it('the tail stops a slide with the clip on (vertical travel in [0, 0.01)): the clip stays that tick, the exit pops it', () => {
    const slope = rise('slope', 0, 0, 40 / T60, 60);
    const x = 20, N = 40;
    const lone = scene([slope]);
    expect(lone.walker.place(x, x * T60 + 1, 0)).toBe(true);
    const path: { x: number; y: number }[] = [];
    for (let i = 0; i < N + 1; i++) { lone.walker.tick(still); path.push({ x: lone.walker.state.x, y: lone.walker.state.y }); }
    const at = path[N - 1]!, next = path[N]!;
    expect(lone.walker.slideClip, 'the clip is on by tick 40').toBe(true);
    const edge = at.x - (at.x - next.x) / 2;                     // the shelf ends half the next tick's step beyond the body
    const s = scene([slope, level('shelf', at.y + 0.005, -60, edge)]);
    expect(s.walker.place(x, x * T60 + 1, 0)).toBe(true);
    for (let i = 0; i < N; i++) s.walker.tick(still);
    expect(s.walker.state.x).toBe(at.x);                         // the shelf is not met before tick 41
    expect(s.walker.state.y).toBe(at.y);
    expect(s.walker.slideClip).toBe(true);
    expect(s.walker.slideSpeed).toBeGreaterThan(SEAL_TUNING_DEFAULTS.gravity / 4);
    s.walker.tick(still);                                        // tick 41: onto the shelf; the tail's clear
    expect(s.walker.state.x).toBeLessThan(edge);
    const dy = s.walker.state.y - at.y;
    expect(dy, 'vertical travel in [0, 0.01)').toBeGreaterThanOrEqual(0);
    expect(dy).toBeLessThan(0.01);
    expect(s.walker.slideSpeed).toBe(0);
    expect(s.walker.slideClip, 'the stop tick keeps the clip (the tail zeroes the speed only)').toBe(true);
    s.walker.tick(still);                                        // tick 42: on the shelf, the exit
    expect(s.walker.slideClip, 'the exit pops it').toBe(false);
    expect(s.walker.slideSpeed).toBe(0);
    expect(s.walker.landing).toBeNull();
  });
});

describe('a stopped frame pushes no Slide (the clip push after the stop, D4:L455797-455801; review lens C4)', () => {
  /**
   * The driver asks the clip's push AFTER the stop (`0.25 x g < +0x1344`, D4:L455797-455801): a frame the search stops
   * pushes no `Slide`, even on the frame the speed first passes g/4. The scene: the lone 60-degree slope is run to find the
   * tick T the clip first comes on; a level shelf is then laid half the frame's distance under tick T-1's feet, from half
   * tick T's step beyond the body, so tick T's search stops on it (walkable, above the point, under the window's top).
   */
  it('stopped on the very tick the speed passes g/4: the clip does not come on', () => {
    const slope = rise('slope', 0, 0, 40 / T60, 60);
    const x = 20;
    const lone = scene([slope]);
    expect(lone.walker.place(x, x * T60 + 1, 0)).toBe(true);
    const path: { x: number; y: number; speed: number; clip: boolean }[] = [];
    for (let i = 0; i < 60; i++) {
      lone.walker.tick(still);
      path.push({ x: lone.walker.state.x, y: lone.walker.state.y, speed: lone.walker.slideSpeed, clip: lone.walker.slideClip });
    }
    const T = path.findIndex((r) => r.clip);
    expect(T, 'the clip comes on within the run').toBeGreaterThan(1);
    const before = path[T - 1]!, at = path[T]!;
    const dist = at.speed * TICK;
    const s = scene([slope, level('shelf', before.y - dist / 2, -60, before.x - (before.x - at.x) / 2)]);
    expect(s.walker.place(x, x * T60 + 1, 0)).toBe(true);
    for (let i = 0; i < T; i++) s.walker.tick(still);
    expect(s.walker.state.x).toBe(before.x);                     // the shelf is not met before tick T
    expect(s.walker.slideClip).toBe(false);
    s.walker.tick(still);                                        // tick T: the speed passes g/4 and the search stops it
    expect(s.walker.slideSpeed).toBe(0);
    expect(s.walker.slideClip, 'no Slide pushed on a stopped frame').toBe(false);
  });
});

describe('slideFloorSearch: the transcription (D4:L455753-455795; the pick D4:L511631-511674)', () => {
  const MAX = Math.cos(50 * DEG);
  const base = { layers: 0xffffffff, defaultMaterial: 0, rise: 0, maxSlope: MAX };

  it('k = 1: the floor under the destination column, within the window, walkable: it stops', () => {
    const s = scene([level('flat', 0, -60, 60)]);
    const r = slideFloorSearch({ ...base, grid: s.grid, x: 0, y: 0.5, z: 0, dx: -1, dz: 0, distance: 1 });
    expect(r.k).toBe(1);
    expect(r.hit?.poly.path).toBe('flat');
    expect(r.bottom).toBeCloseTo(-0.5, 12);                   // the feet's y + rise - the distance
    expect(r.floorY).toBe(0);
    expect(r.stops).toBe(true);
  });

  it('a walkable floor at or under the probe point does not stop (the hit must be above it)', () => {
    const s = scene([level('flat', 0, -60, 60)]);
    expect(slideFloorSearch({ ...base, grid: s.grid, x: 0, y: 1, z: 0, dx: -1, dz: 0, distance: 1 }).stops).toBe(false);
    expect(slideFloorSearch({ ...base, grid: s.grid, x: 0, y: 3, z: 0, dx: -1, dz: 0, distance: 1 }).stops).toBe(false);
  });

  it('a steep floor does not stop, nor one exactly at max_slope (the compare is strict)', () => {
    const steep = scene([rise('steep', -60, -60 * T60, 120, 60)]);
    expect(slideFloorSearch({ ...base, grid: steep.grid, x: 0, y: 0.5, z: 0, dx: -0.1, dz: 0, distance: 1 }).stops).toBe(false);
    const edge = scene([level('flat', 0, -60, 60)]);
    expect(slideFloorSearch({ ...base, grid: edge.grid, maxSlope: 1, x: 0, y: 0.5, z: 0, dx: -1, dz: 0, distance: 1 }).stops).toBe(false);
  });

  it("the floor's y takes its soil's offset (D4:L455784): -0.8 on a GRASS floor moves the compare", () => {
    const grass = poly('grass', [-60, 0, 40, 60, 0, 40, 60, 0, -40, -60, 0, -40], 1);
    grass.material = 14;                                         // GRASS: FOOT_STEP_OFFSET -0.8 (`climb.ts` footStepOffset)
    const s = scene([grass]);
    const r = slideFloorSearch({ ...base, grid: s.grid, x: 0, y: 0.5, z: 0, dx: -1, dz: 0, distance: 1 });
    expect(r.floorY).toBeCloseTo(-0.8, 6);
    expect(r.stops).toBe(false);                                 // -0.8 is under the point at -0.5
  });

  it('an empty column steps k by 0.1 along the displacement until a floor is found', () => {
    const s = scene([level('far', 0, -60, -2.05)]);              // nothing under x in (-2.05, 0]
    const r = slideFloorSearch({ ...base, grid: s.grid, x: 0, y: 0.5, z: 0, dx: -1, dz: 0, distance: 1 });
    expect(r.hit?.poly.path).toBe('far');
    expect(r.k).toBeCloseTo(2.1, 5);                             // the first k whose column is under the floor
    expect(r.stops).toBe(true);
  });

  it('nothing in any column over k < 10: no hit, no stop', () => {
    const s = scene([level('far', 0, -60, -12)]);
    const r = slideFloorSearch({ ...base, grid: s.grid, x: 0, y: 0.5, z: 0, dx: -1, dz: 0, distance: 1 });
    expect(r.hit).toBeNull();
    expect(r.stops).toBe(false);
  });

  it('the pick: the highest at or under the probe point plus the window, else the lowest; a pick over 20 above the feet is none', () => {
    const s = scene([level('low', -5, -60, 60), level('high', 0.4, -60, 60)]);
    // The window's top is the point (0.5 - 1) + 1 = 0.5: 'high' at 0.4 is under it and the highest.
    expect(slideFloorSearch({ ...base, grid: s.grid, x: 0, y: 0.5, z: 0, dx: -1, dz: 0, distance: 1 }).hit?.poly.path).toBe('high');
    // Feet at 0: the top is 0, 'high' over it; 'low' is the one under.
    expect(slideFloorSearch({ ...base, grid: s.grid, x: 0, y: 0, z: 0, dx: -1, dz: 0, distance: 1 }).hit?.poly.path).toBe('low');
    const roof = scene([level('roof', 30, -60, 60)]);
    // Only a floor 30 over the feet: the lowest is it, and it is over the feet + 20: none at any k.
    expect(slideFloorSearch({ ...base, grid: roof.grid, x: 0, y: 0, z: 0, dx: -1, dz: 0, distance: 1 }).hit).toBeNull();
  });

  // The review of 947abdac24, L5: the frame's distance is SIGNED (the new speed x dt, D4:L455756), the point the feet's y
  // + k x rise - distance and the window |distance| (D4:L455759-455774). A negative entry puts the point ABOVE the feet.
  it('a negative distance: the point |distance| above the feet, so a floor at the feet does not stop it', () => {
    const s = scene([level('flat', 0, -60, 60)]);
    const down = slideFloorSearch({ ...base, grid: s.grid, x: 0, y: 0, z: 0, dx: -1, dz: 0, distance: 1.5 });
    expect(down.bottom).toBeCloseTo(-1.5, 12);
    expect(down.stops).toBe(true);
    const up = slideFloorSearch({ ...base, grid: s.grid, x: 0, y: 0, z: 0, dx: -1, dz: 0, distance: -1.5 });
    expect(up.bottom).toBeCloseTo(1.5, 12);
    expect(up.floorY).toBe(0);
    expect(up.stops).toBe(false);
  });

  // The review of 9084104851, D2: the window is the ABSOLUTE distance (D4:L455759-455774). With distance -1.5 the point
  // is 1.5 over the feet and the window's top 3.0: a floor 2 u over the feet is under it and the highest, so it is
  // picked and, over the point, stops the slide. A window of the signed distance (-1.5) would put the top at 0 and pick
  // the floor at the feet, under the point: no stop.
  it('a negative distance: the window |distance| -- a floor 2 u over the feet is picked and stops it', () => {
    const s = scene([level('flat', 0, -60, 60), level('step', 2, -60, 60)]);
    const up = slideFloorSearch({ ...base, grid: s.grid, x: 0, y: 0, z: 0, dx: -1, dz: 0, distance: -1.5 });
    expect(up.bottom).toBeCloseTo(1.5, 12);
    expect(up.hit?.poly.path).toBe('step');
    expect(up.floorY).toBe(2);
    expect(up.stops).toBe(true);
  });
});

describe("SLIDE_SEARCH_READING.step 'tick': the horizontal limit (Codex C84 (3))", () => {
  /**
   * The search's columns are the feet plus k times the step's own displacement (D4:L455759-455766), the displacement the
   * caller and the driver write once a game frame (D4:L455105-455115, D4:L455756-455758). The port searches each 60 Hz
   * tick with the tick's step, so it probes the frame's columns and the midpoints between them. A walkable floor at
   * least one frame's horizontal slide step wide holds a column of both; a narrower one can lie between two of the
   * original's columns and under the port's midpoint -- there the port stops and the original passes over it. The width
   * that matters, on a 60-degree face: a frame's horizontal step, 0.578 u at `land_fall_rate` (40) and 0.849 u at g/4
   * (58.75, the clip's speed). (The vertical half -- the window, the frame's distance -- is the same reading's.)
   */
  const n: [number, number, number] = [-Math.sin(60 * DEG), Math.cos(60 * DEG), 0];
  const horizontal = (speed: number, dt: number): number => {
    const st = slideStep(speed - (1 - n[1]) * SEAL_TUNING_DEFAULTS.gravity * dt, n, dt, 0, 0);   // lands on `speed` after the gain
    return Math.hypot(st.dx, st.dz);
  };

  it('a frame\'s horizontal slide step on 60 degrees: 0.578 u at land_fall_rate, 0.849 u at g/4 (the tick\'s half of it)', () => {
    expect(horizontal(SEAL_TUNING_DEFAULTS.land_fall_rate, GAME_FRAME_DT)).toBeCloseTo(0.578, 3);
    expect(horizontal(SEAL_TUNING_DEFAULTS.gravity / 4, GAME_FRAME_DT)).toBeCloseTo(0.849, 3);
    expect(horizontal(SEAL_TUNING_DEFAULTS.gravity / 4, TICK)).toBeCloseTo(0.424, 3);
  });

  it('a walkable strip half a frame\'s step wide at the tick\'s column: the tick cadence stops, the frame cadence does not', () => {
    const v = SEAL_TUNING_DEFAULTS.gravity / 4, d = horizontal(v, TICK), D = horizontal(v, GAME_FRAME_DT);
    const x0 = 0, y0 = 0.5;                                      // on the face y = 0.5 + x tan 60 (rising +x)
    const face = rise('face', -60, y0 - 60 * T60, 120, 60);
    const top = x0 - 0.5 * d, low = x0 - 1.5 * d;                // the strip: [x0 - 1.5 d, x0 - 0.5 d], d wide
    const strip = level('strip', y0 - (x0 - top) * T60, low, top);
    const s = scene([face, strip]);
    const base = { grid: s.grid, layers: 0xffffffff, defaultMaterial: 0, rise: 0, maxSlope: Math.cos(50 * DEG), x: x0, y: y0, z: 0, dz: 0 };
    const tick = slideFloorSearch({ ...base, dx: -d, distance: v * TICK });
    const frame = slideFloorSearch({ ...base, dx: -D, distance: v * GAME_FRAME_DT });
    expect(D - d).toBeGreaterThan(0.5 * d);                      // the frame's column is past the strip's low edge
    expect(tick.hit?.poly.path).toBe('strip');
    expect(tick.stops).toBe(true);
    expect(frame.hit?.poly.path).toBe('face');
    expect(frame.stops).toBe(false);
  });
});

describe('equal-height candidates at a shared edge (Codex C84 (1); research 281 s9; LATER 2601 FLOOR-TIE-ORDER)', () => {
  /**
   * The search's pick `r0004:0x005bc180` replaces its candidate with each later one unless the later one is strictly
   * lower, in the window (D4:L511631-511635) and for the lowest (D4:L511636-511639, taken when none is in the window,
   * D4:L511658-511659): of equal heights the LATER wins -- but later in the ORIGINAL's walk order (a cell's clutter first,
   * the world's nodes newest first), which is not the port's candidate order (research 281 s9.2, read by lane-tie on
   * `agent/r4-tie` d29b57ddc1). So "the last in the port's list" is not the original's either; lane-tie closed with no
   * build (R2600, R2603) and both readings are named (`FLOOR_TIE_READING`, research 281 s9.4; LATER 2601 FLOOR-TIE-ORDER).
   * The slide's stop takes whatever the one picker `selectFloor` takes, as the original's one function serves both: no
   * private pick here. These cases are therefore `it.todo` (was `it.fails` asserting the port's last, withdrawn): they
   * wait for the original's order (281 s9.4's capture at MP51's spawn slot side 1 #21) and then assert the stop it gives.
   *
   * The scene they need: a level floor (walkable, x <= 0) and a 60-degree face (steep, x >= 0) meet at x = 0, y = 0; the
   * search's column is exactly that edge, where both are candidates at the same height. The precondition below holds it.
   */
  const orders = [['flat', 'steep'], ['steep', 'flat']] as const;
  const build = (order: readonly string[]) => {
    const p = { flat: level('flat', 0, -60, 0), steep: rise('steep', 0, 0, 10, 60) } as const;
    return scene(order.map((n) => p[n as 'flat' | 'steep']));
  };

  it('the scene the cases need: at the edge the two tie exactly, and the two scenes list them in opposite orders', () => {
    const lists = orders.map((o) => probeGround(build(o).grid, 0, 0).map((h) => h.poly.path));
    for (const o of orders) {
      const hits = probeGround(build(o).grid, 0, 0);
      expect(hits).toHaveLength(2);
      expect(hits[0]!.y).toBe(hits[1]!.y);
    }
    expect(lists[0]).toEqual([...lists[1]!].reverse());
  });

  for (const order of orders) {
    it.todo(`LATER 2601 FLOOR-TIE-ORDER (research 281 s9): built [${order.join(', ')}], the search's stop follows the tie the ORIGINAL's walk order gives`);
  }
});
