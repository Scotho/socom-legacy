import { describe, expect, it } from 'vitest';
import { PROBE_LIFT, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { fixture } from '../../archive/test/fixtures';
import { ACTION_CLIPS, ACTION_SECONDS, Walker, type ActionEnd } from '../src/mover';
import { SEAL_ANIMS } from '../src/locomotion';
import { simClipsFromBytes } from '../src/simMap';
import { groundGrid, packGround, TICK } from '../src/walk';

/**
 * JUMP-POP (an unpublished note; `Walker.flinchPopsJump`): what the flinch's pop to the base (`FUN_005a2690`
 * D:L460018 -> `FUN_0058a4d0` D:L446754-446781) takes off the mover, and what it leaves. A flat floor; no disc.
 */
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-400, 0, 400, 400, 0, 400, 400, 0, -400, -400, 0, -400]),
};
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 4, cellsZ: 4, originX: -400, originZ: -400 };
const OWNERS: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
const REST = { forward: 0, right: 0, boost: false }, AHEAD = { ...REST, forward: 1 };
function walker(): Walker {
  const w = new Walker(groundGrid(packGround(PARAMS, [FLOOR], OWNERS)));
  w.place(0, PROBE_LIFT, 0);
  for (let i = 0; i < 5; i++) w.tick(REST, TICK);
  return w;
}

describe('Walker.flinchPopsJump: the standing jump off, nothing else', () => {
  it('ends the jump for the flinch: feet, landing and velocity as they were, and no jump lock -- a new jump at once', () => {
    const w = walker(), ends: ActionEnd[] = [];
    w.onActionEnd((e) => ends.push(e));
    expect(w.jump()).toBe(true);
    for (let i = 0; i < 7; i++) w.tick(REST, TICK);
    const state = { ...w.state }, landing = w.landing;
    expect(w.flinchPopsJump()).toBe(true);
    expect(w.action).toBeNull();
    expect({ ...w.state }).toEqual(state);
    expect(w.landing).toBe(landing);
    expect(ends.map((e) => [e.body?.name, e.reason])).toEqual([['jump', 'flinch']]);
    expect(w.jump(), 'no lock (+0x135c)').toBe(true);
  });

  it('leaves a running jump, in the air, to the fall\'s cover (PAR-65)', () => {
    const w = walker();
    for (let i = 0; i < 40; i++) w.tick(AHEAD, TICK);
    expect(w.jump()).toBe(true);
    for (let i = 0; i < 3; i++) w.tick(AHEAD, TICK);
    const was = w.action?.name;
    expect(w.airborne).toBe(true);
    expect(w.flinchPopsJump()).toBe(false);
    expect(w.action?.name).toBe(was);
  });

  // Why no play tells the pop's own floor test from none: both ways off the floor (`takeOff`, `knock`) end the action on it.
  it('a standing jump taken off the floor is no `jump` in the air: the pop never meets one there', () => {
    const off: ((w: Walker) => unknown)[] = [(w) => w.setAirborne(true), (w) => w.knock([10, 20, 0], 'fallForward')];
    for (const leave of off) {
      const w = walker();
      expect(w.jump()).toBe(true);
      for (let i = 0; i < 5; i++) w.tick(REST, TICK);
      expect(w.action?.name).toBe('jump');
      leave(w);
      expect(w.airborne).toBe(true);
      expect(w.action?.name).not.toBe('jump');
      expect(w.flinchPopsJump()).toBe(false);
    }
  });

  it('takes no other action (a stance change under way) and nothing off a body at rest', () => {
    const w = walker();
    expect(w.flinchPopsJump()).toBe(false);
    w.changeStance('crouch');
    expect(w.action?.name).toBe('standToCrouch');
    expect(w.flinchPopsJump()).toBe(false);
    expect(w.action?.name).toBe('standToCrouch');
  });
});

describe('Walker.jumpRiseAt: the kept rise of a popped jump (`room.ts` `poppedRise`)', () => {
  it('is the clip\'s to the jump\'s last moment and nothing from its end on', () => {
    const w = walker(), n = ACTION_CLIPS.jump.frames, keys = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) keys[2 * n + i] = i;             // a root still rising at its last key
    w.actionRoots = new Map([[SEAL_ANIMS.jump, keys]]);
    expect(w.jumpRiseAt(ACTION_SECONDS.jump - TICK)).toBeGreaterThan(1);
    expect([0, TICK, 1, 60].map((t) => w.jumpRiseAt(ACTION_SECONDS.jump + t))).toEqual([0, 0, 0, 0]);
  });

  const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
  it.skipIf(!PACK || !READERC)('the disc\'s own `seal_jump` rises and is still again by its last keys: its end is no step in the cone', () => {
    const w = walker();
    w.actionRoots = simClipsFromBytes(PACK!, READERC!).roots;
    const at = Array.from({ length: Math.floor(ACTION_SECONDS.jump / TICK) }, (_, i) => w.jumpRiseAt(i * TICK));
    console.log(`  Tests (jump rise) seal_jump: ${Math.max(...at)} u/s at most, ${w.jumpRiseAt(ACTION_SECONDS.jump - TICK / 2)} at its end`);
    expect(Math.max(...at)).toBeGreaterThan(1);
    expect(w.jumpRiseAt(ACTION_SECONDS.jump - TICK / 2)).toBe(0);
    expect(w.jumpRiseAt(ACTION_SECONDS.jump + TICK)).toBe(0);
  });
});
