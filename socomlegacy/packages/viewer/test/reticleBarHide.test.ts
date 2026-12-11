import { describe, expect, it } from 'vitest';
import { reticleTargetState, type ReticleTarget } from '../src/reticle';

/**
 * The hostage / VIP health bar (shipped in v0.4.33, NU-3b C4) hides the moment the reticle leaves a target that passes
 * the team / special-flag test. r0004's `UpdateColor` (`FUN_00215c10`'s twin) hides the bar every frame (D4:L76221) and
 * shows it again only when the target under the reticle passes the team / flag test, all behind the range test
 * (D4:L76251-76256; atlas-parity's r0004 read, 2026-11-28; a reading, pending review). r0001 left the old bar up when the
 * reticle moved onto a target that failed the test; the port follows r0004 (OT.R97).
 *
 * The port gets this by construction: `reticleTargetState` starts each frame from `bar: null` and sets it only in the
 * special (hostage / VIP) and teammate branches, and `matchFirearm.ts` hands its answer to `Reticle.setTarget` every gun
 * frame, so nothing of a previous frame's bar is kept. These cases pin that frame sequence: hostage -> enemy, hostage ->
 * nothing, hostage -> out of range, hostage -> an unidentified other.
 */
describe('the target bar hides when the reticle leaves a hostage (r0004 UpdateColor D4:L76221, D4:L76251-76256)', () => {
  const base = { blocked: null, size: 1, empty: false, c4: false, scoped: false, online: true, aimed: null, arming: null, climbing: false, teammateNames: false };
  const hostage: ReticleTarget = { side: 'unseated', ground: 100, name: 'Hostage', tag: null, health: 0.6, kind: 'hostage' };
  const enemy: ReticleTarget = { side: 'other', ground: 100, name: 'ECHO', tag: 'OPFOR', health: 0.3, identified: true };
  const frames = (...targets: (ReticleTarget | null)[]): (number | null)[] => targets.map((target) => reticleTargetState({ ...base, target }).bar);

  it('hostage, then an enemy: the bar shows, then hides at once (the enemy\'s name, no bar)', () => {
    expect(frames(hostage, enemy)).toEqual([0.6, null]);
    expect(reticleTargetState({ ...base, target: enemy })).toEqual({ colour: 'hostile', name: '[OPFOR] ECHO', bar: null });
  });

  it('hostage, then nothing under the reticle: the bar hides at once', () => {
    expect(frames(hostage, null)).toEqual([0.6, null]);
  });

  it('hostage, then the same hostage out of range (400 across the ground, unscoped): the bar hides (the range test first)', () => {
    expect(frames(hostage, { ...hostage, ground: 400 })).toEqual([0.6, null]);
  });

  it('hostage, then an unidentified other: no bar and no name', () => {
    expect(reticleTargetState({ ...base, target: { ...enemy, identified: false } })).toEqual({ colour: 'rest', name: null, bar: null });
    expect(frames(hostage, { ...enemy, identified: false }, hostage)).toEqual([0.6, null, 0.6]);
  });
});
