import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { CAM_HOLD, cameraPass, newPassState, type Vec3 } from '../src/cameraRig';
import { BODY_RADIUS } from '../src/mover';
import { TURN_OFF_DEG, viewRest, wallTurn } from '../e2e/viewRest';

/** `e2e/viewRest.ts` beside the game's own camera pass: a view at rest at a wall counts, an unfinished turn doesn't (#1087). */
const TARGET: Vec3 = [0, 6, 0];
/** The eye the pass is given: straight behind the target at yaw 0, `back` away and a little above. */
const eyeAt = (back: number): Vec3 => [0, 6.7, back];
/** A wall past a body standing at the target (`BODY_RADIUS` off it, on `side`) that comes within `x` of the camera's eye, `back` away; both ways round. */
function walls(x: number, side: 1 | -1, back: number): WorldPoly[] {
  const body = side * (BODY_RADIUS + 0.5), at = (z: number): number => body + ((x - body) * z) / back;
  const near = at(-10), far = at(back + 10);
  const p = [near, 0, -10, far, 0, back + 10, far, 60, back + 10, near, 60, -10];
  const face = (points: number[], path: string): WorldPoly => ({ modelName: 'worldmodel', path, region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(points) });
  return [face(p, 'worldmodel/wall'), face([9, 6, 3, 0].flatMap((i) => p.slice(i, i + 3)), 'worldmodel/back')];
}
/** The pass run until it rests with the camera at `yaw`, and what the page would then say. */
function restAt(polys: WorldPoly[], back: number, yaw = 0): { eye: Vec3; hold: number } {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  const grid = buildGrid(params, [], [], polys, owners), state = newPassState(), a = (yaw * Math.PI) / 180;
  const given: Vec3 = [Math.sin(a) * back, eyeAt(back)[1], Math.cos(a) * back];
  let eye = given;
  for (let i = 0; i < 300; i++) eye = cameraPass(grid, TARGET, given, state, 1 / 60);
  return { eye, hold: state.hold };
}
const read = (eye: Vec3, hold: number, more: Partial<Parameters<typeof viewRest>[0]> = {}) => viewRest({ yaw: 0, want: 0, eye, target: TARGET, before: eye, hold, ...more });
const lookOff = (eye: Vec3): number => Math.abs((Math.atan2(eye[0] - TARGET[0], eye[2] - TARGET[2]) * 180) / Math.PI);

describe('a view at rest on its turn', () => {
  it('counts wherever a wall beside the camera leaves it, past half a degree too', () => {
    let pushed = 0, most = 0;
    for (const back of [10, 20, 30]) for (const side of [1, -1] as const) for (let x = -0.95; x <= 0.95; x += 0.05) {
      const { eye, hold } = restAt(walls(x, side, back), back), off = lookOff(eye);
      if (hold <= 0) continue;                                                    // nothing in the camera's way there
      const r = read(eye, hold);
      expect(r.rest, `wall at ${x.toFixed(2)}, side ${side}, ${back} back: ${r.seen}`).toBe(true);
      if (off > TURN_OFF_DEG) pushed++;
      most = Math.max(most, off);
    }
    expect(pushed, 'places the old half degree refused for ever').toBeGreaterThan(10);
    expect(most, 'the farthest off a wall put it, degrees').toBeGreaterThan(1);
    console.log(`${pushed} wall places past half a degree, ${most.toFixed(2)} at the most`);
  });

  it('still refuses a player a degree or two off the turn beside that wall', () => {
    let beside = 0;
    for (const yaw of [-2, -1, 1, 2]) for (let x = -0.95; x <= 0.95; x += 0.05) {
      const { eye, hold } = restAt(walls(x, 1, 20), 20, yaw);
      if (hold <= 0) continue;
      beside++;
      const r = read(eye, hold, { yaw });
      expect(r.rest, `${yaw} degrees off, wall at ${x.toFixed(2)}: ${r.seen}`).toBe(false);
      expect(read(eye, hold, { yaw, want: yaw }).rest, 'and accepts the same view where that is the turn asked for').toBe(true);
    }
    expect(beside).toBeGreaterThan(40);
    console.log(`${beside} views a degree or two off beside a wall, all refused`);
  });

  it('keeps half a degree with nothing beside the camera', () => {
    const turned = (deg: number): Vec3 => [Math.sin((deg * Math.PI) / 180) * 9, 6.7, Math.cos((deg * Math.PI) / 180) * 9];
    expect(read(turned(0.4), 0).rest).toBe(true);
    expect(read(turned(0.78), 0).rest).toBe(false);
  });

  it('refuses an unfinished turn, a moving eye, a hold that is running out, and more than a wall can do', () => {
    const eye: Vec3 = [0.12, 6.7, 9];
    expect(read(eye, CAM_HOLD).rest).toBe(true);
    expect(read(eye, CAM_HOLD, { yaw: 3 }).rest).toBe(false);
    expect(read(eye, CAM_HOLD, { before: [0.2, 6.7, 9] }).rest).toBe(false);
    expect(read(eye, CAM_HOLD / 2).rest).toBe(false);
    // Worked by hand: 0.75 aside at 9 away is 4.78 degrees, so 5.5 is past it and the half degree together.
    expect(wallTurn([0, 6.7, 9], TARGET)).toBeCloseTo(4.78, 2);
    expect(read([Math.tan((5.5 * Math.PI) / 180) * 9, 6.7, 9], CAM_HOLD).rest).toBe(false);
    expect(read([Math.tan((5 * Math.PI) / 180) * 9, 6.7, 9], CAM_HOLD).rest).toBe(true);
  });
});
