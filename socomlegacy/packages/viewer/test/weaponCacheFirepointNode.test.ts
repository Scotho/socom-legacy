// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { CROUCH_GATE_CACHE_READING, Walker, WALL_HEAD_LINE_OWNER, WEAPON_LINE_PUSH_READING, type WalkInput } from '../src/mover';
import { modelPointsOf } from '../src/weaponPoints';

/**
 * LATER 1578 (research 391 section 11.14, "The current firepoint node"; simulation track, guarded: movement; reading,
 * pending review): THE CACHED POINTS AND THE MOUNT'S NODES ARE TWO THINGS. The original keeps the firepoint NODE of the
 * picked mount at `+0x14bc` (`m_curr_firept`; the aimpoint's at `+0x14ac`), looked up afresh at every mount switch
 * (r0001 `FUN_005a60d0` D:L461842-461845, `FUN_005a64c0` D:L462012-462015, `FUN_005a6b70` D:L462087-462090, and
 * D:L462128-462131), and the cached POINTS `+0x14a0` / `+0x14b0` it writes once a frame only THROUGH those nodes
 * (r0001 `FUN_005df450` D:L493880-493889, whose writer `FUN_005df930` writes nothing for a null node, D:L494057-494058;
 * r0004 `FUN_005e6c20` D4:L536063-536072, `FUN_005e7100` D4:L536240-536241). So with a mount whose model has no
 * firepoint node -- the RPG-7, whose model spells it `firepont` (`../src/weaponLine` `WEAPON_LINE_NO_FIREPOINT`; the
 * points table's `fire: null`) -- the cached firepoint is the LAST one written, the previous weapon's, and stays so.
 * Its readers part on it:
 * - the head line tests the NODE first and runs along the travel with none (r0001 `FUN_0054aa30` D:L415441-415456),
 *   whatever the cached point holds;
 * - the weapon line's two pushes answer nothing without both nodes (r0004 D4:L454365-454367, D4:L454489-454491);
 * - the crouch gate reads the cached point with NO node test (r0001 `FUN_00552ec0` D:L418958-418963; r0004
 *   D4:L457701-457707), so it waits on the previous weapon's reach.
 * Each case below stages the mount change between two of the cache's samples (the walker's frame end), on a synthetic
 * wall, the walker's own seams opened where a switch ships off. No disc, no clips: a unit test on the walker's segments
 * and its stance gate.
 */
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };

function floor(minX: number, minZ: number, maxX: number, maxZ: number, y: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([minX, y, minZ, maxX, y, minZ, maxX, y, maxZ, minX, y, maxZ]),
  };
}
/** A vertical face on the plane x = `x`, its front toward -x. */
function wallX(x: number, z0: number, z1: number, y0: number, y1: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/wall', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x, y0, z0, x, y0, z1, x, y1, z1, x, y1, z0]),
  };
}
const ownersOf = (polys: WorldPoly[]): CollisionOwner[] => polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
const world = (polys: WorldPoly[]): Grid => buildGrid(PARAMS, [], [], polys, ownersOf(polys));
const WALL_X = 50;
const TALL = [floor(-200, -200, 200, 200, 0), wallX(WALL_X, -150, 150, 0, 60)];
const M4A1_SD = 'm4Acarbine_sd', RPG7 = 'RPG7';
const FACING_WALL = -90;                                           // the facing (-sin, 0, -cos) is +x
const Fx = 1, Fz = 0;

type Seg = { a: [number, number, number]; b: [number, number, number]; line: 0 | 1 | 2 };
/** The walker's private `bodySegments` through a cast (no behaviour depends on the cast), as `proneStrafeRecords.test.ts`. */
const segmentsOf = (w: Walker, d: [number, number, number]): Seg[] =>
  (w as unknown as { bodySegments(d: readonly [number, number, number]): Seg[] }).bodySegments(d);
/** The head segment's reach along the facing for a still body (the travel arm's is the centre's short reach). */
const headReach = (w: Walker): number => {
  const h = segmentsOf(w, [0, 0, 0]).find((s) => s.line === 1);
  if (!h) throw new Error('no head segment');
  return (h.b[0] - h.a[0]) * Fx + (h.b[2] - h.a[2]) * Fz;
};
/** The cached firepoint's forward part, and the raise arm's reach on it (`HEAD_LINE_RAISED_ARM_READING.gain`). */
const cachedForward = (w: Walker): number => { const c = w.weaponCacheState()!; return c.fire[0] * Fx + c.fire[2] * Fz; };

/** Whole game frames: ticks until the next tick would start one. */
function frames(w: Walker, n: number, input: WalkInput = STILL): void {
  for (let i = 0; i < n; i++) { do w.tick(input); while (!w.startsGameFrame()); }
}
/** A SEAL `d` in front of the wall, square to it, the M4A1 SD raised fully and cached; the RPG-7 on its back, its mount off. */
function raisedAt(d: number): { w: Walker; mount: (launcher: boolean) => void } {
  const w = new Walker(world(TALL));
  expect(w.place(WALL_X - d, 2, 0)).toBe(true);
  w.state.yaw = FACING_WALL;
  w.heldModels = { rifle: M4A1_SD, pistol: 'a_mark23', launcher: RPG7 };
  let launcher = false;
  w.launcherMountOn = () => launcher;                              // as the page (`walk.ts`) and the room (`room.ts`) give it
  w.raised = true;
  frames(w, 12);
  expect(w.footPlant.raiseWeight()).toBe(1);
  expect(w.weaponCacheState()).not.toBeNull();
  return { w, mount: (on) => { launcher = on; } };
}

describe('the RPG-7 has no firepoint node (the points table, as the weapon line has it)', () => {
  it('its aimpoint is named, its firepoint is not; the M4A1 SD names both', () => {
    expect(modelPointsOf(RPG7)?.aim).not.toBeNull();
    expect(modelPointsOf(RPG7)?.fire).toBeNull();
    expect(modelPointsOf(M4A1_SD)?.fire).not.toBeNull();
  });
});

describe('the head line\'s raise arm tests the mount\'s firepoint NODE, not the cached point (FUN_0054aa30 D:L415441-415456)', () => {
  it('the RPG-7 taken up between two cache samples: the head line runs along the travel at once, not on the rifle\'s cached firepoint', () => {
    const { w, mount } = raisedAt(30);
    w.headLineHold = 'raised';
    const rifle = cachedForward(w);
    expect(headReach(w)).toBeCloseTo(1.1 * rifle, 6);                 // the raise arm on the rifle's cached point
    const travel = (() => { const t = new Walker(world(TALL)); t.place(WALL_X - 30, 2, 0); t.state.yaw = FACING_WALL; t.headLineHold = 'raised'; return headReach(t); })();
    expect(travel).toBeLessThan(6);                                   // a rifle-down body's: the travel arm's short reach
    mount(true);                                                      // the mount switch: +0x14bc looked up afresh, null
    expect(headReach(w), 'the frame of the switch').toBeCloseTo(travel, 6);
    frames(w, 1);
    expect(headReach(w), 'the frame after').toBeCloseTo(travel, 6);
    frames(w, 10);
    expect(headReach(w), 'ten frames on, the launcher still up').toBeCloseTo(travel, 6);
  });

  it('a mount change between two mounts that HAVE the node (the rifle to the pistol): the cached point is read until the frame end writes the new one, as the original reads +0x14b0 (D:L415168-415170)', () => {
    const { w } = raisedAt(30);
    w.headLineHold = 'raised';
    const rifle = cachedForward(w);
    w.hand = 1;                                                       // the pistol the mount: its node is there
    expect(headReach(w)).toBeCloseTo(1.1 * rifle, 6);
    frames(w, 1);
    expect(cachedForward(w)).not.toBeCloseTo(rifle, 3);               // the pistol's own point, written at the frame end
    expect(headReach(w)).toBeCloseTo(1.1 * cachedForward(w), 6);
  });

  it('the rifle back after the RPG-7 (the node there again, between two samples): the head line reads the KEPT point -- the rifle\'s last -- until the frame end, which starts the cache afresh', () => {
    const { w, mount } = raisedAt(30);
    w.headLineHold = 'raised';
    const kept = [...w.weaponCacheState()!.fire];
    mount(true);
    frames(w, 6);
    mount(false);
    expect(headReach(w)).toBeCloseTo(1.1 * (kept[0]! * Fx + kept[2]! * Fz), 6);
    frames(w, 1);
    expect(w.weaponCacheState()!.rule).toBe('seed');
  });
});

describe('the weapon line\'s push answers nothing without both nodes (r0004 D4:L454365-454367, D4:L454489-454491)', () => {
  it('the RPG-7 taken up between two cache samples, 9 u from the wall with the push\'s seam open: no push that frame or after', () => {
    expect(WEAPON_LINE_PUSH_READING).toBe('held');                    // ships off: this is its seam
    const control = raisedAt(9).w;
    control.wallPushHold = 'applied';
    frames(control, 1);
    expect(control.weaponLinePushFrame(), 'the rifle\'s own frame pushes').not.toBeNull();
    const { w, mount } = raisedAt(9);
    w.wallPushHold = 'applied';
    mount(true);
    frames(w, 1);
    expect(w.weaponLinePushFrame(), 'the frame of the switch').toBeNull();
    frames(w, 5);
    expect(w.weaponLinePushFrame(), 'five frames on').toBeNull();
  });
});

describe('the crouch gate (ON as it ships) reads the cached point with no node test (FUN_00552ec0 D:L418958-418963; D4:L457701-457707)', () => {
  /** 15 u out: inside the rifle-up reach (1.2 x the cached level length: 16.46 for the M4A1 SD here), outside the rifle-down 1.2 x 10.84. */
  const D = 15;
  it('as it ships: the switch is ON and the head line is \'cast\'', () => {
    expect(CROUCH_GATE_CACHE_READING).toBe('cached');
    expect(WALL_HEAD_LINE_OWNER).toBe('cast');
  });

  it('control: with the rifle up 15 u out the crouch is refused; with it fully down it is taken', () => {
    const { w } = raisedAt(D);
    expect(1.2 * Math.hypot(w.weaponCacheState()!.fire[0], w.weaponCacheState()!.fire[2])).toBeGreaterThan(D + 1);
    expect(w.stanceRefused('stand', 'crouch')).toBe(true);
    w.raised = false;
    frames(w, 40);
    expect(w.footPlant.raiseWeight()).toBe(0);
    expect(w.stanceRefused('stand', 'crouch')).toBe(false);
  });

  it('the RPG-7 taken up between two samples, the raise still on: the crouch waits on the RIFLE\'s cached reach in the frame of the switch AND after -- the original writes no point through a null node, so its gate keeps the last', () => {
    const { w, mount } = raisedAt(D);
    const reach = 1.2 * Math.hypot(w.weaponCacheState()!.fire[0], w.weaponCacheState()!.fire[2]);
    mount(true);
    expect(w.stanceRefused('stand', 'crouch'), 'the frame of the switch').toBe(true);
    frames(w, 1);
    expect(w.footPlant.raiseWeight()).toBeGreaterThan(0);
    expect(w.stanceRefused('stand', 'crouch'), 'the frame after: the kept point').toBe(true);
    frames(w, 30);
    expect(w.stanceRefused('stand', 'crouch'), 'thirty frames on').toBe(true);
    expect(1.2 * Math.hypot(w.weaponCacheState()!.fire[0], w.weaponCacheState()!.fire[2])).toBeCloseTo(reach, 9);
  });

  it('the raise let down with the RPG-7 up: the port keeps no cache with the rifle fully down (WEAPON_CACHE_READING) and the gate reads the rifle-down reach -- as before', () => {
    const { w, mount } = raisedAt(D);
    mount(true);
    frames(w, 2);
    w.raised = false;
    frames(w, 40);
    expect(w.footPlant.raiseWeight()).toBe(0);
    expect(w.weaponCacheState()).toBeNull();
    expect(w.stanceRefused('stand', 'crouch')).toBe(false);
  });
});
