import { describe, expect, it } from 'vitest';
import { buildGrid, GAME_FRAME_DT, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { HostageFollow } from '../src/hostageFollow';

/**
 * The delta review's G1 (the review of record of f5954203dc, promoted to a root fix by the main controller; viewer
 * `pushApart.ts` `PUSH_APART_FLOOR_TICK_BRIDGE_READING`): a hostage's walker moves a whole game frame at a time (the
 * extraction's `h.ai.step(GAME_FRAME_DT, ...)`), so the follower tells its walker the span of the moves it hands it
 * (`Walker.moveSpan`), and the body-push floor is judged at that span. Unit tier: a flat synthetic floor.
 */

const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 2000, cellsX: 4, cellsZ: 4, originX: -4000, originZ: -4000 };
const floor: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-4000, 0, 4000, 4000, 0, 4000, 4000, 0, -4000, -4000, 0, -4000]),
};
const owners: CollisionOwner[] = [{ modelName: floor.modelName, path: floor.path, first: 0, count: 1 }];
const GRID = buildGrid(params, [], [], [floor], owners);

describe("G1: the hostage follower tells its walker the span of its moves", () => {
  it('a physics step of a game frame sets the walker\'s move span to that frame', () => {
    // A planner with no AI map: the follower is only asked to step its physics here.
    const planner = { locate: () => null, point: () => [0, 0, 0] as [number, number, number], canTravel: () => false, traversable: () => false, plan: () => null };
    const h = new HostageFollow(planner, GRID, [0, 0, 0], 0);
    h.physics(GAME_FRAME_DT);
    expect((h as unknown as { walker: { moveSpan: number | null } }).walker.moveSpan).toBe(GAME_FRAME_DT);
  });
});
