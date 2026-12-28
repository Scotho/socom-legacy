import { audioContextConstructor, audioGate, AudioGateWaiting } from '../audioGate';
import { pageAudioOutput } from '../audio';
import { gameMicrophoneOn, requestGameMicrophone, retryableMicrophoneError } from '../gameMicrophone';
import { myVoiceAllowed, streamerAllows, voiceFromOthers, type StreamerPlace } from '../streamerMode';
import type { PART_DEPS } from '../matchNet';
import type { NetClient } from '../net/client';
import { encodeVoiceUp } from '../net/voiceWire';
import type { NetPageDeps } from '../netPage';
import type { Headset } from './headset';
import { arrivalToDecoded, pageCountersPanel, spreadOf, voiceCountersText, type VoiceCountersPanel } from './voiceCounters';
import {
  createVoiceCodec, isVoiceSupported, VOICE_CAPTURE_PROCESSOR, VOICE_FRAME_SAMPLES_READING, VOICE_SAMPLE_RATE_READING, type VoiceCodec,
  type VoiceDecodeOn, type VoiceDecodeTimingClock, type VoiceDecodeWorkerPort, type WebCodecs,
} from './voiceCodec';
import { VOICE_JITTER_MS_PLACEHOLDER, VOICE_STALE_FRAME_MS_ADAPTATION, VoicePlayback, type VoiceAudioContext, type VoiceOutput, type VoicePlaybackDrops } from './voicePlayback';
import { expandTalkCue, TALK_CUE_RATE, toStereoFrames } from './talkCuePcm';
import { TALK_CUE_TABLE, TALK_CUE_TAIL_BYTE } from './talkCuePcmData';
import { pageVoiceReport, type VoiceCodecState, type VoiceContextState, type VoiceReporter, type VoiceReportOptions, type VoiceReportRead } from './voiceReport';
import { VoiceThrottleWatch } from './voiceThrottle';
import { pageVoiceDiag, VOICE_DIAG_GAP_BOUNDS_MS_ADAPTATION, VOICE_DIAG_TALK_GAP_MS_ADAPTATION, type VoiceSessionDiag } from './voiceDiag';
import { VoiceOutputKeeper, type KeptContext } from './outputKeeper';
import { micHoldFor, outputGroupOf, VOICE_HEAR_WITHOUT_HEADSET_OWNER, VOICE_MIC_HOLD_BLUETOOTH_ADAPTATION, VOICE_MIC_HOLD_MATCH_OWNER, type MicHoldClass } from './voiceHearHold';

/**
 * The page's voice client (SVC-20b-page, web sprint 20; research 226 §3): the part both matches mount -- `/testroom`
 * (`../main`) and the front end's (`../matchMount`), one switch (`../matchCore` `voice`, constraint 1). It takes:
 *
 * - **the talk flag**, each frame (`pad`): the talk input's (`./talkInput`), which the taunts part holds with the Chat
 *   menu it owns (`../matchTaunts`; one state machine, W20.R9);
 * - **the microphone**, through `requestGameMicrophone()` (the same saved-device source as `getGameMicrophone`) and
 *   only at the first talk press, never at the mount
 *   (constraint 6; STARTUP's line, `docs/roadmap/06-online-services.md:813-816`). Its constraints are the setup page's,
 *   taken as they are (W20.R14): research 170 §6.4's "noise suppression off" is not applied
 *   (`VOICE_CAPTURE_CONSTRAINTS_ADAPTATION`, note 226 §3). A null answer at the session's FIRST open -- the setup page's
 *   switch off, a refusal, a browser that will not open it without a user activation -- is the no-headset state
 *   (R170.11; W20.R15): no talk, no frame up, the room's frames dropped, and nothing retries (a null answer on a REOPEN
 *   after an earlier grant fails its press only, the room still heard: VOICE-REFUSAL-LATCH, at `open`); a microphone permission the browser already answers
 *   'denied' at the mount (`navigator.permissions`, which opens nothing) is the same state from the start.
 *   XBM browser adaptation: an explicit NotFoundError, NotReadableError or AbortError is a recoverable device failure,
 *   not a refusal; it fails this talk request only and the next talk request may try again. Before the
 *   first press the page plays the room's voice when the setup page's switch is on and the permission is not denied
 *   (`VOICE_LISTEN_BEFORE_PRESS_ADAPTATION`, note 226 §6: the original knew its headset at load; H87
 *   VOICE-LISTEN-ONLY's default is "no, as the original", the owner's). The track is let go
 *   `VOICE_MIC_HOLD_ADAPTATION` after the talk ends and opened again at the next press (VOICE-SOUND-LOSS), and
 *   stopped at `dispose` (the game session's end);
 * - **the capture**: an `AudioContext` at 8 000 Hz (the original's rate, `VOICE_SAMPLE_RATE_READING`; one at the
 *   browser's own rate where it refuses 8 kHz or will not join the microphone to it, which the worklet's collector
 *   resamples, `VOICE_RESAMPLE_ADAPTATION`), resumed, the worklet (`./captureWorklet`, loaded by URL), its 640-sample
 *   blocks encoded (`./voiceCodec`, SVC-21); the talk goes only once the context runs;
 * - **the floor**: `voiceTalk {on}` at each edge of the flag (the original's types 1 and 2, constraint 4), and one up
 *   frame (`encodeVoiceUp`: a u16 `seq`, four packets) for each four packets the codec hands out -- all it hands out at
 *   a block, in order, so a stall's backlog goes at once, a frame older than `VOICE_STALE_FRAME_MS_ADAPTATION` not
 *   sent and its `seq` spent (VOICE-2, research 226 §3.1) -- a block fed to it
 *   **only while** the flag is set and the room's floor entry for the page's channel (`voiceFloor`, W20.R6) names the
 *   page; the talk's end -- the release, the watchdog's, the entry no longer naming the page -- ends the codec's run
 *   (`endTalk`: its tail dropped, `VOICE_PACKET_GROUPING_ADAPTATION`, CLOSE-FIX-2);
 * - **the playback** (`./voicePlayback`): the room's frames (`voiceFrame`, `NetClient.onVoice`) decoded and played at
 *   HEADSET VOLUME through a small jitter buffer, a muted speaker's dropped before the decode (R170.6).
 *
 * A browser without WebCodecs Opus has no voice (W20.R3; H-next d): nothing is sent and nothing played.
 *
 * A browser safeguard (no original): the talk flag is the pad's, and a page that stops feeding `pad` -- a hidden tab,
 * whose frames stop while the capture runs on -- would leave it set; a block that finds no `pad` call within
 * `VOICE_TALK_WATCHDOG_ADAPTATION` ends the talk as a release would.
 */

/** The part's `NetPage` hooks, as `PART_DEPS.voice` lists them. */
export type MatchVoiceNetDeps = Required<Pick<NetPageDeps, (typeof PART_DEPS)['voice'][number]>>;

/** The browser spec's view of the part (`../hook` `voice()`). */
export interface VoiceState {
  /** Voice frames sent up. */
  sent: number;
  /** The room's voice frames played (scheduled). */
  heard: number;
  /** The speaker heard now: the last frame's, while the floor entry still names him; else null. */
  speaker: number | null;
  /** The page's channel's floor entry: its holder's member id, or null. */
  holder: number | null;
  /** RMS of the last block played. */
  toneLevel: number;
  /** False once the microphone was refused at the session's first open (or denied at the mount, or no codec), or the setup page's switch is off (no headset: no voice). */
  headset: boolean;
  /** MATCH-05: the page's channel as the room's floor entry names it (`voiceFloor.channel`), null before one: the HUD's icon. */
  channel: number | null;
  /** MATCH-05: the talk input's flag, as `pad` last had it (the HUD's talk icon: recording is the flag with the floor). */
  talking: boolean;
  /**
   * VOICE-LATE (B; research 226 §3.2): the speaker whose voice the page is playing now (`VoicePlayback.playing`), null
   * when none sounds -- what keeps the talker's mark lit while his voice is heard (`../hudVoice` `heardTalker`).
   */
  playing?: number | null;
  /** VOICE-LATE (A): the playback's context ran and was found suspended since (the suspended mark). */
  suspended?: boolean;
  /**
   * AD-14 (C92; research 227 §2.11): the room's last word on the page's own channel -- the channel and its member count,
   * the page included (`voiceMembers`, kept by `../net/client` `NetClient.voiceMembers`) -- the HUD's number
   * (`../hudVoice` `voiceCount`); null before the room's first.
   */
  members?: { channel: number; members: number } | null;
  /** VOICE-LATE (3): the page's voice drops so far, by why (`VoiceDropCounts`). */
  drops?: Readonly<VoiceDropCounts>;
  /** VOICE-LATE (6): a development build's per-frame timing of the room's frames (`VoiceTraceEntry`), oldest first; absent in a release build. */
  trace?: readonly VoiceTraceEntry[];
  /** VOICE-LATE-4 row 3 (`./voiceThrottle`): the room's frames have read throttled -- every build's, the warning asked once. */
  throttled?: boolean;
  /**
   * STREAMER-P1 (a browser adaptation, `../streamerMode`): the room's frames this page dropped before the decode because
   * Streamer mode's Voice from others refused their speaker here. Its own count, beside the drops: not posted. The client
   * always gives it; optional for a state made by hand.
   */
  streamer?: number;
  /**
   * STREAMER-P1 (IQ-229 F2, the controller's ruling (a); display only): the floor holder as the talker indicators may name
   * it -- null for a speaker Streamer mode's Voice from others refuses here, as if the floor were free (the page itself and
   * an allowed speaker as `holder`). `holder` stays the room's word for the voice's own rules. Absent on a state made by hand.
   */
  shownHolder?: number | null;
}

/**
 * VOICE-LATE (3; research 226 §3.2): the page's voice drops by why -- a playtest instrument (no original: the console's
 * voice had no buffer to drop from, research 170 §6.1), so the dev log tells drops from lateness. `stale`: the talker's
 * own frames not sent, older than `VOICE_STALE_FRAME_MS_ADAPTATION`; `backlog`: the room's frames dropped before the
 * decode, gone that stale before the decoder could take them (the codec's first ask; VOICE-LATE-3, research 226 §3.3:
 * no longer after the decode); `suspended`, `late`, `ahead`: the playback's (`VoicePlaybackDrops`).
 */
export interface VoiceDropCounts extends VoicePlaybackDrops { stale: number; backlog: number }

/** VOICE-LATE (6): one room frame's timing on the listener's page (the e2e's record; clock ms, the context's seconds). */
export interface VoiceTraceEntry {
  speaker: number; seq: number;
  /** When `voiceFrame` had it, ms on the client's clock; and when its decode ended (null: not decoded). */
  arrived: number; decoded: number | null;
  /** The playback context's clock and state at `place`, and the slot it gave (null: none). */
  ctxTime: number | null; state: string | null; at: number | null;
  outcome: 'played' | 'suspended' | 'late' | 'ahead' | 'backlog' | 'dropped';
}

/**
 * VOICE-LATE (6): the trace's length, frames -- three of the room's 10 s talks (the recording cap,
 * `packages/match/src/voiceFloor.ts` `VOICE_FLOOR_HOLD_READING.recordMs`; W20.R5) at the original's 12.5 frames a
 * second (80 ms each, R170.12). A playtest instrument's bound (no original), a development build's only.
 */
export const VOICE_TRACE_FRAMES = 3 * 10 * (VOICE_SAMPLE_RATE_READING / VOICE_FRAME_SAMPLES_READING);

/**
 * VOICE-LATE (3): the dev log's period, ms -- the server's own drop line is once a second (`server.ts` `resetRates`),
 * and the page's says the same window. A playtest instrument (no original); a line only when a count moved.
 */
export const VOICE_LOG_PERIOD_MS = 1000;

/** The capture's AudioWorklet node, as the client uses it (the page's `AudioWorkletNode`; a test's fake). */
export interface VoiceWorkletNode {
  port: { onmessage: ((e: { data: unknown }) => void) | null };
  connect(to: unknown): unknown;
  disconnect(): void;
}

export interface MatchVoiceDeps {
  /** The page's match: its client sends the talk and the frames, and its id is the floor entry's own. */
  net(): { client: Pick<NetClient, 'id' | 'send' | 'sendVoice'> } | null;
  /** The four option masters (`../audio` `GameAudio.getTuners`, the match's tuner source): HEADSET VOLUME. */
  tuners(): { headset: number };
  /**
   * TALK-CUE-PCM (MISSION OT.R146): the original's talk-cue table (`./talkCuePcm`); absent, the page's
   * (`./talkCuePcmData` `TALK_CUE_TABLE`); null, none -- the public edition, whose page plays no talk cue.
   */
  talkCueTable?: Uint8Array | null;
  /** TALK-CUE-PCM: the byte past the table the reversed cue plays first; absent, the page's (`TALK_CUE_TAIL_BYTE`); null, a silent first sample. */
  talkCueTail?: number | null;
  /** The game's microphone; absent, `requestGameMicrophone()` (`../gameMicrophone`), retaining recoverable device errors. */
  microphone?(): Promise<MediaStream | null>;
  /** The setup page's "Use in game" switch; absent, `gameMicrophoneOn()`. */
  microphoneOn?(): boolean;
  /** WebCodecs (`./voiceCodec`); absent, the page's. */
  webCodecs?: WebCodecs;
  /**
   * VOICE-LATE-4 row 2 (research 226 §3.5; `./voiceCodec` `VOICE_DECODE_WORKER_ADAPTATION`): makes the decode's worker.
   * Absent: the page's (`pageDecodeWorker`) when the page's own WebCodecs are used, none when `webCodecs` is given (a
   * test's fakes decode on the page, as they did). Null, or a factory that gives null or throws: the decode on the page.
   */
  decodeWorker?: (() => VoiceDecodeWorkerPort | null) | null;
  /**
   * An `AudioContext`: the capture's at 8 000 Hz, absent the page's gate (`../audioGate` `newContext`). Given, the playback makes one of its own
   * too (a test's seam, closed at `dispose`); absent, the playback plays on the page's one output (VOICE-LATE (A):
   * `../audio` `pageAudioOutput`, the game's context that the page's one unlock runs; research 226 §3.2).
   */
  audioContext?(options?: AudioContextOptions): VoiceAudioContext;
  /** VOICE-LATE (3): a dev-log line; absent, `console.info` in a development build, nothing in a release one. */
  log?(line: string): void;
  /**
   * VOICE-LATE-2 (1; research 226 §3.2, §6): where a development build shows the voice counters (`./voiceCounters`,
   * `VOICE_COUNTERS_ADAPTATION`, a playtest instrument); absent, the page's panel, which needs `?devmode`. Never
   * asked in a release build.
   */
  countersPanel?(): VoiceCountersPanel | null;
  /**
   * VOICE-LATE-3 (1; research 226 §3.3): the page's match socket URL -- its server takes the posted counters
   * (`./voiceReport`, `VOICE_REPORT_ADAPTATION`, a playtest instrument); absent or null, nothing is posted.
   */
  reportTo?(): string | null;
  /**
   * VOICE-LATE-3 (1): the posted counters' reporter, made at the client's first voice event, stopped at its `dispose`;
   * absent, the page's reporter (`./voiceReport`, which needs `?devmode`). Never asked in a release build.
   */
  report?(o: VoiceReportOptions): VoiceReporter | null;
  /**
   * E15 (`./voiceDiag`, `VOICE_DIAG_ADAPTATION`, a browser adaptation): the session's talk told once at `dispose` when it
   * had a press -- every build's, release too; absent, the page's beacon (`pageVoiceDiag`). Never throws into voice.
   */
  diag?: (d: VoiceSessionDiag) => void;
  /** The capture's worklet node; absent, the page's `AudioWorkletNode`. */
  workletNode?(ctx: VoiceAudioContext, name: string, options: AudioWorkletNodeOptions): VoiceWorkletNode;
  /** The worklet module's URL; absent, `./captureWorklet` as Vite bundles it (`?worker&url`). */
  workletUrl?(): Promise<string>;
  /** The microphone permission's state, asked once at the mount (opens nothing); absent, `navigator.permissions`'. */
  permission?(): Promise<PermissionState | null>;
  /** Milliseconds (the watchdog's clock); absent, `performance.now()`. */
  clock?(): number;
  /**
   * SVC-22b, the headset UX (`./headset`, research 226 §5): the microphone asked through it (its notice once, first),
   * a press with no headset told to it (its line once), and each block through its modulation stage before the encoder
   * (VOICE MODULATION in a round, C10). Absent, none of the three: the microphone asked bare, nothing said, no stage.
   * VOICE-LATE-4 row 3 (research 226 §3.6): `throttled`, told once the room's frames read throttled (`./voiceThrottle`).
   */
  headset?: Pick<Headset, 'microphone' | 'noHeadset' | 'modulate'> & Partial<Pick<Headset, 'throttled' | 'noCodec' | 'micRetry' | 'noMicHear' | 'audioWaiting'>>;
  /**
   * STREAMER-P1 (OT.R152; a browser adaptation, `../streamerMode`): where this voice is mounted -- the game lobby, or a
   * match (the default: the front end's match, the test room, the Xbox prototype). Streamer mode's Voice from others and
   * My voice read it; with the mode Off it changes nothing.
   */
  place?: StreamerPlace;
  /**
   * STREAMER-P1: whether a speaker (a room member id) is this player's friend or clan mate (`../socialSet`); absent, or
   * where a name cannot be trusted, false -- a stranger.
   */
  friendOrClan?(speaker: number): boolean;
  /**
   * VOICE-SOUND-LOSS (1): the microphone's release timer (`VOICE_MIC_HOLD_ADAPTATION`); absent, `setTimeout` /
   * `clearTimeout`. A test's runs by hand.
   */
  timer?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
  /** R145: the microphone's hold after a talk (`VOICE_MIC_HOLD_ADAPTATION`); absent, that. */
  micHold?: VoiceMicHold;
  /** VOICE-SOUND-LOSS (2): `navigator.mediaDevices`, for its devicechange; absent, the page's; null, none. */
  mediaDevices?: EventTarget | null;
  /** OT.R187: a page with no granted microphone still hears (`VOICE_HEAR_WITHOUT_HEADSET_OWNER`); absent, that. */
  hearWithoutHeadset?: boolean;
  /** OT.R188: the page's devices (`navigator.mediaDevices.enumerateDevices`), for the output's device group; absent, the page's; null, none. */
  enumerateDevices?: (() => Promise<readonly { kind: string; deviceId: string; groupId: string }[]>) | null;
  /** The fresh product review's #12: the page's events, for `pagehide`; absent, the page's own (`globalThis`); null, none. */
  pageEvents?: EventTarget | null;
  /**
   * VOICE-SOUND-LOSS (2; `./outputKeeper` `VOICE_OUTPUT_KEEP_ADAPTATION`): the output context kept running; absent, the
   * page's one output (`../audio` `pageAudioOutput`, the game's context), or none where `audioContext` is a test's.
   */
  outputContext?(): KeptContext | null;
  /** VOICE-SOUND-LOSS (2): asks the output to resume; absent, the page's own path (`pageAudioOutput().resumeIfAllowed`). */
  resumeOutput?(ctx: KeptContext): void;
}

export interface MatchVoice {
  /** The room's floor entry and voice frames (`PART_DEPS.voice`). */
  netDeps(): MatchVoiceNetDeps;
  /** Each frame: the talk input's flag (`../matchTaunts` `pad`'s `talk`); the playback's gain follows the tuner. */
  pad(talk: boolean): void;
  state(): VoiceState;
  /** STREAMER-P1 (IQ-229 F2): whether Streamer mode lets this speaker be heard and shown here (the page itself always). */
  allows?(speaker: number): boolean;
  /** The local mute (R170.6: the listener's; the room is told nothing). */
  mute(id: number, on: boolean): void;
  /** MATCH-05: whether `id` is muted (TEAMMATES > MUTE ON:OFF's label, `FUN_0022f530` D:L81429-81436). */
  muted(id: number): boolean;
  /**
   * MATCH-05: the Chat menu's RADIO rows (W20.R4): `voiceRadio {on}` (RADIO ON:OFF, `FUN_0022f880` D:L81534-81553) or
   * `{active}` 0..2 (ACTIVE CHANNEL, `FUN_0022f950` D:L81576-81592, which takes 0..2 only: anything else is not sent).
   * The room computes the channel and tells it back (`voiceFloor`).
   */
  radio(ask: { on: boolean } | { active: 0 | 1 | 2 }): void;
  /** The game session's end: the talk let go, the track stopped, both contexts and the codec closed; nothing sent after. */
  dispose(): void;
}

/**
 * The talk's watchdog, ms: a capture block that comes this long after the last `pad` call ends the talk (a browser
 * adaptation with no original: the console polled its pad every frame; the page's frames stop in a hidden tab). One
 * second (CLOSE-FIX-3, `docs/plans/briefs/2026-10-08-s20-close-fix-3.md`; note 226 §6): at 100 ms a frame of the
 * talker's page that hitched under load (three scenes on a software renderer, the browser window's run of 2026-10-08)
 * ended a talk still held; at 1 000 ms that run passed. A hidden tab's talk still ends within a second of its last frame,
 * inside the server's 10 s cap (W20.R5).
 */
export const VOICE_TALK_WATCHDOG_ADAPTATION = 1_000;

/**
 * VOICE-SOUND-LOSS (LATER 1623, v0.4.33 row 9; theories A and B): how long, ms, the microphone stays open after the talk
 * ends before its tracks are stopped and its capture closed -- **a browser adaptation with no original** (the console's
 * headset was always open and cost nothing). An open microphone holds a Bluetooth headset in its call profile (HFP: mono,
 * the game's stereo output lost) and Windows' communications ducking on, both until the browser lets go of it; players
 * lost all sound after a talk. The next press opens it again, as the session's first press does (the floor is asked
 * once the capture runs), so a press after a longer silence waits for the open the first press waited for; a press
 * inside the window finds it open and waits for nothing. The window covers a talker's run of short presses.
 */
export type VoiceMicHold = 'match' | number;
/**
 * R145 VOICE-MIC-HOLD (a browser adaptation; THE OWNER'S TASTE, on his board: the whole match / 60 s / 3 s): how long the
 * microphone is held after a talk -- 'match' keeps it open until the match ends or voice is turned off (`dispose`), a
 * number of ms lets it go that long after the talk (LATER 1623's 3 s above). Nothing is sent unless talk is pressed,
 * whatever the hold. oneprovider_hub's read (agent-mail pilot/reads/voice-mic-reopen.md): a short hold reopens the mic on
 * nearly every press -- a Bluetooth headset's profile flip, lost first words, echo cancellation restarting. THE OWNER'S
 * VALUE, 2026-11-30 (the main controller's ruling 148 of that night -- not MISSION's OT.R148 -- in its window): "60 sec hol
 * dyeah'" -- 60 s (not yet verified with a Bluetooth headset). Voice switched off (the microphone setting, My voice) lets a held microphone go at the next frame (`pad`).
 * A `pagehide` (persisted or not) lets the microphone go at once, an open in flight included (the product review's #12,
 * Codex final F1; `onPageHide`); a held microphone gone dead (a track ended, the capture's context not running) is opened
 * again at the next press (#13). NOT handled: a MUTED (not ended) track is still re-used (the re-check's N3). None of it
 * tested in a browser.
 */
// OT.R188 (the owner, 2026-12-03, "Switch now, untested"; `./voiceHearHold`): this 60 s is now the call-profile mic's and the
// uncertain one's; a wideband mic on its own device is held for the match (`VOICE_MIC_HOLD_MATCH_OWNER`, the way back).
export const VOICE_MIC_HOLD_ADAPTATION: VoiceMicHold = 60_000;

/** One block's span, seconds (640 samples at 8 kHz, R170.12). */
const BLOCK_S = VOICE_FRAME_SAMPLES_READING / VOICE_SAMPLE_RATE_READING;

/** The up frame's sequence number after `seq`: a u16, wrapping at 65 536 (W20.R2). */
export const nextVoiceSeq = (seq: number): number => (seq + 1) & 0xffff;

/** The voice's link; AD-14: the room's `voiceMembers` as the client keeps it (absent on a link older than it, or a fake). */
type Link = Pick<NetClient, 'id' | 'send' | 'sendVoice'> & Partial<Pick<NetClient, 'voiceMembers'>>;

/**
 * VOICE-LATE-4 row 2 (`./voiceCodec` `VOICE_DECODE_WORKER_ADAPTATION`; research 226 §3.5): the page's decode worker,
 * registered as `../worker.ts`, `../movieWorker.ts` and `../discCopyWorker.ts` are, so a build bundles it. Made here,
 * not in `./voiceCodec`: the worker imports that module (as the capture's worklet does), and Vite refuses a worker that
 * imports the module that makes it. Null where the page has no `Worker` (the decode stays on the page).
 */
const pageDecodeWorker = (): VoiceDecodeWorkerPort | null =>
  typeof Worker === 'function'
    ? new Worker(new URL('./voiceDecodeWorker.ts', import.meta.url), { type: 'module' }) as unknown as VoiceDecodeWorkerPort
    : null;

/** The page's microphone permission, or null where the browser will not say (`permissions.query` missing or throwing). */
async function pagePermission(): Promise<PermissionState | null> {
  try {
    const permissions = globalThis.navigator?.permissions;
    return permissions ? (await permissions.query({ name: 'microphone' as PermissionName })).state : null;
  } catch {
    return null;
  }
}

/** VOICE-LATE-4 row 3's review F1: a codec's settled decode path (`VoiceCodec.decodePath`); a codec that does not say decodes on the page. */
const decodePathOf = (c: VoiceCodec | null): VoiceDecodeOn | null => (c === null ? null : c.decodePath ? c.decodePath() : 'page');

const stopTracks = (stream: MediaStream): void => {
  for (const t of stream.getTracks()) { try { t.stop(); } catch { /* already ended */ } }
};

/** VOICE-LATE-3 (1): a context's state as the posted counters name it (`VoiceContextState`); another word is 'none'. */
const CONTEXT_STATES: readonly string[] = ['running', 'suspended', 'closed', 'interrupted', 'none'];
const contextState = (state: string): VoiceContextState => (CONTEXT_STATES.includes(state) ? state as VoiceContextState : 'none');

export function mountVoice(d: MatchVoiceDeps): MatchVoice {
  // AUDIO-CONSTRUCT-GATE (`../audioGate`): the capture's context only once the device has answered (desktop Chromium; asked
  // before each, unless a context of the page runs); waiting, AudioGateWaiting -- the talk refused with its reason.
  const makeContext = d.audioContext ?? ((options?: AudioContextOptions): VoiceAudioContext => {
    if (!audioContextConstructor()) throw new Error('no AudioContext');
    const made = audioGate.newContext(options);
    if (!made) throw new AudioGateWaiting();
    return made as unknown as VoiceAudioContext;
  });
  const makeNode = d.workletNode
    ?? ((ctx: VoiceAudioContext, name: string, options: AudioWorkletNodeOptions) => new AudioWorkletNode(ctx as unknown as BaseAudioContext, name, options) as unknown as VoiceWorkletNode);
  const workletUrl = d.workletUrl ?? (async (): Promise<string> => (await import('./captureWorklet?worker&url')).default);
  const microphoneOn = d.microphoneOn ?? gameMicrophoneOn;
  const friendOrClanOf = (speaker: number): boolean => { try { return d.friendOrClan?.(speaker) ?? false; } catch { return false; } };
  // STREAMER-P1 (IQ-229 F2): the audio gate's answer, also the talker indicators' (the page itself always shown).
  const allows = (speaker: number): boolean => speaker === link()?.id || streamerAllows(voiceFromOthers(), place, friendOrClanOf(speaker));
  const bare = d.microphone ?? ((): Promise<MediaStream | null> => requestGameMicrophone());
  const microphone = d.headset ? (reopen: boolean): Promise<MediaStream | null> => d.headset!.microphone(bare, reopen) : (_reopen: boolean): Promise<MediaStream | null> => bare();
  // VOICE-LATE (A; research 226 §3.2): the playback on the page's one output -- the game's context, which the page's one
  // unlock runs (`GameAudio.unlockOn`: the disc page's click, every later pointer, key or touch, and a pad's frame once
  // the page has had an activation) -- never a context of voice's own that no gesture reaches; a test's context its own.
  const pageOutput: VoiceOutput = {
    context: () => (pageAudioOutput()?.context() ?? null) as unknown as VoiceAudioContext | null,
    resumeIfAllowed: () => { pageAudioOutput()?.resumeIfAllowed(); },
    owned: false,
  };
  const playback = new VoicePlayback(d.audioContext ? { context: () => makeContext(), owned: true } : pageOutput, () => d.tuners().headset);
  const clock = d.clock ?? ((): number => performance.now());
  const log = d.log ?? (import.meta.env.DEV ? (line: string): void => { console.info(line); } : (): void => undefined);
  /**
   * VOICE-LATE-2 (1): the counters on screen, a development build's only (`VOICE_COUNTERS_ADAPTATION`): a literal
   * `import.meta.env.DEV`, which a `vite build` folds away with the module; the page's panel also wants `?devmode`. The
   * panel is made at the client's first voice event (a floor entry held, a room frame, a talk press), so a page with no
   * voice -- a spec's `/testroom` that never talks -- never draws it over its frames.
   */
  const makePanel: (() => VoiceCountersPanel | null) | null = import.meta.env.DEV ? (d.countersPanel ?? pageCountersPanel) : null;
  /**
   * VOICE-LATE-3 (1): the counters posted to the server, a development build's only (`VOICE_REPORT_ADAPTATION`): the same
   * literal gate, which a `vite build` folds away with `./voiceReport`'s page half; the page's reporter wants `?devmode`.
   */
  const makeReport: ((o: VoiceReportOptions) => VoiceReporter | null) | null = import.meta.env.DEV ? (d.report ?? pageVoiceReport) : null;
  let panel: VoiceCountersPanel | null = null, reporter: VoiceReporter | null = null, voiced = false;
  /**
   * VOICE-LATE-4 row 1 (research 226 §3.4): the decoder's own per-packet time, kept inside the codec on the client's
   * clock while the reporter runs (so `?devmode`), a development build's only -- the same literal gate.
   */
  const decodeTiming: VoiceDecodeTimingClock | undefined = import.meta.env.DEV ? { now: clock, on: () => reporter !== null } : undefined;
  const voiceEvent = (): void => {
    if (voiced || disposed || (!makePanel && !makeReport)) return;
    voiced = true;
    panel = makePanel ? makePanel() : null;
    reporter = makeReport ? makeReport({ url: () => d.reportTo?.() ?? null, read: reportRead, clock }) : null;
  };
  /**
   * VOICE-LATE-4 row 3 (research 226 §3.6; `./voiceThrottle` `VOICE_THROTTLE_WARNING_ADAPTATION`): each room frame's
   * arrival-to-decoded into a fixed window -- in every build, a player's warning, not the development instrument -- and
   * the headset's warning asked the once it reads throttled. A read; nothing played changes.
   */
  const throttle = new VoiceThrottleWatch();
  /** VOICE-LATE (3): the talker's stale frames not sent, the room's frames dropped before the decode. */
  let stale = 0, backlog = 0;
  let streamerDropped = 0;                                          // STREAMER-P1: Voice from others' drops
  /**
   * LATER 1979 D (`./voiceDiag` v3): the listener's side -- the room's frames that reached the page, those dropped for
   * want of a headset, the frames a talker's run skipped, the talks, the gaps' buckets; each talker's last frame (its
   * arrival and seq) to tell a run's gap from a new talk.
   */
  let rx = 0, hearDrop = 0, lost = 0, talksHeard = 0;
  const gaps = [0, 0, 0, 0];
  const runs = new Map<number, { at: number; seq: number }>();
  const place: StreamerPlace = d.place ?? 'match';
  /** VOICE-LATE (6): a development build's per-frame trace of the room's frames, oldest first, `VOICE_TRACE_FRAMES` at most. */
  const trace: VoiceTraceEntry[] | null = import.meta.env.DEV ? [] : null;
  /** VOICE-LATE (3): the dev log's window -- its start, the longest gap between `pad` calls in it, the last line's counts. */
  let logAt = Number.NaN, frameMsMax = 0, logged = '';
  // The fix round: one snapshot, rebuilt only when a count moved -- the round's HUD reads `state()` every frame. The
  // counts only grow, so their sum moves exactly when one of them does.
  let dropsShot: Readonly<VoiceDropCounts> | null = null, dropsShotAt = -1;
  const drops = (): Readonly<VoiceDropCounts> => {
    const total = stale + backlog + playback.dropTotal();
    if (!dropsShot || dropsShotAt !== total) { dropsShot = Object.freeze({ stale, backlog, ...playback.drops() }); dropsShotAt = total; }
    return dropsShot;
  };

  let disposed = false;
  /** The microphone refused, or the capture could not open, at the session's FIRST open (or denied at the mount): no headset (W20.R15), for the session. A reopen's failure never sets it (VOICE-REFUSAL-LATCH). */
  let refused = false;
  /** LATER 23: refused for want of the codec (a browser without WebCodecs Opus): each press then says `noCodec`'s line. */
  let noCodec = false;
  let opening: Promise<void> | null = null;
  let stream: MediaStream | null = null;
  /** VOICE-SOUND-LOSS (1): the release timer after a talk, the microphone's opens and closes, the last capture's rate (the diag's). */
  let releaseTimer: unknown = null, micOpens = 0, micCloses = 0, captureRate: number | null = null;
  /**
   * OT.R188 and BT-MIC-HOLD: how the held mic is kept after a talk (`readHold`, `./voiceHearHold` `micHoldFor`): the
   * match, the 60 s, or a named Bluetooth mic's 3 s; 'timed' -- the 60 s -- until read, and after each release.
   */
  let holdClass: MicHoldClass = 'timed', holdReads = 0;
  /** The fresh product review's F1: this press was seen with the microphone setting off (counted and said once). */
  let pressedOff = false;
  /** Codex cx-voice-mic-hold-final F1: the page's hides; an open begun before the latest one completes nothing. */
  let hides = 0;
  const timer = d.timer ?? { set: (run: () => void, ms: number): unknown => setTimeout(run, ms), clear: (h: unknown): void => { clearTimeout(h as ReturnType<typeof setTimeout>); } };
  let capture: { ctx: VoiceAudioContext; source: { disconnect(): void }; node: VoiceWorkletNode } | null = null;
  /** Codex final2: the capture context still being set up (its worklet or resume awaited), closed at once by a release. */
  let pendingCtx: VoiceAudioContext | null = null;
  let codecAsk: Promise<VoiceCodec | null> | null = null;
  let codec: VoiceCodec | null = null;
  /** The talk input's flag, and whether `voiceTalk {on: true}` went (its `off` owed). */
  let talking = false;
  let talkSent = false;
  /** E15 (`./voiceDiag`): the session's presses, its first press and first frame sent (the client's clock), its floor asks and those let go ungranted. */
  let presses = 0, firstPressAt = Number.NaN, firstSentAt = Number.NaN, asks = 0, ungranted = 0, askGranted = false;
  let cueActive = false;
  /** The finish's review F2: a floor naming this client heard since the latest talk request -- a stale holder is no grant. */
  let grantFresh = false;
  let holder: number | null = null;
  let speaker: number | null = null;
  /** MATCH-05: the room's last `voiceFloor.channel` for this client. */
  let channel: number | null = null;
  let seq = 0, sent = 0, heard = 0;
  let client: Link | null | undefined;
  /** The last `pad` call (the watchdog's). */
  let lastPad = -Infinity;
  /** SVC-22b: the next block sent is a talk's first (the modulation stage starts afresh). */
  let firstBlock = true;
  /**
   * VOICE-2 (the review of 7e2c5902f): the last block's capture time, seconds on the capture context's clock. The
   * worklet puts out a block every 80 ms of that clock, so a block was captured no later than it came and no later
   * than 80 ms after the one before: the estimate is the lower of the two. A stall of the page's main thread delivers
   * its blocks late and together, each still 80 ms after the last; a suspended context stops its clock with the worklet.
   * Started again at each talk's press (the review of 3bb1a9ff9, low 1): the estimate only ever moves earlier, and a
   * quantum the worklet skips (`captureWorklet.ts`: no input channel) leaves it 16 ms early for good, so its error is
   * bounded to one talk, never every later talk silenced.
   */
  let capturedAt = Number.NaN;
  /**
   * VOICE-SOUND-LOSS (2; `./outputKeeper`): the output context resumed on a devicechange or a suspension, for the
   * session's life, counted for the diag. The page's output by default: the game's whole sound, not the voice's alone.
   */
  const keeper = new VoiceOutputKeeper({
    context: d.outputContext ?? ((): KeptContext | null => (d.audioContext ? null : pageAudioOutput()?.context() ?? null) as KeptContext | null),
    resume: d.resumeOutput ?? ((): void => { pageAudioOutput()?.resumeIfAllowed(); }),
    devices: d.mediaDevices !== undefined ? d.mediaDevices : (globalThis.navigator?.mediaDevices as EventTarget | undefined) ?? null,
    pressed: () => presses > 0,
  });
  // The permission already denied: no headset from the mount (the review's F5). Asking opens nothing.
  const askPermission = (): Promise<PermissionState | null> => (d.permission ?? pagePermission)().catch(() => null);
  void askPermission().then((state) => { if (state === 'denied') refused = true; });

  const link = (): Link | null => d.net()?.client ?? null;
  /** The no-headset state's line: LATER 23, a browser without the codec its own (`noCodec`), else `noHeadset`'s. */
  const hearWithoutHeadset = d.hearWithoutHeadset ?? VOICE_HEAR_WITHOUT_HEADSET_OWNER;
  // OT.R187: a refused page (no codec aside) with My voice on is told it hears but cannot talk (`noMicHear`)
  const sayNoHeadset = (): void => {
    if (noCodec && d.headset?.noCodec) d.headset.noCodec();
    else if (hearWithoutHeadset && refused && !noCodec && microphoneOn() && d.headset?.noMicHear) d.headset.noMicHear();
    else d.headset?.noHeadset();
  };
  const headset = (): boolean => !refused && microphoneOn();
  /** OT.R187: the room heard -- with a headset, or (the owner's switch) refused but neither codec-less nor My voice off. */
  const canHear = (): boolean => headset() || (hearWithoutHeadset && !noCodec && microphoneOn());
  const granted = (): boolean => holder !== null && holder === link()?.id;
  /** A new client (a reconnect, another match): the old room's entry and talk are not this one's. */
  const sync = (): void => {
    const c = link();
    if (c === client) return;
    client = c;
    holder = null; speaker = null; talkSent = false; channel = null;
    cueActive = false; grantFresh = false;
  };

  /**
   * TALK-CUE-PCM (MISSION OT.R146; research 170 s5.4; the read pilot/sound/read-talk-cue-pcm.md s4, reading, pending
   * review): the original's cue on the headset (`VoicePlayback.playCue`) -- the table forward when the held request is
   * granted (r0001 `FUN_0030ec10` D:L211145-211161; r0004 0x0032c418), reversed from index 2000 when the granted talk ends
   * (r0004 0x0032c6c0, 0x0032c9d0): a release, the floor lost, the room's 10 s cap. A press waiting for permission or
   * another talker, a release still asking, and no headset stay silent. No table (the public edition): no cue.
   */
  const cueTable = d.talkCueTable !== undefined ? d.talkCueTable : TALK_CUE_TABLE;
  const cueTail = d.talkCueTail !== undefined ? d.talkCueTail : TALK_CUE_TAIL_BYTE;
  const playTalkCue = (kind: 'grant' | 'reversed'): void => {
    if (!cueTable) return;
    try { playback.playCue(toStereoFrames(expandTalkCue(cueTable, cueTail, kind)), TALK_CUE_RATE); }
    catch { /* A missing/failed cue must never stop voice. */ }
  };
  /** The cue's edges: granted and recording -> the grant cue; that state ended (the floor lost, the cap) -> reversed. */
  const updateTalkCue = (): void => {
    const active = !disposed && talking && talkSent && headset() && capture?.ctx.state === 'running' && granted() && grantFresh;
    const start = active && !cueActive, stop = cueActive && !active;
    cueActive = active;
    if (start) { playTalkCue('grant'); return; }
    if (!stop) return;
    // TALK-CUE-PCM review F2: the microphone off or the capture suspended mid-talk resets with no cue, as the device's
    // re-open does (FUN_0030fef0 D:L211679-211683), and the old grant is no grant of the talk that follows.
    if (!headset() || capture?.ctx.state !== 'running') { grantFresh = false; return; }
    playTalkCue('reversed');
  };

  /** VOICE-LATE-3 (1): the codec's state, for the posted counters. */
  let codecState: VoiceCodecState = 'none';
  /** The codec, once: WebCodecs Opus asked of the browser first (W20.R3); null without it. */
  const getCodec = (): Promise<VoiceCodec | null> => codecAsk ??= (codecState = 'asking', isVoiceSupported(d.webCodecs).then((ok) => {
    // VOICE-LATE-2: the decode's recover test on the client's clock, at the jitter window (`VoiceDecodeRecover`)
    // VOICE-LATE-4 row 2: the decode in its worker where the page can start one (`VOICE_DECODE_WORKER_ADAPTATION`)
    const decodeWorker = d.decodeWorker !== undefined ? d.decodeWorker ?? undefined : d.webCodecs ? undefined : pageDecodeWorker;
    const c = ok && !disposed ? createVoiceCodec(d.webCodecs, { now: clock, afterMs: VOICE_JITTER_MS_PLACEHOLDER }, decodeTiming, decodeWorker) : null;
    codec = c;
    codecState = c ? 'ready' : 'unsupported';
    return c;
  }));

  /**
   * The floor asked (`voiceTalk {on: true}`). LATER 1979 O2 (R448; a browser adaptation): `early` asks it at a REOPEN's
   * press, while the microphone and its capture open, so the room's grant comes back during the open and not after it
   * (the reopen's wait and the grant's round trip no longer add up; voicediag R446: first frame later than 2 s in 22.5 %
   * of v0.4.34's sessions). Nothing is sent up before the capture runs, and the grant's cue waits for it
   * (`updateTalkCue`); a reopen that fails lets the floor go as soon as it settles (`pad`'s open). The session's FIRST open
   * asks only once its capture runs, as before: a permission prompt can stand for seconds, the floor held all the while.
   */
  const talkOn = (early = false): void => {
    if (talkSent || disposed || (!capture && !early)) return;
    link()?.send({ type: 'voiceTalk', on: true });
    talkSent = true;
    asks++; askGranted = false;                                  // E15: an ask, not yet granted
    grantFresh = false;                                          // F2: this request's grant is a floor heard from now on
    updateTalkCue();
  };
  const talkOff = (): void => {
    if (!talkSent) return;
    link()?.send({ type: 'voiceTalk', on: false });
    talkSent = false;
    if (!askGranted) ungranted++;                                // E15: let go with no grant heard after the ask
  };
  /** The talk let go (the release, the watchdog's): the floor's `off`, and the codec's run ended, its tail never sent. */
  const endTalk = (): void => {
    talking = false;
    // TALK-CUE-PCM: the release from the granted talk -- but the microphone switched off ends it silently, as the device's
    // re-open does (`updateTalkCue`'s reset, FUN_0030fef0 D:L211679-211683; Codex cx-r148-fix), the old grant no grant.
    if (cueActive && !disposed && headset()) playTalkCue('reversed');
    else if (cueActive) grantFresh = false;
    cueActive = false;
    talkOff();
    void codec?.endTalk();
    scheduleRelease();                                           // VOICE-SOUND-LOSS (1): the microphone let go later
  };

  /** VOICE-SOUND-LOSS (1): the capture's nodes off and its context closed. */
  const closeCapture = (): void => {
    if (!capture) return;
    const { ctx, source, node } = capture;
    node.port.onmessage = null;
    try { source.disconnect(); node.disconnect(); } catch { /* already */ }
    void ctx.close().catch(() => undefined);
    capture = null;
  };
  /** VOICE-SOUND-LOSS (1): the microphone's tracks stopped (counted) and the capture closed; the next press opens both again. */
  const releaseMic = (): void => {
    if (stream) { stopTracks(stream); micCloses++; }
    stream = null;
    holdClass = 'timed';                                // OT.R188 (review F1): the next mic is read afresh; until then, the 60 s
    if (pendingCtx) { const c = pendingCtx; pendingCtx = null; void c.close().catch(() => undefined); }   // Codex final2
    closeCapture();
  };
  const cancelRelease = (): void => {
    if (releaseTimer === null) return;
    timer.clear(releaseTimer);
    releaseTimer = null;
  };
  /**
   * OT.R188 and BT-MIC-HOLD (`./voiceHearHold`): how the held mic is kept -- read from its track's name and settings and
   * the output's device group after each open and at each devicechange; 'timed' (the 60 s) until read, and where uncertain.
   */
  const enumerate = d.enumerateDevices !== undefined ? d.enumerateDevices : (() => {
    const md = globalThis.navigator?.mediaDevices as { enumerateDevices?: () => Promise<MediaDeviceInfo[]> } | undefined;
    return md?.enumerateDevices ? () => md.enumerateDevices!() : null;
  })();
  const readHold = async (): Promise<void> => {
    const s = stream;
    if (!s || !VOICE_MIC_HOLD_MATCH_OWNER) return;
    const mine = ++holdReads;
    const track = (s.getAudioTracks?.() ?? s.getTracks?.() ?? [])[0] as { getSettings?: () => MediaTrackSettings; label?: string } | undefined;
    const set = track?.getSettings?.() ?? {};
    const devices = enumerate ? await enumerate().catch(() => []) : [];
    if (mine !== holdReads || stream !== s || disposed) return;
    const was = holdClass;
    holdClass = micHoldFor({
      rate: typeof set.sampleRate === 'number' ? set.sampleRate : null, micGroup: set.groupId || null, outGroup: outputGroupOf(devices),
      label: typeof track?.label === 'string' ? track.label : null,   // BT-MIC-HOLD: the one signal a real headset gave
    });
    // the match cancels a pending release; the 60 s or the 3 s starts one. Not held back by an open in flight (review F1): the timer checks it
    if (holdClass !== was && !talking) scheduleRelease();
  };
  const holdDevices = d.mediaDevices !== undefined ? d.mediaDevices : (globalThis.navigator?.mediaDevices as EventTarget | undefined) ?? null;
  const onHoldDevices = (): void => { void readHold(); };
  holdDevices?.addEventListener('devicechange', onHoldDevices);
  /** VOICE-SOUND-LOSS (1): the release, `VOICE_MIC_HOLD_ADAPTATION` after a talk's end, unless a press comes first. */
  const scheduleRelease = (): void => {
    cancelRelease();
    if (disposed || talking || (!stream && !capture)) return;   // an open still in flight schedules at its end
    // OT.R188: the match, bar a call-profile mic (the 60 s); BT-MIC-HOLD: a mic named as Bluetooth, 3 s
    const hold = d.micHold ?? (holdClass === 'match' ? 'match' : holdClass === 'bluetooth' ? VOICE_MIC_HOLD_BLUETOOTH_ADAPTATION : VOICE_MIC_HOLD_ADAPTATION);
    if (hold === 'match') return;                               // R145: held until the match ends (dispose)
    releaseTimer = timer.set(() => {
      releaseTimer = null;
      if (!disposed && !talking && !opening) releaseMic();
    }, hold);
  };

  /**
   * The fresh product review's #13: a held microphone that is no longer live -- a track ended (the permission revoked, the
   * device unplugged) or the capture's context not running -- is not re-used by a press: let go and opened again.
   */
  const heldDead = (): boolean =>
    (stream !== null && stream.getTracks().some((tr) => (tr as { readyState?: string }).readyState === 'ended'))
    || (capture !== null && capture.ctx.state !== 'running');
  /**
   * The fresh product review's #12: the page hidden (a persisted `pagehide` keeps the document, and its timers may not run
   * while it is parked) lets the microphone go at once -- a talk under way ends first; the next press opens it again.
   */
  const pageEvents = d.pageEvents !== undefined ? d.pageEvents
    : typeof (globalThis as { addEventListener?: unknown }).addEventListener === 'function' ? (globalThis as unknown as EventTarget) : null;
  const onPageHide = (): void => {
    if (disposed) return;
    hides++;                                            // Codex final F1: an open in flight is stale from here
    if (talking) endTalk();
    cancelRelease();
    releaseMic();                                       // an acquired track stopped now, even mid-open (and its unfinished context)
    opening = null;                                     // Codex final2: the stale open holds off no fresh one
  };
  pageEvents?.addEventListener('pagehide', onPageHide);

  /** A 640-sample 8 kHz block from the worklet, fed to the codec only while talking and granted; each four packets out, one up frame. */
  const block = (data: unknown, ctx: VoiceAudioContext): void => {
    if (data instanceof Float32Array) {
      const now = ctx.currentTime;
      capturedAt = Number.isFinite(capturedAt) ? Math.min(capturedAt + BLOCK_S, now) : now;
    }
    if (talking && clock() - lastPad > VOICE_TALK_WATCHDOG_ADAPTATION) endTalk();   // no pad: let go
    if (disposed || !(data instanceof Float32Array) || !talking || !granted() || !codec) return;
    const staged = d.headset ? d.headset.modulate(data, firstBlock) : data;
    firstBlock = false;
    void codec.encodeFrame(staged, capturedAt).then((frames) => {
      // VOICE-2: a stall's backlog sent now, in order, each frame its own seq -- but a frame older than
      // `VOICE_STALE_FRAME_MS_ADAPTATION` by the capture clock, whatever call it came out in, is not sent and its seq is
      // spent: its slot is silence at a listener still playing, and a listener whose buffer the stall drained starts
      // its new run on the oldest frame sent (the review of 7e2c5902f)
      for (const f of frames) {
        if (disposed || !talking || !granted()) return;
        const c = link();
        if (!c) return;
        if ((ctx.currentTime - f.capturedAt) * 1000 > VOICE_STALE_FRAME_MS_ADAPTATION) { seq = nextVoiceSeq(seq); stale++; continue; }
        c.sendVoice(encodeVoiceUp({ seq, packets: f.packets }));
        seq = nextVoiceSeq(seq);
        sent++;
        if (Number.isNaN(firstSentAt)) firstSentAt = clock();     // E15: the session's first frame sent
      }
    });
  };

  /** One capture context (`options`: the 8 kHz ask, or none: the browser's rate), resumed; false when disposed meanwhile. */
  const captureOn = async (s: MediaStream, options?: AudioContextOptions, stale: () => boolean = () => disposed): Promise<boolean> => {
    const ctx = makeContext(options);
    pendingCtx = ctx;                                   // Codex final2: closable by a release while it is set up
    const settled = (): void => { if (pendingCtx === ctx) pendingCtx = null; };
    try {
      await ctx.audioWorklet!.addModule(await workletUrl());
      if (stale()) { settled(); void ctx.close().catch(() => undefined); return false; }
      const source = ctx.createMediaStreamSource!(s);
      const node = makeNode(ctx, VOICE_CAPTURE_PROCESSOR, { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
      node.port.onmessage = (e) => { block(e.data, ctx); };
      source.connect(node);
      node.connect(ctx.destination);   // pulled by the graph; the processor writes nothing, so it is silent
      if (ctx.state !== undefined && ctx.state !== 'running') await ctx.resume?.();   // the review's F7: the talk waits for it
      if (stale()) { settled(); node.port.onmessage = null; void ctx.close().catch(() => undefined); return false; }
      settled();
      capture = { ctx, source, node };
      captureRate = typeof ctx.sampleRate === 'number' ? ctx.sampleRate : null;   // the diag's, kept past a release
      return true;
    } catch (e) {
      settled();
      void ctx.close().catch(() => undefined);
      throw e;
    }
  };

  /**
   * The capture at 8 000 Hz; where the browser refuses that context, or will not join the microphone to it (Firefox is
   * reported to refuse a source whose rate differs, note 226 §2), at the browser's own rate, which the worklet's
   * collector resamples (`VOICE_RESAMPLE_ADAPTATION`). Throws when neither opens.
   */
  const openCapture = async (s: MediaStream, stale?: () => boolean): Promise<boolean> => {
    try {
      return await captureOn(s, { sampleRate: VOICE_SAMPLE_RATE_READING }, stale);
    } catch (e) {
      if (e instanceof AudioGateWaiting) throw e;       // AUDIO-CONSTRUCT-GATE: a waiting ask is no refused rate -- no second try
      if (stale?.()) return false;
      return await captureOn(s, undefined, stale);
    }
  };

  /**
   * The first talk press: the codec, the microphone, the capture; then the talk, if still held. The codec is asked
   * first (the close review's F3): a browser without WebCodecs Opus has no voice (W20.R3; H-next d), so it never opens
   * the microphone -- no notice, no prompt -- and is the no-headset state, said once in its own words (H139; LATER 23:
   * `noCodec`, the microphone neither off nor refused).
   */
  const open = async (): Promise<void> => {
    const epoch = hides;
    const stale = (): boolean => disposed || hides !== epoch;   // Codex final F1: disposed, or the page hidden since
    const c = await getCodec();
    if (stale()) return;
    if (!c) { refused = true; noCodec = true; sayNoHeadset(); return; }
    /**
     * VOICE-SOUND-LOSS (the review's F1): a REOPEN after the release (`VOICE_MIC_HOLD_ADAPTATION`) that fails -- the
     * device held by another application, a Bluetooth profile switch under way -- fails its press only: the line said (once
     * a page, as ever), the next press asks again. Only the session's FIRST open is the session-long no-headset state
     * (W20.R15). VOICE-REFUSAL-LATCH (the controller, 2026-12-03, overturning R148's F1 "a permission now denied"): a
     * reopen refused with the permission now denied -- a re-prompt dismissed after an earlier grant (Firefox's temporary
     * block, Chrome's auto-block) -- fails its press only too; the page keeps hearing the room. voicediag (R446): the
     * share of sessions ending refused rose from ~11 % to ~19.5 % once the hold/release made reopens common.
     */
    const reopen = micOpens > 0;
    let s: MediaStream | null;
    try { s = await microphone(reopen); }
    catch (error) {
      // XBM browser adaptation: a missing/busy/interrupted device is not a permission refusal. Keep the
      // current talk request spent; only the next talk flag's rise retries, through the same permission and
      // saved-device path. The original held-button recording/cooldown cycle is unchanged.
      if (retryableMicrophoneError(error)) {
        if (!stale()) d.headset?.micRetry?.();
        return;
      }
      s = null;
    }
    if (stale()) { if (s) stopTracks(s); return; }
    if (!s) {
      if (!reopen) refused = true;
      return;
    }
    stream = s;
    micOpens++;                                         // VOICE-SOUND-LOSS (3): the diag's opens
    try {
      if (!await openCapture(s, stale)) { if (stream === s && hides !== epoch) releaseMic(); return; }
    } catch (e) {
      // Codex final3: a STALE open's capture failure (the page hidden, or disposed, since it began) touches nothing a fresh
      // open holds -- its own tracks stopped (already, by the hide's release, or here), no refusal, no line.
      if (stale()) { if (stream === s) { stopTracks(s); micCloses++; stream = null; } return; }
      if (e instanceof AudioGateWaiting) {
        // AUDIO-CONSTRUCT-GATE: the device has not answered: this press refused with the gate's line; no refusal latched,
        // the microphone let go, the next press asks again.
        d.headset?.audioWaiting?.();
        stopTracks(s);
        micCloses++;
        if (stream === s) stream = null;
        return;
      }
      if (!reopen) refused = true;                      // the capture would not open: the no-headset state (F1: a first open only)
      if (reopen) d.headset?.micRetry?.();              // VOICE-REFUSAL-LATCH (R448): a reopen's failure, its own line
      else sayNoHeadset();                              // SVC-22b (the review's F7): said at this press (OT.R187: the can-hear line)
      stopTracks(s);
      micCloses++;
      if (stream === s) stream = null;                  // only its own
      return;
    }
    if (stale()) { if (hides !== epoch && stream === s) releaseMic(); return; }   // only its own, never a fresh open's
    void readHold();                                    // OT.R188: the match hold or the 60 s, from the mic's signals
    if (talking) { talkOn(); updateTalkCue(); }       // LATER 1979 O2: an early ask's grant cue, now the capture runs
    else scheduleRelease();                             // VOICE-SOUND-LOSS (1): the talk ended while it opened
  };

  /**
   * A room's voice frame: dropped muted (before the decode) or without a headset; else decoded and played. VOICE-LATE
   * (1; research 226 §3.2): the decode is bounded -- a frame that reaches the decoder more than
   * `VOICE_STALE_FRAME_MS_ADAPTATION` after it came (the talker's own bound, applied up front: the jitter window and two
   * frames) is not decoded, counted `backlog`. VOICE-LATE-2: its packets go to the decoder on arrival (`./voiceCodec`
   * `VOICE_DECODE_PIPELINE_ADAPTATION`), not behind the frames before it, so only the codec's first ask holds one back.
   * VOICE-LATE-3 (research 226 §3.3): the bound is asked there only -- VOICE-LATE-2 asked it again when the decoder's
   * outputs came, which measured the decoder's own output time against a bound the rendered run's decoder came within
   * 5 ms of (315 ms), so a decoder a little later dropped every frame; a frame the decoder hands back late is the
   * playback's jitter buffer's to judge on the audio clock (`late`, `ahead`), as every frame is.
   */
  const voiceFrame: MatchVoiceNetDeps['voiceFrame'] = (down) => {
    sync();
    voiceEvent();   // VOICE-LATE-2 (1): the counters' panel, at the first voice event
    if (disposed || down.speaker === link()?.id) return;
    rx++;                                                          // LATER 1979 D: a room frame reached the page
    if (!canHear()) { hearDrop++; return; }                        // LATER 1979 D: the deaf page's drops, counted (OT.R187: a refused page hears)
    const arrived = clock();
    // LATER 1979 D: the run is followed for every frame a page with a headset receives -- before the mute and Streamer
    // gates (Codex F3: a suppressed frame is received, not lost). A talker silent past VOICE_DIAG_TALK_GAP_MS_ADAPTATION
    // starts a talk; inside a talk, the gap's bucket, and the seqs it skipped (a forward step on the u16 circle of at
    // most 64: a jump is no loss count)
    const run = runs.get(down.speaker);
    const newTalk = !run || arrived - run.at > VOICE_DIAG_TALK_GAP_MS_ADAPTATION;
    if (!run || newTalk) talksHeard++;
    else {
      const gap = arrived - run.at, step = ((down.seq - run.seq) & 0xffff);
      const bucket = VOICE_DIAG_GAP_BOUNDS_MS_ADAPTATION.findIndex((bound) => gap <= bound);
      gaps[bucket < 0 ? 3 : bucket]!++;
      if (step > 1 && step <= 64) lost += step - 1;
    }
    // review F3: an older (reordered) frame keeps the run's seq where it was, so the next frame counts no phantom loss
    // (a new talk always starts afresh: its seq may have restarted, a remount under the same id -- the delta review)
    const forward = !run || newTalk || (((down.seq - run.seq) & 0xffff) !== 0 && ((down.seq - run.seq) & 0xffff) < 0x8000);
    runs.set(down.speaker, { at: arrived, seq: forward ? down.seq : run.seq });
    if (playback.isMuted(down.speaker)) return;
    // STREAMER-P1 (a browser adaptation): Streamer mode's Voice from others, its own gate after the headset's (never the
    // microphone switch: that is the no-headset state, above); a refused speaker's frame dropped before the decode.
    if (!streamerAllows(voiceFromOthers(), place, friendOrClanOf(down.speaker))) { streamerDropped++; return; }
    const entry: VoiceTraceEntry | null = trace
      ? { speaker: down.speaker, seq: down.seq, arrived, decoded: null, ctxTime: null, state: null, at: null, outcome: 'dropped' }
      : null;
    if (trace && entry) { trace.push(entry); if (trace.length > VOICE_TRACE_FRAMES) trace.shift(); }
    const keep = (): boolean => {
      if (disposed || playback.isMuted(down.speaker)) return false;
      if (clock() - arrived <= VOICE_STALE_FRAME_MS_ADAPTATION) return true;
      backlog++;
      if (entry) entry.outcome = 'backlog';
      return false;
    };
    /**
     * VOICE-LATE-4 row 3's review F1: the decode's path when the frame is asked (`VoiceCodec.decodePath`; null while a
     * worker's open is unanswered). The throttle watch takes the frame only if it was asked on a settled path and came
     * back on the same one: a frame held by a worker still opening, or re-routed to the page by a fallback, measures
     * the path's start or its move, not a throttle.
     */
    let via: VoiceDecodeOn | null = null;
    void getCodec()
      .then((c) => {
        if (!c || disposed) return null;
        via = decodePathOf(c);
        return c.decodeFrame(down.packets, keep);                  // `keep`: before the decode only (VOICE-LATE-3)
      })
      .then((samples) => {
        if (!samples || disposed || playback.isMuted(down.speaker)) return;
        // VOICE-LATE-4 row 3: every build's, once -- on a settled path the frame stayed on (its review's F1)
        if (via !== null && via === decodePathOf(codec) && throttle.frame(clock() - arrived)) d.headset?.throttled?.();
        const played = playback.play(down.speaker, down.seq, samples);
        if (entry) {
          const p = playback.last;
          Object.assign(entry, { decoded: clock(), ctxTime: p.now, state: p.state, at: p.at, outcome: played ? 'played' : p.drop ?? 'dropped' });
        }
        if (!played) return;
        heard++;
        if (holder === down.speaker) speaker = down.speaker;
      });
  };

  /**
   * VOICE-LATE-3 (1): the client's state for a posted report of the last `windowMs` -- the panel's counts, arrival-to-decoded
   * over the window (the development build's trace), the playback context's state, the capture's rate, the codec's state,
   * the headset, the talk flag, the floor's holder. VOICE-LATE-4 row 1 (research 226 §3.4): the playback context's rate
   * beside the capture's, and the decoder's own per-packet time over the window with the packets it owes
   * (`./voiceCodec` `VoiceCodec.decodeTiming`, null without its timing); VOICE-LATE-4 row 2 (§3.5), the thread the
   * decode runs on (`VoiceCodec.decodeOn`). A read; it changes nothing.
   */
  const reportRead = (windowMs: number): VoiceReportRead => {
    const timing = codec?.decodeTiming?.(clock() - windowMs) ?? null;
    return {
      id: link()?.id ?? null, sent, heard, drops: drops(),
      arrivalToDecodedMs: trace ? arrivalToDecoded(trace, clock(), windowMs) : null,
      context: contextState(playback.contextState()), captureRate, codec: codecState,   // VOICE-SOUND-LOSS (the review's F2): the kept rate, as between talks
      headset: headset(), talking, holder,
      playbackRate: playback.contextRate(), decoderMs: timing ? spreadOf(timing.ms) : null,
      decodeOwed: timing?.owed ?? null, decodeOwedMax: timing?.owedMax ?? null, decodeQueueSize: timing?.queueSize ?? null,
      // VOICE-LATE-4 row 2's review F1: the thread the decode runs on (null before the codec exists)
      decodeOn: codec?.decodeOn?.() ?? null,
    };
  };

  /** VOICE-LATE (3): at a `pad` call, the dev log's line once a window has passed and a count moved since the last line. */
  const devLog = (t: number): void => {
    if (!Number.isFinite(logAt)) { logAt = t; logged = JSON.stringify(drops()); return; }
    if (t - logAt < VOICE_LOG_PERIOD_MS) return;
    logAt = t;
    const counts = drops(), key = JSON.stringify(counts);
    if (key !== logged) {
      logged = key;
      // VOICE-LATE-2 (1): arrival-to-decoded over the window, the development build's trace (absent in a release one)
      const decode = trace ? arrivalToDecoded(trace, t, VOICE_LOG_PERIOD_MS) : null;
      log(`voice: ${JSON.stringify({ drops: counts, heard, sent, frameMsMax: Math.round(frameMsMax), ...(decode ? { arrivalToDecodedMs: decode } : {}) })}`);
    }
    frameMsMax = 0;
  };

  return {
    netDeps: () => ({
      voiceFloor: (ev) => {
        sync();
        if (disposed) return;
        if (ev.holder !== null) voiceEvent();   // VOICE-LATE-2 (1): the counters' panel, at the first voice event
        if (ev.holder !== holder) playback.restart();                    // a new talk: a new run (the review's F1)
        // VOICE-LATE-2: another's talk over -- the decoder drained once, so a frame it still holds is handed back
        if (ev.holder !== holder && holder !== null && holder !== link()?.id) void codec?.drainDecode();
        if (holder !== null && holder === link()?.id && ev.holder !== holder) void codec?.endTalk();   // no longer ours: the codec's run ends
        // TALK-CUE-PCM review F1: a changed channel ends the granted talk through updateTalkCue's fall (the reversed cue):
        // the original clears the talk flag on a channel set (FUN_0030fcd0 D:L211590) and plays it the next tick.
        holder = ev.holder;
        grantFresh = ev.holder !== null && ev.holder === link()?.id;   // F2: the room's word on the floor, after the request
        if (talkSent && grantFresh) askGranted = true;                  // E15: this ask was granted
        channel = ev.channel;   // MATCH-05: the HUD's icon
        if (speaker !== null && ev.holder !== speaker) speaker = null;   // the HUD's rule is MATCH-05's: here only the entry
        updateTalkCue();
      },
      voiceFrame,
    }),
    pad: (asked) => {
      if (disposed) return;
      // STREAMER-P1 (a browser adaptation): My voice refuses the press here -- no capture, no voiceTalk, no frame, the
      // microphone never asked (as no press); a talk under way when it is refused is let go.
      // R148 (Codex cx-r148): the microphone setting gates the talk too -- switched off mid-talk, the talk ends (nothing more
      // encoded or sent) and the held microphone is let go below. A NEW press with the setting off is still a press (the
      // fresh product review's F1, headset.test "2a."): counted, and the no-headset line said (SVC-22b, once a page).
      const pressed = asked && myVoiceAllowed(place);
      const talk = pressed && microphoneOn();
      sync();
      const t = clock();
      if (Number.isFinite(lastPad)) frameMsMax = Math.max(frameMsMax, t - lastPad);   // VOICE-LATE (3): the page's frame, the probe
      lastPad = t;
      devLog(t);
      if (pressed && !talking && !pressedOff && !microphoneOn()) {
        pressedOff = true;
        voiceEvent();
        presses++;                                                 // E15: the press counted (the diag's 'off' row)
        if (Number.isNaN(firstPressAt)) firstPressAt = t;
        sayNoHeadset();
      }
      if (!pressed) pressedOff = false;
      // VOICE-LATE-2 (1): the counters on screen, a read of the state (a development build's panel only)
      if (panel && trace) panel.show(voiceCountersText({ sent, heard, drops: drops() }, arrivalToDecoded(trace, t, VOICE_LOG_PERIOD_MS)));
      playback.frame();
      keeper.watch();                                              // VOICE-SOUND-LOSS (2): the output's context followed
      if (talk && !talking) {
        voiceEvent();   // VOICE-LATE-2 (1): the counters' panel, at the first voice event
        talking = true;
        firstBlock = true;
        presses++;                                                 // E15: a press, the session's first timed
        if (Number.isNaN(firstPressAt)) firstPressAt = t;
        capturedAt = Number.NaN;                                   // VOICE-2: the capture estimate starts again with the talk
        cancelRelease();                                           // VOICE-SOUND-LOSS (1): a press inside the window keeps it open
        if (!headset()) { sayNoHeadset(); return; }   // SVC-22b: said once a page
        if (capture && !heldDead()) talkOn();
        else {
          if ((capture || stream) && !opening) releaseMic();       // the review's #13: a dead held microphone let go first
          // VOICE-SOUND-LOSS (1): one open at a time, and again after a release (the open let go once it settles)
          if (!opening) {
            const mine: Promise<void> = open().catch(() => undefined).finally(() => {
              if (opening !== mine) return;                        // review F1: a stale open (a pagehide since) touches no newer press
              opening = null;
              if (talkSent && !capture) talkOff();                 // LATER 1979 O2: an early ask whose open failed lets the floor go
            });
            opening = mine;
          }
          if (micOpens > 0) talkOn(true);                          // LATER 1979 O2: a reopen asks for the floor now, in parallel
        }
      } else if (!talk && talking) {
        endTalk();
        if (pressed) pressedOff = true;                            // Codex final F2: the held press is spent, not a new one
      }
      // R145 (Codex cx-r145 F1): voice switched off -- the microphone setting, or My voice refused (STREAMER-P1) -- lets a
      // held microphone go at once (no talk under way, no open in flight): never kept on, its device and the browser's
      // privacy indicator with it, past the player's word. An open in flight is let go at the first frame after it settles.
      if (!talking && !opening && (stream || capture) && (!microphoneOn() || !myVoiceAllowed(place))) { cancelRelease(); releaseMic(); }
      updateTalkCue();
    },
    state: () => ({
      sent, heard, speaker, holder, toneLevel: playback.toneLevel(), headset: headset(), channel, talking,
      playing: playback.playing(), suspended: playback.suspended(), members: link()?.voiceMembers ?? null, drops: drops(), ...(trace ? { trace } : {}),
      throttled: throttle.throttled(),
      streamer: streamerDropped,
      shownHolder: holder !== null && !allows(holder) ? null : holder,
    }),
    allows,
    mute: (id, on) => { playback.mute(id, on); },
    muted: (id) => playback.isMuted(id),
    radio: (ask) => {
      if (disposed) return;
      if ('active' in ask) {
        if (ask.active === 0 || ask.active === 1 || ask.active === 2) link()?.send({ type: 'voiceRadio', active: ask.active });
      } else if (typeof ask.on === 'boolean') link()?.send({ type: 'voiceRadio', on: ask.on });
    },
    dispose: () => {
      if (disposed) return;
      reporter?.stop();   // VOICE-LATE-3 (1): the last window posted, while the state is still the session's
      reporter = null;
      talkOff();
      disposed = true;
      talking = false;
      cueActive = false;
      // E15 (`./voiceDiag`): the session's talk, once, when it had a press -- read before the capture goes
      // (the review's low 1: the row built inside the try too, so no read of it can stop the teardown below)
      if (presses > 0 || rx > 0) {                     // LATER 1979 D: a session that heard voice tells its row too
        try {
          const out = keeper.counts(), played = playback.drops();
          const told: VoiceSessionDiag = {
            presses, firstSendMs: Number.isNaN(firstSentAt) ? null : firstSentAt - firstPressAt, sent, stale, asks, ungranted,
            headset: noCodec ? 'nocodec' : refused ? 'refused' : microphoneOn() ? 'ok' : 'off',
            codec: codecState, captureRate,
            // VOICE-SOUND-LOSS (3): the output, the devices and the microphone (`./outputKeeper`); the close below counted
            outEnd: contextState(out.endState), devicechanges: out.devicechanges, statechanges: out.statechanges, resumeAsks: out.resumeAsks,
            outSuspendedAfterPress: out.suspendedAfterPress, micOpens, micCloses: micCloses + (stream ? 1 : 0),
            // LATER 1979 D: the listener's side
            rx, hearDrop, heard, late: played.late, ahead: played.ahead, susp: played.suspended, backlog,
            lost, talks: talksHeard, gaps: [...gaps], outRate: playback.contextRate(),
          };
          (d.diag ?? pageVoiceDiag)(told);
        } catch { /* the instrument never stops voice */ }
      }
      cancelRelease();                                   // VOICE-SOUND-LOSS (1)
      pageEvents?.removeEventListener('pagehide', onPageHide);   // the review's #12
      keeper.dispose();                                  // VOICE-SOUND-LOSS (2)
      holdDevices?.removeEventListener('devicechange', onHoldDevices);   // OT.R188
      releaseMic();
      playback.close();
      codec?.close();
      codec = null;
      panel?.dispose();   // VOICE-LATE-2 (1): the counters' panel off the page with its client
    },
  };
}
