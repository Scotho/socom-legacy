// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { scopeEye } from '../src/cameraRig';
import { packGround, TICK, WalkMode, type GroundData } from '../src/walk';
import { readHeadView } from '../e2e/headViewRead';

/**
 * LATER 2492 (#1090; a test instrument, product track): W2.1 (`e2e/walk.spec.ts`) holds the scope's eye over the feet to
 * `scopeEye`'s lift over the root `camera().rootY` reports, to 0.05. The eye is placed every frame (`WalkMode.follow`) on
 * the posed root `Play.frame` hands over after the walk's ticks (`play.ts` `setPosedRoot`); the reported root is the
 * camera's, written only by a tick (`cameraTick`). A frame that runs no tick places the eye on the newer root while the
 * camera keeps the older one. Here on a real `WalkMode` behind `main.ts`'s hook lines (`camera`, `feet`, `walkFor`).
 */

const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  return c;
};
const floor = (minX: number, minZ: number, maxX: number, maxZ: number, y: number): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([minX, y, minZ, maxX, y, minZ, maxX, y, maxZ, minX, y, maxZ]),
});
const GROUND: GroundData = packGround(
  { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
  [floor(-200, -200, 200, 200, 0)],
  [{ modelName: 'worldmodel', path: 'worldmodel/ground', first: 0, count: 1 }],
);

/** The standing root the camera last ticked on, and a posed root one frame on (the box's 15.884 against 15.390). */
const TICKED_ROOT = 11.484, NEXT_ROOT = 10.99;

describe('W2.1\'s read of the view from the head (LATER 2492, #1090)', () => {
  const made: WalkMode[] = [];
  afterEach(() => {
    for (const m of made.splice(0)) m.unbindKey();
    delete (window as { __viewer?: unknown }).__viewer;
  });

  const scoped = (): WalkMode => {
    const fly = new FlyCamera(canvas());
    fly.setScale(0.1);
    const mode = new WalkMode(fly, () => undefined);
    mode.setGround(GROUND, null);
    made.push(mode);
    fly.setPose({ x: 0, y: 30, z: 0, yaw: 180, pitch: 0 });
    expect(mode.setMode('walk')).toBe(true);
    mode.setScoped(true);                                          // first person or the scope: the view from the head
    // `main.ts`'s hook lines, as `window.__viewer` carries them (`walkFor`'s stick defaults to forward 1 there).
    (window as unknown as { __viewer: unknown }).__viewer = {
      camera: () => mode.cameraState(),
      feet: () => mode.feet(),
      walkFor: (seconds: number, input?: { forward?: number; right?: number }) =>
        mode.walkFor(seconds, { forward: input?.forward ?? 1, right: input?.right ?? 0, boost: false }),
    };
    return mode;
  };
  const over = (r: ReturnType<typeof readHeadView>): { eye: number; expected: number } => ({
    eye: r.camera!.eye[1] - r.feet[1], expected: scopeEye('stand', r.camera!.rootY)[1],
  });

  it('the race: a frame that runs no tick leaves the eye on a newer posed root than the camera reports', () => {
    const mode = scoped();
    mode.setPosedRoot(TICKED_ROOT);
    mode.frame(TICK);                                              // a tick: the camera and the eye on 11.484
    expect(mode.cameraState()!.mode).toBe('scope');
    mode.setPosedRoot(NEXT_ROOT);                                  // `Play.frame`, after the walk, hands the next pose
    mode.frame(TICK / 4);                                          // a short frame: no tick, `follow` alone
    const r = mode.cameraState()!, feet = mode.feet()!;
    expect(r.rootY).toBe(TICKED_ROOT);
    expect(r.eye[1] - feet[1]).toBeCloseTo(NEXT_ROOT + 4.4, 9);   // 15.39 ...
    expect(scopeEye('stand', r.rootY)[1]).toBeCloseTo(15.884, 9); // ... against 15.884: W2.1's red, exactly
  });

  it('readHeadView agrees with the camera\'s root after a frame that ran no tick (the spec\'s read)', () => {
    const mode = scoped();
    mode.setPosedRoot(TICKED_ROOT);
    mode.frame(TICK);
    mode.setPosedRoot(NEXT_ROOT);
    mode.frame(TICK / 4);
    const feetBefore = mode.feet()!;
    const read = readHeadView();
    const { eye, expected } = over(read);
    expect(Math.abs(eye - expected), `eye ${eye} over the feet, scopeEye on the reported root ${expected}`).toBeLessThan(1e-9);
    expect(read.camera!.rootY).toBe(NEXT_ROOT);                    // the posed root the frame drew, not the stale tick's
    expect(read.feet).toEqual(feetBefore);                         // the read's one still tick moves no one
  });
});
