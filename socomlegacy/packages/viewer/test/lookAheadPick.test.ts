import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildGrid, surfaceMaterial, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { FsAssetSource } from '@s2u/archive/node';
import { loadSimClips, loadSimMap } from '../src/simMap';
import { Walker } from '../src/mover';
import { Traversal } from '../src/traversal';
import { groundPolygons } from '../src/walk';

/**
 * B2-7 (LATER 1672; simulation track; reading, pending review): the move's LOOK-AHEAD takes ONE hit, the nearest the
 * query returns, and stops only when THAT hit passes the slope and material test -- with no fall bypass. atlas-parity's
 * r0004 read (Opus; the Fable review PASS WITH FINDINGS, reviews/lookahead/REVIEW.md sha256 18c32c30...): `ResolveBodyProbeHits` 0x0054cf30 (r0001 `FUN_005483d0`) changed only
 * its per-part hit pick (the port's `SEGMENT_HIT_PICK_READING` 'nearest-passing'); its look-ahead did not change from
 * r0001 -- the one hit of `GetIntersect` (r0004 0x0033b7e0, r0001 `FUN_0031e1d0`: the nearest, read), tested for slope and material, no
 * IsFallBlend bypass (D4:L453966-453999 and D4:L454019-454050 = D:L413712-413820). The port's look-ahead reused the
 * record pick (`segmentHit`): the nearest PASSING hit, with the knock falls' slope bypass. The constants are unchanged
 * (`SEGMENT_LOOK_AHEAD_READING`: 5.25 / 10.5 / 11.46 / 0.1 / 2).
 *
 * The capture does NOT discriminate it: LOOKAHEAD-STOP-r0004 (a capture of the original running: r0004, MP5 Abandoned;
 * zip sha256 fd8e5630233b95a2fd48fe4f1b160a550b3769ad067b18a683e2ec22640faa01) replayed in the port gives 0 disagreements
 * between the two picks in 706 look-ahead calls on its three run lines, and its knock falls never reach the look-ahead
 * in the port (LATER 1672's fall half waits on the air records, after LATER 622). So the rule is held here on a built
 * scene (no data), and the MP5 run (disc-backed) holds the wiring and the capture's S1 row.
 */

const quad = (pts: number[], ditype: number, path: string): WorldPoly => ({ modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags: 0, points: Float32Array.from(pts) });
function world(polys: WorldPoly[]) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}
/** A steep face across +x at x 5 (normal -x) and a floor-like slope (normal y 0.968) crossing y 6.5 at x 2. */
const FACE = quad([5, 0, -3, 5, 0, 0, 5, 30, 0, 5, 30, -3], 2, 'worldmodel/face');
const SLOPE = quad([1, 6.242, 0, 3, 6.758, 0, 3, 6.758, -3, 1, 6.242, -3], 3, 'worldmodel/slope');
const A: [number, number, number] = [0, 6.5, -1.5], B: [number, number, number] = [6.05, 6.5, -1.5];
type Hit = { poly: { path: string }; normal: number[] } | null;
type Picks = { lookAheadHit(a: number[], b: number[]): Hit; segmentHit(a: number[], b: number[]): Hit; action_: unknown };
const picks = (polys: WorldPoly[]): Picks => new Walker(world(polys)) as unknown as Picks;

/** One collider holding `polys` in that order (one owner: its polygons a single run, `first`..`first + count`). */
function oneOwner(polys: WorldPoly[], stopAtFirstHit?: false) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/log', first: 0, count: polys.length, ...(stopAtFirstHit === false ? { stopAtFirstHit } : {}) }];
  return buildGrid(params, [], [], polys, owners);
}

// LATER 1712 LOOKAHEAD-FIRST-CROSSING (reading, pending review -- atlas-parity's read `w-later1712-firstcrossing/reading.md`
// sha256 bd37009a...): every collider's node carries +0x80 bit 0 from its constructor (r0004 `FUN_003343d0`
// D4:L236898-236899; r0001 `FUN_00316e30` D:L215827-215828), and GetIntersect's collector `CGrid::NodeGetIntersect`
// (r0004 `FUN_002ef7a0`) stops a collider's polygon loop at its FIRST recorded crossing when it is set (D4:L195332,
// D4:L195381); r0004 clears it on five MP1 nodes only (`FUN_002dcdc0` D4:L186515-186531). Then the nearest across
// colliders, then the slope and material test on that one hit (LATER 1672).
describe('LATER 1712: the look-ahead keeps the first crossing of each collider, in polygon order', () => {
  it('a steep face first in the collider, a floor-like polygon nearer: the original meets the face and stops', () => {
    const w = new Walker(oneOwner([FACE, SLOPE])) as unknown as Picks;
    expect(w.lookAheadHit(A, B)?.poly.path).toBe('worldmodel/face');
  });

  it('the floor-like polygon first in the collider: the original meets it, refuses it and walks on', () => {
    const w = new Walker(oneOwner([SLOPE, FACE])) as unknown as Picks;
    expect(w.lookAheadHit(A, B)).toBeNull();
  });

  it('with the flag cleared (r0004 MP1 five nodes) every crossing counts: the nearest is the slope, refused', () => {
    const w = new Walker(oneOwner([FACE, SLOPE], false)) as unknown as Picks;
    expect(w.lookAheadHit(A, B)).toBeNull();
  });
});

describe('B2-7: the look-ahead takes the single nearest hit, slope and material always tested (LATER 1672)', () => {
  it('a floor-like hit nearest, a steep face behind it within reach: the look-ahead does NOT stop (the record pick would, on the face)', () => {
    const w = picks([FACE, SLOPE]);
    expect(w.segmentHit(A, B)?.poly.path).toBe('worldmodel/face');      // the record pick: the nearest passing hit
    expect(w.lookAheadHit(A, B)).toBeNull();                              // the look-ahead: the nearest is the slope, refused
  });

  it('a steep face nearest: the look-ahead stops on it', () => {
    const w = picks([FACE]);
    expect(w.lookAheadHit(A, B)?.poly.path).toBe('worldmodel/face');
  });

  // The review's F3 (Fable, reviews/lookahead/REVIEW.md): a refused nearest hit stops nothing and hides what is behind it
  // -- the material test as the slope's (D4:L453969-453985); and the tie: the nearest-pick's strict compare keeps the
  // later record in append order (0x002f1bd0, D4:L196440-196443).
  it('a volumetric face nearest, a steep face behind it: the look-ahead does NOT stop (the nearest is refused, the face hidden)', () => {
    expect(surfaceMaterial(1).volumetric, 'material 1 is volumetric (PARTICLE_SYSTEM)').toBe(true);
    const VOL = { ...quad([3.5, 0, -3, 3.5, 0, 0, 3.5, 30, 0, 3.5, 30, -3], 2, 'worldmodel/vol'), material: 1 };
    const w = picks([FACE, VOL]);
    expect(w.segmentHit(A, B)?.poly.path).toBe('worldmodel/face');
    expect(w.lookAheadHit(A, B)).toBeNull();
  });

  it('two faces equally near: the look-ahead takes the later in append order', () => {
    const TWIN = { ...FACE, path: 'worldmodel/twin' };
    expect(picks([FACE, TWIN]).lookAheadHit(A, B)?.poly.path).toBe('worldmodel/twin');
    expect(picks([TWIN, FACE]).lookAheadHit(A, B)?.poly.path).toBe('worldmodel/face');
  });

  it('in a knock fall the slope is still tested: a floor-like nearest hit does not stop it (no IsFallBlend bypass)', () => {
    const w = picks([SLOPE]);
    w.action_ = { name: 'fallForward', serial: 1, t: 0, seconds: 1, reversed: false };
    expect(w.segmentHit(A, B)?.poly.path).toBe('worldmodel/slope');     // the record pick's knock-fall bypass
    expect(w.lookAheadHit(A, B)).toBeNull();
  });
});

const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP5.ZDB')) && existsSync(join(d, 'RUN/MOTION_P.ZAR')));

describe.skipIf(!DISC)(`B2-7 on MP5 (dev disc): the run's look-ahead asks the single-hit pick; S1 on LOOKAHEAD-STOP-r0004's row${DISC ? '' : ' (SKIPPED: no SOCOM_DISC / SOCOM_PC_ROOT disc with RUN/MP5.ZDB)'}`, () => {
  it("A-medium (the capture's start (944.610, 82.184, 903.232), yaw 90, full stick): the look-ahead casts through lookAheadHit, and the step first leaves the heading on row 60 +-1 (the capture's S1)", async () => {
    const source = new FsAssetSource(DISC!);
    const map = await loadSimMap(source, 'RUN/MP5.ZDB'), sim = await loadSimClips(source);
    const w = new Walker(map.grid), t = new Traversal(map.grid, groundPolygons(map.ground));
    w.driver = t; t.setClips(sim.clips, sim.table); w.actionRoots = sim.roots;
    const W = w as unknown as Picks;
    let calls = 0;
    const pick = W.lookAheadHit.bind(w);
    W.lookAheadHit = (a, b) => { calls++; return pick(a, b); };
    w.place(944.61, 83.5, 903.232); w.state.yaw = 90;
    for (let i = 0; i < 20; i++) w.tick({ forward: 0, right: 0, boost: false });
    let pz = w.state.z, s1 = -1;
    for (let row = 1; row <= 100 && s1 < 0; row++) {
      w.tick({ forward: 1, right: 0, boost: false }); w.tick({ forward: 1, right: 0, boost: false });   // a capture row: two 60 Hz ticks
      if (Math.abs(w.state.z - pz) > 0.3) s1 = row;
      pz = w.state.z;
    }
    expect(calls).toBeGreaterThan(0);
    expect(Math.abs(s1 - 60), `S1 at row ${s1}`).toBeLessThanOrEqual(1);
  }, 120_000);
});
