// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { headsetGain, VOICE_PLAYBACK_GAIN_OWNER, VoicePlayback, type VoiceAudioContext } from '../src/voice/voicePlayback';

/**
 * B024: other players' voices too quiet next to the game's sound (research 226 §3, "The listener's levelling"). The real
 * `VoicePlayback` over a fake WebAudio context that keeps each scheduled buffer. "Heard" is a buffer's sample times the
 * gain node's value: what the voice puts on the output. No browser and no listening: the level by ear is H137's.
 */

const RATE = 8000, FRAME = 640, FRAME_S = FRAME / RATE;

class FakeContext {
  currentTime = 0; state = 'running'; readonly destination = {};
  readonly gains: { gain: { value: number }; connect(): void; disconnect(): void }[] = [];
  readonly played: Float32Array[] = [];
  createGain() { const g = { gain: { value: 1 }, connect: () => undefined, disconnect: () => undefined }; this.gains.push(g); return g; }
  createBuffer(_c: number, length: number) { const d = new Float32Array(length); return { getChannelData: () => d }; }
  createBufferSource() {
    const s = { buffer: null as { getChannelData(c: number): Float32Array } | null, connect: () => undefined, disconnect: () => undefined, start: () => { this.played.push(s.buffer!.getChannelData(0)); } };
    return s;
  }
  async close(): Promise<void> {}
}

/** Frame `k` of a continuous 440 Hz tone. */
const tone = (amplitude: number, k: number): Float32Array =>
  Float32Array.from({ length: FRAME }, (_, i) => amplitude * Math.sin((2 * Math.PI * 440 * (k * FRAME + i)) / RATE));
const rms = (b: ArrayLike<number>): number => Math.sqrt(Array.from(b).reduce((s, x) => s + x * x, 0) / b.length);
const peak = (b: ArrayLike<number>): number => Array.from(b).reduce((m, x) => Math.max(m, Math.abs(x)), 0);

function rig(headset = 0.75) {
  const ctx = new FakeContext();
  const h = { value: headset };
  const pb = new VoicePlayback(() => ctx as unknown as VoiceAudioContext, () => h.value);
  let k = 0;
  /** `n` frames of `speaker` at `amplitude`, 80 ms apart; the heard samples of each. */
  const talk = (speaker: number, amplitude: number, n: number): { fed: Float32Array; heard: Float32Array }[] => Array.from({ length: n }, () => {
    const fed = tone(amplitude, k);
    expect(pb.play(speaker, k, fed)).toBe(true);
    k++;
    ctx.currentTime += FRAME_S;
    return { fed, heard: ctx.played.at(-1)!.map((x) => x * ctx.gains[0]!.gain.value) };
  });
  return { ctx, pb, h, talk };
}
const NODE = headsetGain(0.75) * VOICE_PLAYBACK_GAIN_OWNER;

describe('B024: a quiet talker is brought up, a loud one held under full scale', () => {
  it('1. a quiet talker (RMS 0.028) is heard at RMS 0.18 or more within two seconds at the default HEADSET VOLUME', () => {
    const r = rig();
    expect(rms(r.talk(7, 0.04, 25).at(-1)!.heard)).toBeGreaterThanOrEqual(0.18);
  });

  for (const headset of [0.75, 1]) {
    it(`2. a loud talker (peak 0.9) never passes 0.95 of full scale at HEADSET VOLUME ${headset}, and is still loud`, () => {
      const frames = rig(headset).talk(7, 0.9, 5);
      for (const f of frames) expect(peak(f.heard)).toBeLessThanOrEqual(0.95 + 1e-6);
      expect(rms(frames.at(-1)!.heard)).toBeGreaterThan(0.6);
    });
  }

  it('3. a talker already at the target (RMS 0.1) plays as he came', () => {
    for (const { fed, heard } of rig().talk(7, 0.1 * Math.SQRT2, 25)) {
      for (let i = 0; i < FRAME; i++) expect(Math.abs(heard[i]! - fed[i]! * NODE)).toBeLessThanOrEqual(0.01 * NODE * 0.1414);
    }
  });

  it('4. room noise (RMS 0.001) is not raised, alone or after a quiet talker has been', () => {
    const alone = rig().talk(7, 0.001 * Math.SQRT2, 25).at(-1)!;
    expect(rms(alone.heard) / rms(alone.fed)).toBeCloseTo(NODE, 3);
    const r = rig();
    const talked = r.talk(7, 0.06, 5).at(-1)!, noise = r.talk(7, 0.001 * Math.SQRT2, 25).at(-1)!;
    expect(rms(noise.heard) / rms(noise.fed)).toBeLessThanOrEqual(1.05 * peak(talked.heard) / peak(talked.fed));
  });

  /** What the levelling did to a frame: heard over fed, the gain node's own share taken out. */
  const lift = (f: { fed: Float32Array; heard: Float32Array }): number => rms(f.heard) / rms(f.fed) / NODE;
  for (const noise of [0.0035, 0.005, 0.01]) {
    it(`4b. a talker who needs no help: his pause's noise (RMS ${noise}) is not raised, before his first word or for two seconds after one`, () => {
      const r = rig();
      for (const f of r.talk(7, noise * Math.SQRT2, 12)) expect(Math.abs(lift(f) - 1)).toBeLessThan(0.03);
      const spoke = lift(r.talk(7, 0.1 * Math.SQRT2, 13).at(-1)!);
      for (const f of r.talk(7, noise * Math.SQRT2, 25)) expect(Math.abs(lift(f) / spoke - 1)).toBeLessThan(0.03);
      expect(Math.abs(lift(r.talk(7, 0.1 * Math.SQRT2, 1)[0]!) / spoke - 1)).toBeLessThan(0.03);
    });
  }

  it("4c. a quiet talker's pause keeps his own boost, no more", () => {
    const r = rig();
    const spoke = lift(r.talk(7, 0.05 * Math.SQRT2, 25).at(-1)!);
    expect(spoke).toBeCloseTo(2, 1);
    for (const f of r.talk(7, 0.005 * Math.SQRT2, 25)) expect(Math.abs(lift(f) / spoke - 1)).toBeLessThan(0.03);
  });

  it('4d. a talker far under the target (RMS 0.01) is still raised the whole x 4, within six seconds of his talk; a quiet one is back up two seconds after a shout', () => {
    expect(lift(rig().talk(7, 0.01 * Math.SQRT2, 75).at(-1)!)).toBeCloseTo(4, 2);
    const r = rig();
    r.talk(7, 0.04, 25); r.talk(7, 0.9, 5);
    expect(rms(r.talk(7, 0.04, 25).at(-1)!.heard)).toBeGreaterThanOrEqual(0.18);
  });

  it("5. the level is each speaker's own: 8 is not raised by 7's, and 7's is kept over a new talk (restart)", () => {
    const r = rig();
    r.talk(7, 0.04, 25);
    r.pb.restart();
    const other = r.talk(8, 0.1 * Math.SQRT2, 1)[0]!;
    expect(rms(other.heard)).toBeCloseTo(0.1 * NODE, 3);
    r.pb.restart();
    expect(rms(r.talk(7, 0.04, 1)[0]!.heard)).toBeGreaterThanOrEqual(0.18);
  });

  it('6. a quiet talker who shouts never passes 0.95', () => {
    const r = rig();
    r.talk(7, 0.04, 25);
    for (const f of r.talk(7, 0.9, 5)) expect(peak(f.heard)).toBeLessThanOrEqual(0.95 + 1e-6);
  });

  it('6b. the gain moves smoothly over each frame and across the joins: rising, falling and limiting', () => {
    const r = rig();
    const frames = [...r.talk(7, 0.04, 10), ...r.talk(7, 0.1, 3), ...r.talk(7, 0.6, 3), ...r.talk(7, 0.04, 3)];
    const gains = frames.flatMap(({ fed, heard }) => Array.from(fed, (x, i) => Math.abs(x) > 0.02 && Math.abs(heard[i]!) < 0.949 ? heard[i]! / x : null));
    let last: { i: number; g: number } | null = null, worst = 0;
    gains.forEach((g, i) => {
      if (g === null) return;
      if (last && i - last.i <= 4) worst = Math.max(worst, Math.abs(g - last.g) / last.g / (i - last.i));
      last = { i, g };
    });
    expect(worst).toBeGreaterThan(0);
    expect(worst).toBeLessThan(0.08);                                    // a few ms to move, never one sample's jump
  });

  it('7. HEADSET VOLUME 0 is silence, with no NaN or infinity left behind for the slider coming back', () => {
    const r = rig(0);
    for (const f of r.talk(7, 0.9, 3)) expect(peak(f.heard)).toBe(0);
    r.h.value = 0.75; r.pb.frame();
    const back = r.talk(7, 0.9, 3).at(-1)!;
    expect(back.heard.every(Number.isFinite)).toBe(true);
    expect(peak(back.heard)).toBeGreaterThan(0.5);
    expect(peak(back.heard)).toBeLessThanOrEqual(0.95 + 1e-6);
  });

  it("8. the gain node stays HEADSET VOLUME times the owner's 2.7 (OT.R44), the one node; the frame handed in is not written to, and toneLevel reads it as it came", () => {
    const r = rig();
    const { fed } = r.talk(7, 0.04, 25).at(-1)!;
    expect(r.ctx.gains).toHaveLength(1);
    expect(r.ctx.gains[0]!.gain.value).toBeCloseTo(NODE, 12);
    expect(fed).toEqual(tone(0.04, 24));
    expect(r.pb.toneLevel()).toBeCloseTo(0.04 / Math.SQRT2, 4);
  });

  it("9. a dropped frame moves nobody's level", () => {
    const r = rig();
    r.talk(7, 0.04, 25);
    for (let i = 0; i < 20; i++) expect(r.pb.play(7, 0, tone(0.9, i))).toBe(false);   // late: its slot is long past
    expect(rms(r.talk(7, 0.04, 1)[0]!.heard)).toBeGreaterThanOrEqual(0.18);
  });
});
