import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RenderedSound } from '@s2u/sound';
import { leanXboxAudio, WebAudioOut } from '../src/audio';
import { ShotBufferPool, shotBufferFrames, SHOT_BUFFER_MIN_FRAMES } from '../src/shotBufferPool';

// The page's lightweight-match decision (`../src/lightweightMatchOptIn` `pageLightweightMatch`), held by the test; the
// cases that pass `directMix` never ask it.
const lightweight = vi.hoisted(() => ({ on: false }));
vi.mock('../src/lightweightMatchOptIn', async importOriginal => ({
  ...await importOriginal<typeof import('../src/lightweightMatchOptIn')>(), pageLightweightMatch: () => lightweight.on,
}));

// SHOT_BUFFER_POOL_ADAPTATION: a one-shot's playback storage is reused by size class, and only its own frames play.
const made = (channels: number, rate = 48000) => (length: number) => ({ numberOfChannels: channels, length, sampleRate: rate });

describe('ShotBufferPool', () => {
  it('sizes a sound to the least half-octave step of frames that holds it', () => {
    expect(shotBufferFrames(1)).toBe(SHOT_BUFFER_MIN_FRAMES);
    expect(shotBufferFrames(SHOT_BUFFER_MIN_FRAMES)).toBe(SHOT_BUFFER_MIN_FRAMES);
    expect(shotBufferFrames(SHOT_BUFFER_MIN_FRAMES + 1)).toBe(5793);
    expect(shotBufferFrames(5794)).toBe(SHOT_BUFFER_MIN_FRAMES * 2);
    expect(shotBufferFrames(40_000)).toBe(46_341);
    expect(shotBufferFrames(50_000)).toBe(65_536);
    for (const frames of [1, 4097, 5793, 5794, 30_000, 46_341, 46_342, 200_000]) expect(shotBufferFrames(frames)).toBeGreaterThanOrEqual(frames);
  });

  it('serves sounds of different lengths in one class from the same storage', () => {
    const pool = new ShotBufferPool<ReturnType<ReturnType<typeof made>>>(1 << 24);
    const first = pool.take(2, 50_000, 48000, made(2));
    expect(first.length).toBe(65_536);
    pool.put(first);
    expect(pool.take(2, 61_000, 48000, made(2))).toBe(first);
    expect(pool.stats()).toEqual({ taken: 1, made: 1, idleBytes: 0 });
  });

  it('never serves another channel count or rate, a buffer too short or past twice the class, nor one buffer twice', () => {
    const pool = new ShotBufferPool<ReturnType<ReturnType<typeof made>>>(1 << 24);
    const stereo = pool.take(2, 5000, 48000, made(2));
    pool.put(stereo); pool.put(stereo);
    expect(pool.take(4, 5000, 48000, made(4))).not.toBe(stereo);
    expect(pool.take(2, 5000, 44100, made(2, 44100))).not.toBe(stereo);
    expect(stereo.length).toBe(5793);
    expect(pool.take(2, 9000, 48000, made(2))).not.toBe(stereo);    // too short
    expect(pool.take(2, 2000, 48000, made(2))).toBe(stereo);        // one class up from 4096: served
    pool.put(stereo);
    const long = pool.take(2, 20_000, 48000, made(2)); pool.put(long);
    expect(pool.take(2, 4000, 48000, made(2))).toBe(stereo);        // the shortest that holds it, not the long one
    pool.put(stereo);
    expect(pool.take(2, 5000, 48000, made(2))).toBe(stereo);
    expect(pool.take(2, 5000, 48000, made(2))).not.toBe(stereo);
  });

  it('keeps no more idle storage than its budget, letting the oldest go', () => {
    const one = 2 * SHOT_BUFFER_MIN_FRAMES * 4;
    const pool = new ShotBufferPool<ReturnType<ReturnType<typeof made>>>(2 * one);
    const a = made(2)(SHOT_BUFFER_MIN_FRAMES), b = made(2)(SHOT_BUFFER_MIN_FRAMES), c = made(2)(SHOT_BUFFER_MIN_FRAMES);
    pool.put(a); pool.put(b); pool.put(c);
    expect(pool.stats().idleBytes).toBe(2 * one);
    expect(pool.take(2, 1, 48000, made(2))).toBe(b);
    expect(pool.take(2, 1, 48000, made(2))).toBe(c);
    expect(pool.take(2, 1, 48000, made(2))).not.toBe(a);
    // One larger than the whole budget is not kept.
    const big = made(4)(SHOT_BUFFER_MIN_FRAMES * 2); pool.put(big);
    expect(pool.stats().idleBytes).toBe(0);
    expect(() => new ShotBufferPool(-1)).toThrow(RangeError);
  });
});

class Node {
  buffer: Buffer | null = null;
  onended: (() => void) | null = null;
  started: unknown[] | null = null;
  readonly gain = { value: 1, setTargetAtTime() {}, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} };
  channelCount = 2; channelCountMode = 'max';
  connect(): void {}
  disconnect(): void {}
  addEventListener(): void {}
  start(...args: unknown[]): void { this.started = args; }
  stop(): void {}
}
interface Buffer { numberOfChannels: number; length: number; sampleRate: number; channels: Float32Array[]; copyToChannel(data: Float32Array, channel: number, offset?: number): void; getChannelData(channel: number): Float32Array }
class Context {
  static current: Context;
  readonly sources: Node[] = [];
  readonly destination = new Node();
  state = 'running'; sampleRate = 48000; currentTime = 0; buffers = 0;
  constructor() { Context.current = this; }
  createGain(): Node { return new Node(); }
  createChannelSplitter(): Node { return new Node(); }
  createChannelMerger(): Node { return new Node(); }
  createConvolver(): Node { return new Node(); }
  createBufferSource(): Node { const n = new Node(); this.sources.push(n); return n; }
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): Buffer {
    this.buffers++;
    const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    return { numberOfChannels, length, sampleRate, channels,
      copyToChannel(data, channel, offset = 0) { channels[channel]!.set(data, offset); },
      getChannelData(channel) { return channels[channel]!; } };
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  close(): Promise<void> { return Promise.resolve(); }
}
const sound = (frames: number, value: number): RenderedSound => ({ left: new Float32Array(frames).fill(value), right: new Float32Array(frames).fill(-value),
  sendLeft: null, sendRight: null, sampleRate: 48000, voices: 1, samples: [], peak: Math.abs(value) });
afterEach(() => { vi.unstubAllGlobals(); lightweight.on = false; });
const output = (shotPoolBytes?: number) => {
  vi.stubGlobal('AudioContext', Context);
  const out = new WebAudioOut(null, { releaseLoopSamples: false, directMix: false, ...(shotPoolBytes === undefined ? {} : { shotPoolBytes }) }); out.prepare();
  return { out, ctx: Context.current };
};

describe('WebAudioOut with a shot pool', () => {
  it('plays a sound from a buffer of its class, for its own length only', () => {
    const { out, ctx } = output(1 << 24);
    out.play(sound(5000, 0.5));
    const source = ctx.sources.at(-1)!;
    expect(source.buffer!.length).toBe(5793);
    expect(source.started).toEqual([0, 0, 4999.999 / 48000]);
    expect(source.buffer!.channels[0]!.subarray(0, 5000).every(v => v === 0.5)).toBe(true);
    expect(source.buffer!.channels[1]!.subarray(0, 5000).every(v => v === -0.5)).toBe(true);
  });

  it('reuses an ended voice\'s storage for a sound of another length, with silence after the new sound', () => {
    const { out, ctx } = output(1 << 24);
    out.play(sound(8000, 0.5));
    const first = ctx.sources.at(-1)!, storage = first.buffer!, before = ctx.buffers;
    first.onended!();
    out.play(sound(5000, 0.25));
    const second = ctx.sources.at(-1)!;
    expect(second.buffer).toBe(storage);
    expect(ctx.buffers).toBe(before);
    expect(storage.channels[0]![4999]).toBe(0.25);
    expect([...storage.channels[0]!.subarray(5000, 5016)]).toEqual([0.25, ...new Array(15).fill(0)]);   // the last slope (none), then silence
    expect(second.started).toEqual([0, 0, 4999.999 / 48000]);
  });

  it('writes the reverb pair of a reused four-channel buffer too, with silence after it', () => {
    const { out, ctx } = output(1 << 24);
    const one = Float32Array.of(1);
    out.setReverb({ ll: one, lr: one, rl: one, rr: one, sampleRate: 48000 } as unknown as Parameters<WebAudioOut['setReverb']>[0]);
    const wet = (frames: number, value: number): RenderedSound => ({ ...sound(frames, value),
      sendLeft: new Float32Array(frames).fill(value / 2), sendRight: new Float32Array(frames).fill(-value / 2) });
    out.play(wet(8000, 0.5));
    const first = ctx.sources.at(-1)!, storage = first.buffer!;
    expect(storage.numberOfChannels).toBe(4);
    first.onended!();
    out.play(wet(5000, 0.25));
    expect(ctx.sources.at(-1)!.buffer).toBe(storage);
    for (const [c, v] of [0.25, -0.25, 0.125, -0.125].entries()) {
      expect(storage.channels[c]!.subarray(0, 5000).every(x => x === v)).toBe(true);
      expect([...storage.channels[c]!.subarray(5000, 5016)]).toEqual([v, ...new Array(15).fill(0)]);
    }
  });

  /**
   * What Chrome's `AudioBufferSourceHandler::RenderFromBuffer` puts out of one channel (read 2026-12-23): between two frames,
   * linear; past the buffer's last frame, the last slope carried on; a duration ends it at `ceil(duration frames / step)`
   * (builds before 150: at the nearest frame). Chrome adds `step` up where this multiplies, so at 44,100 a fresh buffer whose
   * length divides by 160 may play one sample more than here; the lengths below are none of those.
   */
  const chromePlays = (source: Node, channel: number, rate: number): number[] => {
    const b = source.buffer!, d = b.channels[channel]!, step = b.sampleRate / rate, duration = source.started![2] as number | undefined;
    const most = duration === undefined ? Infinity : Math.ceil(duration * b.sampleRate / step), out: number[] = [];
    for (let k = 0; k < most && k * step < b.length; k++) {
      const i = Math.floor(k * step), f = k * step - i, s = d[i]!;
      out.push(i + 1 < b.length ? s * (1 - f) + d[i + 1]! * f : i > 0 ? s + (s - d[i - 1]!) * f : s);
    }
    return out;
  };

  it('plays as from storage of its own to the last output sample, at the sound\'s rate and at another', () => {
    for (const rate of [48000, 44100, 96000]) for (const frames of [1, 2, 700, 4096, 5000, 5001, 5007]) {
      const noise = (seed: number): Float32Array => Float32Array.from({ length: frames }, (_, i) => Math.sin(i * i * 0.7 + seed));   // loud to its end
      const s: RenderedSound = { ...sound(frames, 0), left: noise(1), right: noise(2) };
      const own = output(); own.out.play(s);
      const fresh = own.ctx.sources.at(-1)!;
      const { out, ctx } = output(1 << 24);
      // Two earlier sounds' samples in the storage: one that fills its class (no room after it), one of the next.
      out.play(sound(4096, 0.9)); const a = ctx.sources.at(-1)!;
      out.play(sound(5793, 0.9)); const b = ctx.sources.at(-1)!, storage = [a.buffer, b.buffer];
      a.onended!(); b.onended!();
      out.play(s);
      const reused = ctx.sources.at(-1)!;
      expect(reused.buffer).toBe(storage[frames > 4096 ? 1 : 0]);
      for (const c of [0, 1]) {
        const want = chromePlays(fresh, c, rate), got = chromePlays(reused, c, rate);
        expect(got.length, `${frames} frames at ${rate}`).toBe(want.length);
        expect(Math.max(...got.map((v, i) => Math.abs(v - want[i]!))), `${frames} frames at ${rate}`).toBeLessThan(1e-6);
      }
    }
  });

  it('gives no storage to two voices at once; a stopped voice gives its own back only once its node ends', () => {
    const { out, ctx } = output(1 << 24);
    out.play(sound(5000, 0.5)); const a = ctx.sources.at(-1)!;
    out.play(sound(5000, 0.5)); const b = ctx.sources.at(-1)!;
    expect(b.buffer).not.toBe(a.buffer);
    const kept = a.buffer;
    const voice = out.play(sound(5000, 0.5)) as { stop(): void }, c = ctx.sources.at(-1)!, stopped = c.buffer;
    voice.stop();
    a.onended!();
    out.play(sound(5500, 0.5));
    expect(ctx.sources.at(-1)!.buffer).toBe(kept);
    // Stopped, its ramp not over: still its own.
    out.play(sound(5500, 0.5));
    expect(ctx.sources.at(-1)!.buffer).not.toBe(stopped);
    c.onended!();
    out.play(sound(5500, 0.5));
    expect(ctx.sources.at(-1)!.buffer).toBe(stopped);
    // Cut at once (no end reported): never given back.
    const cutBuffer = ctx.sources.at(-1)!.buffer;
    out.stopTransient();
    out.play(sound(5500, 0.5));
    expect(ctx.sources.at(-1)!.buffer).not.toBe(cutBuffer);
  });

  it('without a pool makes each play a buffer of its own length, started as before', () => {
    const { out, ctx } = output();
    out.play(sound(5000, 0.5));
    const source = ctx.sources.at(-1)!;
    expect(source.buffer!.length).toBe(5000);
    expect(source.started).toEqual([]);
  });

  it('is off on a page that is not the lightweight match when no option asks for it, and on when the page is', () => {
    vi.stubGlobal('AudioContext', Context);
    for (const on of [false, true]) {
      lightweight.on = on;
      expect(leanXboxAudio()).toBe(on);
      const out = new WebAudioOut(null, { releaseLoopSamples: false }); out.prepare();
      const ctx = Context.current;
      out.play(sound(5000, 0.5));
      const source = ctx.sources.at(-1)!;
      // Off: a buffer of the sound's own length, started with no arguments; on: its class's pooled storage.
      expect(source.buffer!.length).toBe(on ? 5793 : 5000);
      expect(source.started).toEqual(on ? [0, 0, 4999.999 / 48000] : []);
    }
  });
});
