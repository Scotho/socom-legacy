import { describe, expect, it } from 'vitest';
import {
  buildGrid, GRAPHLESS_OWNER_SIDES_ADAPTATION, polygonNormal, probeFloor, probeGround,
  type CollisionOwner, type GridParams, type WorldPoly,
} from '../src/index';

/**
 * MP61-SLIDE-FALL (research 281 s8; simulation track, guarded): the down probe's side, on polygons built by hand.
 *
 * A NODE's collider (an owner that carries its node's flag word) is the original's, tested in side mode 0x20 by a
 * column cast from the top: only a polygon whose OWN normal's y is over 0 is met. An owner the port made without a
 * node carries no flag word and is met from either side (`GRAPHLESS_OWNER_SIDES_ADAPTATION`, a port adaptation with
 * no original: the Forge's floor, a content map's regions, a hand-built floor).
 */
const PARAMS = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 } as GridParams;
/** `m_active` (bit 0) and `m_hasDI` (bit 12): a live node's flag word. */
const NODE = (1 << 0) | (1 << 12);

/** A square of side 40 about (x, z) at height `y`, its own normal pointing `up` or down; `tilt` lifts its +x edge. */
function square(y: number, up: boolean, x = 0, z = 0, tilt = 0): WorldPoly {
  const a = [x - 20, y, z - 20], b = [x - 20, y, z + 20], c = [x + 20, y + tilt, z + 20], d = [x + 20, y + tilt, z - 20];
  const points = Float32Array.from(up ? [...a, ...b, ...c, ...d] : [...a, ...d, ...c, ...b]);
  return { modelName: 'm', path: 'm/n', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, points } as WorldPoly;
}
/** One owner over `polys` in order: a node (`flags`) or made without one. */
function gridOf(polys: WorldPoly[], flags?: number) {
  const owner: CollisionOwner = { modelName: 'm', path: 'm/n', first: 0, count: polys.length, ...(flags === undefined ? {} : { flags }) };
  return buildGrid(PARAMS, [], [], polys, [owner]);
}
const ys = (grid: ReturnType<typeof gridOf>, x = 0, z = 0): number[] => probeGround(grid, x, z).map((h) => h.y);

describe('the down probe is one-sided on a node and two-sided on an owner made without one', () => {
  it('the squares are wound as they say', () => {
    expect(polygonNormal(square(5, true).points)![1]).toBeCloseTo(1, 6);
    expect(polygonNormal(square(5, false).points)![1]).toBeCloseTo(-1, 6);
  });

  it('a node: a polygon whose own normal points up is the floor; one whose own normal points down is never met', () => {
    expect(ys(gridOf([square(5, true)], NODE))).toEqual([5]);
    expect(ys(gridOf([square(5, false)], NODE))).toEqual([]);
    expect(probeFloor(gridOf([square(5, false)], NODE), 0, 5, 0)).toBeNull();
  });

  it('a node: a down-wound face first in the model\'s order hides nothing after it, above it or under it', () => {
    // A slab: its underside first, its top after -- the top is the model's first hit (it was the underside).
    expect(ys(gridOf([square(5, false), square(7, true)], NODE))).toEqual([7]);
    // A ceiling over a floor in one model: the floor is the hit.
    expect(ys(gridOf([square(20, false), square(0, true)], NODE))).toEqual([0]);
    // And an up-wound face first still stops the loop at itself (the model's first hit).
    expect(ys(gridOf([square(7, true), square(5, false), square(0, true)], NODE))).toEqual([7]);
  });

  it('a node: a near-vertical face that leans its own normal under the level is a back face, however little; leaning over it, a floor candidate', () => {
    // 40 wide rising 2000: a wall leaning 1.1 degrees; MP61's patch face 0x2e0b80 is such a face, its own n_y -0.0184.
    const leansUnder = square(0, false, 0, 0, 2000), leansOver = square(0, true, 0, 0, 2000);
    expect(polygonNormal(leansUnder.points)![1]).toBeLessThan(0);
    expect(polygonNormal(leansUnder.points)![1]).toBeGreaterThan(-0.03);
    expect(ys(gridOf([leansUnder, square(-17, true)], NODE))).toEqual([-17]);
    expect(ys(gridOf([leansOver, square(-17, true)], NODE))).toEqual([1000]);
  });

  it('the hit\'s normal is the polygon\'s own on a node', () => {
    const ramp = square(0, true, 0, 0, 10), own = polygonNormal(ramp.points)!;
    expect(probeGround(gridOf([ramp], NODE), 0, 0)[0]!.normal).toEqual(own);
    expect(own[1]).toBeGreaterThan(0);
  });

  it(`an owner made without a node is met from either side, its normal turned up (${GRAPHLESS_OWNER_SIDES_ADAPTATION})`, () => {
    expect(ys(gridOf([square(5, true)]))).toEqual([5]);
    expect(ys(gridOf([square(5, false)]))).toEqual([5]);
    const hit = probeGround(gridOf([square(0, false, 0, 0, 10)]), 0, 0)[0]!;
    expect(hit.normal[1]).toBeGreaterThan(0);
    // As before the fix, its down-wound face first in the order is the model's first hit.
    expect(ys(gridOf([square(5, false), square(7, true)]))).toEqual([5]);
  });
});
