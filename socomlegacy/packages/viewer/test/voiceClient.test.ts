// @vitest-environment node
import { AudioGate, setAudioGate } from '../src/audioGate';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tunersOfVars } from '../src/audio';
import type { PadButton } from '../src/gamepad';
import { FRONT_END_CAPABILITIES, TESTROOM_CAPABILITIES } from '../src/matchCore';
import { PART_DEPS } from '../src/matchNet';
import type { ClientEvent } from '../src/net/protocol';
import { decodeVoiceUp, type VoiceDown } from '../src/net/voiceWire';
import { TalkInput, type TalkOptions } from '../src/voice/talkInput';
import { VOICE_CAPTURE_PROCESSOR, VOICE_FRAME_SAMPLES_READING, type WebCodecs } from '../src/voice/voiceCodec';
import { mountVoice, nextVoiceSeq, VOICE_MIC_HOLD_ADAPTATION, VOICE_TALK_WATCHDOG_ADAPTATION, type MatchVoiceDeps } from '../src/voice/voiceClient';
import { VOICE_MIC_HOLD_BLUETOOTH_ADAPTATION } from '../src/voice/voiceHearHold';
import { VOICE_JITTER_MS_PLACEHOLDER, VOICE_PLAYBACK_GAIN_OWNER, VOICE_SEQ_AHEAD_FRAMES_PLACEHOLDER, VoiceJitter } from '../src/voice/voicePlayback';
import { createHeadsetPage, mountHeadset, VOICE_MIC_NOTICE_PLACEHOLDER } from '../src/voice/headset';
import type { VoiceSessionDiag } from '../src/voice/voiceDiag';
import { resetStreamerCache, saveStreamerRow, setStreamerMode } from '../src/streamerMode';
import { Settings } from '@s2u/card';

/**
 * SVC-20b-page (web sprint 20, wave 2; research 226 §3): the page's voice client -- the microphone opened at the first
 * talk press through `getGameMicrophone` (a stub here), the 80 ms blocks encoded (SVC-21's codec over WebCodecs fakes)
 * and sent as voice frames only while the room's floor entry names this page, the room's frames decoded and played at
 * HEADSET VOLUME through a small jitter buffer, the local mute, and the one wiring both matches mount. Node has no
 * WebAudio, WebCodecs or microphone: every one of them is a fake. Unit tests only; no browser was opened.
 */

// ---- WebCodecs fakes (SVC-21's, compact): one packet per 20 ms; a packet [n, v x 100] decodes to 160 samples of v ----
// The encoder's packets come as Chromium 153's were seen to (CLOSE-FIX-2, note 226 §1): put out after `encode` returns,
// and a flush adds one more (one 640-sample frame flushed gave five); `flushes` counts the flushes.

class FakeAudioData {
  readonly sampleRate: number; readonly numberOfFrames: number; readonly data: Float32Array;
  constructor(init: { sampleRate: number; numberOfFrames: number; data: Float32Array }) {
    this.sampleRate = init.sampleRate; this.numberOfFrames = init.numberOfFrames; this.data = Float32Array.from(init.data);
  }
  copyTo(dest: Float32Array): void { dest.set(this.data.subarray(0, this.numberOfFrames)); }
  close(): void {}
}
class FakeChunk {
  readonly data: Uint8Array; readonly timestamp: number;
  constructor(init: { timestamp: number; data: Uint8Array }) { this.timestamp = init.timestamp; this.data = Uint8Array.from(init.data); }
  get byteLength(): number { return this.data.byteLength; }
  copyTo(dest: Uint8Array): void { dest.set(this.data); }
}
interface CodecInit { output: (out: never) => void; error: (e: Error) => void }
function webCodecs() {
  const counts = { encoded: 0, decoded: 0, flushes: 0 };
  class Encoder {
    private n = 0;
    constructor(readonly init: CodecInit) {}
    configure(): void {}
    private emit(tag: number): void { this.init.output(new FakeChunk({ timestamp: 0, data: Uint8Array.of(this.n++ & 0xff, tag & 0xff) }) as never); }
    encode(d: FakeAudioData): void {
      counts.encoded++;
      const tag = Math.round(d.data[0]! * 100);
      queueMicrotask(() => { for (let i = 0; i < d.numberOfFrames / 160; i++) this.emit(tag); });
    }
    async flush(): Promise<void> { counts.flushes++; await Promise.resolve(); this.emit(0xf0); }
    close(): void {}
    static async isConfigSupported(config: unknown) { return { supported: true, config }; }
  }
  /** VOICE-LATE-2: each packet's output a task after its `decode`, as a browser's decoder (the decode is pipelined); a flush only drains. */
  class Decoder {
    private closed = false;
    constructor(readonly init: CodecInit) {}
    configure(): void {}
    decode(c: FakeChunk): void {
      counts.decoded++;
      const data = new FakeAudioData({ sampleRate: 8000, numberOfFrames: 160, data: new Float32Array(160).fill((c.data[1] ?? 0) / 100) });
      queueMicrotask(() => { if (!this.closed) this.init.output(data as never); });
    }
    async flush(): Promise<void> { await Promise.resolve(); }
    close(): void { this.closed = true; }
    static async isConfigSupported(config: unknown) { return { supported: true, config }; }
  }
  const wc = { AudioEncoder: Encoder, AudioDecoder: Decoder, AudioData: FakeAudioData, EncodedAudioChunk: FakeChunk } as unknown as WebCodecs;
  return { wc, counts };
}

// ---- WebAudio fakes ----

interface FakeSource { buffer: { getChannelData(c: number): Float32Array } | null; at: number | null; start(when: number): void; connect(): void; disconnect(): void }
class FakeContext {
  currentTime = 0; closed = false; readonly sampleRate: number; state = 'running'; readonly destination = { kind: 'destination' };
  readonly modules: string[] = []; readonly streams: unknown[] = [];
  readonly gains: { gain: { value: number }; connect(): void; disconnect(): void }[] = [];
  readonly sources: FakeSource[] = [];
  constructor(readonly options?: { sampleRate?: number }) { this.sampleRate = options?.sampleRate ?? 48000; }
  readonly audioWorklet = { addModule: async (url: string): Promise<void> => { this.modules.push(url); } };
  createMediaStreamSource(stream: unknown) { this.streams.push(stream); return { connect: () => undefined, disconnect: () => undefined }; }
  createGain() { const g = { gain: { value: 1 }, connect: () => undefined, disconnect: () => undefined }; this.gains.push(g); return g; }
  /** Every buffer made: its channels, rate and data (TALK-CUE-PCM: a cue is a 2-channel buffer at 8 kHz). */
  readonly buffers: { channels: number; rate: number; data: Float32Array[] }[] = [];
  /** TALK-CUE-PCM: a cue's buffer throws (the audio failing). */
  throwCue = false;
  createBuffer(channels: number, length: number, rate: number) {
    if (this.throwCue && channels === 2) throw new Error('audio unavailable');
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    this.buffers.push({ channels, rate, data });
    return { getChannelData: (c: number) => data[c] ?? data[0]! };
  }
  createBufferSource(): FakeSource {
    const s: FakeSource = { buffer: null, at: null, start: (w) => { s.at = w; }, connect: () => undefined, disconnect: () => undefined };
    this.sources.push(s);
    return s;
  }
  async resume(): Promise<void> {}
  async close(): Promise<void> { this.closed = true; }
}
interface FakeNode { name: string; options: unknown; port: { onmessage: ((e: { data: unknown }) => void) | null }; connect(): void; disconnect(): void }

const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };
const OWN = 3;

interface RigOptions {
  /** OT.R187: the hear-without-a-microphone switch (`MatchVoiceDeps.hearWithoutHeadset`); absent, the owner's constant. */
  hearWithoutHeadset?: boolean;
  /** OT.R188: the microphone track's settings (`getSettings`: its rate and device group); absent, none told. */
  trackSettings?: () => { sampleRate?: number; groupId?: string };
  /** BT-MIC-HOLD: the microphone track's name (`MediaStreamTrack.label`); absent, none told. */
  trackLabel?: () => string;
  /** OT.R188: the page's devices (`enumerateDevices`); absent, none. */
  devices?: () => { kind: string; deviceId: string; groupId: string }[];
  /** OT.R188 (Codex): the devices' answer held until the test lets it go (`enumerate`); absent, at once. */
  enumerate?: () => Promise<{ kind: string; deviceId: string; groupId: string }[]>;
  /** R145: the microphone's hold policy (`MatchVoiceDeps.micHold`); absent, the page's default. */
  micHold?: 'match' | number;
  /** R145 (Codex F1): the microphone setting read live, for a test that switches it off. */
  micOn?: () => boolean;
  /** R148 product review #12: the page's events (`pagehide`); absent, none. */
  pageEvents?: EventTarget;
  mic?: 'stream' | 'null'; microphoneOn?: boolean;
  /** The microphone permission as `navigator.permissions` answers it at the mount (F5). */
  permission?: PermissionState | null;
  /** The capture context comes up suspended; its `resume` waits for `resumeCapture()` (F7). */
  suspended?: boolean;
  /** `createMediaStreamSource` throws on an 8 kHz context, as Firefox is reported to (F7). */
  refuse8k?: boolean;
  /** WebCodecs without Opus: both configurations refused (the close review's F3). */
  noOpus?: boolean;
  /** The headset UX (`../src/voice/headset`), when the test reads its lines. */
  headset?: MatchVoiceDeps['headset'];
  /** E15: the session's diagnostic sink (`MatchVoiceDeps.diag`); absent, a sink that keeps nothing. */
  diag?: MatchVoiceDeps['diag'];
  /** E15: the microphone's answer waits for `openMic()` (a slow permission prompt or device). */
  slowMic?: boolean | (() => boolean);
  /** STREAMER-P1: where the voice is mounted (`MatchVoiceDeps.place`); absent, the client's default. */
  place?: MatchVoiceDeps['place'];
  /** STREAMER-P1: the social set's answer for a speaker (`MatchVoiceDeps.friendOrClan`). */
  friendOrClan?: MatchVoiceDeps['friendOrClan'];
  /** TALK-CUE-PCM: the cue's table; absent, a synthetic one; null, none (the public edition). */
  talkCueTable?: Uint8Array | null;
  /** VOICE-SOUND-LOSS (2): the output context the client keeps running (`MatchVoiceDeps.outputContext`); absent, none. */
  output?: EventTarget & { state: string };
  /** The review's F1: the microphone's answer at each call (a device busy at a reopen); absent, `mic`'s. */
  micAnswer?: () => 'stream' | 'null';
  /** A browser device error; distinct from the permission refusal's null. */
  micError?: () => string | null;
  talkOptions?: Partial<TalkOptions>;
  /** The review's F1: the capture will not open while this answers true (`createMediaStreamSource` throws). */
  failCapture?: () => boolean;
  /** The review's F1: the permission as asked at each call; absent, `permission`'s. */
  permissionNow?: () => PermissionState | null;
  /** The re-review: while this answers true, `permissions.query` never settles. */
  permissionHang?: () => boolean;
  /** The review's F2: the posted counters' reporter (`MatchVoiceDeps.report`). */
  report?: MatchVoiceDeps['report'];
  /** AUDIO-CONSTRUCT-GATE: no `audioContext` seam -- the page's own default (`../src/audioGate` `newContext`). */
  defaultContext?: boolean;
}

/** TALK-CUE-PCM: a synthetic 2,000-byte table (byte i = i mod 256) -- no byte of the game's table in this file. */
const SYNTHETIC_TABLE = Uint8Array.from({ length: 2000 }, (_, i) => i & 0xff);

/** WebCodecs that refuses the Opus configurations (`isVoiceSupported` false). */
class NoOpus { constructor(readonly init: unknown) {} configure(): void {} close(): void {} static async isConfigSupported(config: unknown) { return { supported: false, config }; } }
const NO_OPUS = { AudioEncoder: NoOpus, AudioDecoder: NoOpus, AudioData: class {}, EncodedAudioChunk: class {} } as unknown as WebCodecs;

function rig(o: RigOptions = {}) {
  const sent: ClientEvent[] = [], frames: Uint8Array[] = [], contexts: FakeContext[] = [], nodes: FakeNode[] = [];
  const track = { stopped: 0, stop() { track.stopped++; }, getSettings: () => (o.trackSettings ? o.trackSettings() : {}), get label(): string { return o.trackLabel ? o.trackLabel() : ''; } };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  let micCalls = 0, clockMs = 0;
  /** VOICE-SOUND-LOSS (1): the client's timers, run by hand (`timers.run`); none fires by itself. */
  const timers = { pending: [] as { run: () => void; ms: number; id: number }[], next: 1, run(): void { const due = timers.pending.splice(0); for (const t of due) t.run(); } };
  /** VOICE-SOUND-LOSS (2): the page's `navigator.mediaDevices` (its devicechange) and the output's resumes asked. */
  const mediaDevices = new EventTarget();
  const outputResumes: unknown[] = [];
  let resumeCapture = (): void => {};
  /** The slow microphones' answers, oldest first: `openMic()` lets the oldest answer (two opens may be in flight). */
  const openMics: (() => void)[] = [];
  const vars = new Map<string, { value: unknown }>();
  const { wc, counts } = webCodecs();
  const client = { id: OWN, send: (e: ClientEvent) => { sent.push(e); }, sendVoice: (f: Uint8Array) => { frames.push(f); } };
  const deps: MatchVoiceDeps = {
    net: () => ({ client }),
    tuners: () => tunersOfVars({ find: (n) => vars.get(n) }),
    talkCueTable: o.talkCueTable === undefined ? SYNTHETIC_TABLE : o.talkCueTable,
    talkCueTail: 0x21,                                             // a synthetic tail (non-zero: a reversed cue opens non-silent)
    microphone: async () => {
      micCalls++;
      if (typeof o.slowMic === 'function' ? o.slowMic() : o.slowMic) await new Promise<void>((r) => { openMics.push(r); });
      const error = o.micError?.();
      if (error) throw new DOMException('Device unavailable', error);
      return (o.micAnswer ? o.micAnswer() : o.mic) === 'null' ? null : stream;
    },
    microphoneOn: () => (o.micOn ? o.micOn() : o.microphoneOn ?? true),
    webCodecs: o.noOpus ? NO_OPUS : wc,
    ...(o.headset ? { headset: o.headset } : {}),
    diag: o.diag ?? ((): void => undefined),
    ...(o.place ? { place: o.place } : {}),
    ...(o.friendOrClan ? { friendOrClan: o.friendOrClan } : {}),
    ...(o.defaultContext ? {} : { audioContext: (options: AudioContextOptions | undefined) => {
      const c = new FakeContext(options);
      if (o.suspended && options?.sampleRate === 8000) {
        c.state = 'suspended';
        c.resume = () => new Promise<void>((r) => { resumeCapture = () => { c.state = 'running'; r(); }; });
      }
      if (o.refuse8k && options?.sampleRate === 8000) c.createMediaStreamSource = () => { throw new Error('NotSupportedError: the sample rate differs'); };
      if (o.failCapture) { const real = c.createMediaStreamSource.bind(c); c.createMediaStreamSource = (st: unknown) => { if (o.failCapture!()) throw new Error('NotReadableError'); return real(st); }; }
      contexts.push(c);
      return c as never;
    } }),
    ...(o.permission !== undefined ? { permission: async () => o.permission ?? null } : {}),
    ...(o.permissionNow ? { permission: async () => o.permissionNow!() } : {}),
    ...(o.permissionHang ? { permission: () => (o.permissionHang!() ? new Promise<PermissionState | null>(() => undefined) : Promise.resolve('granted' as PermissionState)) } : {}),
    ...(o.report ? { report: o.report, countersPanel: () => null } : {}),
    clock: () => clockMs,
    workletNode: (_ctx, name, options) => {
      const n: FakeNode = { name, options, port: { onmessage: null }, connect: () => undefined, disconnect: () => undefined };
      nodes.push(n);
      return n as never;
    },
    workletUrl: async () => '/voice-capture.js',
    timer: {
      set: (run, ms) => { const id = timers.next++; timers.pending.push({ run, ms, id }); return id; },
      clear: (id) => { timers.pending = timers.pending.filter((t) => t.id !== id); },
    },
    mediaDevices,
    enumerateDevices: o.enumerate ? (() => o.enumerate!()) as never : async () => (o.devices ? o.devices() : []) as never,
    ...(o.hearWithoutHeadset !== undefined ? { hearWithoutHeadset: o.hearWithoutHeadset } : {}),
    outputContext: () => (o.output ?? null) as never,
    resumeOutput: (c) => { outputResumes.push(c); },
    ...(o.micHold !== undefined ? { micHold: o.micHold } : {}),
    pageEvents: o.pageEvents ?? null,
  };
  const voice = mountVoice(deps);
  const talk = new TalkInput({ send: () => {}, custom: () => [], sound: () => {}, unsupported: () => {} });
  const opts: TalkOptions = { phase: 'round', preset: 'Default', runAndTalk: false, menuAllowed: true, talkAllowed: true, lateJoiner: false, padPresent: true, focused: true, ...o.talkOptions };
  let now = 0;
  /** One pad frame at `held`, the clock on by `dt`: the talk input's flag fed to the part. */
  const pad = (held: PadButton[], dt = 0.05): boolean => { now += dt; clockMs = now * 1000; const f = talk.frame(now, new Set(held), opts); voice.pad(f.talk); return f.talk; };
  /** Circle held past 0.3 s: talking. */
  const hold = (): void => { pad(['Circle']); expect(pad(['Circle'], 0.4)).toBe(true); };
  /** Let go, and past route A's 1.3 s lockout. */
  const letGo = (): void => { expect(pad([])).toBe(false); pad([], 1.5); };
  const capture = (): FakeContext | undefined => contexts.find((c) => c.modules.length > 0 && !c.closed);
  const playback = (): FakeContext | undefined => contexts.find((c) => c.gains.length > 0);
  /** TALK-CUE-PCM: the cues played, in order -- a grant opens with table[0] (0), a reversed cue with the synthetic tail (0x21). */
  const cues = (): ('grant' | 'reversed')[] => (playback()?.buffers ?? []).filter((b) => b.channels === 2 && b.rate === 8000).map((b) => (b.data[0]![0] === 0 ? 'grant' : 'reversed'));
  /** One 640-sample block out of the worklet, every sample `v`. */
  const block = (v = 0.25): void => { nodes[0]!.port.onmessage?.({ data: new Float32Array(VOICE_FRAME_SAMPLES_READING).fill(v) }); };
  const floor = (holder: number | null): void => { voice.netDeps().voiceFloor({ type: 'voiceFloor', channel: 0, holder }); };
  const down = (speaker: number, seq: number, v = 0.5): void => {
    const packets = Array.from({ length: 4 }, (_, i) => Uint8Array.of(i, Math.round(v * 100)));
    voice.netDeps().voiceFrame({ speaker, seq, packets } satisfies VoiceDown);
  };
  const talks = (): ClientEvent[] => sent.filter((e) => e.type === 'voiceTalk');
  /** Time passes with no pad frame (a hidden tab, a hold the page did not feed). */
  const advance = (ms: number): void => { now += ms / 1000; clockMs = now * 1000; };
  return {
    voice, sent, frames, contexts, nodes, track, stream, vars, counts, cues, deps, pad, hold, letGo, capture, playback, block, floor, down, talks, advance,
    micCalls: () => micCalls, resumeCapture: () => { resumeCapture(); }, openMic: () => { openMics.shift()?.(); },
    timers, mediaDevices, outputResumes,
  };
}

describe('XBM: transient device errors at the first talk press (browser adaptation)', () => {
  for (const route of [{ phase: 'lobby' as const, runAndTalk: false, button: 'Circle' as const }, { phase: 'round' as const, runAndTalk: true, button: 'L2' as const }]) {
    it(`${route.phase}/${route.button}: the original cap/cooldown's next talk request can retry the recovered device`, async () => {
      let unavailable = true;
      const r = rig({ talkOptions: route, micError: () => unavailable ? 'NotReadableError' : null });
      try {
        r.pad([route.button]); r.pad([route.button]); await settle();
        expect(r.micCalls()).toBe(1);
        unavailable = false;
        r.pad([route.button], 10.1); await settle();
        expect(r.micCalls(), 'no retry while the original talk flag is off').toBe(1);
        r.pad([route.button], 10.1); await settle();
        expect(r.micCalls()).toBe(2);
        r.floor(OWN); r.block(); r.block(); await settle();
        expect(r.frames.length).toBeGreaterThan(0);
      } finally { r.voice.dispose(); }
    });
  }
  for (const error of ['NotFoundError', 'NotReadableError', 'AbortError']) {
    it(`${error}: no automatic retry, then a new press captures and sends when the device recovers`, async () => {
      let unavailable = true;
      const lines: string[] = [];
      const headset = mountHeadset({ line: text => lines.push(text), win: null, doc: null, pads: null, page: createHeadsetPage() });
      const r = rig({ micError: () => unavailable ? error : null, headset });
      try {
        r.hold(); await settle();
        r.pad(['Circle']); await settle();
        expect(r.micCalls(), 'holding does not retry or prompt repeatedly').toBe(1);
        expect(r.talks()).toEqual([]);
        expect(lines).toEqual([VOICE_MIC_NOTICE_PLACEHOLDER.ask, VOICE_MIC_NOTICE_PLACEHOLDER.micRetry]);
        r.letGo(); unavailable = false;
        r.hold(); await settle(); r.floor(OWN); r.block(); r.block(); await settle();
        expect(r.micCalls()).toBe(2);
        expect(r.frames.length, 'encoded audio, not just the icon').toBeGreaterThan(0);
      } finally { r.voice.dispose(); headset.dispose(); }
    });
  }

  it('release during the recovery permission wait sends no late talk; the next press uses that capture', async () => {
    let unavailable = true;
    const r = rig({ micError: () => unavailable ? 'NotReadableError' : null, slowMic: () => !unavailable });
    try {
      r.hold(); await settle(); r.letGo(); unavailable = false;
      r.hold(); await settle(); r.letGo();
      expect(r.micCalls()).toBe(2);
      r.openMic(); await settle();
      expect(r.talks()).toEqual([]);
      r.hold(); await settle(); r.floor(OWN); r.block(); r.block(); await settle();
      expect(r.micCalls()).toBe(2);
      expect(r.frames.length).toBeGreaterThan(0);
    } finally { r.voice.dispose(); }
  });

  it('dispose during the recovery wait stops the late stream without capturing or sending', async () => {
    let unavailable = true;
    const r = rig({ micError: () => unavailable ? 'NotFoundError' : null, slowMic: () => !unavailable });
    r.hold(); await settle(); r.letGo(); unavailable = false;
    r.hold(); await settle();
    expect(r.micCalls()).toBe(2);
    r.voice.dispose(); r.openMic(); await settle();
    expect(r.track.stopped).toBe(1);
    expect(r.capture()).toBeUndefined();
    expect(r.talks()).toEqual([]);
    expect(r.frames).toEqual([]);
  });

  it('an actual permission denial still blocks further microphone requests', async () => {
    const r = rig({ micError: () => 'NotAllowedError' });
    try {
      r.hold(); await settle(); r.letGo(); r.hold(); await settle();
      expect(r.micCalls()).toBe(1);
      expect(r.voice.state().headset).toBe(false);
      expect(r.frames).toEqual([]);
    } finally { r.voice.dispose(); }
  });
});

describe("R145 VOICE-MIC-HOLD (a browser adaptation; the hold is the owner's taste): the microphone held per a policy", () => {
  it("RED: 'match' -- no release is ever scheduled after a talk; the next press finds the microphone open; dispose lets it go", async () => {
    const r = rig({ micHold: 'match' });
    r.hold(); await settle(); r.letGo();
    expect(r.timers.pending, 'no release timer').toEqual([]);
    r.hold(); await settle(); r.letGo();
    expect(r.micCalls(), 'opened once for the match').toBe(1);
    expect(r.track.stopped).toBe(0);
    r.voice.dispose();
    expect(r.track.stopped, 'let go at the match end').toBe(1);
  });

  it("Codex cx-r145 F1 RED: under 'match', voice switched off lets the held microphone go at the next frame", async () => {
    let on = true;
    const r = rig({ micHold: 'match', micOn: () => on });
    r.hold(); await settle(); r.letGo();
    expect(r.track.stopped).toBe(0);
    on = false;                                        // "Use microphone in game" off
    r.pad([]);
    expect(r.track.stopped, 'let go').toBe(1);
    expect(r.capture(), 'no open capture').toBeUndefined();
    r.voice.dispose();
  });

  it("Codex cx-r148 RED: the microphone switched off DURING a talk ends the talk, sends nothing more and lets the microphone go", async () => {
    let on = true;
    const r = rig({ micOn: () => on });
    r.hold(); await settle(); r.floor(OWN);
    const blockOn = (): void => { r.nodes.at(-1)!.port.onmessage?.({ data: new Float32Array(VOICE_FRAME_SAMPLES_READING).fill(0.25) }); };
    on = false;                                        // switched off while CIRCLE stays held
    r.pad(['Circle']);
    const n = r.frames.length;
    blockOn(); blockOn(); await settle();
    expect(r.frames.length, 'nothing sent after the switch').toBe(n);
    expect(r.talks().at(-1), 'the talk ended').toEqual({ type: 'voiceTalk', on: false });
    r.pad(['Circle']);
    expect(r.track.stopped, 'the microphone let go').toBe(1);
    r.voice.dispose();
  });

  it("Codex cx-r145 F1 RED: voice switched off while the microphone is still opening lets it go once the open settles", async () => {
    let on = true;
    const r = rig({ micHold: 'match', micOn: () => on });
    r.pad(['Circle']); r.pad(['Circle'], 0.4);         // the press: the open in flight
    on = false;
    r.pad([]);
    await settle();                                    // the open settles
    r.pad([]);
    expect(r.track.stopped, 'let go after the open').toBe(1);
    r.voice.dispose();
  });

  it('product review #13 RED: a held microphone whose track has ENDED (permission revoked, device unplugged) is let go at the next press and opened again', async () => {
    const r = rig();
    r.hold(); await settle(); r.letGo();
    (r.track as unknown as { readyState: string }).readyState = 'ended';
    r.hold(); await settle();
    expect(r.micCalls(), 'opened again, not the dead stream re-used').toBe(2);
    expect(r.track.stopped, 'the dead hold let go (the re-check N3)').toBeGreaterThanOrEqual(1);
    r.voice.dispose();
  });

  it('product review #13 RED: a held capture whose context is no longer running is let go at the next press and opened again', async () => {
    const r = rig();
    r.hold(); await settle(); r.letGo();
    r.capture()!.state = 'suspended';
    r.hold(); await settle();
    expect(r.micCalls()).toBe(2);
    expect(r.track.stopped, 'the old stream stopped before the reopen (N3)').toBeGreaterThanOrEqual(1);
    r.voice.dispose();
  });

  it('Codex cx-voice-mic-hold-final F1 RED: a pagehide while the capture opens (its resume pending) stops the acquired track, and the open does not complete', async () => {
    const pageEvents = new EventTarget();
    const r = rig({ pageEvents, suspended: true });
    r.hold(); await settle();                                           // the microphone acquired; the capture waits on resume
    pageEvents.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    expect(r.track.stopped, 'the acquired track stopped at the pagehide').toBe(1);
    r.resumeCapture(); await settle();
    expect(r.capture(), 'the stale open builds no capture').toBeUndefined();
    expect(r.track.stopped).toBe(1);
    r.voice.dispose();
  });

  it('Codex final2 RED: a pagehide while the capture context waits on its resume closes that context AT ONCE (resume never answered), and a later press opens afresh', async () => {
    const pageEvents = new EventTarget();
    const r = rig({ pageEvents, suspended: true });
    r.hold(); await settle();                                           // acquired; the 8 kHz context waits on resume
    pageEvents.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    await settle();
    expect(r.capture(), 'the unfinished context closed without its resume').toBeUndefined();
    r.letGo(); r.hold(); await settle();                                // the page restored: a new press opens again
    expect(r.micCalls(), 'not held off by the stale open').toBe(2);
    r.voice.dispose();
  });

  it('Codex cx-voice-mic-hold-final F1 RED: a microphone resolving after a pagehide is stopped at once, and nothing opens', async () => {
    const pageEvents = new EventTarget();
    const r = rig({ pageEvents, slowMic: true });
    r.hold(); await settle();                                           // the microphone asked, not answered
    pageEvents.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    r.openMic(); await settle();
    expect(r.track.stopped).toBe(1);
    expect(r.capture()).toBeUndefined();
    r.voice.dispose();
  });

  it('Codex cx-voice-mic-hold-final F2 RED: the setting switched off under a HELD press is one press: no second count, no no-headset line', async () => {
    let on = true, said = 0;
    const r = rig({ micOn: () => on, headset: { noHeadset: () => { said++; } } as never });
    r.hold(); await settle();
    on = false;
    r.hold(); r.hold(); r.hold(); await settle();                       // the same press held on through the switch-off
    expect(said, 'no unsolicited line').toBe(0);
    r.letGo(); r.hold(); await settle();                                // a NEW press with the setting off: the line once
    expect(said).toBe(1);
    r.voice.dispose();
  });

  it('product review #12 RED: a pagehide lets a held microphone go (a persisted page keeps nothing open)', async () => {
    const pageEvents = new EventTarget();
    const r = rig({ pageEvents });
    r.hold(); await settle(); r.letGo();
    pageEvents.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    expect(r.track.stopped).toBe(1);
    expect(r.capture()).toBeUndefined();
    r.voice.dispose();
  });

  it('RED: a number -- the release waits that many ms (60 s)', async () => {
    const r = rig({ micHold: 60_000 });
    r.hold(); await settle(); r.letGo();
    expect(r.timers.pending.map((t) => t.ms)).toEqual([60_000]);
    r.timers.run();
    expect(r.track.stopped).toBe(1);
    r.voice.dispose();
  });

  it("R148 RED: the default hold is the owner's 60 s -- the release 60 000 ms after the talk, and a press inside it re-uses the open stream (no re-open)", async () => {
    // The owner, 2026-11-30 (the main controller's window, R148): "60 sec hol dyeah'" -- a 60-second microphone hold.
    expect(VOICE_MIC_HOLD_ADAPTATION, "the value pinned: the owner's 60 s (R148)").toBe(60_000);
    const r = rig();
    r.hold(); await settle(); r.letGo();
    expect(r.timers.pending.map((t) => t.ms)).toEqual([60_000]);
    r.hold(); await settle();                          // a second press inside the hold
    expect(r.micCalls(), 'no re-open').toBe(1);
    expect(r.timers.pending, 'the press cleared the release').toEqual([]);
    r.letGo();
    r.timers.run();                                    // 60 s after the last talk: let go
    expect(r.track.stopped).toBe(1);
    r.voice.dispose();
  });
});

describe('VOICE-SOUND-LOSS (1; LATER 1623): the microphone let go a while after the talk, opened again at the next press', () => {
  it(`the release stops the tracks and closes the capture ${VOICE_MIC_HOLD_ADAPTATION} ms later, never at once`, async () => {
    const r = rig();
    r.hold(); await settle();
    const cap = r.capture()!;
    expect(cap).toBeDefined();
    expect(r.timers.pending, 'no release timer while held').toEqual([]);
    r.letGo();
    expect(r.track.stopped, 'not at the release itself').toBe(0);
    expect(r.timers.pending.map((t) => t.ms)).toEqual([VOICE_MIC_HOLD_ADAPTATION]);
    r.timers.run();
    expect(r.track.stopped).toBe(1);
    expect(cap.closed).toBe(true);
    expect(r.capture(), 'no open capture after the release').toBeUndefined();
    r.voice.dispose();
    expect(r.track.stopped, 'dispose stops no track twice').toBe(1);
  });

  it('a press inside the wait keeps the microphone open: the timer cleared, the talk asked at once, no second open', async () => {
    const r = rig();
    r.hold(); await settle(); r.letGo();
    expect(r.timers.pending).toHaveLength(1);
    const before = r.talks().length;
    r.hold();
    expect(r.timers.pending, 'the press cleared the release').toEqual([]);
    expect(r.talks().slice(before), 'the floor asked in the same frame (capture still open)').toEqual([{ type: 'voiceTalk', on: true }]);
    expect(r.micCalls()).toBe(1);
    expect(r.track.stopped).toBe(0);
    r.voice.dispose();
  });

  // R448 (O2): a reopen asks the floor at the press, in parallel with the open -- once, never again when the capture lands.
  it('the press after a release opens the microphone again and asks the floor at the press (R448 O2); the talk goes once it runs', async () => {
    const r = rig();
    r.hold(); await settle(); r.letGo(); r.timers.run();
    expect(r.track.stopped).toBe(1);
    const before = r.talks().length;
    r.hold();
    expect(r.talks().slice(before), 'a reopen asks at the press, not after the capture (R448 O2)').toEqual([{ type: 'voiceTalk', on: true }]);
    await settle();
    expect(r.micCalls()).toBe(2);
    expect(r.talks().slice(before), 'asked once: the capture landing does not ask again').toEqual([{ type: 'voiceTalk', on: true }]);
    expect(r.capture()).toBeDefined();
    r.floor(OWN);
    const n = r.frames.length;
    const blockOn = (): void => { r.nodes.at(-1)!.port.onmessage?.({ data: new Float32Array(VOICE_FRAME_SAMPLES_READING).fill(0.25) }); };
    r.pad(['Circle']); blockOn(); blockOn();
    await settle();
    expect(r.frames.length, 'frames flow on the reopened capture').toBeGreaterThan(n);
    r.voice.dispose();
  });

  it('a release while the microphone is still opening lets it go once the open lands, not before', async () => {
    const r = rig({ slowMic: true });
    r.hold(); await settle();
    r.letGo();
    expect(r.timers.pending, 'nothing to let go yet').toEqual([]);
    r.openMic(); await settle();
    expect(r.timers.pending.map((t) => t.ms)).toEqual([VOICE_MIC_HOLD_ADAPTATION]);
    expect(r.talks(), 'never asked: the talk was over before the capture ran').toEqual([]);
    r.timers.run();
    expect(r.track.stopped).toBe(1);
    r.voice.dispose();
  });

  it('dispose clears a pending release', async () => {
    const r = rig();
    r.hold(); await settle(); r.letGo();
    r.voice.dispose();
    expect(r.timers.pending).toEqual([]);
    expect(r.track.stopped).toBe(1);
  });

  it("the review's F1: a reopen the device refuses (busy, a profile switch) fails that press only; the next press opens it", async () => {
    let busy = false;
    const r = rig({ micAnswer: () => (busy ? 'null' : 'stream') });
    r.hold(); await settle(); r.letGo(); r.timers.run();
    busy = true;
    r.hold(); await settle(); r.letGo();
    expect(r.micCalls()).toBe(2);
    expect(r.voice.state().headset, 'a failed reopen is no session-long refusal').toBe(true);
    busy = false;
    const before = r.talks().length;
    r.hold(); await settle();
    expect(r.micCalls(), 'the next press asks again').toBe(3);
    expect(r.talks().slice(before)).toEqual([{ type: 'voiceTalk', on: true }]);
    r.voice.dispose();
  });

  it("the review's F1: a reopen whose capture will not open fails that press only; the next press opens it", async () => {
    let fail = false;
    const r = rig({ failCapture: () => fail });
    r.hold(); await settle(); r.letGo(); r.timers.run();
    fail = true;
    r.hold(); await settle(); r.letGo();
    expect(r.voice.state().headset).toBe(true);
    fail = false;
    const before = r.talks().length;
    r.hold(); await settle();
    expect(r.talks().slice(before)).toEqual([{ type: 'voiceTalk', on: true }]);
    r.voice.dispose();
  });

  it('VOICE-REFUSAL-LATCH (the controller, 2026-12-03, overturning R148 F1): a reopen refused with the permission now denied fails that press only -- the room still heard, the next press asks again', async () => {
    // A microphone granted once in the session, then a re-prompt dismissed (Firefox's temporary block, Chrome's
    // auto-block after dismissals read 'denied'): today's latch made the page deaf for the session (voicediag R446).
    let state: PermissionState = 'granted', busy = false;
    const r = rig({ micAnswer: () => (busy ? 'null' : 'stream'), permissionNow: () => state });
    r.hold(); await settle(); r.letGo(); r.timers.run();
    busy = true; state = 'denied';
    r.hold(); await settle(); r.letGo();
    expect(r.micCalls()).toBe(2);
    expect(r.voice.state().headset, 'a reopen after a grant never latches the no-headset state').toBe(true);
    const decoded = r.counts.decoded, heard = r.voice.state().heard;
    r.down(7, 1); await settle();
    expect(r.counts.decoded, "the room's frame (four packets) still decoded").toBe(decoded + 4);
    expect(r.voice.state().heard, "and heard").toBe(heard + 1);
    busy = false; state = 'granted';
    const before = r.talks().length;
    r.hold(); await settle();
    expect(r.micCalls(), 'the next press asks again').toBe(3);
    expect(r.talks().slice(before)).toEqual([{ type: 'voiceTalk', on: true }]);
    r.voice.dispose();
  });

  it('VOICE-REFUSAL-LATCH: a microphone NEVER granted in the session keeps the no-headset state on a denied permission (unchanged until the owner rules)', async () => {
    const r = rig({ micAnswer: () => 'null', permissionNow: () => 'denied' });
    r.hold(); await settle(); r.letGo();
    expect(r.voice.state().headset).toBe(false);
    r.voice.dispose();
  });

  it("the re-review, kept under VOICE-REFUSAL-LATCH: a failed reopen waits on no permission query -- a hung one cannot stall it; that press fails only, the next opens", async () => {
    let busy = false, hang = false;
    const r = rig({ micAnswer: () => (busy ? 'null' : 'stream'), permissionHang: () => hang });
    r.hold(); await settle(); r.letGo(); r.timers.run();
    busy = true; hang = true;
    r.hold(); await settle();
    expect(r.timers.pending, 'no wait raced against a query: the reopen asks none').toEqual([]);
    r.letGo();
    expect(r.voice.state().headset, 'a failed reopen is no denial').toBe(true);
    busy = false;
    const before = r.talks().length;
    r.hold(); await settle();
    expect(r.micCalls(), 'the open is not stuck: the next press asks again').toBe(3);
    expect(r.talks().slice(before)).toEqual([{ type: 'voiceTalk', on: true }]);
    r.voice.dispose();
  });

  it('LATER 1979 O2 (R448): a REOPEN asks for the floor AT THE PRESS, while the microphone opens -- one request, not two', async () => {
    let slow = false;
    const r = rig({ slowMic: () => slow });
    r.hold(); await settle(); r.letGo(); r.timers.run();            // granted once; the hold ends, the microphone let go
    slow = true;
    const before = r.talks().length;
    r.hold(); await settle();                                       // the reopen waits on the device
    expect(r.micCalls()).toBe(2);
    expect(r.talks().slice(before), 'the request already sent, the open still in flight').toEqual([{ type: 'voiceTalk', on: true }]);
    r.openMic(); await settle();
    expect(r.talks().slice(before), 'the open done: no second request').toEqual([{ type: 'voiceTalk', on: true }]);
    r.voice.dispose();
  });

  it('LATER 1979 O2: a grant heard before the reopened capture runs plays its cue only once the capture runs', async () => {
    let slow = false;
    const r = rig({ slowMic: () => slow });
    r.hold(); await settle(); r.letGo(); r.timers.run();
    slow = true;
    const cues = r.cues().length;
    r.hold(); await settle();
    r.floor(OWN);
    expect(r.cues().slice(cues), 'granted, but nothing captured yet: silent').toEqual([]);
    r.openMic(); await settle();
    expect(r.cues().slice(cues), 'the capture runs: the grant cue').toEqual(['grant']);
    r.voice.dispose();
  });

  it('LATER 1979 O2: a REOPEN that fails while talk is held lets the floor go (its off sent), the room still heard', async () => {
    let slow = false, busy = false;
    const r = rig({ slowMic: () => slow, micAnswer: () => (busy ? 'null' : 'stream') });
    r.hold(); await settle(); r.letGo(); r.timers.run();
    slow = true; busy = true;
    const before = r.talks().length;
    r.hold(); await settle();
    r.openMic(); await settle();                                    // the device answers nothing; talk still held
    expect(r.talks().slice(before)).toEqual([{ type: 'voiceTalk', on: true }, { type: 'voiceTalk', on: false }]);
    expect(r.voice.state().headset).toBe(true);
    r.letGo();
    expect(r.talks().slice(before), 'no second off at the release').toHaveLength(2);
    r.voice.dispose();
  });

  it("LATER 1979 O2 (review F1): an older open settling stale after a pagehide never lets a newer press's floor go", async () => {
    const pageEvents = new EventTarget();
    let slow = false;
    const r = rig({ pageEvents, slowMic: () => slow });
    r.hold(); await settle(); r.letGo(); r.timers.run();
    slow = true;
    r.hold(); await settle();                                       // open A in flight, its early ask sent
    pageEvents.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    r.letGo(); await settle();
    const before = r.talks().length;
    r.hold(); await settle();                                       // the page back: open B in flight, its early ask
    r.openMic(); await settle();                                    // A answers now, stale
    expect(r.talks().slice(before), "A's settle lets nothing go").toEqual([{ type: 'voiceTalk', on: true }]);
    r.openMic(); await settle();                                    // B lands
    expect(r.talks().slice(before), 'one request, no off between').toEqual([{ type: 'voiceTalk', on: true }]);
    r.voice.dispose();
  });

  it("LATER 1979 O2: the session's FIRST open still asks for the floor only once the capture runs (a permission prompt may sit for seconds)", async () => {
    const r = rig({ slowMic: true });
    r.hold(); await settle();
    expect(r.talks(), 'nothing asked while the first open waits').toEqual([]);
    r.openMic(); await settle();
    expect(r.talks()).toEqual([{ type: 'voiceTalk', on: true }]);
    r.voice.dispose();
  });

  it('a failed FIRST open is still the session-long refusal (W20.R15, unchanged)', async () => {
    const r = rig({ failCapture: () => true });
    r.hold(); await settle();
    expect(r.voice.state().headset).toBe(false);
    r.voice.dispose();
  });

  it("the review's F2: the posted counters' capture rate is the capture's kept rate between talks, not null", async () => {
    let read: ((w: number) => { captureRate: number | null }) | null = null;
    const r = rig({ report: (o) => { read = o.read; return { stop: () => undefined }; } });
    r.hold(); await settle(); r.letGo(); r.timers.run();
    expect(r.capture()).toBeUndefined();
    expect(read).not.toBeNull();
    expect(read!(1000).captureRate).toBe(8000);
    r.voice.dispose();
  });
});

class OutCtx extends EventTarget { state = 'running'; go(s: string): void { this.state = s; this.dispatchEvent(new Event('statechange')); } }

describe('VOICE-SOUND-LOSS (2): the output context resumed on a device change or a suspension, counted', () => {
  it('a devicechange with the output suspended asks its resume; a statechange to interrupted asks it too', () => {
    const out = new OutCtx();
    const r = rig({ output: out });
    r.pad([]);
    out.state = 'suspended';
    r.mediaDevices.dispatchEvent(new Event('devicechange'));
    expect(r.outputResumes).toEqual([out]);
    out.go('interrupted');
    expect(r.outputResumes).toEqual([out, out]);
    out.go('running');
    expect(r.outputResumes).toHaveLength(2);
    r.voice.dispose();
    out.go('suspended'); r.mediaDevices.dispatchEvent(new Event('devicechange'));
    expect(r.outputResumes, 'nothing after dispose').toHaveLength(2);
  });
});

describe('VOICE-SOUND-LOSS (3): the voicediag row carries the output, the devices and the microphone', () => {
  it("the counts, the output's end state, the mic's opens and closes and a suspension after the press", async () => {
    const diags: VoiceSessionDiag[] = [];
    const out = new OutCtx();
    const r = rig({ output: out, diag: (d) => { diags.push(d); } });
    r.pad([]);
    r.mediaDevices.dispatchEvent(new Event('devicechange'));
    r.hold(); await settle();
    out.go('suspended');                                // the Bluetooth headset's profile switch, say
    r.letGo(); r.timers.run();                          // one open, one close
    r.hold(); await settle();                           // opened again
    r.voice.dispose();                                  // closed again
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      outEnd: 'suspended', devicechanges: 1, statechanges: 1, resumeAsks: 1, micOpens: 2, micCloses: 2, outSuspendedAfterPress: true,
      captureRate: 8000,
    });
  });

  it('no output, no event: the counts read zero and the end state none; the rate kept after the capture was let go', async () => {
    const diags: VoiceSessionDiag[] = [];
    const r = rig({ diag: (d) => { diags.push(d); } });
    r.hold(); await settle(); r.letGo(); r.timers.run();
    r.voice.dispose();
    expect(diags[0]).toMatchObject({
      outEnd: 'none', devicechanges: 0, statechanges: 0, resumeAsks: 0, micOpens: 1, micCloses: 1, outSuspendedAfterPress: false, captureRate: 8000,
    });
  });
});

describe("E15: the voice session's field diagnostic (voicediag), told once at the session's end", () => {
  it('a press held through a slow microphone reports the wait from the press to the first frame sent', async () => {
    const diags: VoiceSessionDiag[] = [];
    const r = rig({ slowMic: true, diag: (d) => { diags.push(d); } });
    r.hold();                                     // the first press at 0.05 s; the microphone's answer still pending
    await settle();
    r.advance(2000);                              // two seconds of a permission prompt, the press held through it
    r.openMic(); await settle();
    r.pad(['Circle']); r.floor(OWN);              // the talk asked, the floor granted
    r.block(); r.block(); await settle();
    expect(r.frames.length).toBeGreaterThan(0);
    r.letGo();
    r.voice.dispose();
    expect(diags).toHaveLength(1);
    const d = diags[0]!;
    expect(d.presses).toBe(1);
    expect(d.firstSendMs, 'the press-to-first-frame wait spans the slow microphone').toBeGreaterThanOrEqual(2000);
    expect(d.sent).toBe(r.frames.length);
    expect(d).toMatchObject({ asks: 1, ungranted: 0, headset: 'ok', codec: 'ready' });
  });

  it("LATER 1979 D (R448): a session that only LISTENED tells its row too -- the room's frames, played, the talks, the gaps, the output's rate", async () => {
    const diags: VoiceSessionDiag[] = [];
    const r = rig({ diag: (d) => { diags.push(d); } });
    r.down(7, 1); await settle();
    r.advance(80); r.down(7, 2); await settle();                    // 80 ms: the first bucket (<= 100 ms)
    r.advance(250); r.down(7, 3); await settle();                   // 250 ms: the third (<= 400 ms)
    r.voice.dispose();
    expect(diags, 'no press, but voice was heard: one row').toHaveLength(1);
    expect(diags[0]).toMatchObject({ presses: 0, rx: 3, hearDrop: 0, heard: 3, talks: 1, lost: 0, gaps: [1, 0, 1, 0], outRate: 48000 });
  });

  it('LATER 1979 D: frames a talker skipped are counted lost; a talker silent for over a second starts a new talk', async () => {
    const diags: VoiceSessionDiag[] = [];
    const r = rig({ diag: (d) => { diags.push(d); } });
    r.down(7, 1); await settle();
    r.advance(80); r.down(7, 2); await settle();
    r.advance(240); r.down(7, 5); await settle();                   // seq 3 and 4 never came
    r.advance(2000); r.down(7, 6); await settle();                  // two seconds on: a new talk, no gap counted for it
    r.voice.dispose();
    expect(diags[0]).toMatchObject({ rx: 4, lost: 2, talks: 2, gaps: [1, 0, 1, 0] });
  });

  it('LATER 1979 D (review F3): a reordered (older) frame does not move the run back -- no phantom loss after it', async () => {
    const diags: VoiceSessionDiag[] = [];
    const r = rig({ diag: (d) => { diags.push(d); } });
    r.down(7, 5); await settle();
    r.advance(80); r.down(7, 7); await settle();                    // 6 not yet come: one counted lost at arrival
    r.advance(10); r.down(7, 6); await settle();                    // 6 late: the run stays at 7
    r.advance(70); r.down(7, 8); await settle();                    // a step of one from 7: nothing more lost
    r.voice.dispose();
    expect(diags[0]).toMatchObject({ rx: 4, lost: 1, talks: 1 });
  });

  it('LATER 1979 D (delta review): a new talk always starts the run afresh -- a seq that restarted at 0 still counts its losses', async () => {
    const diags: VoiceSessionDiag[] = [];
    const r = rig({ diag: (d) => { diags.push(d); } });
    r.down(7, 100); await settle();
    r.advance(2000); r.down(7, 0); await settle();                  // a new talk, its seq restarted (a remount under the same id)
    r.advance(160); r.down(7, 2); await settle();                   // seq 1 never came
    r.voice.dispose();
    expect(diags[0]).toMatchObject({ rx: 3, talks: 2, lost: 1 });
  });

  it('LATER 1979 D (Codex F3): a frame received but muted still moves the run -- muting a talker is no loss', async () => {
    const diags: VoiceSessionDiag[] = [];
    const r = rig({ diag: (d) => { diags.push(d); } });
    r.down(7, 1); await settle();
    r.voice.mute(7, true);
    r.advance(80); r.down(7, 2); await settle();                    // received, muted: not played
    r.voice.mute(7, false);
    r.advance(80); r.down(7, 3); await settle();
    r.voice.dispose();
    expect(diags[0]).toMatchObject({ rx: 3, lost: 0, talks: 1, gaps: [2, 0, 0, 0] });
  });

  it("LATER 1979 D: a page with no headset counts the room's frames it dropped (hearDrop) -- the deaf page measured", async () => {
    const diags: VoiceSessionDiag[] = [];
    const r = rig({ permission: 'denied', hearWithoutHeadset: false, diag: (d) => { diags.push(d); } });   // OT.R187's switch off
    await settle();
    r.down(7, 1); r.down(7, 2); await settle();
    r.voice.dispose();
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ presses: 0, rx: 2, hearDrop: 2, heard: 0, headset: 'refused' });
  });

  it('LATER 1979 D: a session with no press and no voice heard tells nothing (as before)', async () => {
    const diags: VoiceSessionDiag[] = [];
    const r = rig({ diag: (d) => { diags.push(d); } });
    await settle();
    r.voice.dispose();
    expect(diags).toEqual([]);
  });

  it('an ask the floor never granted (another talker held it) counts as ungranted; no frame sent: firstSendMs null', async () => {
    const diags: VoiceSessionDiag[] = [];
    const r = rig({ diag: (d) => { diags.push(d); } });
    r.hold(); await settle();
    r.floor(7); r.pad(['Circle']); r.block(); await settle();   // a teammate holds the channel
    r.letGo();
    r.voice.dispose();
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ presses: 1, asks: 1, ungranted: 1, sent: 0, firstSendMs: null });
  });

  it('a refused microphone reads headset "refused"; a session that only listened tells its row (LATER 1979 D: was nothing)', async () => {
    const a: VoiceSessionDiag[] = [], b: VoiceSessionDiag[] = [];
    const r = rig({ mic: 'null', diag: (d) => { a.push(d); } });
    r.hold(); await settle(); r.letGo(); r.voice.dispose();
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ presses: 1, headset: 'refused', asks: 0, sent: 0 });
    const q = rig({ diag: (d) => { b.push(d); } });
    q.floor(7); q.down(7, 0); await settle(); q.voice.dispose();
    expect(b, 'listening only: the listener side told (R448)').toHaveLength(1);
    expect(b[0]).toMatchObject({ presses: 0, rx: 1 });
  });

  it('dispose twice tells once', async () => {
    const diags: VoiceSessionDiag[] = [];
    const r = rig({ diag: (d) => { diags.push(d); } });
    r.hold(); await settle(); r.letGo();
    r.voice.dispose(); r.voice.dispose();
    expect(diags).toHaveLength(1);
  });
});

describe('TALK-CUE-PCM: the original\'s talk cue on the headset (OT.R146; the read pilot/sound/read-talk-cue-pcm.md s4)', () => {
  it('the grant: once a held request is granted, through repeated floors and frames; a busy floor is silent', async () => {
    const r = rig();
    r.hold(); await settle();
    r.floor(7); r.pad(['Circle']);
    expect(r.cues(), 'another talker holds the floor: silent').toEqual([]);
    r.floor(OWN);
    expect(r.cues()).toEqual(['grant']);
    r.floor(OWN); r.pad(['Circle']); r.block(); await settle();
    expect(r.cues(), 'repeated floors and frames: no second grant').toEqual(['grant']);
    r.voice.dispose();
  });

  it('the release from the granted talk plays the reversed cue (r0004 0x0032c9d0)', async () => {
    const r = rig();
    r.hold(); await settle(); r.floor(OWN);
    r.letGo();
    expect(r.cues()).toEqual(['grant', 'reversed']);
    r.floor(null);
    expect(r.cues(), 'the room\'s floor after the release: nothing more').toEqual(['grant', 'reversed']);
    r.hold(); r.floor(OWN);
    expect(r.cues()).toEqual(['grant', 'reversed', 'grant']);
    r.voice.dispose();
  });

  it('a release while still asking (never granted) is silent', async () => {
    const r = rig();
    r.hold(); await settle();
    r.letGo(); r.floor(null);
    expect(r.cues()).toEqual([]);
    r.voice.dispose();
  });

  it('the floor lost while talking -- another takes it, or the room\'s 10 s cap clears it -- plays the reversed cue (r0004 0x0032c6c0)', async () => {
    const r = rig();
    r.hold(); await settle(); r.floor(OWN);
    r.floor(7);
    expect(r.cues()).toEqual(['grant', 'reversed']);
    r.floor(OWN);
    expect(r.cues(), 'the held talk granted again').toEqual(['grant', 'reversed', 'grant']);
    r.floor(null);                                               // the cap: the room clears the entry
    expect(r.cues()).toEqual(['grant', 'reversed', 'grant', 'reversed']);
    r.voice.dispose();
  });

  it("a re-press within one round trip waits for a fresh grant: the floor still naming self from before the release does not cue (the finish's review F2)", async () => {
    const r = rig();
    r.hold(); await settle(); r.floor(OWN);
    r.letGo();                                                   // `off` sent; the room's next floor not yet heard
    r.hold(); await settle();
    expect(r.cues(), 'the stale holder (self) is no grant of this press').toEqual(['grant', 'reversed']);
    r.floor(null);
    expect(r.cues()).toEqual(['grant', 'reversed']);
    r.floor(OWN);                                                // the fresh grant
    expect(r.cues()).toEqual(['grant', 'reversed', 'grant']);
    r.voice.dispose();
  });

  it.each([{ mic: 'null' as const }, { microphoneOn: false }, { noOpus: true }, { permission: 'denied' as const }])('no headset (no usable microphone): no request and no cue: %j', async (options) => {
    const r = rig(options); await settle();
    r.hold(); r.floor(OWN); await settle(); r.letGo();
    expect(r.cues()).toEqual([]);
    r.voice.dispose();
  });

  it('no cue for a stale grant while listening, or after disposal', async () => {
    const r = rig(); r.floor(OWN);
    expect(r.cues()).toEqual([]);
    r.floor(null);
    r.voice.dispose(); r.floor(OWN); r.voice.pad(true);
    expect(r.cues()).toEqual([]);
  });

  it('waits for suspended capture to resume: the request goes when it runs, and only its grant cues', async () => {
    const r = rig({ suspended: true }); r.hold(); await settle(); r.floor(OWN);
    expect(r.cues()).toEqual([]);
    r.resumeCapture(); await settle();
    expect(r.cues(), 'the request just sent: no grant heard for it yet').toEqual([]);
    r.floor(OWN);
    expect(r.cues()).toEqual(['grant']);
    r.voice.dispose();
  });

  it('HEADSET VOLUME 0 plays no cue; a failing cue never stops the talk', async () => {
    const r = rig(); r.deps.tuners = () => ({ headset: 0 });
    r.hold(); await settle(); r.floor(OWN);
    expect(r.cues()).toEqual([]);
    r.letGo(); r.floor(null); r.deps.tuners = () => ({ headset: 0.4 });
    r.hold(); r.floor(OWN);
    expect(r.cues()).toEqual(['grant']);
    r.letGo(); r.floor(null); await settle();
    r.playback()!.throwCue = true;
    r.hold(); expect(() => r.floor(OWN)).not.toThrow();
    r.block(); r.block(); await settle(); expect(r.frames.length).toBeGreaterThan(0);
    r.voice.dispose();
  });

  it('a channel change while talking ends the talk with the reversed cue (FUN_0030fcd0 D:L211590; r0004 0x0032c978-0x0032ca74); a new grant cues again', async () => {
    const r = rig(); r.hold(); await settle(); r.floor(OWN);
    r.voice.netDeps().voiceFloor({ type: 'voiceFloor', channel: 1, holder: null });   // the room: the new channel, the floor released
    expect(r.cues()).toEqual(['grant', 'reversed']);
    r.voice.netDeps().voiceFloor({ type: 'voiceFloor', channel: 1, holder: OWN });
    expect(r.cues()).toEqual(['grant', 'reversed', 'grant']);
    r.voice.dispose();
  });

  it('a replacement connection rearms silently, without reusing the old grant', async () => {
    const r = rig(); r.hold(); await settle(); r.floor(OWN);
    r.letGo(); await settle();
    const next = { ...r.deps.net()!.client, id: 22 };
    r.deps.net = () => ({ client: next });
    r.hold(); expect(r.cues().filter((c) => c === 'grant')).toHaveLength(1);
    r.floor(22); expect(r.cues().filter((c) => c === 'grant')).toHaveLength(2);
    r.voice.dispose();
  });

  it('the microphone switched off mid-talk resets silently, as the device re-open does (FUN_0030fef0 D:L211679-211683): no reversed cue, and no grant cue without a new grant', async () => {
    let on = true;
    // Codex cx-r148-fix: the setting read live from the mount (`micOn`) -- `deps.microphoneOn` swapped after the mount was never read.
    const r = rig({ micOn: () => on });
    r.hold(); await settle(); r.floor(OWN);
    on = false; r.pad(['Circle']);
    expect(r.cues(), 'switched off: silent').toEqual(['grant']);
    on = true; r.pad(['Circle']); await settle();
    expect(r.cues(), 'back on: the old grant is no grant').toEqual(['grant']);
    r.voice.dispose();
  });

  it('no table (the public edition): no cue, the talk unchanged', async () => {
    const r = rig({ talkCueTable: null });
    r.hold(); await settle(); r.floor(OWN); r.block(); r.block(); await settle(); r.letGo();
    expect(r.cues()).toEqual([]);
    expect(r.frames.length).toBeGreaterThan(0);
    r.voice.dispose();
  });
});

describe('the microphone: at the first talk press only (constraint 6, W20.R15)', () => {
  it('1. getGameMicrophone is called once, at the first talk: true -- never at mount, never on a pad without talk; the second press reuses the stream', async () => {
    const r = rig();
    await settle();
    expect(r.micCalls()).toBe(0);
    r.pad([]); r.pad(['Circle']); r.pad([]);                            // a tap: the Chat menu's, no talk
    r.pad(['Triangle'], 0.25); r.pad([]); r.pad([], 0.5);               // closed again (Triangle at the root)
    await settle();
    expect(r.micCalls()).toBe(0);
    expect(r.contexts).toEqual([]);                                     // nothing opened: no capture, no playback
    r.hold();
    await settle();
    expect(r.micCalls()).toBe(1);
    const cap = r.capture()!;
    expect(cap.streams).toEqual([r.stream]);
    expect(cap.modules).toEqual(['/voice-capture.js']);
    expect(r.nodes.map((n) => n.name)).toEqual([VOICE_CAPTURE_PROCESSOR]);
    r.letGo();
    r.hold();
    await settle();
    expect(r.micCalls()).toBe(1);
    expect(r.contexts.filter((c) => c.modules.length > 0)).toHaveLength(1);   // the one capture, kept
    expect(cap.options?.sampleRate).toBe(8000);
  });

  it('2. no headset (a null result: the switch off, or refused): no voiceTalk, no frame, received frames dropped, headset false; nothing retries', async () => {
    const r = rig({ mic: 'null', hearWithoutHeadset: false });   // OT.R187's switch off: the old drop (its own describe has the hearing page)
    expect(r.voice.state().headset).toBe(true);                         // not known before the first press
    r.hold();
    await settle();
    expect(r.micCalls()).toBe(1);
    expect(r.voice.state().headset).toBe(false);
    r.floor(OWN);
    r.letGo(); r.hold();
    await settle();
    expect(r.micCalls()).toBe(1);                                       // W20.R15: a refusal is the no-headset state
    expect(r.sent).toEqual([]);
    expect(r.frames).toEqual([]);
    expect(r.nodes).toEqual([]);
    r.down(7, 1);
    await settle();
    expect(r.counts.decoded).toBe(0);
    expect(r.voice.state()).toMatchObject({ heard: 0, toneLevel: 0, headset: false });
  });

  it('2b. the setup page\'s switch off is no headset from the start: a frame heard before any press is dropped', async () => {
    const r = rig({ microphoneOn: false });
    expect(r.voice.state().headset).toBe(false);
    r.down(7, 1);
    await settle();
    expect(r.counts.decoded).toBe(0);
  });
});

describe('the floor requests and the frames up (constraint 4, W20.R2, W20.R6)', () => {
  it('3. the edges: talk on sends voiceTalk {on: true} once, off {on: false} once; a held talk sends nothing more', async () => {
    const r = rig();
    r.hold();
    await settle();
    expect(r.talks()).toEqual([{ type: 'voiceTalk', on: true }]);
    for (let i = 0; i < 5; i++) r.pad(['Circle']);
    await settle();
    expect(r.talks()).toEqual([{ type: 'voiceTalk', on: true }]);
    r.pad([]); r.pad([]);
    expect(r.talks()).toEqual([{ type: 'voiceTalk', on: true }, { type: 'voiceTalk', on: false }]);
    r.pad([], 1.5); r.hold();
    await settle();
    expect(r.talks()).toEqual([{ type: 'voiceTalk', on: true }, { type: 'voiceTalk', on: false }, { type: 'voiceTalk', on: true }]);
  });

  it('4. only while granted: no frame while the entry names another or none; one up frame a 640 block (the one before it: CLOSE-FIX-2) with a rising seq and four packets once it names this page', async () => {
    const r = rig();
    r.hold();
    await settle();
    r.block(); r.block();
    r.floor(9);
    r.block();
    await settle();
    expect(r.frames).toEqual([]);
    expect(r.counts.encoded).toBe(0);                                   // not even encoded
    r.floor(OWN);
    r.block(0.1); r.block(0.2); r.block(0.3); r.block(0.4);
    await settle();
    const ups = r.frames.map((f) => decodeVoiceUp(f)!);
    expect(ups).toHaveLength(3);                                        // the first block's call gives none (its packets come after)
    expect(ups.map((u) => u.packets.length)).toEqual([4, 4, 4]);
    expect(ups.map((u) => u.packets.map((p) => p[1]))).toEqual([[10, 10, 10, 10], [20, 20, 20, 20], [30, 30, 30, 30]]);   // each block's own four, in order
    expect(ups[1]!.seq).toBe(nextVoiceSeq(ups[0]!.seq));
    expect(ups[2]!.seq).toBe(nextVoiceSeq(ups[1]!.seq));
    expect(r.voice.state().sent).toBe(3);
    r.floor(null);                                                      // the grant gone: the codec's run ends, its tail dropped
    await settle();
    expect(r.counts.flushes).toBe(1);
    r.block();
    await settle();
    expect(r.frames).toHaveLength(3);
    r.floor(OWN);
    r.pad([]);                                                          // let go: the page sends nothing more, granted or not
    r.block();
    await settle();
    expect(r.frames).toHaveLength(3);
  });

  it('4b. the seq is a u16 that wraps at 65536', () => {
    expect(nextVoiceSeq(0)).toBe(1);
    expect(nextVoiceSeq(65534)).toBe(65535);
    expect(nextVoiceSeq(65535)).toBe(0);
  });
});

describe('playback (W20.R10; R170.12)', () => {
  it('5. a frame from speaker 7 decoded and scheduled; speaker 7 until the entry no longer names 7; the gain the HEADSET tuner (0.75) times the owner gain VOICE_PLAYBACK_GAIN_OWNER (VOICE-2, OT.R44), following a change', async () => {
    const r = rig();
    r.floor(7);
    r.down(7, 1, 0.1);                                                  // at the levelling's target: played as decoded (voiceLevel.test.ts has the rest)
    await settle();
    const pb = r.playback()!;
    expect(pb.sources).toHaveLength(1);
    expect(pb.sources[0]!.at).not.toBeNull();
    expect([...pb.sources[0]!.buffer!.getChannelData(0)].every((s) => Math.abs(s - 0.1) < 1e-6)).toBe(true);
    expect(r.voice.state()).toMatchObject({ speaker: 7, holder: 7, heard: 1 });
    expect(r.voice.state().toneLevel).toBeCloseTo(0.1, 5);
    expect(pb.gains).toHaveLength(1);
    expect(pb.gains[0]!.gain.value).toBeCloseTo(0.75 * VOICE_PLAYBACK_GAIN_OWNER, 12);   // HEADSET_VOLUME_DEFAULT (`FUN_0038a7a0` D:L282458)
    r.vars.set('HEADSET_CONTROLLER', { value: { type: 'real', value: 0.4 } });
    r.pad([]);
    expect(pb.gains[0]!.gain.value).toBeCloseTo(0.4 * VOICE_PLAYBACK_GAIN_OWNER, 12);
    r.vars.set('HEADSET_CONTROLLER', { value: { type: 'real', value: 1.7 } });
    r.pad([]);
    expect(pb.gains[0]!.gain.value).toBeCloseTo(VOICE_PLAYBACK_GAIN_OWNER, 12);   // x 100 clamped to 0..100 first (`FUN_0030fef0` D:L211697-211704)
    r.floor(7);
    expect(r.voice.state().speaker).toBe(7);
    r.floor(null);
    expect(r.voice.state()).toMatchObject({ speaker: null, holder: null });
  });

  it('6. mute: 7\'s frames dropped before decode, toneLevel stays 0, nothing sent to the room; unmuted, 7 plays again', async () => {
    const r = rig();
    r.voice.mute(7, true);
    r.down(7, 1);
    await settle();
    expect(r.counts.decoded).toBe(0);
    expect(r.voice.state()).toMatchObject({ toneLevel: 0, heard: 0, speaker: null });
    expect(r.sent).toEqual([]);
    expect(r.frames).toEqual([]);
    r.voice.mute(7, false);
    r.down(7, 2);
    await settle();
    expect(r.counts.decoded).toBe(4);
    expect(r.voice.state().heard).toBe(1);
    expect(r.sent).toEqual([]);
  });

  it('7. the jitter buffer: frames in seq order after the labelled delay; a missing seq is its slot\'s silence; a late one dropped; a drained buffer starts again', async () => {
    const r = rig();
    const J = VOICE_JITTER_MS_PLACEHOLDER / 1000, F = 0.08;
    r.down(7, 100, 0.1);                                                // makes the playback context
    await settle();
    const pb = r.playback()!;
    const starts = (): number[] => pb.sources.map((s) => s.at!);
    expect(starts()).toEqual([J]);
    r.down(7, 102, 0.3);
    r.down(7, 101, 0.2);                                                // out of order: its own slot, between
    r.down(7, 104, 0.5);                                                // 103 never comes: silence in its slot
    await settle();
    const bySlot = pb.sources.map((s) => [Math.round((s.at! - J) / F), s.buffer!.getChannelData(0)[0]!]).sort((a, b) => a[0]! - b[0]!);
    expect(bySlot.map(([slot]) => slot)).toEqual([0, 1, 2, 4]);
    expect(bySlot.map(([, v]) => Math.round(v! * 10))).toEqual([1, 2, 3, 5]);
    pb.currentTime = J + 1.5 * F;                                       // slot 1 is playing
    r.down(7, 99);                                                      // its slot is past: late, dropped
    r.down(7, 101);                                                     // again, past: dropped
    await settle();
    expect(pb.sources).toHaveLength(4);
    pb.currentTime = 5;                                                 // drained: the next frame starts a fresh delay
    r.down(7, 140);
    await settle();
    expect(pb.sources.at(-1)!.at).toBeCloseTo(5 + J, 9);
    r.down(8, 7);                                                       // another speaker: his own start
    await settle();
    expect(pb.sources.at(-1)!.at).toBeCloseTo(5 + J, 9);
  });
});

describe('dispose (constraint 6: the track stopped when the game session ends)', () => {
  it('8. the track stopped, both contexts closed, the talk let go, and nothing sent after', async () => {
    const r = rig();
    r.hold();
    await settle();
    r.floor(OWN);
    r.down(7, 1);
    await settle();
    expect(r.contexts).toHaveLength(2);
    r.voice.dispose();
    expect(r.track.stopped).toBe(1);
    await settle();
    expect(r.contexts.every((c) => c.closed)).toBe(true);
    expect(r.talks().at(-1)).toEqual({ type: 'voiceTalk', on: false });
    const sent = r.sent.length;
    r.pad(['Circle']); r.pad(['Circle'], 0.4); r.pad([]);
    r.block();
    r.down(7, 2);
    await settle();
    expect(r.sent).toHaveLength(sent);
    expect(r.frames).toHaveLength(0);
  });

  it('Codex final3 RED: a STALE open whose fallback capture rejects after a fresh open began leaves the fresh one alone (its stream tracked, not refused)', async () => {
    const pageEvents = new EventTarget();
    const tracks: { stopped: number; stop(): void }[] = [];
    const streamOf = (): MediaStream => { const t = { stopped: 0, stop() { t.stopped++; } }; tracks.push(t); return { getTracks: () => [t] } as unknown as MediaStream; };
    let rejectA: (e: Error) => void = () => {};
    let made = 0;
    const voice = mountVoice({
      net: () => ({ client: { id: OWN, send: () => {}, sendVoice: () => {} } }), tuners: () => ({ headset: 0.75 }),
      microphone: async () => streamOf(), microphoneOn: () => true, webCodecs: webCodecs().wc, pageEvents,
      audioContext: (options) => {
        const c = new FakeContext(options);
        made++;
        if (made === 1) c.createMediaStreamSource = () => { throw new Error('NotSupportedError: the 8 kHz ask'); };   // A's 8 kHz fails
        if (made === 2) (c.audioWorklet as { addModule: (u: string) => Promise<void> }).addModule = () => new Promise<void>((_r, j) => { rejectA = j; });   // A's fallback waits
        return c as never;
      },
      workletNode: (_ctx, name, options) => ({ name, options, port: { onmessage: null }, connect: () => undefined, disconnect: () => undefined }) as never,
      workletUrl: async () => '/x.js',
    });
    voice.pad(true); await settle();                                    // open A: its fallback capture pending
    pageEvents.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    voice.pad(false); voice.pad(true); await settle();                  // the page back: open B, its own stream
    expect(tracks).toHaveLength(2);
    expect(voice.state().headset, 'usable before the stale rejection').toBe(true);
    rejectA(new Error('NotReadableError')); await settle();             // A's stale fallback rejects now
    expect(voice.state().headset, 'the fresh session not marked refused').toBe(true);
    voice.dispose();
    expect(tracks[1]!.stopped, "B's tracks still tracked and stopped at dispose").toBe(1);
  });

  it('8b. a microphone that resolves after dispose is stopped at once, and nothing opens', async () => {
    let resolveMic: (s: MediaStream | null) => void = () => {};
    const track = { stopped: 0, stop() { track.stopped++; } };
    const contexts: FakeContext[] = [];
    const voice = mountVoice({
      net: () => ({ client: { id: OWN, send: () => {}, sendVoice: () => {} } }), tuners: () => ({ headset: 0.75 }),
      microphone: () => new Promise((r) => { resolveMic = r; }), microphoneOn: () => true, webCodecs: webCodecs().wc,
      audioContext: (options) => { const c = new FakeContext(options); contexts.push(c); return c as never; },
      workletNode: () => { throw new Error('never'); }, workletUrl: async () => '/x.js',
    });
    voice.pad(true);
    await settle();                                                     // the codec asked first (F3), then the microphone
    voice.dispose();
    resolveMic({ getTracks: () => [track] } as unknown as MediaStream);
    await settle();
    expect(track.stopped).toBe(1);
    expect(contexts).toEqual([]);
  });
});

describe('the review of c9458cc5a (F1, F4, F5, F7)', () => {
  it("F1. a reused member id: a new page on the old speaker's id with seq 0 plays once the old run has drained, whatever its seq", async () => {
    const r = rig();
    const J = VOICE_JITTER_MS_PLACEHOLDER / 1000;
    r.floor(7);
    r.down(7, 100); r.down(7, 101);                                    // the old page's run, seq ahead of the new page's
    await settle();
    const pb = r.playback()!;
    expect(pb.sources).toHaveLength(2);
    pb.currentTime = 30;                                                // the old page left; the id handed out again (server.ts: the lowest free)
    for (let seq = 0; seq < 3; seq++) r.down(7, seq);
    await settle();
    expect(pb.sources).toHaveLength(5);
    expect(pb.sources.slice(2).map((s) => s.at! - 30)).toEqual([J, J + 0.08, J + 0.16].map((t) => expect.closeTo(t, 9)));
  });

  it("F1. a change of the floor entry's holder starts a new run, drained or not", async () => {
    const r = rig();
    const J = VOICE_JITTER_MS_PLACEHOLDER / 1000;
    r.floor(7);
    r.down(7, 900);
    await settle();
    const pb = r.playback()!;
    pb.currentTime = J / 2;                                             // the run still scheduled ahead
    r.floor(null); r.floor(7);                                          // released and taken again (another page, the same id)
    r.down(7, 0);
    await settle();
    expect(pb.sources).toHaveLength(2);
    expect(pb.sources[1]!.at).toBeCloseTo(J / 2 + J, 9);
  });

  it("F4. the talk ends when no pad frame came for the watchdog's time: the next block sends no frame, the floor is let go and the codec's talk ended", async () => {
    const r = rig();
    r.hold();
    await settle();
    r.floor(OWN);
    r.block(); r.block();
    await settle();
    expect(r.frames).toHaveLength(1);
    expect(r.counts.flushes).toBe(0);
    r.advance(VOICE_TALK_WATCHDOG_ADAPTATION + 20);                     // no pad frame: a hidden tab, the loading hold
    r.block();
    await settle();
    expect(r.frames).toHaveLength(1);
    expect(r.talks().at(-1)).toEqual({ type: 'voiceTalk', on: false });
    expect(r.counts.flushes).toBe(1);                                   // CLOSE-FIX-2: the codec's talk ended, its tail dropped
    r.block();
    await settle();
    expect(r.frames).toHaveLength(1);
  });

  it("CLOSE-FIX-3. a 500 ms gap between pad frames (a hitch under load) does not end the talk: the next block still sends, the floor kept", async () => {
    const r = rig();
    r.hold();
    await settle();
    r.floor(OWN);
    r.block(); r.block();
    await settle();
    expect(r.frames).toHaveLength(1);
    r.advance(500);                                                     // one frame of the talker's page took 500 ms (note 226 §3)
    r.block();
    await settle();
    expect(r.talks().at(-1)).toEqual({ type: 'voiceTalk', on: true });
    expect(r.counts.flushes).toBe(0);
    expect(r.frames).toHaveLength(2);
    expect(500).toBeLessThan(VOICE_TALK_WATCHDOG_ADAPTATION);
  });

  it("VOICE-2 (the review of 3bb1a9ff9, low 1): a capture estimate gone early in one talk -- skipped quanta, blocks 96 ms apart on the capture clock -- does not silence the next: the estimate starts again at a talk's first block", async () => {
    const r = rig();
    const turns = async (): Promise<void> => { for (let i = 0; i < 30; i++) await Promise.resolve(); };   // the codec's chain, its fake outputs microtasks
    r.hold();
    await settle();
    r.floor(OWN);
    const cap = r.capture()!;
    for (let i = 0; i < 20; i++) { cap.currentTime += 0.096; r.block(0.2); await turns(); }   // a quantum lost a block: 16 ms early each
    const first = r.frames.length;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(19);                                     // within the talk, the drift past 320 ms stops it (bounded to the talk)
    r.letGo();
    r.hold();
    await settle();
    for (let i = 0; i < 5; i++) { cap.currentTime += 0.08; r.block(0.3); await turns(); }       // steady again
    expect(r.frames.length - first).toBe(4);                            // the next talk sends: one block behind, 4 of 5
  });

  it("CLOSE-FIX-2. the release ends the talk on the codec: one flush, the tail never sent; the next talk's frames are its own blocks'", async () => {
    const r = rig();
    r.hold();
    await settle();
    r.floor(OWN);
    r.block(0.1); r.block(0.2);
    await settle();
    expect(r.frames.map((f) => Array.from(decodeVoiceUp(f)!.packets, (p) => p[1]))).toEqual([[10, 10, 10, 10]]);
    expect(r.counts.flushes).toBe(0);                                   // no flush per frame
    r.letGo();                                                          // the release: the codec's talk ended once
    await settle();
    expect(r.counts.flushes).toBe(1);
    r.hold();
    await settle();
    r.block(0.3); r.block(0.4); r.block(0.5);
    await settle();
    const ups = r.frames.map((f) => decodeVoiceUp(f)!);
    expect(ups.map((u) => Array.from(u.packets, (p) => p[1]))).toEqual([[10, 10, 10, 10], [30, 30, 30, 30], [40, 40, 40, 40]]);   // never 20's four, never the flush's 0xf0
    expect(ups.every((u) => u.packets.length === 4)).toBe(true);
    expect(r.counts.flushes).toBe(1);
  });

  it("F5. the microphone permission already denied at the mount is no headset: the room's frames dropped, no microphone asked at a press", async () => {
    const r = rig({ permission: 'denied', hearWithoutHeadset: false });   // OT.R187's switch off: the old drop
    await settle();
    expect(r.voice.state().headset).toBe(false);
    r.down(7, 1);
    r.hold();
    await settle();
    expect(r.counts.decoded).toBe(0);
    expect(r.micCalls()).toBe(0);
    expect(r.sent).toEqual([]);
    const ok = rig({ permission: 'prompt' });
    await settle();
    expect(ok.voice.state().headset).toBe(true);
  });

  it('F7. the capture context is resumed, and the talk goes only once it runs', async () => {
    const r = rig({ suspended: true });
    r.hold();
    await settle();
    expect(r.capture()!.state).toBe('suspended');
    expect(r.talks()).toEqual([]);
    r.resumeCapture();
    await settle();
    expect(r.capture()!.state).toBe('running');
    expect(r.talks()).toEqual([{ type: 'voiceTalk', on: true }]);
  });

  it("F7. an 8 kHz context the microphone will not join: a context at the browser's rate instead (the collector resamples), not the no-headset state", async () => {
    const r = rig({ refuse8k: true });
    r.hold();
    await settle();
    const caps = r.contexts.filter((c) => c.modules.length > 0);
    expect(caps.map((c) => [c.options?.sampleRate, c.closed])).toEqual([[8000, true], [undefined, false]]);
    expect(r.capture()!.streams).toEqual([r.stream]);
    expect(r.voice.state().headset).toBe(true);
    expect(r.talks()).toEqual([{ type: 'voiceTalk', on: true }]);
    expect(r.track.stopped).toBe(0);
  });
});

describe('the close review, pass 1 (F3, F5)', () => {
  it('F3. a browser without WebCodecs Opus: the codec asked before the microphone -- one no-codec line (LATER 23: not the no-headset line, the microphone is neither off nor refused), the microphone never opened (no notice, no prompt), nothing sent; a later press says nothing more', async () => {
    const lines: string[] = [];
    const win = new EventTarget(), doc = Object.assign(new EventTarget(), { hidden: false });
    const headset = mountHeadset({ line: (t) => { lines.push(t); }, win, doc, pads: { getGamepads: () => [] }, page: createHeadsetPage() });
    const r = rig({ noOpus: true, headset });
    r.hold();
    await settle();
    expect(r.micCalls()).toBe(0);
    expect(lines).toEqual([VOICE_MIC_NOTICE_PLACEHOLDER.noCodec]);
    expect(r.voice.state().headset).toBe(false);
    r.letGo();
    r.hold();
    await settle();
    expect(r.micCalls()).toBe(0);
    expect(lines).toEqual([VOICE_MIC_NOTICE_PLACEHOLDER.noCodec]);
    expect(r.talks()).toEqual([]);
    expect(r.contexts).toEqual([]);
  });

  it('F5. VOICE_SEQ_AHEAD_FRAMES_PLACEHOLDER: a frame whose seq puts its slot past the jitter window by more than the bound is dropped -- a jump of 1000 schedules nothing 80 s ahead', async () => {
    const J = VOICE_JITTER_MS_PLACEHOLDER / 1000, F = 0.08, B = VOICE_SEQ_AHEAD_FRAMES_PLACEHOLDER;
    expect(Number.isInteger(B) && B > 0).toBe(true);
    const j = new VoiceJitter();
    expect(j.place(7, 100, 0)).toBeCloseTo(J, 9);
    expect(j.place(7, 1100, 0)).toBeNull();                             // 1000 frames ahead
    expect(j.place(7, (100 + 32_767) & 0xffff, 0)).toBeNull();          // the farthest a u16 delta reaches
    expect(j.place(7, 100 + B, 0)).toBeCloseTo(J + B * F, 9);           // at the bound: kept
    expect(j.place(7, 100 + B + 1, 0)).toBeNull();                      // one past it: dropped
    expect(j.place(7, 101, 0.01)).toBeCloseTo(J + F, 9);                // the run goes on
    // Through the client: the jump is never scheduled.
    const r = rig();
    r.down(7, 100, 0.1);
    await settle();
    const pb = r.playback()!;
    r.down(7, 1100, 0.2);
    r.down(7, 101, 0.3);
    await settle();
    expect(pb.sources.map((s) => Math.round((s.at! - J) / F))).toEqual([0, 1]);
    expect(Math.max(...pb.sources.map((s) => s.at!))).toBeLessThan(1);
  });
});

describe('one wiring (PF, constraint 1): the capability on both switches, its hooks one PART_DEPS line, both pages mount it', () => {
  const src = (f: string): string => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src', f), 'utf-8');
  it('9. `voice` on in /testroom\'s and the front end\'s switch; voiceFloor and voiceFrame under PART_DEPS.voice', () => {
    expect([TESTROOM_CAPABILITIES.voice, FRONT_END_CAPABILITIES.voice]).toEqual([true, true]);
    expect(PART_DEPS.voice).toEqual(['voiceFloor', 'voiceFrame']);
  });
  it('main.ts and matchMount.ts mount the one part on the taunts\' talk input, hand its hooks to matchNetDeps, feed it the pad\'s talk and hook it', () => {
    for (const f of ['main.ts', 'matchMount.ts']) {
      const s = src(f);
      expect(s, f).toContain('mountVoice({');
      expect(s, f).toContain('...voice.netDeps(),');
      expect(s, f).toContain('voice.pad(chat.talk)');
      expect(s, f).toContain('voice: () => voice.state(),');
      expect(s, f).toContain('voice.pad(false)');                        // F4: the loading hold lets the talk go
      expect(s, f).not.toContain('new TalkInput(');                      // the talk input is the taunts part's alone (W20.R9)
    }
    expect(src('matchMount.ts')).toContain('voice.dispose()');
    // The close review's F4 (constraint 6): /testroom's match ends where `connectNet` tears its net page down -- a map
    // change, Online toggled, the room made again -- and the voice client is disposed there (the track stopped) and
    // mounted afresh for the next match.
    // #395 review F1: connectNet's teardown is `leaveRoom`, which it calls first
    expect(src('main.ts')).toMatch(/function leaveRoom\(\): void \{[^]*?voice\.dispose\(\);[^\n]*\n[^\n]*voice = mountPageVoice\(\);[^]*?net\?\.close\(\);/);
    expect(src('main.ts')).toMatch(/function connectNet\([^)]*\): void \{[^]*?\n {2}leaveRoom\(\);/);
    expect(src('main.ts')).toContain('const mountPageVoice = () => mountVoice({');
    expect(src('matchTaunts.ts')).toContain('new TalkInput(');
    expect(src('matchTaunts.ts')).not.toContain('new TauntMenu(');      // one state machine: the talk input's menu
  });
  it('MATCH-05 (note 227 §2.5): both pages hand the Chat menu the voice client and feed the HUD voice element and talk mark each frame', () => {
    for (const f of ['main.ts', 'matchMount.ts']) {
      const s = src(f);
      expect(s, f).toContain('voice: () => voice,');                     // mountChat's RADIO and TEAMMATES rows
      expect(s, f).toContain('new HudVoiceElement()');
      expect(s, f).toContain('voiceHudFrame(voiceEl, ');
      expect(s, f).toContain('hud.setVoice(');
      expect(s, f).toContain('hud.setTalkMarks(');
      // In the frame, beside the hostages' marks: after the weapon box's feed, just before `hud.setHostageMarks(` (whose next
      // line stays `hud.render(`, ACT-5's pin). Further `hud.set...(` lines may follow the talk marks inside the block (NU-9's
      // Chat menu and team tags, research 329).
      expect(s, f).toMatch(/firearm\.feedHud\(walking[^]*?hud\.setVoice\([^\n]*\n\s+hud\.setTalkMarks\([^\n]*\n(?:\s+hud\.set\w+\([^\n]*\n)*(?:\s+\/\/ LATER 415[^\n]*\n\s+const tagGrid = walk\.grid\(\);\n\s+hud\.setTeamTags\([^\n]*\n)?\s+\}\n\s+hud\.setHostageMarks\(/);   // LATER 415: the tags read the region gate (LATER 489: framed before the render, no longer here)
    }
  });
  it('the microphone uses the saved-device adapter inside the first press\'s path (never at module load)', () => {
    const s = src('voice/voiceClient.ts');
    expect(s).toContain("from '../gameMicrophone'");
    expect(s).not.toContain('getUserMedia');
    expect(s).not.toMatch(/^(?:const|let|void)[^\n]*(?:get|request)GameMicrophone\(/m);
  });
});

/**
 * STREAMER-P1 slice 2 (product track, a browser adaptation; the scope's s3.1, s3.2, s4.2, s4.3): Voice from others and My
 * voice, by where the voice is mounted (`place`: the game lobby or a match). The incoming gate is Streamer mode's own,
 * never the microphone switch's (the no-headset state). These run under node: the page's settings are a memory store
 * swapped in for the module's (`pageSettings` is the page's localStorage), so the switch is set through it.
 */
describe('STREAMER-P1: Voice from others and My voice', () => {
  const data = new Map<string, string>();
  const ls = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  const g = globalThis as unknown as { localStorage?: unknown };
  const had = g.localStorage;
  const on = (rows: Partial<{ voiceIn: 'everyone' | 'matches-friends' | 'friends' | 'off'; myVoice: 'everywhere' | 'matches' | 'off' }> = {}): void => {
    setStreamerMode(true);
    if (rows.voiceIn) saveStreamerRow('voiceIn', rows.voiceIn);
    if (rows.myVoice) saveStreamerRow('myVoice', rows.myVoice);
  };
  const before = (): void => { data.clear(); g.localStorage = ls; resetStreamerCache(); };
  const after = (): void => { data.clear(); resetStreamerCache(); g.localStorage = had; };
  void Settings;

  it("R168 pin (state table row 8; the product review's F3): My voice switched Off lets a HELD microphone go at the next frame -- idle, and mid-talk", async () => {
    before();
    try {
      on({ myVoice: 'everywhere' });
      const r = rig({ place: 'match' });
      r.hold(); await settle(); r.letGo(); await settle();               // talked once: the microphone held (60 s)
      expect(r.track.stopped, 'held after the talk').toBe(0);
      saveStreamerRow('myVoice', 'off');
      r.letGo(); await settle();                                          // the next frame
      expect(r.track.stopped, 'idle: let go at the next frame').toBe(1);
      expect(r.capture()).toBeUndefined();
      r.voice.dispose();
      saveStreamerRow('myVoice', 'everywhere');
      const m = rig({ place: 'match' });
      m.hold(); await settle();                                           // talking
      expect(m.voice.state().talking).toBe(true);
      saveStreamerRow('myVoice', 'off');
      m.hold(); await settle();                                           // held on: My voice refuses it
      expect(m.voice.state().talking, 'the talk ended').toBe(false);
      expect(m.track.stopped, 'mid-talk: the microphone let go the same frame').toBe(1);
      expect(m.capture()).toBeUndefined();
      m.voice.dispose();
    } finally { after(); }
  });

  it('incoming, a lobby mount: a stranger frame is dropped under Matches + friends & clan (counted), played under Everyone', async () => {
    before();
    try {
      on();                                                                       // the preset: matches-friends
      const r = rig({ place: 'lobby' });
      r.down(7, 1); await settle();
      expect(r.counts.decoded).toBe(0);
      expect(r.voice.state().streamer).toBe(1);
      saveStreamerRow('voiceIn', 'everyone');
      r.down(7, 2); await settle();
      expect(r.counts.decoded).toBeGreaterThan(0);
      expect(r.voice.state().streamer).toBe(1);
      r.voice.dispose();
    } finally { after(); }
  });

  it('incoming, a match mount: played under Matches + friends & clan, dropped under Off; the default place is a match', async () => {
    before();
    try {
      on();
      const r = rig({ place: 'match' });
      r.down(7, 1); await settle();
      expect(r.counts.decoded).toBeGreaterThan(0);
      const d = rig();                                                            // no place: a match
      d.down(7, 1); await settle();
      expect(d.counts.decoded).toBeGreaterThan(0);
      saveStreamerRow('voiceIn', 'off');
      const before2 = r.counts.decoded;
      r.down(7, 2); await settle();
      expect(r.counts.decoded).toBe(before2);
      expect(r.voice.state().streamer).toBe(1);
      r.voice.dispose(); d.voice.dispose();
    } finally { after(); }
  });

  it('a friend or clan mate passes in the lobby under Matches + friends & clan; Friends & clan only drops a stranger in a match', async () => {
    before();
    try {
      on();
      const r = rig({ place: 'lobby', friendOrClan: (id) => id === 8 });
      r.down(8, 1); await settle();
      expect(r.counts.decoded).toBeGreaterThan(0);
      saveStreamerRow('voiceIn', 'friends');
      const m = rig({ place: 'match', friendOrClan: (id) => id === 8 });
      m.down(7, 1); await settle();
      expect(m.counts.decoded).toBe(0);
      m.down(8, 2); await settle();
      expect(m.counts.decoded).toBeGreaterThan(0);
      r.voice.dispose(); m.voice.dispose();
    } finally { after(); }
  });

  it('the trap: the microphone switch off is the no-headset state as before, whatever Streamer mode says (no streamer count)', async () => {
    before();
    try {
      const r = rig({ microphoneOn: false, place: 'lobby' });
      r.down(7, 1); await settle();
      expect([r.counts.decoded, r.voice.state().streamer, r.voice.state().headset]).toEqual([0, 0, false]);
      on({ voiceIn: 'everyone' });
      r.down(7, 2); await settle();
      expect(r.counts.decoded).toBe(0);                                           // still no headset: Everyone does not lift it
      r.voice.dispose();
    } finally { after(); }
  });

  it('outgoing, My voice = Matches only: in a lobby a talk press opens no microphone and sends nothing; in a match it does both', async () => {
    before();
    try {
      on();                                                                       // the preset: matches
      const l = rig({ place: 'lobby' });
      l.hold(); await settle();
      expect([l.micCalls(), l.talks(), l.voice.state().talking]).toEqual([0, [], false]);
      expect([l.capture(), l.nodes.length, l.frames]).toEqual([undefined, 0, []]);   // no capture made: nothing to send
      const m = rig({ place: 'match' });
      m.hold(); await settle();
      expect(m.micCalls()).toBe(1);
      expect(m.talks()).toEqual([{ type: 'voiceTalk', on: true }]);
      l.voice.dispose(); m.voice.dispose();
    } finally { after(); }
  });

  it('the review’s F5: a talk under way when My voice is turned to refuse it is let go -- voiceTalk off, not talking', async () => {
    before();
    try {
      setStreamerMode(true);
      saveStreamerRow('myVoice', 'everywhere');
      const l = rig({ place: 'lobby' });
      l.hold(); await settle();
      expect(l.talks()).toEqual([{ type: 'voiceTalk', on: true }]);
      saveStreamerRow('myVoice', 'matches');
      l.pad(['Circle']);                                                            // still held
      expect(l.talks()).toEqual([{ type: 'voiceTalk', on: true }, { type: 'voiceTalk', on: false }]);
      expect(l.voice.state().talking).toBe(false);
      l.voice.dispose();
    } finally { after(); }
  });

  it('outgoing, My voice = Off: no press opens the microphone anywhere; Off mode: as before', async () => {
    before();
    try {
      on({ myVoice: 'off' });
      const m = rig({ place: 'match' });
      m.hold(); await settle();
      expect([m.micCalls(), m.talks()]).toEqual([0, []]);
      m.voice.dispose();
      setStreamerMode(false);
      const l = rig({ place: 'lobby' });
      l.hold(); await settle();
      expect(l.micCalls()).toBe(1);                                               // the mode Off: a lobby talk as today
      l.voice.dispose();
    } finally { after(); }
  });
});

describe('STREAMER-P1 (IQ-229 F2): the voice state names a refused floor holder to no indicator (shownHolder), display only', () => {
  const data = new Map<string, string>();
  const g = globalThis as unknown as { localStorage?: unknown };
  const had = g.localStorage;
  const ls = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  it('Friends & clan in a match: a stranger holder is shownHolder null (holder kept); a friend and the page itself shown; Off-mode as before', () => {
    data.clear(); g.localStorage = ls; resetStreamerCache();
    try {
      const r = rig({ place: 'match', friendOrClan: (id) => id === 8 });
      r.floor(7);
      expect([r.voice.state().holder, r.voice.state().shownHolder, r.voice.allows?.(7)]).toEqual([7, 7, true]);   // Streamer mode Off
      setStreamerMode(true);
      saveStreamerRow('voiceIn', 'friends');
      expect([r.voice.state().holder, r.voice.state().shownHolder, r.voice.allows?.(7)]).toEqual([7, null, false]);
      r.floor(8);
      expect([r.voice.state().shownHolder, r.voice.allows?.(8)]).toEqual([8, true]);
      r.floor(OWN);
      expect(r.voice.state().shownHolder).toBe(OWN);
      r.floor(null);
      expect(r.voice.state().shownHolder).toBeNull();
      r.voice.dispose();
    } finally { data.clear(); resetStreamerCache(); g.localStorage = had; }
  });
});

describe('OT.R187: a page whose microphone was never granted still hears the room (the owner: "Yes, let them hear")', () => {
  it('a refused first open: the room decoded and heard; it still cannot talk -- no voiceTalk, no second ask', async () => {
    const r = rig({ mic: 'null' });
    r.hold(); await settle(); r.letGo();
    expect(r.voice.state().headset).toBe(false);
    r.down(7, 1); await settle();
    expect(r.counts.decoded, 'heard').toBeGreaterThan(0);
    r.hold(); await settle();
    expect(r.micCalls(), 'the refusal is still the session-long no-headset state for talking (W20.R15)').toBe(1);
    expect(r.talks()).toEqual([]);
    expect(r.frames).toEqual([]);
    r.voice.dispose();
  });

  it('the permission denied at the mount: the room heard, no microphone asked at a press', async () => {
    const r = rig({ permission: 'denied' });
    await settle();
    r.down(7, 1); await settle();
    expect(r.counts.decoded).toBeGreaterThan(0);
    r.hold(); await settle();
    expect(r.micCalls()).toBe(0);
    expect(r.sent).toEqual([]);
    r.voice.dispose();
  });

  it('My voice off is still voice off (heard nothing), and a browser without Opus still hears nothing', async () => {
    const off = rig({ microphoneOn: false });
    off.down(7, 1); await settle();
    expect(off.counts.decoded).toBe(0);
    off.voice.dispose();
    const none = rig({ noOpus: true });
    none.hold(); await settle(); none.letGo();
    none.down(7, 1); await settle();
    expect(none.voice.state().heard).toBe(0);
    none.voice.dispose();
  });

  it('the hearing refused page counts what it heard, and drops nothing (hearDrop 0)', async () => {
    const diags: VoiceSessionDiag[] = [];
    const r = rig({ permission: 'denied', diag: (d) => { diags.push(d); } });
    await settle();
    r.down(7, 1); r.down(7, 2); await settle();
    r.voice.dispose();
    expect(diags[0]).toMatchObject({ rx: 2, hearDrop: 0, headset: 'refused' });
    expect(diags[0]!.heard).toBeGreaterThan(0);
  });

  it('the switch off (the way back, hearWithoutHeadset false) is the old "no headset, no voice"', async () => {
    const r = rig({ mic: 'null', hearWithoutHeadset: false });
    r.hold(); await settle(); r.letGo();
    r.down(7, 1); await settle();
    expect(r.counts.decoded).toBe(0);
    r.voice.dispose();
  });

  it('the line: a refused capture says the can-hear line; My voice off says the no-headset line', async () => {
    const said: string[] = [];
    // the client asks the headset for the microphone (`Headset.microphone`): a mock without one reads as no mic, and says nothing
    const mic = (ask: () => Promise<MediaStream | null>): Promise<MediaStream | null> => ask();
    const headset = { microphone: mic, modulate: (x: Float32Array) => x, noHeadset: () => { said.push('noHeadset'); }, noMicHear: () => { said.push('noMicHear'); } } as never;
    const r = rig({ failCapture: () => true, headset });
    r.hold(); await settle(); r.letGo();
    expect(said).toEqual(['noMicHear']);
    const off: string[] = [];
    const q = rig({ microphoneOn: false, headset: { microphone: mic, modulate: (x: Float32Array) => x, noHeadset: () => { off.push('noHeadset'); }, noMicHear: () => { off.push('noMicHear'); } } as never });
    q.hold(); await settle();
    expect(off).toEqual(['noHeadset']);
    r.voice.dispose(); q.voice.dispose();
  });
});

describe('OT.R188: the microphone held for the match, except a Bluetooth call-profile one (the owner: "Switch now, untested")', () => {
  const OUT = [{ kind: 'audiooutput', deviceId: 'default', groupId: 'spk' }];

  it('a wideband mic on its own device: held for the match -- no release after the talk; let go at the match end', async () => {
    const r = rig({ trackSettings: () => ({ sampleRate: 48_000, groupId: 'usb' }), devices: () => OUT });
    r.hold(); await settle(); r.letGo(); await settle();
    expect(r.timers.pending, 'no release timer: the match').toEqual([]);
    r.voice.dispose();
    expect(r.track.stopped).toBe(1);
  });

  it('a 16 kHz mic (the call profile): the 60 s hold', async () => {
    const r = rig({ trackSettings: () => ({ sampleRate: 16_000, groupId: 'bt' }), devices: () => OUT });
    r.hold(); await settle(); r.letGo(); await settle();
    expect(r.timers.pending.map((t) => t.ms)).toEqual([VOICE_MIC_HOLD_ADAPTATION]);
    r.voice.dispose();
  });

  it("a mic sharing the output's device group: the 60 s hold", async () => {
    const r = rig({ trackSettings: () => ({ sampleRate: 48_000, groupId: 'spk' }), devices: () => OUT });
    r.hold(); await settle(); r.letGo(); await settle();
    expect(r.timers.pending.map((t) => t.ms)).toEqual([VOICE_MIC_HOLD_ADAPTATION]);
    r.voice.dispose();
  });

  it('a mic whose rate the browser does not tell: the 60 s hold', async () => {
    const r = rig({ devices: () => OUT });
    r.hold(); await settle(); r.letGo(); await settle();
    expect(r.timers.pending.map((t) => t.ms)).toEqual([VOICE_MIC_HOLD_ADAPTATION]);
    r.voice.dispose();
  });

  it('a devicechange that turns the held mic into a call-profile one starts the 60 s release; back again cancels it', async () => {
    let rate = 48_000;
    const r = rig({ trackSettings: () => ({ sampleRate: rate, groupId: 'usb' }), devices: () => OUT });
    r.hold(); await settle(); r.letGo(); await settle();
    expect(r.timers.pending).toEqual([]);
    rate = 16_000;
    r.mediaDevices.dispatchEvent(new Event('devicechange')); await settle();
    expect(r.timers.pending.map((t) => t.ms)).toEqual([VOICE_MIC_HOLD_ADAPTATION]);
    rate = 48_000;
    r.mediaDevices.dispatchEvent(new Event('devicechange')); await settle();
    expect(r.timers.pending, 'wideband again: the match').toEqual([]);
    r.voice.dispose();
  });

  it('a hold given by the page (micHold) wins over the test', async () => {
    const r = rig({ micHold: 3_000, trackSettings: () => ({ sampleRate: 48_000, groupId: 'usb' }), devices: () => OUT });
    r.hold(); await settle(); r.letGo(); await settle();
    expect(r.timers.pending.map((t) => t.ms)).toEqual([3_000]);
    r.voice.dispose();
  });
});

/**
 * BT-MIC-HOLD (2026-12-21; product track, a browser adaptation): the measured headset (`voiceHearHold.test.ts`) -- the
 * browser tells 48 kHz for it and a group of its own, so the client held it for the match and the player lost the game's
 * sound for the match (or, where the group matched, for 60 s after every talk). Its name says Bluetooth: let go 3 s after.
 */
describe('BT-MIC-HOLD: a microphone named as Bluetooth is let go 3 s after the talk, not held for the match or 60 s', () => {
  const OUT = [{ kind: 'audiooutput', deviceId: 'default', groupId: 'spk' }];
  const BEATS = 'Default - Headset (Beats Solo 4 Hands-Free AG Audio) (Bluetooth)';

  it('RED: the measured headset (48 kHz told, its own group): a 3 s release, and the timer lets the track go', async () => {
    const r = rig({ trackLabel: () => BEATS, trackSettings: () => ({ sampleRate: 48_000, groupId: 'bt' }), devices: () => OUT });
    r.hold(); await settle(); r.letGo(); await settle();
    expect(r.timers.pending.map((t) => t.ms), 'was []: held for the match').toEqual([VOICE_MIC_HOLD_BLUETOOTH_ADAPTATION]);
    expect(r.track.stopped).toBe(0);
    r.timers.run();
    expect(r.track.stopped, 'let go by the 3 s timer').toBe(1);
    r.voice.dispose();
  });

  it("RED: the same headset where it shares the output's group, or tells no rate: 3 s, not the 60 s", async () => {
    const same = rig({ trackLabel: () => BEATS, trackSettings: () => ({ sampleRate: 48_000, groupId: 'spk' }), devices: () => OUT });
    same.hold(); await settle(); same.letGo(); await settle();
    expect(same.timers.pending.map((t) => t.ms)).toEqual([VOICE_MIC_HOLD_BLUETOOTH_ADAPTATION]);
    same.voice.dispose();
    const untold = rig({ trackLabel: () => BEATS, devices: () => OUT });
    untold.hold(); await settle(); untold.letGo(); await settle();
    expect(untold.timers.pending.map((t) => t.ms)).toEqual([VOICE_MIC_HOLD_BLUETOOTH_ADAPTATION]);
    untold.voice.dispose();
  });

  it('a press inside the 3 s keeps it open (no reopen), and the release starts again at that talk\'s end', async () => {
    const r = rig({ trackLabel: () => BEATS, trackSettings: () => ({ sampleRate: 48_000, groupId: 'bt' }), devices: () => OUT });
    r.hold(); await settle(); r.letGo(); await settle();
    r.hold(); await settle();
    expect(r.timers.pending, 'the press cancels the release').toEqual([]);
    expect(r.track.stopped, 'the same microphone, still open').toBe(0);
    r.letGo(); await settle();
    expect(r.timers.pending.map((t) => t.ms)).toEqual([VOICE_MIC_HOLD_BLUETOOTH_ADAPTATION]);
    r.voice.dispose();
  });

  it('a mic with another name is held as before: the match for a wideband one of its own, the 60 s for a call-profile one', async () => {
    const usb = rig({ trackLabel: () => 'Microphone (Blue Yeti) (046d:0ab7)', trackSettings: () => ({ sampleRate: 48_000, groupId: 'usb' }), devices: () => OUT });
    usb.hold(); await settle(); usb.letGo(); await settle();
    expect(usb.timers.pending, 'the match').toEqual([]);
    usb.voice.dispose();
    const low = rig({ trackLabel: () => 'Microphone (USB Audio)', trackSettings: () => ({ sampleRate: 16_000, groupId: 'usb' }), devices: () => OUT });
    low.hold(); await settle(); low.letGo(); await settle();
    expect(low.timers.pending.map((t) => t.ms)).toEqual([VOICE_MIC_HOLD_ADAPTATION]);
    low.voice.dispose();
  });

  it('a hold given by the page (micHold) still wins', async () => {
    const r = rig({ micHold: 'match', trackLabel: () => BEATS, trackSettings: () => ({ sampleRate: 48_000, groupId: 'bt' }), devices: () => OUT });
    r.hold(); await settle(); r.letGo(); await settle();
    expect(r.timers.pending).toEqual([]);
    r.voice.dispose();
  });

  it('a devicechange that swaps the held wideband mic for a Bluetooth one starts the 3 s release', async () => {
    let label = 'Microphone (Blue Yeti) (046d:0ab7)';
    const r = rig({ trackLabel: () => label, trackSettings: () => ({ sampleRate: 48_000, groupId: 'usb' }), devices: () => OUT });
    r.hold(); await settle(); r.letGo(); await settle();
    expect(r.timers.pending).toEqual([]);
    label = BEATS;
    r.mediaDevices.dispatchEvent(new Event('devicechange')); await settle();
    expect(r.timers.pending.map((t) => t.ms)).toEqual([VOICE_MIC_HOLD_BLUETOOTH_ADAPTATION]);
    r.voice.dispose();
  });
});

describe('OT.R188, the fresh review F1: a hold read for one mic never carries to the next', () => {
  it('a wideband mic let go (My voice off), then a call-profile mic pressed and let go while it opens: the 60 s, never the stale match', async () => {
    let rate = 48_000, on = true, slow = false;
    const r = rig({ micOn: () => on, slowMic: () => slow, trackSettings: () => ({ sampleRate: rate, groupId: 'usb' }), devices: () => [{ kind: 'audiooutput', deviceId: 'default', groupId: 'spk' }] });
    r.hold(); await settle(); r.letGo(); await settle();
    expect(r.timers.pending, 'the wideband mic: the match').toEqual([]);
    on = false; r.pad([]); await settle();
    expect(r.track.stopped, 'let go by My voice off').toBe(1);
    on = true; rate = 16_000; slow = true;                     // a Bluetooth headset now; its open is slow
    r.hold(); await settle(); r.letGo();                       // the mic asked (slow); let go before the open lands
    r.openMic(); await settle();
    expect(r.timers.pending.map((t) => t.ms), 'the call-profile mic: the 60 s').toEqual([VOICE_MIC_HOLD_ADAPTATION]);
    r.voice.dispose();
  });
});

describe("OT.R188, Codex's review of fc0b6a2074: the release re-planned whenever the devices' answer lands", () => {
  const OUT = [{ kind: 'audiooutput', deviceId: 'default', groupId: 'spk' }];
  /** The devices' answers, oldest first, each held until `answer()`. */
  const held = (): { enumerate: () => Promise<typeof OUT>; answer: () => void } => {
    const waiting: (() => void)[] = [];
    return { enumerate: () => new Promise((r) => { waiting.push(() => r(OUT)); }), answer: () => { waiting.shift()?.(); } };
  };

  it('a wideband mic let go before its open lands: the 60 s first (unread), then the match once the devices answer', async () => {
    const d = held();
    const r = rig({ slowMic: true, enumerate: d.enumerate, trackSettings: () => ({ sampleRate: 48_000, groupId: 'usb' }) });
    r.hold(); await settle(); r.letGo();                       // the mic asked (slow); let go before the open lands
    r.openMic(); await settle();
    expect(r.timers.pending.map((t) => t.ms), 'unread: the 60 s').toEqual([VOICE_MIC_HOLD_ADAPTATION]);
    d.answer(); await settle();
    expect(r.timers.pending, 'read wideband: the release cancelled, the match').toEqual([]);
    r.voice.dispose();
  });

  it('the devices answering while the open is still settling still re-plans (never left with no release for a call-profile mic)', async () => {
    const d = held();
    let rate = 48_000;
    const r = rig({ enumerate: d.enumerate, trackSettings: () => ({ sampleRate: rate, groupId: 'usb' }) });
    r.hold(); await settle(); d.answer(); await settle(); r.letGo(); await settle();
    expect(r.timers.pending, 'wideband: the match').toEqual([]);
    rate = 16_000;
    r.mediaDevices.dispatchEvent(new Event('devicechange'));
    d.answer(); await settle();
    expect(r.timers.pending.map((t) => t.ms), 'a call-profile mic now: the 60 s').toEqual([VOICE_MIC_HOLD_ADAPTATION]);
    r.voice.dispose();
  });
});


describe('AUDIO-CONSTRUCT-GATE (LATER 2388): the microphone capture asks the gate before each context', () => {
  it('RED: the device not answering -- a talk press makes no capture context (the constructor never called), says the gate\'s line, latches no refusal; the answer then lets the next press open it', async () => {
    let elements = 0, answer: (() => void) | null = null, forbid = true, made = 0;
    const gate = new AudioGate({
      active: () => true,
      element: () => { elements++; return { play: () => new Promise<void>((ok) => { answer = ok; }) }; },
      setTimeout: () => 0, clearTimeout: () => undefined, line: () => undefined,
    });
    const was = setAudioGate(gate);
    const g = globalThis as unknown as { AudioContext?: unknown }, wasCtx = g.AudioContext;
    const waiting: string[] = [];
    const r = rig({ defaultContext: true, headset: { microphone: (ask: () => Promise<MediaStream | null>) => ask(), modulate: (x: Float32Array) => x, noHeadset: () => { waiting.push('noHeadset'); }, audioWaiting: () => { waiting.push('audioWaiting'); } } as never });
    g.AudioContext = class extends FakeContext { constructor(options?: { sampleRate?: number }) { if (forbid) throw new Error('the AudioContext constructor was called while the device had not answered'); super(options); made++; r.contexts.push(this); } };
    try {
      r.hold(); await settle();
      expect(made, 'no capture context').toBe(0);
      expect(waiting, 'the gate\'s line, no no-headset').toEqual(['audioWaiting']);
      expect(r.track.stopped, 'the microphone let go').toBe(1);
      expect(elements, 'the device asked once').toBe(1);
      r.letGo();
      forbid = false;
      (answer as (() => void) | null)?.(); await settle();
      r.hold(); await settle();
      expect(r.capture(), 'the next press opens the capture').toBeDefined();
      expect(made, 'one capture context (the 8 kHz ask)').toBe(1);
      r.voice.dispose();
    } finally { setAudioGate(was); g.AudioContext = wasCtx; }
  });
});
