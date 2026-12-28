// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { FlyCamera } from '../src/camera';

/**
 * SPECTATOR-FREE-INVERT-PITCH (LATER 2516; simulation track: what the game does with the stick). A spectator's FREE camera
 * is the page's FlyCamera flying (`spectatorView.ts` hands it over: `host.spectate(null)`), and its pad look took the raw
 * stick (`FlyCamera.update`'s flying branch) where the walk passes it through the look law, which applies INVERT PITCH --
 * so stick up looked up with the setting on or off (a rendered run, SPEC-INVERT-PC5). The original applies the sign in
 * every spectator mode: `FUN_002964f0` advances the pitch (+0xf8) by the look term times INVERT PITCH's `DAT_003df198` at
 * D:L140426 and holds it to +-1.5 at D:L140427-140432, before its mode test at D:L140442 (mode 0, the free-motion camera,
 * the only one it translates) -- a reading, re-read at the source by a second reader (the scenic arm's `scenicLook` was
 * already signed, `SpectatorHost.pitchSign`). The arrow keys (a browser adaptation) take the sign as the walk gives it them.
 */

const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  return c;
};

/** A flying camera at rest, INVERT PITCH as given, after `seconds` of the look stick held at (x, y) in `steps` frames. */
const flown = (invertPitch: boolean, x: number, y: number, seconds = 0.25, steps = 15) => {
  const fly = new FlyCamera(canvas());
  fly.setScale(0.1);
  fly.setPose({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
  fly.setLookOptions({ invertPitch });
  fly.setLook(x, y);
  for (let i = 0; i < steps; i++) fly.update(seconds / steps);
  return fly.pose();
};

describe('SPECTATOR-FREE-INVERT-PITCH (LATER 2516): the flying camera (a spectator\'s free camera) takes INVERT PITCH', () => {
  it('stick up: the pitch rises with INVERT PITCH off and falls by as much with it on', () => {
    const off = flown(false, 0, 1), on = flown(true, 0, 1);
    expect(off.pitch).toBeGreaterThan(0);
    // RED before the change: the same rise either way
    expect(on.pitch).toBeCloseTo(-off.pitch, 9);
  });

  it('the yaw is the setting\'s to leave alone: a sideways stick turns the same either way, the pitch not moved', () => {
    const off = flown(false, 1, 0), on = flown(true, 1, 0);
    expect(off.yaw).not.toBe(0);
    expect(on.yaw).toBeCloseTo(off.yaw, 9);
    expect([off.pitch, on.pitch]).toEqual([0, 0]);
  });

  it('the arrow keys\' tilt takes the sign too, as walking gives it them through the look law', () => {
    const tilt = (invertPitch: boolean): number => {
      const fly = new FlyCamera(canvas());
      fly.setScale(0.1);
      fly.setPose({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
      fly.setLookOptions({ invertPitch });
      globalThis.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp' }));
      for (let i = 0; i < 15; i++) fly.update(0.25 / 15);
      globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowUp' }));
      return fly.pose().pitch;
    };
    const off = tilt(false), on = tilt(true);
    expect(off).toBeGreaterThan(0);
    expect(on).toBeCloseTo(-off, 9);
  });
});
