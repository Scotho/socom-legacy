// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { noInput, type PadButton } from '../src/gamepad';
import { mountTaunts } from '../src/matchTaunts';
import type { SoundData } from '../src/soundData';
import { VOICE_CAPTURE_PROCESSOR, type WebCodecs } from '../src/voice/voiceCodec';
import { mountVoice } from '../src/voice/voiceClient';

/**
 * R4P-318 (3), a check: the forced talk end of R4P-318 (2) -- r0004's menu close at the death edge (`FUN_002d1d20`
 * D4:L181759-181763, from D4:L61775; `../src/voice/talkInput` `TalkInput.closeMenu`) -- reaches TALK-CUE-PCM's release
 * cue through the voice client's existing path (`../src/voice/voiceClient`, unchanged here): a death while
 * transmitting plays one reversed cue (r0004 0x0032c9d0, research 170 s5.4). The match's taunts part (`mountTaunts`)
 * feeds the voice client (`mountVoice`) as both pages do. Fakes only (WebCodecs, WebAudio, the microphone); a synthetic
 * cue table, no byte of the game's. Unit test; no browser.
 */

class FakeChunk {
  readonly data: Uint8Array; readonly timestamp: number;
  constructor(init: { timestamp: number; data: Uint8Array }) { this.timestamp = init.timestamp; this.data = Uint8Array.from(init.data); }
  get byteLength(): number { return this.data.byteLength; }
  copyTo(dest: Uint8Array): void { dest.set(this.data); }
}
class Codec {
  constructor(readonly init: { output: (o: never) => void }) {}
  configure(): void {}
  encode(): void { queueMicrotask(() => { this.init.output(new FakeChunk({ timestamp: 0, data: Uint8Array.of(0, 0) }) as never); }); }
  decode(): void {}
  async flush(): Promise<void> {}
  close(): void {}
  static async isConfigSupported(config: unknown) { return { supported: true, config }; }
}
const WC = { AudioEncoder: Codec, AudioDecoder: Codec, AudioData: class {}, EncodedAudioChunk: FakeChunk } as unknown as WebCodecs;

class FakeContext {
  currentTime = 0; state = 'running'; readonly destination = {};
  readonly buffers: { channels: number; rate: number; data: Float32Array[] }[] = [];
  readonly gains: unknown[] = [];
  readonly audioWorklet = { addModule: async (): Promise<void> => {} };
  createMediaStreamSource() { return { connect: () => undefined, disconnect: () => undefined }; }
  createGain() { const g = { gain: { value: 1 }, connect: () => undefined, disconnect: () => undefined }; this.gains.push(g); return g; }
  createBuffer(channels: number, length: number, rate: number) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    this.buffers.push({ channels, rate, data });
    return { getChannelData: (c: number) => data[c] ?? data[0]! };
  }
  createBufferSource() { return { buffer: null, start: () => undefined, connect: () => undefined, disconnect: () => undefined }; }
  async resume(): Promise<void> {}
  async close(): Promise<void> {}
}

const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };
const OWN = 3;
/** A synthetic 2,000-byte table (byte i = i mod 256): a grant cue opens on 0, a reversed one on the tail 0x21. */
const TABLE = Uint8Array.from({ length: 2000 }, (_, i) => i & 0xff);

describe('R4P-318 (3): the forced talk end reaches the release cue (TALK-CUE-PCM, voiceClient unchanged)', () => {
  it('a death while transmitting plays one reversed cue', async () => {
    let now = 0;
    const contexts: FakeContext[] = [];
    const client = { id: OWN, send: () => {}, sendVoice: () => {} };
    const voice = mountVoice({
      net: () => ({ client }) as never,
      tuners: () => ({ headset: 0.75 }),                         // HEADSET VOLUME above 0
      permission: async () => 'granted',
      talkCueTable: TABLE, talkCueTail: 0x21,
      microphone: async () => ({ getTracks: () => [] }) as unknown as MediaStream,
      microphoneOn: () => true,
      webCodecs: WC,
      diag: () => undefined,
      audioContext: () => { const c = new FakeContext(); contexts.push(c); return c as never; },
      clock: () => now * 1000,
      workletNode: (_ctx, name) => { expect(name).toBe(VOICE_CAPTURE_PROCESSOR); return { port: { onmessage: null }, connect: () => undefined, disconnect: () => undefined } as never; },
      workletUrl: async () => '/voice-capture.js',
    });
    const gate = { inMatch: true, alive: true, cameraOnSelf: true, spectator: false };
    const taunts = mountTaunts({
      net: () => ({ client, gate: () => gate }) as never,
      hud: { postMessage: () => {} },
      audio: { play: () => true as never, playStream: () => 'played' },
      custom: () => [], otherMenu: () => false, release: () => {}, clock: () => now,
    });
    taunts.setData({ taunts: { defaults: [], captions: {}, vocals: {} } } as unknown as SoundData);
    const frame = (held: PadButton[], dt = 0.05): boolean => { now += dt; const f = taunts.pad(new Set(held), noInput()); voice.pad(f.talk); return f.talk; };
    const floor = (holder: number | null): void => { voice.netDeps().voiceFloor({ type: 'voiceFloor', channel: 0, holder }); };
    const cues = (): string[] => contexts.flatMap((c) => c.buffers).filter((b) => b.channels === 2 && b.rate === 8000).map((b) => (b.data[0]![0] === 0 ? 'grant' : 'reversed'));

    frame(['Circle']);
    expect(frame(['Circle'], 0.45)).toBe(true);                  // route A talking
    await settle();
    frame(['Circle']); floor(OWN);                               // the floor granted: transmitting
    expect(cues()).toEqual(['grant']);
    gate.alive = false;                                          // the death edge
    expect(frame(['Circle'])).toBe(false);
    expect(cues()).toEqual(['grant', 'reversed']);
    for (let i = 0; i < 20; i++) frame(['Circle']);              // still held: nothing more
    frame([]);
    expect(cues()).toEqual(['grant', 'reversed']);
    voice.dispose(); taunts.dispose();
  });
});
