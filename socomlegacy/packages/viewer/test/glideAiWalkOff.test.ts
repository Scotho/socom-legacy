import { describe, expect, it } from 'vitest';
import { buildGrid, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker } from '../src/mover';

/**
 * LATER 690's review F1 (the Fable review on ATLAS, 2026-11-28; blocking): the walk-off's carry is
 * `bodyVelocity_` (the clip's velocity before the walls, written by the tick's ground move) only when THIS tick wrote it.
 * The hostage follower moves by `glideAi`, outside `tick`, and sets the fall's velocity itself (match
 * `hostageFollow.ts`: `state.vx/vz` from the step, `FUN_0054d9a0` D:L416524-416530). A hostage that cowered or was
 * knocked has had ground ticks that wrote `bodyVelocity_`; its first glide off an edge after them must carry the
 * follower's velocity, not that stale value. This holds the MOVER's seam (`glideAi` after ground ticks, the velocity set
 * as the follower sets it), not the match's `HostageFollow` path itself (the fold re-check's N3).
 */
const poly = (path: string, points: number[]): WorldPoly => ({ modelName: 'worldmodel', path, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, appflags: 0, points: Float32Array.from(points) });
function ledge() {
  const polys = [poly('floor', [-100, 0, -100, 10, 0, -100, 10, 0, 100, -100, 0, 100]), poly('below', [-100, -40, -100, 100, -40, -100, 100, -40, 100, -100, -40, 100])];
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  return buildGrid(params, [], [], polys, polys.map((p, i) => ({ modelName: p.modelName, path: p.path, first: i, count: 1 })));
}

describe("LATER 690 review F1: a glideAi walk-off carries the follower's velocity, not a stale bodyVelocity_", () => {
  it('ground ticks first (a cower), then the follower glides off the edge: the carry is the velocity it set', () => {
    const w = new Walker(ledge());
    expect(w.place(9, 0, 0)).toBe(true);
    for (let i = 0; i < 10; i++) w.tick({ forward: 0, right: 0, boost: false });   // the cower: ground ticks, still
    expect(w.preWallVelocity, 'a ground tick wrote it').not.toBeNull();
    const dt = 1 / 30, dx = 2;
    w.state.vx = dx / dt; w.state.vz = 0;                                          // hostageFollow.ts: the step's velocity
    w.glideAi(dx, 0);
    expect(w.airborne, 'off the edge').toBe(true);
    expect(w.carriedAir.x, "the follower's velocity, not the cower's").toBeCloseTo(dx / dt, 6);
    expect(w.carriedAir.z).toBeCloseTo(0, 6);
  });
});
