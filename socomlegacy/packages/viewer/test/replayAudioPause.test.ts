import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { GameAudio, type AudioOut } from '../src/audio';
import { ReplayClock } from '../src/replay/clock';
import { replayAudioPaused } from '../src/replay/audioPause';

describe('REPLAY-CLIPS: paused replay output is silent without changing audio preferences', () => {
  it('gates its own master while retaining the latest volume and mute choices', () => {
    const out = { setGain: vi.fn() }, audio = new GameAudio(out as unknown as AudioOut);
    const base = out.setGain.mock.calls[0]![0] as number;
    audio.setVolume(.6); expect(out.setGain).toHaveBeenLastCalledWith(base * .6);
    audio.setPlaybackPaused(true); expect(out.setGain).toHaveBeenLastCalledWith(0);
    expect(audio.muted()).toBe(false); expect(audio.volume()).toBe(.6);
    audio.setVolume(.2); expect(out.setGain).toHaveBeenLastCalledWith(0);
    audio.setMuted(true); audio.setPlaybackPaused(false); expect(out.setGain).toHaveBeenLastCalledWith(0);
    expect(audio.muted()).toBe(true); expect(audio.volume()).toBe(.2);
    audio.setMuted(false); expect(out.setGain).toHaveBeenLastCalledWith(base * .2);
  });
  it('does not restart a gain ramp every frame or disturb another output or a capture route', async () => {
    const stream = {} as MediaStream, dispose = vi.fn(), capture = vi.fn(async () => ({ stream, dispose }));
    const out = { setGain: vi.fn(), capture }, other = { setGain: vi.fn() };
    const audio = new GameAudio(out as unknown as AudioOut); new GameAudio(other as unknown as AudioOut);
    const tap = await audio.capture(); out.setGain.mockClear(); other.setGain.mockClear();
    for (let i = 0; i < 60; i++) audio.setPlaybackPaused(true);
    expect(out.setGain.mock.calls).toEqual([[0]]); expect(other.setGain).not.toHaveBeenCalled();
    expect(tap.stream).toBe(stream); expect(dispose).not.toHaveBeenCalled(); expect(capture).toHaveBeenCalledOnce();
    audio.setPlaybackPaused(false); expect(out.setGain.mock.calls.at(-1)![0]).toBeGreaterThan(0);
  });
});

describe('REPLAY-CLIPS: only active replay playback may sound', () => {
  const client = () => ({ state: 'open', playing: () => true, held: () => false, serverTick: () => 30, span: () => ({ start: 0, end: 300 }) });
  it('follows a real clock across play, pause, resumed play, the clamped end and rewind', () => {
    let now = 0;
    const clock = new ReplayClock({ start: 0, end: 300, tickHz: 30, snaps: [0, 150, 300], now: () => now });
    const c = { ...client(), playing: () => clock.playing, serverTick: () => clock.tick() };
    expect(replayAudioPaused(true, c, false)).toBe(true);
    clock.play(); now = 1000; expect(replayAudioPaused(true, c, false)).toBe(false);
    clock.pause(); expect(replayAudioPaused(true, c, false)).toBe(true);
    clock.play(); expect(replayAudioPaused(true, c, false)).toBe(false);
    now = 20000; expect(clock.playing).toBe(true); expect(replayAudioPaused(true, c, false)).toBe(true);
    clock.seek(150); expect(replayAudioPaused(true, c, false)).toBe(false);
  });
  it('silences loading, held, closed, refused, missing and unusable replay clocks', () => {
    expect(replayAudioPaused(true, null, false)).toBe(true);
    for (const state of ['connecting', 'closed', 'refused']) expect(replayAudioPaused(true, { ...client(), state }, false)).toBe(true);
    expect(replayAudioPaused(true, client(), true)).toBe(true);
    expect(replayAudioPaused(true, { ...client(), held: () => true }, false)).toBe(true);
    expect(replayAudioPaused(true, { state: 'open' }, false)).toBe(true);
    expect(replayAudioPaused(true, { ...client(), serverTick: () => NaN }, false)).toBe(true);
    expect(replayAudioPaused(true, { ...client(), span: () => ({ start: 0, end: 0 }) }, false)).toBe(true);
  });
  it('never gates live game audio, including a held or closed live page', () => {
    const playing = vi.fn(() => { throw new Error('A live client has no replay clock'); });
    expect(replayAudioPaused(false, { state: 'closed', playing }, true)).toBe(false);
    expect(replayAudioPaused(false, null, true)).toBe(false); expect(playing).not.toHaveBeenCalled();
  });
  it('wires the gate before frame holds and before completed-draw capture acknowledgement', () => {
    const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    const begin = source.indexOf('const frame = (): void => {'), end = source.indexOf('replayCaptureFrames.drawn()', begin);
    const frame = source.slice(begin, end);
    expect(frame.indexOf('syncReplayAudio()')).toBeGreaterThan(0);
    expect(frame.indexOf('syncReplayAudio()')).toBeLessThan(frame.indexOf('if (ephPause.held())'));
    expect(frame.lastIndexOf('syncReplayAudio()')).toBeGreaterThan(frame.indexOf('if (loadingJoin.blocked)'));
    expect(source).toContain("if (REPLAY_WORLD || netUrl === 'replay:') audio.setPlaybackPaused(true)");
  });
});
