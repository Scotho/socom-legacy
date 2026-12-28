import { describe, expect, it } from 'vitest';
import {
  archUndersidePatch, buildGrid, CROSSROADS_ARCH_UNDERSIDE_OWNER, CROSSROADS_ARCH_WALKWAYS_OWNER, CROSSROADS_SEAL_FLAT_CEILING_OWNER,
  GAME_FRAME_DT, gridCast, launchGrenade, MARK141, polygonNormal, segmentHit, segmentHits, SOILS, stepGrenade,
  type CollisionOwner, type Grenade, type GrenadeEvent, type GridParams, type HullCast, type ThrowableRecord, type V3, type WorldPoly,
} from '../src/index';

/**
 * CROSSROADS-ARCH-UNDERSIDE, the owner's departure (MISSION OT.R236 (1), "Solid for everything"; research 171 s11): on
 * Crossroads (MP72) the two arch walkways and the SEAL flat's passage ceiling are solid from below -- each upward face of
 * the named owners gets its twin facing down, in the same owner (`archUndersidePatch`). Synthetic hulls, no disc: the
 * patch's bookkeeping, and what the twins do to each query that crosses them -- the grenade's flight and an impact
 * round's (`stepGrenade` through `gridCast`, the room's and the page's flight), the blast line (`segmentHits` 'blast'),
 * the round's line (`segmentHits` front-only, `roundPath`'s query) and a two-sided sight line (the bots' `segmentHit`).
 * The original's side of each -- the hull one-sided, so a face met from behind is passed (research 281 s4.3) -- is held
 * beside it on the unpatched hull. The disc's own faces are `viewer/test/crossroadsArchUnderside.disc.test.ts`'s.
 */

const STONE = SOILS.findIndex((m) => m.name === 'STONE') + 2;
const [WALKWAY] = CROSSROADS_ARCH_WALKWAYS_OWNER as readonly [string, string];
const FLAT = 'worldmodel/b1_wc04';

function face(points: number[], path: string): WorldPoly {
  return { modelName: 'worldmodel', path, region: 0, ditype: 3, material: STONE, ptcount: 4, cameratype: 0, points: Float32Array.from(points) };
}
/** A level square at `y` facing UP (Newell's sign), x0..x1 by z0..z1: a floor walked on from above. */
const floorAt = (y: number, x0: number, x1: number, z0: number, z1: number, path: string): WorldPoly =>
  face([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], path);
/** A vertical wall across x at `x`: not a floor, never twinned. */
const wallAt = (x: number, path: string): WorldPoly => face([x, 0, 100, x, 0, -100, x, 100, -100, x, 100, 100], path);

/** The arch's walkway at 89.5 over (-1000..-500, -1000..-500); the flat's ceiling at 87.78 inside its box, one floor outside. */
const ARCH_DECK = 89.5, FLAT_CEILING = 87.78;
function hullAsRead(): { polys: WorldPoly[]; owners: CollisionOwner[] } {
  const box = CROSSROADS_SEAL_FLAT_CEILING_OWNER.box;
  const polys = [
    wallAt(0, 'worldmodel/before'),                                                     // 0: an owner before
    floorAt(ARCH_DECK, -1000, -500, -1000, -500, WALKWAY), wallAt(-600, WALKWAY),       // 1-2: the arch's healthy owner
    floorAt(FLAT_CEILING, box.minX + 1, box.maxX - 1, box.minZ + 1, box.maxZ - 1, FLAT), // 3: the passage's ceiling
    floorAt(120, 1000, 1100, 1000, 1100, FLAT),                                          // 4: the flat's roof, out of the box
    wallAt(500, 'worldmodel/after'),                                                    // 5: an owner after
  ];
  const owners: CollisionOwner[] = [
    { modelName: 'worldmodel', path: 'worldmodel/before', first: 0, count: 1 },
    { modelName: 'worldmodel', path: WALKWAY, first: 1, count: 2 },
    { modelName: 'worldmodel', path: FLAT, first: 3, count: 2 },
    { modelName: 'worldmodel', path: 'worldmodel/after', first: 5, count: 1 },
  ];
  return { polys, owners };
}
function gridOf(h: { polys: WorldPoly[]; owners: CollisionOwner[] }) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 500, cellsX: 8, cellsZ: 8, originX: -2000, originZ: -2000 };
  return buildGrid(params, [], [], h.polys, h.owners);
}
const isBounce = (e: GrenadeEvent): e is Extract<GrenadeEvent, { kind: 'bounce' }> => e.kind === 'bounce';
const isExplode = (e: GrenadeEvent): e is Extract<GrenadeEvent, { kind: 'explode' }> => e.kind === 'explode';
/** Flies `frames` game frames; every event. */
function fly(g: Grenade, cast: HullCast, frames: number): GrenadeEvent[] {
  const out: GrenadeEvent[] = [];
  for (let i = 0; i < frames && g.state === 'flight'; i++) out.push(...stepGrenade(g, GAME_FRAME_DT, cast));
  return out;
}

describe('CROSSROADS-ARCH-UNDERSIDE: labelled the owner\'s departure (OT.R236)', () => {
  it('names the departure, MISSION OT.R236, and the owners it twins', () => {
    expect(CROSSROADS_ARCH_UNDERSIDE_OWNER).toContain('OT.R236');
    expect([...CROSSROADS_ARCH_WALKWAYS_OWNER]).toEqual(['worldmodel/seal_demo_1/arch=arch/healthy', 'worldmodel/terrorist_demo_1/arch=arch/healthy']);
    expect(CROSSROADS_SEAL_FLAT_CEILING_OWNER.owner).toBe(FLAT);
  });
});

describe('CROSSROADS-ARCH-UNDERSIDE: the patch (synthetic hull)', () => {
  it('appends each named owner\'s upward faces\' downward twins at the end of its run; later owners move on', () => {
    const read = hullAsRead();
    const { polys, owners } = archUndersidePatch(read.polys, read.owners, 'MP72');
    expect(polys).toHaveLength(read.polys.length + 2);
    expect(owners.map((o) => [o.path, o.first, o.count, o.added])).toEqual([
      ['worldmodel/before', 0, 1, undefined], [WALKWAY, 1, 3, 1], [FLAT, 4, 3, 1], ['worldmodel/after', 7, 1, undefined],
    ]);
    // Each twin: the face before it with its points in reverse order, its normal down; the faces as read untouched.
    for (const [twin, of] of [[3, 1], [6, 3]] as const) {
      const n = read.polys[of]!.points.length / 3;
      const back = Array.from({ length: n }, (_, i) => Array.from(read.polys[of]!.points.subarray((n - 1 - i) * 3, (n - i) * 3))).flat();
      expect(Array.from(polys[twin]!.points)).toEqual(back);
      expect(polys[twin]!.path).toBe(read.polys[of]!.path);
      expect(polys[twin]!.material).toBe(read.polys[of]!.material);
      expect(polygonNormal(polys[twin]!.points)![1]).toBeLessThan(-0.99);
    }
    // The faces as read are the same objects, in their order, around the two twins (3 and 6).
    for (const [at, of] of [[0, 0], [1, 1], [2, 2], [4, 3], [5, 4], [7, 5]] as const) expect(polys[at], `patched ${at}`).toBe(read.polys[of]);
  });

  it('twins the SEAL flat\'s faces only within its box: its roof out of the box stays one-sided', () => {
    const read = hullAsRead();
    const { polys, owners } = archUndersidePatch(read.polys, read.owners, 'MP72');
    const flat = owners.find((o) => o.path === FLAT)!;
    const down = polys.slice(flat.first, flat.first + flat.count).filter((p) => polygonNormal(p.points)![1] < -0.99);
    expect(down).toHaveLength(1);
    expect(Array.from(down[0]!.points).filter((_, k) => k % 3 === 1).every((y) => Math.abs(y - FLAT_CEILING) < 1e-4)).toBe(true);
  });

  it('touches no other map: any other stem comes back as given, the same arrays; the stem is read in either case', () => {
    const read = hullAsRead();
    for (const stem of ['MP2', 'MP71', 'MP7', 'M72']) {
      const out = archUndersidePatch(read.polys, read.owners, stem);
      expect(out.polys, stem).toBe(read.polys);
      expect(out.owners, stem).toBe(read.owners);
    }
    expect(archUndersidePatch(read.polys, read.owners, 'mp72').polys).toHaveLength(read.polys.length + 2);
  });
});

describe('CROSSROADS-ARCH-UNDERSIDE: what crosses the walkway from below (synthetic hull)', () => {
  const read = hullAsRead();
  const plain = gridOf(read), solid = gridOf(archUndersidePatch(read.polys, read.owners, 'MP72'));
  const under: V3 = [-750, 60, -750], over: V3 = [-750, 105, -750];

  it('a thrown grenade flown up from under it: bounces off its underside; on the hull as read it passes up through (the original, one-sided)', () => {
    const up = (): Grenade => launchGrenade([...under], [0, 300, 0], MARK141);
    const met = fly(up(), gridCast(solid), 12).find(isBounce);
    expect(met, 'a bounce under the walkway').toBeDefined();
    expect(met!.point[1]).toBeCloseTo(ARCH_DECK, 3);
    expect(met!.normal[1]).toBeLessThan(0);
    expect(met!.owner).toBe(WALKWAY);
    const g = up();
    expect(fly(g, gridCast(plain), 12).some(isBounce), 'as read: no contact from below').toBe(false);
    expect(g.pos[1], 'as read: it went up through').toBeGreaterThan(ARCH_DECK);
  });

  it('an impact round (a launched round\'s or a rocket\'s flight, `impact` set) fired up from under it goes off at its underside; as read it passes', () => {
    const round: ThrowableRecord = { ...MARK141, impact: true, armingDistance: 0 };
    const at = fly(launchGrenade([...under], [0, 300, 0], round), gridCast(solid), 12).find(isExplode);
    expect(at, 'set off under the walkway').toBeDefined();
    expect(at!.point[1]).toBeCloseTo(ARCH_DECK, 3);
    const passed = fly(launchGrenade([...under], [0, 300, 0], round), gridCast(plain), 12).find(isExplode);
    expect(passed === undefined || Math.abs(passed.point[1] - ARCH_DECK) > 0.01, 'as read: not set off there').toBe(true);
  });

  it('the blast line and the round\'s line from under it meet it; as read they pass (the hull\'s one-sided test)', () => {
    expect(segmentHits(solid, under, over, () => true, undefined, 'blast').map((h) => h.owner.path)).toEqual([WALKWAY]);
    expect(segmentHits(plain, under, over, () => true, undefined, 'blast')).toHaveLength(0);
    expect(segmentHits(solid, under, over, () => true, undefined, true).map((h) => h.owner.path)).toEqual([WALKWAY]);
    expect(segmentHits(plain, under, over, () => true, undefined, true)).toHaveLength(0);
  });

  it('from above nothing changes: the blast line and the round\'s line meet the walkway once, as read', () => {
    expect(segmentHits(solid, over, under, () => true, undefined, 'blast')).toHaveLength(1);
    expect(segmentHits(plain, over, under, () => true, undefined, 'blast')).toHaveLength(1);
    expect(segmentHits(solid, over, under, () => true, undefined, true)).toHaveLength(1);
    expect(segmentHits(plain, over, under, () => true, undefined, true)).toHaveLength(1);
  });

  it('a two-sided sight line (the bots\' `segmentHit`, the eye\'s aim pick) met the walkway from below already, as read, and still does', () => {
    expect(segmentHit(plain, under, over)?.owner.path).toBe(WALKWAY);
    expect(segmentHit(solid, under, over)?.owner.path).toBe(WALKWAY);
    expect(segmentHit(solid, under, over)!.point[1]).toBeCloseTo(segmentHit(plain, under, over)!.point[1], 6);
  });
});
