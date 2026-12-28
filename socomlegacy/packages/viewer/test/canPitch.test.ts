import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SEAL_LOCOMOTION } from '@s2u/scene';
import { ACTION_CLIPS, HOLD_CODES, PUSHED_CLIPS } from '../src/mover';
import { motionTableFromArchive } from '../src/motionTable';
import { actionClipOf, groundClipOf } from '../src/rootTilt';
import { NOFIRE_STATE_READING, TRAVERSAL_CLIP } from '../src/traversal';
import { FLINCH_LISTS } from '../src/net/deaths';
import { reloadClip, type ReloadItem } from '../src/reloadClip';
import {
  CAN_PITCH_READING, CAN_PITCH_STATE_READING, CAN_PITCH_TOP_READING, canPitch, canPitchOf, NO_PITCHTWIST_TOPS_READING,
  seedWeaponCache, stepWeaponCache, type WeaponCacheInput,
} from '../src/weaponCache';

/**
 * LATER 1578 (research 391 section 14.9; simulation track, guarded: movement; reading, pending review): CanPitch
 * `r0004:0x0058d060` (D4:L486109-486138; r0001 `FUN_00587a30`, D:L445447-445476), the permission Tick_0
 * `r0004:0x0057f580` asks before PitchAnim (D4:L479716-479718), as transcribed in `../src/weaponCache`; the walker's
 * state as it reads it; and the clips' flag `+0x4a` bit 3 (`NoPitchtwist` clears it: the `motion.rdr` loader, research
 * 201 s26) against the committed fixture `RUN/READERC.ZAR` through the repository's reader (`../src/motionTable`).
 */
const RUN = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'), 'RUN');
const READERC = resolve(RUN, 'READERC.ZAR');
const noFixture = !existsSync(READERC);

describe('CanPitch r0004:0x0058d060, its tests in its order (CAN_PITCH_READING)', () => {
  it('the words and bytes it refuses: 8, 9, 10, 5, 4 -- the dead, carrying, carried, the ladder, the hang', () => {
    expect(CAN_PITCH_READING).toEqual({ dead: 8, carrying: 9, carried: 10, ladder: 5, hang: 4 });
  });

  it('the stance word 8, 9, 10, 5 or 4 refuses whatever the top; the byte 8, 5 or 4 refuses whatever the word', () => {
    for (const word of [8, 9, 10, 5, 4]) expect(canPitch(word, 0, true), `word ${word}`).toBe(false);
    for (const byte of [8, 5, 4]) for (const word of [0, 1, 2, 3, 6]) expect(canPitch(word, byte, true), `byte ${byte} word ${word}`).toBe(false);
  });

  it('the bytes 9 and 10 do not refuse (D4:L486122 tests the word only)', () => {
    expect(canPitch(0, 9, true)).toBe(true);
    expect(canPitch(0, 10, true)).toBe(true);
  });

  it('past the tests, the last node\'s bit 3: set twists, clear (NoPitchtwist) refuses, an empty list refuses', () => {
    for (const word of [0, 1, 2, 3, 6, 7]) {
      expect(canPitch(word, word, true)).toBe(true);
      expect(canPitch(word, word, false)).toBe(false);
      expect(canPitch(word, word, null)).toBe(false);
    }
  });

  it('prone (2) is not CanPitch\'s to refuse: PitchAnim\'s own gate is (D4:L506312)', () => {
    expect(canPitch(2, 2, true)).toBe(true);
  });
});

describe('the walker\'s state as CanPitch reads it (CAN_PITCH_STATE_READING)', () => {
  const base = { kind: 'none', dead: false, stanceWord: 0 as const, top: 'seal_stand' };

  it('the hang\'s and the ladder\'s kinds are NOFIRE_STATE_READING\'s two lists less the "180" (C112 fold #4: its word is not 5)', () => {
    const all = [...CAN_PITCH_STATE_READING.hang, ...CAN_PITCH_STATE_READING.ladder];
    expect([...all].sort()).toEqual([...NOFIRE_STATE_READING].filter((k) => k !== 'turn180').sort());
    for (const k of CAN_PITCH_STATE_READING.hang) expect(k.startsWith('hang'), k).toBe(true);
    for (const k of CAN_PITCH_STATE_READING.ladder) expect(k.startsWith('ladder'), k).toBe(true);
  });

  it('C112 fold #4: the "180" before a top mount TWISTS -- pushed at posture byte 0 over the mount\'s two byte-5 plays, the word not yet 5, its clip seal_180 not flagged', () => {
    // r0001 FUN_005b1c80 D:L468218 -> FUN_0057f690 (D:L441478, D:L441480: byte 5), then the turn at byte 0 (D:L468245, the
    // third argument into FUN_0028dc90's +0x2b, D:L446292 -> D:L135204; r0004 FUN_005b7f80 D4:L509604 the same). No word
    // setter (the actor's +0x90, FUN_0058a6b0 D:L446814-446826) runs on that path; the word follows the top's byte at a pop
    // (FUN_005870e0 D:L445115, D:L445147), and the turn's end asks word 5 OR byte 5 (FUN_0057f7d0 D:L441515).
    for (const stanceWord of [0, 1] as const) expect(canPitchOf({ kind: 'turn180', dead: false, stanceWord, top: 'seal_180' }), `word ${stanceWord}`).toBe(true);
    expect(NO_PITCHTWIST_TOPS_READING.has('seal_180')).toBe(false);
    // The mount's own moves stay refused (the word or the byte 5, D4:L486125).
    expect(canPitchOf({ kind: 'ladderMountTop', dead: false, stanceWord: 0, top: 'seal_stand' })).toBe(false);
  });

  it('refused: dead; any hang or ladder move; the death landing on top alive; a flagged clip on top', () => {
    expect(canPitchOf({ ...base, dead: true })).toBe(false);
    for (const kind of [...CAN_PITCH_STATE_READING.hang, ...CAN_PITCH_STATE_READING.ladder]) expect(canPitchOf({ ...base, kind }), kind).toBe(false);
    expect(canPitchOf({ ...base, top: CAN_PITCH_STATE_READING.deathLanding })).toBe(false);
    expect(canPitchOf({ ...base, top: 'seal_place_claymore' })).toBe(false);
  });

  it('allowed: the ground plays, standing, crouched, prone (PitchAnim refuses prone itself); the standing jump; the climbs\' and the dive\'s kinds by their clips alone', () => {
    for (const [stanceWord, top] of [[0, 'seal_stand'], [1, 'seal_crouch'], [2, 'seal_prone'], [0, 'seal_jump']] as const) {
      expect(canPitchOf({ ...base, stanceWord, top }), top).toBe(true);
    }
    expect(canPitchOf({ ...base, kind: 'climb', top: 'seal_climbcrate' })).toBe(false);   // the clip's flag
    expect(canPitchOf({ ...base, kind: 'dive', top: 'seal_dive2prone' })).toBe(false);
    expect(CAN_PITCH_TOP_READING).toBe('walker-top');
  });
});

describe.skipIf(noFixture)(`the clips' NoPitchtwist against motion.rdr (NO_PITCHTWIST_TOPS_READING)${noFixture ? ' (no fixture -- skipped)' : ''}`, () => {
  // No `!` at collection (tools/test/skipIfFactories, BL-7): an archive that does not parse reads as an empty table, and the
  // pin below then fails on every flagged clip.
  const table = (noFixture ? null : motionTableFromArchive(new Uint8Array(readFileSync(READERC)))) ?? new Map();
  /**
   * Every clip the walker can put on its stack's top (`Walker.pitchTop`) -- C112's fold #1: with the one-shots its owner
   * holds and names (`Walker.oneShotClip`): every flinch the room can pick (`FLINCH_LISTS`, the guard hits with them) and
   * every still reload's and after-shot's clip, each family in each stance (`reloadClip`, not moving).
   */
  const STILL_CLIPS = (['rifle', 'pistol', 'shotgun', 'pump', 'm203'] as ReloadItem[])
    .flatMap((f) => (['stand', 'crouch', 'prone'] as const).map((s) => reloadClip(s, false, f)));
  const tops = (): string[] => [...new Set([
    ...(['stand', 'crouch', 'prone'] as const).map(groundClipOf),
    ...Object.keys(ACTION_CLIPS).map((k) => actionClipOf(k) ?? `(no clip: ${k})`),
    ...HOLD_CODES, ...Object.keys(PUSHED_CLIPS), ...Object.values(TRAVERSAL_CLIP),
    ...[...table.keys()].filter((k) => k.startsWith('victory_')),
    ...FLINCH_LISTS.flatMap((r) => Object.values(r).flat()), ...STILL_CLIPS,
  ])];
  /** The clips `motion.rdr` does not name (`CAN_PITCH_TOP_READING`: taken as twisting). */
  const UNNAMED = new Set(['seal_llean_rstep', 'seal_rlean_rstep']);

  it('every top the walker can lay is in the set exactly when motion.rdr flags it NoPitchtwist', () => {
    const wrong: string[] = [];
    for (const top of tops()) {
      if (UNNAMED.has(top)) { expect(table.has(top), top).toBe(false); expect(NO_PITCHTWIST_TOPS_READING.has(top)).toBe(false); continue; }
      const e = table.get(top);
      expect(e, `${top} is a motion.rdr record`).toBeDefined();
      if ((e!.noPitchtwist === true) !== NO_PITCHTWIST_TOPS_READING.has(top)) wrong.push(`${top}: disc ${e!.noPitchtwist === true}`);
    }
    expect(wrong).toEqual([]);
  });

  it('C112 fold #1: the standing rifle reload and the four standing limb flinches are flagged; the pump and the three guard hits are not', () => {
    for (const c of ['seal_reload', 'seal_flinch_rarm', 'seal_flinch_larm', 'seal_flinch_rleg', 'seal_flinch_lleg']) {
      expect(table.get(c)?.noPitchtwist, c).toBe(true);
      expect(canPitchOf({ kind: 'none', dead: false, stanceWord: 0, top: c }), c).toBe(false);
    }
    for (const c of ['seal_pump_shotgun', 'guard_hit_shoulder', 'guard_hit_stomach01', 'guard_hit01']) {
      expect(table.get(c)?.noPitchtwist === true, c).toBe(false);
      expect(canPitchOf({ kind: 'none', dead: false, stanceWord: 0, top: c }), c).toBe(true);
    }
  });

  it('the set names nothing the walker cannot lay', () => {
    const all = new Set(tops());
    expect([...NO_PITCHTWIST_TOPS_READING].filter((c) => !all.has(c))).toEqual([]);
  });

  it('every top\'s pistol twin (seal_p_*) carries the same flag: the hand does not change the answer', () => {
    for (const top of tops()) {
      const twin = top.startsWith('seal_') ? table.get(`seal_p_${top.slice(5)}`) : undefined;
      if (twin) expect(twin.noPitchtwist === true, top).toBe(table.get(top)!.noPitchtwist === true);
    }
  });

  it('every clip of a ground play twists -- the idles of both hands and every locomotion clip -- so the play\'s last node answers as its idle', () => {
    // `SEAL_LOCOMOTION` holds the ladder's climb too, both hands' (`seal_climbladder`, `seal_p_climbladder`, flagged):
    // a move's clip, not a ground play's; and the buddy carry's walks (flagged), whose states 9 and 10 CanPitch
    // refuses by the word whatever the clip -- no carry is ported (LATER 494).
    const moves = new Set<string>(Object.values(TRAVERSAL_CLIP));
    const ground = [
      ...SEAL_LOCOMOTION.map((l) => l.clip).filter((c) => !moves.has(c.replace(/^seal_p_/, 'seal_')) && !/buddycarr/.test(c)),
      ...[...table.keys()].filter((k) => /^seal_(p_|fp_|pfp_)?(stand|crouch|prone)$/.test(k)),
    ];
    expect(ground.length).toBeGreaterThan(20);
    for (const c of ground) expect(table.get(c)?.noPitchtwist === true, c).toBe(false);
  });
});

describe('the cache on a refused frame (stepWeaponCache with pitchAllowed false)', () => {
  const at15 = (over: Partial<WeaponCacheInput> = {}): WeaponCacheInput => ({
    wallCos: Math.cos((50 * Math.PI) / 180),                       // the slope the game runs with, as `weaponCache.test.ts`'s input
    feet: [0, 0, 0], yawDeg: -90, pitchDeg: 0, posture: 'stand', stanceWord: 0, weight: 1, hand: 'rifle', model: 'm4Acarbine',
    launcherSet: false, pitchAllowed: true, gait: null,
    cast: (from, to) => {                                          // a wall on x = 15, its front toward -x
      if (!(from[0] < 15 && to[0] > 15)) return null;
      const t = (15 - from[0]) / (to[0] - from[0]);
      return { point: [15, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t], normal: [-1, 0, 0] };
    },
    ...over,
  });

  it('no PitchAnim: the untwisted points, +0x1494 the camera\'s +0x1464 of the frame before, the look cast as ever', () => {
    let s = seedWeaponCache(at15())!;
    for (let k = 0; k < 10; k++) s = stepWeaponCache(s, at15())!;  // twisted, at its rest
    const seed = seedWeaponCache(at15())!;                         // the untwisted points of the same pose
    const refused = stepWeaponCache(s, at15({ pitchAllowed: false }))!;
    expect(refused.rule).toBe('cannot-pitch');
    expect(refused.aim).toEqual(seed.aim);
    expect(refused.fire).toEqual(seed.fire);
    expect(refused.last).toEqual(s.target);
    expect(refused.target).toEqual(seed.target);
    expect(refused.normal).toEqual(seed.normal);
    const allowed = stepWeaponCache(s, at15())!;
    expect(allowed.rule).not.toBe('cannot-pitch');
    expect(Math.hypot(allowed.fire[0] - seed.fire[0], allowed.fire[1] - seed.fire[1], allowed.fire[2] - seed.fire[2])).toBeGreaterThan(1);
  });
});
