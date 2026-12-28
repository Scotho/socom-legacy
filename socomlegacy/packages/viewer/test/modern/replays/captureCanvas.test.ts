// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLIP_GROW_DRAWS_ADAPTATION, CLIP_GROW_MAX_ADAPTATION, canvasReplayCapture, clipFrameSize, clipGrowFactor, type ReplayCapture } from '../../../src/modern/replays/clipExport';
import { captureFrames } from '../../../src/modern/replays/captureFrames';

function fixture() {
  const videoTrack = { kind: 'video', stop: vi.fn() }, audioTrack = { kind: 'audio', stop: vi.fn() };
  class Stream {
    constructor(private tracks: typeof videoTrack[]) {}
    getTracks() { return this.tracks; }
    getVideoTracks() { return this.tracks.filter(t => t.kind === 'video'); }
    getAudioTracks() { return this.tracks.filter(t => t.kind === 'audio'); }
  }
  vi.stubGlobal('MediaStream', Stream);
  const context = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() };
  const output = { width: 0, height: 0, getContext: vi.fn(() => context), captureStream: vi.fn(() => new Stream([videoTrack])) };
  const canvas = { width: 640, height: 360, ownerDocument: { createElement: vi.fn(() => output) }, captureStream: vi.fn(() => new Stream([videoTrack])) };
  const audio = { stream: new Stream([audioTrack]), dispose: vi.fn(() => audioTrack.stop()) } as unknown as ReplayCapture;
  return { canvas: canvas as unknown as HTMLCanvasElement, output, context, videoTrack, audioTrack, audio, frames: captureFrames() };
}
afterEach(() => vi.unstubAllGlobals());
describe('REPLAY-CLIPS: a stable encoder surface across adaptive game resolution', () => {
  it('captures only an owned fixed-size canvas and copies synchronously after each actual draw', async () => {
    const f = fixture();
    const source = await canvasReplayCapture(f.canvas, async () => f.audio, f.frames);
    expect(f.canvas.captureStream).not.toHaveBeenCalled();
    expect(f.output.captureStream).toHaveBeenCalledOnce(); expect([f.output.width, f.output.height]).toEqual([640, 360]);
    expect(f.context.drawImage).not.toHaveBeenCalled();
    const drawn = source.frame!(new AbortController().signal);
    f.frames.drawn(); expect(f.context.drawImage).toHaveBeenLastCalledWith(f.canvas, 0, 0, 640, 360);
    await drawn;
    f.canvas.width = 320; f.canvas.height = 320; f.frames.drawn();
    expect([f.output.width, f.output.height]).toEqual([640, 360]);
    expect(f.context.fillRect).toHaveBeenLastCalledWith(0, 0, 640, 360);
    expect(f.context.drawImage).toHaveBeenLastCalledWith(f.canvas, 140, 0, 360, 360);
    source.dispose(); source.dispose(); f.context.drawImage.mockClear(); f.frames.drawn();
    expect(f.context.drawImage).not.toHaveBeenCalled(); expect(f.videoTrack.stop).toHaveBeenCalledOnce(); expect(f.audio.dispose).toHaveBeenCalledOnce();
  });
  it('reports copy failure without throwing through the game render loop', async () => {
    const f = fixture(); const source = await canvasReplayCapture(f.canvas, async () => f.audio, f.frames);
    f.context.drawImage.mockImplementation(() => { throw new Error('copy refused'); });
    const drawn = source.frame!(new AbortController().signal);
    expect(() => f.frames.drawn()).not.toThrow();
    await expect(drawn).rejects.toThrow('copy refused'); expect(() => source.check!()).toThrow('copy refused');
    source.dispose(); expect(f.audio.dispose).toHaveBeenCalledOnce();
  });
  it('releases an acquired audio tap if creating the output capture fails', async () => {
    const f = fixture(); f.output.captureStream.mockImplementation(() => { throw new Error('capture refused'); });
    await expect(canvasReplayCapture(f.canvas, async () => f.audio, f.frames)).rejects.toThrow('capture refused');
    f.frames.drawn(); expect(f.context.drawImage).not.toHaveBeenCalled(); expect(f.audio.dispose).toHaveBeenCalledOnce();
  });
});
/*
 * REPLAY-CLIPS size (asked 2026-12-13: "it renders it at the resolution being displayed, so we may want to have a dropdown
 * for resolution"; a browser adaptation, product track). A height asked fixes the encoder's surface at that height; a
 * picture drawn smaller is asked to be drawn larger while the export lasts (`grow`), not scaled up.
 */
describe('REPLAY-CLIPS: a clip asked at a size', () => {
  it('the frame is the picture\'s own pixels, or the asked height at the picture\'s shape, each side even', () => {
    expect(clipFrameSize(1293, 727)).toEqual({ width: 1293, height: 727 });            // nothing asked: as drawn (the landed behaviour)
    expect(clipFrameSize(1293, 727, 0)).toEqual({ width: 1293, height: 727 });
    expect(clipFrameSize(640, 360, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(clipFrameSize(1293, 727, 1080)).toEqual({ width: 1920, height: 1080 });     // the 16:9 box's own rounding: 16:9 exactly
    expect(clipFrameSize(275, 155, 1080)).toEqual({ width: 1920, height: 1080 });      // a small picture's rounding is wider at the clip's size
    expect(clipFrameSize(195, 109, 1440)).toEqual({ width: 2560, height: 1440 });
    expect(clipFrameSize(1293, 727, 720)).toEqual({ width: 1280, height: 720 });
    expect(clipFrameSize(2560, 1440, 1440)).toEqual({ width: 2560, height: 1440 });
    expect(clipFrameSize(640, 480, 720)).toEqual({ width: 960, height: 720 });         // another shape keeps its own
    expect(clipFrameSize(1000, 333, 721)).toEqual({ width: 2166, height: 722 });       // even sides
    expect(clipFrameSize(0, 0, 1080)).toEqual({ width: 0, height: 0 });                // no picture: no frame
  });
  it('fixes the surface at the asked height and fits the picture into it', async () => {
    const f = fixture(); Object.assign(f.canvas, { width: 2560, height: 1440 });
    const source = await canvasReplayCapture(f.canvas, async () => f.audio, f.frames, { height: 720 });
    expect([f.output.width, f.output.height]).toEqual([1280, 720]); expect(source.size).toEqual({ width: 1280, height: 720 });
    f.frames.drawn(); expect(f.context.drawImage).toHaveBeenLastCalledWith(f.canvas, 0, 0, 1280, 720);
    source.dispose();
  });
  it('says its frame with nothing asked too', async () => {
    const f = fixture(); const source = await canvasReplayCapture(f.canvas, async () => f.audio, f.frames);
    expect(source.size).toEqual({ width: 640, height: 360 }); source.dispose();
  });
  it('asks a picture drawn smaller to be drawn larger, waits for it, and lets it go at the end', async () => {
    const f = fixture(), shrink = vi.fn();
    const grow = vi.fn((_factor: number) => shrink);
    const pending = canvasReplayCapture(f.canvas, async () => f.audio, f.frames, { height: 1080, grow });   // the picture is 640 x 360
    await vi.waitFor(() => expect(grow).toHaveBeenCalledOnce());
    expect(grow).toHaveBeenCalledWith(3); expect([f.output.width, f.output.height]).toEqual([1920, 1080]);
    let settled = false; void pending.then(() => { settled = true; });
    f.frames.drawn(); await Promise.resolve(); await Promise.resolve(); expect(settled).toBe(false);   // not yet that large
    Object.assign(f.canvas, { width: 1920, height: 1080 }); f.frames.drawn();
    const source = await pending;
    expect(shrink).not.toHaveBeenCalled();
    source.dispose(); source.dispose(); expect(shrink).toHaveBeenCalledOnce();
  });
  it('asks no more than the most, and goes on after a few draws with a picture that does not grow', async () => {
    const f = fixture(); Object.assign(f.canvas, { width: 160, height: 90 });
    const grow = vi.fn((_factor: number) => () => {});
    const pending = canvasReplayCapture(f.canvas, async () => f.audio, f.frames, { height: 1440, grow });
    await vi.waitFor(() => expect(grow).toHaveBeenCalledWith(CLIP_GROW_MAX_ADAPTATION));
    for (let i = 0; i < CLIP_GROW_DRAWS_ADAPTATION; i++) { f.frames.drawn(); await Promise.resolve(); await Promise.resolve(); }
    const source = await pending;                             // scaled up, rather than refused
    expect([f.output.width, f.output.height]).toEqual([2560, 1440]); source.dispose();
  });
  it('grows a picture by the height it is laid out at, not by the pixels a page saving frames has let fall', async () => {
    expect(clipGrowFactor(1080, 360, 360)).toBe(3);
    expect(clipGrowFactor(1080, 443, 133)).toBeCloseTo(1080 / 443, 6);   // seen in the viewer: 133 pixels drawn in a 443-tall box, not 8 times
    expect(clipGrowFactor(1080, 1200, 400)).toBe(1);                     // laid out that tall already: its pixels are the page's to give
    expect(clipGrowFactor(1080, 500, 1080)).toBe(1);                     // draws that many pixels already
    expect(clipGrowFactor(1440, 100, 100)).toBe(CLIP_GROW_MAX_ADAPTATION);
    expect(clipGrowFactor(1080, 0, 360)).toBe(3);                        // no layout to read: the pixels drawn
    expect(clipGrowFactor(0, 360, 360)).toBe(1); expect(clipGrowFactor(1080, 0, 0)).toBe(1);
    const f = fixture(); Object.assign(f.canvas, { width: 236, height: 133 });
    Object.defineProperty(f.canvas, 'clientHeight', { configurable: true, get: () => 443 });
    const grow = vi.fn((_factor: number) => () => {});
    const pending = canvasReplayCapture(f.canvas, async () => f.audio, f.frames, { height: 1080, grow });
    await vi.waitFor(() => expect(grow).toHaveBeenCalledOnce());
    expect(grow.mock.calls[0]![0]).toBeCloseTo(1080 / 443, 6);
    Object.assign(f.canvas, { width: 1920, height: 1080 }); f.frames.drawn();
    (await pending).dispose();
  });
  it('asks nothing of a picture already that large, or with nobody to ask', async () => {
    const f = fixture(); Object.assign(f.canvas, { width: 2560, height: 1440 });
    const grow = vi.fn((_factor: number) => () => {});
    (await canvasReplayCapture(f.canvas, async () => f.audio, f.frames, { height: 1080, grow })).dispose();
    expect(grow).not.toHaveBeenCalled();
    const small = fixture();
    const source = await canvasReplayCapture(small.canvas, async () => small.audio, small.frames, { height: 1080 });
    expect([small.output.width, small.output.height]).toEqual([1920, 1080]); source.dispose();
  });
  it('lets the picture go if the capture fails after it was asked to grow', async () => {
    const f = fixture(), shrink = vi.fn();
    const pending = canvasReplayCapture(f.canvas, async () => f.audio, f.frames, { height: 1080, grow: () => shrink });
    await vi.waitFor(() => expect(f.output.captureStream).toHaveBeenCalled());
    Object.assign(f.canvas, { width: 1920, height: 1080 }); f.frames.drawn();
    (await pending).dispose(); expect(shrink).toHaveBeenCalledOnce();
  });
});
