import { bankTone, GRAIN, type BankSound, type Grain, type SoundBank, type Tone } from './bank';
import { decodeVag, type VagSample } from './vag';
import type { VoiceScratch } from './voiceScratch';

/**
 * One 989snd sound rendered to PCM: the grain sequencer (the IRX's `BlockSoundHandler`), its voices (a tone's sample
 * at its pitch under the SPU's ADSR) and the volume and pan arithmetic, run offline into a stereo buffer the page then
 * plays (socomlegacy/docs/research/81 §3). It is a transliteration of the repository's own model of the IRX,
 * `third_party/ps2recomp/ps2xRuntime/src/lib/snd989_mixer.cpp` (research/32 §3 and §5, research/36): `doGrain` and
 * `stepGrain`, `startTone`, `note2Pitch`/`sceSdNote2Pitch`, `makeVolume`, the square-law `adjustVolToGroup`, the SPU's
 * half-scale voice (`>> 1`) and the psx-spx ADSR `Envelope`, at the same 240 Hz tick and 48 kHz output. What it does
 * not model, as that mixer does not: LFO, XREF and plugin grains (none of the sounds the walk plays carries one);
 * the global registers read 0 here (the game sets them for the mission ambience, not for these).
 *
 * The one difference in kind: the console's mixer runs the sound against the live clock, this renders it whole at
 * the moment it starts -- with the volume and the pan the game computed at that moment (`FUN_00342670`, §5). A
 * one-shot the game never re-pans (a step, a shot, a landing) comes out the same.
 */

/** The SPU2's output rate: pitch 0x1000 plays a sample at 48 kHz (research/32 §3). */
export const OUTPUT_RATE = 48_000;
/** The grain clock (research/32 §3, the mixer's `kTickHz`). */
export const TICK_HZ = 240;
/** `PAN_RESET` (research/32 §2): the play call's pan -1 takes the sound's own. */
export const PAN_RESET = -1;
/**
 * PLACEHOLDER (not the game's): the longest a one-shot is rendered before its voices are keyed off -- a guard for a
 * sample that loops with no KEY_OFF grain, which on the console plays until the game stops it.
 */
export const MAX_RENDER_SECONDS_PLACEHOLDER = 4;

/**
 * SOUND_DECODE_CACHE_BYTES_ADAPTATION (LATER 730; product track, a browser adaptation with no original -- the console's
 * samples sit in the SPU's RAM as ADPCM and the voices decode them as they play): the most decoded PCM, in bytes, a
 * page's `SampleBudget` holds across a map's banks before it lets the least recently used sample go (decoded again at
 * its next use, and counted cold there). 32 MiB: above every map's whole bank set decoded as measured (MP2 26.5 MB, MP51
 * 26.4 MB, 16-bit, LATER 730's harness on the dev disc), so a map lets nothing go and every play renders as before; the
 * cap bounds only a bank set larger than any measured. The samples played are the same either way.
 */
export const SOUND_DECODE_CACHE_BYTES_ADAPTATION = 32 * 1024 * 1024;

interface BudgetEntry { cache: SampleCache; offset: number; bytes: number; pinned: boolean }

/**
 * The decoded samples' byte budget over one page's banks (`SOUND_DECODE_CACHE_BYTES_ADAPTATION`): every sample a
 * `SampleCache` on it decodes is counted, a use makes it the most recent, and past the cap the least recently used
 * unpinned ones are let go until it fits. A pinned sample (the page's warm set) is never let go; with only those left
 * the budget holds what it holds.
 */
export class SampleBudget {
  /** Insertion order is recency: the first entry is the least recently used. */
  private readonly entries = new Map<string, BudgetEntry>();
  bytes = 0;
  evictions = 0;
  constructor(readonly capBytes: number = SOUND_DECODE_CACHE_BYTES_ADAPTATION) {}
  get pinned(): number { let n = 0; for (const e of this.entries.values()) if (e.pinned) n++; return n; }
  /** @internal `SampleCache`'s: a sample decoded. */
  add(key: string, cache: SampleCache, offset: number, bytes: number, pinned = false): void {
    this.entries.set(key, { cache, offset, bytes, pinned });
    this.bytes += bytes;
    if (this.bytes <= this.capBytes) return;
    for (const [k, e] of this.entries) {
      if (this.bytes <= this.capBytes) break;
      if (e.pinned) continue;
      this.entries.delete(k);
      this.bytes -= e.bytes;
      this.evictions++;
      e.cache.drop(e.offset);
    }
  }
  /** @internal `SampleCache`'s: a sample used, now the most recent. */
  touch(key: string): void {
    const e = this.entries.get(key);
    if (!e) return;
    this.entries.delete(key);
    this.entries.set(key, e);
  }
  /** @internal `SampleCache`'s: a sample held for good. */
  pin(key: string): void {
    const e = this.entries.get(key);
    if (e) e.pinned = true;
  }
}

let cacheIds = 0;

/**
 * The decoded samples of one bank, by VAG offset: decoded once, rendered from many times. On a `SampleBudget` the
 * samples it holds are counted against the page's cap and may be let go past it (decoded again at their next use);
 * without one (the worker's loops, the tests) it keeps every sample it decodes.
 */
export class SampleCache {
  private readonly cache = new Map<number, VagSample | null>();
  private readonly id = cacheIds++;
  /** How many samples this cache has decoded (a re-decode after a let-go counts again). */
  decodes = 0;
  constructor(private readonly vag: Uint8Array, private readonly budget: SampleBudget | null = null,
              private readonly decode: (data: Uint8Array, offset?: number) => VagSample = decodeVag) {}
  private key(offset: number): string { return `${this.id}:${offset}`; }
  get(offset: number): VagSample | null { return this.fetch(offset, false); }
  /** Decodes the sample if need be and holds it for good (the page's warm set). */
  pin(offset: number): VagSample | null { return this.fetch(offset, true); }
  private fetch(offset: number, pin: boolean): VagSample | null {
    let s = this.cache.get(offset);
    if (s === undefined) {
      s = offset < this.vag.byteLength ? this.decode(this.vag, offset) : null;
      if (offset < this.vag.byteLength) this.decodes++;
      if (s && s.pcm.length === 0) s = null;
      this.cache.set(offset, s);
      if (s) this.budget?.add(this.key(offset), this, offset, s.pcm.byteLength, pin);
    } else if (s) {
      this.budget?.touch(this.key(offset));
      if (pin) this.budget?.pin(this.key(offset));
    }
    return s;
  }
  /** Whether the sample at `offset` is held decoded now. */
  has(offset: number): boolean { return this.cache.get(offset) != null; }
  /** @internal The budget's: the sample let go. */
  drop(offset: number): void { this.cache.delete(offset); }
  get size(): number { return this.cache.size; }
}

export interface RenderOptions {
  /** Browser storage adaptation: bounded reusable per-voice intermediates; final PCM stays independent. */
  scratch?: VoiceScratch;
  /** Browser storage adaptation: exclusive final-mix channels; undefined keeps ordinary allocation. */
  output?: MixOutputAllocator;
  /** The play call's volume, 0..0x400 (1024 = the sound's own; research/32 §2). */
  vol?: number;
  /** The play call's pan in degrees, 0 ahead, 90 right, 270 left; `PAN_RESET` for the sound's own. */
  pan?: number;
  /** The play call's pitch modulation, 1/128 semitone. */
  pitchMod?: number;
  /** A generator in [0, 1): the grains' `rand()`. */
  random?: () => number;
  /** RAND_PLAY's last pick and PLAY_CYCLE's index, kept per grain across plays as the IRX keeps them in the grain. */
  state?: Map<string, number>;
  maxSeconds?: number;
  /**
   * A looping bed or emitter: rendered exactly `maxSeconds` long with nothing keyed off at the end, for the page to
   * loop (`./audio`'s ambience) -- a one-shot's voices are released at `maxSeconds` and their release rendered.
   */
  loop?: boolean;
  /**
   * `snd_SetSFXGlobalReg`'s 32 global registers (1-based in the game's call; `globals[0]` is global 1): a grain names
   * global N as register -N, a tone's volume or pan sentinel -6 on as global 1 on. SOCOM sets global 2 every frame from
   * the camera's height (`FUN_00341a60`, `globalRegister2`); the rest read 0.
   */
  globals?: readonly number[];
  /**
   * The voice's group modifier into the square-law stage (`voiceLevel`; 989snd `snd_AdjustVolToGroup`, vol.c 434-455):
   * its group's master as the audio options set it (`groupModifier`, research 233 §1). 0x400 (the default): full;
   * null: a group past 989snd's 15, no group stage (`groupStage`, `bankModifier`).
   */
  modifier?: number | null;
}

export interface RenderedSound {
  /** The dry mix: every voice but a tone flagged reverb-only (flags bit 4). */
  left: Float32Array;
  right: Float32Array;
  /**
   * The reverb send: the voices whose tone carries flags bit 0 (socomlegacy/docs/research/81 §9: SOCOM's IRX sets the voice's
   * VMIXEL/VMIXER effect-input bits from it, `989SND.IRX` decomp 14339-14345), at their volumes; null with none.
   */
  sendLeft: Float32Array | null;
  sendRight: Float32Array | null;
  sampleRate: number;
  /** Voices the grains started. */
  voices: number;
  /**
   * LATER 1218: each voice started, in order -- its tone's priority byte and flags (the tone's +0 and +0xe, which
   * `FUN_000069a4` prices), its handler's app volume (the play's, a child's its own: 989snd's `App_Vol`), its sound's
   * group (`VolGroup`; a child sound's its own), and the seconds it starts and ends at (its envelope run out, its sample
   * done, or killed) from the render's start. What the page's voice budget asks for (`viewer` `voiceBudget`).
   */
  tones?: RenderedTone[];
  /** The tones' sample offsets, in the order they started. */
  samples: number[];
  /** The loudest sample, 0..1. */
  peak: number;
}

/** What `renderSound` answers: its tones always listed (HS-084: a caller that drops them does not compile where they are asked for). */
export type TonedSound = RenderedSound & { tones: RenderedTone[] };

/** One voice of a render (`RenderedSound.tones`). */
export interface RenderedTone { priority: number; flags: number; volume: number; group: number; start: number; end: number }
export type MixOutput = Pick<RenderedSound, 'left' | 'right' | 'sendLeft' | 'sendRight'>;
/** Called once after voice rendering determines the exact shape. Storage must be exclusive to this render.
 * `identicalSend` proves the same voices feed both pairs in the same order; only then may the allocator
 * return sendLeft === left AND sendRight === right. Other channels must not overlap. */
export type MixOutputAllocator = (frames: number, send: boolean, rate: number, identicalSend?: boolean) => MixOutput | undefined;

function checkMixOutput(output: MixOutput, length: number, send: boolean, identicalSend: boolean): void {
  const channels = send ? [output.left, output.right, output.sendLeft, output.sendRight] : [output.left, output.right];
  if (channels.some(c => !(c instanceof Float32Array) || c.length !== length)
    || !send && (output.sendLeft !== null || output.sendRight !== null)) throw new Error('Invalid mix output channels');
  const shared = identicalSend && output.sendLeft === output.left && output.sendRight === output.right;
  for (let i = 0; i < channels.length; i++) for (let j = i + 1; j < channels.length; j++) {
    const a = channels[i]!, b = channels[j]!;
    if (shared && (i === 0 && j === 2 || i === 1 && j === 3)) continue;
    if (a.buffer === b.buffer && a.byteOffset < b.byteOffset + b.byteLength && b.byteOffset < a.byteOffset + a.byteLength)
      throw new Error('Overlapping mix output channels');
  }
  // The mixing loops add into their destination. Preserve a fresh array's zeroes,
  // including silent ranges, even when a caller supplies previously used storage.
  for (const channel of channels) channel!.fill(0);
}

// ---- pitch -------------------------------------------------------------------------------------------------

const NOTE_PITCH: number[] = (() => {
  const t: number[] = [];
  for (let i = 0; i < 12; i++) t.push(Math.round(32768 * 2 ** (i / 12)));
  for (let i = 0; i < 128; i++) t.push(Math.round(32768 * 2 ** (i / 1536)));
  return t;
})();

const idiv = (a: number, b: number): number => Math.trunc(a / b);

/** `sceSdNote2Pitch` as the mixer transliterates it: the SPU pitch word, 0x1000 = the output rate. */
export function sdNote2Pitch(centerNote: number, centerFine: number, note: number, fine: number): number {
  const _fine = fine + centerFine;
  let _fine2 = _fine;
  if (_fine < 0) _fine2 = _fine + 127;
  _fine2 = idiv(_fine2, 128);
  const _note = note + _fine2 - centerNote;
  let val3 = idiv(_note, 6);
  if (_note < 0) val3--;
  const offset2 = _fine - _fine2 * 128;
  let val2 = _note < 0 ? -1 : 0;
  if (val3 < 0) val3--;
  val2 = idiv(val3, 2) - val2;
  let val = val2 - 2;
  let offset1 = _note - val2 * 12;
  if (offset1 < 0 || (offset1 === 0 && offset2 < 0)) { offset1 += 12; val = val2 - 3; }
  let off2 = offset2;
  if (off2 < 0) { offset1 = offset1 - 1 + _fine2; off2 += (_fine2 + 1) * 128; }
  offset1 = Math.min(11, Math.max(0, offset1));
  off2 = Math.min(127, Math.max(0, off2));
  let ret = Math.floor((NOTE_PITCH[offset1]! * NOTE_PITCH[off2 + 12]!) / 0x10000);
  if (val < 0) ret = Math.floor((ret + 2 ** (-val - 1)) / 2 ** -val);
  else if (val > 0) ret = ret * 2 ** val;
  return Math.min(0xffff, Math.max(0, ret));
}

/** `note2Pitch` (`PS1Note2Pitch`): a non-negative centre note is a PS1 tone and its pitch is scaled by 44100/48000. */
export function note2Pitch(centerNote: number, centerFine: number, note: number, fine: number): number {
  const ps1 = centerNote >= 0;
  const pitch = sdNote2Pitch(ps1 ? centerNote : -centerNote, centerFine & 0xff, note, fine);
  return ps1 ? idiv(44100 * pitch, 48000) : pitch;
}

// ---- volume and pan ----------------------------------------------------------------------------------------

/**
 * 989snd's pan table: `989SND.IRX` table 1 at 0x1c600 (through `PTR_DAT_0001c5fc`), the one the stream and voice path
 * `FUN_000152fc` / `FUN_00016898` -> `FUN_00019578` reads -- for every entry exactly `floor(0x3fff cos)` and
 * `floor(0x3fff sin)` of the quarter-wave (entry 90 is 11584; a rounded table differs by 1 in 144 entries).
 */
const PAN_TABLE: [number, number][] = (() => {
  const t: [number, number][] = [];
  for (let i = 0; i <= 180; i++) {
    const a = (i / 180) * (Math.PI / 2);
    t.push([Math.floor(0x3fff * Math.cos(a)), Math.floor(0x3fff * Math.sin(a))]);
  }
  return t;
})();

/** `VoiceManager::MakeVolume(vol1, pan1, vol2, pan2, vol3, pan3)`: the stereo pair, 0..0x7ffe each. */
export function makeVolume(vol1: number, pan1: number, vol2: number, pan2: number, vol3: number, pan3: number): [number, number] {
  let vol = vol1 * 258;
  vol = idiv(vol * vol2, 0x7f);
  vol = idiv(vol * vol3, 0x7f);
  if (vol <= 0) return [0, 0];
  let total = pan1 + pan3 + pan2;
  while (total >= 360) total -= 360;
  while (total < 0) total += 360;
  total = total >= 270 ? total - 270 : total + 90;
  if (total < 180) return [idiv(PAN_TABLE[total]![0] * vol, 0x3fff), idiv(PAN_TABLE[total]![1] * vol, 0x3fff)];
  const t = PAN_TABLE[total - 180]!;
  return [idiv(t[1] * vol, 0x3fff), idiv(t[0] * vol, 0x3fff)];
}

/**
 * `snd_AdjustVolToGroup` (research/36 Q6 item 1): the group master (0x400, the default) scales, then the SQUARE law
 * -- `v * v / 0x7ffe` -- then the SPU voice's half scale. The voice level a pair becomes, 0..0x3fff.
 */
export function voiceLevel(vol14: number, modifier = 0x400): number {
  const v = idiv(Math.min(vol14, 0x7ffe) * modifier, 0x400);
  return idiv(v * v, 0x7ffe) >> 1;
}

/**
 * The voice stage with the group's modifier, or with none (null): a group at or past `VOL_NUM_GROUPS` (15) leaves
 * `snd_AdjustVolToGroup` before the master and the square (vol.c 439-441), so the voice is its volume halved
 * (valloc.c 304-306's `>> 1`).
 */
export function groupStage(vol14: number, modifier: number | null): number {
  return modifier === null ? vol14 >> 1 : voiceLevel(vol14, modifier);
}

// ---- the SPU ADSR (psx-spx, the mixer's Envelope) ----------------------------------------------------------

const enum Phase { Attack, Decay, Sustain, Release, Off }

/**
 * The SPU's ADSR envelope for one voice (psx-spx). Exported for PAGE-ALLOC-A's pin (`test/envelopeAlloc.test.ts`) only.
 *
 * PAGE-ALLOC-A (LATER 867 (A); a CPU-side browser adaptation): `rate` writes its step and cycle count into the envelope
 * (`rateStep`, `rateCycles`) where it returned a new `[step, cyc]` a step, a voice, a sample (29 MB in 10 s of shadow's
 * X2c profile). The same integer arithmetic, in the same order.
 */
export class Envelope {
  /** The phase: a `Phase` (Attack 0, Decay 1, Sustain 2, Release 3, Off 4), typed as its number for the export. */
  phase: number = Phase.Attack;
  level = 0;
  private cycles = 0;
  /** `rate`'s answer: the level's step and the samples it holds (was its returned pair). */
  private rateStep = 0;
  private rateCycles = 1;
  constructor(private readonly adsr1: number, private readonly adsr2: number) {}
  keyOff(): void { if (this.phase !== Phase.Off) this.phase = Phase.Release; this.cycles = 0; }
  private rate(shift: number, stepValue: number, exponential: boolean, decrease: boolean): void {
    let cyc = 1 << Math.max(0, shift - 11);
    let step = stepValue * (1 << Math.max(0, 11 - shift));
    if (exponential && !decrease && this.level > 0x6000) cyc *= 4;
    if (exponential && decrease) step = idiv(step * this.level, 0x8000);
    this.rateStep = step;
    this.rateCycles = cyc;
  }
  /** One sample; false once the voice is off. */
  tick(): boolean {
    if (this.phase === Phase.Off) return false;
    if (this.cycles > 0) { this.cycles--; return true; }
    let step = 0, cyc = 1;
    const a1 = this.adsr1, a2 = this.adsr2;
    switch (this.phase) {
      case Phase.Attack:
        this.rate((a1 >> 10) & 0x1f, 7 - ((a1 >> 8) & 3), (a1 & 0x8000) !== 0, false);
        step = this.rateStep; cyc = this.rateCycles;
        this.level += step;
        if (this.level >= 0x7fff) { this.level = 0x7fff; this.phase = Phase.Decay; }
        break;
      case Phase.Decay: {
        this.rate((a1 >> 4) & 0x0f, -8, true, true);
        step = this.rateStep; cyc = this.rateCycles;
        this.level += step;
        const sustain = ((a1 & 0x0f) + 1) * 0x800;
        if (this.level <= sustain) { this.level = Math.max(this.level, 0); this.phase = Phase.Sustain; }
        break;
      }
      case Phase.Sustain: {
        const decrease = (a2 & 0x4000) !== 0;
        const stepValue = decrease ? -(8 - ((a2 >> 6) & 3)) : 7 - ((a2 >> 6) & 3);
        this.rate((a2 >> 8) & 0x1f, stepValue, (a2 & 0x8000) !== 0, decrease);
        step = this.rateStep; cyc = this.rateCycles;
        this.level = Math.min(0x7fff, Math.max(0, this.level + step));
        break;
      }
      case Phase.Release:
        this.rate(a2 & 0x1f, -8, (a2 & 0x20) !== 0, true);
        step = this.rateStep; cyc = this.rateCycles;
        this.level += step;
        if (this.level <= 0) { this.level = 0; this.phase = Phase.Off; }
        break;
      default: break;
    }
    this.cycles = Math.max(0, cyc - 1);
    return this.phase !== Phase.Off;
  }
}

// ---- a stopped sound's release ------------------------------------------------------------------------------

/** The points a second of a release curve (`toneRelease`): 989snd's tick, enough for a gain curve. */
export const RELEASE_CURVE_HZ = TICK_HZ;
/**
 * PLACEHOLDER (not the game's): the longest release a curve follows before it is cut to 0 -- a guard for an envelope
 * that would run on (an exponential step the integer arithmetic rounds to 0), as the render lets a one-shot's release
 * run one second past its guard (`renderSound`).
 */
export const RELEASE_LIMIT_SECONDS_PLACEHOLDER = 1;
/**
 * RELEASE_MIX_READING: the release of a sound of several tones, heard as one gain on its rendered mix, taken as the mean
 * of its tones' curves (each tone weighted alike), as long as the slowest. On the console each voice releases at its
 * own rate under its own level; a mixed buffer has no per-voice levels left to weight them by. [reading]
 */
export const RELEASE_MIX_READING = "the mean of its tones' curves";

/** A release: its length in seconds and its level at `RELEASE_CURVE_HZ` over the level at the key-off, from 1 to a last 0. */
export interface ReleaseCurve { seconds: number; curve: Float32Array }

/**
 * A tone's release as a stopped sound is heard (research 186 §3.2, research 205 §2.1: StopSound keys the voice off, no
 * fade): its SPU envelope run from the key-on for `heldSeconds` -- the attack, the decay to the sustain, the sustain's
 * own rate -- then keyed off, the release sampled at `RELEASE_CURVE_HZ` as a share of the level it was keyed off at.
 */
export function toneRelease(adsr1: number, adsr2: number, heldSeconds = MAX_RENDER_SECONDS_PLACEHOLDER): ReleaseCurve {
  const env = new Envelope(adsr1, adsr2);
  for (let n = Math.round(heldSeconds * OUTPUT_RATE); n > 0 && env.tick(); n--) { /* held */ }
  const start = env.level, limit = Math.round(RELEASE_LIMIT_SECONDS_PLACEHOLDER * OUTPUT_RATE);
  if (start <= 0 || env.phase === Phase.Off) return { seconds: 0, curve: Float32Array.of(0) };
  env.keyOff();
  const levels: number[] = [start];
  let n = 0;
  while (n < limit && env.tick()) { n++; levels.push(env.level); }
  if (n < limit) n++;                                     // the tick that reached 0
  const seconds = n / OUTPUT_RATE, points = Math.ceil(seconds * RELEASE_CURVE_HZ) + 1;
  const curve = new Float32Array(points);
  for (let i = 0; i < points - 1; i++) curve[i] = (levels[Math.min(levels.length - 1, Math.round((i * OUTPUT_RATE) / RELEASE_CURVE_HZ))] ?? 0) / start;
  return { seconds, curve };
}

/**
 * Sound `index`'s release, keyed off as StopSound does: its TONE grains' tones (`toneRelease` each), several mixed by
 * `RELEASE_MIX_READING`; a sound with no tone stops at once (child sounds are not followed).
 */
export function soundRelease(bank: SoundBank, index: number, heldSeconds = MAX_RENDER_SECONDS_PLACEHOLDER): ReleaseCurve {
  const tones = (bank.sounds[index]?.grains ?? []).map((g) => bankTone(bank, g)).filter((t): t is Tone => t !== null);
  const each = tones.map((t) => toneRelease(t.adsr1, t.adsr2, heldSeconds));
  if (each.length === 0) return { seconds: 0, curve: Float32Array.of(0) };
  if (each.length === 1) return each[0]!;
  const slow = each.reduce((a, b) => (b.seconds > a.seconds ? b : a));
  const curve = new Float32Array(slow.curve.length);
  for (let i = 0; i < curve.length; i++) curve[i] = each.reduce((sum, r) => sum + (r.curve[i] ?? 0), 0) / each.length;
  return { seconds: slow.seconds, curve };
}

// ---- the sequencer -----------------------------------------------------------------------------------------

interface Voice {
  handler: Handler;
  sample: VagSample;
  step: number;
  pos: number;
  left: number;   // 0..0x3fff after the group stage and the SPU's half
  right: number;
  env: Envelope;
  /** The output frame the voice starts on. */
  start: number;
  /** The frame a KEY_OFF_VOICES (or the length guard) releases it on; the frame a KILL_VOICES stops it dead on. */
  keyOffAt: number;
  killAt: number;
  /** When its sample runs out at its pitch, for WAIT_FOR_ALL_VOICES: a looping sample's is its key-off. */
  endsAt: number;
  /** Tone flags bit 0: into the reverb; bit 4: into the reverb only (the dry mix's VMIXL/VMIXR bits cleared). */
  reverb: boolean;
  /** LATER 1218: the tone it keyed (`RenderedSound.tones`). */
  tone: Tone;
  dry: boolean;
}

interface Handler {
  sound: number;
  countdown: number;
  nextGrain: number;
  done: boolean;
  /** The play call's volume (0..0x400), or a child's share of its parent's; the sound's (or child spec's) own Vol. */
  appVolume: number;
  origVolume: number;
  curVolume: number;
  curPan: number;
  curPb: number;
  curPm: number;
  regs: number[];
  skipGrains: boolean;
  grainsToPlay: number;
  grainsToSkip: number;
  parent: Handler | null;
}

const param8 = (g: Grain, i: number): number => (((g.arg >> (8 * i)) & 0xff) << 24) >> 24;

/**
 * The VAG offsets of every sample sound `index` can start (LATER 730, the page's warm-up): each TONE and TONE2 grain's
 * tone, on every branch (a RAND_PLAY's every pick, every marker's run), and its STARTCHILDSOUND children's, read as
 * `renderSound` reads them. A static walk: what a play starts is a subset. Empty for a sound the bank lacks.
 */
export function soundSampleOffsets(bank: SoundBank, index: number): Set<number> {
  const out = new Set<number>(), seen = new Set<number>();
  const walk = (i: number): void => {
    if (seen.has(i)) return;
    seen.add(i);
    for (const g of bank.sounds[i]?.grains ?? []) {
      const tone = bankTone(bank, g);
      if (tone) out.add(tone.sampleOffset);
      if (g.type === GRAIN.STARTCHILDSOUND && g.arg + 16 <= bank.grainData.byteLength) {
        walk(new DataView(bank.grainData.buffer, bank.grainData.byteOffset + g.arg, 16).getInt32(12, true));
      }
    }
  };
  walk(index);
  return out;
}

/**
 * Renders sound `index` of `bank` from its first grain until its grains and voices are done. The buffers are the
 * console's mix of that sound alone, as floats of full scale.
 */
export function renderSound(bank: SoundBank, index: number, samples: SampleCache, options: RenderOptions = {}): TonedSound {
  return renderSoundCore(bank, index, samples, options);
}

interface LoopFold { frames: number; fadeFrames: number }

function renderSoundCore(bank: SoundBank, index: number, samples: SampleCache, options: RenderOptions, fold?: LoopFold): TonedSound {
  const random = options.random ?? Math.random;
  const rand = (): number => Math.floor(random() * 0x8000);   // rand(): 0..RAND_MAX, RAND_MAX 0x7fff
  const state = options.state ?? new Map<string, number>();
  const maxFrames = Math.round((options.maxSeconds ?? MAX_RENDER_SECONDS_PLACEHOLDER) * OUTPUT_RATE);
  const framesPerTick = OUTPUT_RATE / TICK_HZ;
  const sound = bank.sounds[index];
  if (!sound) throw new Error(`bank ${bank.name}: no sound ${index}`);
  const voices: Voice[] = [];
  const handlers: Handler[] = [];
  const started: number[] = [];
  let frame = 0;

  const makeHandler = (i: number, snd: BankSound, vol: number, orig: number, pan: number, parent: Handler | null): Handler => ({
    sound: i, countdown: snd.grains[0]?.delay ?? 0, nextGrain: 0, done: snd.grains.length === 0,
    appVolume: vol, origVolume: orig, curVolume: Math.min(127, Math.max(0, (vol * orig) >> 10)), curPan: pan,
    curPb: parent?.curPb ?? 0, curPm: parent?.curPm ?? options.pitchMod ?? 0,
    regs: parent ? [...parent.regs] : [0, 0, 0, 0], skipGrains: false, grainsToPlay: 0, grainsToSkip: 0, parent,
  });
  const spawned: Handler[] = [];
  const normPan = (p: number): number => ((p % 360) + 360) % 360;
  const appVol = Math.max(0, Math.min(0x7fff, Math.round(options.vol ?? 0x400)));
  const appPan = options.pan === undefined || options.pan === PAN_RESET ? sound.pan : normPan(options.pan);
  handlers.push(makeHandler(index, sound, appVol, sound.vol, normPan(appPan), null));

  const globals = options.globals ?? [];
  const modifier = options.modifier === undefined ? 0x400 : options.modifier;
  const globalReg = (i: number): number => globals[i] ?? 0;   // 0-based: global 1 is [0]
  const readReg = (h: Handler, reg: number): number => (reg < 0 ? globalReg(-reg - 1) : reg < 4 ? h.regs[reg]! : 0);
  const writeReg = (h: Handler, reg: number, value: number): void => {
    if (reg >= 0 && reg < 4) h.regs[reg] = Math.max(-128, Math.min(127, value));
  };
  const resolveVol = (h: Handler, vol: number): number => {
    if (vol >= 0) return vol;
    if (vol >= -4) return Math.max(0, h.regs[-vol - 1]!);
    if (vol === -5) return rand() % 0x7f;
    return Math.max(0, globalReg(-vol - 6));
  };
  const resolvePan = (h: Handler, pan: number): number => {
    if (pan < 0) {
      if (pan === -5) return rand() % 360;
      pan = idiv(360 * (pan >= -4 ? h.regs[-pan - 1]! : globalReg(-pan - 6)), 127);
    }
    return normPan(pan);
  };

  const startTone = (h: Handler, tone: Tone): void => {
    const sample = samples.get(tone.sampleOffset);
    if (!sample) return;
    const v9 = (60 << 7) + 0 + h.curPm;   // the handler's note 60, fine 0 (the mixer's Handler defaults)
    const v7 = h.curPb >= 0 ? idiv(tone.pbHigh * (h.curPb * 128), 0x7fff) + v9 : idiv(tone.pbLow * (h.curPb * 128), 0x8000) + v9;
    const pitch = note2Pitch(tone.centerNote, tone.centerFine, idiv(v7, 128), v7 % 128);
    const [l, r] = makeVolume(127, 0, h.curVolume, h.curPan, resolveVol(h, tone.vol), resolvePan(h, tone.pan));
    const step = pitch / 4096;
    voices.push({
      handler: h, sample, step, pos: 0, left: groupStage(l, modifier), right: groupStage(r, modifier),
      env: new Envelope(tone.adsr1, tone.adsr2), start: frame, keyOffAt: Infinity, killAt: Infinity,
      reverb: (tone.flags & 1) !== 0, dry: (tone.flags & 0x10) === 0, tone,
      endsAt: sample.loops || step <= 0 ? Infinity : frame + Math.ceil(sample.pcm.length / step),
    });
    started.push(tone.sampleOffset);
  };
  const keyOff = (h: Handler): void => {
    for (const v of voices) if (v.handler === h && v.keyOffAt === Infinity) { v.keyOffAt = frame; v.endsAt = Math.min(v.endsAt, frame); }
  };
  const slotKey = (h: Handler, grain: number): string => `${bank.name}:${h.sound}:${grain}`;
  const gotoMarker = (h: Handler, snd: BankSound, target: number): void => {
    const i = snd.grains.findIndex((g) => g.type === GRAIN.MARKER && param8(g, 0) === target);
    if (i >= 0) h.nextGrain = i - 1;
  };
  const voicesPlaying = (h: Handler): boolean => voices.some((v) => v.handler === h && frame < Math.min(v.endsAt, v.killAt));
  const childSpec = (g: Grain): { vol: number; soundId: number } | null => {
    if (g.arg + 16 > bank.grainData.byteLength) return null;
    const dv = new DataView(bank.grainData.buffer, bank.grainData.byteOffset + g.arg, 16);
    return { vol: dv.getInt32(0, true), soundId: dv.getInt32(12, true) };
  };

  const doGrain = (h: Handler, snd: BankSound, g: Grain): number => {
    switch (g.type) {
      case GRAIN.TONE: case GRAIN.TONE2: { const t = bankTone(bank, g); if (t) startTone(h, t); break; }
      case GRAIN.STARTCHILDSOUND: {
        const spec = childSpec(g);
        const child = spec && bank.sounds[spec.soundId];
        if (spec && child && child.grains.length > 0) {
          // The mixer's startChild: the spec's volume (magnitude, 0..127) under the parent's app x orig / 127.
          const orig = Math.min(127, Math.abs(resolveVol(h, spec.vol)));
          spawned.push(makeHandler(spec.soundId, child, idiv(h.appVolume * h.origVolume, 127), orig, h.curPan, h));
        }
        break;
      }
      case GRAIN.STOPCHILDSOUND: {
        const spec = childSpec(g);
        for (const c of handlers) {
          if (c.parent !== h || !spec || c.sound !== spec.soundId) continue;
          c.done = true;
          for (const v of voices) if (v.handler === c) v.killAt = Math.min(v.killAt, frame);   // erased: stopped dead
        }
        break;
      }
      case GRAIN.RAND_DELAY: return rand() % ((g.arg & 0xffffff) + 1);
      case GRAIN.RAND_PB: h.curPb = idiv(param8(g, 0) * (idiv(0xffff * (rand() % 0x7fff), 0x7fff) - 0x8000), 100); break;
      case GRAIN.PB: { const pb = param8(g, 0); h.curPb = pb >= 0 ? idiv(0x7fff * pb, 127) : idiv(-0x8000 * pb, -128); break; }
      case GRAIN.ADD_PB: h.curPb = Math.max(-32768, Math.min(32767, h.curPb + idiv(0x7fff * param8(g, 0), 127))); break;
      case GRAIN.LOOP_END:
        for (let i = h.nextGrain - 1; i >= 0; i--) if (snd.grains[i]!.type === GRAIN.LOOP_START) { h.nextGrain = i - 1; break; }
        break;
      case GRAIN.LOOP_CONTINUE:
        for (let i = h.nextGrain + 1; i < snd.grains.length; i++) if (snd.grains[i]!.type === GRAIN.LOOP_END) { h.nextGrain = i; break; }
        break;
      case GRAIN.STOP: h.done = true; break;
      case GRAIN.RAND_PLAY: {
        const options_ = param8(g, 0), count = param8(g, 1);
        if (options_ <= 0) break;
        const key = slotKey(h, h.nextGrain);
        const previous = state.get(key) ?? param8(g, 2);
        let pick = rand() % options_;
        if (pick === previous && ++pick >= options_) pick = 0;
        state.set(key, pick);
        h.nextGrain += pick * count;
        h.grainsToPlay = count + 1;
        h.grainsToSkip = (options_ - 1 - pick) * count;
        h.skipGrains = true;
        break;
      }
      case GRAIN.PLAY_CYCLE: {
        const size = param8(g, 0), groupCount = param8(g, 1);
        if (size <= 0) break;
        const key = slotKey(h, h.nextGrain);
        const a = state.get(key) ?? param8(g, 2);
        state.set(key, a + 1 >= size ? 0 : a + 1);
        h.nextGrain += groupCount * a;
        h.grainsToPlay = groupCount + 1;
        h.grainsToSkip = (size - 1 - a) * groupCount;
        h.skipGrains = true;
        break;
      }
      case GRAIN.SET_REGISTER: writeReg(h, param8(g, 0), param8(g, 1)); break;
      case GRAIN.SET_REGISTER_RAND: {
        const lo = param8(g, 1), range = param8(g, 2) - lo + 1;
        if (range > 0) writeReg(h, param8(g, 0), (rand() % range) + lo);
        break;
      }
      case GRAIN.INC_REGISTER: writeReg(h, param8(g, 0), readReg(h, param8(g, 0)) + 1); break;
      case GRAIN.DEC_REGISTER: writeReg(h, param8(g, 0), readReg(h, param8(g, 0)) - 1); break;
      case GRAIN.ADD_REGISTER: writeReg(h, param8(g, 1), readReg(h, param8(g, 1)) + param8(g, 0)); break;
      case GRAIN.COPY_REGISTER: writeReg(h, param8(g, 1), readReg(h, param8(g, 0))); break;
      case GRAIN.TEST_REGISTER: {
        const value = readReg(h, param8(g, 0)), action = param8(g, 1), cmp = param8(g, 2);
        if (action === 0 ? value >= cmp : action === 1 ? value !== cmp : cmp >= value) h.nextGrain++;
        break;
      }
      case GRAIN.GOTO_MARKER: gotoMarker(h, snd, param8(g, 0)); break;
      case GRAIN.GOTO_RANDOM_MARKER: {
        const lo = param8(g, 0), range = param8(g, 1) - lo + 1;
        if (range > 0) gotoMarker(h, snd, (rand() % range) + lo);
        break;
      }
      case GRAIN.WAIT_FOR_ALL_VOICES:
        if (voicesPlaying(h)) { h.nextGrain--; return 1; }
        break;
      case GRAIN.ON_STOP_MARKER: h.nextGrain = snd.grains.length - 1; break;
      case GRAIN.KEY_OFF_VOICES: keyOff(h); break;
      case GRAIN.KILL_VOICES: for (const v of voices) if (v.handler === h) v.killAt = Math.min(v.killAt, frame); break;
      default: break;   // LFO, XREF, plugins, markers: not modelled (the header)
    }
    return 0;
  };

  const stepGrain = (h: Handler): void => {
    const snd = bank.sounds[h.sound]!;
    if (h.nextGrain < 0 || h.nextGrain >= snd.grains.length) { h.done = true; return; }
    const ret = doGrain(h, snd, snd.grains[h.nextGrain]!);
    if (h.skipGrains && --h.grainsToPlay === 0) { h.nextGrain += h.grainsToSkip; h.skipGrains = false; }
    h.nextGrain++;
    if (h.nextGrain >= snd.grains.length) { h.done = true; return; }
    if (h.nextGrain < 0) h.nextGrain = 0;
    h.countdown = snd.grains[h.nextGrain]!.delay + ret;
  };
  const runGrains = (h: Handler): void => { for (let guard = 0; h.countdown <= 0 && !h.done && guard < 256; guard++) stepGrain(h); };

  // The grains, tick by tick, until every handler is done (or the guard): a voice records the frame it starts on.
  // Children a grain starts join after the walk and run their first grains at once (the mixer's flushSpawned).
  const flush = (): void => {
    for (let guard = 0; spawned.length > 0 && guard < 64; guard++) {
      for (const c of spawned.splice(0)) { handlers.push(c); runGrains(c); }
    }
  };
  runGrains(handlers[0]!);
  flush();
  let tickAt = 0;
  while (handlers.some((h) => !h.done) && frame < maxFrames) {
    frame = Math.round((tickAt += framesPerTick));
    for (const h of handlers) {
      if (h.done) continue;
      h.countdown--;
      runGrains(h);
    }
    flush();
  }
  // A looping sample nothing keyed off is released at the guard -- or, for a loop, simply cut there.
  const cap = maxFrames;
  if (!options.loop) for (const v of voices) if (v.keyOffAt === Infinity && v.sample.loops) v.keyOffAt = cap;

  if (fold) return compactLoopMix(bank, voices, cap, fold, started);

  const mix = (allocate: (frames: number) => Float32Array): TonedSound => mixVoices(bank, voices, cap, options, started, allocate);
  return options.scratch ? options.scratch.use(mix) : mix(frames => new Float32Array(frames));
}

/** Scratch remains leased through final mixing and the caller's output allocator, including reentry. */
function mixVoices(bank: SoundBank, voices: Voice[], cap: number, options: RenderOptions, started: number[], allocate: (frames: number) => Float32Array): TonedSound {

  // The voices, sample by sample: the envelope, the linear interpolation, the pair.
  let length = options.loop ? cap : 0;
  const rendered: { v: Voice; l: Float32Array }[] = [];
  const tones: RenderedTone[] = [];
  const limit = options.loop ? cap : cap + OUTPUT_RATE;   // a one-shot's release after the cap still ends
  for (const v of voices) {
    const pcm = v.sample.pcm;
    // Browser storage adaptation: reserve only frames this voice can reach. Keep
    // the sample/envelope loop below unchanged. Pitch is an integer / 4096, so its
    // positions advance exactly on that binary grid; a non-looping sample cannot
    // write more than ceil(length / step) frames. Looping/zero-step voices retain
    // the render guard, and every voice also respects its existing KILL boundary.
    const sampleFrames = !v.sample.loops && v.step > 0 ? Math.ceil(pcm.length / v.step) : Infinity;
    const out = allocate(Math.max(0, Math.min(limit - v.start, v.killAt - v.start, sampleFrames)));
    let n = 0;
    for (; v.start + n < limit; n++) {
      if (v.start + n >= v.killAt) break;
      if (v.start + n === v.keyOffAt) v.env.keyOff();
      if (!v.env.tick()) break;
      let i0 = Math.floor(v.pos);
      if (i0 >= pcm.length) {
        if (v.sample.loops && v.sample.loopStart < pcm.length) { v.pos = v.sample.loopStart + (v.pos - pcm.length); i0 = Math.floor(v.pos); }
        else break;
      }
      const i1 = Math.min(i0 + 1, pcm.length - 1), frac = v.pos - i0;
      out[n] = (pcm[i0]! * (1 - frac) + pcm[i1]! * frac) * (v.env.level / 32767);
      v.pos += v.step;
    }
    rendered.push({ v, l: out.subarray(0, n) });
    tones.push({
      priority: v.tone.priority, flags: v.tone.flags, volume: v.handler.appVolume, group: bank.sounds[v.handler.sound]?.volGroup ?? 0,
      start: v.start / OUTPUT_RATE, end: (v.start + n) / OUTPUT_RATE,
    });
    if (!options.loop) length = Math.max(length, v.start + n);
  }
  const anySend = rendered.some(({ v }) => v.reverb);
  // Browser storage adaptation: identical voice membership guarantees identical per-channel arithmetic.
  // A dry-only or send-only voice keeps the ordinary separate stores, even when it happens to be silent.
  const identicalSend = anySend && rendered.every(({ v }) => v.dry === v.reverb);
  const output = length > 0 ? options.output?.(length, anySend, OUTPUT_RATE, identicalSend) : undefined;
  if (output) {
    // An external allocator must not return previously borrowed scratch: it will be overwritten on the next call.
    if ([output.left, output.right, output.sendLeft, output.sendRight].some(channel => channel && (options.scratch?.owns(channel.buffer) || rendered.some(({ l }) => l.buffer === channel.buffer)))) {
      throw new Error('Mix output overlaps voice scratch');
    }
    checkMixOutput(output, length, anySend, identicalSend);
  }
  const left = output?.left ?? new Float32Array(length), right = output?.right ?? new Float32Array(length);
  const sendLeft = anySend ? (output?.sendLeft ?? new Float32Array(length)) : null;
  const sendRight = anySend ? (output?.sendRight ?? new Float32Array(length)) : null;
  let peak = 0;
  for (const { v, l } of rendered) {
    const gl = v.left / 0x7ffe / 32768, gr = v.right / 0x7ffe / 32768;
    const m = Math.min(l.length, length - v.start);
    if (v.dry) {
      for (let n = 0; n < m; n++) { left[v.start + n]! += l[n]! * gl; right[v.start + n]! += l[n]! * gr; }
    }
    if (v.reverb && sendLeft && sendRight && sendLeft !== left) {
      for (let n = 0; n < m; n++) { sendLeft[v.start + n]! += l[n]! * gl; sendRight[v.start + n]! += l[n]! * gr; }
    }
  }
  for (let n = 0; n < length; n++) peak = Math.max(peak, Math.abs(left[n]!), Math.abs(right[n]!));
  return { left, right, sendLeft, sendRight, sampleRate: OUTPUT_RATE, voices: voices.length, tones, samples: started, peak };
}

/** Browser storage adaptation: a loop's length is known before mixing. Keep its compact head and fade tail,
 * round every voice sample as the former Float32 scratch did, then mix in the same voice order. No per-voice
 * PCM or second full-loop copy is retained. The tail is dropped after the unchanged crossfade. */
function compactLoopMix(bank: SoundBank, voices: Voice[], frames: number, fold: LoopFold, started: number[]): TonedSound {
  const anySend = voices.some(v => v.reverb), headFrames = Math.min(frames, fold.frames);
  const channels = (length: number): MixOutput => ({ left: new Float32Array(length), right: new Float32Array(length),
    sendLeft: anySend ? new Float32Array(length) : null, sendRight: anySend ? new Float32Array(length) : null });
  const head = channels(headFrames), tail = channels(frames - headFrames);
  const tones: RenderedTone[] = [];                                  // LATER 1218 (merged with the compact loop mix)
  for (const v of voices) {
    const pcm = v.sample.pcm, gl = v.left / 0x7ffe / 32768, gr = v.right / 0x7ffe / 32768;
    let n = 0;
    for (; v.start + n < frames; n++) {
      if (v.start + n >= v.killAt) break;
      if (v.start + n === v.keyOffAt) v.env.keyOff();
      if (!v.env.tick()) break;
      let i0 = Math.floor(v.pos);
      if (i0 >= pcm.length) {
        if (v.sample.loops && v.sample.loopStart < pcm.length) { v.pos = v.sample.loopStart + (v.pos - pcm.length); i0 = Math.floor(v.pos); }
        else break;
      }
      const i1 = Math.min(i0 + 1, pcm.length - 1), frac = v.pos - i0;
      const sample = Math.fround((pcm[i0]! * (1 - frac) + pcm[i1]! * frac) * (v.env.level / 32767));
      v.pos += v.step;
      const at = v.start + n, target = at < headFrames ? head : tail, i = at < headFrames ? at : at - headFrames;
      if (v.dry) { target.left[i]! += sample * gl; target.right[i]! += sample * gr; }
      if (v.reverb && target.sendLeft && target.sendRight) { target.sendLeft[i]! += sample * gl; target.sendRight[i]! += sample * gr; }
    }
    tones.push({
      priority: v.tone.priority, flags: v.tone.flags, volume: v.handler.appVolume, group: bank.sounds[v.handler.sound]?.volGroup ?? 0,
      start: v.start / OUTPUT_RATE, end: (v.start + n) / OUTPUT_RATE,
    });
  }
  // Metadata describes the original mix before folding, including its tail.
  let peak = 0;
  for (const pair of [head, tail]) for (let i = 0; i < pair.left.length; i++) peak = Math.max(peak, Math.abs(pair.left[i]!), Math.abs(pair.right[i]!));
  for (const key of ['left', 'right', 'sendLeft', 'sendRight'] as const) {
    const x = head[key], end = tail[key];
    if (!x || !end) continue;
    for (let i = 0; i < fold.fadeFrames && i < end.length && i < x.length; i++) {
      const t = i / fold.fadeFrames;
      x[i] = x[i]! * Math.sin((t * Math.PI) / 2) + end[i]! * Math.cos((t * Math.PI) / 2);
    }
  }
  return { ...head, sampleRate: OUTPUT_RATE, voices: voices.length, tones, samples: started, peak };
}

/**
 * A looping sound (a bed, an emitter) rendered `seconds + fade` long and folded -- its last `fade` seconds crossed
 * equal-power into its first -- so the buffer repeats with no seam. The console runs such a sound's grains for ever;
 * a buffer of a few seconds' worth repeats past notice (the page's `LOOP_SECONDS_PLACEHOLDER`).
 */
export function renderLoop(bank: SoundBank, index: number, samples: SampleCache, seconds: number, fade: number, options: RenderOptions = {}): RenderedSound {
  const loopFrames = Math.round(seconds * OUTPUT_RATE), fadeFrames = Math.round(fade * OUTPUT_RATE);
  const mixOptions = { ...options, vol: options.vol ?? 0x400, pan: options.pan ?? 0, loop: true, maxSeconds: seconds + fade };
  // A supplied allocator keeps its existing callback timing and ownership contract. Invalid durations keep
  // the former validation/exception path; the compact path accepts only finite nonnegative lengths.
  if (!options.output && Number.isFinite(seconds + fade) && seconds >= 0 && fade >= 0) {
    return renderSoundCore(bank, index, samples, mixOptions, { frames: loopFrames, fadeFrames });
  }
  const r = renderSound(bank, index, samples, mixOptions);
  const fold = (x: Float32Array | null): Float32Array | null => {
    if (!x) return null;
    const y = x.slice(0, loopFrames);
    for (let i = 0; i < fadeFrames && loopFrames + i < x.length; i++) {
      const t = i / fadeFrames;
      y[i] = x[i]! * Math.sin((t * Math.PI) / 2) + x[loopFrames + i]! * Math.cos((t * Math.PI) / 2);
    }
    return y;
  };
  return { ...r, left: fold(r.left)!, right: fold(r.right)!, sendLeft: fold(r.sendLeft), sendRight: fold(r.sendRight) };
}

/**
 * One turn of a sound that only loops its tones -- LOOP_START, tones and waits, LOOP_END -- in ticks of `TICK_HZ`; null for
 * any other, and for one whose wait is random (a RAND_DELAY of 0 adds nothing: `rand() % 1`).
 */
export function loopCycleTicks(sound: BankSound): number | null {
  const end = sound.grains.findIndex((g) => g.type === GRAIN.LOOP_END);
  if (sound.grains[0]?.type !== GRAIN.LOOP_START || end < 0) return null;
  const turn = sound.grains.slice(0, end + 1);
  const fixed = turn.slice(1, -1).every((g) => g.type === GRAIN.TONE || g.type === GRAIN.TONE2 || (g.type === GRAIN.RAND_DELAY && (g.arg & 0xffffff) === 0));
  const ticks = turn.reduce((sum, g) => sum + g.delay, 0);
  return fixed && ticks > 0 ? ticks : null;
}

/**
 * Seconds from `elapsed` seconds into such a loop until its grains key their next tone (one due at `elapsed` has begun);
 * null when the turn is not fixed (`loopCycleTicks`) or keys none.
 */
export function loopNextTone(sound: BankSound, elapsed: number): number | null {
  const turn = loopCycleTicks(sound);
  if (turn === null) return null;
  const starts: number[] = [];
  let at = 0;
  for (const g of sound.grains) {
    at += g.delay;
    if (g.type === GRAIN.TONE || g.type === GRAIN.TONE2) starts.push(at);
    if (g.type === GRAIN.LOOP_END) break;
  }
  if (starts.length === 0) return null;
  const phase = (Math.max(0, elapsed) * TICK_HZ) % turn;
  return ((starts.find((s) => s > phase + 1e-6) ?? starts[0]! + turn) - phase) / TICK_HZ;
}

/** A release that must be silent by `seconds`: its curve as far as that, its last point 0; a shorter one as it is. */
export function cutRelease(release: ReleaseCurve, seconds: number): ReleaseCurve {
  if (seconds >= release.seconds) return release;
  const points = Math.max(2, Math.ceil(seconds * RELEASE_CURVE_HZ) + 1), curve = new Float32Array(points);
  for (let i = 0; i < points - 1; i++) {
    const x = ((i / (points - 1)) * seconds / release.seconds) * (release.curve.length - 1), i0 = Math.floor(x);
    curve[i] = release.curve[i0]! + ((release.curve[i0 + 1] ?? 0) - release.curve[i0]!) * (x - i0);
  }
  return { seconds, curve };
}

/**
 * Such a loop as exactly one turn of its grains (the third, so what rings over from the turn before is in it): repeated,
 * it is the grains running on, sample for sample. `renderLoop`'s fixed length would break the beat at its seam. Null when
 * the turn is not fixed (`loopCycleTicks`).
 */
export function renderLoopCycle(bank: SoundBank, index: number, samples: SampleCache, options: RenderOptions = {}): RenderedSound | null {
  const sound = bank.sounds[index], ticks = sound ? loopCycleTicks(sound) : null;
  if (ticks === null) return null;
  const frames = ticks * (OUTPUT_RATE / TICK_HZ);
  const r = renderSound(bank, index, samples, { ...options, vol: options.vol ?? 0x400, pan: options.pan ?? 0, loop: true, maxSeconds: (3 * frames) / OUTPUT_RATE });
  const third = (x: Float32Array | null): Float32Array | null => x && x.slice(2 * frames, 3 * frames);
  return { ...r, left: third(r.left)!, right: third(r.right)!, sendLeft: third(r.sendLeft), sendRight: third(r.sendRight) };
}

/**
 * A loop whose first voice comes late -- the crickets' conductor waits `RAND_DELAY` up to 4000 ticks (16.7 s) before a
 * burst of chirps (a local register counts the burst: not a game register) -- rendered over `longSeconds` and halved to
 * 24 kHz so the buffer stays small; its reverb send is dropped. A loop that starts a voice in `seconds` is as `renderLoop`.
 */
export function renderLoopAtLeastOneVoice(bank: SoundBank, index: number, samples: SampleCache, seconds: number, fade: number,
  longSeconds: number, options: RenderOptions = {}): RenderedSound {
  const r = renderLoop(bank, index, samples, seconds, fade, options);
  if (r.voices > 0 || longSeconds <= seconds) return r;
  const long = renderLoop(bank, index, samples, longSeconds, fade, options);
  const half = (x: Float32Array): Float32Array => {
    const y = new Float32Array(Math.floor(x.length / 2));
    for (let i = 0; i < y.length; i++) y[i] = (x[2 * i]! + x[2 * i + 1]!) / 2;
    return y;
  };
  return { ...long, left: half(long.left), right: half(long.right), sendLeft: null, sendRight: null, sampleRate: OUTPUT_RATE / 2 };
}

/**
 * `FUN_00341a60`'s global register 2 (decomp 241580-241600): the listener's world y (`DAT_0048db48` +0x34) through the
 * mission's `elevation` (`FUN_002aca30`: 0 under the lower, 1 over the higher, linear between; the two swapped into
 * order), times 255 in single precision, **floored**, minus 128, clamped to a signed byte (0x341e48-0x341e74: mul.s ->
 * fptodp -> fdlibm `floor` 0x1b2de8 -> dpadd -128.0 -> dptoli; research 186 §3.2, V4 #26) -- `snd_SetSFXGlobalReg(2, x)`,
 * 989snd call 0x67, each frame. The outdoor beds of Foxhunt, Enowapi, Fish Hook, The Mixer and Requiem test it.
 */
export function globalRegister2(height: number, elevation: readonly [number, number]): number {
  const hi = Math.max(elevation[0], elevation[1]), lo = Math.min(elevation[0], elevation[1]);
  const f = height > hi ? 1 : height < lo ? 0 : hi - lo !== 0 ? (height - lo) / (hi - lo) : 0.5;
  return Math.max(-128, Math.min(127, Math.floor(Math.fround(Math.fround(f) * 255)) - 128));
}
