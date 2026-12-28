import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { roundStreamGains, TUNER_DEFAULTS, type RenderedSound, type ReverbImpulse, type StoredStream, type StreamVoiceGains } from '@s2u/sound';
import { GameAudio, WebAudioOut, type AudioOut, type StreamPlay } from '../src/audio';
import {
  dbToGain, RESULT_LINE_GAIN_DB_ORIGINAL, RESULT_LINE_GAIN_DB_OWNER, RESULT_LINE_GAIN_OWNER, RESULT_MUSIC_DUCK_GAIN_ORIGINAL,
  RESULT_MUSIC_DUCK_GAIN_OWNER, RESULT_MUSIC_DUCK_RELEASE_S_OWNER, resultLinesOf, resultMusicDuck,
} from '../src/resultLineMix';
import { RoundAudio, type RoundAudioOut } from '../src/roundAudio';
import { RoundAudioHost } from '../src/roundAudioHost';
import type { RoundCues } from '../src/roundCues';
import type { SoundData } from '../src/soundData';

/**
 * H48 (the owner's word of 2026-12-13, R2503: "apply Chris's -2 dB round-result announcement and 12 dB music duck AS A
 * RECORDED PREFERENCE"; the parity rule's clause 6, applied by the owner's word and labelled): the round's result line
 * 2 dB down and the music slot ducked to 0.25 for the line's length, then back over 50 ms -- Chris's browser-beta-v5
 * values (`announcementGain.ts`, `duckMusic`; research 124 §7) -- each a named constant with the original's value beside
 * it (the disc's VOLUME 1.0 on the line: 0 dB; the scripts' line and music back to back with no volume command: no duck).
 */

describe('H48: the preference beside the original', () => {
  it('the line: the owner\'s -2 dB beside the original\'s 0 dB (VOLUME 1.0); the music: ducked to 0.25 beside the original\'s none', () => {
    expect([RESULT_LINE_GAIN_DB_ORIGINAL, RESULT_LINE_GAIN_DB_OWNER]).toEqual([0, -2]);
    expect(dbToGain(RESULT_LINE_GAIN_DB_ORIGINAL)).toBe(1);
    expect(RESULT_LINE_GAIN_OWNER).toBeCloseTo(0.794328, 6);              // 10^(-2/20)
    expect([RESULT_MUSIC_DUCK_GAIN_ORIGINAL, RESULT_MUSIC_DUCK_GAIN_OWNER, RESULT_MUSIC_DUCK_RELEASE_S_OWNER]).toEqual([1, 0.25, 0.05]);
    expect(20 * Math.log10(RESULT_MUSIC_DUCK_GAIN_OWNER)).toBeCloseTo(-12.04, 2);   // "12 dB"
  });

  it('the duck: 0.25 until the line ends, linear back to 1 over 50 ms, 1 after; none without a line', () => {
    expect(resultMusicDuck(5, null)).toBe(1);
    expect(resultMusicDuck(9, 10)).toBe(0.25);
    expect(resultMusicDuck(10, 10)).toBe(0.25);
    expect(resultMusicDuck(10.025, 10)).toBeCloseTo(0.625, 9);
    expect(resultMusicDuck(10.05, 10)).toBe(1);
    expect(resultMusicDuck(11, 10)).toBe(1);
  });
});

const CUES: RoundCues = {
  map: 'MP2',
  intro: { 0: [{ wait: 5 }, { sound: 'MUS_MP_SEAL_INTRO_4', slot: true }], 8: [{ wait: 5 }, { sound: 'MUS_MP_TERR_INTRO_4', slot: true }] },
  introRespawn: { 0: [], 8: [] },
  elimination: {
    seal: { 0: [{ sound: '^PH_0014', slot: false }, { sound: 'MUS_MP_SEAL_WIN_RUS', slot: true }], 8: [{ sound: '^PH_0014', slot: false }, { sound: 'MUS_MP_SEAL_WIN_RUS', slot: true }] },
    terrorist: { 0: [{ sound: '^PH_0002', slot: false }, { sound: 'MUS_MP_TERR_WIN_RUS', slot: true }], 8: [{ sound: '^PH_0002', slot: false }, { sound: 'MUS_MP_TERR_WIN_RUS', slot: true }] },
  },
  timeExpired: [{ sound: 'MUS_MP_SEAL_WIN_RUS', slot: true }], objective: {},
  hostages: { lead: { sound: '^PH_0040', lines: [] } } as RoundCues['hostages'],
};

function players(withResult = true): RoundAudioOut & { calls: string[] } {
  const calls: string[] = [];
  const play = (kind: string) => (name: string): StreamPlay => { calls.push(`${kind} ${name}`); return 'played'; };
  return { calls, voice: play('voice'), music: play('music'), stopMusic: () => { calls.push('stop'); }, ...(withResult ? { resultVoice: play('result') } : {}) };
}

describe('H48: RoundAudio hands the winner speech to resultVoice, every other voice as before', () => {
  it('the elimination\'s line is the result line; the intro and the win music stay in the slot; a hostage one-shot is a plain voice', () => {
    const p = players(), a = new RoundAudio(p);
    a.setCues(CUES);
    a.roundStart('seal', false, 0);
    a.frame(5);
    a.hostage('lead', 6);
    a.eliminated('seal', 'seal', 20);
    expect(p.calls.filter((c) => c !== 'stop')).toEqual(['music MUS_MP_SEAL_INTRO_4', 'voice ^PH_0040', 'result ^PH_0014', 'music MUS_MP_SEAL_WIN_RUS']);
  });

  it('an output without resultVoice plays the result line as a plain voice, as before H48', () => {
    const p = players(false), a = new RoundAudio(p);
    a.setCues(CUES);
    a.roundStart('terrorist', false, 0);
    a.eliminated('terrorist', 'terrorist', 20);
    expect(p.calls.filter((c) => c !== 'stop')).toEqual(['voice ^PH_0002', 'music MUS_MP_TERR_WIN_RUS']);
  });
});

describe('H48 (the review\'s C, the controller\'s ruling): only the round-result announcement -- the winner speech -- is lowered and ducks the music', () => {
  /**
   * The disc's deciding branches as the cues golden has them (test/golden/round-cues.json): the winner speech `^PH_0014` /
   * `^PH_0002` (every map's elimination lines) also closes MP1's defuse and detonation and MP6's rescue; `^PH_0003` BOMB
   * DEFUSED, `^PH_0004`, the breach's `^*PT_0021` / `^*PT_0024`, the extraction's `^*PT_0055` / `^*PT_0051` are other lines.
   */
  const v = (sound: string) => ({ sound, slot: false });
  const music = (sound: string) => ({ sound, slot: true });
  const none = { seal: {}, terrorist: {} };
  const BOMB: RoundCues = {
    ...CUES,
    bomb: {
      pickup: none, drop: none, planted: { seal: {}, terrorist: { 8: [v('^PH_0005')] } },
      defused: { seal: { 0: [v('^PH_0003'), v('^PH_0014'), music('MUS_MP_SEAL_WIN_RUS')] }, terrorist: {} },
      detonated: { seal: {}, terrorist: { 8: [v('^PH_0004'), v('^PH_0002'), music('MUS_MP_TERR_WIN_RUS')] } },
    },
  };
  const BREACH: RoundCues = {
    ...CUES, elimination: { seal: { 0: [v('^PH_0014')] }, terrorist: {} },
    bomb: {
      pickup: none, drop: none, planted: none,
      defused: { seal: { 0: [v('^*PT_0021'), v('^PH_0003')] }, terrorist: {} },
      detonated: { seal: {}, terrorist: { 8: [v('^*PT_0024'), v('^PH_0004')] } },
    },
    decided: {
      rescue: {}, hostageKills: {}, terroristElimination: { 0: [v('^*PT_0021')] }, timeout: { 0: [v('^*PT_0021')] },
      timeoutPlantLive: { defused: { seal: { 0: [v('^PH_0003')] }, terrorist: {} } },
    },
  };
  const RESCUE: RoundCues = { ...CUES, decided: { rescue: { 0: [v('^PH_0014')] }, hostageKills: { 0: [v('^PH_0002'), v('^PH_0050')] } } };
  const ESCORT: RoundCues = {
    ...CUES, decided: { rescue: { 0: [v('^*PT_0055')] }, hostageKills: {}, elimination: { 0: [v('^PH_0014')] } },
    escort: { staged: {}, extracted: { VIP1: [v('^*PT_0051')] }, aborted: {} },
  };
  function heard(cues: RoundCues, act: (a: RoundAudio) => void): string[] {
    const p = players(), a = new RoundAudio(p);
    a.setCues(cues);
    a.roundStart('seal', false, 0);
    p.calls.length = 0;
    act(a);
    return p.calls.filter((c) => c !== 'stop' && !c.startsWith('music'));
  }

  it('the elimination\'s winner speech is the result line (lowered, the music ducked)', () => {
    expect(heard(CUES, (a) => { a.eliminated('seal', 'seal', 20); })).toEqual(['result ^PH_0014']);
    expect(heard(CUES, (a) => { a.eliminated('terrorist', 'seal', 20); })).toEqual(['result ^PH_0002']);
  });

  it('a bomb\'s result: BOMB DEFUSED (^PH_0003) and the detonation\'s ^PH_0004 are plain voices; the winner speech after them is the result line', () => {
    expect(heard(BOMB, (a) => { a.bomb('defused', 'seal', 'seal', 20); })).toEqual(['voice ^PH_0003', 'result ^PH_0014']);
    expect(heard(BOMB, (a) => { a.bomb('detonated', 'terrorist', 'terrorist', 20); })).toEqual(['voice ^PH_0004', 'result ^PH_0002']);
    expect(heard(BOMB, (a) => { a.bomb('planted', 'terrorist', 'terrorist', 20); })).toEqual(['voice ^PH_0005']);
  });

  it('BREACH: the breach lines, BOMB DEFUSED and the detonation\'s line are plain voices, on every path (the LATER 150 defuse included)', () => {
    expect(heard(BREACH, (a) => { a.bomb('defused', 'seal', 'seal', 20); })).toEqual(['voice ^*PT_0021', 'voice ^PH_0003']);
    expect(heard(BREACH, (a) => { a.bomb('detonated', 'terrorist', 'terrorist', 20); })).toEqual(['voice ^*PT_0024', 'voice ^PH_0004']);
    expect(heard(BREACH, (a) => { a.decidedBy('terroristElimination', 'seal', 20); })).toEqual(['voice ^*PT_0021']);
    expect(heard(BREACH, (a) => { a.decidedBy('timeout', 'seal', 20); a.bomb('defused', 'seal', 'seal', 21); })).toEqual(['voice ^*PT_0021', 'voice ^PH_0003']);
  });

  it('the hostage paths: the rescue\'s and the hostage kills\' winner speech is the result line; ^PH_0050 and the extraction\'s lines are plain voices', () => {
    expect(heard(RESCUE, (a) => { a.decidedBy('rescue', 'seal', 20); })).toEqual(['result ^PH_0014']);
    expect(heard(RESCUE, (a) => { a.decidedBy('hostageKills', 'seal', 20); })).toEqual(['result ^PH_0002', 'voice ^PH_0050']);
    expect(heard(ESCORT, (a) => { a.decidedBy('rescue', 'seal', 20); })).toEqual(['voice ^*PT_0055']);
    expect(heard(ESCORT, (a) => { a.escort('extracted', 'VIP1', 'seal', 20); })).toEqual(['voice ^*PT_0051']);
  });

  it('time expired: no line at all (its cue is the slot\'s music alone)', () => {
    expect(heard(CUES, (a) => { a.timeExpired(20); })).toEqual([]);
  });

  it('on the disc\'s 22 maps (the cues golden): the winner speech is ^PH_0014 and ^PH_0002, ^PH_0014 alone on MP61, MP62 and MP73', () => {
    const golden = JSON.parse(readFileSync(new URL('./golden/round-cues.json', import.meta.url), 'utf8')) as { maps: Record<string, RoundCues> };
    const maps = Object.keys(golden.maps).sort();
    expect(maps).toHaveLength(22);
    for (const m of maps) {
      const lines = [...resultLinesOf(golden.maps[m]!)].sort();
      expect(lines, m).toEqual(['MP61', 'MP62', 'MP73'].includes(m) ? ['^PH_0014'] : ['^PH_0002', '^PH_0014']);
    }
    expect([...resultLinesOf(null)]).toEqual([]);
  });
});

/** An output that keeps every stream's gains and live gains (the slot's re-read each frame: `refreshStreams`). */
class Recorder implements AudioOut {
  unlocked = false;
  get state(): string { return this.unlocked ? 'running' : 'locked'; }
  unlock(): void { this.unlocked = true; }
  setGain(): void {}
  play(_s: RenderedSound): void {}
  setReverb(_ir: ReverbImpulse | null): void {}
  rampReverb(): void {}
  loop() { return { setGains: () => {}, stop: () => {} }; }
  streams: { gains: StreamVoiceGains; live?: () => StreamVoiceGains }[] = [];
  music: { gains: StreamVoiceGains; live?: () => StreamVoiceGains }[] = [];
  musicStops = 0;
  /** H48 (the review's fix 3): the duck the output is asked for, on its own clock: [seconds, gain, release]. */
  ducks: [number, number, number][] = [];
  duckMusic(seconds: number, gain: number, release: number): void { this.ducks.push([seconds, gain, release]); }
  playStream(_s: StoredStream, gains: StreamVoiceGains, _g?: number, live?: () => StreamVoiceGains): void { this.streams.push({ gains, ...(live ? { live } : {}) }); }
  playMusic(_s: StoredStream, _h: number, gains: StreamVoiceGains, _g?: number, live?: () => StreamVoiceGains): void { this.music.push({ gains, ...(live ? { live } : {}) }); }
  stopMusic(): void { this.musicStops++; }
}

const tone = (seconds: number, rate: number, voices: number): RenderedSound => {
  const left = new Float32Array(Math.round(seconds * rate)).fill(0.25);
  return { left, right: left.slice(), sendLeft: null, sendRight: null, sampleRate: rate, voices, samples: [], peak: 0.25 };
};
const data = (streams: SoundData['streams']): SoundData => ({
  archive: 'MP2', banks: [], materials: [], params: [], weapons: [], callbacks: [], defaultMaterial: 0,
  beds: { outside: [], inside: [] }, emitters: [], reverb: { preset: null, indoor: [], outdoor: [] }, missing: [], streams,
});
const scaled = (g: StreamVoiceGains, k: number): StreamVoiceGains => ({ left: [g.left[0] * k, g.left[1] * k], right: [g.right[0] * k, g.right[1] * k] });
function closeGains(a: StreamVoiceGains, b: StreamVoiceGains): void {
  for (const [x, y] of [[a.left[0], b.left[0]], [a.left[1], b.left[1]], [a.right[0], b.right[0]], [a.right[1], b.right[1]]] as const) expect(x).toBeCloseTo(y, 9);
}

describe('H48: GameAudio plays the result line 2 dB down and ducks the slot for its length', () => {
  function rig() {
    const w = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let t = 100;
    const out = new Recorder(), audio = new GameAudio(out, () => 0.5, { now: () => t });
    audio.setData(data([
      { name: '^PH_0014', file: 'PH_0014.VAG', sound: tone(1.5, 22050, 1) },
      { name: 'MUS_MP_SEAL_WIN_RUS', file: 'WIN.VPK', sound: tone(20, 32000, 2) },
    ]));
    w.mockRestore();
    out.unlock();
    return { out, audio, at: (s: number) => { t = s; } };
  }
  const LINE = roundStreamGains(2, 1, TUNER_DEFAULTS), MUSIC = roundStreamGains(1, 2, TUNER_DEFAULTS);

  it('playResultLine: the line at its group\'s level x 10^(-2/20), live too; playStream unchanged', () => {
    const r = rig();
    expect(r.audio.playStream('^PH_0014')).toBe('played');
    expect(r.audio.playResultLine('^PH_0014')).toBe('played');
    closeGains(r.out.streams[0]!.gains, LINE);
    closeGains(r.out.streams[1]!.gains, scaled(LINE, RESULT_LINE_GAIN_OWNER));
    closeGains(r.out.streams[1]!.live!(), scaled(LINE, RESULT_LINE_GAIN_OWNER));
  });

  it('the result line asks the OUTPUT to duck the slot for the line\'s length (its own clock, the review\'s fix 3); a plain voice asks nothing', () => {
    const r = rig();
    r.audio.playStream('^PH_0014');                                    // a plain voice: no duck
    r.audio.playMusic('MUS_MP_SEAL_WIN_RUS');
    expect(r.out.ducks).toEqual([]);
    r.audio.playResultLine('^PH_0014');                                // 1.5 s
    expect(r.out.ducks).toEqual([[1.5, RESULT_MUSIC_DUCK_GAIN_OWNER, RESULT_MUSIC_DUCK_RELEASE_S_OWNER]]);
  });

  it('an output without playStream (the float fallback) still plays the result line 2 dB down, as play\'s after-render gain', () => {
    const r = rig();
    const played: (number | undefined)[] = [];
    (r.out as unknown as { playStream?: unknown }).playStream = undefined;
    r.out.play = (_s: RenderedSound, _g?: number, gain?: number): void => { played.push(gain); };
    r.audio.playStream('^PH_0014');
    r.audio.playResultLine('^PH_0014');
    expect(played[0]).toBeUndefined();                                 // a plain voice: no gain of its own
    expect(played[1]).toBeCloseTo(RESULT_LINE_GAIN_OWNER, 9);
  });

  it('the music\'s own gains are never ducked by a frame (a stalled frame cannot hold the duck): the slot\'s live gains stay its level', () => {
    const r = rig();
    r.audio.playMusic('MUS_MP_SEAL_WIN_RUS');
    r.audio.playResultLine('^PH_0014');
    closeGains(r.out.music[0]!.gains, MUSIC);
    closeGains(r.out.music[0]!.live!(), MUSIC);
    r.audio.playMusic('MUS_MP_SEAL_WIN_RUS');                          // a cue started under the line
    closeGains(r.out.music[1]!.gains, MUSIC);
  });
  it('RoundAudioHost binds the result line to playResultLine', () => {
    const r = rig();
    const calls: string[] = [];
    const audio = {
      playMusic: (n: string): StreamPlay => { calls.push(`music ${n}`); return 'played'; },
      playStream: (n: string): StreamPlay => { calls.push(`voice ${n}`); return 'played'; },
      playResultLine: (n: string): StreamPlay => { calls.push(`result ${n}`); return 'played'; },
      stopMusic: () => {}, roundCues: () => CUES,
    };
    let now = 0;
    const host = new RoundAudioHost(audio as unknown as GameAudio, () => now);
    host.roundStart('seal', false);
    now = 20;
    host.eliminated('seal', 'seal');
    expect(calls).toEqual(['result ^PH_0014', 'music MUS_MP_SEAL_WIN_RUS']);
    void r;
  });
});

describe('H48 (the review\'s fix 3): WebAudioOut ducks the slot on the AUDIO clock', () => {
  /** A context whose gains record their automation, at a fixed `currentTime` the test moves. */
  function ctx() {
    const gains: { node: string; events: [string, number, number][] }[] = [];
    const connects: [string, string][] = [];
    let made = 0;
    class Ctx {
      state = 'running'; sampleRate = 48000; currentTime = 7; destination = { name: 'dest' };
      createGain() {
        const node = { name: `gain${made++}`, gain: null as unknown, connect: (to: { name?: string }) => { connects.push([node.name, to?.name ?? '?']); }, disconnect() {} };
        const rec = { node: node.name, events: [] as [string, number, number][] };
        gains.push(rec);
        node.gain = {
          value: 1, setTargetAtTime() {},
          cancelScheduledValues: (t: number) => { rec.events.push(['cancel', t, 0]); },
          setValueAtTime: (v: number, t: number) => { rec.events.push(['set', v, t]); },
          linearRampToValueAtTime: (v: number, t: number) => { rec.events.push(['ramp', v, t]); },
          setValueCurveAtTime() {},
        };
        return node;
      }
      createChannelSplitter() { return { name: 'split', connect() {}, disconnect() {} }; }
      createChannelMerger() { return { name: `merge${made++}`, connect: (to: { name?: string }) => { connects.push([`merge`, to?.name ?? '?']); }, disconnect() {} }; }
      createBuffer(count: number, length: number, sampleRate: number) {
        const channels = Array.from({ length: count }, () => new Float32Array(length));
        return { numberOfChannels: count, length, sampleRate, getChannelData: (i: number) => channels[i], copyToChannel() {} };
      }
      createBufferSource() { return { buffer: null, onended: null, connect() {}, disconnect() {}, start() {}, stop() {} }; }
    }
    return { Ctx, gains, connects };
  }
  const sound = (): StoredStream => {
    const left = new Int16Array(4800);
    return { storage: 'pcm16', left, right: left, sendLeft: null, sendRight: null, sampleRate: 48000, voices: 2, samples: [], peak: 1 } as StoredStream;
  };
  const GAINS = { left: [0.2, 0.3], right: [0.4, 0.5] } as StreamVoiceGains;

  it('the slot plays through its group\'s duck node, which holds 0.25 to the line\'s end and ramps to 1 over 50 ms -- scheduled, no frame needed', () => {
    const c = ctx();
    const g = globalThis as unknown as { AudioContext?: unknown }, was = g.AudioContext;
    g.AudioContext = c.Ctx;
    try {
      const out = new WebAudioOut(); out.prepare();
      out.playMusic(sound(), 0, GAINS, 1);
      out.duckMusic(1.5, RESULT_MUSIC_DUCK_GAIN_OWNER, RESULT_MUSIC_DUCK_RELEASE_S_OWNER);
      const ducked = c.gains.filter((r) => r.events.some((e) => e[0] === 'set' && e[1] === RESULT_MUSIC_DUCK_GAIN_OWNER));
      expect(ducked).toHaveLength(1);
      expect(ducked[0]!.events).toEqual([['cancel', 7, 0], ['set', 0.25, 7], ['set', 0.25, 8.5], ['ramp', 1, 8.55]]);
      expect(c.connects.some(([from, to]) => from === 'merge' && to === ducked[0]!.node)).toBe(true);   // the slot's streams go through it
      out.stopMusic();                                                  // a new round, a map: the duck ends with the slot
      expect(ducked[0]!.events.slice(-2)).toEqual([['cancel', 7, 0], ['set', 1, 7]]);
    } finally { g.AudioContext = was; }
  });

  it('a slot cue whose group\'s duck node is first made under the line is ducked for what is left of it', () => {
    const c = ctx();
    const g = globalThis as unknown as { AudioContext?: unknown }, was = g.AudioContext;
    g.AudioContext = c.Ctx;
    try {
      const out = new WebAudioOut(); out.prepare();
      out.duckMusic(1.5, RESULT_MUSIC_DUCK_GAIN_OWNER, RESULT_MUSIC_DUCK_RELEASE_S_OWNER);   // no slot yet
      out.playMusic(sound(), 0, GAINS, 1);
      const ducked = c.gains.filter((r) => r.events.some((e) => e[0] === 'set' && e[1] === RESULT_MUSIC_DUCK_GAIN_OWNER));
      expect(ducked).toHaveLength(1);
      expect(ducked[0]!.events).toEqual([['cancel', 7, 0], ['set', 0.25, 7], ['set', 0.25, 8.5], ['ramp', 1, 8.55]]);
    } finally { g.AudioContext = was; }
  });
});
