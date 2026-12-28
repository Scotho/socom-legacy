import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker, type WalkInput } from '../src/mover';

/**
 * The launcher and the stance, leg by leg, as r0004 was traced on MP51 (`docs/records/2026-12-22-pc1-launcher-crouch.md`; one
 * host, one session): the crouch comes at every raise and only at one, a stand or a prone press moves nobody while the
 * launcher is up, and a body knocked down with it up crouches again once it is back on its feet. As read, for the last:
 * a STANDING body's step writes the request to crouch each frame under the launcher's set (`FUN_0058bba0`
 * D4:L485515-485516); why a crouched one refuses the prone press is not read past the set's missing prone row.
 */
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-400, 0, 400, 400, 0, 400, 400, 0, -400, -400, 0, -400]),
};
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 4, cellsZ: 4, originX: -400, originZ: -400 };
const OWNERS: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
const plain = buildGrid(PARAMS, [], [], [FLOOR], OWNERS);
const STILL: WalkInput = { forward: 0, right: 0, boost: false };

function walker() {
  const w = new Walker(plain), set = { on: false };
  w.place(0, 10, 0);
  w.launcherSetOn = () => set.on;
  const run = (n: number): string[] => Array.from({ length: n }, () => { w.tick(STILL); return w.stance; });
  run(30);
  const raise = (): void => { set.on = true; expect(w.launcherClip('rifleToLauncher', false)).toBe(true); run(120); };
  const lower = (): void => { set.on = false; run(1); };
  return { w, run, raise, lower };
}
const only = (stances: string[]): string[] => [...new Set(stances)];

describe('r0004 traced on MP51: the stance with the launcher up', () => {
  it('the control: a raise from standing crouches, 42 to 44 game frames after it', () => {
    const { w, run } = walker();
    let up = false;
    w.launcherSetOn = () => up;
    up = true;
    expect(w.launcherClip('rifleToLauncher', false)).toBe(true);
    const at = run(120).indexOf('crouch') + 1;
    expect(at / 2).toBeGreaterThanOrEqual(41.5);
    expect(at / 2).toBeLessThanOrEqual(44.5);
  });

  it('leg a: the stance key leaves him crouched', () => {
    const { w, run, raise } = walker();
    raise();
    w.changeStance('stand');
    expect(only(run(90))).toEqual(['crouch']);
    expect(w.pendingStance).toBeNull();
  });

  it('leg c: the stand press refused, the rifle stands him, the launcher crouches him again', () => {
    const { w, run, raise, lower } = walker();
    raise();
    w.changeStance('stand');
    expect(only(run(60))).toEqual(['crouch']);
    lower();
    expect(w.stance).toBe('stand');
    run(120);
    raise();
    expect(w.stance).toBe('crouch');
  });

  it('leg f: the prone press never puts him prone, at any frame', () => {
    const { w, run, raise } = walker();
    raise();
    w.changeStance('prone');
    expect(only([w.stance, ...run(180)])).toEqual(['crouch']);
    expect(w.pendingStance).toBeNull();
  });

  it('leg f, the control: with the rifle the same press goes prone', () => {
    const { w, run } = walker();
    w.changeStance('prone');
    run(180);
    expect(w.stance).toBe('prone');
  });

  for (const fall of ['fallForward', 'fallBackwards'] as const) {
    it(`leg e: knocked down (${fall}) with the launcher up, he crouches again within two game frames of standing up`, () => {
      const { w, run, raise } = walker();
      raise();
      expect(w.knock([0, 0, 0], fall)).toBe(true);
      const seen: string[] = [];
      let free = -1;
      for (let k = 0; k < 900 && (free < 0 || k < free + 60); k++) { seen.push(...run(1)); if (free < 0 && k > 10 && w.action === null && !w.airborne) free = k; }
      expect(free, 'back on his feet').toBeGreaterThan(0);
      expect(only(seen.slice(free + 4))).toEqual(['crouch']);
    });
  }

  it('a crouch taken off by the lower stays off: only a raise crouches', () => {
    const { w, run, raise, lower } = walker();
    raise();
    lower();
    expect(only(run(240))).toEqual(['stand']);
  });
});
