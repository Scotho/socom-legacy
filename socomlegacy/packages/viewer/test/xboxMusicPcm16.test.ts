// @vitest-environment jsdom
/**
 * LW-MUSIC-PCM16 (the Xbox lightweight fork; a browser memory adaptation, product track): the lightweight match keeps a
 * map's round music as the decoder's PCM16 too, not only the streams under LATER 1229's cap (`../src/soundData`
 * `storedStreamOf`'s `compact`); the standard engine's storage is as it was. The samples played are the same either way
 * (`../src/audio` `WebAudioOut.stream` expands x / 32768 into the AudioBuffer, as `floatStream` does at load).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { floatStream, isPcm16Stream, type Pcm16Stream } from '@s2u/sound';
import { matchLoader, type MatchWorker } from '../src/matchMount';
import { STREAM_PCM16_MAX_SAMPLES, storedStreamOf } from '../src/soundData';
import type { ViewerRequest, ViewerResponse } from '../src/worker';

const lean = vi.hoisted(() => ({ on: false }));
vi.mock('../src/audio', async (original) => ({ ...await original<typeof import('../src/audio')>(), leanXboxAudio: () => lean.on }));
afterEach(() => { lean.on = false; });

const pcm = (n: number, rate: number, stereo = false): Pcm16Stream => {
  const left = new Int16Array(n).map((_, i) => ((i * 7919) % 65536) - 32768);
  const right = stereo ? new Int16Array(n).map((_, i) => ((i * 104729) % 65536) - 32768) : left;
  return { storage: 'pcm16', left, right, sendLeft: null, sendRight: null, sampleRate: rate, voices: stereo ? 2 : 1, samples: [], peak: 1 };
};

describe('LW-MUSIC-PCM16: the stored stream', () => {
  it('compact: a 38 s music pair stays PCM16, half the floats\' bytes, and expands to the floats the load would have kept', () => {
    const s = pcm(38 * 32000, 32000, true);
    expect(s.left.length).toBeGreaterThanOrEqual(STREAM_PCM16_MAX_SAMPLES);   // non-vacuity: over LATER 1229's cap
    const kept = storedStreamOf(s, true), floats = storedStreamOf(s);
    expect(isPcm16Stream(kept)).toBe(true);
    expect(isPcm16Stream(floats)).toBe(false);
    expect(kept.left.byteLength + kept.right.byteLength).toBe((floats.left.byteLength + floats.right.byteLength) / 2);
    const expanded = floatStream(kept);
    for (const side of ['left', 'right'] as const) {
      const a = expanded[side] as Float32Array, b = floats[side] as Float32Array;
      let differ = a.length === b.length ? 0 : 1;
      for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) differ++;
      expect(differ).toBe(0);
    }
    expect(kept.right).not.toBe(kept.left);
  });

  it('compact: a kept long stream holds only its samples, a mono one array for both sides', () => {
    const big = new Int16Array(STREAM_PCM16_MAX_SAMPLES + 4096).map((_, i) => i % 30000), view = big.subarray(0, STREAM_PCM16_MAX_SAMPLES + 96);
    const kept = storedStreamOf({ ...pcm(1, 22050), left: view, right: view }, true);
    expect(kept.left.buffer.byteLength).toBe(view.byteLength);
    expect(kept.right).toBe(kept.left);
  });

  it('not compact (the standard engine): a long stream is floats, as LATER 1229 left it', () => {
    expect(storedStreamOf(pcm(12 * 22050, 22050)).left).toBeInstanceOf(Float32Array);
    expect(storedStreamOf(pcm(12 * 22050, 22050), false).left).toBeInstanceOf(Float32Array);
  });
});

describe('LW-MUSIC-PCM16: who asks for it', () => {
  const source = { kind: 'http', baseUrl: '/maps' } as const;
  const flush = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };
  /** A worker that answers each request in turn; the sound requests it was sent. */
  async function soundRequests(): Promise<ViewerRequest[]> {
    const asked: ViewerRequest[] = [];
    let message = (_event: MessageEvent<ViewerResponse>) => {};
    const say = (data: unknown) => message({ data } as MessageEvent<ViewerResponse>);
    const make = (): MatchWorker => ({
      postMessage: (request) => {
        asked.push(request);
        void Promise.resolve().then(() => {
          if (request.kind === 'load') say({ kind: 'map', id: request.id, map: { path: request.path, archive: request.path } });
          else if (request.kind === 'play') say({ kind: 'play', id: request.id, data: null });
          else if (request.kind === 'effects') say({ kind: 'effects', id: request.id, data: null });
          else if (request.kind === 'sound') { say({ kind: 'sound', id: request.id, data: { banks: [] } }); say({ kind: 'soundLoops', id: request.id, loops: [] }); }
        });
      },
      terminate: () => {},
      addEventListener: ((kind: string, listener: typeof message) => { if (kind === 'message') message = listener; }) as MatchWorker['addEventListener'],
    });
    const loader = matchLoader(source, make);
    try { const load = loader.load('mp2'); for (let i = 0; i < 8; i++) await flush(); await load; } finally { loader.dispose(); }
    return asked.filter((r) => r.kind === 'sound');
  }

  it('the lightweight match\'s sound request carries compactStreams', async () => {
    lean.on = true;
    const sound = await soundRequests();
    expect(sound).toHaveLength(1);
    expect(sound[0]).toMatchObject({ kind: 'sound', path: 'RUN/MP2.ZDB', compactStreams: true });
  });

  it('the standard engine\'s does not', async () => {
    const sound = await soundRequests();
    expect(sound).toHaveLength(1);
    expect('compactStreams' in sound[0]!).toBe(false);
  });
});
