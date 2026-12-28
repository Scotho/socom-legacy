// `src/hook.ts` is types only; its `declare global` is what makes `window.__viewer` exist inside `page.evaluate`.
import type {} from '../src/hook';
import type { WalkCameraState } from '../src/walk';

/**
 * W2.1's read of the view from the head (`walk.spec.ts`; LATER 2492, #1090; a test instrument, product track): the walk's
 * camera and the feet, read together in one page task, for the check that the scope's eye stands `scopeEye`'s lift over
 * the root the camera reports. Self-contained (no closure), so a spec hands it to `page.evaluate` and a unit test runs it
 * over a real `WalkMode` behind the same hook lines (`test/walkHeadViewRead.test.ts`).
 *
 * The eye is placed every frame (`WalkMode.follow`) on the posed root `Play.frame` hands over after the walk's ticks;
 * the camera's root (`camera().rootY`) is written only by a tick (`cameraTick`). After a frame that ran no tick the two
 * stand on different poses (the box's 15.750 and 15.390 against 15.884), so the read first runs ONE still tick through
 * the hook (`walkFor`, the frame-rate-proof step: its tick and its closing `follow` take the same posed root). The stick
 * is zero by hand: the hook's `walkFor` pushes forward 1 when none is given (`main.ts`).
 */
export interface HeadViewRead {
  camera: WalkCameraState | null;
  feet: [number, number, number];
}

export const readHeadView = (): HeadViewRead => {
  const v = window.__viewer;
  v.walkFor(1 / 60, { forward: 0, right: 0 });
  return { camera: v.camera(), feet: v.feet()! };
};
