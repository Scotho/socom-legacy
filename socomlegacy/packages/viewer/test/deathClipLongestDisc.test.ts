import { describe, expect, it } from 'vitest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { clipsFromPack, motionTableFromArchive } from '../src/motionTable';
import { DEATH_CLIP_LONGEST_S_READING, deathClipSeconds } from '../src/motionPose';
import { DEATH_CLIPS, deathClip } from '../src/net/deaths';
import { PART } from '../src/net/damage';
import type { Stance } from '../src/mover';
import type { PlayClips } from '../src/play';

/**
 * DEATH_CLIP_LONGEST_S_READING's pin (DEATH-TO-TEAMMATE, OT.R183; the owner's R317): the longest one-shot length
 * (`deathClipSeconds`, the end `deathPose` holds on) over every death clip the room can name, read off the disc's
 * clips through the repository's readers -- `RUN/MOTION_P.ZAR`'s keys (`clipsFromPack`) and `RUN/READERC.ZAR`'s
 * `motion.rdr` playback (`motionTableFromArchive`) -- equals the named constant the ceiling is built on, so a death clip
 * that outgrows it turns this red. The clip set is `deathClip`'s tables (`DEATH_CLIPS`), checked here to hold every
 * name `deathClip` returns over every cause, part, stance and family. Fixture-backed (the disc's files under
 * `test-fixtures/`): skipped without them.
 */

const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const HAVE = !!(PACK && READERC);

/**
 * `deathClip`'s argument unions, each a Record over the union its keys drive the walk from (Fable T4): a new cause,
 * family or stance in `deathClip`'s signature leaves its Record short a key and fails the typecheck, so the walk below
 * cannot silently miss it.
 */
type Cause = Parameters<typeof deathClip>[0];
type Family = NonNullable<Parameters<typeof deathClip>[4]>;
const CAUSES: Record<Cause, true> = { bullet: true, blast: true, fall: true };
const FAMILIES: Record<Family, true> = { player: true, teammate: true };
const STANCES: Record<Stance, true> = { stand: true, crouch: true, prone: true };
const keys = <K extends string>(r: Record<K, true>): K[] => Object.keys(r) as K[];

describe('DEATH_CLIP_LONGEST_S_READING: the longest death clip, off the disc (OT.R183, R317)', () => {
  it('every clip deathClip can name is one of DEATH_CLIPS (every cause, part, stance, family and draw)', () => {
    const named = new Set<string>();
    const draws = [0, 0.2, 0.4, 0.6, 0.8, 0.999];
    for (const family of keys(FAMILIES)) {
      for (const cause of keys(CAUSES)) {
        for (const part of [...Object.values(PART), -1]) {
          for (const stance of keys(STANCES)) {
            // every index of the longest list (8): k / 8 draws each entry once
            for (const r of [...draws, ...Array.from({ length: 8 }, (_, k) => k / 8)]) {
              const c = deathClip(cause, part, stance, () => r, family);
              if (c !== null) named.add(c);
            }
          }
        }
      }
    }
    for (const c of named) expect(DEATH_CLIPS, c).toContain(c);
    expect(named.size).toBe(DEATH_CLIPS.length);
  });

  it.skipIf(!HAVE)(`equals the longest one-shot length over every death clip on the disc${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
    const clips: PlayClips = { clips: clipsFromPack(PACK!, DEATH_CLIPS), table: [...motionTableFromArchive(READERC!)!] };
    expect(clips.clips.map((c) => c.name).sort()).toEqual([...DEATH_CLIPS].sort());
    let longest = { name: '', s: -1 };
    for (const name of DEATH_CLIPS) {
      const s = deathClipSeconds(name, clips);
      expect(s, name).not.toBeNull();
      expect(clips.table!.some(([n]) => n === name), `${name} has its own motion.rdr entry`).toBe(true);
      if (s! > longest.s) longest = { name, s: s! };
    }
    console.log(`REPORT DEATH_CLIP_LONGEST ${longest.name} ${longest.s} s over ${DEATH_CLIPS.length} clips`);
    expect(longest.name).toBe('death_stand_groin02');
    expect(DEATH_CLIP_LONGEST_S_READING).toBe(longest.s);
  });
});
