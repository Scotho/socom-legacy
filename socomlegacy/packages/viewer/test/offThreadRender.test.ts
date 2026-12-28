import { describe, expect, it, vi } from 'vitest';
import { GRAIN, parseBankFile, renderSound, SampleCache, soundNameHash, VoiceScratch, type RenderedSound, type ReverbImpulse } from '@s2u/sound';
import { GameAudio, type AudioOut, type LoopHandle } from '../src/audio';
import { OFF_THREAD_SCRATCH_BYTES, renderHost, startRenderWorker, workerRenderer, type OneShotRequest, type RenderHostMessage, type RenderHostReply, type RenderWorker } from '../src/offThreadRender';
import type { SoundData } from '../src/soundData';
import { walkingSound } from '../src/xboxPrototype/sound';

/**
 * OFF_THREAD_RENDER_ADAPTATION (`../src/offThreadRender`): the worker's mix is the page's mix, float for float; a play
 * through `GameAudio` with a renderer set hands the output the same sound the play at its call does, a little later;
 * and what is asked of banks since replaced, of a worker since failed, or while muted is not played.
 */

/**
 * A 989snd bank file of one-TONE sounds over a one-block sample (`audio.parity.test.ts`'s builder). A sound may name its
 * own grains (`[type, delay in ticks, tone]`; a TONE's operand is a grain-data entry, the first unless `tone` says which: one
 * for each of `priorities`, alike but for that byte), and the sample may be longer
 * (`blocks`, 28 samples each) or looping: unset, the bytes are the one-TONE, one-block file's.
 */
function bankFile(block: string, sounds: readonly { name: string; vol?: number; pan?: number; grains?: readonly (readonly [number, number, number?])[] }[],
  adsr: readonly [number, number] = [0x000f, 0], sample: { blocks?: number; loop?: boolean } = {}, priorities: readonly number[] = [0]): Uint8Array {
  const n = sounds.length, grains = sounds.map(s => s.grains ?? [[GRAIN.TONE, 0] as const]), g = grains.reduce((k, l) => k + l.length, 0);
  const firstSound = 0x40, firstGrain = firstSound + 12 * n, pool = firstGrain + 8 * g, names = pool + 24 * priorities.length;
  const buckets: number[][] = Array.from({ length: 32 }, () => []);
  sounds.forEach((s, i) => buckets[soundNameHash(s.name)]!.push(i));
  const entries = buckets.reduce((k, b) => k + (b.length ? b.length + 1 : 0), 0);
  const size = names + 0x58 + 20 * entries;
  const b = new Uint8Array(size), v = new DataView(b.buffer);
  b.set([0x53, 0x42, 0x6c, 0x6b]);
  v.setUint32(4, 3, true); v.setUint32(8, 0x104, true); b.set([0x54, 0x45, 0x53, 0x54], 0x0c);
  v.setInt16(0x16, n, true); v.setInt16(0x18, g, true); v.setInt16(0x1a, 1, true);
  v.setUint32(0x1c, firstSound, true); v.setUint32(0x20, firstGrain, true); v.setUint32(0x34, pool, true); v.setUint32(0x38, names, true);
  let at = 0;
  sounds.forEach((s, i) => {
    const o = firstSound + 12 * i;
    v.setInt8(o, s.vol ?? 100); v.setInt8(o + 1, 3); v.setInt16(o + 2, s.pan ?? 0, true); v.setInt8(o + 4, grains[i]!.length); v.setInt32(o + 8, 8 * at, true);
    for (const [type, delay, tone = 0] of grains[i]!) { v.setUint32(firstGrain + 8 * at, type << 24 | 24 * tone, true); v.setInt32(firstGrain + 8 * at + 4, delay, true); at++; }
  });
  priorities.forEach((priority, i) => {
    const o = pool + 24 * i;
    v.setInt8(o, priority); v.setInt8(o + 1, 127); v.setInt8(o + 2, -60); v.setInt8(o + 7, 127); v.setUint16(o + 10, adsr[0], true); v.setUint16(o + 12, adsr[1], true);
    v.setUint16(o + 14, 1, true);                                     // into the reverb: all four channels
  });
  for (let i = 0; i < Math.min(8, block.length); i++) b[names + i] = block.charCodeAt(i);
  v.setUint32(names + 8, 0x58, true);
  let e = 0;
  for (let k = 0; k < 32; k++) {
    if (!buckets[k]!.length) { v.setInt16(names + 0x18 + 2 * k, -1, true); continue; }
    v.setInt16(names + 0x18 + 2 * k, e, true);
    for (const i of buckets[k]!) {
      const o = names + 0x58 + 20 * e++;
      for (let c = 0; c < Math.min(16, sounds[i]!.name.length); c++) b[o + c] = sounds[i]!.name.charCodeAt(c);
      v.setInt16(o + 16, i, true);
    }
    e++;
  }
  const blocks = sample.blocks ?? 1, vagBytes = 16 * blocks, vag = new Uint8Array(vagBytes);
  for (let k = 0; k < blocks; k++) { vag[16 * k] = 0x0c; vag.fill(0x11, 16 * k + 2, 16 * k + 16); }
  vag[vagBytes - 15] = sample.loop ? 3 : 1;
  // Inside a larger buffer, as a disc member's bytes are: a posted view would carry all of it.
  const whole = new Uint8Array(64 + 24 + size + vagBytes), file = whole.subarray(64), f = new DataView(whole.buffer, 64);
  f.setUint32(0, 3, true); f.setUint32(4, 2, true); f.setUint32(8, 24, true); f.setUint32(12, size, true); f.setUint32(16, 24 + size, true); f.setUint32(20, vagBytes, true);
  file.set(b, 24); file.set(vag, 24 + size);
  return file;
}

/** The page's renderer and the worker's host joined by queues: nothing is delivered until `flush`. */
function link() {
  const queue: (() => void)[] = [], posted: RenderHostMessage[] = [];
  const worker: RenderWorker = { onmessage: null, onerror: null, terminate: vi.fn(),
    postMessage(message) { posted.push(message); queue.push(() => host(message)); } };
  const host = renderHost(reply => { queue.push(() => worker.onmessage?.({ data: reply })); }, () => 0.5);
  let clock = 0;
  const renderer = workerRenderer(worker, () => clock);
  return { renderer, worker, posted, flush: (ms = 0) => { clock += ms; while (queue.length) queue.shift()!(); } };
}
const floats = (sound: RenderedSound) => ({ left: [...sound.left], right: [...sound.right], sendLeft: sound.sendLeft && [...sound.sendLeft], sendRight: sound.sendRight && [...sound.sendRight] });
const FILE = bankFile('TEST_AM', [{ name: '.SHOT' }, { name: '.STEP', vol: 60, pan: 40 }]);
const request = (over: Partial<OneShotRequest> = {}): OneShotRequest => ({ bank: 0, index: 0, vol: 0x400, pan: 0, globals: [], modifier: 0x400, ...over });
const here = (r: OneShotRequest): RenderedSound => { const bank = parseBankFile(FILE);
  return renderSound(bank, r.index, new SampleCache(bank.vag), { vol: r.vol, pan: r.pan, globals: r.globals, modifier: r.modifier, random: () => 0.5, state: new Map() }); };

describe('the worker\'s render is the page\'s render', () => {
  it('mixes every asked sound to the same floats, voices and peak, at each volume and pan', () => {
    const { renderer, flush } = link();
    renderer.setBanks([FILE]);
    for (const r of [request(), request({ vol: 0x123, pan: 90 }), request({ index: 1, vol: 0x3ff, pan: 270 }), request({ index: 1, modifier: null })]) {
      let got: RenderedSound | null | undefined;
      expect(renderer.render(r, sound => { got = sound && { ...sound, ...floats(sound) } as never; })).toBe(true);
      expect(got).toBeUndefined();
      flush();
      const control = here(r);
      expect(got).toMatchObject({ ...floats(control), sampleRate: control.sampleRate, voices: control.voices, peak: control.peak });
      expect(control.peak).toBeGreaterThan(0);
      expect(control.sendLeft).not.toBeNull();
    }
    expect(renderer.stats()).toMatchObject({ asked: 4, played: 4, failed: 0, waitingMax: 1 });
  });
  /**
   * HS-084: what the page's voice budget asks for (`../src/audio` `voiceAsks`: each voice at its own tone's priority until
   * its own end, LATER 1218) is `RenderedSound.tones`; without it every voice is held at the sound's highest priority to
   * the mix's end, the form LATER 1218 replaced.
   */
  it('answers with the voices the budget weighs, as the render at the call lists them (HS-084)', () => {
    const { renderer, flush } = link();
    renderer.setBanks([FILE]);
    let got = null as RenderedSound | null;                           // cast: assigned in the callback, never narrowed to null
    renderer.render(request(), sound => { got = sound; });
    flush();
    const control = here(request());
    expect(control.tones!.length).toBeGreaterThan(0);
    expect(got!.tones).toEqual(control.tones);
  });
  /**
   * HS-084: a field of the render left out of the worker's reply is silently missing on every live page and in no other
   * test (they have no `Worker`), so the reply is held to the render field by field, copied as a real worker copies it.
   * `samples` alone is empty by design: nothing on the page reads it.
   */
  it('loses no field of the render between the worker and the page (HS-084)', () => {
    const queue: (() => void)[] = [];
    const worker: RenderWorker = { onmessage: null, onerror: null, terminate: () => { /* none */ }, postMessage: m => { queue.push(() => host(m)); } };
    const host = renderHost(reply => { const copy = structuredClone(reply); queue.push(() => worker.onmessage?.({ data: copy })); }, () => 0.5);
    const renderer = workerRenderer(worker, () => 0);
    renderer.setBanks([FILE]);
    let got = null as RenderedSound | null;
    renderer.render(request(), sound => { got = sound && { ...sound, ...floats(sound) } as never; });
    while (queue.length) queue.shift()!();
    const control = here(request());
    expect(Object.keys(got!).sort()).toEqual(Object.keys(control).sort());
    expect({ ...got!, samples: null }).toEqual({ ...control, ...floats(control), samples: null });
  });
  it('sends the banks as copies of their own bytes, and the mixes\' storage back for the next render, which is as exact', () => {
    const { renderer, posted, flush } = link();
    renderer.setBanks([FILE]);
    const sent = posted[0] as Extract<RenderHostMessage, { type: 'banks' }>;
    expect(sent.files[0]!.buffer).not.toBe(FILE.buffer);
    expect(sent.files[0]!.buffer.byteLength).toBe(FILE.byteLength);
    const buffers: ArrayBufferLike[] = [];
    renderer.render(request(), sound => { buffers.push(sound!.left.buffer); sound!.left.fill(9); });
    flush();
    expect(posted.at(-1)).toMatchObject({ type: 'recycle' });
    let again: ReturnType<typeof floats> | null = null;
    renderer.render(request({ vol: 0x200 }), sound => { buffers.push(sound!.left.buffer, sound!.right.buffer, sound!.sendLeft!.buffer, sound!.sendRight!.buffer); again = floats(sound!); });
    flush();
    expect(buffers.slice(1)).toContain(buffers[0]);
    expect(new Set(buffers.slice(1)).size).toBe(4);
    expect(again).toEqual(floats(here(request({ vol: 0x200 }))));
  });
  it('answers null for a bank it does not hold, and lets go of what was asked of banks since replaced', () => {
    const { renderer, flush } = link();
    renderer.setBanks([FILE]);
    const got: (RenderedSound | null)[] = [];
    renderer.render(request({ bank: 3 }), sound => got.push(sound));
    flush();
    expect(got).toEqual([null]);
    renderer.render(request(), sound => got.push(sound));
    renderer.setBanks([FILE]);
    expect(got).toEqual([null, null]);
    flush();
    expect(got).toEqual([null, null]);
    renderer.render(request(), sound => got.push(sound));
    flush(12);
    expect(got[2]).not.toBeNull();
    expect(renderer.stats()).toMatchObject({ asked: 3, played: 1, failed: 2, waitMeanMs: 12, waitMaxMs: 12 });
  });
  it('a worker that fails answers what waits with null, takes nothing more, and is stopped once', () => {
    const { renderer, worker, flush } = link();
    renderer.setBanks([FILE]);
    const got: (RenderedSound | null)[] = [];
    renderer.render(request(), sound => got.push(sound));
    worker.onerror?.(new Error('gone'));
    expect(got).toEqual([null]);
    expect(renderer.render(request(), sound => got.push(sound))).toBe(false);
    flush(); renderer.dispose();
    expect(got).toEqual([null]);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});

/**
 * The worker's voice scratch (`OFF_THREAD_SCRATCH_BYTES`, `@s2u/sound` `VoiceScratch`) changes no float: through one host,
 * overlapping voices, a shorter sound after a longer one, the same sound at another volume and pan, then a longer one,
 * each reply is `renderSound`'s with no scratch and no output storage, element for element -- at the worker's budget and
 * at one smaller than a voice (every voice falls back to its own array) -- and a reply already posted is not touched by
 * the renders after it. The scratch starts full of NaN, so a sample it is read before it is written shows.
 */
describe('the worker voice scratch keeps the mix exact', () => {
  const T = GRAIN.TONE, K = GRAIN.KILL_VOICES;
  // 16 blocks: 448 samples, past the 200-sample tick, so voices a tick apart overlap.
  const PLAIN = bankFile('TEST_AM', [
    { name: '.MULTI', grains: [[T, 0], [T, 1], [T, 1]] }, { name: '.SINGLE' }, { name: '.LONG', grains: [[T, 0], [T, 2], [T, 5]] },
  ], [0x000f, 0], { blocks: 16 });
  // Looping: the KILL_VOICES grain ends the voices.
  const KILLED = bankFile('TEST_AM', [
    { name: '.MULTI', grains: [[T, 0], [T, 1], [K, 3]] }, { name: '.SINGLE', grains: [[T, 0], [K, 1]] }, { name: '.LONG', grains: [[T, 0], [T, 2], [K, 7]] },
  ], [0x000f, 0], { blocks: 2, loop: true });
  const ORDER: Partial<OneShotRequest>[] = [{ index: 0 }, { index: 1 }, { index: 0, vol: 0x1a7, pan: 300 }, { index: 2, vol: 0x3ff, pan: 45 }];
  type Reply = Extract<RenderHostReply, { sampleRate: number }>;
  for (const bytes of [OFF_THREAD_SCRATCH_BYTES, 128]) {
    it(`replies with renderSound's floats, voices and peak, and leaves earlier replies alone (${bytes} bytes)`, () => {
      const scratch = new VoiceScratch(bytes);
      scratch.use(allocate => { allocate(Math.floor(bytes / 4)).fill(NaN); });
      const replies: RenderHostReply[] = [];
      const host = renderHost(reply => { replies.push(reply); }, () => 0.5, scratch);
      host({ type: 'banks', epoch: 1, files: [PLAIN, KILLED] });
      const kept: { reply: Reply; copy: Float32Array[] }[] = [];
      const control = [PLAIN, KILLED].map(file => { const bank = parseBankFile(file); return { bank, samples: new SampleCache(bank.vag) }; });
      const state = new Map<string, number>();
      let id = 0;
      for (const bank of [0, 1]) {
        for (const over of ORDER) {
          const r = request({ bank, ...over });
          host({ type: 'render', id: ++id, epoch: 1, request: r });
          const reply = replies.at(-1) as Reply;
          expect(reply.id).toBe(id);
          expect(reply.left).not.toBeNull();
          const plain = renderSound(control[bank]!.bank, r.index, control[bank]!.samples,
            { vol: r.vol, pan: r.pan, globals: r.globals, modifier: r.modifier, random: () => 0.5, state });
          if (r.index !== 1) expect(plain.voices).toBeGreaterThanOrEqual(2);
          expect(plain.sendLeft).not.toBeNull();
          expect(reply.left).toEqual(plain.left);
          expect(reply.right).toEqual(plain.right);
          expect(reply.sendLeft).toEqual(plain.sendLeft);
          expect(reply.sendRight).toEqual(plain.sendRight);
          expect([reply.sampleRate, reply.voices, reply.peak]).toEqual([plain.sampleRate, plain.voices, plain.peak]);
          expect(plain.peak).toBeGreaterThan(0);
          kept.push({ reply, copy: [reply.left, reply.right, reply.sendLeft!, reply.sendRight!].map(c => c.slice()) });
        }
      }
      // The longer sound came after the shorter: its length is past the single voice's.
      expect(kept[3]!.reply.left.length).toBeGreaterThan(kept[1]!.reply.left.length);
      for (const { reply, copy } of kept) expect([reply.left, reply.right, reply.sendLeft, reply.sendRight]).toEqual(copy);
      // The scratch was used where it fits, and held to its budget where it does not.
      if (bytes === OFF_THREAD_SCRATCH_BYTES) expect(scratch.retainedBytes).toBe(bytes);
      else expect(scratch.retainedBytes).toBeLessThanOrEqual(bytes);
    });
  }
});

class Recorder implements AudioOut {
  unlocked = true;
  played: ReturnType<typeof floats>[] = [];
  get state(): string { return 'running'; }
  unlock(): void { this.unlocked = true; }
  setGain(): void { /* the master */ }
  play(sound: RenderedSound): void { this.played.push(floats(sound)); }
  setReverb(_ir: ReverbImpulse | null): void { /* none */ }
  rampReverb(): void { /* none */ }
  loop(): LoopHandle | null { return null; }
}
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const data = (): SoundData => ({
  archive: 'TEST', banks: [{ file: 'TEST_am.bnk', bytes: FILE }], materials: [], params: [], weapons: [], callbacks: [], callbackVolumes: [],
  defaultMaterial: 0, beds: { outside: [], inside: [] }, emitters: [], reverb: { preset: null, indoor: [], outdoor: [] }, missing: [],
} as unknown as SoundData);
function game() {
  const out = new Recorder(), audio = new GameAudio(out, () => 0.5);
  audio.setData(data()); audio.setListener(IDENTITY);
  return { out, audio };
}

describe('GameAudio with a renderer set', () => {
  it('plays the same sound as the play at its call, when the worker\'s mix comes back; the play is counted at its call', () => {
    const control = game();
    expect(control.audio.play('.SHOT', [3, 0, -4])).toBe(true);
    expect(control.audio.play('.STEP', null, 'play', 0.5)).toBe(true);
    const { out, audio } = game(), { renderer, flush } = link();
    audio.setOffThreadRenderer(renderer);
    expect(audio.play('.SHOT', [3, 0, -4])).toBe(true);
    expect(audio.play('.STEP', null, 'play', 0.5)).toBe(true);
    expect(out.played).toHaveLength(0);
    expect(audio.stats().played).toBe(2);
    expect(audio.stats().recent.map(r => [r.name, r.vol, r.pan])).toEqual(control.audio.stats().recent.map(r => [r.name, r.vol, r.pan]));
    flush();
    expect(out.played).toEqual(control.out.played);
    expect(out.played[0]!.left.some(x => x !== 0)).toBe(true);
    expect(audio.stats().recent.map(r => [r.seconds, r.voices])).toEqual(control.audio.stats().recent.map(r => [r.seconds, r.voices]));
    expect(audio.stats().render).toMatchObject({ renders: 0, offThread: { asked: 2, played: 2, failed: 0 } });
    expect(control.audio.stats().render).toMatchObject({ renders: 2, offThread: null });
  });
  it('does not play a mix asked of the last map\'s banks, nor one that comes back to a muted page', () => {
    const { out, audio } = game(), { renderer, flush } = link();
    audio.setOffThreadRenderer(renderer);
    audio.play('.SHOT');
    audio.setData(data());
    flush();
    expect(out.played).toHaveLength(0);
    audio.play('.SHOT');
    audio.setMuted(true);
    flush();
    expect(out.played).toHaveLength(0);
    audio.setMuted(false);
    audio.play('.SHOT');
    flush();
    expect(out.played).toHaveLength(1);
  });
  it('renders at the call again once the renderer is let go, or when it takes nothing; an ambience layer\'s gain always does', () => {
    const { out, audio } = game(), { renderer, worker, flush } = link();
    audio.setOffThreadRenderer(renderer);
    audio.play('.SHOT', null, 'ambience', 1, 0.5);
    expect(out.played).toHaveLength(1);
    worker.onerror?.(new Error('gone'));
    audio.play('.SHOT');
    expect(out.played).toHaveLength(2);
    audio.setOffThreadRenderer(null);
    audio.play('.SHOT');
    flush();
    expect(out.played).toHaveLength(3);
    expect(out.played[2]).toEqual(out.played[1]);
  });
});

/** HS-084: what a play asks of the 48 voices, on the full pages (`GameAudio` with the renderer set) and the lightweight one. */
describe('the voices a play asks for are the same with the worker and without (HS-084)', () => {
  // Two tones of their own priority and end each: the form for a render without the list (both at the higher, to the mix's end) differs.
  const TWO = bankFile('TEST_AM', [{ name: '.SHOT', grains: [[GRAIN.TONE, 0, 0], [GRAIN.TONE, 40, 1]] }, { name: '.STEP', vol: 60, pan: 40, grains: [[GRAIN.TONE, 0, 1], [GRAIN.TONE, 20, 0]] }],
    undefined, undefined, [99, 10]);
  const asks = (mount: (audio: GameAudio, renderer: ReturnType<typeof link>['renderer'] | null) => void, worker: boolean): unknown[] => {
    const audio = new GameAudio(new Recorder(), () => 0.5, { now: () => 100 });
    audio.setData({ ...data(), banks: [{ file: 'TEST_am.bnk', bytes: TWO }] } as unknown as SoundData); audio.setListener(IDENTITY);
    const { renderer, flush } = link(), asked: unknown[] = [];
    mount(audio, worker ? renderer : null);
    const voices = (audio as unknown as { voices: { takeVoices(a: readonly unknown[], ...rest: unknown[]): number[] } }).voices, take = voices.takeVoices.bind(voices);
    voices.takeVoices = (a, ...rest) => { asked.push(structuredClone(a)); return take(a, ...rest); };
    audio.play('.SHOT', [3, 0, -4]); audio.play('.STEP', null, 'play', 0.5);
    flush();
    expect(audio.stats().render?.offThread?.played ?? 0).toBe(worker ? 2 : 0);
    return asked;
  };
  const still = { mode: () => 'walk', drawnFeet: () => [0, 0, 0], posture: () => 0, grid: () => null, gridOfGround: () => null, feet: () => [0, 0, 0] };
  for (const [page, mount] of [
    ['the full pages', (audio, renderer) => { if (renderer) audio.setOffThreadRenderer(renderer); }],
    ['the lightweight page', (audio, renderer) => { walkingSound(audio, still as never, { groundWish: () => ({ forward: 0, right: 0 }) } as never, renderer); }],
  ] as [string, Parameters<typeof asks>[0]][]) it(page, () => {
    const call = asks(mount, false);
    expect(call.map(a => (a as { priority: number }[]).map(v => v.priority))).toEqual([[99, 10], [10, 99]]);
    expect(asks(mount, true)).toEqual(call);
  });
});

describe('the page\'s warm-up with a renderer set', () => {
  it('decodes no sample ahead on the page: the worker holds the one-shots\' samples', () => {
    const warmed = game();
    for (let i = 0; i < 50; i++) warmed.audio.pump();
    const { audio } = game(), { renderer } = link();
    audio.setOffThreadRenderer(renderer);
    audio.setData(data());
    for (let i = 0; i < 50; i++) audio.pump();
    expect(audio.stats().decode.pending).toBe(0);
    expect(audio.stats().decoded).toBe(0);
    expect(audio.stats().decoded).toBeLessThanOrEqual(warmed.audio.stats().decoded);
  });
});

describe('a round\'s reset with a mix still on its way', () => {
  it('does not play what was asked before `stopTransient`; what is asked after it plays', () => {
    const { out, audio } = game(), { renderer, flush } = link();
    audio.setOffThreadRenderer(renderer);
    audio.play('.SHOT');
    audio.stopTransient();
    flush();
    expect(out.played).toHaveLength(0);
    audio.play('.SHOT');
    flush();
    expect(out.played).toHaveLength(1);
  });
});

/**
 * XBOX-INTEGRATE review F1 (LATER 1220 (a)'s instance limit, `FUN_0000d3b0`, kept on the opt-in worker path): a play
 * stolen while its worker mix is still pending does not sound when the mix comes back -- the same one voice as the
 * page-thread path. The bank's one sound carries `.MOVING_THRU_FO`'s rule (instance limit 1, flags 0x18: a louder play
 * steals a quieter one).
 */
describe('XBOX-INTEGRATE review F1: an instance stolen while its worker mix is pending stays stopped', () => {
  class Voices implements AudioOut {
    unlocked = true; played = 0; stopped = 0;
    get state(): string { return 'running'; }
    unlock(): void { /* open */ }
    setGain(): void { /* the master */ }
    play(_s: RenderedSound) { this.played++; return { stop: () => { this.stopped++; } }; }
    setReverb(_ir: ReverbImpulse | null): void { /* none */ }
    rampReverb(): void { /* none */ }
    loop(): LoopHandle | null { return null; }
  }
  const LIMITED = bankFile('TEST_AM', [{ name: '.RUSTLE' }]);
  { const bnk = LIMITED.subarray(24); bnk[0x40 + 5] = 1; bnk[0x40 + 6] = 0x18; }
  const limited = (): SoundData => ({ ...data(), banks: [{ file: 'TEST_am.bnk', bytes: LIMITED }] } as unknown as SoundData);
  for (const offThread of [false, true]) {
    it(`a quieter play then a louder one: one voice sounding (${offThread ? 'the worker' : 'the page thread'})`, () => {
      expect(parseBankFile(LIMITED).sounds[0]).toMatchObject({ instanceLimit: 1, flags: 0x18 });
      const out = new Voices(), audio = new GameAudio(out, () => 0.5, { now: () => 0 });
      audio.setData(limited()); audio.setListener(IDENTITY);
      const { renderer, flush } = link();
      if (offThread) audio.setOffThreadRenderer(renderer);
      expect(audio.play('.RUSTLE', null, 'play', 0.3)).toBe(true);
      expect(audio.play('.RUSTLE', null, 'play', 1)).toBe(true);
      flush();
      expect(out.played - out.stopped).toBe(1);
    });
  }
});

/**
 * SOUND-WORKER (seat-perf, 2026-11-28): the page's worker on every class. Its guard: what the worker mixes is what the
 * page mixes, sample for sample, under the same seeded draws and the same grain memory -- a sound with random grains
 * (RAND_DELAY, RAND_PB; no RAND_PLAY in this synthetic bank) and, with the disc, MP2's .AK47 shot. The control is a bare
 * render, not the page's play path, and each play ends before the next (the review's noted gaps).
 */
const seeded = (seed: number) => () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) / 0x1000000; };
describe("SOUND-WORKER: the worker's mix is the page's, sample for sample, under the same seeded draws", () => {
  it('a sound of random grains, five plays in a row on each side from one seed and one grain memory', () => {
    const file = bankFile('TEST_RN', [{ name: '.RAND', grains: [[GRAIN.RAND_PB, 0], [GRAIN.RAND_DELAY, 0], [GRAIN.TONE, 0]] }]);
    const queue: (() => void)[] = [];
    const worker: RenderWorker = { onmessage: null, onerror: null, terminate: vi.fn(),
      postMessage(message) { queue.push(() => host(message)); } };
    const host = renderHost(reply => { queue.push(() => worker.onmessage?.({ data: reply })); }, seeded(7));
    const renderer = workerRenderer(worker, () => 0);
    renderer.setBanks([file]);
    const bank = parseBankFile(file), samples = new SampleCache(bank.vag), pageRandom = seeded(7), state = new Map<string, number>();
    for (let i = 0; i < 5; i++) {
      const r = request({ vol: 0x200 + 0x40 * i, pan: 30 * i });
      let got: ReturnType<typeof floats> | null | undefined;
      renderer.render(r, sound => { got = sound && floats(sound); });
      while (queue.length) queue.shift()!();
      const control = renderSound(bank, 0, samples, { vol: r.vol, pan: r.pan, globals: r.globals, modifier: r.modifier, random: pageRandom, state });
      expect(got, `play ${i}`).toEqual(floats(control));
    }
  });
  const disc = process.env['SOCOM_DISC'];
  it.skipIf(!disc)("with the disc: a weapon's shot in MP2's banks, five plays, worker against page", async () => {
    const { soundFromDisc } = await import('../src/soundData');
    const { GameplayAudioSource } = await import('../../../tools/gameplayAudioSource');
    const d = await soundFromDisc(new GameplayAudioSource(disc!), 'RUN/MP2.ZDB', 'MP2');
    // The AK-47's shot (`.AK47`, MP2's effects bank): a weapon's own fire sound, as a firefight plays it.
    const fx = d.banks.find((b) => b.file === 'MP2_fx.bnk');
    const index = fx ? parseBankFile(fx.bytes).names.get('.AK47') : undefined;
    expect(index, "MP2_fx.bnk's .AK47").toBeTypeOf('number');
    const found = { file: fx!.bytes, index: index!, name: '.AK47' };
    const queue: (() => void)[] = [];
    const worker: RenderWorker = { onmessage: null, onerror: null, terminate: vi.fn(), postMessage(message) { queue.push(() => host(message)); } };
    const host = renderHost(reply => { queue.push(() => worker.onmessage?.({ data: reply })); }, seeded(11));
    const renderer = workerRenderer(worker, () => 0);
    renderer.setBanks([found!.file]);
    const bank = parseBankFile(found!.file), samples = new SampleCache(bank.vag), pageRandom = seeded(11), state = new Map<string, number>();
    for (let i = 0; i < 5; i++) {
      const r = request({ index: found!.index, vol: 0x300 + 0x20 * i, pan: 45 * i });
      let got: ReturnType<typeof floats> | null | undefined;
      renderer.render(r, sound => { got = sound && floats(sound); });
      while (queue.length) queue.shift()!();
      const control = renderSound(bank, found!.index, samples, { vol: r.vol, pan: r.pan, globals: r.globals, modifier: r.modifier, random: pageRandom, state });
      expect(control.left.length, found!.name).toBeGreaterThan(0);
      expect(got, `${found!.name} play ${i}`).toEqual(floats(control));
    }
  }, 60000);
});

describe("SOUND-WORKER: the page's worker, started once, or none", () => {
  it('none where there is no Worker, or its making throws; a renderer over the one it makes', () => {
    expect(startRenderWorker(undefined)).toBeNull();
    expect(startRenderWorker(() => { throw new Error('blocked'); })).toBeNull();
    const made: RenderWorker = { onmessage: null, onerror: null, terminate: vi.fn(), postMessage: vi.fn() };
    const r = startRenderWorker(() => made);
    expect(r).not.toBeNull();
    r!.dispose();
    expect(made.terminate).toHaveBeenCalledTimes(1);
  });
});

/**
 * SOUND-WORKER review folds (the fresh review of bc36b06dd8, PASS WITH FINDINGS; the controller: F1 blocks).
 * F1: the one-voice AI vocal queue holds each voice for its play's length (`./matchSound` `AiVocalQueue`), read from the
 * play at its call; a voice mixed off the page has no length yet, so a queued second line would start at once. A
 * 'voice' play is therefore mixed at its call, as before -- its length known, its queue as it was.
 */
describe("SOUND-WORKER F1: an AI voice is mixed at its call, so its queue knows its length", () => {
  it("a 'voice' play renders on the page at once with its length; a 'play' still goes to the worker", () => {
    const control = game();
    expect(control.audio.play('.SHOT', [3, 0, -4], 'voice')).toBe(true);
    const { out, audio } = game(), { renderer, flush } = link();
    audio.setOffThreadRenderer(renderer);
    expect(audio.play('.SHOT', [3, 0, -4], 'voice')).toBe(true);
    expect(out.played).toHaveLength(1);                                  // at its call, not when a mix comes back
    expect(out.played[0]).toEqual(control.out.played[0]);
    expect(audio.stats().recent.at(-1)!.seconds).toBeGreaterThan(0);    // the queue's hold: the voice's own length
    expect(audio.play('.SHOT', [3, 0, -4])).toBe(true);
    expect(out.played).toHaveLength(1);                                  // a gunshot: the worker's
    flush();
    expect(out.played).toHaveLength(2);
    expect(audio.stats().render).toMatchObject({ renders: 1, offThread: { asked: 1, played: 1 } });
  });
});

describe("SOUND-WORKER F3: the plays a dying worker lets go are counted, apart from a change of banks", () => {
  it("counts each render waiting at the worker's death as lost; a change of banks loses none", () => {
    const { renderer, worker } = link();
    renderer.setBanks([FILE]);
    renderer.render(request(), () => {});
    renderer.setBanks([FILE]);                                           // the banks changed: let go, not lost
    expect(renderer.stats()).toMatchObject({ lost: 0 });
    renderer.render(request(), () => {});
    renderer.render(request({ index: 1 }), () => {});
    worker.onerror?.(new Error('gone'));
    expect(renderer.stats()).toMatchObject({ lost: 2 });
  });
});
