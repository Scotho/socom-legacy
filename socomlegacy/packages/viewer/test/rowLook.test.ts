import { describe, expect, it } from 'vitest';
import { CAM_FAR, localCamera, toWorld } from '../src/cameraRig';
import { rootY, type Stance } from '../src/mover';
import { PlayerCamera } from '../src/playerCamera';
import { aheadOf, headPoint, looksToward, type AimFrame } from '../src/net/shotCone';

/**
 * RADIO_ROW_LOOK_ADAPTATION (`../src/net/shotCone` `looksToward`): whether a player looks at a point, held against every
 * line the page's camera can cast -- its eye moved off the boom by the pass's side probes, at any boom, the look-at target
 * brought back toward the body by the lead probe, the look between two commands. Unit-test evidence only.
 */
type V3 = [number, number, number];
const frame = (yaw: number, pitch: number, more: Partial<AimFrame> = {}): AimFrame => ({
  seq: 1, count: 1, yaw, pitch, feet: [10, 5, -20], velocity: [0, 0, 0], airborne: false, posture: 'stand', moveRoot: null,
  peek: 0, peeking: 0, weapon: 0, swapping: false, motion: null, fire: false, lens: false, scoped: false,
  cone: { x: 0, y: 0 }, sway: [0, 0], rootSlack: 0, boom: 28, ...more,
} as unknown as AimFrame);
const add = (a: readonly number[], b: readonly number[], k = 1): V3 => [a[0]! + b[0]! * k, a[1]! + b[1]! * k, a[2]! + b[2]! * k];
const unit = (a: V3): V3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * The point `far` units out on the page's line, as `PlayerCamera.tick`, `cameraPass` and `viewFar` lay it: the target
 * `lead` of the way back toward the body, the eye behind it, the moved target on the line from that eye to the far point
 * 1000 ahead; the eye drawn in to `boom` along that line and shifted `across` and `up` square to it; the aim from there
 * through the moved target.
 */
function honest(f: AimFrame, boom: number, across: number, up: number, lead: number, far: number): V3 {
  const local = localCamera(f.moveRoot ?? rootY(f.posture), f.pitch, f.peek), turned = (v: readonly number[]): V3 => toWorld([0, 0, 0], f.yaw, v) as V3;
  const target = add(toWorld(f.feet, f.yaw, local.target), turned([0, 0, 1]), lead * Math.abs(local.target[2]!));
  const goal = add(target, turned(local.back), local.dist), ahead = unit(add(add(target, turned(local.ahead), CAM_FAR), goal, -1));
  const moved = add(goal, ahead, local.dist);
  const right = unit([-ahead[2], 0, ahead[0]]);
  const over = unit([right[1] * ahead[2] - right[2] * ahead[1], right[2] * ahead[0] - right[0] * ahead[2], right[0] * ahead[1] - right[1] * ahead[0]]);
  const eye = add(add(add(moved, ahead, -boom), right, across), over, up);
  return add(moved, unit(add(moved, eye, -1)), far);
}

/** The same line from the page's own camera, with nothing about it. */
function pageLine(f: AimFrame, far: number): V3 {
  const camera = new PlayerCamera(null);
  camera.peek = f.peek;
  camera.tick(f.feet, f.yaw, f.pitch, f.moveRoot ?? rootY(f.posture), undefined, true);
  const { aim } = camera.view(1);
  return add(aim.target, unit(add(aim.target, aim.eye, -1)), far);
}

describe('a row past the radio\'s reach asks that the player looks at the plate: the look (RADIO_ROW_LOOK_ADAPTATION)', () => {
  it('takes every line the page\'s camera can cast, 31 to 1000 units out', () => {
    let lines = 0;
    for (const posture of ['stand', 'crouch', 'prone'] as Stance[]) for (const pitch of [-40, -5, 0, 5, 40]) for (const boom of [0.75, 2, 10, 28])
      for (const across of [-0.75, 0, 0.75]) for (const up of [-0.75, 0, 0.75]) for (const lead of [0, 0.5, 1]) for (const peek of [-1, 0, 1]) for (const far of [31, 52, 90, 140, 600, 1000]) {
        const f = frame(33, pitch, { posture, boom, peek });
        expect(looksToward([f], honest(f, boom, across, up, lead, far)), `${posture} ${pitch} ${boom} ${across} ${up} ${lead} ${peek} ${far}`).toBe(true);
        lines++;
      }
    expect(lines).toBe(29160);
  });

  it('takes the page\'s own camera\'s line, 31 to 1000 units out, peeking or not; this file\'s lines are that camera\'s', () => {
    for (const posture of ['stand', 'crouch', 'prone'] as Stance[]) for (const pitch of [-40, -5, 0, 5, 40]) for (const peek of [-1, -0.5, 0, 0.5, 1]) for (const far of [31, 140, 160, 200, 600, 1000]) {
      const f = frame(33, pitch, { posture, peek }), said = `${posture} ${pitch} ${peek} ${far}`, point = pageLine(f, far);
      expect(Math.hypot(...add(point, honest(f, 28, 0, 0, 0, far), -1)), said).toBeLessThan(1e-6);
      expect(looksToward([f], point), said).toBe(true);
    }
  });

  it('takes the head\'s own line in the head\'s view, peeking or not', () => {
    for (const peek of [-1, 0, 1]) for (const far of [31, 140, 1000]) {
      const f = frame(33, -5, { lens: true, peek });
      expect(looksToward([f], add(headPoint(f), aheadOf(33, -5), far)), `${peek} ${far}`).toBe(true);
    }
  });

  it('takes the look between two commands, and past the last by no more than the turn it was making', () => {
    const a = frame(0, 0), b = frame(6, 0, { seq: 2 });
    for (const yaw of [0, 1.5, 3, 4.5, 6, 9, 12]) expect(looksToward([a, b], honest(frame(yaw, 0), 28, 0, 0, 0, 600)), `yaw ${yaw}`).toBe(true);
    for (const yaw of [-12, 24, 90]) expect(looksToward([a, b], honest(frame(yaw, 0), 28, 0, 0, 0, 600)), `yaw ${yaw}`).toBe(false);
  });

  it('refuses a look elsewhere: 15 degrees off at 52 units and more, with the camera in the open', () => {
    for (const far of [52, 90, 140, 600]) for (const off of [15, 45, 90, 180, -15, -90]) {
      expect(looksToward([frame(33, 0)], honest(frame(33 + off, 0), 28, 0, 0, 0, far)), `${far} u, ${off}`).toBe(false);
    }
    expect(looksToward([], [0, 0, 0])).toBe(false);
  });
});
