// @vitest-environment node
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { groundPolygons, PRONE_STRAFE_RECORDS_READING, Walker } from '../src/mover';
import { Traversal } from '../src/traversal';
import { loadSimMap, type SimMap } from '../src/simMap';

/**
 * LATER 622 (research 217 s2.9, "r0004"; reading, pending review): the prone strafe's own segment records, `FUN_0054aa30`'s
 * `bVar4` arm in its r0004 form. Under `bVar4` the direction is the body's facing (D:L415150-415155), the side the
 * facing turned a quarter times r (D:L415171-415186); the centre runs 5 toward the strafe side (D:L415376-415390); the
 * fan's two 0.39 r side lines are not cast (D:L415585, D:L415825) and two lines on the strafe side are, from 0.3 r
 * across to 0.39 r across (`0x3fa66666`, D:L415582), one from 11.2 behind to 11.2 ahead plus the move (D:L415626-415699),
 * the other from 11.2 ahead to 11.2 behind plus the move (D:L415866-415939). r0004 (the atlas's machine-code read,
 * `docs/atlas/reviews/r0004-drift/r4-54aa30-bytes-claude.md`, claims 2-3 and "anything else" 1; the r0004 export has
 * no body, D4:L454785-454786): a prone body whose move, in the body's frame, is strictly more sideways than forward is
 * a strafe, and the side is the sign of that body-local x (`0.0 <=` taking the right).
 *
 * The segments are `Walker`'s private `bodySegments`, read here through a cast (no behaviour depends on the cast).
 */

type Seg = { a: [number, number, number]; b: [number, number, number]; line: 0 | 1 | 2 };
const segmentsOf = (w: Walker, d: [number, number, number]): Seg[] =>
  (w as unknown as { bodySegments(d: readonly [number, number, number]): Seg[] }).bodySegments(d);

function floor(minX: number, minZ: number, maxX: number, maxZ: number, y: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([minX, y, maxZ, maxX, y, maxZ, maxX, y, minZ, minX, y, minZ]),
  };
}
function world(polys: WorldPoly[]) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}
/** The yaw that faces +x (the camera looks down its own -z); its right is +z. */
const EAST = 270;

function proneEast(): Walker {
  const w = new Walker(world([floor(-200, -200, 200, 200, 0)]));
  expect(w.place(0, 1, 0)).toBe(true);
  w.stance = 'prone';
  w.state.yaw = EAST;
  for (let i = 0; i < 30; i++) w.tick({ forward: 0, right: 0, boost: false });
  return w;
}
const near = (v: number, want: number): void => expect(v).toBeCloseTo(want, 4);

describe('LATER 622: the prone strafe\'s own records (bVar4, r0004 form; no data)', () => {
  it('the reading as built: r 8, the side lines 0.3 r to 0.39 r across, 1.4 r along the facing, the centre 5 aside', () => {
    expect(PRONE_STRAFE_RECORDS_READING).toEqual({ centre: 5, near: 0.3, far: 0.39, side: 'body-local' });
  });

  for (const [name, dz, sign] of [['right (+z)', 0.5, 1], ['left (-z)', -0.5, -1]] as const) {
    it(`a sideways move to the ${name}: the centre 5 to that side, then two lines along the facing, 22.4 long, reaching 3.12 to that side`, () => {
      const w = proneEast();
      const { x, y, z } = w.state;
      const d: [number, number, number] = [0, 0, dz];
      const segs = segmentsOf(w, d);
      expect(segs.map((s) => s.line)).toEqual([0, 1, 2, 2]);
      const [centre, , l1, l2] = segs;
      // The centre: from the feet + h to 5 along the strafe side plus the move (D:L415376-415390).
      near(centre!.a[0], x); near(centre!.a[2], z);
      near(centre!.b[0], x); near(centre!.b[2], z + sign * 5 + dz);
      // Line 1: from 0.3 r across, 11.2 behind, to 0.39 r across, 11.2 ahead, plus the move (D:L415626-415699).
      near(l1!.a[0], x - 11.2); near(l1!.a[2], z + sign * 2.4);
      near(l1!.b[0], x + 11.2); near(l1!.b[2], z + sign * 3.12 + dz);
      // Line 2: from 0.3 r across, 11.2 ahead, to 0.39 r across, 11.2 behind, plus the move (D:L415866-415939).
      near(l2!.a[0], x + 11.2); near(l2!.a[2], z + sign * 2.4);
      near(l2!.b[0], x - 11.2); near(l2!.b[2], z + sign * 3.12 + dz);
      for (const s of [centre!, l1!, l2!]) near(s.a[1], y + 3);   // the prone class height x 0.5 (D:L415231-415233), level floor
    });
  }

  it('a move along the facing is no strafe: the fan\'s two side lines, 0.39 r either side, along the travel', () => {
    const w = proneEast();
    const { x, z } = w.state;
    const segs = segmentsOf(w, [0.5, 0, 0]);
    expect(segs.map((s) => s.line)).toEqual([0, 1, 2, 2]);
    near(segs[2]!.a[2], z + 3.12); near(segs[3]!.a[2], z - 3.12);
    near(segs[2]!.a[0], x - 11.2); near(segs[2]!.b[0], x + 11.2 + 0.5);
    near(segs[0]!.b[2], z);
  });

  it('a move as sideways as forward (|x| = |z| in the body\'s frame) is no strafe: strictly more sideways is the r0004 test', () => {
    const w = proneEast();
    const { z } = w.state;
    const segs = segmentsOf(w, [0.5, 0, 0.5]);
    // The fan's centre, 1.1 x 1.4 r = 12.32 along the travel plus the move -- not the strafe's 5 to the side.
    const c = segs[0]!;
    near(Math.hypot(c.b[0] - c.a[0], c.b[2] - c.a[2]), 12.32 + Math.SQRT2 * 0.5);
    near(c.b[2] - z, (12.32 + Math.SQRT2 * 0.5) * Math.SQRT1_2);
  });
});

/**
 * LATER 1310 (B-40's capture, square on: the original's sideways dive stops 5.0 u in front of the face): the dive keeps the
 * strafe's world velocity (`FUN_0057e540`, `Traversal.dive`), and once prone a move more sideways than forward in the
 * body's frame is r0004's `bVar4` strafe, whose centre reaches `PRONE_STRAFE_RECORDS_READING.centre` (5.0, D:L415376-415390)
 * to the strafe side -- so a dive square on to a wall on the strafe side rests about 5.0 from it, as the capture's square-on
 * stop. No data: a flat floor and one wall at z `WALL`, square to the right of a body facing +x, the dive taken about 29 u
 * from it at the strafe's speed. The 30 deg case (7.5 in the capture) is not scored here; LATER 1310 stays open for it.
 */
describe('LATER 1310: the square-on sideways dive rests about 5.0 from the face (no data)', () => {
  const FROM = 29;
  const diveRight = (wallZ: number | null): { w: Walker; t: Traversal; zDive: number } => {
    const polys = [floor(-200, -200, 200, 200, 0)];
    if (wallZ !== null) {
      polys.push({
        // The face toward -z, the body's side (the points' order sets the face's side).
        modelName: 'worldmodel', path: 'worldmodel/wallz', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
        points: Float32Array.from([-200, 50, wallZ, 200, 50, wallZ, 200, 0, wallZ, -200, 0, wallZ]),
      });
    }
    const grid = world(polys);
    const w = new Walker(grid), t = new Traversal(grid, polys);
    w.driver = t;
    expect(w.place(0, 1, -60)).toBe(true);
    w.state.yaw = EAST;
    for (let i = 0; i < 30; i++) w.tick({ forward: 0, right: 0, boost: false });
    for (let i = 0; i < 60; i++) w.tick({ forward: 0, right: 1, boost: false });
    const zDive = w.state.z;
    expect(t.dive(w)).toBe(true);
    return { w, t, zDive };
  };

  it(`a dive to the right, ${FROM} u from a wall square on: it rests about 5.0 in front of the face, prone`, () => {
    const WALL = diveRight(null).zDive + FROM;                    // the dive's start, found on the open floor first
    const { w, t, zDive } = diveRight(WALL);
    expect(WALL - zDive).toBeCloseTo(FROM, 6);
    for (let i = 0; i < 600 && t.inDive(); i++) w.tick({ forward: 0, right: 0, boost: false });
    for (let i = 0; i < 60; i++) w.tick({ forward: 0, right: 0, boost: false });
    expect(t.inDive()).toBe(false);
    expect(w.stance).toBe('prone');
    const gap = WALL - w.state.z;
    expect(gap).toBeGreaterThanOrEqual(5.0);
    expect(gap).toBeLessThan(5.1);
  });
});

/**
 * The acceptance (LATER 622): Desert Glory's (MP6) 2nd-floor west balcony. The original (r0004) is the rig's position
 * trace, relayed (`agent-mail/evidence/weekend-mega-2026-11-14/bugs/SKILLED-PLAYER-BATCH-2026-11-16.md`, "P4, the
 * capture"; its rows `p4-prone/cases/A-left.csv` / `A-right.csv` are on the rig's PC and were not read here): prone at
 * (1667.755, 90.004, 1388.043) along the balcony, the strafe toward the rail stops with the centre at z 1392.884
 * (4.84), toward the building at z 1383.140 (4.90), in front of the 18-wide doorway (x 1659-1677) in the wall's plane
 * z 1380. Scored along z only (the capture's right strafe also drifts 0.68 along x; not scored here). The tolerance is
 * the row's "about 0.1" widened to one frame's move of the strafe (about 0.18): the walls already run once a 30 Hz frame
 * here (`GROUND_WALLS_PER_TICK_READING` 'per-frame'), so a stop is quantised by the frame's move -- port and original each
 * rest in [reach, reach + one frame's move) from the face, 3.12 (the side lines) plus up to a frame's move from the
 * wall's plane z 1380, 5.0 (the centre) plus up to a frame's move from the rail's plane z 1398; the rig's rows (not
 * reachable from this host) would narrow it. The harness is the bugs
 * seat's probe (box record `box-prone622-292a9202`): a `Walker` with its `Traversal` on the map's grid, thirty still
 * ticks, then the strafe held until no gain over 0.01 for 60 ticks. Both yaws along the balcony are run (the rig's yaw
 * convention against the port's is not settled; the lines are symmetric along the facing). A dev-disc test: `RUN/MP6.ZDB`
 * from `SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`, else the committed fixture (`test-fixtures/RUN/MP6.ZDB`, its
 * MANIFEST); it skips, said in its title, without any.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const FIXTURES = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const ROOTS = [process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '', PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '', FIXTURES];
const ROOT = ROOTS.find((r) => r !== '' && existsSync(join(r, 'RUN', 'MP6.ZDB'))) ?? '';
const SPOT = { x: 1667.755, fromY: 95, z: 1388.043 };
const R4 = { rail: 1392.884, building: 1383.14 };
const TOL = 0.1;
/** The faces' planes on the balcony (the bugs seat's probe, P4): the building's wall and the rail. */
const PLANE = { wall: 1380, rail: 1398 };
/** The reach: the side lines' 0.39 r (r 8 prone) toward the building, the centre's 5.0 toward the rail. */
const P = PRONE_STRAFE_RECORDS_READING;

describe.skipIf(ROOT === '')(`LATER 622: MP6's west balcony, the prone strafe's stops (dev-disc, scored against the r0004 trace's stops)${ROOT ? '' : ' -- skipped: no RUN/MP6.ZDB'}`, () => {
  let map: SimMap | undefined;
  const load = async (): Promise<SimMap> => (map ??= await loadSimMap(new FsAssetSource(ROOT), 'RUN/MP6.ZDB'));
  const hold = (m: SimMap, yaw: number, right: number): { z: number; minZ: number; maxZ: number; step: number; tick: number } => {
    const w = new Walker(m.grid);
    w.driver = new Traversal(m.grid, groundPolygons(m.ground));
    expect(w.place(SPOT.x, SPOT.fromY, SPOT.z)).toBe(true);
    w.state.yaw = yaw;
    w.stance = 'prone';
    for (let i = 0; i < 30; i++) w.tick({ forward: 0, right: 0, boost: false });
    const z0 = w.state.z;
    let best = 0, still = 0, minZ = z0, maxZ = z0, step = 0, tick = 0;
    for (let t = 0; t < 600 && still < 60; t++) {
      const before = w.state.z;
      w.tick({ forward: 0, right, boost: false });
      tick = Math.max(tick, Math.abs(w.state.z - before));      // the strafe's largest 60 Hz tick move
      minZ = Math.min(minZ, w.state.z); maxZ = Math.max(maxZ, w.state.z);
      const g = Math.abs(w.state.z - z0);
      if (t === 10) step = g / 11;
      if (g > best + 0.01) { best = g; still = 0; } else still++;
    }
    expect(w.stance).toBe('prone');
    return { z: w.state.z, minZ, maxZ, step, tick };
  };

  for (const yaw of [-90, 90]) {
    it(`yaw ${yaw}: toward the rail it stops at z ${R4.rail} (moved 4.84), toward the building at z ${R4.building} (moved 4.90), never past z 1380`, async () => {
      const m = await load();
      const legs = [hold(m, yaw, 1), hold(m, yaw, -1)];
      const rail = legs.find((l) => l.z > SPOT.z)!, building = legs.find((l) => l.z < SPOT.z)!;
      expect(rail, 'a leg toward the rail').toBeDefined();
      expect(building, 'a leg toward the building').toBeDefined();
      // The tolerance: one frame's move of the strafe. The walls are met once a 30 Hz frame (`GROUND_WALLS_PER_TICK_READING`
      // 'per-frame'), so the stop is quantised by the frame's move: it rests in [reach, reach + one frame's move) from the
      // face, port and original alike. Along z only. The row's "about 0.1" waits on the rig's rows (`p4-prone/cases/A-*.csv`, PC 1).
      const frame = 2 * Math.max(...legs.map((l) => l.tick));     // one 30 Hz frame, two of the port's 60 Hz ticks
      expect(frame).toBeLessThan(0.2);
      const tol = Math.max(TOL, frame);
      expect(Math.abs(rail.z - R4.rail)).toBeLessThanOrEqual(tol);
      expect(Math.abs(building.z - R4.building)).toBeLessThanOrEqual(tol);
      expect(building.minZ).toBeGreaterThan(1380);
      // The windows: the building's stop in [1380 + 3.12, + a frame), the rail's in (1398 - 5.0 - a frame, 1398 - 5.0];
      // the relayed r0004 stops lie in the same windows.
      const toBuilding = [PLANE.wall + P.far * 8, PLANE.wall + P.far * 8 + frame] as const;
      const toRail = [PLANE.rail - P.centre - frame, PLANE.rail - P.centre] as const;
      for (const [zs, what] of [[building.z, 'port'], [R4.building, 'r0004']] as const) {
        expect(zs, `${what}, toward the building`).toBeGreaterThanOrEqual(toBuilding[0] - 1e-3);
        expect(zs, `${what}, toward the building`).toBeLessThan(toBuilding[1]);
      }
      for (const [zs, what] of [[rail.z, 'port'], [R4.rail, 'r0004']] as const) {
        expect(zs, `${what}, toward the rail`).toBeGreaterThan(toRail[0]);
        expect(zs, `${what}, toward the rail`).toBeLessThanOrEqual(toRail[1] + 1e-3);
      }
    }, 60_000);
  }
});
