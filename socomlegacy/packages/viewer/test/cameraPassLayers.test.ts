// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ALL_LAYERS, buildGrid, regionMask, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { CAM_HOLD, CAM_MARGIN, canSeeMask, cameraPass, newPassState, type Vec3 } from '../src/cameraRig';
import { PlayerCamera } from '../src/playerCamera';
import { isCameraClassSurface, STANCE } from '../src/mover';

/**
 * LATER 1005 (simulation track; reading, pending review; research 382 s10). `CAppCamera::ClipCameraChord`
 * (`FUN_0029d470`) sets each of its four side records' mask to `GetCameraCanSeeRegion(cam+0xb4)` (r0004
 * D4:L151392-151428; r0001 `FUN_0029bf70` D:L143507-143543), which is `CCamera+0x2a4 | 1` (`FUN_00291ea0`
 * D4:L144863-144867). `+0x2a4` is all-ones at a placing (`FUN_00291f90(cam, 0xffffffff)`, D4:L452688 / D4:L452734;
 * `CAMERA_PLACE_REGION_READING`) and is written, nonzero only (`FUN_00291f90`
 * D4:L144934-144943), with the region word under the camera node AFTER the chord (`FUN_002974b0` D4:L148132 then
 * D4:L148138-148150): the side probes use the previous pass's region. The main probe (`FUN_0033b6b0`
 * `CWorld::GetIntersects`, D4:L151270; body D4:L241170-241190) sets no mask and never reaches `TestMask`: every layer.
 *
 * Red on the base: `cameraPass` has no layer parameter, `canSeeMask` does not exist, and every cast took `ALL_LAYERS`.
 */

const LIVE = (1 << 0) | (1 << 12);
function quad(points: number[], path: string, ditype = 2, region = 0): WorldPoly {
  return { modelName: 'worldmodel', path, region, ditype, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(points) };
}
/** Each polygon its own owner; `shifts[i]` its owner's `m_region_shift` (flags set), absent for no flags. */
function world(polys: WorldPoly[], shifts: (number | undefined)[] = []): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => {
    const o: CollisionOwner = { modelName: p.modelName, path: `${p.path}#${i}`, first: i, count: 1 };
    if (shifts[i] !== undefined) o.flags = LIVE | (shifts[i]! << 13);
    return o;
  });
  return buildGrid(params, [], [], polys, owners);
}
/** A face across z at `x` (z 20..40, y 0..60), its normal -x: met from its front by a probe from x < `x`. */
const faceX = (x: number): WorldPoly => quad([x, 0, 20, x, 0, 40, x, 60, 40, x, 60, 20], 'worldmodel/facex');

const TARGET: Vec3 = [0, 20, 0];
const EYE: Vec3 = [0, 20, 28];
const REACH = 28 + CAM_MARGIN;

describe("LATER 1005: the camera's four side probes take the camera's can-see region", () => {
  it('canSeeMask: a fresh camera (+0x2a4 = 0) sees layer 0 only; a word is or-ed with 1; all-ones is every layer', () => {
    expect(canSeeMask(0)).toBe(1);
    expect(canSeeMask(8)).toBe(9);
    expect(canSeeMask(0xffffffff)).toBe(ALL_LAYERS);
  });

  it('a layer-3 face beside the eye: masked out by regionMask(1), it does not shift the eye nor set the hold', () => {
    const state = newPassState();
    const out = cameraPass(world([faceX(0.5)], [3]), TARGET, EYE, state, undefined, undefined, regionMask(1));
    expect(state.hold).toBe(0);
    out.forEach((c, i) => expect(c, `component ${i}`).toBeCloseTo([0, 20, REACH][i]!, 9));
  });

  it('the same face with every layer shifts the eye 0.75 off it and holds 1.5 s (the default)', () => {
    for (const layers of [ALL_LAYERS, undefined, regionMask(8)]) {
      const state = newPassState();
      const out = cameraPass(world([faceX(0.5)], [3]), TARGET, EYE, state, undefined, undefined, layers);
      expect(state.hold).toBe(CAM_HOLD);
      out.forEach((c, i) => expect(c, `component ${i}`).toBeCloseTo([0.5 - CAM_MARGIN, 20, REACH][i]!, 9));
    }
  });

  it('the main probe keeps every layer: a layer-3 face across the boom pulls it in under a layer-0 side mask', () => {
    const across = quad([-50, 60, 10, 50, 60, 10, 50, 0, 10, -50, 0, 10], 'worldmodel/facez');   // faces -z: the target's side
    const state = newPassState();
    cameraPass(world([across], [3]), TARGET, EYE, state, undefined, undefined, canSeeMask(0));
    expect(state.dist).toBeCloseTo(10 - CAM_MARGIN, 9);
    expect(state.hold).toBe(CAM_HOLD);
  });
});

describe("LATER 1005: the page's camera passes the region read after the previous pass", () => {
  // Wound with its own normal up, as the disc's floors are: its owner carries a node's flag word, and the camera's floor
  // probe is the one-sided column (`FUN_0031dfd0` -> `FUN_002d49c0`; research 281 s8). (Was wound face down.)
  const floorAt = (region: number): WorldPoly => quad([-200, 0, -200, -200, 0, 200, 200, 0, 200, 200, 0, -200], 'worldmodel/floor', 3, region);
  const tickAim = (cam: PlayerCamera): Vec3 => {
    cam.tick([0, 0, 0], 0, 0, STANCE.stand.rootY);
    return cam.view(1).aim.eye;
  };

  it("a placed camera sees every layer (FUN_0054b850's all-ones); the floor's word under its eye then narrows the second pass", () => {
    // The same geometry as below: a layer-3 side face laid 0.5 beside the bare eye, away from the target.
    const bare = new PlayerCamera(world([floorAt(2)], [0]));
    const e1 = tickAim(bare);
    const t1 = bare.view(1).aim.target;
    const e2 = tickAim(bare);
    const side = t1[0] >= e1[0] ? -1 : 1;
    const fx = e1[0] + side * 0.5;
    const pts = side > 0
      ? [fx, 0, e1[2] - 5, fx, 0, e1[2] + 5, fx, 80, e1[2] + 5, fx, 80, e1[2] - 5]
      : [fx, 80, e1[2] - 5, fx, 80, e1[2] + 5, fx, 0, e1[2] + 5, fx, 0, e1[2] - 5];
    const face = quad(pts, 'worldmodel/side');
    const cam = new PlayerCamera(world([floorAt(2), face], [0, 3]));
    expect(Math.abs(tickAim(cam)[0] - e1[0])).toBeGreaterThan(0.1);   // pass 1: +0x2a4 all-ones (placed), the face seen
    expect(tickAim(cam)[0]).toBeCloseTo(e2[0], 9);                     // pass 2: word 2 read after pass 1, mask 3: unseen
    cam.reset();                                                       // a respawn / teleport places it again: all-ones
    expect(Math.abs(tickAim(cam)[0] - e1[0])).toBeGreaterThan(0.1);
    // The zero-word guard (FUN_00291f90 writes nonzero only, D4:L144937; the delta review's D1): a word-0 floor leaves the
    // placed camera's all-ones, so the face stays seen on pass 2.
    const zero = new PlayerCamera(world([floorAt(0), face], [0, 3]));
    expect(Math.abs(tickAim(zero)[0] - e1[0])).toBeGreaterThan(0.1);
    expect(Math.abs(tickAim(zero)[0] - e2[0])).toBeGreaterThan(0.1);
    // The widening direction (the delta review's E2): a camera NARROWED to word 2 over a word-8 floor is rewritten to 8,
    // so layer 3 opens again on the next pass -- a write that could only narrow would leave the face unseen.
    const eight = new PlayerCamera(world([floorAt(8), face], [0, 3]));
    (eight as unknown as { canSeeRegion: number }).canSeeRegion = 2;
    tickAim(eight);
    expect((eight as unknown as { canSeeRegion: number }).canSeeRegion).toBe(8);
    expect(Math.abs(tickAim(eight)[0] - e2[0])).toBeGreaterThan(0.1);
  });
});
