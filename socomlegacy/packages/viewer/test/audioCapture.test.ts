import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameAudio, WebAudioOut, type AudioOut } from '../src/audio';
afterEach(() => vi.unstubAllGlobals());
function output() {
  const tracks = [{ stop: vi.fn() }], tap = { stream: { getTracks: () => tracks } }, gains: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = [];
  class Context {
    state = 'running'; destination = { channelCount: 2 }; sampleRate = 48000;
    resume = vi.fn(async () => {});
    createGain() { const n = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }; gains.push(n); return n; }
    createMediaStreamDestination = vi.fn(() => tap);
    addEventListener() {}
  }
  vi.stubGlobal('AudioContext', Context); const out = new WebAudioOut(); out.prepare();
  return { out, ctx: out.context() as unknown as Context, master: gains[0]!, tap, tracks };
}
describe('REPLAY-CLIPS: game output tap ownership', () => {
  it('adds an audio-only tap without replacing the speaker route; disposal disconnects only that tap once', async () => {
    const { out, ctx, master, tap, tracks } = output();
    const capture = await out.capture();
    expect(master.connect.mock.calls).toEqual([[ctx.destination], [tap]]);
    expect(capture.stream).toBe(tap.stream); expect(ctx.resume).toHaveBeenCalledOnce();
    capture.dispose(); capture.dispose();
    expect(master.disconnect.mock.calls).toEqual([[tap]]); expect(tracks[0]!.stop).toHaveBeenCalledOnce();
  });
  it('does not create a tap when audio resume fails', async () => {
    const { out, ctx } = output(); ctx.resume.mockRejectedValue(new Error('audio refused'));
    await expect(out.capture()).rejects.toThrow('audio refused'); expect(ctx.createMediaStreamDestination).not.toHaveBeenCalled();
  });
  it('does not report a suspended output as an export source', async () => {
    const { out, ctx } = output(); ctx.state = 'suspended';
    await expect(out.capture()).rejects.toThrow('Enable game audio'); expect(ctx.createMediaStreamDestination).not.toHaveBeenCalled();
  });
  it('GameAudio forwards only an output-owned capture and refuses outputs with no capture support', async () => {
    const capture = vi.fn(async () => ({ stream: {} as MediaStream, dispose() {} }));
    await new GameAudio({ capture, setGain() {} } as unknown as AudioOut).capture(); expect(capture).toHaveBeenCalledOnce();
    await expect(new GameAudio({ setGain() {} } as unknown as AudioOut).capture()).rejects.toThrow('unavailable');
  });
});
