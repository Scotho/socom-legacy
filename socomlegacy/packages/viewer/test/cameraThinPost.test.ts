// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PerspectiveCamera, Vector3 } from 'three';
import { FsAssetSource } from '@s2u/archive/node';
import {
  buildGrid, isCameraSurface, segmentHit, segmentHits,
  type CollisionOwner, type Grid, type GridParams, type WorldPoly,
} from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { MAP_FOV } from '../src/accuracy';
import { loadMap } from '../src/loadMap';
import {
  CAM_FAR, CAM_MARGIN, GAME_ASPECT, INIT_AIM_PITCH, PlayerCamera, cameraPass, isPeekCameraSurface, localCamera,
  nearRectCorners, newPassState, toWorld, type CameraView, type Vec3,
} from '../src/playerCamera';
import { groundGrid, groundPolygons, Walker, type GroundData } from '../src/walk';
import { Traversal } from '../src/traversal';
import { STANCE } from '../src/mover';

/**
 * A thin post and a corner leave `FUN_0029bf70`'s eye outside the solid and still inside the near rectangle
 * (research 90 §10). The pass stays at its 0.75. Since CAMERA C1 (LATER 2248; OT.R212 (13); research 90 §10.2) the eye
 * `PlayerCamera` draws is the pass's: what these poses cut is the original's own frame (a reading), at poses the body
 * does not reach on foot (it rests 5.39 or more off a face: `arcadeStandoffDisc.devdisc.test.ts`). Was (H309 to C1): the
 * drawn eye pushed until the near rectangle was clear (`NEAR_CLEARANCE_ADAPTATION`, removed).
 * The post is a box 4.7 by 1.3, the size of a Crossroads arcade jamb; it is not a disc mesh.
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const MP72 = fixture('RUN/MP72.ZDB');
const STAND = STANCE.stand.rootY;

function quad(points: number[], path: string, ditype = 2): WorldPoly {
  return { modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(points) };
}
function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 8, cellsZ: 8, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}#${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}
const floor = quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 'floor', 3);
/**
 * LATER 1057: the same face wound the other way, its normal reversed. The pass is one-sided on the hull -- a face counts
 * only entered from its front (`FUN_002d2890` side mode 0x20, research 382 s8) -- so the post's faces, first written
 * facing in, face out, and a wall the boom meets from the body's side faces the body.
 */
const rewound = (p: WorldPoly): WorldPoly => {
  const q = p.points, out: number[] = [];
  for (let i = q.length / 3 - 1; i >= 0; i--) out.push(q[i * 3]!, q[i * 3 + 1]!, q[i * 3 + 2]!);
  return { ...p, points: Float32Array.from(out) };
};

/** A post 4.7 wide and 1.3 thick, standing through the camera's height, its faces facing out (LATER 1057: `rewound`). */
function postPolys(): WorldPoly[] {
  const x0 = 0, x1 = 4.7, z0 = 0, z1 = 1.3, y0 = 0, y1 = 80;
  const f = (pts: number[], name: string) => rewound(quad(pts, name));
  return [
    f([x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0], 'post-z0'),
    f([x0, y0, z1, x0, y1, z1, x1, y1, z1, x1, y0, z1], 'post-z1'),
    f([x0, y0, z0, x0, y1, z0, x0, y1, z1, x0, y0, z1], 'post-x0'),
    f([x1, y0, z0, x1, y0, z1, x1, y1, z1, x1, y1, z0], 'post-x1'),
  ];
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 0 ? scale(a, 1 / l) : [0, 0, 0];
};

/** The target and the goal eye `PlayerCamera.tick` hands `cameraPass`, with no lead probe (rest pitch, any peek). */
function goal(feet: Vec3, yaw: number, pitch: number, peek: number): { target: Vec3; eye0: Vec3 } {
  const local = localCamera(STAND, pitch, peek);
  const targetL = local.target;
  const eyeL = add(targetL, scale(local.back, local.dist));
  const eye0 = toWorld(feet, yaw, eyeL);
  const far = toWorld(feet, yaw, add(targetL, scale(local.ahead, CAM_FAR)));
  return { eye0, target: add(eye0, scale(unit(sub(far, eye0)), local.dist)) };
}

function hitsNear(grid: Grid, eye: Vec3, target: Vec3, accept: (p: WorldPoly) => boolean, aspect = 16 / 9): boolean {
  const corners = nearRectCorners(eye, target, aspect);
  if (!corners) return false;
  return corners.some((c) => {
    const h = segmentHit(grid, eye, c, accept);
    return h !== null && h.t > 0.001 && h.t < 0.999;
  });
}

function crosses(grid: Grid, target: Vec3, eye: Vec3, accept: (p: WorldPoly) => boolean): boolean {
  return segmentHits(grid, target, eye, accept).some((h) => h.t > 0.001 && h.t < 0.999);
}

function drawn(grid: Grid, feet: Vec3, yaw: number, pitch: number, peek = 0, aspect = 16 / 9): CameraView {
  const cam = new PlayerCamera(grid);
  cam.peek = peek;
  cam.nearAspect = aspect;
  for (let i = 0; i < 6; i++) cam.tick(feet, yaw, pitch, STAND);
  return cam.view(1);
}

/** CAMERA C1: the drawn camera is the game's -- the eye and the target the pass's (`aim`), not displaced. */
function expectGame(v: CameraView, label = ''): void {
  expect(v.eye, `${label} the drawn eye is the pass's`).toEqual(v.aim.eye);
  expect(v.target, `${label} the drawn target is the pass's`).toEqual(v.aim.target);
  expect(v.slid === true, `${label} not displaced`).toBe(false);
}

describe('a thin post and a corner (research 90 §10)', () => {
  const post = world([floor, ...postPolys()]);
  const corner = world([
    floor,
    rewound(quad([0, 0, 0, 0, 80, 0, 0, 80, 40, 0, 0, 40], 'wall-x')),            // facing -x, out of the corner's solid
    rewound(quad([0, 0, 0, 40, 0, 0, 40, 80, 0, 0, 80, 0], 'wall-z')),            // facing -z
  ]);

  it('the pass leaves a near corner in a thin post the body is clear of; the drawn eye is the pass\'s (C1)', () => {
    const feet: Vec3 = [-2, 0, -3.6];
    const g = goal(feet, 60, INIT_AIM_PITCH, 0);
    const passed = cameraPass(post, g.target, g.eye0, newPassState());
    expect(hitsNear(post, passed, g.target, isCameraSurface)).toBe(true);
    expect(crosses(post, g.target, passed, isCameraSurface)).toBe(false);
    const view = drawn(post, feet, 60, INIT_AIM_PITCH);
    expectGame(view);
    for (let k = 0; k < 3; k++) expect(view.eye[k]).toBeCloseTo(passed[k]!, 6);
    expect(hitsNear(post, view.eye, view.target, isCameraSurface)).toBe(true);
    expect(crosses(post, view.target, view.eye, isCameraSurface)).toBe(false);
  });

  it('a corner the boom has swung up to clips the near rectangle; the drawn eye is the pass\'s (C1)', () => {
    const feet: Vec3 = [-3.6, 0, -3.6];
    const g = goal(feet, 15, INIT_AIM_PITCH, 0);
    const passed = cameraPass(corner, g.target, g.eye0, newPassState());
    expect(hitsNear(corner, passed, g.target, isCameraSurface)).toBe(true);
    const view = drawn(corner, feet, 15, INIT_AIM_PITCH);
    expectGame(view);
    for (let k = 0; k < 3; k++) expect(view.eye[k]).toBeCloseTo(passed[k]!, 6);
    expect(hitsNear(corner, view.eye, view.target, isCameraSurface)).toBe(true);
    expect(crosses(corner, view.target, view.eye, isCameraSurface)).toBe(false);
  });

  it('a full right peek whose side ray misses the post still draws the eye on the body\'s side of it', () => {
    const feet: Vec3 = [-3.6, 0, -3.6];
    const g = goal(feet, 300, INIT_AIM_PITCH, 1);
    // LATER 1057 (re-filed; reading, pending review; research 382 s8): the full peek's target lies inside the post (x
    // 0.26, z 0.30), so the main probe leaves it through `post-x0`'s back and no side probe meets a face. The pass counts a
    // hull face only entered from its front (`FUN_002d2890` D:L174831-174837, `+0x80` bit 1 clear, `FUN_00316e30`
    // D:L215827-215828), so it leaves the eye at its goal, 0.75 past the boom's length, its near rectangle clear of the post.
    // Two-sided, it met `post-x0` from behind, pulled the eye in to the target and left a near corner in the post.
    const passed = cameraPass(post, g.target, g.eye0, newPassState(), 1 / 60, isPeekCameraSurface);
    expect(Math.hypot(...sub(passed, g.target))).toBeCloseTo(Math.hypot(...sub(g.eye0, g.target)) + CAM_MARGIN, 6);
    expect(hitsNear(post, passed, g.target, isPeekCameraSurface)).toBe(false);
    const view = drawn(post, feet, 300, INIT_AIM_PITCH, 1);
    expect(hitsNear(post, view.eye, view.target, isPeekCameraSurface)).toBe(false);
    expect(view.eye[0]).toBeLessThan(0);
  });

  it('the 0.75 minimum puts the eye past a face the target is against; the drawn eye is that eye (C1, the original\'s minimum)', () => {
    const wall = world([floor, rewound(quad([-80, 0, 0, 80, 0, 0, 80, 80, 0, -80, 80, 0], 'wallz'))]);
    const feet: Vec3 = [0, 0, -0.4];
    const g = goal(feet, 0, 0, 0);
    const passed = cameraPass(wall, g.target, g.eye0, newPassState());
    expect(passed[2]).toBeGreaterThan(0);
    expect(passed[2]).toBeCloseTo(-0.4 + CAM_MARGIN, 2);
    // research 180 §2.3: 0.75 at 0x29cab0. The feet 0.4 off a face is no stand on foot. Was (H309 to C1): stepped back.
    const view = drawn(wall, feet, 0, 0);
    expectGame(view);
    expect(view.eye[2]).toBeCloseTo(passed[2], 6);
    expect(crosses(wall, view.target, view.eye, isCameraSurface)).toBe(true);
  });

  it('a wall directly behind the player still stops the eye 0.75 short (research 90 §5)', () => {
    const wall = world([floor, rewound(quad([-50, 0, 10, 50, 0, 10, 50, 60, 10, -50, 60, 10], 'wallz'))]);
    const view = drawn(wall, [0, 0, 0], 0, 0);
    expect(view.eye[0]).toBeCloseTo(0, 6);
    expect(view.eye[1]).toBeCloseTo(21.484, 3);
    expect(view.eye[2]).toBeCloseTo(10 - CAM_MARGIN, 6);
  });

  it('the near corners are the projection\'s, at m_near_plane 4 and vertical MAP_FOV, for 16:9, 21:9 and 32:9', () => {
    const view = drawn(post, [-2, 0, -3.6], 60, INIT_AIM_PITCH);
    const ndc = new Vector3();
    for (const aspect of [16 / 9, 21 / 9, 32 / 9]) {
      const mine = nearRectCorners(view.eye, view.target, aspect)!;
      const cam = new PerspectiveCamera((2 * MAP_FOV.vfov * 180) / Math.PI, aspect, 4, 1000);
      cam.position.set(view.eye[0], view.eye[1], view.eye[2]);
      cam.up.set(0, 1, 0);
      cam.lookAt(view.target[0], view.target[1], view.target[2]);
      cam.updateMatrixWorld(true);
      for (const x of [-1, 1]) for (const y of [-1, 1]) {
        ndc.set(x, y, -1).unproject(cam);
        const hit = mine.some((m) => Math.hypot(ndc.x - m[0], ndc.y - m[1], ndc.z - m[2]) < 0.02);
        expect(hit, `${aspect.toFixed(3)} ${ndc.x.toFixed(2)},${ndc.y.toFixed(2)},${ndc.z.toFixed(2)}`).toBe(true);
      }
    }
  });

  it('one drawn eye at every aspect (C1): a wall the 16:9 corners miss is cut by the 21:9 and 32:9 rectangles', () => {
    // Half-width at 16:9 is ≈ 3.24, at 21:9 ≈ 4.25, at 32:9 ≈ 6.48. The face at x = 3.8 is past the first. A live match fits
    // the window, so a window wider than the PS2 frame shows more at a wall than the original's frame: unguarded since C1
    // (research 90 §10.2). Was (H309 to C1): the drawn eye pushed off the wall at 21:9 and 32:9 only.
    const wall = world([floor, quad([3.8, 0, 5, 3.8, 0, 60, 3.8, 80, 60, 3.8, 80, 5], 'wide')]);
    const feet: Vec3 = [0, 0, 0];
    const at = (aspect: number) => drawn(wall, feet, 0, INIT_AIM_PITCH, 0, aspect);
    const wide16 = at(16 / 9);
    const game = Math.tan(MAP_FOV.hfov) / Math.tan(MAP_FOV.vfov);
    for (const aspect of [game, 1, 21 / 9, 32 / 9]) {
      const v = at(aspect);
      expectGame(v, `aspect ${aspect}`);
      expect(v.eye, `aspect ${aspect}`).toEqual(wide16.eye);
    }
    expect(hitsNear(wall, wide16.eye, wide16.target, isCameraSurface, 16 / 9)).toBe(false);
    expect(hitsNear(wall, wide16.eye, wide16.target, isCameraSurface, game)).toBe(false);
    expect(hitsNear(wall, wide16.eye, wide16.target, isCameraSurface, 21 / 9)).toBe(true);
    expect(hitsNear(wall, wide16.eye, wide16.target, isCameraSurface, 32 / 9)).toBe(true);
  });
});

/**
 * Crossroads arcade, b1_wc05 (Dustin, 2026-10-23). The west leg's face is x = 1359.92; the walkable side is the
 * lesser x. The north leg's face is z = 1724.08; the walkable side is the lesser z. Floor y = 42.5.
 */
const WEST = 1359.92, NORTH = 1724.08, FLOOR_Y = 42.5;
const CROUCH = STANCE.crouch.rootY;

function drawnAt(grid: Grid, feet: Vec3, yaw: number, peek: number, root: number, aspect = 16 / 9): CameraView {
  const cam = new PlayerCamera(grid);
  cam.peek = peek;
  cam.nearAspect = aspect;
  for (let i = 0; i < 8; i++) cam.tick(feet, yaw, INIT_AIM_PITCH, root);
  return cam.view(1);
}

/** A near corner or the target-to-eye segment meets the arcade leg. The floor in front of a downward look is not that cut. */
function legHit(grid: Grid, eye: Vec3, target: Vec3, accept: (p: WorldPoly) => boolean, leg: 'west' | 'north', aspect = 16 / 9): string | null {
  const onLeg = (point: Vec3, path: string): boolean => {
    if (path.includes('b1_wc05') || path.includes('b1_wc04')) return true;
    return leg === 'west' ? Math.abs(point[0] - WEST) < 0.35 : Math.abs(point[2] - NORTH) < 0.35;
  };
  const corners = nearRectCorners(eye, target, aspect) ?? [];
  for (const c of corners) {
    const h = segmentHit(grid, eye, c, accept);
    if (h && h.t > 0.001 && h.t < 0.999 && onLeg(h.point, h.poly.path)) return `${h.poly.path} @${h.t.toFixed(2)}`;
  }
  const cross = segmentHits(grid, target, eye, accept).find((h) => h.t > 0.001 && h.t < 0.999 && onLeg(h.point, h.poly.path));
  return cross ? `cross ${cross.poly.path}` : null;
}

/** The drawn eye and its look target on the walkable side, and the look (target to eye) not through the leg. */
function walkable(grid: Grid, view: CameraView, accept: (p: WorldPoly) => boolean, leg: 'west' | 'north'): boolean {
  const side = leg === 'west' ? view.eye[0] < WEST && view.target[0] < WEST : view.eye[2] < NORTH && view.target[2] < NORTH;
  const onLeg = (h: { point: Vec3; poly: WorldPoly }): boolean => h.poly.path.includes('b1_wc05') || h.poly.path.includes('b1_wc04')
    || (leg === 'west' ? Math.abs(h.point[0] - WEST) < 0.35 : Math.abs(h.point[2] - NORTH) < 0.35);
  return side && !segmentHits(grid, view.target, view.eye, accept).some((h) => h.t > 0.001 && h.t < 0.999 && onLeg(h));
}

/** CAMERA C1: the drawn camera is the pass's, and (no peek) the pass's 0.75 leaves the eye and the target on the walkable side. */
function expectWalkable(grid: Grid, feet: Vec3, yaw: number, root: number, leg: 'west' | 'north'): void {
  const view = drawnAt(grid, feet, yaw, 0, root);
  expectGame(view, `yaw ${yaw} root ${root}`);
  expect(walkable(grid, view, isCameraSurface, leg), `walkable yaw ${yaw} root ${root} eye ${view.eye.map((n) => n.toFixed(2)).join(',')}`).toBe(true);
}

const STILL = { forward: 0, right: 0, boost: false };

describe.skipIf(!MP72)(`Crossroads arcade b1_wc05, MP72${MP72 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  let grid: Grid;
  let ground: GroundData;
  beforeAll(async () => {
    const map = await loadMap(new FsAssetSource(FIXTURES), 'RUN/MP72.ZDB');
    ground = map.ground!;
    grid = groundGrid(ground);
  });

  // The stands here are 3.5 off the legs (research 90 s10's spots), which the body does not reach on foot: it rests 5.392 or
  // more off these faces in the port and 5.6-5.9 in the original (`arcadeStandoffDisc.devdisc.test.ts`; CAM-SEETHROUGH-r0004).
  it('a stand 3.5 off the west leg, yaw 15: the pass\'s near rectangle meets the leg; the drawn camera is the pass\'s (C1)', () => {
    const feet: Vec3 = [1356.4, FLOOR_Y, 1800];
    const g = goal(feet, 15, INIT_AIM_PITCH, 0);
    const passed = cameraPass(grid, g.target, g.eye0, newPassState());
    expect(passed[0]).toBeCloseTo(1359.2, 1);
    expect(hitsNear(grid, passed, g.target, isCameraSurface)).toBe(true);
    const view = drawnAt(grid, feet, 15, 0, STAND);
    expectGame(view);
    expect(view.eye[0]).toBeCloseTo(passed[0], 6);
    expect(legHit(grid, view.eye, view.target, isCameraSurface, 'west')).not.toBeNull();
    expect(walkable(grid, view, isCameraSurface, 'west')).toBe(true);
  });

  it('the disc\'s no-peek poses: the drawn camera is the pass\'s, its eye and target on the walkable side, stand and crouch', () => {
    const west: Vec3 = [1356.4, FLOOR_Y, 1800];
    const along: Vec3 = [1356.4, FLOOR_Y, 1760];
    const north: Vec3 = [1450, FLOOR_Y, 1720.6];
    for (const root of [STAND, CROUCH]) {
      for (const yaw of [15, 30]) expectWalkable(grid, west, yaw, root, 'west');
      expectWalkable(grid, along, 15, root, 'west');
      expectWalkable(grid, north, 285, root, 'north');
    }
  });

  it("at every aspect the drawn eye is the pass's (x 1359.20), and at this 3.5 stand the near rectangle meets the west leg at the game's frame and wider (C1)", () => {
    // Was (H309 to C1): the drawn eye pushed off the leg at every aspect (NEAR_CLEARANCE_ADAPTATION). The cut is the
    // original's own frame at this pose (a reading, the same code path at the same aspect); the original's body does not
    // stand here, and at its 5.6-5.9 stands the capture shows no see-through (CAM-SEETHROUGH-r0004, unreviewed).
    const feet: Vec3 = [1356.4, FLOOR_Y, 1800];
    const pass = cameraPass(grid, goal(feet, 15, INIT_AIM_PITCH, 0).target, goal(feet, 15, INIT_AIM_PITCH, 0).eye0, newPassState());
    expect(pass[0]).toBeCloseTo(1359.2, 1);
    for (const aspect of [GAME_ASPECT, 984 / 640, 4 / 3, 1, 16 / 9, 21 / 9, 32 / 9]) {
      const view = drawnAt(grid, feet, 15, 0, STAND, aspect);
      expectGame(view, `aspect ${aspect}`);
      expect(view.eye[0], `aspect ${aspect}`).toBeCloseTo(pass[0], 6);
    }
    const view = drawnAt(grid, feet, 15, 0, STAND);
    for (const aspect of [GAME_ASPECT, 16 / 9, 21 / 9, 32 / 9]) {
      expect(legHit(grid, view.eye, view.target, isCameraSurface, 'west', aspect), `aspect ${aspect}`).not.toBeNull();
    }
  });

  it('the disc\'s no-clip controls are not pulled through the wall', () => {
    const west = drawnAt(grid, [1356.4, FLOOR_Y, 1800], 0, 0, STAND);
    expect(west.eye[0]).toBeCloseTo(1356.4, 1);
    expect(west.eye[2]).toBeGreaterThan(1820);
    expect(legHit(grid, west.eye, west.target, isCameraSurface, 'west')).toBeNull();
    const north = drawnAt(grid, [1450, FLOOR_Y, 1720.6], 255, 0, STAND);
    expect(north.eye[2]).toBeLessThan(NORTH);
    expect(legHit(grid, north.eye, north.target, isCameraSurface, 'north')).toBeNull();
    const cam = new PlayerCamera(grid);
    for (let i = 0; i < 8; i++) cam.tick([1450, FLOOR_Y, 1720.6], 255, INIT_AIM_PITCH, STAND);
    expect(cam.distance()).toBeGreaterThan(20);
  });

  /**
   * CAMERA C1 in a peek: the drawn camera is the pass's, so a peek forced into a leg (`PlayerCamera.peek` set by hand, as
   * the test room's pin does) can put the eye or the target past it. The original's guard there is the side ray, asked
   * every frame the lean is held (`FUN_00594cf0` D:L453432-453457; `./traversal`): such a lean is refused, or ended by the
   * turn. So each forced pose whose eye or target is past the leg is checked against the game's own lean at the same feet,
   * stance and facing (a Walker with its Traversal), which must not be peeking there. Was (H309 to C1): the drawn
   * peek's target and eye pulled back off the leg (`HEAD_EYE_WALL_BACK_PLACEHOLDER`) and the near clearance.
   */
  const leanAt = (feet: Vec3, root: number, yaws: number[], peek: 1 | -1): number[] => {
    const w = new Walker(grid);
    const t = new Traversal(grid, groundPolygons(ground));
    w.driver = t;
    expect(w.place(feet[0], 80, feet[2])).toBe(true);
    w.stance = root === STAND ? 'stand' : 'crouch';
    w.state.yaw = yaws[0]!;
    t.lean(peek);
    const out: number[] = [];
    for (const yaw of yaws) { w.state.yaw = yaw; w.tick(STILL); out.push(t.peeking()); }
    return out;
  };

  it('a peek held into either leg, stand and crouch, left and right: the drawn camera is the pass\'s; past the leg only at a lean the side ray refuses', () => {
    const west: Vec3 = [1356.4, FLOOR_Y, 1800];
    const intoNorth: Vec3 = [1436, FLOOR_Y, 1708.2];
    const alongNorth: Vec3 = [1526, FLOOR_Y, 1720.6];
    const north: Vec3 = [1450, FLOOR_Y, 1720.6];
    const allowedPast: string[] = [];
    let past = 0;
    const check = (feet: Vec3, yaw: number, peek: 1 | -1, root: number, leg: 'west' | 'north'): void => {
      const view = drawnAt(grid, feet, yaw, peek, root);
      expectGame(view, `yaw ${yaw} peek ${peek}`);
      if (walkable(grid, view, isPeekCameraSurface, leg)) return;
      past++;
      if (leanAt(feet, root, [yaw], peek)[0] !== 0) allowedPast.push(`${leg} feet ${feet.join(',')} yaw ${yaw} peek ${peek} root ${root}`);
    };
    for (const root of [STAND, CROUCH]) {
      for (const yaw of [0, 15, 30, 45, 330, 345]) check(west, yaw, 1, root, 'west');
      for (const yaw of [135, 150, 165, 180, 195, 210]) check(west, yaw, -1, root, 'west');
      check(west, 270, 1, root, 'west');
      check(west, 270, -1, root, 'west');
      check(intoNorth, 195, -1, root, 'north');
      check(alongNorth, 345, 1, root, 'north');
      check(north, 180, 1, root, 'north');
      check(north, 180, -1, root, 'north');
    }
    console.log(`ARCADE-PEEK forced peeks past the leg: ${past}; of them at a lean the game allows: ${allowedPast.length}`);
    expect(past, 'C1 is not vacuous here: some forced peeks put the drawn camera past the leg').toBeGreaterThan(0);
    expect(allowedPast, allowedPast.join('\n')).toEqual([]);
  });

  it('turning while a peek is held, at the game\'s frame and 16:9: the drawn camera is the pass\'s; past the leg only once the side ray has ended the lean', () => {
    const allowedPast: string[] = [];
    let past = 0;
    for (const aspect of [GAME_ASPECT, 16 / 9]) {
      for (const root of [STAND, CROUCH]) {
        for (const peek of [1, -1] as const) {
          for (const [feet, yaws, leg] of [
            [[1356.4, FLOOR_Y, 1800], [180, 135, 90, 45, 15, 0, 345, 330], 'west'],
            [[1450, FLOOR_Y, 1720.6], [0, 45, 90, 180, 255, 285, 345], 'north'],
          ] as [Vec3, number[], 'west' | 'north'][]) {
            const cam = new PlayerCamera(grid);
            cam.peek = peek;
            cam.nearAspect = aspect;
            const leaning = leanAt(feet, root, yaws, peek);
            yaws.forEach((yaw, i) => {
              cam.tick(feet, yaw, INIT_AIM_PITCH, root);
              const v = cam.view(1);
              expectGame(v, `${leg} yaw ${yaw} peek ${peek}`);
              if (walkable(grid, v, isPeekCameraSurface, leg)) return;
              past++;
              if (leaning[i] !== 0) allowedPast.push(`${leg} yaw ${yaw} peek ${peek} root ${root} aspect ${aspect.toFixed(3)}`);
            });
          }
        }
      }
    }
    console.log(`ARCADE-PEEK-TURN held peeks past the leg: ${past}; of them at a lean still held: ${allowedPast.length}`);
    expect(past).toBeGreaterThan(0);
    expect(allowedPast, allowedPast.join('\n')).toEqual([]);
  });

  it('a lean started flush against the wall is refused, and a lean already held ends when the turn puts the side ray in the wall', () => {
    const polys = groundPolygons(ground);
    for (const stance of ['stand', 'crouch'] as const) {
      const w = new Walker(grid);
      const t = new Traversal(grid, polys);
      w.driver = t;
      expect(w.place(1356.4, 80, 1800)).toBe(true);
      w.stance = stance;
      w.state.yaw = 0;                                             // right is +x, into the west leg
      t.lean(1);
      w.tick(STILL);
      expect(t.peeking(), `${stance} flush right`).toBe(0);
      t.lean(-1);                                                  // left is clear
      w.tick(STILL);
      expect(t.peeking(), `${stance} flush left, wall on the right`).toBe(-1);
      w.state.yaw = 180;                                           // left is now +x, into the wall
      w.tick(STILL);
      expect(t.peeking(), `${stance} turn while held`).toBe(0);

      const n = new Walker(grid);
      const tn = new Traversal(grid, polys);
      n.driver = tn;
      expect(n.place(1450, 80, 1720.6)).toBe(true);
      n.stance = stance;
      n.state.yaw = 180;                                           // facing +z; right is -x, along the north leg
      tn.lean(1);
      n.tick(STILL);
      expect(tn.peeking(), `${stance} facing the north leg`).toBe(1);
      n.state.yaw = 270;                                           // right is +z, into the north leg
      n.tick(STILL);
      expect(tn.peeking(), `${stance} turn the held right lean into the north leg`).toBe(0);
    }
  });
});
