import { describe, expect, it } from 'vitest';
import { ALL_LAYERS, buildGrid, SEAL_TUNING, segmentHits, type GridParams, type WorldPoly } from '@s2u/scene';
import { BODY_RADIUS, AI_HULL_READING, SEGMENT_HIT_PICK_READING, Walker } from '../src/mover';

/**
 * R0004-MOVER row 7 (`ResolveBodyProbeHits`, r0004 `FUN_0054cf30`, r0001 `FUN_005483d0`; simulation track; reading,
 * pending review): the AI glide (`Walker.glideAi` -- the escorted hostage's move, `match/src/hostageFollow.ts`, and the
 * bots' leg test, `match/src/bots/navigation.ts`) takes its centre line's hit by r0004's pick, the player's records'
 * rule: the nearest hit that PASSES (its material not VOLUMETRIC or LIQUID and, but in the knock's two falls, its normal's
 * y at or under `max_slope`), an equally near one the later, none when none passes (D4:L453605-453651, D4:L453662-453693;
 * the fall predicate `FUN_0058d660` D4:L486362-486373, asked at D4:L453592). One function for both bodies: the body's
 * per-frame solve calls it for any `CZSealBody` (r0004 `FUN_00555800` D4:L456513-456516), and the pick reads no controller.
 * r0001's pick, which the glide kept, took the nearest and dropped it when it failed (D:L413406-413457), so a floor-like
 * face or a bush nearer on the line hid a wall behind it. Synthetic hulls, no disc; the walks are the follower's move a
 * game frame at the hostage's forward top speed (65 u/s, `HOSTAGE_TOP_SPEED_READING`; `GAME_FRAME_DT` 525/15734 s).
 */

const quad = (path: string, pts: number[], ditype = 2, material = 25): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material, ptcount: 4, cameratype: 0, appflags: 0, points: Float32Array.from(pts),
});
function world(polys: WorldPoly[]) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  return buildGrid(params, [], [], polys, polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 })));
}
const FLOOR = quad('worldmodel/floor', [-100, 0, 100, 100, 0, 100, 100, 0, -100, -100, 0, -100], 3);
/** A wall across +x at x 5 (normal -x). */
const FACE = quad('worldmodel/face', [5, -10, -10, 5, -10, 10, 5, 30, 10, 5, 30, -10]);
/** A floor-like plate (normal y 0.968) crossing the centre line's height (6.5 over the floor) at x 2. */
const SLOPE = quad('worldmodel/slope', [1, 6.242, 10, 3, 6.758, 10, 3, 6.758, -10, 1, 6.242, -10], 3);
/** A bush's face across the line at x 2 (material 1, VOLUMETRIC: `surfaceMaterial`'s table). */
const BUSH = quad('worldmodel/bush', [2, -10, -10, 2, -10, 10, 2, 30, 10, 2, 30, -10], 2, 1);
const path = (w: Walker): string[] => w.wallHits().map((h) => h.poly.path);
const GAME_FRAME_MOVE = 65 * 525 / 15734;
const REACH = BODY_RADIUS * AI_HULL_READING.ahead;

describe('R0004-MOVER row 7: the readings as built', () => {
  it("the AI glide follows the records' pick, r0004's", () => {
    expect(SEGMENT_HIT_PICK_READING).toBe('nearest-passing');
  });
});

describe('R0004-MOVER row 7: one glide -- the nearest PASSING hit on the centre line (FUN_0054cf30 D4:L453605-453651)', () => {
  it('a floor-like face nearer than a wall: the wall is met and the move projected off it', () => {
    const w = new Walker(world([FLOOR, FACE, SLOPE]));
    expect(w.place(0, 0, 0)).toBe(true);
    w.glideAi(1, 0);
    expect(path(w)).toEqual(['worldmodel/face']);
    expect(w.state.x).toBeCloseTo(0, 9);
  });
  it("a bush's face (VOLUMETRIC) nearer than a wall: the wall is met", () => {
    const w = new Walker(world([FLOOR, FACE, BUSH]));
    expect(w.place(0, 0, 0)).toBe(true);
    w.glideAi(1, 0);
    expect(path(w)).toEqual(['worldmodel/face']);
    expect(w.state.x).toBeCloseTo(0, 9);
  });
  it('the floor-like face alone: no hit, the move whole (none passes)', () => {
    const w = new Walker(world([FLOOR, SLOPE]));
    expect(w.place(0, 0, 0)).toBe(true);
    w.glideAi(1, 0);
    expect(path(w)).toEqual([]);
    expect(w.state.x).toBeCloseTo(1, 9);
  });
});

describe("R0004-MOVER row 7: the knock's two falls skip the slope test (FUN_0058d660, D4:L453592, D4:L453622, D4:L453667)", () => {
  type Acting = { action_: unknown };
  for (const name of ['fallForward', 'fallBackwards'] as const) {
    it(`under ${name} the floor-like face is passing, and nearest`, () => {
      const w = new Walker(world([FLOOR, FACE, SLOPE]));
      expect(w.place(0, 0, 0)).toBe(true);
      (w as unknown as Acting).action_ = { name, serial: 1, t: 0, seconds: 1, reversed: false };
      w.glideAi(1, 0);
      expect(path(w)).toEqual(['worldmodel/slope']);
    });
  }
  it("the jump's fall is not one of them: the floor-like face fails, the wall is met", () => {
    const w = new Walker(world([FLOOR, FACE, SLOPE]));
    expect(w.place(0, 0, 0)).toBe(true);
    (w as unknown as Acting).action_ = { name: 'fall', serial: 1, t: 0, seconds: null, reversed: false };
    w.glideAi(1, 0);
    expect(path(w)).toEqual(['worldmodel/face']);
  });
  it('the material test still applies in the falls: the bush is passed over to the wall', () => {
    const w = new Walker(world([FLOOR, FACE, BUSH]));
    expect(w.place(0, 0, 0)).toBe(true);
    (w as unknown as Acting).action_ = { name: 'fallForward', serial: 1, t: 0, seconds: 1, reversed: false };
    w.glideAi(1, 0);
    expect(path(w)).toEqual(['worldmodel/face']);
  });
});

/**
 * R0004-MOVER row 7, the verifier's F-A (2026-12-14; reading, pending review): the record's hits are the hull's ONE-SIDED
 * crossings. Every body record `FUN_0054cf30` resolves is a type-2 record (`FUN_00554360`, the only writer of the record
 * table, D4:L455887-455896), queued in the world's batch (`FUN_0033b3a0`) and drained through `FUN_002f0c00` (D4:L240998)
 * -> `FUN_002eff40`, whose type-2 branch sets the side word 0x20 on a collider whose `+0x80` bit 1 is clear
 * (D4:L195766-195773) -- every hull node's: its constructor `FUN_003343d0` clears it (D4:L236899) -- and under 0x20 only
 * a segment starting in front of the polygon's own normal and ending behind it hits (research 281 s4.3; research 391
 * s8.2). So a closed hull's far side, met from inside, is no hit, and neither is a wall met from its back.
 */
describe("R0004-MOVER row 7 (F-A): the AI's centre line meets a face only from its front (FUN_002eff40 D4:L195766-195773)", () => {
  /** A wedge on the floor (a boat's hull, a fallen trunk): a 4-high near riser at x 1 (under the line's 6.5), a 45-degree
   * deck (normal y 0.707, floor-like) up to x 4 at 7, and its far side at x 4 facing +x (away from the hostage). */
  const WEDGE = [
    quad('worldmodel/wedge_riser', [1, 0, -10, 1, 0, 10, 1, 4, 10, 1, 4, -10]),
    quad('worldmodel/wedge_deck', [1, 4, -10, 1, 4, 10, 4, 7, 10, 4, 7, -10], 3),
    quad('worldmodel/wedge_far', [4, 0, 10, 4, 0, -10, 4, 7, -10, 4, 7, 10]),
  ];
  it("a closed hull's far side, met from inside after its floor-like deck: no hit, the move whole", () => {
    const w = new Walker(world([FLOOR, ...WEDGE]));
    expect(w.place(0, 0, 0)).toBe(true);
    w.glideAi(1, 0);
    expect(path(w)).toEqual([]);
    expect(w.state.x).toBeCloseTo(1, 9);
  });
  it("a wall met from its back (facing +x, the hostage on its -x side): no hit, the move whole", () => {
    const BACK = quad('worldmodel/back', [5, -10, 10, 5, -10, -10, 5, 30, -10, 5, 30, 10]);
    const w = new Walker(world([FLOOR, BACK]));
    expect(w.place(0, 0, 0)).toBe(true);
    w.glideAi(1, 0);
    expect(path(w)).toEqual([]);
    expect(w.state.x).toBeCloseTo(1, 9);
  });
  it('the same wall met from its front stops the move (the control)', () => {
    const w = new Walker(world([FLOOR, FACE]));
    expect(w.place(0, 0, 0)).toBe(true);
    w.glideAi(1, 0);
    expect(path(w)).toEqual(['worldmodel/face']);
    expect(w.state.x).toBeCloseTo(0, 9);
  });
});

/** F-F: the pick's order among passing hits, with no fall state (D4:L453605-453651: the nearest, `<=` keeping the later). */
describe('R0004-MOVER row 7 (F-F): among passing hits the nearest is kept, an equally near later one replacing it', () => {
  it('two passing walls at different distances: the nearer is kept', () => {
    const NEAR = quad('worldmodel/near', [3, -10, -10, 3, -10, 10, 3, 30, 10, 3, 30, -10]);
    const w = new Walker(world([FLOOR, FACE, NEAR]));
    expect(w.place(0, 0, 0)).toBe(true);
    w.glideAi(1, 0);
    expect(path(w)).toEqual(['worldmodel/near']);
  });
  it('two coincident passing walls: the later in the list is kept', () => {
    const TWIN = quad('worldmodel/twin', [5, -10, -10, 5, -10, 10, 5, 30, 10, 5, 30, -10]);
    const grid = world([FLOOR, FACE, TWIN]);
    // The line `glideAi` asks (the feet + step_height, the move plus the reach ahead), its hits in the list's order.
    const reach = 1 + BODY_RADIUS * AI_HULL_READING.ahead;
    const listed = segmentHits(grid, [0, SEAL_TUNING.stepHeight, 0], [reach, SEAL_TUNING.stepHeight, 0], () => true, ALL_LAYERS, true)
      .filter((h) => h.normal[1] < 0.5);
    expect(listed.map((h) => h.poly.path).sort()).toEqual(['worldmodel/face', 'worldmodel/twin']);
    expect(listed[0]!.t).toBe(listed[1]!.t);
    const w = new Walker(grid);
    expect(w.place(0, 0, 0)).toBe(true);
    w.glideAi(1, 0);
    expect(path(w)).toEqual([listed[1]!.poly.path]);
  });
});

/**
 * A hostage walked by the follower's move: each game frame `glideAi` by the frame's move along `heading` (degrees from
 * -z toward +x). `reaches(x, z)` says whether the centre line from there (the move plus the reach, 3.5 x 1.4, ahead)
 * gets to the wall; every such glide must meet the wall and keep the body where it was across the wall's normal.
 */
function escort(polys: WorldPoly[], from: [number, number], heading: number, frames: number,
  reaches: (x: number, z: number, along: number) => boolean, across: (w: Walker) => number) {
  const w = new Walker(world(polys));
  expect(w.place(from[0], 10, from[1])).toBe(true);
  const h = heading * Math.PI / 180, dx = Math.sin(h) * GAME_FRAME_MOVE, dz = -Math.cos(h) * GAME_FRAME_MOVE;
  w.state.yaw = -heading;
  const misses: string[] = [];
  let met = 0, nearest = Infinity;
  for (let i = 0; i < frames; i++) {
    const x = w.state.x, z = w.state.z, before = across(w);
    w.glideAi(dx, dz);
    nearest = Math.min(nearest, across(w));
    if (!reaches(x, z, GAME_FRAME_MOVE + REACH)) continue;
    met++;
    if (!path(w).includes('worldmodel/wall') || Math.abs(across(w) - before) > 1e-9) {
      misses.push(`frame ${i} from (${x.toFixed(2)}, ${z.toFixed(2)}): hits [${path(w).join(', ')}], ${before.toFixed(2)} -> ${across(w).toFixed(2)} off the wall`);
    }
  }
  return { w, misses, met, nearest };
}

describe("R0004-MOVER row 7: an escorted hostage's walk beside a wall (the follower's move, a game frame each)", () => {
  /** The side wall: x 2, facing -x (the hostage's side), the whole stair's length. */
  const WALL = quad('worldmodel/wall', [2, -10, -60, 2, -10, 60, 2, 60, 60, 2, 60, -60]);
  it("up a stair's lip beside a wall: the stair's slope behind the 4-high lip no longer hides the wall", () => {
    // The stair: a 4-high riser at z 0 (under the line's 6.5), then its 35-degree slope (normal y 0.819, floor-like)
    // rising toward -z against the wall; the hostage comes at it 30 degrees off the stair's line, toward the wall.
    const rise = Math.tan(35 * Math.PI / 180) * 30 + 4;
    const STAIR = [quad('worldmodel/riser', [-20, 0, 0, 2, 0, 0, 2, 4, 0, -20, 4, 0]),
      quad('worldmodel/stair', [-20, 4, 0, 2, 4, 0, 2, rise, -30, -20, rise, -30], 3)];
    const sin30 = Math.sin(30 * Math.PI / 180);
    const { w, misses, met, nearest } = escort([FLOOR, WALL, ...STAIR], [-3, 6], 30, 12,
      (x, _z, along) => x + along * sin30 >= 2, (b) => 2 - b.state.x);
    expect(met, 'the walk reaches the wall').toBeGreaterThan(8);
    expect(misses, 'every glide whose line reaches the wall meets it').toEqual([]);
    expect(w.state.y, 'and climbs the stair along it').toBeGreaterThan(10);
    // Two frames' moves across from x -3 (the third frame's line is the first to reach the wall): 2.83 off it.
    expect(nearest, 'held where the line first met the wall (r0001 let it a frame nearer, 1.75, at the lip)').toBeCloseTo(5 - 2 * sin30 * GAME_FRAME_MOVE, 9);
  });
  it('up a steep ramp against a wall at its top: the ramp ahead no longer hides the wall', () => {
    // A 45-degree ramp (normal y 0.707, floor-like) rising toward -z into a wall across it at z -11.6; the hostage walks
    // straight up. The line (6.5 over the feet) meets the ramp 6.5 ahead, nearer than the wall on the frame from -4.84.
    const top = Math.tan(45 * Math.PI / 180) * 30;
    const RAMP = quad('worldmodel/ramp', [-20, 0, 0, 20, 0, 0, 20, top, -30, -20, top, -30], 3);
    const END = quad('worldmodel/wall', [-20, -10, -11.6, 20, -10, -11.6, 20, 60, -11.6, -20, 60, -11.6]);
    const { w, misses, met } = escort([FLOOR, RAMP, END], [0, 6], 0, 9,
      (_x, z, along) => z - along <= -11.6, (b) => b.state.z + 11.6);
    expect(met, 'the walk reaches the wall').toBeGreaterThan(2);
    expect(misses, 'every glide whose line reaches the wall meets it').toEqual([]);
    // Five frames' moves up from z 6 (-4.84); r0001 took a sixth (-7.01).
    expect(w.state.z, 'stopped where the line first met the wall').toBeCloseTo(6 - 5 * GAME_FRAME_MOVE, 9);
  });
});
