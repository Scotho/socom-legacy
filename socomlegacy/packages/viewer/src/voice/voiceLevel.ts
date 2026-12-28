import { VOICE_SAMPLE_RATE_READING } from './voiceCodec';

/**
 * The listener's levelling of the room's voices (B024: other players too quiet next to the game; research 226 §3): a
 * browser adaptation with no original. The original wrote the decoded voice to the headset as it came (`FUN_0030f7e0`
 * D:L211393-211441) and steered the TALKER's record volume by the codec's level (`FUN_0030f990` D:L211500-211521; r0004
 * `FUN_0032cf20` D4:L232545-232572), its loudness against the game the headset's hardware against the television's knob.
 * The page's one output carries both: the game lifted by `LISTENING_GAIN_PLACEHOLDER` (`../audio`), the voice by HEADSET
 * VOLUME times the owner's gain (`./voicePlayback`), at whatever level the talker's browser delivered. So, a speaker:
 *
 * - **the boost** brings a quiet talker up to the target, never a talker down, and is moved by his speech only: a frame
 *   well under his own level is a pause, and what is in it (a fan, a room) gets the boost his speech had;
 * - **the limiter** after it holds what is heard under the ceiling, where the owner's gain would clip a loud talker.
 *
 * Both gains move at the rates below, sample by sample, and are carried from frame to frame and talk to talk. Every
 * value here is the page's own choice, unmeasured, for the ear on real headsets (H137).
 */

/** The RMS a quiet talker is raised to, of full scale before HEADSET VOLUME: about 0.2 heard at the default slider. */
export const VOICE_LEVEL_TARGET_RMS_ADAPTATION = 0.1;
/** The most a talker is raised: x 4, 12 dB, no more than the lift the game's own mix gets. */
export const VOICE_LEVEL_BOOST_MAX_ADAPTATION = 4;
/** A frame at or under this RMS is taken for silence or breath: it moves nothing. */
export const VOICE_LEVEL_FLOOR_RMS_ADAPTATION = 0.003;
/** A frame this many times (12 dB) under the talker's own level is a pause, not speech: the boost stays where it was. */
export const VOICE_LEVEL_PAUSE_UNDER_ADAPTATION = 4;
/** How fast the talker's own level comes down to what he sends, dB a second: slower than a pause, or the pause is speech. */
export const VOICE_LEVEL_FORGET_DB_PER_S_ADAPTATION = 2;
/** The highest a voice sample is heard, of full scale. */
export const VOICE_LEVEL_CEILING_ADAPTATION = 0.95;
/** How fast either gain rises, dB a second: slow, so the pauses inside speech do not pump. */
export const VOICE_LEVEL_RISE_DB_PER_S_ADAPTATION = 12;
/** How fast either gain falls, dB a millisecond (12 dB in 5 ms): at once to the ear, without a click. */
export const VOICE_LEVEL_FALL_DB_PER_MS_ADAPTATION = 2.4;

const perSample = (dbPerSecond: number): number => 10 ** (dbPerSecond / 20 / VOICE_SAMPLE_RATE_READING);
const RISE = perSample(VOICE_LEVEL_RISE_DB_PER_S_ADAPTATION);
const FALL = perSample(-1000 * VOICE_LEVEL_FALL_DB_PER_MS_ADAPTATION);
const FORGET = perSample(-VOICE_LEVEL_FORGET_DB_PER_S_ADAPTATION);

/** `gain` one sample nearer `want`. */
const step = (gain: number, want: number): number => (gain < want ? Math.min(want, gain * RISE) : Math.max(want, gain * FALL));

/** RMS of a block. */
export const rms = (block: Float32Array): number => {
  let sum = 0;
  for (let i = 0; i < block.length; i++) sum += block[i]! * block[i]!;
  return block.length ? Math.sqrt(sum / block.length) : 0;
};

export class VoiceLevel {
  private readonly speakers = new Map<number, { boost: number; limit: number; own: number }>();

  /**
   * `samples` of `speaker` levelled into `out` (the same length), which is then heard at `heardGain`. `own` is the
   * talker's own level: at once up to a louder frame, slowly down to a quieter one. It stops at the target, over which
   * no boost is asked, so a shout does not make his next quiet words a pause; and it starts there, so the room heard
   * before a new talker's first word is not raised. A talker under a quarter of the target waits for it to come down.
   */
  apply(speaker: number, samples: Float32Array, heardGain: number, out: Float32Array): void {
    let s = this.speakers.get(speaker);
    if (!s) this.speakers.set(speaker, s = { boost: 1, limit: 1, own: VOICE_LEVEL_TARGET_RMS_ADAPTATION });
    const n = samples.length;
    const level = rms(samples);
    let boost = s.boost;
    if (level > VOICE_LEVEL_FLOOR_RMS_ADAPTATION) {
      s.own = Math.min(VOICE_LEVEL_TARGET_RMS_ADAPTATION, Math.max(level, s.own * FORGET ** n));
      if (level * VOICE_LEVEL_PAUSE_UNDER_ADAPTATION >= s.own) boost = Math.min(VOICE_LEVEL_BOOST_MAX_ADAPTATION, Math.max(1, VOICE_LEVEL_TARGET_RMS_ADAPTATION / level));
    }
    const top = heardGain > 0 ? VOICE_LEVEL_CEILING_ADAPTATION / heardGain : Infinity;   // HEADSET VOLUME 0: nothing heard
    const limits = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      s.boost = step(s.boost, boost);
      out[i] = samples[i]! * s.boost;
      const height = Math.abs(out[i]!);
      limits[i] = height > top ? top / height : 1;
    }
    // the look-ahead: the limiter is on its way down before a peak, as early as its fall needs, inside this frame
    for (let i = n - 2; i >= 0; i--) limits[i] = Math.min(limits[i]!, limits[i + 1]! / FALL);
    for (let i = 0; i < n; i++) {
      s.limit = step(s.limit, limits[i]!);
      out[i] = Math.min(top, Math.max(-top, out[i]! * s.limit));   // the backstop: a peak in the frame's first ms
    }
  }
}
