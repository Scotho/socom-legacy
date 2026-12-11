// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { segmentHit, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { CraneSet, chainReactionCraneSpecs, type CraneSpec } from '../src/cranes';
import { ownersAtRest } from '../src/doors';
import { groundGrid, groundPolygons, packGround } from '../src/mover';
import { TICK_HZ } from '../src/net/protocol';

/**
 * LATER 2001 / #1017, the hooks' half (a port bug, product track, no original behaviour involved): Chain Reaction's
 * hooks translate their polygons in the same kept hull the doors turn theirs in (the front end hands one decoded map
 * to every mount of a mission), and took their rest from that hull as it stood -- a hook is always somewhere along its
 * legs at a teardown, so the next mount's hook stood offset in collision from its drawing. The hull is
 * `cranes.test.ts`'s one-polygon hook1; its rest is kept as `readCranes` keeps it (`ownersAtRest`, at the load).
 */

const DT = 1 / TICK_HZ;
const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 64, cellsX: 8, cellsZ: 8, originX: -64, originZ: -64 };

describe('LATER 2001: a second crane set on the kept map stands each hook at the load\'s rest', () => {
  it('a hook left at the end of its outbound leg: the next set on the same hull stands it at z = 0 and walks from there', () => {
    const wall: WorldPoly = {
      modelName: 'worldmodel', path: 'worldmodel/hook1', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
      points: Float32Array.from([-1, 0, 0, 1, 0, 0, 1, 4, 0, -1, 4, 0]),
    };
    const owners: CollisionOwner[] = [{
      modelName: 'worldmodel', path: 'worldmodel/hook1', first: 0, count: 1, flags: 0x1001,
      sweep: { minX: -2, maxX: 2, minZ: -2, maxZ: 240 },
    }];
    const ground = packGround(params, [wall], owners);
    const rest = ownersAtRest(ground.owners, groundPolygons(ground), [0]);   // the load's, as `readCranes` keeps it
    const specs: CraneSpec[] = chainReactionCraneSpecs([[0]]).map((s, i) => (i === 0 ? { ...s, rest } : s));
    const through = (z: number) => segmentHit(groundGrid(ground), [0, 2, z - 2], [0, 2, z + 2]);

    const first = new CraneSet(specs, ground);
    let n = 0;
    while (first.state(0).leg === 0 && n < 2000) { first.step(DT); n++; }
    expect(through(230)?.point[2]).toBeCloseTo(230, 1);                       // the first mount's hook at its leg's end

    const second = new CraneSet(specs, ground);
    expect(second.state(0).offset).toEqual([0, 0, 0]);
    expect.soft(through(0)?.point[2], 'the hook at rest in the hull').toBeCloseTo(0, 4);
    expect.soft(through(230), 'no hook left at the last mount\'s offset').toBeNull();
    n = 0;
    while (second.state(0).leg === 0 && n < 2000) { second.step(DT); n++; }
    expect.soft(through(230)?.point[2], 'its outbound leg ends at 230, not 460').toBeCloseTo(230, 1);
  });
});
