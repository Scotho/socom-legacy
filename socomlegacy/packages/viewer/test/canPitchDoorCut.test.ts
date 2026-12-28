import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker, type PushedTop, type WalkInput } from '../src/mover';
import type { WeaponCacheState } from '../src/weaponCache';

/**
 * C112's fold #2 (research 391 s14.9, `CAN_PITCH_TOP_READING`; simulation track, guarded: movement; reading, pending
 * review): a door's `Open door` (`seal_open_door`, flagged `NoPitchtwist` on the disc: `canPitch.test.ts`) on top, its
 * window open. The command whose stick passes 0.1 once the window lets the cut (`cuttable`) pops it in the ground
 * driver first (`FUN_00550ef0` D:L418180-418185, the pop D:L418203) and the ground state runs on it (`Walker.step60`).
 * Its owner -- the room's `watchCut` -> `flinchCut`, the page's `flinchStep` -- closes the window only AFTER the command
 * ran, so a frame end on that command must sample the top that SURVIVED the cut (the ground play, which twists), not
 * the window as the owner still holds it. Was: the cache refused pitch for the door on that frame.
 *
 * The real `Walker` tick on a synthetic floor and wall (no disc); the owner's two hooks (`pushedOnTop`, `oneShotClip`)
 * held as both owners hold them: open through the cut's command, closed after it.
 */
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };

function floor(): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200]),
  };
}
function wallX(x: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/wall', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x, 0, -150, x, 0, 150, x, 60, 150, x, 60, -150]),
  };
}
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
const POLYS = [floor(), wallX(50)];
const OWNERS: CollisionOwner[] = POLYS.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));

function raisedBody(): Walker {
  const w = new Walker(buildGrid(PARAMS, [], [], POLYS, OWNERS));
  expect(w.place(35, 2, 0)).toBe(true);
  w.state.yaw = -90;
  w.heldModels = { rifle: 'm4Acarbine', pistol: 'a_mark23' };
  w.raised = true;
  for (let k = 0; k < 60; k++) w.tick(STILL);
  expect(w.footPlant.raiseWeight()).toBe(1);
  return w;
}

describe('C112 fold #2: the frame a door push is cut on samples the top that survived the cut', () => {
  it('a frame-ending cut: the ground move runs, and the cache twists (the ground play on top), not cannot-pitch', () => {
    const w = raisedBody();
    let open = true, t = 0, cuttable = false;
    w.pushedOnTop = (): PushedTop | null => (open ? { clip: 'seal_open_door', t, cuttable } : null);
    w.oneShotClip = () => (open ? 'seal_open_door' : null);
    for (let k = 0; k < 20; k++) { w.tick(STILL); t += 1 / 60; }
    expect(w.weaponCacheState()!.rule, 'under the push: refused').toBe('cannot-pitch');
    cuttable = true;
    // Still ticks until the next tick is a game frame's last (it starts none), then the cut on that tick.
    while (w.startsGameFrame()) { w.tick(STILL); t += 1 / 60; }
    expect(w.ownMotion(), 'under the push the clip\'s root moves the body').toBe(true);
    const before: WeaponCacheState | null = w.weaponCacheState();
    w.captureMoveInput(FORWARD);                                   // the command's axes before the driver (`MoverSim`'s order)
    w.tick(FORWARD);
    expect(w.weaponCacheState(), 'the cut\'s tick ended a game frame: its cache was taken').not.toBe(before);
    expect(w.ownMotion(), 'the cut was taken: no clip root moved the body on its tick (`topPushMoved_` clear)').toBe(false);
    expect(w.weaponCacheState()!.rule, 'the top that survived the cut twists').not.toBe('cannot-pitch');
    open = false;                                                  // the owner closes the window after the command
  });

  it('control: a frame-ending tick under the push whose stick does not cut it stays refused', () => {
    const w = raisedBody();
    const t = 0;
    w.pushedOnTop = (): PushedTop | null => ({ clip: 'seal_open_door', t, cuttable: true });
    w.oneShotClip = () => 'seal_open_door';
    for (let k = 0; k < 20; k++) w.tick(STILL);
    while (w.startsGameFrame()) w.tick(STILL);
    w.tick(STILL);
    expect(w.weaponCacheState()!.rule).toBe('cannot-pitch');
  });
});
