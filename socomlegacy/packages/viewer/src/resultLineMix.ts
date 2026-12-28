import type { StreamVoiceGains } from '@s2u/sound';
import type { RoundCues } from './roundCues';

/**
 * H48 (the owner's word, 2026-12-13, R2503: "apply Chris's -2 dB round-result announcement and 12 dB music duck AS A
 * RECORDED PREFERENCE"; the parity rule's clause 6 on a playtest preference -- not the original's, applied by the owner's
 * word and labelled, as OT.R64's bar was): the round's result line plays 2 dB down, and the music slot is ducked to 0.25
 * for the line's length, then brought back over 50 ms. The values are the second developer's browser-beta-v5 build's
 * (`announcementGain.ts` `ANNOUNCEMENT_GAIN_DB`, `audio.ts` `duckMusic`; chris/browser-beta-integration d578f347),
 * recorded since INT.R7 in research 124 §7 and `docs/integration/chris-v5-notes.md` §6 (S6, S7): his playtest heard the
 * line too loud.
 *
 * The original's, beside each (`*_ORIGINAL`): the lines and the music carry no `VOLUME` of their own and play at the
 * command's 1.0 (research 124 §7; their level is their group's, `roundStreamGains`, research 186 §3.1) -- 0 dB. The line
 * plays on a voice of its own (SOUND flag 0x80) while the music plays in the one-voice slot (flag 0x800, `FUN_00348dc0`,
 * D:L245383-245446): MP2's script starts both at once, MP51's the music 2 s after the line (research 124 §5), so the
 * original does play its music under the line -- and no command lowers the slot while the line sounds: no duck. A
 * round-end audio dump of the original (PLAT-36) would measure the mix the preference answers.
 *
 * Which line (the controller's ruling on the review of 2026-12-14): the round-result announcement only -- the winner
 * speech the second developer tuned, `^PH_0014` / `^PH_0002` on the disc (the first alone on three maps), taken as the map's elimination lines
 * (`resultLinesOf`) wherever a branch speaks them (after an elimination, and after BOMB DEFUSED, a detonation, a rescue or
 * the hostage kills on the maps whose branches close on it) -- handed to `GameAudio.playResultLine` through
 * `RoundAudioOut.resultVoice`. BOMB DEFUSED (`^PH_0003`), the detonation's `^PH_0004`, the breach's and the extraction's
 * lines, the intro, the one-shots and every other voice play as before.
 */

/** The result line's level against its group's, dB: the original's, 0 (VOLUME 1.0, research 124 §7). */
export const RESULT_LINE_GAIN_DB_ORIGINAL = 0;
/** The result line's level against its group's, dB: the owner's preference (H48), Chris's -2. */
export const RESULT_LINE_GAIN_DB_OWNER = -2;
/** A level in dB as an amplitude factor. */
export function dbToGain(db: number): number { return db === 0 ? 1 : 10 ** (db / 20); }
/** `RESULT_LINE_GAIN_DB_OWNER` as the factor on the line's gains (about 0.794). */
export const RESULT_LINE_GAIN_OWNER = dbToGain(RESULT_LINE_GAIN_DB_OWNER);

/** The music slot's factor while the result line plays: the original's, 1 (the music sounds under the line, no command lowers it: research 124 §5, §7). */
export const RESULT_MUSIC_DUCK_GAIN_ORIGINAL = 1;
/** The music slot's factor while the result line plays: the owner's preference (H48), Chris's 0.25 (about -12 dB). */
export const RESULT_MUSIC_DUCK_GAIN_OWNER = 0.25;
/** Seconds the duck takes back to 1 after the line's end, linearly: the owner's preference (H48), Chris's 0.05 (no original: no duck). */
export const RESULT_MUSIC_DUCK_RELEASE_S_OWNER = 0.05;

/**
 * The music slot's factor at `t` (seconds, the audio's clock) for a result line ending at `until` (null: none):
 * `RESULT_MUSIC_DUCK_GAIN_OWNER` up to its end, then linear to 1 over `RESULT_MUSIC_DUCK_RELEASE_S_OWNER`, then 1.
 */
export function resultMusicDuck(t: number, until: number | null): number {
  if (until === null) return 1;
  if (t <= until) return RESULT_MUSIC_DUCK_GAIN_OWNER;
  const k = (t - until) / RESULT_MUSIC_DUCK_RELEASE_S_OWNER;
  return k >= 1 ? 1 : RESULT_MUSIC_DUCK_GAIN_OWNER + (1 - RESULT_MUSIC_DUCK_GAIN_OWNER) * k;
}

/**
 * The round-result announcement lines of a map: the voice streams (not the slot's) its script's elimination branches
 * speak (`RoundCues.elimination`, every side and team) -- the winner speech: `^PH_0014` and `^PH_0002` on 19 of the disc's
 * 22 maps, `^PH_0014` alone on MP61, MP62 and MP73 (test/golden/round-cues.json). None without cues.
 */
export function resultLinesOf(cues: RoundCues | null): ReadonlySet<string> {
  const out = new Set<string>();
  if (!cues) return out;
  for (const side of [cues.elimination.seal, cues.elimination.terrorist]) {
    for (const steps of Object.values(side)) for (const s of steps ?? []) if ('sound' in s && !s.slot) out.add(s.sound);
  }
  return out;
}

/** A stream's gains times `k` (the same object at 1). */
export function scaledStreamGains(g: StreamVoiceGains, k: number): StreamVoiceGains {
  if (k === 1) return g;
  return { left: [g.left[0] * k, g.left[1] * k], right: [g.right[0] * k, g.right[1] * k] };
}
