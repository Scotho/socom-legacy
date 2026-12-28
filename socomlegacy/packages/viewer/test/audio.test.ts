import { describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FsAssetSource } from '@s2u/archive/node';
import { GameplayAudioSource } from '../../../tools/gameplayAudioSource';
import { snowStepRequest } from '../src/snowFootsteps';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { parseSceneGraph, worldCollision } from '@s2u/scene';
import { BANK_GROUP_READING, PAN_RESET, parseBankFile, roundStreamGains, SLOT_FADE_TICKS, soundNameHash, TUNER_DEFAULTS, type RenderedSound, type ReverbImpulse, type StreamTuners, type StreamVoiceGains } from '@s2u/sound';
import {
  GameAudio, LISTENING_GAIN_PLACEHOLDER, LOOP_SECONDS_PLACEHOLDER, loopMasterGain, MUSIC_SLOT_HANDOVER_SECONDS, panGains, WebAudioOut,
  type AudioOut, type LoopHandle, type SoundGenerator,
} from '../src/audio';
import { ambienceLoops, emitterPosition, HEARTBEAT_SOUNDS, LADDER_SLIDE_SOUND, loopKey, renderAmbienceLoops, SOUND_STREAMS_PATH, soundFromDisc, type SoundData } from '../src/soundData';
import { WalkSounds, type WalkSignals } from '../src/walkSounds';
import type { AnimStats } from '../src/animator';
import { footfallsHeard } from '../src/remotePlayers';
import { RoundAudioHost } from '../src/roundAudioHost';
import { mountSound } from '../src/matchSound';
import { PerspectiveCamera } from 'three';
import { BodyFlag, type BodyState } from '../src/net/protocol';
import { type Pcm16Stream, type StoredStream } from '@s2u/sound';

it('uploads stored PCM16 streams directly as exact floats with unchanged channel gains and start times', () => {
  const buffers: { channels: Float32Array[]; sampleRate: number }[] = [];
  const starts: number[] = [], gainValues: { value: number }[] = [];
  class Ctx {
    state = 'running'; sampleRate = 48000; currentTime = 7; destination = {};
    createGain() {
      const gain = { value: 1, setTargetAtTime() {} }; gainValues.push(gain);
      return { gain, connect() {}, disconnect() {} };
    }
    createChannelSplitter() { return { connect() {}, disconnect() {} }; }
    createChannelMerger() { return { connect() {}, disconnect() {} }; }
    createBuffer(count: number, length: number, sampleRate: number) {
      const channels = Array.from({ length: count }, () => new Float32Array(length));
      buffers.push({ channels, sampleRate });
      return { numberOfChannels: count, length, sampleRate, getChannelData: (i: number) => channels[i],
        copyToChannel: (input: Float32Array, i: number) => {
          expect(input).toBeInstanceOf(Float32Array); channels[i]!.set(input);
        } };
    }
    createBufferSource() {
      return { buffer: null, onended: null, connect() {}, disconnect() {}, start: (when: number) => starts.push(when), stop() {} };
    }
  }
  const left = Int16Array.from({ length: 65536 }, (_, i) => i - 32768), right = left.slice().reverse();
  const sound: Pcm16Stream = { storage: 'pcm16', left, right, sendLeft: null, sendRight: null,
    sampleRate: 22050, voices: 2, samples: [], peak: 1 };
  const g = globalThis as unknown as { AudioContext?: unknown }, was = g.AudioContext;
  g.AudioContext = Ctx;
  try {
    const out = new WebAudioOut(); out.prepare();
    const gains = { left: [0.2, 0.3], right: [0.4, 0.5] } as StreamVoiceGains;
    out.playStream(sound, gains);
    expect(gainValues.slice(-5).map(g => g.value)).toEqual([1, 0.2, 0.3, 0.4, 0.5]);
    out.playMusic(sound, 0, gains);
    expect(starts).toEqual([7, 7]);
    expect(buffers).toHaveLength(2);
    for (const buffer of buffers) {
      expect(buffer.sampleRate).toBe(22050);
      expect(buffer.channels).toHaveLength(2);
      expect(Array.from(buffer.channels[0]!)).toEqual(Array.from(left, n => n / 32768));
      expect(Array.from(buffer.channels[1]!)).toEqual(Array.from(right, n => n / 32768));
    }
    expect(sound.left).toBe(left);
    out.stopMusic();
  } finally { g.AudioContext = was; }
});

const fixtures = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const haveSound = existsSync(resolve(fixtures, 'RUN/SOUNDS/BNKSTORE.ZAR')) && existsSync(resolve(fixtures, 'RUN/MP2.ZDB'));

/** An output that records what it was handed. */
class Recorder implements AudioOut {
  unlocked = false;
  gain = -1;
  played: RenderedSound[] = [];
  reverb: ReverbImpulse | null = null;
  ramps: [number, number][] = [];
  loops: { sound: RenderedSound; gains: [number, number]; stopped: boolean }[] = [];
  get state(): string { return this.unlocked ? 'running' : 'locked'; }
  unlock(): void { this.unlocked = true; }
  setGain(gain: number): void { this.gain = gain; }
  play(sound: RenderedSound): void { this.played.push(sound); }
  setReverb(ir: ReverbImpulse | null): void { this.reverb = ir; }
  rampReverb(depth: number, seconds: number): void { this.ramps.push([depth, seconds]); }
  loop(sound: RenderedSound): LoopHandle {
    const l = { sound, gains: [0, 0] as [number, number], stopped: false };
    this.loops.push(l);
    return { setGains: (left, right) => { l.gains = [left, right]; }, stop: () => { l.stopped = true; } };
  }
  /** Research 124: the streams, the music slot's plays (with their handover) and its stops. */
  streams: StoredStream[] = [];
  /** Each stream's and each slot cue's gains, in play order (research 186 §3.1: the group's level). */
  streamGains: StreamVoiceGains[] = [];
  musicGains: StreamVoiceGains[] = [];
  music: { sound: StoredStream; handover: number }[] = [];
  musicStops = 0;
  playStream(sound: StoredStream, gains?: StreamVoiceGains, _group?: number, _live?: () => StreamVoiceGains): void { this.streams.push(sound); if (gains) this.streamGains.push(gains); }
  playMusic(sound: StoredStream, handover: number, gains?: StreamVoiceGains, _group?: number, _live?: () => StreamVoiceGains): void { this.music.push({ sound, handover }); if (gains) this.musicGains.push(gains); }
  stopMusic(): void { this.musicStops++; }
}

const seeded = (seed: number) => (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };
/** A camera at the origin looking down -z (three.js's identity world matrix). */
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const STONE = 7;

let data: SoundData | null | undefined;
async function mp2(): Promise<SoundData> {
  if (data === undefined) data = await soundFromDisc(new FsAssetSource(fixtures), 'RUN/MP2.ZDB', 'MP2');
  if (!data) throw new Error('no sound data');
  return data;
}

it.skipIf(!haveSound)('generated one-shots preserve real-disc PCM, random consumption and recent metadata', async () => {
  class DirectRecorder extends Recorder {
    generated = 0;
    playGenerated(render: SoundGenerator) {
      this.generated++;
      const sound = render((length, send) => ({ left: new Float32Array(length), right: new Float32Array(length),
        sendLeft: send ? new Float32Array(length) : null, sendRight: send ? new Float32Array(length) : null }));
      this.play(sound); return { seconds: sound.left.length / sound.sampleRate, voices: sound.voices };
    }
  }
  const outputs = [new Recorder(), new DirectRecorder()], calls = [0, 0], results = [];
  for (const [i, out] of outputs.entries()) {
    const rand = seeded(7), audio = new GameAudio(out, () => { calls[i]!++; return rand(); }, { inline: false });
    audio.setData(await mp2()); out.unlock(); audio.setListener(IDENTITY);
    for (let n = 0; n < 4; n++) { audio.onFire('M4A1 SD', [n, 0, -5]); audio.onFootstep(STONE, [n, 0, -10]); }
    results.push(audio.stats().recent); audio.setData(null);
  }
  expect((outputs[1] as DirectRecorder).generated).toBe(8); expect(calls[1]).toBe(calls[0]); expect(results[1]).toEqual(results[0]);
  expect(outputs[1]!.played.length).toBe(outputs[0]!.played.length);
  for (let i = 0; i < outputs[0]!.played.length; i++) {
    const a = outputs[0]!.played[i]!, b = outputs[1]!.played[i]!;
    expect({ rate: b.sampleRate, peak: b.peak, voices: b.voices, samples: b.samples }).toEqual({ rate: a.sampleRate, peak: a.peak, voices: a.voices, samples: a.samples });
    for (const channel of ['left', 'right', 'sendLeft', 'sendRight'] as const) {
      const ac = a[channel], bc = b[channel];
      if (!ac) expect(bc).toBeNull(); else expect(Buffer.from(ac.buffer, ac.byteOffset, ac.byteLength).equals(Buffer.from(bc!.buffer, bc!.byteOffset, bc!.byteLength))).toBe(true);
    }
  }
});

/**
 * PAR-89 (research 305, from Chris's PR #90): the dry trigger's `.GUN_EMPTY` (`FUN_005c0fd0` D:L476617-476620, the kit's
 * handle +0x88c set from ELF 0x65f8f8 by `FUN_005c7e00` D:L480569-480570) through the unplaced play (vtable +0xc,
 * research 122 R122.4); and the slide's `~LADDER_SLIDE` (ELF 0x65f558), one local placed handle held while the top action
 * is "Ladderslide" (`FUN_00550ef0` D:L418407-418422), stopped and released on its end (D:L418408-418413).
 */
describe("the empty click and the ladder slide's loop (PAR-89, research 305)", () => {
  const dry = { type: 'dry' as const, weapon: { name: 'M4A1', id: 61, fireAnim: '', sounds: { close: null, med: null, far: null, reload: null } } };
  const signals: WalkSignals = { feet: () => [20000, 0, 0], grid: () => null, walking: () => true, stance: () => 'stand', wish: () => ({ forward: 0, right: 0 }) };

  it.skipIf(!haveSound)("a dry trigger plays the map's own .GUN_EMPTY unplaced, once per dry event, and no round or reload", async () => {
    const out = new Recorder(), audio = new GameAudio(out);
    audio.setData(await mp2()); out.unlock(); audio.setListener(IDENTITY);
    const sounds = new WalkSounds(audio, signals);
    sounds.fireEvent(dry);
    expect(audio.stats().byName['.GUN_EMPTY']).toBe(1);
    // Unplaced: the bank's own pan (PAN_RESET), full volume -- heard though the feet are 20000 units off.
    expect(audio.stats().recent.at(-1)).toMatchObject({ name: '.GUN_EMPTY', pan: PAN_RESET, vol: 1024 });
    expect(out.played).toHaveLength(1);
    sounds.fireEvent(dry);
    expect(audio.stats().byName['.GUN_EMPTY']).toBe(2);
    expect(out.played).toHaveLength(2);
    expect(sounds.counts.rounds).toBe(0);
    expect(sounds.counts.reloads).toBe(0);
  });

  it.skipIf(!haveSound)('the slide is one placed loop: started once, following its place, stopped on null, stopTransient and setData', async () => {
    const out = new Recorder(), audio = new GameAudio(out);
    audio.setData(await mp2()); out.unlock(); audio.setListener(IDENTITY);
    audio.setLadderSlide([10, 0, -10]);
    expect(out.loops).toHaveLength(1);
    const loop = out.loops[0]!, first = [...loop.gains];
    expect(first[0]).toBeGreaterThan(0);
    expect(first[1]).toBeGreaterThan(first[0]!);                             // to the right: the right side louder
    audio.setLadderSlide([-10, 0, -10]);
    expect(out.loops).toHaveLength(1);                                       // the same handle, moved
    expect(loop.gains[0]).toBeGreaterThan(loop.gains[1]);
    audio.setLadderSlide([0, 0, -150]);                                      // past RANGE's 100: silent, still held
    expect(loop.gains.every((g) => g === 0)).toBe(true);
    expect(loop.stopped).toBe(false);
    expect(audio.stats().ladderSlide).toBe(true);
    audio.setLadderSlide(null);
    expect(loop.stopped).toBe(true);
    expect(audio.stats().ladderSlide).toBe(false);
    audio.setLadderSlide([0, 0, -10]);
    const next = out.loops.at(-1)!;
    expect(next).not.toBe(loop);
    audio.stopTransient(); expect(next.stopped).toBe(true);
    audio.setLadderSlide([0, 0, -10]);
    const last = out.loops.at(-1)!;
    audio.setData(null); expect(last.stopped).toBe(true);
    expect(audio.stats().ladderSlide).toBe(false);
  });

  it.skipIf(!haveSound)("the slide's end keys it off through its tone's release (StopSound); the tail finishes, a new slide leaves it, a teardown ends it", async () => {
    // Review F2 (2026-10-14): a new play (D:L418415-418418) does not touch the old voice, which StopSound left to its
    // release; the port frees a released loop once its release has run, not at the next slide.
    class Releasing extends Recorder {
      released: { curve: Float32Array; seconds: number }[] = [];
      override loop(sound: RenderedSound): LoopHandle {
        const h = super.loop(sound);
        return { ...h, release: (curve, seconds) => { this.released.push({ curve, seconds }); } };
      }
    }
    let t = 100;
    const out = new Releasing(), audio = new GameAudio(out, undefined, { now: () => t });
    audio.setData(await mp2()); out.unlock(); audio.setListener(IDENTITY);
    audio.setLadderSlide([0, 0, -10]);
    const first = out.loops[0]!;
    audio.setLadderSlide(null);
    expect(out.released).toHaveLength(1);
    const { curve, seconds } = out.released[0]!;
    expect(curve.length).toBeGreaterThan(0);
    expect(seconds).toBeGreaterThan(0);
    expect(first.stopped).toBe(false);                                       // still sounding its release
    expect(audio.stats().ladderSlide).toBe(false);
    audio.setLadderSlide([0, 0, -10]);                                       // a new slide at once
    expect(first.stopped).toBe(false);                                       // leaves the old tail to finish
    const second = out.loops.at(-1)!;
    expect(second).not.toBe(first);
    t += seconds / 2; audio.setListener(IDENTITY);
    expect(first.stopped).toBe(false);
    t += seconds; audio.setListener(IDENTITY);
    expect(first.stopped).toBe(true);                                        // freed once its release has run
    expect(second.stopped).toBe(false);                                      // the held slide is untouched
    audio.setLadderSlide(null);
    expect(second.stopped).toBe(false);
    audio.stopTransient();
    expect(second.stopped).toBe(true);                                       // a teardown ends a tail at once
  });

  it.skipIf(!haveSound)('a map whose banks lack ~LADDER_SLIDE gets no loop and no stand-in', async () => {
    const full = await mp2();
    // MP2 without its own _am bank (the one that holds ~LADDER_SLIDE): the other banks keep theirs.
    const lacking: SoundData = { ...full, banks: full.banks.filter((b) => !/_am\.bnk$/i.test(b.file)) };
    const out = new Recorder(), audio = new GameAudio(out);
    audio.setData(lacking); out.unlock(); audio.setListener(IDENTITY);
    audio.setLadderSlide([0, 0, -10]);
    expect(out.loops).toHaveLength(0);
    expect(audio.stats().ladderSlide).toBe(false);
    expect(audio.stats().played).toBe(0);
  });

  it.skipIf(!haveSound)("the worker renders the slide's loop with the beds; the page plays only that render", async () => {
    const full = await mp2();
    const bare: SoundData = { ...full, beds: { outside: [], inside: [] }, layers: { outside: [], inside: [] }, emitters: [] };
    expect(ambienceLoops(bare).map((l) => l.name)).toEqual([LADDER_SLIDE_SOUND, ...HEARTBEAT_SOUNDS]);
    const out = new Recorder(), audio = new GameAudio(out, () => 0.5, { inline: false });
    audio.setData(bare); out.unlock(); audio.setListener(IDENTITY);
    audio.setLadderSlide([0, 0, -10]);
    expect(audio.stats().ladderSlide).toBe(false);                           // no worker render yet: nothing on the page's thread
    audio.setLadderSlide(null);
    const loops = renderAmbienceLoops(bare, 1, 0.02);
    expect(loops.map((l) => l.name)).toContain(loopKey(LADDER_SLIDE_SOUND, 1));
    audio.setLoops(loops);
    expect(audio.stats().ladderSlide).toBe(false);                           // the slide ended before the render came
    audio.setLadderSlide([0, 0, -10]);
    expect(audio.stats().ladderSlide).toBe(true);
    audio.stopTransient(); expect(audio.stats().ladderSlide).toBe(false);
  });
});

describe("the footfall cap leaves the page's own steps alone (PF-25; FUN_00552850)", () => {
  it("the page's own footfalls are never capped (L418860)", () => {
    // Four others nearer than 500 u: the cap's three slots are spent on others (`footfallsHeard`), and the page's own
    // walk (`WalkSounds`, never ranked) still sounds every step -- FUN_00552850 sets the viewer's own bit always.
    const other = (id: number, x: number): BodyState => ({ id, feet: [x, 0, 0], flags: BodyFlag.Alive }) as BodyState;
    expect([...footfallsHeard([other(2, 10), other(3, 20), other(4, 30), other(5, 40)], [0, 0, 0])!].sort()).toEqual([2, 3, 4]);
    const steps: unknown[] = [];
    const audio = { setAmbience: () => {}, onFootstep: (...a: unknown[]) => { steps.push(a); return '.STEP'; } } as unknown as GameAudio;
    const sounds = new WalkSounds(audio, {
      walking: () => true, feet: () => [0, 0, 0], stance: () => 'stand', wish: () => ({ forward: 1, right: 0 }), grid: () => null,
    });
    for (let i = 0; i < 8; i++) sounds.playEvent({ kind: 'footfall', foot: i % 2 ? 'right' : 'left', clip: 'seal_run', position: [0, 0.5, 0] });
    expect(sounds.counts.footfalls).toBe(8);
    expect(steps).toHaveLength(8);
  });
});

describe("LATER 1218: the one-shots share the driver's 48 voices (FUN_000178b8; ./voiceBudget)", () => {
  it.skipIf(!haveSound)('sixty plays of one sound at once: every one sounds (an equal priority steals the oldest), and no more voices are held than the range of its group; a teardown frees them all', async () => {
    const out = new Recorder(), audio = new GameAudio(out);
    audio.setData(await mp2()); out.unlock(); audio.setListener(IDENTITY);
    for (let i = 0; i < 60; i++) expect(audio.play('.GUN_EMPTY')).toBe(true);
    expect(out.played).toHaveLength(60);
    expect(audio.stats().dropped.voices).toBe(0);
    const budget = (audio as unknown as { voices: { busy(now: number): number } }).voices;
    const held = budget.busy(performance.now() / 1000);
    expect(held).toBeGreaterThan(0);
    expect(held).toBeLessThanOrEqual(48);
    audio.stopTransient();
    expect(budget.busy(performance.now() / 1000)).toBe(0);
  });

  /**
   * The controller's condition for LATER 1218, as the sweep it ruled on (2026-11-18): a busy moment -- the page's own
   * footsteps (one every 0.35 s, a run's cadence) and the three nearest others' (the footfall cap, `./remotePlayers`
   * FOOTFALL_CAP_READING), under N others firing an M4A1 from 20 to 300 u off for four seconds at 60 frames, full auto
   * (every 0.1 s, 600 a minute) or in bursts (three rounds once a second). A reading (the allocator `FUN_000178b8`
   * D:L14134 with the disc's priorities -- a step is one voice at 44 for 0.66 s; an M4A1 shot keys 55, 99 (1.12 s), 0, 0
   * -- not yet captured; the capture: about six bots firing full auto beside the player, the steps counted): every step
   * sounds with up to 4 shooters full auto or 8 in bursts; past that the 48 voices are all at 99 and the driver refuses
   * the steps, as the PS2 does. The fifteen-shooter case the condition first asked is the sweep's last row. Every shot
   * sounds in every row. The edge is range as well as count (the review of 416bd9d94b, F1): the first four shooters
   * stand within 90 u and play the close `.M4A1` (one voice at 99), the fifth is past it and plays `.M4A1_M` (two at
   * 99) -- so the rows at one range: within 90 u (60 u) every step sounds up to 4 and drops from 5; at medium range
   * (150 u) they begin to drop at 2 and mostly go at 3.
   */
  it.skipIf(!haveSound)('a busy moment, as a sweep: steps sound up to 4 close full-auto or 8 bursting shooters, fewer at medium range; past that the driver drops them (FUN_000178b8, a reading)', async () => {
    const data = await mp2();
    const run = (n: number, burst: boolean, range?: number): string => {
      let t = 100;
      const out = new Recorder(), audio = new GameAudio(out, seeded(7), { now: () => t });
      audio.setData(data); out.unlock(); audio.setListener(IDENTITY);
      const others: [number, number, number][] = Array.from({ length: 15 }, (_, i) => {
        const r = range ?? (i < 3 ? 10 + 8 * i : 20 + 20 * i), a = (i * 2 * Math.PI) / 15;
        return [r * Math.sin(a), 0, r * Math.cos(a)] as [number, number, number];
      });
      let own = 0, ownH = 0, near = 0, nearH = 0, shots = 0, shotsH = 0;
      for (let f = 0; f < 240; f++) {
        t = 100 + f / 60;
        audio.setListener(IDENTITY);
        if (f % 21 === 0) { own++; if (audio.onFootstep(STONE, null, { stance: 0 })) ownH++; }
        for (let i = 0; i < 15; i++) {
          if (i < 3 && (f + 7 * i) % 21 === 0) { near++; if (audio.onFootstep(STONE, others[i]!, { stance: 0 })) nearH++; }
          if (i >= n) continue;
          const fire = burst ? (f + 9 * i) % 60 < 18 && (f + i) % 6 === 0 : (f + i) % 6 === 0;
          if (fire) { shots++; if (audio.onFire('M4A1', others[i]!)) shotsH++; }
        }
      }
      return `${burst ? 'bursts' : 'full auto'} x${n}${range ? ` at ${range} u` : ''}: own ${ownH}/${own}, nearest ${nearH}/${near}, shots ${shotsH}/${shots}`;
    };
    const rows = [false, true].flatMap((burst) => [0, 3, 4, 5, 8, 10, 15].map((n) => run(n, burst)));
    rows.push(run(4, false, 60), run(5, false, 60), run(2, false, 150), run(3, false, 150));
    expect(rows).toEqual([
      'full auto x0: own 12/12, nearest 35/35, shots 0/0',
      'full auto x3: own 12/12, nearest 35/35, shots 120/120',
      'full auto x4: own 12/12, nearest 35/35, shots 160/160',   // at the edge: a script with another draw order heard 33/35
      'full auto x5: own 3/12, nearest 7/35, shots 200/200',
      'full auto x8: own 2/12, nearest 4/35, shots 320/320',
      'full auto x10: own 1/12, nearest 3/35, shots 400/400',
      'full auto x15: own 1/12, nearest 2/35, shots 600/600',
      'bursts x0: own 12/12, nearest 35/35, shots 0/0',
      'bursts x3: own 12/12, nearest 35/35, shots 36/36',
      'bursts x4: own 12/12, nearest 35/35, shots 48/48',
      'bursts x5: own 12/12, nearest 35/35, shots 60/60',
      'bursts x8: own 12/12, nearest 34/35, shots 96/96',
      'bursts x10: own 3/12, nearest 9/35, shots 120/120',
      'bursts x15: own 2/12, nearest 5/35, shots 180/180',
      'full auto x4 at 60 u: own 12/12, nearest 35/35, shots 160/160',
      'full auto x5 at 60 u: own 3/12, nearest 8/35, shots 200/200',
      'full auto x2 at 150 u: own 7/12, nearest 25/35, shots 80/80',
      'full auto x3 at 150 u: own 3/12, nearest 7/35, shots 120/120',
    ]);
  }, 180_000);
});

describe("LATER 1209: a callback's sound waits out its zAnim's WAIT (frag_start's .THROW_OBJECT 0.2 s late; FINDING-X13)", () => {
  it.skipIf(!haveSound)("the data carries frag_start's 0.2 s and HE_start's none; the page sounds frag_start's on the first frame 0.2 s on, HE_start's at once", async () => {
    const data = await mp2();
    const delays = new Map(data.callbackDelays ?? []);
    expect(delays.get('frag_start')).toEqual([Math.fround(0.2)]);
    expect(delays.get('HE_start')?.some((d) => d > 0) ?? false).toBe(false);
    let t = 100;
    const out = new Recorder(), audio = new GameAudio(out, Math.random, { now: () => t });
    audio.setData(data); out.unlock(); audio.setListener(IDENTITY);
    const before = out.played.length;
    audio.onAnimCallback('frag_start', [0, 0, 0]);
    expect(out.played.length).toBe(before);                         // not yet: the WAIT ahead of it
    t += 0.19; audio.setListener(IDENTITY);
    expect(out.played.length).toBe(before);
    t += 0.02; audio.setListener(IDENTITY);                         // the first frame past 0.2 s
    expect(out.played.length).toBe(before + 1);
    expect(audio.stats().recent.at(-1)!.name.trim()).toBe('.THROW_OBJECT');
    audio.onAnimCallback('HE_start', [0, 0, 0]);
    expect(out.played.length).toBe(before + 2);                     // at once
    // A teardown drops the delayed sounds still owed.
    audio.onAnimCallback('frag_start', [0, 0, 0]);
    audio.stopTransient();
    t += 1; audio.setListener(IDENTITY);
    expect(out.played.length).toBe(before + 2);
  });
});

describe("LATER 1220: a sound's instance limit (FUN_0000d274; ./voiceBudget instanceCheck)", () => {
  // MP7's own ambience bank holds it (MP7_AM: flags 0x18, limit 1; MP2's does not); the disc's maps as `everyMap` reads them.
  const mp7 = resolve(fixtures, 'RUN/MP7.ZDB');
  it.skipIf(!existsSync(mp7) || !existsSync(resolve(fixtures, 'RUN/SOUNDS/BNKSTORE.ZAR')))(".MOVING_THRU_FO on MP7 (limit 1, the quietest stolen): a second at the same loudness is refused; a louder one stops the first and sounds", async () => {
    let t = 100;
    const out = new Recorder(), audio = new GameAudio(out, seeded(3), { now: () => t });
    audio.setData(await soundFromDisc(new FsAssetSource(fixtures), 'RUN/MP7.ZDB', 'MP7')); out.unlock(); audio.setListener(IDENTITY);
    expect(audio.has('.MOVING_THRU_FO')).toBe(true);
    // Halfway between its full-volume radius and the edge of its RANGE (`rangeGain`): quieter; 5 u off: full volume.
    const [inner, outer] = (audio as unknown as { rangeOf(n: string): [number, number] }).rangeOf('.MOVING_THRU_FO');
    const mid = -(inner + outer) / 2;
    expect(audio.play('.MOVING_THRU_FO', [0, 0, mid])).toBe(true);
    const far = audio.stats().recent.at(-1)!.vol;
    expect(far).toBeLessThan(0x400);
    expect(audio.play('.MOVING_THRU_FO', [0, 0, mid])).toBe(false);          // the same volume: not louder, refused
    expect(audio.stats().dropped.instances).toBe(1);
    expect(audio.play('.MOVING_THRU_FO', [0, 0, -5])).toBe(true);           // nearer, louder: the first is stopped
    expect(audio.stats().recent.at(-1)!.vol).toBeGreaterThan(far);
    expect(audio.play('.MOVING_THRU_FO', [0, 0, -5])).toBe(false);           // full volume again: not louder
    expect(audio.stats().dropped.instances).toBe(2);
    t += 30;                                                                // both long over: a fresh one plays
    expect(audio.play('.MOVING_THRU_FO', [0, 0, mid])).toBe(true);
    // A sound without the limit is never counted.
    expect(audio.play('.JUMP_WHOOSH')).toBe(true);
    expect(audio.play('.JUMP_WHOOSH')).toBe(true);
    expect(audio.stats().dropped.instances).toBe(2);
  }, 60_000);
});

describe("LATER 1220 (b): the loops hold voices as the original's do (research 81 s17)", () => {
  it.skipIf(!haveSound)("MP2: the fan emitter and the bed side that is up hold voices from the start at any distance; the other side's are freed; a teardown keeps them; ambience off frees all", async () => {
    let t = 100;
    const out = new Recorder(), audio = new GameAudio(out, seeded(5), { now: () => t });
    audio.setData(await mp2()); out.unlock();
    const busy = (): number => (audio as unknown as { voices: { busy(now: number): number } }).voices.busy(t);
    expect(busy()).toBe(0);
    audio.setAmbience(true);
    audio.setEnvironment(false, 0);
    audio.pump(1e9);
    audio.setListener(IDENTITY);                        // the listener far from the fan: it holds its voices anyway
    const outside = busy();
    expect(outside).toBeGreaterThanOrEqual(2);          // ~FAN_ROTATE's and ~OUTDOOR_AMB's busiest instants
    audio.setEnvironment(true, 0);                      // indoors: the outdoor side keyed off, the indoor side up
    audio.setListener(IDENTITY);
    expect(busy()).toBeGreaterThanOrEqual(2);
    t += 1000;                                          // loops are held until stopped, not until a render ends
    expect(busy()).toBeGreaterThanOrEqual(2);
    const held = busy();
    audio.stopTransient();                              // a teardown: the one-shots go, the loops keep theirs
    expect(busy()).toBe(held);
    audio.setAmbience(false);
    expect(busy()).toBe(0);
  });
});

/**
 * LATER 2025 (2) (the crane-sound read s4 item 5): a scene program's held voice, one per slot (`FUN_0026e7c0`, D:L117649-117695
 * -- one per animation instance and sound name), as `WorldHooks.soundSlot` hands it: `start` plays a placed loop through
 * the bank's +0x14 play (D:L112458-112462), `place` moves it (`FUN_00347420`, CSndInstance::SetPos, D:L244475-244486) and
 * its gains follow from the stored place each frame (`FUN_00346ea0` D:L244311-244385 re-runs `FUN_00342670`'s RANGE gain and
 * pan, as the ladder slide's), `stop` ends it at once (`FUN_00347610` / `FUN_00347810`, D:L112500-112508: the slot's fade
 * not above 0). MP81's `~CRANE`: `RANGE 100 300` (`sounds.rdr`, set `MP81_AM`). Skipped without the disc's banks and MP81.
 */
const haveMp81Sound = existsSync(resolve(fixtures, 'RUN/SOUNDS/BNKSTORE.ZAR')) && existsSync(resolve(fixtures, 'RUN/MP81.ZDB'));
let data81: SoundData | null | undefined;
async function mp81(): Promise<SoundData> {
  if (data81 === undefined) data81 = await soundFromDisc(new FsAssetSource(fixtures), 'RUN/MP81.ZDB', 'MP81');
  if (!data81) throw new Error('no sound data');
  return data81;
}

describe(`a scene program's held sound slot (LATER 2025 (2): MP81's ~CRANE)${haveMp81Sound ? '' : ' (no RUN/SOUNDS/BNKSTORE.ZAR or RUN/MP81.ZDB under the fixtures: skipped)'}`, () => {
  it.skipIf(!haveMp81Sound)('a held slot is one placed loop: its gains follow `place` through RANGE 100..300 with no restart; `stop` ends it', async () => {
    const out = new Recorder(), audio = new GameAudio(out);
    audio.setData(await mp81()); out.unlock(); audio.setListener(IDENTITY);
    audio.sceneSlot('1:~CRANE', 'start', '~CRANE', [0, 0, -200], 1);
    expect(out.loops).toHaveLength(1);
    const loop = out.loops[0]!, far = [...loop.gains];
    expect(far[0]).toBeGreaterThan(0);                                       // inside 300: heard
    audio.sceneSlot('1:~CRANE', 'place', '~CRANE', [0, 0, -50], 1);           // inside 100: the full range gain
    expect(out.loops).toHaveLength(1);                                       // the same voice moved, not a new play
    expect(loop.gains[0]).toBeGreaterThan(far[0]!);
    const near = loop.gains[0];
    audio.sceneSlot('1:~CRANE', 'place', '~CRANE', [0, 0, -99], 1);
    expect(loop.gains[0]).toBeCloseTo(near, 6);                              // under 100: the same full gain
    audio.sceneSlot('1:~CRANE', 'place', '~CRANE', [60, 0, -60], 1);          // to the right: the right side louder
    expect(loop.gains[1]).toBeGreaterThan(loop.gains[0]);
    audio.sceneSlot('1:~CRANE', 'place', '~CRANE', [0, 0, -350], 1);          // past 300: silent, still held
    expect(loop.gains).toEqual([0, 0]);
    expect(loop.stopped).toBe(false);
    audio.sceneSlot('1:~CRANE', 'place', '~CRANE', [0, 0, -150], 1);
    expect(loop.gains[0]).toBeGreaterThan(0);
    audio.setListener([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 400, 1]);      // the listener moves 550 away: the frame's update follows
    expect(loop.gains).toEqual([0, 0]);
    audio.sceneSlot('1:~CRANE', 'stop', '~CRANE', null, 1);
    expect(loop.stopped).toBe(true);
    expect(out.loops).toHaveLength(1);
    audio.sceneSlot('1:~CRANE', 'place', '~CRANE', [0, 0, -50], 1);           // no voice in the slot: a re-place starts none
    expect(out.loops).toHaveLength(1);
  });

  // The crane review (seat-door, 2026-12-04, FAIL): the page is made WITHOUT `inline` (audio.ts's gameAudio, matchMount's)
  // and plays only the loops the worker rendered -- so these tests make their GameAudio so (F1), and a start that finds
  // no render yet is begun at the first re-place that can play (F2).
  it.skipIf(!haveMp81Sound)("F1: the worker renders the held slots' loops (MP81's ~CRANE) and a page without `inline` plays the slot", async () => {
    const data = await mp81();
    expect(ambienceLoops(data).map((l) => l.name).some((k) => k === '~CRANE' || k.startsWith('~CRANE@'))).toBe(true);
    const loops = renderAmbienceLoops(data, 1, 0.02);
    expect(loops.map((l) => l.name).some((k) => k === '~CRANE' || k.startsWith('~CRANE@'))).toBe(true);
    const out = new Recorder(), audio = new GameAudio(out, () => 0.5, { inline: false });
    audio.setData(data); out.unlock(); audio.setListener(IDENTITY); audio.setLoops(loops);
    const before = out.loops.length;
    audio.sceneSlot('1:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);
    expect(out.loops.length).toBe(before + 1);
    expect(out.loops.at(-1)!.gains[0]).toBeGreaterThan(0);
  });

  it.skipIf(!haveMp81Sound)('F2: a start before the worker\'s render is kept and begun at the first re-place that can play', async () => {
    const data = await mp81();
    const out = new Recorder(), audio = new GameAudio(out, () => 0.5, { inline: false });
    audio.setData(data); out.unlock(); audio.setListener(IDENTITY);
    const before = out.loops.length;
    audio.sceneSlot('1:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);           // no render in yet: nothing plays
    expect(out.loops.length).toBe(before);
    audio.setLoops(renderAmbienceLoops(data, 1, 0.02));
    audio.sceneSlot('1:~CRANE', 'place', '~CRANE', [0, 0, -60], 1);           // the hook moves on: the slot begins
    expect(out.loops.length).toBe(before + 1);
    const crane = out.loops.at(-1)!;
    expect(crane.gains[0]).toBeGreaterThan(0);
    audio.sceneSlot('1:~CRANE', 'place', '~CRANE', [0, 0, -70], 1);           // and is moved, not begun again
    expect(out.loops.length).toBe(before + 1);
    audio.sceneSlot('1:~CRANE', 'stop', '~CRANE', null, 1);
    expect(crane.stopped).toBe(true);
    audio.sceneSlot('1:~CRANE', 'place', '~CRANE', [0, 0, -50], 1);           // stopped: a re-place begins none
    expect(out.loops.length).toBe(before + 1);
  });

  // R605 (the controller, 2026-12-04T18:11Z): the late start brings the page only to the state the original is in --
  // a loop whose slot the game STILL holds sounds once the audio can play; one released before that stays silent.
  it.skipIf(!haveMp81Sound)('R605 (1): a slot still held when the worker\'s render lands sounds at the next frame, with no re-place', async () => {
    const data = await mp81();
    const out = new Recorder(), audio = new GameAudio(out, () => 0.5, { inline: false });
    audio.setData(data); out.unlock(); audio.setListener(IDENTITY);
    const before = out.loops.length;
    audio.sceneSlot('1:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);
    expect(out.loops.length).toBe(before);
    audio.setLoops(renderAmbienceLoops(data, 1, 0.02));
    audio.setListener(IDENTITY);                                             // the next frame
    expect(out.loops.length).toBe(before + 1);
    expect(out.loops.at(-1)!.gains[0]).toBeGreaterThan(0);
  });

  it.skipIf(!haveMp81Sound)('R605 (2): a slot started and released before the audio is ready stays silent', async () => {
    const data = await mp81();
    const out = new Recorder(), audio = new GameAudio(out, () => 0.5, { inline: false });
    audio.setData(data); out.unlock(); audio.setListener(IDENTITY);
    const before = out.loops.length;
    audio.sceneSlot('1:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);
    audio.sceneSlot('1:~CRANE', 'stop', '~CRANE', null, 1);                  // the game released it: nothing owed
    audio.setLoops(renderAmbienceLoops(data, 1, 0.02));
    audio.setListener(IDENTITY);
    audio.sceneSlot('1:~CRANE', 'place', '~CRANE', [0, 0, -60], 1);
    expect(out.loops.length).toBe(before);
  });

  // R613 (seat-door's re-review F1): the test room and the match page build the world BEFORE the map's sound data lands
  // (main.ts, matchMount.ts), so a self-starting program (MP10 / MP11's choppers) starts its slot first. By R605's rule
  // a slot the game still holds when the data arrives begins; setData(null) and another map's data drop it.
  it.skipIf(!haveMp81Sound)("R613: a slot started before the map's sound data begins once the data and the render land; null or another map's data drops it", async () => {
    const data = await mp81();
    const out = new Recorder(), audio = new GameAudio(out, () => 0.5, { inline: false });
    out.unlock(); audio.setListener(IDENTITY);
    audio.sceneSlot('1:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);           // the world first: no data yet
    audio.setData(data);
    audio.setLoops(renderAmbienceLoops(data, 1, 0.02));
    const before = out.loops.length;
    audio.setListener(IDENTITY);                                             // the next frame
    expect(out.loops.length).toBe(before + 1);
    const crane = out.loops.at(-1)!;
    expect(crane.gains[0]).toBeGreaterThan(0);
    audio.setData(null);                                                     // the teardown: dropped
    expect(crane.stopped).toBe(true);
    audio.sceneSlot('1:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);
    audio.setData({ ...data, archive: 'OTHER' });                            // another map's data: dropped
    audio.setData(data); audio.setLoops(renderAmbienceLoops(data, 1, 0.02));
    const n = out.loops.length;
    audio.setListener(IDENTITY);
    expect(out.loops.length).toBe(n);
  });

  // R617 (1): the round's start keeps the held slots -- NetPage resets the world FIRST (netPage.ts: `client.newEpoch` ->
  // `WorldState.reset` -> the self-starting programs start their slots) and only then calls `roundAudio.roundStart`; the
  // original's stop-all is the round SCREENS' (ROUND_SCREENS_STOP_ALL_READING, `RoundAudioHost.reset`), before the level reopens.
  it.skipIf(!haveMp81Sound)('R617 (1): in the real order -- the world\'s restart, then the round audio\'s start -- the held loop still sounds', async () => {
    const data = await mp81();
    const out = new Recorder(), audio = new GameAudio(out, () => 0.5, { inline: false });
    audio.setData(data); out.unlock(); audio.setListener(IDENTITY); audio.setLoops(renderAmbienceLoops(data, 1, 0.02));
    const host = new RoundAudioHost(audio, () => 0);
    host.reset();                                                            // the last round's screens: the stop-all
    audio.sceneSlot('2:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);           // the world's reset restarts the program
    const loop = out.loops.at(-1)!;
    host.roundStart(null, false);                                            // then the round audio's start
    expect(loop.stopped).toBe(false);
    audio.setListener(IDENTITY);
    expect(loop.gains[0]).toBeGreaterThan(0);
    host.reset();                                                            // the next screens stop it
    expect(loop.stopped).toBe(true);
  });

  // R645 (seat-door's fifth read of 8e8b2b4637, (1); Codex): a reset that is not the level's end STOPS THE VOICES AND KEEPS
  // THE SLOTS -- the world still holds them. A connection drop in mid-round (NetPage.retry -> RoundAudioHost.reset) rejoins
  // the SAME round: the world is not reset and its programs only re-place their slots, so a deleted slot stayed silent until
  // the next round. Only the world's own stop, another map's data and the level's end (`reset(true)`) delete one.
  it.skipIf(!haveMp81Sound)("R645 (1): a mid-round reset (the rejoin) stops the held loop's voice and keeps the slot: the next frame plays it again; the level's end drops it", async () => {
    const data = await mp81();
    const out = new Recorder(), audio = new GameAudio(out, () => 0.5, { inline: false });
    audio.setData(data); out.unlock(); audio.setListener(IDENTITY); audio.setLoops(renderAmbienceLoops(data, 1, 0.02));
    const host = new RoundAudioHost(audio, () => 0);
    audio.sceneSlot('2:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);
    const first = out.loops.at(-1)!;
    expect(first.stopped).toBe(false);
    host.reset();                                                            // NetPage.retry: the same round rejoined
    expect(first.stopped).toBe(true);
    const n = out.loops.length;
    audio.setListener(IDENTITY);                                             // the next frame
    expect(out.loops.length, 'the held loop begins again').toBe(n + 1);
    const again = out.loops.at(-1)!;
    expect(again.stopped).toBe(false);
    expect(again.gains[0]).toBeGreaterThan(0);
    audio.sceneSlot('2:~CRANE', 'place', '~CRANE', [0, 0, -40], 1);          // the program's re-place follows it
    expect(out.loops.length).toBe(n + 1);
    host.reset(true);                                                        // the level left: the slot goes
    expect(again.stopped).toBe(true);
    audio.setListener(IDENTITY);
    expect(out.loops.length, "nothing begins after the level's end").toBe(n + 1);
  });

  // R645 (2) (Codex, confirmed by seat-door): a hidden tab draws no frame while the round screens come up; a next-round
  // snapshot resets the world, which starts its slots, and only THEN the first frame sees the screens and resets the round's
  // audio -- which must not delete what the world just started. Through `mountSound`, as the pages.
  it.skipIf(!haveMp81Sound)("R645 (2): the screens first seen AFTER the world's restart (a hidden tab) keep the restarted slot: it sounds when they are down", async () => {
    const data = await mp81();
    const out = new Recorder(), audio = new GameAudio(out, () => 0.5, { inline: false });
    let up = false;
    const s = mountSound({
      audio, screenUp: () => up, side: () => 'terrorist',
      walk: { mode: () => 'walk', drawnFeet: () => [0, 0, 0], posture: () => 'stand', stance: () => 'stand', grid: () => null },
      fly: { groundWish: () => ({ forward: 0, right: 0, boost: false }) }, loadouts: { type: () => 1 },
    } as never);
    audio.setData(data); out.unlock();
    const rendered = renderAmbienceLoops(data, 1, 0.02); audio.setLoops(rendered);
    const craneSound = rendered.find((l) => l.name === '~CRANE' || l.name.startsWith('~CRANE@'))!.sound;
    const cranes = () => out.loops.filter((l) => l.sound === craneSound && !l.stopped);
    const cam = new PerspectiveCamera();
    const eye = { eye: [0, 0, 0] as [number, number, number], target: [0, 0, -1] as [number, number, number] };
    s.frame(cam, eye);                                                       // round 1 in play, no screen
    s.sceneSlot('2:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);               // the next round's world restart, unseen screens
    up = true; s.frame(cam, eye);                                            // the tab's first frame: the screens, first seen
    expect(cranes().length, 'silent under the screens').toBe(0);
    up = false; s.frame(cam, eye);                                           // the screens down
    expect(cranes().length, 'the restarted slot sounds').toBeGreaterThan(0);
    s.dispose();
  });

  // R620 (2) (seat-door's re-review of 6781d7f42b): from round 2 the world's restart comes while the last round's screen
  // still counts as up (netPage `newEpoch` before `screens = null`; a snapshot can overtake `roundStart`), and the match's
  // sound dropped every start under a screen. One rule for the three late starts (audio locked, data late, screen up):
  // a start is remembered and begins when it can, while the game still holds the slot. Through `mountSound`, as the pages.
  it.skipIf(!haveMp81Sound)('R620: a start under a round screen begins when the screen is down if still held; one stopped meanwhile stays silent', async () => {
    const data = await mp81();
    const out = new Recorder(), audio = new GameAudio(out, () => 0.5, { inline: false });
    let up = false;
    const s = mountSound({
      audio, screenUp: () => up, side: () => 'terrorist',
      walk: { mode: () => 'walk', drawnFeet: () => [0, 0, 0], posture: () => 'stand', stance: () => 'stand', grid: () => null },
      fly: { groundWish: () => ({ forward: 0, right: 0, boost: false }) }, loadouts: { type: () => 1 },
    } as never);
    audio.setData(data); out.unlock();
    const rendered = renderAmbienceLoops(data, 1, 0.02); audio.setLoops(rendered);
    const craneSound = rendered.find((l) => l.name === '~CRANE' || l.name.startsWith('~CRANE@'))!.sound;
    const cranes = () => out.loops.filter((l) => l.sound === craneSound);   // the beds and emitters the frame starts aside
    const cam = new PerspectiveCamera();
    const eye = { eye: [0, 0, 0] as [number, number, number], target: [0, 0, -1] as [number, number, number] };
    up = true; s.frame(cam, eye);                                            // the screens: the stop-all
        s.sceneSlot('2:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);               // the world's restart under the screen
    s.sceneSlot('3:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);
    s.sceneSlot('3:~CRANE', 'stop', '~CRANE', null, 1);                       // released before the screen goes
    s.frame(cam, eye);
    expect(cranes()).toHaveLength(0);                                        // nothing under the screen
    up = false; s.frame(cam, eye);                                           // the round on
    expect(cranes()).toHaveLength(1);                                        // the held one, not the released one
    expect(cranes()[0]!.gains[0]).toBeGreaterThan(0);
  });

  it.skipIf(!haveMp81Sound)('two slots of one name are two voices; a start on a held slot stops its voice and plays anew; a teardown drops them all', async () => {
    const out = new Recorder(), audio = new GameAudio(out);
    audio.setData(await mp81()); out.unlock(); audio.setListener(IDENTITY);
    audio.sceneSlot('1:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);
    audio.sceneSlot('2:~CRANE', 'start', '~CRANE', [0, 0, -250], 1);
    expect(out.loops).toHaveLength(2);
    const [one, two] = out.loops as [typeof out.loops[number], typeof out.loops[number]];
    expect(one.gains[0]).toBeGreaterThan(two.gains[0]);
    const twoWas = [...two.gains];
    audio.sceneSlot('1:~CRANE', 'place', '~CRANE', [0, 0, -400], 1);
    expect(one.gains).toEqual([0, 0]);
    expect(two.gains).toEqual(twoWas);                                       // the other hook's voice untouched
    audio.sceneSlot('1:~CRANE', 'stop', '~CRANE', null, 1);
    expect(one.stopped).toBe(true);
    expect(two.stopped).toBe(false);
    audio.sceneSlot('2:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);           // 0x80 on a held slot (D:L112451-112455)
    expect(two.stopped).toBe(true);
    expect(out.loops).toHaveLength(3);
    const three = out.loops[2]!;
    audio.stopTransient();
    expect(three.stopped).toBe(true);
    audio.sceneSlot('3:~CRANE', 'start', '~CRANE', [0, 0, -50], 1);
    const four = out.loops.at(-1)!;
    audio.setData(null);
    expect(four.stopped).toBe(true);
  });
});

describe('a tree with no sound archives', () => {
  it('says so in the stats and warns once', async () => {
    const empty = mkdtempSync(resolve(tmpdir(), 's2u-nosound-'));
    const d = await soundFromDisc(new FsAssetSource(empty), 'RUN/MP2.ZDB', 'MP2');
    expect(d.banks).toEqual([]);
    expect(d.missing[0]).toMatch(/^RUN\/SOUNDS\/BNKSTORE\.ZAR: /);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const audio = new GameAudio(new Recorder());
    audio.setData(d);
    audio.setData(d);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    expect(audio.stats().missing[0]).toMatch(/BNKSTORE/);
    expect(audio.onFootstep(7, null)).toBeNull();
  });
});

describe('where an emitter sounds (SOUND, FUN_002659c0; research 90 item 26)', () => {
  it('takes its offset through its node, or, when the scene has no such node, as a world position', () => {
    // A node turned a quarter about y (column-major, as flattenScene gives it) at (100, 5, -40).
    const world = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 100, 5, -40, 1];
    expect(emitterPosition(world, [0, -60, 30])).toEqual([130, -55, -40]);
    expect(emitterPosition(world, undefined)).toEqual([100, 5, -40]);
    // Vigilance's `pipe`: no node -- the game's flag 4 offset is the place (0, -60, 30).
    expect(emitterPosition(null, [0, -60, 30])).toEqual([0, -60, 30]);
    // No node and no offset: the game plays it without a place, which the emitters do not model.
    expect(emitterPosition(null, undefined)).toBeNull();
  });
});

describe('the output controls', () => {
  it('sets the gain from the volume and the mute', () => {
    const out = new Recorder(), audio = new GameAudio(out);
    expect(out.gain).toBe(LISTENING_GAIN_PLACEHOLDER);
    audio.setVolume(0.5);
    expect(out.gain).toBe(LISTENING_GAIN_PLACEHOLDER / 2);
    audio.setMuted(true);
    expect(out.gain).toBe(0);
    expect(audio.stats()).toMatchObject({ muted: true, volume: 0.5, unlocked: false, state: 'locked', banks: [] });
    audio.setMuted(false);
    expect(out.gain).toBe(LISTENING_GAIN_PLACEHOLDER / 2);
  });
  it('unlocks on the first gesture', () => {
    const out = new Recorder(), audio = new GameAudio(out), target = new EventTarget();
    audio.unlockOn(target);
    target.dispatchEvent(new Event('keydown'));
    expect(audio.stats().unlocked).toBe(true);
  });
  it('a press a later key capture swallows still unlocks: the unlock listens first', () => {
    const out = new Recorder(), audio = new GameAudio(out), target = new EventTarget();
    audio.unlockOn(target);
    target.addEventListener('keydown', (e) => e.stopImmediatePropagation(), { capture: true });   // the loading screen's hold
    target.dispatchEvent(new Event('keydown'));
    expect(audio.stats().unlocked).toBe(true);
  });
  it('main.ts registers the unlock on the window before any key or pointer listener there that can swallow the press', () => {
    // The page's own window captures (the loading screen's hold, the ARMORY, WEAPON EXCHANGE) stop a key with
    // `stopImmediatePropagation`, which silences every listener on the window registered after them: an unlock behind
    // them never hears a key pressed while the loading screen holds the input, and the page stays silent until the next
    // press (remoteCombat.spec.ts's audio unlock, 2026-10-05). The unlock is a browser adaptation, no game input: first.
    const main = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/main.ts'), 'utf8');
    const unlock = main.search(/\baudio\.unlockOn\(globalThis\)|\bgameAudio\.unlockOn\(globalThis\)/);
    expect(unlock).toBeGreaterThan(-1);
    const listeners = [...main.matchAll(/globalThis\.addEventListener\??\.?\(\s*'(key|pointer|touch)\w*'/g)].map((m) => m.index!);
    expect(listeners.length).toBeGreaterThan(0);
    for (const at of listeners) expect(unlock, main.slice(at, at + 80)).toBeLessThan(at);
  });
  it('makes the output at page start, off the gesture, so a click before the banks only resumes it (90 item 27)', () => {
    vi.useFakeTimers();
    try {
      const calls: string[] = [];
      const out = new (class extends Recorder {
        ready = false;
        prepare(): void { calls.push('prepare'); this.ready = true; }
        override unlock(): void { calls.push(this.ready ? 'resume' : 'make'); super.unlock(); }
      })();
      const audio = new GameAudio(out), target = new EventTarget();
      audio.unlockOn(target);
      expect(calls).toEqual([]);                          // not inside the page's first synchronous work
      vi.runAllTimers();
      expect(calls).toEqual(['prepare']);                 // before any map's banks (no setData yet)
      target.dispatchEvent(new Event('pointerdown'));
      expect(calls).toEqual(['prepare', 'resume']);
      expect(audio.stats().unlocked).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  /**
   * `unlocked` is "the context runs", not "a gesture was seen": a touch `pointerdown` or an Escape is no user activation
   * in Chromium, so its `resume()` stays pending until a later event; plays until then are counted as locked, and a
   * rejected resume is warned once and kept in the stats.
   */
  class StubContext {
    static last: StubContext | null = null;
    state = 'suspended';
    sampleRate = 48_000;
    currentTime = 0;
    destination = {};
    settle: { resolve: () => void; reject: (e: unknown) => void } | null = null;
    constructor() { StubContext.last = this; }
    private node() { return { gain: { value: 1, setTargetAtTime() {}, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
    createGain() { return this.node(); }
    resume(): Promise<void> {
      return new Promise<void>((resolve, reject) => {
        this.settle = { resolve: () => { this.state = 'running'; resolve(); }, reject };
      });
    }
  }
  const withContext = async (run: () => Promise<void>): Promise<void> => {
    const g = globalThis as unknown as { AudioContext?: unknown };
    const was = g.AudioContext;
    g.AudioContext = StubContext;
    try { await run(); } finally { g.AudioContext = was; }
  };
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

  it('is unlocked only once the context runs: a pending resume leaves it locked (web platform; 81 section 8)', () => withContext(async () => {
    const out = new WebAudioOut(), audio = new GameAudio(out), target = new EventTarget();
    audio.unlockOn(target);
    target.dispatchEvent(new Event('pointerdown'));
    expect(audio.stats()).toMatchObject({ unlocked: false, state: 'suspended' });
    StubContext.last!.settle!.resolve();
    await tick();
    expect(audio.stats()).toMatchObject({ unlocked: true, state: 'running' });
  }));

  it('warns once when a resume is refused, keeps the reason in the stats and stays locked', () => withContext(async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const out = new WebAudioOut(), audio = new GameAudio(out), target = new EventTarget();
      audio.unlockOn(target);
      target.dispatchEvent(new Event('keydown'));
      StubContext.last!.settle!.reject(new Error('not allowed'));
      await tick();
      target.dispatchEvent(new Event('keydown'));
      StubContext.last!.settle!.reject(new Error('not allowed'));
      await tick();
      expect(audio.stats().unlocked).toBe(false);
      expect(audio.stats().resumeError).toMatch(/not allowed/);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally { warn.mockRestore(); }
  }));

  /**
   * A context as the browser's autoplay rules make it (research 81 section 8): `start` its state when made -- 'running'
   * once the page has had its activation (the disc page's click, OT.R14, in the same document), 'suspended' before --
   * and what a `resume()` does: 'statechange' runs it on the task after and says so by `onstatechange` alone (its
   * promise left pending, so only the event can unlock), 'never' leaves it pending (Chromium without an activation:
   * a console warning, no rejection), 'reject' refuses it.
   */
  class PolicyContext {
    static last: PolicyContext | null = null;
    static start = 'suspended';
    static allow: 'statechange' | 'never' | 'reject' = 'never';
    state: string;
    sampleRate = 48_000;
    currentTime = 0;
    destination = {};
    resumes = 0;
    onstatechange: (() => void) | null = null;
    constructor() { this.state = PolicyContext.start; PolicyContext.last = this; }
    private node() { return { gain: { value: 1, setTargetAtTime() {}, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
    createGain() { return this.node(); }
    resume(): Promise<void> {
      this.resumes++;
      if (PolicyContext.allow === 'reject') return Promise.reject(new Error('NotAllowedError'));
      if (PolicyContext.allow === 'statechange') setTimeout(() => { this.state = 'running'; this.onstatechange?.(); }, 0);
      return new Promise<void>(() => undefined);
    }
  }
  const withPolicy = async (start: string, allow: typeof PolicyContext.allow, run: () => Promise<void>): Promise<void> => {
    const g = globalThis as unknown as { AudioContext?: unknown };
    const was = g.AudioContext;
    g.AudioContext = PolicyContext;
    PolicyContext.start = start;
    PolicyContext.allow = allow;
    try { await run(); } finally { g.AudioContext = was; vi.unstubAllGlobals(); }
  };

  it('a context the browser makes running (the page already clicked) is unlocked with no gesture, and its runs fire', () => withPolicy('running', 'never', async () => {
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: true } });
    const out = new WebAudioOut(), audio = new GameAudio(out), target = new EventTarget();
    let runs = 0;
    out.onRunning(() => runs++);
    audio.unlockOn(target);
    await tick();                                                      // prepared on the task after: no event at all
    expect(audio.stats()).toMatchObject({ unlocked: true, state: 'running', activation: true });
    expect(runs).toBe(1);
    expect(PolicyContext.last!.resumes).toBe(0);                       // running already: nothing to ask
  }));

  it('a context the browser runs on its own after the resume asked at its making is unlocked by its statechange', () => withPolicy('suspended', 'statechange', async () => {
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: true } });
    const out = new WebAudioOut(), audio = new GameAudio(out), target = new EventTarget();
    let runs = 0;
    out.onRunning(() => runs++);
    audio.unlockOn(target);
    await tick();
    expect(PolicyContext.last!.resumes).toBe(1);                       // asked once, at its making
    expect(audio.stats()).toMatchObject({ unlocked: false, state: 'suspended' });
    await tick();
    expect(audio.stats()).toMatchObject({ unlocked: true, state: 'running', activation: true });
    expect(runs).toBe(1);
    target.dispatchEvent(new Event('keydown'));                        // a later gesture changes nothing, runs nothing again
    expect(runs).toBe(1);
  }));

  for (const allow of ['never', 'reject'] as const) {
    it(`a context the browser keeps suspended (${allow}) stays locked, throws nothing and warns nothing; the stats tell why`, () => withPolicy('suspended', allow, async () => {
      vi.stubGlobal('navigator', { userActivation: { hasBeenActive: false } });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const out = new WebAudioOut(), audio = new GameAudio(out), target = new EventTarget();
        audio.unlockOn(target);
        await tick();
        await tick();
        expect(PolicyContext.last!.resumes).toBe(1);
        // The context's own state, and no activation: the browser refused, not "allowed but waiting".
        expect(audio.stats()).toMatchObject({ unlocked: false, state: 'suspended', activation: false, resumeError: null });
        expect(warn).not.toHaveBeenCalled();
        target.dispatchEvent(new Event('gamepadconnected'));           // a pad is no activation: not asked again
        expect(PolicyContext.last!.resumes).toBe(1);
      } finally { warn.mockRestore(); }
    }));
  }

  it('reports no activation (null) where the browser has no userActivation', () => withPolicy('suspended', 'never', async () => {
    vi.stubGlobal('navigator', {});
    const audio = new GameAudio(new WebAudioOut());
    expect(audio.stats().activation).toBeNull();
  }));

  it('asks again once the page has its activation: a pad connected, or a frame of the match (controller only)', () => withPolicy('suspended', 'never', async () => {
    const activation = { hasBeenActive: false };
    vi.stubGlobal('navigator', { userActivation: activation });
    const out = new WebAudioOut(), audio = new GameAudio(out), target = new EventTarget();
    audio.unlockOn(target);
    await tick();
    expect(PolicyContext.last!.resumes).toBe(1);
    audio.setListener(IDENTITY);
    expect(PolicyContext.last!.resumes).toBe(1);                       // no activation: nothing asked
    activation.hasBeenActive = true;
    PolicyContext.allow = 'statechange';
    target.dispatchEvent(new Event('gamepadconnected'));
    expect(PolicyContext.last!.resumes).toBe(2);
    audio.setListener(IDENTITY);
    expect(PolicyContext.last!.resumes).toBe(2);                       // one ask at a time
    await tick();
    expect(audio.stats()).toMatchObject({ unlocked: true, state: 'running', activation: true });
    audio.setListener(IDENTITY);
    expect(PolicyContext.last!.resumes).toBe(2);
  }));

  it('backs off when the browser keeps refusing: 1 s, doubling to 16 s, not every frame (the review of d19a793c)', () => withPolicy('suspended', 'reject', async () => {
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: true } });
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const out = new WebAudioOut(), audio = new GameAudio(out);
      audio.unlockOn(new EventTarget());
      await tick();
      const asked = (): number => PolicyContext.last!.resumes;
      const first = asked();                                          // prepare()'s one ask
      audio.setListener(IDENTITY); await tick();
      expect(asked()).toBe(first + 1);                                  // the first retry, refused
      for (let i = 0; i < 60; i++) { audio.setListener(IDENTITY); await tick(); }
      expect(asked()).toBe(first + 1);                                  // a second of frames: nothing asked
      now = 1_001; audio.setListener(IDENTITY); await tick();
      expect(asked()).toBe(first + 2);                                  // after 1 s
      now = 2_000; audio.setListener(IDENTITY); await tick();
      expect(asked()).toBe(first + 2);                                  // the next wait is 2 s
      now = 3_002; audio.setListener(IDENTITY); await tick();
      expect(asked()).toBe(first + 3);
      for (let n = 0; n < 10; n++) { now += 16_001; audio.setListener(IDENTITY); await tick(); }
      expect(asked()).toBe(first + 13);                                 // capped at 16 s: one ask per wait
    } finally { clock.mockRestore(); }
  }));

  it('hears a pad connect on the window when its unlock listens on a document (the front end)', () => withPolicy('suspended', 'never', async () => {
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: true } });
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    const out = new WebAudioOut(), audio = new GameAudio(out);
    audio.unlockOn(new EventTarget());                                 // the front end's `doc`
    await tick();
    const before = PolicyContext.last!.resumes;
    PolicyContext.allow = 'statechange';
    win.dispatchEvent(new Event('gamepadconnected'));
    expect(PolicyContext.last!.resumes).toBe(before + 1);
  }));
});

describe.skipIf(!haveSound)('Frostfire from the fixtures (81)', () => {
  it('reads the three banks, the script, the materials, the weapons and the callbacks', async () => {
    const d = await mp2();
    // The map's three and HUDUI, which the game loads with every map (FUN_00344450: HUDUI, SMUS, TCM_ECHO, then the
    // map's; only HUDUI is on the disc): the night vision's `.NV_GOGGLES_ON/_OFF` are its (research 90 item 24).
    expect(d.banks.filter((b) => !b.only).map((b) => b.file)).toEqual(['MP2_am.bnk', 'MP2_fx.bnk', 'MP2_vc.bnk', 'HUDUI.bnk']);
    // About 1.9 MB of the store's 67 for Frostfire (81 s1: 986,408 + 687,344 + 176,088 B, and HUDUI's): never the
    // "1.1-1.4 MB" an older summary said.
    expect(d.banks.filter((b) => !b.only).reduce((n, b) => n + b.bytes.byteLength, 0)).toBeGreaterThan(1_849_840);
    // Borrowed (PLACEHOLDER): the tin steps Frostfire's METAL_THIN floors ask for; no longer the metal bounce of a grenade.
    expect(d.banks.find((b) => b.only?.includes('.STEP_TIN'))).toBeDefined();
    expect(d.banks.some((b) => b.only?.includes('.GREN_METAL'))).toBe(false);   // research 304: a grenade's sounds the map's own banks' only
    // Nothing wanted is missing (research 90 item 18): the casing names go through the one name table (`@s2u/sound`) --
    // shell_eject's `.BUL_CASE_METAL` is the banks' `.BUL_CAS_METAL`, and the shotgun's `.SG_SHELL_TIN` (MP8's and
    // MP61's banks, past the borrowing's reach here) stands in as the map's `.SG_SHELL_METAL`. The one line: the round's
    // streams, which a directory source (no ranged reads) does not take out of VAGSTORE (research 124 §4).
    expect(d.missing).toEqual([`${SOUND_STREAMS_PATH}: not read by range; the round's streams are left out`]);
    expect(new Map(d.params).get('.STEP_STONE')?.range).toEqual([30, 200]);
    expect(d.materials[STONE]!.step).toBe('.STEP_STONE');
    expect(d.weapons.find((w) => w.name === 'M4A1 SD')).toMatchObject({ fireClose: '.M4A1_SIL', reload: '.M4A1_SIL_RLD' });
    expect(new Map(d.callbacks).get('jump_whoosh')).toEqual(['.JUMP_WHOOSH']);
    expect(new Map(d.callbacks).get('ladder_rung')).toEqual(['.STEP_LADDER']);
    expect(new Map(d.callbacks).get('RPG_impact')).toEqual(['.EXP_1', '.GREN_FAR']);
    // Load-bound, not logic-bound: the first `mp2()` reads Frostfire's ZDB and its three sound banks off the fixtures.
    // Solo 0.57 s (vitest --maxWorkers=2, 2026-09-29). It passed alone and timed out at the default 5 s in
    // full-suite runs on a loaded host: a slow-down past 8x, which solo x 6 (3.4 s) would not cover, so
    // the budget is solo x ~26 -- this test's alone; the suite keeps the default.
  }, 15_000);

  it('plays the game\'s sound for each event, once unlocked', async () => {
    const out = new Recorder(), audio = new GameAudio(out, seeded(3));
    audio.setData(await mp2());
    audio.setFallTable(235, [62, 91, 120]);
    audio.setListener(IDENTITY);
    expect(audio.onFootstep(STONE, [0, 0, -10])).toBeNull();          // locked: counted, not played
    expect(audio.stats().dropped.locked).toBe(1);
    out.unlock();
    expect(audio.onFootstep(STONE, [0, 0, -10])).toBe('.STEP_STONE');
    expect(audio.onFootstep(STONE, [0, 0, -10], { stick: 0.3 })).toBe('.STEALTH_STONE');
    expect(audio.onFootstep(STONE, [0, 0, -10], { stance: 2 })).toBe('.CRAWL_STONE');
    expect(audio.onFootstep(0, [0, 0, -10])).toBe('.STEP_METAL');      // 0: the map's DefaultMaterial, METAL_THICK
    expect(audio.onFootstep(3, [0, 0, -10])).toBeNull();               // INVISIBLE_DI: no step sound
    expect(audio.onFootstep(STONE, [0, 0, -500])).toBeNull();          // past the step's RANGE (200)
    expect(audio.onFire('M4A1 SD', [0, 0, -5])).toBe('.M4A1_SIL');
    expect(audio.onReload('M4A1 SD')).toBe('.M4A1_SIL_RLD');
    expect(audio.onJump([0, 0, -5])).toBe('.JUMP_WHOOSH');
    expect(audio.onLand(80, STONE, [0, 0, -5])).toEqual(['.STONE_JUMP']);
    expect(audio.onLand(220, STONE, [0, 0, -5])).toEqual(['.BONE_BRK_1']);   // no voice: the room's hurtVoice (PF-10)
    expect(audio.onLand(400, STONE, [0, 0, -5])).toEqual(['.STONE_JUMP', '.BONE_BRK_1']);
    expect(audio.onAnimCallback('shotgun_pump')).toBe('.SHOTGUN_COCK');
    const s = audio.stats();
    expect(s.map).toBe('MP2');
    expect(s.banks.filter((b) => !b.borrowed).map((b) => b.name)).toEqual(['MP2_AM', 'MP2_FX', 'MP2_VC', 'HUDUI']);
    expect(s.played).toBe(out.played.length);
    expect(s.byName['.STEP_STONE']).toBe(1);
    expect(s.dropped.range).toBe(1);
    expect(s.decoded).toBeGreaterThan(5);
    expect(out.played.every((r) => r.left.length > 0 && r.peak > 0)).toBe(true);
    // The goggles, played without a place as the game does (vtable+0xc, decomp 410944/410948).
    expect(audio.play('.NV_GOGGLES_ON')).toBe(true);
    expect(audio.play('.NV_GOGGLES_OFF')).toBe(true);
  });

  it('a restartable voice (the ARMORY\'s .TYPE tick): one voice a name, stopped and started again, rendered once', async () => {
    const stops: number[] = [];
    class Voices extends Recorder {
      override play(sound: RenderedSound): { stop(): void } { super.play(sound); const n = this.played.length; return { stop: () => { stops.push(n); } }; }
    }
    const out = new Voices(), audio = new GameAudio(out, seeded(7));
    audio.setData(await mp2());
    expect(audio.restart('.TYPE')).toBe(false);                        // locked
    out.unlock();
    expect([audio.restart('.TYPE'), audio.restart('.TYPE'), audio.restart('.TYPE')]).toEqual([true, true, true]);
    expect(out.played).toHaveLength(3);
    expect(new Set(out.played).size).toBe(1);                          // one render, played again
    expect(stops).toEqual([1, 2]);                                     // each play stops the last voice
    expect(audio.stats().byName['.TYPE']).toBe(3);
    expect(audio.restart('.NOT_A_SOUND')).toBe(false);
  });

  it('pans a source by its azimuth and fades it over its RANGE', async () => {
    const out = new Recorder(), audio = new GameAudio(out, seeded(5));
    audio.setData(await mp2());
    audio.setListener(IDENTITY);
    out.unlock();
    const energy = (a: Float32Array): number => a.reduce((n, v) => n + v * v, 0);
    audio.play('.M4A1_SIL', [10, 0, 0]);                                // to the right
    const right = out.played.at(-1)!;
    expect(energy(right.left)).toBe(0);
    expect(energy(right.right)).toBeGreaterThan(0);
    audio.play('.M4A1_SIL', [0, 0, -110]);                              // ahead, half way through 20-200
    const far = out.played.at(-1)!;
    audio.play('.M4A1_SIL', [0, 0, -10]);
    const near = out.played.at(-1)!;
    expect(audio.stats().recent.at(-2)).toMatchObject({ name: '.M4A1_SIL', vol: 512, pan: 0 });
    expect(far.peak / near.peak).toBeGreaterThan(0.2);                // half the volume is a quarter of the level
    expect(far.peak / near.peak).toBeLessThan(0.3);
    expect(audio.play('.NOT_IN_A_BANK')).toBe(false);
    expect(audio.stats().dropped.unknown).toBe(1);
  });

  it('turns the body events and the rifle events into footfalls, the whoosh, a landing, rounds and a reload', async () => {
    const out = new Recorder(), audio = new GameAudio(out, seeded(9));
    audio.setData(await mp2());
    audio.setFallTable(235, [62, 91, 120]);
    out.unlock();
    const signals: WalkSignals = {
      walking: () => true,
      feet: () => [0, 0, 0],
      stance: () => 'stand',
      wish: () => ({ forward: 1, right: 0 }),
      grid: () => null,                                                // no hull: material 0, silent steps
    };
    const sounds = new WalkSounds(audio, signals);
    sounds.material = () => STONE;                                     // stone under the feet
    for (let i = 0; i < 8; i++) sounds.playEvent({ kind: 'footfall', foot: i % 2 ? 'right' : 'left', clip: 'seal_run', position: [0, 0.5, 0] });
    sounds.playEvent({ kind: 'callback', clip: 'seal_jump', name: 'jump_whoosh', phase: 0.42 });
    sounds.playEvent({ kind: 'land', speed: 90, clip: 'land' });
    const weapon = { name: 'M4A1 SD', id: 62, fireAnim: 'muzzle_m4SD', sounds: { close: '.M4A1_SIL', med: null, far: null, reload: '.M4A1_SIL_RLD' } };
    for (let i = 0; i < 3; i++) sounds.fireEvent({ type: 'round', weapon, from: [0, 15, -3], to: [0, 15, -100], hit: false, rounds: 29 - i });
    sounds.fireEvent({ type: 'reloadStart', weapon, seconds: 1.6 });
    expect(sounds.counts).toEqual({ footfalls: 8, callbacks: 1, landings: 1, rounds: 3, reloads: 1 });
    const s = audio.stats();
    expect(s.byName['.STEP_STONE']).toBe(8);
    expect(s.byName['.JUMP_WHOOSH']).toBe(1);
    expect(s.byName['.STONE_JUMP']).toBe(1);
    expect(s.byName['.M4A1_SIL']).toBe(3);
    expect(s.byName['.M4A1_SIL_RLD']).toBe(1);
  });

  it('hears material 0 as the map DefaultMaterial, follows zAnim calls, and hurts on a hard landing', async () => {
    const d = await mp2();
    expect(d.materials[d.defaultMaterial]!.name).toBe('METAL_THICK');
    const out = new Recorder(), audio = new GameAudio(out, seeded(4));
    audio.setData(d);
    audio.setFallTable(235, [62, 91, 120]);
    out.unlock();
    expect(audio.onFootstep(0, null)).toBe('.STEP_METAL');
    expect(audio.stats().defaultMaterial).toBe('METAL_THICK');
    expect(new Map(d.callbacks).get('frag_grenade_stone')).toEqual(['.GREN_MED']);   // through frag_grenade
    expect(audio.onAnimCallback('frag_grenade_stone')).toBe('.GREN_MED');
    expect(d.characterVoices?.seal[0]?.damage).toBe('.SEAL_DAMAGE');           // the hurt voice: the room's hurtVoice (PF-10)
    expect(audio.onLand(100, 0)).toEqual(['.METAL_JUMP']);
    expect(audio.onLand(190, 0)).toEqual(['.METAL_JUMP']);
    expect(audio.onLand(220, 0)).toEqual(['.BONE_BRK_1']);
  });

  it('hears a grenade on asphalt: grenade_hit_asphalt calls .GREN_ASPHALT, which no bank holds, played as .GREN_STONE', async () => {
    const d72 = await soundFromDisc(new FsAssetSource(fixtures), 'RUN/MP72.ZDB', 'MP72');
    expect(new Map(d72.callbacks).get('grenade_hit_asphalt')).toEqual(['.GREN_ASPHALT']);
    const out = new Recorder(), audio = new GameAudio(out, seeded(2));
    audio.setData(d72);
    out.unlock();
    // The name played, through the one name table (`@s2u/sound`'s `soundFor`): the stone's bounce -- the owner's ruled
    // departure (catalog.ts, the playtest of 2026-09-29), kept; research 304's removal of it is the owner's question.
    expect(audio.onAnimCallback('grenade_hit_asphalt')).toBe('.GREN_STONE');
    expect(audio.has('.BUL_CASE_METAL')).toBe(true);                               // the misspelt casing, mended
    // Load-bound, not logic-bound: it reads Crossroads' ZDB (MP72) and its banks off the fixtures.
    // Solo 0.57 s (vitest --maxWorkers=2, 2026-09-29). It passed alone and timed out at the default 5 s in
    // full-suite runs on a loaded host: a slow-down past 8x, which solo x 6 (3.4 s) would not cover, so
    // the budget is solo x ~26 -- this test's alone; the suite keeps the default.
  }, 15_000);

  it('picks a remote round by WEAPON_GLOBAL distance: close to 90 units, medium to 500, far beyond (FUN_003d2c50)', async () => {
    const d = await mp2();
    expect(d.fireDistances).toEqual({ close: 0, med: 90, far: 500 });     // 0, 9, 50 m at 10 units a metre
    const out = new Recorder(), audio = new GameAudio(out, seeded(3));
    audio.setData(d);
    audio.setListener(IDENTITY);
    out.unlock();
    expect(audio.onFire('M4A1', [0, 0, -50])).toBe('.M4A1');
    expect(audio.onFire('M4A1', [0, 0, -100])).toBe('.M4A1_M');
    expect(audio.onFire('M4A1', [0, 0, -600])).toBe('.M4A1_F');
    const range = audio.stats().dropped.range;
    expect(audio.onFire('M4A1', [0, 0, -1800])).toBeNull();             // the far sound's own RANGE (85-1700)
    expect(audio.stats().dropped.range).toBe(range + 1);
    // The M4A1 SD has no FireSoundMed/Far: its slots are empty and an empty slot plays nothing -- no fall back to the
    // close sound. A reading: the missing name's lookup to a null handle (FUN_00344f30 -> FUN_00344bf0) is read to
    // the end in research 81 s5.1, which supersedes the earlier PLAUSIBLE.
    expect(audio.onFire('M4A1 SD', [0, 0, -80])).toBe('.M4A1_SIL');
    expect(audio.onFire('M4A1 SD', [0, 0, -150])).toBeNull();
  });

  it('plays a zAnim sound at its command volume (flag 0x10, FUN_002659c0): the app volume is 0x400 x volume', async () => {
    const d = await mp2();
    const out = new Recorder(), audio = new GameAudio(out, seeded(3));
    audio.setData(d);
    audio.setListener(IDENTITY);
    out.unlock();
    audio.play('.M4A1_SIL', [0, 0, -10], 'play', 0.5);
    expect(audio.stats().recent.at(-1)).toMatchObject({ name: '.M4A1_SIL', vol: 0x200 });
    // The flashbang's zAnim plays its bang at 2.0 (common set, every map).
    expect(new Map(d.callbackVolumes).get('flashcrash_grenade')?.[new Map(d.callbacks).get('flashcrash_grenade')!.indexOf('.MARK_141_FLASH')]).toBe(2);
    expect(new Map(d.callbackVolumes).get('jump_whoosh')).toEqual([1]);
    expect(audio.onAnimCallback('flashcrash_grenade')).toBe('.MARK_141_FLASH');     // played without a place: 0x400 x 2
    expect(audio.stats().recent.at(-1)).toMatchObject({ name: '.MARK_141_FLASH', vol: 0x800 });
  });

  it('walks Frostfire\'s camera-state scripts: the beds on PLAYER_INDOORS, the wind gusts on CAMERA_INDOORS after 8 s (81 s10)', async () => {
    const d = await mp2();
    const gust = (sound: string, volume: number, base: number, range: number) =>
      ({ anim: volume === 1 ? 'wind_outside' : 'wind_inside', sound, volume, kind: 'repeat', wait: { base, range }, test: 'camera', delay: 8 });
    // The mission's scripts in its order: check_camera_inside_state (the wind), then check_camera_inside_state1 (the beds).
    expect(d.layers!.outside).toEqual([
      gust('.OUTDR_WND_GST2', 1, 5, 15), gust('.OUTDR_WND_GST3', 1, 2, 14),
      { anim: 'outside_noise', sound: '~OUTDOOR_AMB', volume: 1, kind: 'loop', test: 'player', delay: 0 },
    ]);
    expect(d.layers!.inside).toEqual([
      gust('.OUTDR_WND_GST2', Math.fround(0.6), 5, 15), gust('.OUTDR_WND_GST3', Math.fround(0.6), 2, 14),
      { anim: 'inside_noise', sound: '~INDOOR_AMB', volume: 1, kind: 'loop', test: 'player', delay: 0 },
    ]);
    expect(d.emitters.some((e) => /OUTDR_WND/.test(e.sound))).toBe(false);
    // Played: nothing for 8 s, then each gust at once and again after its wait, at its volume, without a place.
    let now = 0;
    const out = new Recorder(), audio = new GameAudio(out, () => 0.5, { now: () => now });
    audio.setData(d);
    out.unlock();
    audio.setAmbience(true);
    audio.setEnvironment(false, 0);
    audio.pump(1e9);
    const gusts = (): { name: string; vol: number }[] => audio.stats().recent.filter((r) => r.event === 'ambience');
    now = 7.9; audio.setListener(IDENTITY);
    expect(gusts()).toEqual([]);
    now = 8; audio.setListener(IDENTITY);
    expect(gusts().map((g) => [g.name, g.vol])).toEqual([['.OUTDR_WND_GST2', 0x400], ['.OUTDR_WND_GST3', 0x400]]);
    now = 8 + 2 + 14 * 0.5; audio.setListener(IDENTITY);                  // GST3's wait at U = 0.5: 9 s
    expect(gusts().length).toBe(3);
    // Indoors the script stops wind_outside and starts wind_inside: its gusts at once, at 0.6.
    audio.setEnvironment(true, 0);
    audio.setListener(IDENTITY);
    expect(gusts().slice(3).map((g) => [g.name, g.vol])).toEqual([['.OUTDR_WND_GST2', Math.round(0x400 * Math.fround(0.6))], ['.OUTDR_WND_GST3', Math.round(0x400 * Math.fround(0.6))]]);
  });

  it('resolves Desert Glory\'s indoor bed in the mission set: ~OUTDOOR_AMB at 0.6, not the common ~INDOOR_AMB (FUN_0026a250)', async () => {
    const d6 = await soundFromDisc(new FsAssetSource(fixtures), 'RUN/MP6.ZDB', 'MP6');
    expect(d6.beds).toEqual({ outside: ['~OUTDOOR_AMB'], inside: ['~OUTDOOR_AMB'] });
    expect(d6.layers!.inside).toEqual([{ anim: 'inside_noise', sound: '~OUTDOOR_AMB', volume: Math.fround(0.6), kind: 'loop', test: 'player', delay: 0 }]);
    expect((await mp2()).beds.inside).toEqual(['~INDOOR_AMB']);
    // Its fires sound at the command's 3.0 (flag 0x10), rendered at that volume: one loop per sound and volume.
    expect(d6.emitters.filter((e) => e.anim === 'flame_in_rubble1').map((e) => [e.sound.trim(), e.volume])).toEqual([['~FIRE_SM', 3]]);
    const loops = renderAmbienceLoops(d6, 1, 0.1);
    const names = loops.map((l) => l.name);
    expect(names).toContain('~OUTDOOR_AMB');
    expect(names).toContain(loopKey('~OUTDOOR_AMB', Math.fround(0.6)));
    const peak = (n: string): number => loops.find((l) => l.name === n)!.sound.peak;
    expect(peak(loopKey('~OUTDOOR_AMB', Math.fround(0.6)))).toBeLessThan(peak('~OUTDOOR_AMB'));
  }, 30_000);

  it('plays .BUL_PASSING at the nearest point of another shooter round within 20 units', async () => {
    const out = new Recorder(), audio = new GameAudio(out, seeded(6));
    audio.setData(await mp2());
    audio.setListener(IDENTITY);
    out.unlock();
    expect(audio.onRoundPast([-100, 5, 0], [100, 5, 0], [0, 0, 0])).toBe('.BUL_PASSING');
    expect(audio.stats().recent.at(-1)).toMatchObject({ name: '.BUL_PASSING', event: 'passing' });
    expect(audio.onRoundPast([-100, 30, 0], [100, 30, 0], [0, 0, 0])).toBeNull();
  });

  it('ramps the reverb to the mission zone depth and crosses the beds as the camera goes in', async () => {
    const d = await mp2();
    expect(d.reverb.preset?.slice(0, 2)).toEqual([0xb1, 0x7f]);                // libsd mode 3, "Studio Medium"
    expect(d.reverb.indoor).toEqual([[0.45, 1], [0.2, 1]]);                    // the first of the two keys
    expect(d.reverb.outdoor).toEqual([[0.07, 1], [0.2, 1]]);
    expect(d.beds).toEqual({ outside: ['~OUTDOOR_AMB'], inside: ['~INDOOR_AMB'] });
    expect(d.emitters.map((e) => [e.sound.trim(), e.node])).toEqual([['~FAN_ROTATE', 'fan1']]);
    const out = new Recorder(), audio = new GameAudio(out, seeded(8));
    out.unlock();                                                                    // the reverb is built once unlocked
    audio.setData(d);
    audio.setListener(IDENTITY);
    audio.setAmbience(true);
    audio.setEnvironment(false, 0);
    expect(out.loops.length).toBe(0);                                              // queued, not built on the gesture
    audio.pump(1e9);
    expect(audio.stats().timing.pending).toBe(0);
    expect(out.reverb!.ll.length).toBeGreaterThan(24_000);
    expect(out.ramps.at(-1)).toEqual([0.07, 1]);
    audio.setEnvironment(true, 0);
    expect(out.ramps.at(-1)).toEqual([0.45, 1]);
    audio.setEnvironment(true, 5);                                                   // no such entry: off over a second
    expect(out.ramps.at(-1)).toEqual([0, 1]);
    const [outside, inside, fan] = out.loops;
    expect(out.loops.length).toBe(3);
    expect(outside!.sound.left.length).toBe(LOOP_SECONDS_PLACEHOLDER * 48_000);
    expect(inside!.gains).toEqual([1, 1]);
    expect(outside!.gains).toEqual([0, 0]);
    expect(audio.stats().ambience).toMatchObject({ on: true, bed: 'inside' });
    // The fan: heard by its RANGE from where it stands; far away, nothing.
    const fanAt = d.emitters[0]!.position;
    audio.setListener([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, fanAt[0], fanAt[1], fanAt[2] + 10, 1]);
    expect(fan!.gains[0]).toBeGreaterThan(0.5);
    audio.setListener(IDENTITY);
    expect(fan!.gains).toEqual([0, 0]);
    audio.setAmbience(false);
    expect(out.loops.every((l) => l.stopped)).toBe(true);
    expect(panGains(90)[0]).toBe(0);
    expect(panGains(0)).toEqual([1, 1]);
  });

  it("levels the ambience's loops by their group's master as the option moves -- the background wind followed no slider (the owner, 2026-10-29)", async () => {
    // 989snd's SetMasterVolume reaches the voices already playing (research 233 §1, GROUP_MASTER_READING): a bed or an
    // emitter is a bank sound of its VolGroup, so SOUND_VOLUME's master levels it through the square law, as it does a
    // one-shot. The loops are rendered at 0x400; a master m plays them at (m / 0x400)^2, from the next frame.
    const d = await mp2();
    let tuners: StreamTuners = { ...TUNER_DEFAULTS };
    const out = new Recorder(), audio = new GameAudio(out, seeded(8));
    out.unlock();
    audio.setData(d);
    audio.setTuners(() => tuners);
    audio.setListener(IDENTITY);
    audio.setAmbience(true);
    audio.setEnvironment(true, 0);
    audio.pump(1e9);
    const [outside, inside, fan] = out.loops;
    const fanAt = d.emitters[0]!.position;
    const near = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, fanAt[0], fanAt[1], fanAt[2] + 10, 1];
    audio.setListener(near);
    expect(inside!.gains).toEqual([1, 1]);                                   // the defaults change nothing
    const full = fan!.gains[0];
    expect(full).toBeGreaterThan(0.5);
    tuners = { ...TUNER_DEFAULTS, sound: 0.5 };                               // SOUND at half: trunc(0.5 x 1024) = 0x200
    audio.setListener(near);
    expect(inside!.gains).toEqual([0.25, 0.25]);
    expect(outside!.gains).toEqual([0, 0]);                                  // the bed that is down stays down
    expect(fan!.gains[0]).toBeCloseTo(full * 0.25, 9);
    tuners = { ...TUNER_DEFAULTS, sound: 0 };                                 // SOUND off: the wind and the fan silent
    audio.setListener(near);
    expect(inside!.gains).toEqual([0, 0]);
    expect(fan!.gains).toEqual([0, 0]);
    tuners = { ...TUNER_DEFAULTS, music: 0, dialog: 0, headset: 0 };          // the other options move none of it
    audio.setListener(near);
    expect(inside!.gains).toEqual([1, 1]);
    expect(fan!.gains[0]).toBeCloseTo(full, 9);
    audio.setEnvironment(false, 0);                                           // the crossing keeps the level: outside comes up at it
    tuners = { ...TUNER_DEFAULTS, sound: 0.5 };
    audio.setListener(near);
    expect(outside!.gains).toEqual([0.25, 0.25]);
    // the ladder's slide is a loop of its bank sound too: the same master
    tuners = { ...TUNER_DEFAULTS };
    audio.setListener(IDENTITY); audio.setLadderSlide([0, 0, -10]); audio.setListener(IDENTITY);
    const slide = out.loops.at(-1)!, slideFull = slide.gains[0];
    expect(slideFull).toBeGreaterThan(0);
    tuners = { ...TUNER_DEFAULTS, sound: 0.5 };
    audio.setListener(IDENTITY);
    expect(slide.gains[0]).toBeCloseTo(slideFull * 0.25, 9);
    expect([loopMasterGain(0x400), loopMasterGain(0x200), loopMasterGain(0), loopMasterGain(null)]).toEqual([1, 0.25, 0, 1]);
  });
});

/**
 * Every map's floors step (the feel-QA's Crossroads, research 81 §4): each polygon a SEAL stands on, its material (byte 0
 * the map's DefaultMaterial), has its step, stealth, crawl and landing sound in the map's banks or a borrowed one. The
 * three fixture maps always; all 22 when the served tree is extracted.
 */
const served = resolve(fixtures, '../public/maps');
const everyMap = [
  ...['MP2', 'MP6', 'MP72'].filter((m) => existsSync(resolve(fixtures, `RUN/${m}.ZDB`))).map((m) => ({ dir: fixtures, map: m })),
  ...(existsSync(resolve(served, 'RUN/SOUNDS/BNKSTORE.ZAR'))
    ? readdirSync(resolve(served, 'RUN')).filter((f) => /^MP\d+\.ZDB$/.test(f) && !['MP2.ZDB', 'MP6.ZDB', 'MP72.ZDB'].includes(f))
      .map((f) => ({ dir: served, map: f.replace('.ZDB', '') }))
    : []),
];
describe.skipIf(!haveSound)('every map steps on every floor', () => {
  it.each(everyMap)('$map', async ({ dir, map }) => {
    const source = new FsAssetSource(dir);
    const d = await soundFromDisc(source, `RUN/${map}.ZDB`, map);
    expect(d.banks.length).toBeGreaterThanOrEqual(3);
    // LATER 1218: each floor's sounds are asked at a step's cadence (0.35 s apart on the page's clock), as a walk asks
    // them. Under the first build's whole-play budget the asks at one instant were refused on six maps (box
    // later1218-ccdc32b43); per voice, its review found none refused even at one instant on MP2, MP6 and MP72. This asks
    // which floors have a sound; the busy-moment sweep asks how many sound at once.
    let t = 0;
    const out = new Recorder(), audio = new GameAudio(out, seeded(1), { now: () => t });
    audio.setData(d);
    out.unlock();
    const zdb = new Uint8Array(readFileSync(resolve(dir, `RUN/${map}.ZDB`)));
    const polys = worldCollision(parseSceneGraph(Zar.parse(zdbMember(zdb, parseZdb(zdb), `${map}_GEO.ZED`))));
    const silent = new Map<string, number>();
    for (const m of new Set(polys.filter((p) => p.ditype & 1).map((p) => p.material))) {
      const mat = audio.materialOf(m);
      if (!mat?.step) continue;                                    // INVISIBLE_DI, BARREL ...: no step sound in SOILS
      for (const stance of [0, 2] as const) {
        t += 0.35;
        const got = audio.onFootstep(m, null, { stance });
        if (!got) silent.set(`${mat.name}/${stance}`, (silent.get(`${mat.name}/${stance}`) ?? 0) + 1);
      }
      t += 0.35;
      if (audio.onLand(50, m).length === 0 && mat.land) silent.set(`${mat.name}/land`, 1);
    }
    expect([...silent.keys()]).toEqual([]);
    expect(audio.stats().dropped.voices).toBe(0);                   // LATER 1218: at a walk's cadence, the budget refused nothing
    // No casing name is missing: the data's slip is mended and a shell no bank reached stands in (research 90 item 18).
    expect(d.missing.filter((x) => /no bank holds/.test(x))).toEqual([]);
    // Nothing is missing at all (research 90 item 26): an emitter whose node the scene lacks plays where the game plays
    // it, and a DefaultMaterial no SOILS entry spells is the game's UNKNOWN (FUN_002de9e0 answers 0), not an error.
    // But the round's streams: a directory source does not read by range, so VAGSTORE is left alone (research 124 §4).
    expect(d.missing).toEqual([`${SOUND_STREAMS_PATH}: not read by range; the round's streams are left out`]);
    // The goggles' sounds are HUDUI's, a bank the game loads with every map (FUN_00344450; research 90 item 24).
    expect(audio.has('.NV_GOGGLES_ON') && audio.has('.NV_GOGGLES_OFF')).toBe(true);
  }, 60_000);
});

/**
 * Research 124 §7 (an interim slice of PLAT-22; ported from Chris's browser-beta-v5 `audio.ts` 132-134, 297-301,
 * 433-438): the map's streamed cues, decoded in the worker, played whole -- the result line on a voice of its own, the
 * music in the one-voice slot SOUND's flag 0x800 hands it to (`FUN_00348dc0`, research 81 §6). Synthetic streams.
 */
describe('the streams: a voice of its own, and the one music slot (research 124 §7)', () => {
  const tone = (seconds: number, rate = 32000): RenderedSound => {
    const left = new Float32Array(Math.round(seconds * rate)).fill(0.25);
    return { left, right: left.slice(), sendLeft: null, sendRight: null, sampleRate: rate, voices: 2, samples: [], peak: 0.25 };
  };
  const data = (streams: SoundData['streams']): SoundData => ({
    archive: 'MP2', banks: [], materials: [], params: [], weapons: [], callbacks: [], defaultMaterial: 0,
    beds: { outside: [], inside: [] }, emitters: [], reverb: { preset: null, indoor: [], outdoor: [] }, missing: [],
    streams,
  });
  const quiet = (): (() => void) => { const w = vi.spyOn(console, 'warn').mockImplementation(() => undefined); return () => w.mockRestore(); };
  it('expands a stored stream exactly for an output that only supports ordinary float plays', () => {
    const out = new Recorder(), fallback: AudioOut = out;
    fallback.playStream = undefined;
    const audio = new GameAudio(fallback, seeded(1)), restore = quiet();
    const left = new Int16Array([-32768, -1, 0, 1, 32767]);
    const sound: Pcm16Stream = { storage: 'pcm16', left, right: left, sendLeft: null, sendRight: null,
      sampleRate: 22050, voices: 1, samples: [], peak: 1 };
    audio.setData(data([{ name: '^PCM_TEST', file: 'TEST.VAG', sound }]));
    restore(); out.unlock();
    expect(audio.playStream('^PCM_TEST')).toBe('played');
    expect(Array.from(out.played[0]!.left)).toEqual(Array.from(left, n => n / 32768));
    expect(out.played[0]!.right).toBe(out.played[0]!.left);
    expect(sound.left).toBe(left);
  });
  it('places a remote taunt stream through native range and pan without moving the sender echo or round cues', () => {
    const out = new Recorder(), audio = new GameAudio(out, seeded(1)), restore = quiet();
    audio.setData(data([{ name: '^TAUNT_TEST', file: 'TEST.VAG', sound: { ...tone(1), voices: 1 }, group: 2 }]));
    restore(); out.unlock(); audio.setListener(IDENTITY);
    audio.playStream('^TAUNT_TEST');
    const echo = out.streamGains[0]!;
    audio.playStream('^TAUNT_TEST', [100, 0, 0]);
    const right = out.streamGains[1]!;
    expect(right.left[1]).toBeGreaterThan(right.left[0]);
    audio.playStream('^TAUNT_TEST', [500, 0, 0]);
    expect(out.streamGains[2]!.left).toEqual([0, 0]);
    audio.playStream('^TAUNT_TEST');
    expect(out.streamGains[3]).toEqual(echo);
    expect(audio.stats().byName['^TAUNT_TEST']).toBe(4);
  });

  it('a tactical group (research 302 §7) plays its weighted member, placed as a stream; hasStream asks every member', () => {
    const out = new Recorder(), audio = new GameAudio(out, () => 0.25), restore = quiet();
    audio.setData({
      ...data([{ name: '^*PS_0007A', file: 'PS_0007A.VAG', sound: { ...tone(1), voices: 1 }, group: 2 }, { name: '^*PS_0007B', file: 'PS_0007B.VAG', sound: { ...tone(1), voices: 1 }, group: 2 }]),
      tacticalGroups: [
        { name: '^PS_0007', dynamic: Math.fround(0.05), members: [{ name: '^*PS_0007A', weight: 0 }, { name: '^*PS_0007B', weight: 0 }] },
        { name: '^PT_0263', dynamic: Math.fround(0.05), members: [{ name: '^*PS_0007A', weight: 0 }, { name: '^*PT_0263B', weight: 0 }] },
      ],
    });
    restore(); out.unlock(); audio.setListener(IDENTITY);
    expect([audio.hasStream('^PS_0007'), audio.hasStream('^PT_0263'), audio.hasStream('^*PS_0007B'), audio.hasStream('^NONE')]).toEqual([true, false, true, false]);
    expect(audio.playStream('^PS_0007', [100, 0, 0])).toBe('played');
    expect(audio.playStream('^PS_0007')).toBe('played');
    expect(audio.stats().byName).toMatchObject({ '^*PS_0007A': 1, '^*PS_0007B': 1 });   // the weights move after each pick (FUN_00348710)
    expect(out.streamGains[0]!.left[1]).toBeGreaterThan(out.streamGains[0]!.left[0]);   // placed to the right
  });

  it('plays a cue in the slot once unlocked; a second while one sounds hands over after the slot\'s 2 s fade', () => {
    const restore = quiet();
    let t = 100;
    const out = new Recorder(), audio = new GameAudio(out, seeded(1), { now: () => t });
    const intro = tone(30), win = tone(18), other = tone(1);
    audio.setData(data([{ name: 'MUS_MP_SEAL_INTRO_4', file: 'MUMP0004.VPK', sound: intro }, { name: 'MUS_MP_SEAL_WIN_RUS', file: 'MUMP0019.VPK', sound: win }, { name: 'MUS_X', file: 'X.VPK', sound: other }]));
    restore();
    expect(audio.playMusic('MUS_MP_SEAL_INTRO_4')).toBe('locked');       // locked: nothing sounds, counted
    expect(audio.stats().dropped.locked).toBe(1);
    out.unlock();
    expect(audio.playMusic('MUS_MP_SEAL_INTRO_4')).toBe('played');
    expect(out.music).toEqual([{ sound: intro, handover: 0 }]);
    t += 15;                                                             // the intro still sounds
    expect(audio.playMusic('MUS_MP_SEAL_WIN_RUS')).toBe('played');
    expect(out.music[1]).toEqual({ sound: win, handover: MUSIC_SLOT_HANDOVER_SECONDS });
    expect(MUSIC_SLOT_HANDOVER_SECONDS).toBe(2);
    t += MUSIC_SLOT_HANDOVER_SECONDS + 18 + 0.1;                          // the win cue has ended: the slot is free
    expect(audio.playMusic('MUS_X')).toBe('played');
    expect(out.music[2]).toEqual({ sound: other, handover: 0 });
    expect(audio.stats().streams).toEqual({ available: ['MUS_MP_SEAL_INTRO_4', 'MUS_MP_SEAL_WIN_RUS', 'MUS_X'], music: 'MUS_X', voice: null });
    expect(audio.stats().events.music).toBe(4);
    const stops = out.musicStops;                                       // setData stopped the slot once already
    audio.stopMusic();
    expect(out.musicStops).toBe(stops + 1);
    expect(audio.stats().streams.music).toBeNull();
    t += 0.1;
    expect(audio.playMusic('MUS_X')).toBe('played');
    expect(out.music[3]!.handover).toBe(0);                              // stopped: no fade to wait for
  });

  it('a cue while another waits for the slot replaces the waiting one: it starts at the same handover end (FUN_00348dc0)', () => {
    // FUN_00348dc0 (D:L245383-245446): with the slot fading, a cue of the pending one's priority or more overwrites the
    // pending DAT_0048e0b0 and starts no second fade (FUN_00346da0); FUN_003492b0 starts it when the slot frees.
    const restore = quiet();
    let t = 100;
    const out = new Recorder(), audio = new GameAudio(out, seeded(1), { now: () => t });
    const intro = tone(30), win = tone(18), other = tone(1);
    audio.setData(data([{ name: 'MUS_MP_SEAL_INTRO_4', file: 'MUMP0004.VPK', sound: intro }, { name: 'MUS_MP_SEAL_WIN_RUS', file: 'MUMP0019.VPK', sound: win }, { name: 'MUS_X', file: 'X.VPK', sound: other }]));
    restore();
    out.unlock();
    audio.playMusic('MUS_MP_SEAL_INTRO_4');
    t = 115;
    audio.playMusic('MUS_MP_SEAL_WIN_RUS');                              // waits for 117
    t = 116;
    expect(audio.playMusic('MUS_X')).toBe('played');
    expect(out.music[2]).toEqual({ sound: other, handover: 1 });         // the same 117, not 116 + 2
    t = 118.05;                                                          // 117 + 1 s of MUS_X: the slot is free
    audio.playMusic('MUS_X');
    expect(out.music[3]!.handover).toBe(0);
  });

  it('WebAudioOut: a replaced pending cue never sounds; a stop also stops the one fading (FUN_00348dc0)', () => {
    interface Node { started: number | null; stopped: number | null; buffer: unknown; onended: (() => void) | null; connect(): void; disconnect(): void; start(w?: number): void; stop(w?: number): void }
    const nodes: Node[] = [];
    const gains: { value: number }[] = [];
    const curves: { curve: Float32Array; at: number; seconds: number }[] = [];
    let ctx: { currentTime: number } = { currentTime: 0 };
    class Ctx {
      state = 'running'; sampleRate = 48_000; currentTime = 0; destination = {};
      constructor() { ctx = this; }
      createGain() {
        const g = { gain: { value: 1, setTargetAtTime() {}, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {},
          setValueCurveAtTime(curve: Float32Array, at: number, seconds: number) { curves.push({ curve, at, seconds }); } }, connect() {}, disconnect() {} };
        gains.push(g.gain);
        return g;
      }
      createChannelSplitter() { return { connect() {}, disconnect() {} }; }
      createChannelMerger() { return { connect() {}, disconnect() {} }; }
      createBuffer(_c: number, n: number, rate: number) { return { numberOfChannels: 2, length: n, sampleRate: rate, copyToChannel() {} }; }
      createBufferSource(): Node {
        const n: Node = { started: null, stopped: null, buffer: null, onended: null, connect() {}, disconnect() {},
          start(w = 0) { n.started = w; }, stop(w = ctx.currentTime) { n.stopped ??= w; n.stopped = Math.min(n.stopped, w); } };
        nodes.push(n);
        return n;
      }
      resume(): Promise<void> { return Promise.resolve(); }
    }
    const g = globalThis as unknown as { AudioContext?: unknown };
    const was = g.AudioContext;
    g.AudioContext = Ctx;
    try {
      const out = new WebAudioOut();
      out.prepare();
      const music = roundStreamGains(1, 2);
      out.playMusic(tone(30), 0, music);                                 // [0] the intro, at once
      // Its fade gain at 1, then the stereo pair at the music's level, each data channel on its own side.
      expect(gains.map((g) => Number(g.value.toFixed(5))).slice(-5)).toEqual([1, 0.27321, 0, 0, 0.27321]);
      ctx.currentTime = 15;
      out.playMusic(tone(18), 2, music);                                 // [1] the win cue, waiting for 17
      expect(nodes[0]!.stopped).toBe(17);
      expect(nodes[1]!.started).toBe(17);
      // The intro's fade: 989snd's AutoVol over the slot's 480 ticks (research 186 §3.1), silent from tick 381 (1.588 s);
      // the hard stop at the 2 s timer.
      expect(curves.length).toBe(1);
      expect(curves[0]!.at).toBe(15);
      expect(curves[0]!.seconds).toBe(2);
      expect(curves[0]!.curve.length).toBe(SLOT_FADE_TICKS + 1);
      expect(curves[0]!.curve[0]).toBe(1);
      expect(curves[0]!.curve[240]!).toBeGreaterThan(0);                 // the 7-bit volume 47 (its level squared)
      expect(curves[0]!.curve[381]).toBe(0);
      ctx.currentTime = 16;
      out.playMusic(tone(1), 1, music);                                  // [2] replaces [1] before it sounds
      expect(nodes[1]!.stopped).not.toBeNull();
      expect(nodes[1]!.stopped!).toBeLessThan(nodes[1]!.started!);      // stopped before its start: never heard
      expect(nodes[2]!.started).toBe(17);
      expect(nodes[0]!.stopped).toBe(17);                                // the fade goes on to its end
      out.stopMusic();                                                   // a map change mid-handover
      expect(nodes[0]!.stopped).toBe(16);                                // the fading intro goes now too
      expect(nodes[2]!.stopped).toBe(16);
    } finally { g.AudioContext = was; }
  });

  it('plays the result line on a voice of its own, at the disc\'s level (no gain of its own), and leaves the slot alone', () => {
    const restore = quiet();
    const out = new Recorder(), audio = new GameAudio(out, seeded(1));
    const line = tone(1.37, 22050);
    audio.setData(data([{ name: '^PH_0014', file: 'PH_0014.VAG', sound: line }]));
    restore();
    out.unlock();
    expect(audio.playStream('^PH_0014')).toBe('played');
    expect(out.streams).toEqual([line]);                                 // the decoded buffer itself: no copy scaled down
    expect(out.music).toEqual([]);
    expect(audio.stats().streams.voice).toBe('^PH_0014');
    expect(audio.stats().events.voice).toBe(1);
    expect(audio.playStream('^PH_9999')).toBe('unknown');
    expect(audio.stats().unknownNames['^PH_9999']).toBe(1);
    audio.setMuted(true);
    expect(audio.playStream('^PH_0014')).toBe('muted');
    expect(audio.stats().dropped.muted).toBe(1);
  });

  it('a new map stops the slot and drops the last map\'s streams; data without streams has none', () => {
    const restore = quiet();
    const out = new Recorder(), audio = new GameAudio(out, seeded(1));
    audio.setData(data([{ name: 'MUS_X', file: 'X.VPK', sound: tone(1) }]));
    out.unlock();
    audio.playMusic('MUS_X');
    audio.setData(data(undefined));
    restore();
    expect(out.musicStops).toBeGreaterThanOrEqual(1);
    expect(audio.stats().streams).toEqual({ available: [], music: null, voice: null });
    expect(audio.playMusic('MUS_X')).toBe('unknown');
  });

  it("plays a stream at its group's level: a line (group 2, mono) 0.24995 a side, the music (group 1, stereo) 0.27321 a channel", () => {
    // Research 186 §3.1 STREAM_LEVEL (STRONG): `streamVoiceGains(0x400, -1, channels, master(group))`, the group from
    // the entry's class (`vagStreamGroup`: MUS 1, any other ST 2), in place of one flat level.
    const restore = quiet();
    const out = new Recorder(), audio = new GameAudio(out, seeded(1));
    const line = { ...tone(1.37, 22050), voices: 1 }, win = tone(2);
    audio.setData(data([{ name: '^PH_0014', file: 'PH_0014.VAG', sound: line, group: 2 }, { name: 'MUS_MP_SEAL_WIN_RUS', file: 'MUMP0019.VPK', sound: win, group: 1 }]));
    restore();
    out.unlock();
    expect(audio.playStream('^PH_0014')).toBe('played');
    expect(audio.playMusic('MUS_MP_SEAL_WIN_RUS')).toBe('played');
    const [l] = out.streamGains, m = out.musicGains[0]!;
    expect(l!.left[0]).toBe(8190 / 0x7ffe);                                // 0.24995: 989SND.IRX's pan table, entry 90 = 11584
    expect(l!.left[1]).toBe(8190 / 0x7ffe);
    expect(l!.right).toEqual([0, 0]);
    expect(m.left[0]).toBeCloseTo(0.27321, 5);
    expect(m.left[1]).toBe(0);
    expect(m.right[1]).toBeCloseTo(0.27321, 5);
    expect(m.right[0]).toBe(0);
  });

  it('a stream with no group takes its class from its member: a VPK is the music (group 1), a VAG a line (group 2)', () => {
    const restore = quiet();
    const out = new Recorder(), audio = new GameAudio(out, seeded(1));
    audio.setData(data([{ name: '^PH_0014', file: 'PH_0014.VAG', sound: { ...tone(1), voices: 1 } }, { name: 'MUS_X', file: 'X.VPK', sound: tone(1) }]));
    restore();
    out.unlock();
    audio.playStream('^PH_0014');
    audio.playMusic('MUS_X');
    expect(out.streamGains).toEqual([roundStreamGains(2, 1)]);
    expect(out.musicGains).toEqual([roundStreamGains(1, 2)]);
  });
});

describe('the option masters reach the round (PF-32; research 233 §1)', () => {
  /**
   * A 989snd bank file holding `sounds`, each one TONE grain of one shared tone -- `audio.parity.test.ts`'s builder
   * (research 81 §2's layout), copied, not imported: each sound's `VolGroup` (SFX2 +1) is what 989snd plays it in.
   */
  function bankFile(sounds: readonly { name: string; volGroup: number }[]): Uint8Array {
    const n = sounds.length;
    const firstSound = 0x40, firstGrain = firstSound + 12 * n, pool = firstGrain + 8 * n, names = pool + 24;
    const buckets: number[][] = Array.from({ length: 32 }, () => []);
    sounds.forEach((s, i) => buckets[soundNameHash(s.name)]!.push(i));
    const entries = buckets.reduce((k, b) => k + (b.length ? b.length + 1 : 0), 0);
    const size = names + 0x58 + 20 * entries;
    const b = new Uint8Array(size), v = new DataView(b.buffer);
    b.set([0x53, 0x42, 0x6c, 0x6b]);
    v.setUint32(4, 3, true); v.setUint32(8, 0x104, true); b.set([0x54, 0x45, 0x53, 0x54], 0x0c);
    v.setInt16(0x16, n, true); v.setInt16(0x18, n, true); v.setInt16(0x1a, 1, true);
    v.setUint32(0x1c, firstSound, true); v.setUint32(0x20, firstGrain, true); v.setUint32(0x34, pool, true); v.setUint32(0x38, names, true);
    sounds.forEach((s, i) => {
      const o = firstSound + 12 * i;
      v.setInt8(o, 100); v.setInt8(o + 1, s.volGroup); v.setInt16(o + 2, 0, true); v.setInt8(o + 4, 1); v.setInt32(o + 8, 8 * i, true);
      v.setUint32(firstGrain + 8 * i, 1 << 24, true);
    });
    v.setInt8(pool + 1, 127); v.setInt8(pool + 2, -60); v.setInt8(pool + 7, 127); v.setUint16(pool + 10, 0x000f, true);
    for (let i = 0; i < 4; i++) b[names + i] = 'TEST'.charCodeAt(i);
    v.setUint32(names + 8, 0x58, true);
    let e = 0;
    for (let k = 0; k < 32; k++) {
      if (!buckets[k]!.length) { v.setInt16(names + 0x18 + 2 * k, -1, true); continue; }
      v.setInt16(names + 0x18 + 2 * k, e, true);
      for (const i of buckets[k]!) {
        const o = names + 0x58 + 20 * e++;
        for (let c = 0; c < sounds[i]!.name.length; c++) b[o + c] = sounds[i]!.name.charCodeAt(c);
        v.setInt16(o + 16, i, true);
      }
      e++;
    }
    const vag = new Uint8Array(16); vag[0] = 0x0c; vag[1] = 1; vag.fill(0x77, 2);
    const file = new Uint8Array(24 + size + 16), f = new DataView(file.buffer);
    f.setUint32(0, 3, true); f.setUint32(4, 2, true); f.setUint32(8, 24, true); f.setUint32(12, size, true); f.setUint32(16, 24 + size, true); f.setUint32(20, 16, true);
    file.set(b, 24); file.set(vag, 24 + size);
    return file;
  }
  const tone = (voices: number): RenderedSound => {
    const left = new Float32Array(100).fill(0.25);
    return { left, right: left.slice(), sendLeft: null, sendRight: null, sampleRate: 32000, voices, samples: [], peak: 0.25 };
  };
  const data = (): SoundData => ({
    archive: 'MP2', banks: [{ file: 'TEST.bnk', bytes: bankFile([{ name: '.STEP', volGroup: 3 }, { name: '.HUD', volGroup: 14 }, { name: '.VOICE', volGroup: 2 }, { name: '.NOGROUP', volGroup: 20 }]) }],
    materials: [], params: [], weapons: [], callbacks: [], defaultMaterial: 0, beds: { outside: [], inside: [] }, emitters: [],
    reverb: { preset: null, indoor: [], outdoor: [] }, missing: [],
    streams: [{ name: '^PH_0014', file: 'PH_0014.VAG', sound: tone(1), group: 2 }, { name: 'MUS_X', file: 'X.VPK', sound: tone(2), group: 1 }],
  });
  const peakOf = (s: RenderedSound): number => s.left.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  function heard(tuners?: StreamTuners): { bank: Record<string, RenderedSound>; line: StreamVoiceGains; music: StreamVoiceGains } {
    const w = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const out = new Recorder(), audio = new GameAudio(out, seeded(1));
    audio.setData(data());
    w.mockRestore();
    out.unlock();
    if (tuners) audio.setTuners(tuners);
    const bank: Record<string, RenderedSound> = {};
    for (const name of ['.STEP', '.HUD', '.VOICE', '.NOGROUP']) { expect(audio.play(name), name).toBe(true); bank[name] = out.played.at(-1)!; }
    expect(audio.playStream('^PH_0014')).toBe('played');
    expect(audio.playMusic('MUS_X')).toBe('played');
    return { bank, line: out.streamGains.at(-1)!, music: out.musicGains.at(-1)! };
  }

  it('updates already-playing music and dialogue from zero through intermediate volume to full without restarting them', () => {
    const out = new Recorder(), audio = new GameAudio(out);
    const current = { ...TUNER_DEFAULTS, music: 0, dialog: 0 };
    const active: { gains: StreamVoiceGains; read?: () => StreamVoiceGains }[] = [];
    out.playStream = (_sound, gains, _group, read) => { active.push({ gains: gains!, read }); };
    out.playMusic = (_sound, _handover, gains, _group, read) => { active.push({ gains: gains!, read }); };
    Object.assign(out, { refreshStreams: () => { for (const voice of active) if (voice.read) voice.gains = voice.read(); } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    audio.setData(data()); warn.mockRestore(); out.unlock();
    audio.setTuners(() => current);
    audio.playStream('^PH_0014'); audio.playMusic('MUS_X');
    for (const level of [0, 0.25, 0.5, 0.75, 1]) {
      current.dialog = level; current.music = level;
      audio.setListener(IDENTITY);
      expect(active[0]!.gains).toEqual(roundStreamGains(2, 1, current));
      expect(active[1]!.gains).toEqual(roundStreamGains(1, 2, current));
    }
    expect(active).toHaveLength(2);
  });

  it("GameAudio.setTuners re-levels every round stream and every bank one-shot by its group's master (a stream's class, a bank sound's VolGroup; BANK_GROUP_READING, SOUND's 0, when none); the defaults change nothing", () => {
    // Research 233 §1: a stream's group by its class (FUN_00342240 D:L241878-241890), a bank sound's its VolGroup
    // (989snd blocksnd.c 161/520 -> valloc.c 304's snd_AdjustVolToGroup); BANK_GROUP_READING (SOUND's 0) when none.
    expect(BANK_GROUP_READING).toBe(0);
    const before = heard(), defaults = heard(TUNER_DEFAULTS);
    for (const name of ['.STEP', '.HUD', '.VOICE']) expect([...defaults.bank[name]!.left], name).toEqual([...before.bank[name]!.left]);
    expect(defaults.line).toEqual(before.line);
    expect(defaults.music).toEqual(before.music);
    expect(peakOf(before.bank['.STEP']!)).toBeGreaterThan(0);
    // SOUND 0.5: the step (group 3) and the HUD sound (group 14) to about a quarter (the square law); the voice (group 2)
    // and both streams unmoved.
    const sound = heard({ ...TUNER_DEFAULTS, sound: 0.5 });
    for (const name of ['.STEP', '.HUD']) expect(peakOf(sound.bank[name]!) / peakOf(before.bank[name]!), name).toBeCloseTo(0.25, 2);
    expect([...sound.bank['.VOICE']!.left]).toEqual([...before.bank['.VOICE']!.left]);
    expect(sound.line).toEqual(before.line);
    expect(sound.music).toEqual(before.music);
    // DIALOG 0.5: the voice and the line follow, the music not; MUSIC 0.37: the music alone.
    const dialog = heard({ ...TUNER_DEFAULTS, dialog: 0.5 });
    expect(peakOf(dialog.bank['.VOICE']!) / peakOf(before.bank['.VOICE']!)).toBeCloseTo(0.25, 2);
    expect([...dialog.bank['.STEP']!.left]).toEqual([...before.bank['.STEP']!.left]);
    expect(dialog.line).toEqual(roundStreamGains(2, 1, { ...TUNER_DEFAULTS, dialog: 0.5 }));
    expect(dialog.line.left[0]).toBe(2047 / 0x7ffe);
    expect(dialog.music).toEqual(before.music);
    const music = heard({ ...TUNER_DEFAULTS, music: 0.37 });
    expect(music.music).toEqual(roundStreamGains(1, 2, { ...TUNER_DEFAULTS, music: 0.37 }));
    expect(music.music.left[0]).toBeLessThan(before.music.left[0]);
    expect(music.line).toEqual(before.line);
  });

  it("a bank sound in a group past 989snd's 15 plays with no master and no square law, the same whatever the options (VOL_NUM_GROUPS; vol.c 439-441)", () => {
    const before = heard(), low = heard({ sound: 0.25, music: 0.25, dialog: 0.25, headset: 0.25 });
    expect([...low.bank['.NOGROUP']!.left]).toEqual([...before.bank['.NOGROUP']!.left]);
    // Its voice halved only, against the step's square at full master: louder, never quieter.
    expect(peakOf(before.bank['.NOGROUP']!)).toBeGreaterThan(peakOf(before.bank['.STEP']!));
  });

  // Product track, an instrument (Trello 7qgKjODV): a weapon name the map's kit table lacks is counted as a miss in
  // `dropped.unknown` (and named in `unknownNames`), apart from `dropped.silent`'s empty distance slot; nothing plays
  // differently -- both still return null.
  it('onFire counts an unknown weapon name in dropped.unknown, a known one not, and an empty distance slot as silent', () => {
    const w = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const out = new Recorder(), audio = new GameAudio(out, seeded(1));
    audio.setData({
      ...data(), fireDistances: { close: 0, med: 90, far: 500 },
      weapons: [{ name: 'KIT GUN', fireClose: '.STEP', fireMed: null, fireFar: '.HUD', reload: null, afterShot: null }],
    });
    w.mockRestore();
    audio.setListener(IDENTITY);
    out.unlock();
    const dropped = () => ({ ...audio.stats().dropped });
    const start = dropped();
    expect(audio.onFire('NOT A KIT GUN', [0, 0, -5])).toBeNull();
    expect(dropped()).toEqual({ ...start, unknown: start.unknown + 1 });
    expect(audio.stats().unknownNames['NOT A KIT GUN']).toBe(1);
    expect(audio.onFire('KIT GUN', [0, 0, -5])).toBe('.STEP');
    expect(dropped()).toEqual({ ...start, unknown: start.unknown + 1 });
    expect(audio.onFire('KIT GUN', [0, 0, -100])).toBeNull();          // the medium slot is empty: silent, not unknown
    expect(dropped()).toEqual({ ...start, unknown: start.unknown + 1, silent: start.silent + 1 });
  });
});

/**
 * M203-FIRE-SOUND (issue #285; research 94 §C4.5): the launchers' reports off MP2's own banks, as `FUN_003d2c50`
 * (D:L479449-479450 -> D:L325524-325535) picks them by the camera's distance -- the M203's (141) and the M79's (143)
 * `FireSoundClose` alone (no Med, no Far on the disc: nothing past 9 m), the LAW's and the RPG LAUNCHER's `.RPG_7` at all
 * three -- and the rounds' own FireAnimName zAnims, which name no sound (`m203he_start`, `law_trail`, `rpg_trail`).
 */
describe('M203-FIRE-SOUND: the launchers\' reports by distance on MP2 (research 94 §C4.5)', () => {
  it.skipIf(!haveSound)('.M203_GREN and .M79_GREN at Close only, .RPG_7 at Close and Far; the rounds\' zAnims silent', async () => {
    const out = new Recorder(), audio = new GameAudio(out);
    audio.setData(await mp2()); out.unlock(); audio.setListener(IDENTITY);
    // 0.2 m: Close; 10 m: Med, inside the M203's RANGE (20 200), so its silence is the empty slot; 60 m: Far.
    const near: [number, number, number] = [0, 0, -2], med: [number, number, number] = [0, 0, -100], far: [number, number, number] = [0, 0, -600];
    expect([audio.onFire('M203', near), audio.onFire('M203', med), audio.onFire('M203', far)]).toEqual(['.M203_GREN', null, null]);
    expect([audio.onFire('MGL', near), audio.onFire('M79', near), audio.onFire('M79', med)]).toEqual(['.M203_GREN', '.M79_GREN', null]);
    expect([audio.onFire('LAW', near), audio.onFire('LAW', med), audio.onFire('RPG LAUNCHER', far)]).toEqual(['.RPG_7', '.RPG_7', '.RPG_7']);
    for (const anim of ['m203he_start', 'law_trail', 'rpg_trail', 'muzzle_m203']) expect([anim, audio.onAnimCallback(anim, near)]).toEqual([anim, null]);
  });
});

/**
 * DF-10: Fish Hook's ambience off the dev disc (SOCOM_DISC; MP71 is not a committed fixture yet, DF-2): the emitters the
 * map's zAnims name (`zanimEmitters`, research 81 §10; SOUND with a node, FUN_002659c0) each resolve to a placed node of
 * the map's scene, so none is dropped as "no node"; and every bed and emitter sound is a name of the map's own ambience
 * bank `MP71_am.bnk` (its SBlk name table, `parseBankFile`). Skips without the disc and says so.
 */
const MP71_DISC_ROOT = process.env.SOCOM_DISC && existsSync(resolve(process.env.SOCOM_DISC, 'RUN/MP71.ZDB')) && existsSync(resolve(process.env.SOCOM_DISC, 'RUN/SOUNDS/BNKSTORE.ZAR'))
  ? process.env.SOCOM_DISC : null;
describe.skipIf(!MP71_DISC_ROOT)(`DF-10: Fish Hook's emitters and beds on the dev disc${MP71_DISC_ROOT ? '' : ' (SOCOM_DISC absent -- skipped)'}`, () => {
  it("the eight emitters -- doggy_ruff1-3 on dog1-3, chimes_ring1-3 on chime1-3, ocean_waves1-2 on ocean1-2 -- sit on placed nodes, none missing; each bed and emitter sound is in MP71_am.bnk", async () => {
    const d = await soundFromDisc(new FsAssetSource(MP71_DISC_ROOT!), 'RUN/MP71.ZDB', 'MP71');
    expect(d.missing.filter((m) => /emitter|zAnims|objectives/.test(m))).toEqual([]);
    const byAnim = d.emitters.map((e) => [e.anim, e.node, e.sound.trim()]).sort((a, b) => a[0]!.localeCompare(b[0]!));
    expect(byAnim).toEqual([
      ['chimes_ring1', 'chime1', '~WIND_CHIMES'], ['chimes_ring2', 'chime2', '~WIND_CHIMES'], ['chimes_ring3', 'chime3', '~WIND_CHIMES'],
      ['doggy_ruff1', 'dog1', '~DIST_DOGS'], ['doggy_ruff2', 'dog2', '~DIST_DOGS'], ['doggy_ruff3', 'dog3', '~DIST_DOGS'],
      ['ocean_waves1', 'ocean1', '~WATER_LAPPING'], ['ocean_waves2', 'ocean2', '~WATER_LAPPING'],
    ]);
    for (const e of d.emitters) for (const v of e.position) expect(Number.isFinite(v), `${e.anim} at ${e.node}`).toBe(true);
    const am = d.banks.find((b) => b.file === 'MP71_am.bnk');
    expect(am, 'MP71_am.bnk read').toBeDefined();
    const names = parseBankFile(am!.bytes).names;
    const heard = [...new Set([...d.beds.outside, ...d.beds.inside, ...d.emitters.map((e) => e.sound)])];
    expect(heard.length).toBeGreaterThan(0);
    for (const s of heard) expect(names.has(s), `${s} in MP71_am.bnk`).toBe(true);
  }, 60_000);
});

// OT.R251: the layout adds snow floors to Crossroads. Resolve the four sounds in READERC.ZAR materials.rdr
// through the original banks and assert that each produces samples, not just a name in the table.
const snowDisc = process.env.SOCOM_DISC;
it.skipIf(!snowDisc || !existsSync(resolve(snowDisc, 'RUN/MP72.ZDB')) || !existsSync(resolve(snowDisc, 'RUN/SOUNDS/BNKSTORE.ZAR')))(
  'renders snow floors on Christmas Crossroads without replacing the default footstep', async () => {
    const { lend } = snowStepRequest(new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0, 1]));
    const data = await soundFromDisc(new GameplayAudioSource(snowDisc!), 'RUN/MP72.ZDB', 'MP72', undefined, lend);
    const snow = data.materials.find((m) => m.name === 'SNOW')!.index;
    const out = new Recorder(), audio = new GameAudio(out, seeded(2), { inline: false });
    audio.setData(data); out.unlock(); audio.setListener(IDENTITY);
    expect(audio.onFootstep(snow, null)).toBe('.STEP_SNOW');
    expect(audio.onFootstep(snow, null, { stick: 0.4 })).toBe('.STEALTH_SNOW');
    expect(audio.onFootstep(snow, null, { stance: 2 })).toBe('.CRAWL_SNOW');
    expect(audio.onLand(0, snow)).toEqual(['.SNOW_JUMP']);
    expect(audio.onFootstep(0, null)).toBe('.STEP_STONE');
    expect(out.played).toHaveLength(5);
    expect(out.played.every((r) => r.left.length > 0 && r.peak > 0)).toBe(true);
  }, 30_000);
