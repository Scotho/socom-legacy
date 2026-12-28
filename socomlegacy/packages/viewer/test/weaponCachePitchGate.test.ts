import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker, type TickDriver, type WalkInput } from '../src/mover';
import { toWorldAxes, weaponPointsBody } from '../src/weaponPoints';
import { WEAPON_CACHE_REFUSED_POSE_PLACEHOLDER, type WeaponCacheState } from '../src/weaponCache';

/**
 * LATER 1578 (research 391 section 14.9; simulation track, guarded: movement; reading, pending review): THE AIM TWIST'S
 * PERMISSION, through the real tick. r0004's Tick_0 `r0004:0x0057f580` runs PitchAnim only when the frame's weight is
 * over 0 AND CanPitch `r0004:0x0058d060` answers (D4:L479716-479718). CanPitch (D4:L486109-486138; r0001
 * `FUN_00587a30`, D:L445447-445476, the same tests) answers false for the stance word `+0x174` 8, 9, 10, 5 or 4, or the
 * stack top's posture byte `+0x2b` 8, 5 or 4; else the flag byte `+0x4a` bit 3 of the motion of the LAST node of the
 * top's list -- the bit the `motion.rdr` loader clears on `NoPitchtwist` (research 201 s26). On a refused frame nothing
 * of PitchAnim runs: no write to `+0x1464`, the frame's cache (UpdateAimParams, D4:L456595) is the UNTWISTED pose's, and
 * PrePostTick saves the camera's `+0x1464` into `+0x1494` (D4:L456589-456591).
 *
 * The world is synthetic (no disc): a flat floor and a vertical wall taller than the look, the body square to it with the
 * plain M4A1 up. Every expected point is the walker's own UNTWISTED pose (`weaponPointsBody` at its posture, weight and
 * still gait, turned by its yaw), computed here, never taken from the module under test. C112 fold #3: that is the
 * port's STAND-IN for a refused frame's pose (`WEAPON_CACHE_REFUSED_POSE_PLACEHOLDER`, 'still-table'), not the original's
 * -- which samples the clip's posed weapon nodes (`r0004:0x005e6c20`, D4:L536056-536073) -- so the reaches below are the
 * stand-in's during a placing or a get-up, not the original's. The crouch gate's reach is 1.2 x
 * the cached firepoint's level length (`CROUCH_GATE_CACHE_READING`, D4:L457701-457707): 15.98 u for the plain M4A1's
 * untwisted standing pose, 13.80 twisted at a wall 15 u ahead (the wall rule's `wall-kept`, the rifle turned down toward
 * the wall point).
 */
const STILL: WalkInput = { forward: 0, right: 0, boost: false };

function floor(): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200]),
  };
}
/** A vertical face on the plane x = `x`, its front toward -x, 60 u tall: over the look's line at every pitch here. */
function wallX(x: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/wall', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x, 0, -150, x, 0, 150, x, 60, 150, x, 60, -150]),
  };
}
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
const WALL_X = 50;
const POLYS = [floor(), wallX(WALL_X)];
const OWNERS: CollisionOwner[] = POLYS.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
const M4A1 = 'm4Acarbine';
const FACING_WALL = -90;                                           // the facing (-sin, 0, -cos): +x, square to the wall

/** A SEAL `d` in front of the wall, square to it, the rifle up and settled (the raise in, the twist at its rest). */
function raisedBody(d: number): Walker {
  const w = new Walker(buildGrid(PARAMS, [], [], POLYS, OWNERS));
  expect(w.place(WALL_X - d, 2, 0)).toBe(true);
  w.state.yaw = FACING_WALL;
  w.heldModels = { rifle: M4A1, pistol: 'a_mark23' };
  w.raised = true;
  frames(w, 30);
  expect(w.footPlant.raiseWeight()).toBe(1);
  return w;
}
/** Runs one whole game frame: ticks until the next tick would start one. */
function frame(w: Walker, input: WalkInput = STILL): void {
  do w.tick(input); while (!w.startsGameFrame());
}
function frames(w: Walker, n: number, input: WalkInput = STILL): void {
  for (let i = 0; i < n; i++) frame(w, input);
}
const level = (v: readonly number[]): number => Math.hypot(v[0]!, v[2]!);
const far = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

/** The walker's own untwisted firepoint and aimpoint for its pose now (still, the rifle hand, the weight 1). */
function untwisted(w: Walker): { aim: readonly number[]; fire: readonly number[] } {
  const p = weaponPointsBody('rifle', w.posture, 1, M4A1, { stick: 0, phase: null })!;
  return { aim: toWorldAxes(w.state.yaw, p.aim!), fire: toWorldAxes(w.state.yaw, p.fire!) };
}

/**
 * The frames a refused state holds, each checked as the source has it: the cache's points the untwisted pose's, and
 * `+0x1494` the camera's `+0x1464` of the frame before (no write). `still` is asked at each frame's END, where the cache
 * is taken: the frame a clip comes off in ends with the next top, and is not one of them. Returns the states, oldest first.
 */
function refusedFrames(w: Walker, n: number, still: () => boolean = () => true): WeaponCacheState[] {
  const out: WeaponCacheState[] = [];
  let prev = structuredClone(w.weaponCacheState()!);
  for (let k = 0; k < n; k++) {
    frame(w);
    if (!still()) break;
    const c = w.weaponCacheState()!;
    const u = untwisted(w);
    expect(far(c.fire, u.fire), `frame ${k}: the firepoint untwisted`).toBeLessThan(1e-9);
    expect(far(c.aim, u.aim), `frame ${k}: the aimpoint untwisted`).toBeLessThan(1e-9);
    expect(far(c.last, prev.target), `frame ${k}: +0x1494 the camera's +0x1464, not a write`).toBeLessThan(1e-9);
    expect(c.rule, `frame ${k}`).toBe('cannot-pitch');
    out.push(structuredClone(c));
    prev = structuredClone(c);
  }
  return out;
}

describe('the control: a state CanPitch allows twists as before (the looped idle on top, its last node seal_stand)', () => {
  it('15 u from the wall, the rifle up and still: twisted down at the wall (wall-kept), the crouch gate reads 13.80 and lets a crouch through', () => {
    const w = raisedBody(15);
    const c = w.weaponCacheState()!;
    expect(c.rule).toBe('wall-kept');
    expect(level(c.fire) * 1.2).toBeCloseTo(13.80, 2);
    expect(far(c.fire, untwisted(w).fire)).toBeGreaterThan(1);    // the twist moved it
    expect(w.crouchRefused()).toBe(false);
    w.changeStance('crouch');
    frames(w, 3);
    expect(w.stance).toBe('crouch');
  });
});

describe('CanPitch refuses: the frame\'s cache is the untwisted pose, +0x1494 keeps the camera\'s point, and the next crouch reads that reach', () => {
  it('a clip flagged NoPitchtwist on top (the standing claymore placing, seal_place_claymore): untwisted on every frame it holds, and the crouch gate after it reads 15.98 -- refused 15 u out', () => {
    expect(WEAPON_CACHE_REFUSED_POSE_PLACEHOLDER, 'the still row stands in for the clip\'s posed nodes').toBe('still-table');
    const w = raisedBody(15);
    expect(w.hold('seal_place_claymore')).toBe(true);
    refusedFrames(w, 30);
    // A crouch decision now reads this frame's cache: the untwisted reach, the wall inside it.
    expect(w.effectiveAction().body?.source).toBe('hold');
    expect(level(w.weaponCacheState()!.fire) * 1.2).toBeCloseTo(15.98, 2);
    expect(w.crouchRefused()).toBe(true);
    const held = refusedFrames(w, 400, () => w.effectiveAction().body?.source === 'hold');
    expect(30 + held.length).toBeGreaterThan(70);                  // 2.7 s of clip at 30 game frames a second
  });

  it('a crouch pressed under the placing is kept (the clip owns the body) and taken only once a frame has twisted again: one game frame after the hold comes off', () => {
    const w = raisedBody(15);
    expect(w.hold('seal_place_claymore')).toBe(true);
    frames(w, 10);
    w.changeStance('crouch');
    let k = 0;
    while (w.effectiveAction().body?.source === 'hold' && k++ < 400) frame(w);
    // The frame the hold came off on read the placing's cache, untwisted (15.98): refused, the request kept; that frame's
    // end twisted again (the idle on top, 13.80), so the next frame takes it.
    expect(w.stance).toBe('stand');
    expect(w.effectiveAction().pendingStance).toBe('crouch');
    expect(w.weaponCacheState()!.rule).toBe('wall-kept');
    frame(w);
    expect(w.stance).toBe('crouch');
  });

  it('the remembered target is not replaced: at 10 u (the wall rule writes +0x1494 every allowed frame) a refused frame keeps the camera\'s point, and the first frame after it re-runs the wall rule from there', () => {
    const w = raisedBody(10);
    const before = w.weaponCacheState()!;
    expect(before.rule).toBe('wall-last');                         // the control: the rule writes last frame's point
    expect(far(before.last, before.target)).toBeGreaterThan(1);    // its write is not the camera's
    expect(w.hold('seal_place_claymore')).toBe(true);
    const held = refusedFrames(w, 400, () => w.effectiveAction().body?.source === 'hold');   // each: last := the camera's
    expect(held.length).toBeGreaterThan(70);
    // The frame the hold came off in ended allowed: stage 2 took T := +0x1494 -- the camera's point on the wall, inside
    // the reach, not the straight-ahead point a write would have left -- so stage 3 ran (D4:L506388-506412).
    expect(w.effectiveAction().body).toBeNull();
    expect(w.weaponCacheState()!.rule).toBe('wall-ahead');
    const rules: string[] = [];
    for (let i = 0; i < 10; i++) { frame(w); rules.push(w.weaponCacheState()!.rule); }
    expect(rules[rules.length - 1]).toBe('wall-last');             // and it settles back to the control's rule
  });

  it('getting up (crouch -> stand, seal_stand2crouch played backwards, NoPitchtwist): the cache stays untwisted while it plays, and a crouch asked as it ends is refused 15 u out', () => {
    const w = raisedBody(30);
    w.changeStance('crouch');
    frames(w, 60);
    expect(w.stance).toBe('crouch');
    w.state.x = WALL_X - 15;
    frames(w, 20);
    w.changeStance('stand');
    frame(w);
    expect(w.effectiveAction().body?.name).toBe('standToCrouch');
    refusedFrames(w, 200, () => w.effectiveAction().body?.name === 'standToCrouch');
    expect(w.stance).toBe('stand');
    expect(w.crouchRefused()).toBe(true);                          // 15.98 untwisted, where the twisted 13.80 would grant it
  });

  it('the stance word 5, a ladder move (NOFIRE_STATE_READING\'s ladder kinds), with nothing flagged on top: refused by the word alone', () => {
    const w = raisedBody(15);
    let kind = 'ladder';
    const ladder: TickDriver & { state(): { kind: string; clip: string | null } } = {
      tick: () => false, state: () => ({ kind, clip: null }),
    };
    w.driver = ladder;
    refusedFrames(w, 6);
    kind = 'none';
    frame(w);
    expect(w.weaponCacheState()!.rule).not.toBe('cannot-pitch');  // the control: off the move, the idle twists again
  });

  it('the stance word 4, a hang move (NOFIRE_STATE_READING\'s hang kinds): refused by the word alone', () => {
    const w = raisedBody(15);
    w.driver = { tick: () => false, state: () => ({ kind: 'hang', clip: null }) } as TickDriver;
    refusedFrames(w, 6);
  });

  it('the stance word 8, a dead body: refused', () => {
    const w = raisedBody(15);
    w.dead = true;
    refusedFrames(w, 6);
  });
});
