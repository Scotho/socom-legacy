import { describe, expect, it } from 'vitest';
import { IDENTITY, partMatrix, Skeleton, type MotionClip, type MotionPart, type SkeletonPart } from '@s2u/scene';
import { Animator, type MoverSnapshot } from '../src/animator';
import * as heldItem from '../src/heldItem';
import { heldSkeleton, launcherCarryMatrix, type Mount } from '../src/heldItem';
import type { MotionEntry } from '../src/motionTable';
import type { MoverAction } from '../src/mover';

/**
 * LATER 2397 / LATER 2115-2116 (lane SIM-LAUNCHERS, step A; SIMULATION track; a reading, pending review), the animator's
 * half on a synthetic body, no disc needed:
 *
 * - The body's `launcher` node hangs under `rhand` while a LAW or RPG-7 is up -- the raise re-parents it there
 *   (`FUN_005a6d30` D:L462120-462126) -- and the clip's OWN `launcher` track poses it (`FUN_0058acc0` binds the track,
 *   D:L447185-447223); a clip with no such track writes the `launcher` gear's place into it and unbinds it
 *   (`FUN_0058acc0` D:L447158-447183, the gear `REMOTE_LAUNCHER_MOUNT_READING`, `launcherCarryMatrix`). So the play
 *   skeleton holds the node as a third held node under `rhand` (`heldSkeleton`), the animator poses it by its track, else
 *   at the gear, and the change between the two is the binding's at the push: not cross-faded.
 * - The firearm leaves the hand on the raise's own phase callback (`FUN_00588bc0` D:L446345-446364): the rifle at 0.27
 *   (0x3e8a3d71) onto its carry on `spinelo` (`FUN_005a73c0` D:L462290-462301 -> `FUN_0058b040` D:L447235-447264), back
 *   at 0.27 reversed (`FUN_005a7520` D:L462336-462344); the pistol at 0.13 (0x3e051eb8) into its holster (`FUN_005a75d0`
 *   D:L462352-462372), back reversed (`FUN_005a7730` D:L462399-462416). LAUNCHERS-3P-r0004 (a capture of the original)
 *   saw the rifle leave at 11-12 ticks of a 43-tick raise and come back +31 ticks into the lower.
 *
 * Red before: the play skeleton had no `launcher` node (the raised model hung on the `rifle` node, which follows the
 * launcher clips' `rifle` track, 6.30 u from the hand), and no stow rule existed.
 */

const Q_ID: [number, number, number, number] = [0, 0, 0, 1];
/** LAUNCHERS-3P-r0004's raised `launcher` local under `rhand` (both launchers): the clip's track, as a constant key. */
const RAISED_T: [number, number, number] = [1.184, 0.969, -0.121];
const RAISED_Q = ((q: number[]): [number, number, number, number] => {
  const n = Math.hypot(...q);
  return [q[0]! / n, q[1]! / n, q[2]! / n, q[3]! / n];
})([0.452, 0.174, -0.359, 0.798]);

/** A clip of `frames` keys at 30 a second, each part one constant key. */
function clip(name: string, frames: number, parts: { name: string; t: [number, number, number]; q: [number, number, number, number] }[]): MotionClip {
  const mparts: MotionPart[] = parts.map((p, index) => ({
    index, name: p.name, flags: 0x0c | 0x10 | 0x20, translations: Float32Array.from(p.t), rotations: Float32Array.from(p.q),
  }));
  return { name, version: 5, duration: frames / 30, frameCount: frames, rate: 30, unknown10: -1, unknown14: 1, parts: mparts };
}
const entry = (e: Partial<MotionEntry>): MotionEntry => ({
  looped: null, playback: null, maxVelocity: null, blendTime: null, transitionA: null, transitionB: null, noInterrupt: null, callbacks: [], ...e,
});

/** skel_root -> spinehi -> rhand, and the held nodes `heldSkeleton` hangs under `rhand`. */
function body(): Skeleton {
  const part = (index: number, name: string, parent: number, t: [number, number, number]): SkeletonPart => ({
    index, name, parent, bindLocal: partMatrix(Q_ID, t), bbox: new Float32Array(6), type: 0, flags: 0,
  });
  return heldSkeleton(new Skeleton('test', IDENTITY, [part(0, 'skel_root', -1, [0, 11, 0]), part(1, 'spinehi', 0, [0, 4, 0]), part(2, 'rhand', 1, [3, 2, -4])]));
}

/** The stand idle (no `launcher` track: its `rifle` track the grip) and the rifle's raise (the `launcher` track the capture's). */
const STAND = clip('seal_stand', 20, [{ name: 'skel_root', t: [0, 11, 0], q: Q_ID }, { name: 'rifle', t: [1.266, 0.258, -0.148], q: Q_ID }]);
const RAISE = clip('seal_rifle2launcher', 35, [
  { name: 'skel_root', t: [0, 11, 0], q: Q_ID }, { name: 'rifle', t: [-5.69, 2.7, -0.21], q: Q_ID }, { name: 'launcher', t: RAISED_T, q: RAISED_Q },
]);
const TABLE = new Map<string, MotionEntry>([
  ['seal_stand', entry({ looped: true, playback: 1, maxVelocity: -1 })],
  ['seal_rifle2launcher', entry({ looped: false, playback: 1.5, maxVelocity: -1 })],
]);
const REST: MoverSnapshot = {
  vx: 0, vz: 0, vy: 0, yaw: 0, airborne: false, crouched: false, landing: null, jumps: 0, stance: 'stand',
  ground: { state: 'idle', forward: 0, right: 0, cls: -1 }, action: null,
};
const raising = (reversed = false, serial = 1): MoverSnapshot => {
  const action: MoverAction = { name: 'rifleToLauncher', serial, t: 0, seconds: 1.4571, reversed };
  return { ...REST, action };
};

const expectMatrix = (got: ArrayLike<number> | null | undefined, want: ArrayLike<number>, what: string): void => {
  expect(got, what).toBeTruthy();
  for (let i = 0; i < 16; i++) expect(Math.abs(got![i]! - want[i]!), `${what} [${i}]`).toBeLessThan(1e-5);
};

describe('LATER 2397: the launcher node is the play skeleton\'s third held node, under rhand (FUN_005a6d30 D:L462120-462126)', () => {
  it('heldSkeleton hangs `launcher` under `rhand` after the rifle and the pistol (the props `setPose` poses, in that order)', () => {
    const sk = body();
    const rhand = sk.indexOf('rhand');
    expect(sk.indexOf('rifle')).toBe(3);
    expect(sk.indexOf('pistol')).toBe(4);
    expect(sk.indexOf('launcher'), 'the launcher node').toBe(5);
    expect(sk.parts[5]!.parent).toBe(rhand);
  });

  it('a clip with no `launcher` track holds the node at the `launcher` gear\'s place (FUN_0058acc0 D:L447158-447183)', () => {
    const sk = body();
    const anim = new Animator(sk, [STAND, RAISE], TABLE, { random: () => 0 });
    for (let i = 0; i < 10; i++) anim.step(1 / 30, REST);
    expectMatrix(anim.heldLocal('launcher'), launcherCarryMatrix(), 'the stand idle: the gear');
  });

  it('the raise\'s own `launcher` track poses it from its first step -- not cross-faded from the gear -- and the skeleton (what `setPose` draws) holds the same local', () => {
    const sk = body();
    const anim = new Animator(sk, [STAND, RAISE], TABLE, { random: () => 0 });
    for (let i = 0; i < 10; i++) anim.step(1 / 30, REST);
    const want = partMatrix(RAISED_Q, RAISED_T);
    anim.step(1 / 30, raising());
    expectMatrix(anim.heldLocal('launcher'), want, 'the raise\'s first step: the track (the body still cross-fading)');
    expectMatrix(sk.local[sk.indexOf('launcher')], want, 'the skeleton\'s local, the node `setPose` poses');
    for (let i = 0; i < 20; i++) anim.step(1 / 30, raising());
    expectMatrix(anim.heldLocal('launcher'), want, 'through the raise');
    // Its distance from the hand is the track's length: LAUNCHERS-3P-r0004's 1.534 u.
    expect(Math.hypot(...RAISED_T)).toBeCloseTo(1.534, 2);
  });

  it('the still lower (the raise reversed) keeps the track; the play after it with no track puts the gear back at once', () => {
    const sk = body();
    const anim = new Animator(sk, [STAND, RAISE], TABLE, { random: () => 0 });
    for (let i = 0; i < 50; i++) anim.step(1 / 30, raising());
    for (let i = 0; i < 40; i++) anim.step(1 / 30, raising(true, 2));
    expectMatrix(anim.heldLocal('launcher'), partMatrix(RAISED_Q, RAISED_T), 'the lower: the track');
    anim.step(1 / 30, REST);
    expectMatrix(anim.heldLocal('launcher'), launcherCarryMatrix(), 'the stand idle after: the gear, no ease');
  });

  it('a skeleton with no held nodes (the room\'s hit poser) is untouched: no `launcher` node, no local for one', () => {
    const plain = new Skeleton('test', IDENTITY, [{ index: 0, name: 'skel_root', parent: -1, bindLocal: partMatrix(Q_ID, [0, 11, 0]), bbox: new Float32Array(6), type: 0, flags: 0 }]);
    const anim = new Animator(plain, [STAND, RAISE], TABLE, { random: () => 0 });
    anim.step(1 / 30, raising());
    expect(plain.indexOf('launcher')).toBe(-1);
    expect(anim.heldLocal('launcher')).toBeNull();
  });
});

describe('LATER 2116: the firearm\'s hand-off on the raise\'s phase callback (FUN_00588bc0 D:L446345-446364)', () => {
  type Stow = (hand: 0 | 1, raising: boolean, phase: number, reversed: boolean) => { rifle?: Mount; pistol?: Mount };
  const stow = (): Stow => (heldItem as unknown as { launcherStow: Stow }).launcherStow;

  it('the phases are the callbacks\' float32 words: the rifle 0.27 (0x3e8a3d71), the pistol 0.13 (0x3e051eb8)', () => {
    const phase = (heldItem as unknown as { LAUNCHER_STOW_PHASE?: { rifle: number; pistol: number } }).LAUNCHER_STOW_PHASE;
    const f32 = (bits: number): number => new Float32Array(Uint32Array.of(bits).buffer)[0]!;
    expect(phase).toEqual({ rifle: f32(0x3e8a3d71), pistol: f32(0x3e051eb8) });
  });

  it('the rifle: in the hand below 0.27 of the raise, on its carry from 0.27; the lower hands it back at or below 0.27', () => {
    const s = stow();
    const at = Math.fround(0.27);
    expect(s(0, true, at - 1e-4, false)).toEqual({});
    expect(s(0, true, at, false)).toEqual({ rifle: 'carry' });
    expect(s(0, true, 0.9, true)).toEqual({ rifle: 'carry' });
    expect(s(0, true, at, true)).toEqual({});
    expect(s(0, true, 0.1, true)).toEqual({});
  });

  it('the pistol: into its holster from 0.13, back at or below it reversed; the rifle is on its carry already', () => {
    const s = stow();
    const at = Math.fround(0.13);
    expect(s(1, true, at - 1e-4, false)).toEqual({});
    expect(s(1, true, at, false)).toEqual({ pistol: 'holster' });
    expect(s(1, true, 0.5, true)).toEqual({ pistol: 'holster' });
    expect(s(1, true, at, true)).toEqual({});
  });

  it('the launcher up with no raise clip drawn (its idle, its step, its reload; a raise cut short): the firearm stowed', () => {
    const s = stow();
    expect(s(0, false, 0, false)).toEqual({ rifle: 'carry' });
    expect(s(1, false, 0, false)).toEqual({ pistol: 'holster' });
  });
});
