// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import type { MotionClip } from '@s2u/scene';
import type { CameraRoot } from '../src/net/cameraRoot';
import { closeAll, netPage, quad } from './helpers/netTwin';

/**
 * CAMERA-ROOT: one step a command. A victory dance heard with a press waiting runs its commands again inside the next
 * tick (`WalkMode.tap`, `danceReplay`), the tick's own command among them: that command's step is the re-run's, and the
 * tick lays no second one on it (the pose would run a command ahead of the room's). A synthetic dance, no game data.
 */
afterEach(closeAll);
const KEYS = 30;
const DANCE = { name: 'victory_funky', version: 5, duration: 1, frameCount: KEYS, rate: 30, unknown10: -1, unknown14: 1,
  parts: [{ name: 'skel_root', translations: new Float32Array(KEYS * 3) }] } as unknown as MotionClip;

it('a dance heard with a press waiting: the tick that runs it steps the camera\'s root once on each command', () => {
  const p = netPage([quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 'worldmodel/floor')], [0, 0, 0], 'stand');
  const steps: number[] = [];
  const root = { step: (_b: unknown, seq: number) => { steps.push(seq); }, save: () => ({}), restore: () => true, clearFlinch: () => undefined, rootY: () => 11, idleSeq: () => null, idle: () => null };
  p.walk.setCameraRoot(() => root as unknown as CameraRoot);
  for (let i = 0; i < 20; i++) p.walk.frame(1 / 60);
  const from = p.sent();
  for (let i = 0; i < 4; i++) p.walk.frame(1 / 60);
  expect(p.walk.setStance('crouch'), 'a press waiting').toBe(true);
  steps.length = 0;
  p.walk.syncVictoryMotion({ serial: 1, elapsed: 0 }, DANCE, { playback: 1 }, 4);
  expect(steps, 'waits for the tick').toEqual([]);
  p.walk.frame(1 / 60);
  expect(p.walk.victoryMotionActive()).toBe(true);
  expect(steps.filter((s) => s > from)).toEqual([1, 2, 3, 4, 5].map((n) => from + n));
});
