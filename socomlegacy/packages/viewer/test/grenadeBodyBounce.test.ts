import { describe, expect, it } from 'vitest';
import { buildGrid, M67, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { GrenadeThrower } from '../src/grenade';
import { rayBodyFace, type BoneBox, type HitBody } from '../src/net/hitVolumes';
import type { PlaySnapshot } from '../src/walk';

/**
 * FIX A of LATER 1619 (research 458 s1 row 10, s3): a hand grenade in flight meets the bodies it passes, and bounces off them.
 *
 * The original (r0004): the flight's query tests SEALs (the DiIntersect ctor D4:L201043, the character bit
 * D4:L195737-195738); the thrower is passed over (the owner chain against the projectile's `+0x24`); a hit on a PERSON
 * (PENETRATION 0.97, kept) sends a category-'y' round to HandleBounce (`FUN_003eb0e0`), which reflects it with PERSON's
 * ELASTICITY_COEFF and undoes the damping under 5 u/s (D4:L345466-345479), so it never rests on a body; OnWeaponHit
 * (`FUN_005b2360` D4:L506112-506115) deals an undetonated hand grenade no damage. Capture GRENADE-RANGE-r0004 (hub
 * 932b9b73): a grenade dropped on a head strikes the body ~17.6 u over the feet, turns, slows and rests on the ground
 * beside it. The port's page flight cast the hull alone (`gridCast`), so the drawn grenade passed through every body.
 *
 * The reflection is about the struck box's ENTERING face, not the ray's reverse: the capture's first contact
 * (v (-6.43,-18.62,-130.7) -> (-27.89,-9.30,-5.25)) is no mirror of -dir. `rayBodyFace` gives that face's world normal.
 */

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const box = (b: number[], w: ArrayLike<number> = IDENTITY, part = 1): BoneBox => ({ part, bone: 0, box: Float32Array.from(b), w });
const body = (feet: number[], yaw: number, boxes: BoneBox[]): HitBody => ({ feet, yaw, boxes, caps: null });
const near = (a: readonly number[], b: readonly number[]): void => { for (let i = 0; i < 3; i++) expect(a[i]!).toBeCloseTo(b[i]!, 9); };

describe('FIX A (LATER 1619): `rayBodyFace` -- the nearest record and the world normal of the face it enters', () => {
  const trunk = body([100, 0, 50], 0, [box([-8, 0, -8, 8, 70, 8])]);

  it('a ray falling slantwise onto the top meets the top face: the normal is up, not the ray reversed', () => {
    const d = [Math.SQRT1_2, -Math.SQRT1_2, 0];
    const hit = rayBodyFace([95, 80, 50], d, 100, trunk)!;
    expect(hit).not.toBeNull();
    expect(hit.t).toBeCloseTo(10 * Math.SQRT2, 9);
    near(hit.normal, [0, 1, 0]);
  });

  it('a level ray into the side meets the side face', () => {
    const hit = rayBodyFace([50, 40, 52], [1, 0, 0], 100, trunk)!;
    expect(hit.t).toBeCloseTo(42, 9);
    near(hit.normal, [-1, 0, 0]);
  });

  it('the body\'s yaw turns the face: yaw 90, a ray along world +x enters the body frame\'s -z face, world -x', () => {
    const turned = body([100, 0, 50], 90, [box([-4, 0, -8, 4, 70, 8])]);
    const hit = rayBodyFace([50, 40, 50], [1, 0, 0], 100, turned)!;
    expect(hit.t).toBeCloseTo(42, 9);      // the body frame's z extent 8 lies along world x after the turn
    near(hit.normal, [-1, 0, 0]);
    const slant = rayBodyFace([100, 40, 0], [0, 0, 1], 100, turned)!;
    expect(slant.t).toBeCloseTo(46, 9);    // its x extent 4 along world z
    near(slant.normal, [0, 0, -1]);
  });

  it('a bone turned 45 degrees about y in the body frame: the face normal turns with it (unit length)', () => {
    const c = Math.SQRT1_2;
    // columns: x' = (c, 0, -c) ... a turn about y; translation (0, 0, 0)
    const w = [c, 0, -c, 0, 0, 1, 0, 0, c, 0, c, 0, 0, 0, 0, 1];
    const b = body([0, 0, 0], 0, [box([-5, 0, -5, 5, 70, 5], w)]);
    const hit = rayBodyFace([-50, 30, 1], [1, 0, 0], 100, b)!;   // off the corner's edge (z 0), into one face
    expect(hit).not.toBeNull();
    expect(Math.hypot(...hit.normal)).toBeCloseTo(1, 9);
    expect(hit.normal[1]).toBeCloseTo(0, 9);
    expect(hit.normal[0]).toBeCloseTo(-c, 9);   // a corner faces the ray: the face struck leans 45 degrees off -dir
    expect(Math.abs(hit.normal[2])).toBeCloseTo(c, 9);
  });

  it('a miss is null; the nearest of two boxes is taken', () => {
    expect(rayBodyFace([50, 40, 80], [1, 0, 0], 100, trunk)).toBeNull();
    const two = body([100, 0, 50], 0, [box([4, 0, -2, 6, 70, 2], IDENTITY, 2), box([-8, 0, -8, -6, 70, 8], IDENTITY, 3)]);
    const hit = rayBodyFace([50, 40, 50], [1, 0, 0], 100, two)!;
    expect(hit.part).toBe(3);
    expect(hit.t).toBeCloseTo(42, 9);
  });
});

const snap = (): PlaySnapshot => ({
  feet: [100, 50, 600], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand',
  landing: null, jumps: 0,
} as PlaySnapshot);
const floor = (): Grid => {
  const f: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/f', region: 0, ditype: 3, material: 7, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-2000, 50, 2000, 2000, 50, 2000, 2000, 50, -2000, -2000, 50, -2000]),
  };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 500, cellsX: 8, cellsZ: 8, originX: -2000, originZ: -2000 };
  return buildGrid(params, [], [], [f], [{ modelName: 'worldmodel', path: 'worldmodel/f0', first: 0, count: 1 }]);
};
const run = (u: { update(dt: number): void }, seconds: number): void => { for (let t = 0; t < seconds - 1e-9; t += 1 / 60) u.update(1 / 60); };

/** A standing body at (300, 50, 200): one box 16 wide, 70 tall (the test's own shape, not a SEAL's). */
const standing = (): HitBody => body([300, 50, 200], 0, [box([-8, 0, -8, 8, 70, 8])]);

function thrower(bodies?: () => readonly { id: number | null; own?: boolean; body: HitBody }[]): { g: GrenadeThrower; bounces: string[]; blasts: number[][] } {
  const grid = floor(), bounces: string[] = [], blasts: number[][] = [];
  const g = new GrenadeThrower({ grid: () => grid, snapshot: snap, view: () => 'third', handPoint: () => [102, 62, 592], ...(bodies ? { bodies } : {}) });
  g.on('bounce', (e) => bounces.push(e.material));
  g.on('explode', (e) => blasts.push([...e.pos]));
  return { g, bounces, blasts };
}

describe('FIX A (LATER 1619): the page\'s flight of another player\'s hand grenade meets the bodies (`GrenadeSource.bodies`)', () => {
  // Player 7 throws an M67 level at the chest of the body standing at x 300 (its near face x 292).
  const throwAtChest = (g: GrenadeThrower): void => g.launchRemote('M67', [240, 90, 200], [150, 0, 0], 7);

  it('a body in its path: the grenade bounces off it as PERSON and comes to rest on the ground before it, not past it', () => {
    const { g, bounces, blasts } = thrower(() => [{ id: 3, body: standing() }]);
    throwAtChest(g);
    run(g, 6);
    expect(bounces[0]).toBe('PERSON');
    expect(blasts).toHaveLength(1);
    expect(blasts[0]![0]!).toBeLessThan(292);
  });

  it('the thrower\'s own body is passed over (the owner chain, `+0x24`): it flies through and lands past it', () => {
    const { g, bounces, blasts } = thrower(() => [{ id: 7, body: standing() }]);
    throwAtChest(g);
    run(g, 6);
    expect(bounces).not.toContain('PERSON');
    expect(blasts[0]![0]!).toBeGreaterThan(308);
  });

  it("the fold of FIX A's room review, F1: a launched bouncing round (a smoke round, id 0xac, not class 'y') keeps the hull", () => {
    const { g, bounces, blasts } = thrower(() => [{ id: 3, body: standing() }]);
    g.setRounds([{ ...M67, id: 0xac, name: 'TEST SMOKE ROUND' }]);
    g.launchRemote('TEST SMOKE ROUND', [240, 90, 200], [150, 0, 0], 7);
    run(g, 6);
    expect(bounces).not.toContain('PERSON');      // its body contact unread: through, as the room's `handThrown` leaves it
    expect(blasts[0]![0]!).toBeGreaterThan(308);
  });

  it('no body provider: the hull alone, as before (the grenade lands past where a body would stand)', () => {
    const { g, bounces, blasts } = thrower();
    throwAtChest(g);
    run(g, 6);
    expect(bounces).not.toContain('PERSON');
    expect(blasts[0]![0]!).toBeGreaterThan(308);
  });

  it("the review of FIX A, F2: a late joiner's copy of another's grenade in flight (a hydrate) passes over its thrower too", () => {
    const { g, bounces, blasts } = thrower(() => [{ id: 7, body: standing() }]);
    g.launchRemote('M67', [240, 90, 200], [150, 0, 0], 7, { pid: 11, state: 'flight', age: 0.2, fuse: 3, removal: 3.1 });
    run(g, 6);
    expect(bounces).not.toContain('PERSON');
    expect(blasts[0]![0]!).toBeGreaterThan(308);
  });

  it("the review of FIX A, F3 (the skip rule only; the page's own id is `matchThrow`'s): a remote throw by the page's own id passes over its own SEAL", () => {
    const { g, bounces, blasts } = thrower(() => [{ id: 7, own: true, body: standing() }]);
    throwAtChest(g);
    run(g, 6);
    expect(bounces).not.toContain('PERSON');
    expect(blasts[0]![0]!).toBeGreaterThan(308);
  });

  it("the review of FIX A, finding 2: the page's own throw passes over the body marked `own` and bounces off another's in its path", () => {
    // The page's own throw from the hand at (102, 62, 592) heads -z and, unhindered, goes off near z 492; a body 40 u ahead.
    const ahead = (): HitBody => body([100, 50, 560], 0, [box([-8, 0, -8, 8, 70, 8])]);
    const own = (bodies: () => readonly { id: number | null; own?: boolean; body: HitBody }[]): { bounces: string[]; blasts: number[][] } => {
      const t = thrower(bodies);
      t.g.select('M67'); run(t.g, 0.5);
      t.g.pull(); run(t.g, 20 / 60); t.g.release();
      run(t.g, 7);
      return t;
    };
    const passed = own(() => [{ id: 4, own: true, body: ahead() }]);
    expect(passed.bounces).not.toContain('PERSON');
    expect(passed.blasts[0]![2]!).toBeLessThan(552);
    const met = own(() => [{ id: 3, body: ahead() }]);
    expect(met.bounces[0]).toBe('PERSON');
    expect(met.blasts[0]![2]!).toBeGreaterThan(568);
  });

  it('dropped onto a head it never rests on the body: it ends on the ground beside it (capture GRENADE-RANGE-r0004)', () => {
    const { g, bounces, blasts } = thrower(() => [{ id: 3, body: standing() }]);
    g.launchRemote('M67', [296, 160, 200], [-5, -20, 0], 7);
    run(g, 6);
    expect(bounces[0]).toBe('PERSON');
    // It leaves the body: its last contact is the ground's, and it goes off outside the body's footprint (the fuse can
    // run out while it still hops on the floor, so not at rest).
    expect(bounces[bounces.length - 1]).not.toBe('PERSON');
    const at = blasts[0]!;
    expect(Math.abs(at[0]! - 300) > 8 || Math.abs(at[2]! - 200) > 8).toBe(true);
  });
});
