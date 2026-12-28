/** REPLAY-CLIPS: a local browser export, without a screen picker, server upload or microphone. */
import type { TransportClient } from './transport';
import { beginReplayRange, watchedRosterTick } from './opening';
import type { CaptureFrames } from './captureFrames';
import { mergeClipRanges, validateClipRange, type ClipRange } from './clipHighlights';

/**
 * What an export asks of its picture (REPLAY-CLIPS size; a browser adaptation). `height`: the video's height in pixels;
 * absent or 0, the picture as it is drawn now. `grow`: the picture's owner can draw it larger -- by `factor`, until the
 * release it returns is called -- so a clip asked taller than the picture is drawn that tall, not scaled up.
 */
export interface ReplayCaptureAsk { height?: number; grow?(factor: number): () => void }
export interface ReplayCapture {
  stream: MediaStream; dispose(): void; frame?(signal: AbortSignal): Promise<void>; valid?(): boolean; check?(): void;
  /** The video's frame, where the capture fixes one. */
  size?: { width: number; height: number };
}
export interface ReplayCaptureFactory {
  (ask?: ReplayCaptureAsk): Promise<ReplayCapture>;
  /** Pause the link's automatic camera through every attempt. Release after restoring the watch range. */
  suspendLink?(): (() => void) | undefined;
  /** Remember the watched body before the first seek, until the saved playhead has been restored. */
  pinSubject?(tick: number, range: ClipRange): { check(): void; restore(): void } | undefined;
}
/** Adaptation: the heights a clip is offered at; 0 is the picture as it is drawn (the landed behaviour). */
export const CLIP_HEIGHTS_ADAPTATION = [0, 720, 1080, 1440] as const;
export type ClipHeight = typeof CLIP_HEIGHTS_ADAPTATION[number];
/** Adaptation: draws given to a picture asked to grow before its clip starts, so the clip does not open scaled up. */
export const CLIP_GROW_DRAWS_ADAPTATION = 30;
/** Adaptation: the most a picture is asked to grow (a phone's small picture recorded at the tallest size). */
export const CLIP_GROW_MAX_ADAPTATION = 8;
/**
 * How much larger a picture is asked to be drawn for a clip of `asked` height: the clip's height over the height the
 * picture is laid out at (`shown`, CSS pixels), so the page is given a window as tall as the clip and no taller -- not over
 * the pixels it draws now, which a page trading pixels for frames (`matchViewport` `AdaptiveRatio`) has let fall and
 * would be asked to make up with a window several times the clip (seen in the viewer: a 1080 clip asked 3154 x 1774 of
 * the page). 1: nothing to ask -- it is laid out that tall already, or draws that many pixels. Pure.
 */
export function clipGrowFactor(asked: number, shown: number, drawn: number): number {
  if (!(asked > 0) || drawn >= asked) return 1;
  const tall = shown > 0 ? shown : drawn;
  return tall > 0 && tall < asked ? Math.min(CLIP_GROW_MAX_ADAPTATION, asked / tall) : 1;
}
/**
 * A clip's frame: the picture's own pixels, or -- a height asked -- that height at the picture's shape, each side even
 * (what the encoders ask). A picture within three of its own pixels of 16:9 is 16:9 exactly (1280x720, 1920x1080,
 * 2560x1440): the viewer's 16:9 box rounds each side of a small picture, and at the clip's size that rounding is wider
 * (a 275 x 155 picture asked at 1080 came to 1916 wide in the viewer). Pure.
 */
export function clipFrameSize(width: number, height: number, asked = 0): { width: number; height: number } {
  if (!(asked > 0) || !(width > 0 && height > 0)) return { width, height };
  const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(asked * (Math.abs(width - height * 16 / 9) <= 3 ? 16 / 9 : width / height)), height: even(asked) };
}
/** Adaptation: bound local encoder/memory use; never silently truncate a requested montage. */
export const CLIP_MAX_SECONDS_ADAPTATION = 300;
export const CLIP_MAX_BYTES_ADAPTATION = 256 * 1024 * 1024;
export const CLIP_FPS_ADAPTATION = 30;
/**
 * Adaptation: the recorder's targets. The video's is the full rate while a selection of that length, at both targets,
 * stays inside CLIP_BYTES_ROOM_ADAPTATION of the size cap, and less for a longer one (#1067 code review: at the full rate
 * the five minutes an export allows came to about 305 MB, past the cap, so a long export recorded for over four minutes
 * and was then thrown away). A target is no bound -- an encoder may pass it -- so the cap is still checked as chunks arrive.
 */
export const CLIP_VIDEO_BPS_ADAPTATION = 8_000_000;
/** Adaptation: the full rate of a frame up to 720 tall, and of one taller than 1080 (REPLAY-CLIPS size). */
export const CLIP_VIDEO_BPS_SMALL_ADAPTATION = 5_000_000;
export const CLIP_VIDEO_BPS_LARGE_ADAPTATION = 16_000_000;
export const CLIP_AUDIO_BPS_ADAPTATION = 128_000;
export const CLIP_BYTES_ROOM_ADAPTATION = 0.85;
/** `height`: the video frame's, where it is known (0: not known, the landed rate). */
export function clipVideoBitrate(seconds: number, height = 0): number {
  const fits = Math.floor(CLIP_MAX_BYTES_ADAPTATION * CLIP_BYTES_ROOM_ADAPTATION * 8 / Math.max(1, seconds)) - CLIP_AUDIO_BPS_ADAPTATION;
  const full = height > 1080 ? CLIP_VIDEO_BPS_LARGE_ADAPTATION : height > 0 && height <= 720 ? CLIP_VIDEO_BPS_SMALL_ADAPTATION : CLIP_VIDEO_BPS_ADAPTATION;
  return Math.min(full, fits);
}
// Prefer a native MP4 export even if the browser chooses its own codec level. Keep WebM as a named fallback.
export const CLIP_MIMES = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] as const;
/**
 * H.264 for a frame the first of `CLIP_MIMES` does not hold (#1067 code review: Baseline at level 3.0 is 720x576 at
 * most): High at level 4.0 for a frame up to 1080 tall, at level 5.0 above it. Asked first for such a frame.
 */
export const CLIP_MIME_TALL = 'video/mp4;codecs=avc1.640028,mp4a.40.2';
export const CLIP_MIME_TALLER = 'video/mp4;codecs=avc1.640032,mp4a.40.2';
/** `height`: the video frame's, where it is known (0: not known, the landed order). */
export function clipMime(MR: Pick<typeof MediaRecorder, 'isTypeSupported'>, height = 0): string | null {
  const first = height > 1080 ? [CLIP_MIME_TALLER, CLIP_MIME_TALL] : height > 576 ? [CLIP_MIME_TALL] : [];
  return [...first, ...CLIP_MIMES].find(t => MR.isTypeSupported(t)) ?? null;
}
export interface ClipExportOptions {
  client: TransportClient; capture: ReplayCaptureFactory; ranges: readonly ClipRange[]; signal: AbortSignal;
  document?: Document; onProgress?(fraction: number): void;
  /** The watched player's roster before the clip panel suspended a linked stop. */
  rosterTick?: number;
  /** REPLAY-CLIPS size: the video's height asked of the capture (`ReplayCaptureAsk.height`); absent or 0, as drawn. */
  height?: number;
  /**
   * Stop and keep: asked once a frame while a portion records; true ends the recording where the replay stands and
   * keeps what was recorded (a montage's later portions are left out). Absent, the whole selection is recorded.
   */
  finish?(): boolean;
  /** Real browser defaults; injectable only for lifecycle tests. */
  recorder?: typeof MediaRecorder; nextFrame?: (signal: AbortSignal) => Promise<void>;
}
const messageOf = (e: unknown): string => e instanceof Error ? e.message : String(e);
/**
 * REPLAY-CLIPS, the picture stopped (a browser adaptation; a playtest's clip 2026-12-13: 2 s of picture under 20 s of
 * sound, recorded at 1080p in Chrome 158 on macOS, the export ending with no error -- not reproduced since). A browser
 * that stops encoding the picture part-way says nothing: no recorder error, no ended track, and the sound goes on. So
 * the finished file is read: how far its picture and its sound each run, and a picture that ends this far before the
 * sound is refused rather than handed over.
 */
/** Adaptation: the picture may end this long before the sound (a slow machine's last frames), or this part of the clip if longer. */
export const CLIP_PICTURE_GAP_S_ADAPTATION = 2;
export const CLIP_PICTURE_GAP_PART_ADAPTATION = 0.25;
/** The picture stopped part-way while the sound went on: nothing is kept of that recording. */
export class ClipPictureStopped extends Error {
  constructor() { super('The browser stopped recording the picture part-way through, so nothing was kept. Try again.'); this.name = 'ClipPictureStopped'; }
}
export const clipPictureStopped = (ends: { video: number; audio: number }): boolean =>
  ends.audio - ends.video > Math.max(CLIP_PICTURE_GAP_S_ADAPTATION, ends.audio * CLIP_PICTURE_GAP_PART_ADAPTATION);
/**
 * Where a fragmented MP4's picture and sound each end, in seconds: each track's kind and time scale from `moov`
 * (`trak`: `tkhd`, `mdia` `mdhd` and `hdlr`; `mvex` `trex` for a default sample length), then every fragment's start and
 * its samples' lengths (`moof` `traf`: `tfhd`, `tfdt`, `trun`). ISO/IEC 14496-12's boxes, as the browsers' recorders
 * write them. null: not such a file (WebM, no fragments, no picture or no sound track, or bytes that do not parse). Pure.
 */
export function clipTrackEnds(bytes: Uint8Array): { video: number; audio: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at: number): number => view.getUint32(at), u64 = (at: number): number => view.getUint32(at) * 2 ** 32 + view.getUint32(at + 4);
  const name = (at: number): string => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
  interface Box { type: string; from: number; to: number }
  const boxes = (from: number, to: number): Box[] => {
    const out: Box[] = [];
    for (let at = from; at + 8 <= to;) {
      let size = u32(at), head = 8;
      if (size === 1) { if (at + 16 > to) break; size = u64(at + 8); head = 16; } else if (size === 0) size = to - at;
      if (size < head || at + size > to) break;
      out.push({ type: name(at + 4), from: at + head, to: at + size });
      at += size;
    }
    return out;
  };
  const one = (b: Box | null | undefined, type: string): Box | null => (b ? boxes(b.from, b.to).find((x) => x.type === type) ?? null : null);
  const tracks = new Map<number, { kind: string; scale: number; at: number }>(), each = new Map<number, number>();
  let fragments = 0;
  try {
    for (const top of boxes(0, bytes.byteLength)) {
      if (top.type === 'moov') {
        for (const b of boxes(top.from, top.to)) {
          if (b.type === 'trak') {
            const tkhd = one(b, 'tkhd'), mdia = one(b, 'mdia'), mdhd = one(mdia, 'mdhd'), hdlr = one(mdia, 'hdlr');
            if (!tkhd || !mdhd || !hdlr) continue;
            const scale = u32(mdhd.from + (view.getUint8(mdhd.from) === 1 ? 20 : 12));
            if (scale > 0) tracks.set(u32(tkhd.from + (view.getUint8(tkhd.from) === 1 ? 20 : 12)), { kind: name(hdlr.from + 8), scale, at: 0 });
          } else if (b.type === 'mvex') {
            for (const x of boxes(b.from, b.to)) if (x.type === 'trex') each.set(u32(x.from + 4), u32(x.from + 12));
          }
        }
      } else if (top.type === 'moof') {
        for (const traf of boxes(top.from, top.to)) {
          if (traf.type !== 'traf') continue;
          const tfhd = one(traf, 'tfhd'), tfdt = one(traf, 'tfdt');
          const track = tfhd && tracks.get(u32(tfhd.from + 4));
          if (!tfhd || !track) continue;
          const flags = u32(tfhd.from) & 0xffffff;
          const own = flags & 0x8 ? u32(tfhd.from + 8 + (flags & 0x1 ? 8 : 0) + (flags & 0x2 ? 4 : 0)) : each.get(u32(tfhd.from + 4)) ?? 0;
          let at = tfdt ? (view.getUint8(tfdt.from) === 1 ? u64(tfdt.from + 4) : u32(tfdt.from + 4)) : track.at;
          for (const trun of boxes(traf.from, traf.to)) {
            if (trun.type !== 'trun') continue;
            const f = u32(trun.from) & 0xffffff, count = u32(trun.from + 4);
            if (!(f & 0x100)) { at += count * own; continue; }
            const step = 4 + (f & 0x200 ? 4 : 0) + (f & 0x400 ? 4 : 0) + (f & 0x800 ? 4 : 0);
            let p = trun.from + 8 + (f & 0x1 ? 4 : 0) + (f & 0x4 ? 4 : 0);
            for (let i = 0; i < count && p + 4 <= trun.to; i++, p += step) at += u32(p);
          }
          track.at = Math.max(track.at, at); fragments++;
        }
      }
    }
  } catch { return null; }                                     // cut short or not this kind of file: nothing is said of it
  const end = (kind: string): number | null => {
    const of = [...tracks.values()].filter((t) => t.kind === kind);
    return of.length ? Math.max(...of.map((t) => t.at / t.scale)) : null;
  };
  const video = end('vide'), audio = end('soun');
  return fragments > 0 && video !== null && audio !== null ? { video, audio } : null;
}
/** A blob's bytes (`Blob.arrayBuffer`, or a `FileReader` where a page's Blob has none). */
function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer().then((b) => new Uint8Array(b));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer)); reader.onerror = () => reject(reader.error ?? new Error('unread'));
    reader.readAsArrayBuffer(blob);
  });
}
export function clipFrame(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let frame = 0;
    const finish = (error?: Error): void => { cancelAnimationFrame(frame); clearTimeout(timer); signal.removeEventListener('abort', abort); error ? reject(error) : resolve(); };
    const abort = (): void => finish(new Error('Export cancelled.'));
    const timer = setTimeout(() => finish(new Error('The replay stopped drawing. Keep this tab visible and try again.')), 15000);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort(); else frame = requestAnimationFrame(() => finish());
  });
}
/** Await the recorder's queued transition before changing the replay underneath it. */
function recorderTransition(rec: MediaRecorder, event: 'pause' | 'resume', signal: AbortSignal, act: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (fault?: Error): void => {
      clearTimeout(timer); rec.removeEventListener(event, ok); rec.removeEventListener('error', error); signal.removeEventListener('abort', abort);
      fault ? reject(fault) : resolve();
    };
    const ok = (): void => finish();
    const error = (): void => finish(new Error('The browser could not continue video recording.'));
    const abort = (): void => finish(new Error('Export cancelled.'));
    const timer = setTimeout(() => finish(new Error('The video encoder stopped responding.')), 10000);
    rec.addEventListener(event, ok, { once: true }); rec.addEventListener('error', error, { once: true }); signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort(); else { try { act(); } catch (e) { finish(new Error(messageOf(e))); } }
  });
}
/**
 * Own a fixed encoder surface: the game's canvas can resize during adaptive rendering or viewport changes.
 * Copy inside the actual completed-draw callback, before WebGL discards its drawing buffer. Nothing changes
 * the game's renderer or speaker path; the subscription exists only for this export.
 *
 * REPLAY-CLIPS size: `ask.height` fixes the surface at that height (`clipFrameSize`), the picture fitted into it. Asked
 * taller than the picture is drawn, the picture's owner is asked to draw it that much larger while the export lasts
 * (`ask.grow`: the viewer lays the page out larger and scales it back, the same as a larger window to this page), and a
 * few draws are given for it to arrive; with no owner to ask, or a page that cannot, the picture is scaled up.
 */
export async function canvasReplayCapture(canvas: HTMLCanvasElement, audio: () => Promise<ReplayCapture>, frames: CaptureFrames, ask?: ReplayCaptureAsk): Promise<ReplayCapture> {
  if (typeof canvas.captureStream !== 'function') throw new Error('Video export is unavailable in this browser. Try a current desktop browser.');
  if (canvas.width === 0 || canvas.height === 0) throw new Error('Wait for the replay picture to load before exporting.');
  const output = canvas.ownerDocument.createElement('canvas');
  const sound = await audio();
  let video: MediaStream | null = null, unsubscribe: (() => void) | null = null, released = false, failure: Error | null = null;
  let shrink: (() => void) | null = null;
  const dispose = (): void => {
    if (released) return;
    released = true; unsubscribe?.(); unsubscribe = null; shrink?.(); shrink = null;
    video?.getTracks().forEach(t => t.stop()); sound.dispose(); output.width = 0; output.height = 0;
  };
  const check = (): void => {
    if (failure) throw failure;
    if (released) throw new Error('Video capture has ended.');
  };
  try {
    const size = clipFrameSize(canvas.width, canvas.height, ask?.height);
    output.width = size.width; output.height = size.height;
    if (!output.width || !output.height) throw new Error('The replay picture is not ready for video export.');
    const context = output.getContext('2d');
    if (!context) throw new Error('This browser could not prepare the video picture.');
    video = output.captureStream(CLIP_FPS_ADAPTATION);
    const stream = new MediaStream([...video.getVideoTracks(), ...sound.stream.getAudioTracks()]);
    unsubscribe = frames.subscribe(() => {
      if (released || failure) return;
      try {
        if (!canvas.width || !canvas.height) throw new Error('The replay picture became unavailable during export.');
        const scale = Math.min(output.width / canvas.width, output.height / canvas.height);
        const width = canvas.width * scale, height = canvas.height * scale;
        context.fillStyle = 'black'; context.fillRect(0, 0, output.width, output.height);
        context.drawImage(canvas, (output.width - width) / 2, (output.height - height) / 2, width, height);
      } catch (e) { failure = new Error(`The video picture could not be copied: ${messageOf(e)}`); }
    });
    const factor = ask?.grow ? clipGrowFactor(size.height, canvas.clientHeight, canvas.height) : 1;
    if (ask?.grow && factor > 1) {
      shrink = ask.grow(factor);
      const never = new AbortController();
      for (let i = 0; i < CLIP_GROW_DRAWS_ADAPTATION && !released && canvas.height < size.height * 0.95; i++) {
        try { await frames.next(never.signal); } catch { break; }      // not drawing: the export's own wait says so
      }
    }
    return { stream, dispose, check, size, frame: async signal => { check(); await frames.next(signal); check(); } };
  } catch (e) { dispose(); throw e; }
}

/** A cancelled acquisition still owns and releases a source that arrives late. */
function acquireCapture(factory: () => Promise<ReplayCapture>, signal: AbortSignal): Promise<ReplayCapture> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = (): void => { clearTimeout(timer); signal.removeEventListener('abort', abort); };
    const fail = (e: Error): void => { if (settled) return; settled = true; cleanup(); reject(e); };
    const abort = (): void => fail(new Error('Export cancelled.'));
    const timer = setTimeout(() => fail(new Error('Game audio or video did not become ready. Try again.')), 15000);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) { abort(); return; }
    Promise.resolve().then(factory).then(source => {
      if (settled) { source.dispose(); return; }
      settled = true; cleanup(); resolve(source);
    }, e => fail(new Error(messageOf(e))));
  });
}
function finishRecording(finished: Promise<Blob | Error>, signal: AbortSignal): Promise<Blob | Error> {
  return new Promise(resolve => {
    const complete = (value: Blob | Error): void => { clearTimeout(timer); signal.removeEventListener('abort', abort); resolve(value); };
    const abort = (): void => complete(new Error('Export cancelled.'));
    const timer = setTimeout(() => complete(new Error('The browser did not finish the video. Try a shorter selection.')), 10000);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort(); else void finished.then(complete);
  });
}
/** Runs selected portions in chronological order at 1x, pausing the recorder during each seek. */
export async function exportReplayClips(o: ClipExportOptions): Promise<{ blob: Blob; extension: 'mp4' | 'webm' }> {
  const c = o.client, doc = o.document ?? document, next = o.nextFrame ?? clipFrame;
  const MR = o.recorder ?? globalThis.MediaRecorder;
  if (!MR) throw new Error('Video export is unavailable in this browser. Try a current desktop browser.');
  const mime = clipMime(MR, o.height);
  if (!mime) throw new Error('This browser cannot encode a supported video format.');
  const hz = c.segment?.header.tickHz ?? 0, span = c.span();
  if (!(hz > 0) || c.state !== 'open' || c.held?.()) throw new Error('Wait until the replay is ready before exporting.');
  if (!o.ranges.length) throw new Error('Select a clip or at least one kill first.');
  for (const r of o.ranges) { const error = validateClipRange(r, span); if (error) throw new Error(error); }
  const ranges = mergeClipRanges(o.ranges), ticks = ranges.reduce((n, r) => n + r.end - r.start, 0);
  if (ticks / hz > CLIP_MAX_SECONDS_ADAPTATION) throw new Error('Export up to 5 minutes at a time. Shorten the selection and try again.');
  const saved = { tick: c.serverTick(), rate: c.rate(), playing: c.playing() };
  const rosterTick = o.rosterTick ?? watchedRosterTick(c, saved.tick);
  const subject = o.capture.pinSubject?.(rosterTick, { start: ranges[0]!.start, end: ranges[ranges.length - 1]!.end });
  let capture: ReplayCapture | null = null, recorder: MediaRecorder | null = null;
  let seeking = false, failure: Error | null = null, bytes = 0, done = 0, early = false;
  /** #1067 review: the rate the export set (1x); a change to it while recording is a wrong-timed video. */
  let exportRate: number | null = null;
  const chunks: Blob[] = [];
  const setPlaying = (value: boolean): void => { if (c.playing() !== value) c.toggle(); };
  const setRate = (value: number): void => {
    if (c.speed) { c.speed(value); return; }
    for (let i = 0; i < 8 && c.rate() !== value; i++) c.rate() < value ? c.faster() : c.slower();
    if (c.rate() !== value) throw new Error('The replay speed could not be set for export.');
  };
  // Pause on the first picture while the encoder prepares, then play In up to but excluding Out.
  // Returning to the saved playhead is an ordinary seek and must not replay its events.
  const seek = (target: number | ClipRange): void => {
    seeking = true;
    try {
      if (typeof target === 'number') c.seek(target);
      else beginReplayRange(c, target);
    } finally { seeking = false; }
  };
  const offSeek = c.onSeek(() => { if (!seeking) failure = new Error('The replay was moved during export. Try again without seeking.'); });
  const hidden = (): void => { if (doc.hidden) failure = new Error('Export stopped because the tab was hidden. Keep the replay visible and try again.'); };
  doc.addEventListener('visibilitychange', hidden);
  const check = (): void => {
    if (o.signal.aborted) throw new Error('Export cancelled.');
    hidden();
    if (failure) throw failure;
    if (c.state !== 'open' || c.held?.()) throw new Error('The replay stopped or began loading. Wait until it is ready and export again.');
    if (exportRate !== null && c.rate() !== exportRate) throw new Error('The playback speed was changed during export. Try again without changing playback.');
    subject?.check();
    capture?.check?.();
    if (capture?.valid && !capture.valid()) throw new Error('The replay world changed during export. Try again once it has loaded.');
    if (capture?.stream.getTracks().some(t => t.readyState === 'ended')) throw new Error('Video or audio capture ended before the clip finished.');
  };
  try {
    check(); setPlaying(false); setRate(1); exportRate = c.rate(); seek(ranges[0]!);
    await next(o.signal); await next(o.signal); check();
    const asked = o.height && o.height > 0 ? o.height : 0;
    capture = await acquireCapture(() => asked ? o.capture({ height: asked }) : o.capture(), o.signal); check();
    if (capture.frame) await capture.frame(o.signal);
    check();
    if (!capture.stream.getVideoTracks().length || !capture.stream.getAudioTracks().length) throw new Error('The replay picture and game audio must both be ready for export.');
    // the frame's height, where the capture fixes one: the encoder's level and the rate are the frame's
    const tall = capture.size?.height ?? asked;
    recorder = new MR(capture.stream, { mimeType: clipMime(MR, tall) ?? mime, videoBitsPerSecond: clipVideoBitrate(ticks / hz, tall), audioBitsPerSecond: CLIP_AUDIO_BPS_ADAPTATION });
    const rec = recorder;
    const finished = new Promise<Blob | Error>(resolve => {
      rec.ondataavailable = e => {
        if (!e.data.size) return;
        bytes += e.data.size;
        if (bytes > CLIP_MAX_BYTES_ADAPTATION) failure = new Error('This export exceeds 256 MB. Select a shorter clip and try again.');
        else chunks.push(e.data);
      };
      rec.onerror = () => { failure = new Error('The browser could not encode this clip. Try a shorter selection.'); resolve(failure); };
      rec.onstop = () => resolve(failure ?? new Blob(chunks, { type: rec.mimeType || clipMime(MR, tall) || mime }));
    });
    // The encoder may delay its start event. Monitor the endpoint immediately so a short selection cannot overrun it.
    rec.start(250); setPlaying(true); check();
    for (let i = 0; i < ranges.length; i++) {
      const range = ranges[i]!;
      if (i > 0) {
        seek(range);
        if (capture.frame) await capture.frame(o.signal); else { await next(o.signal); await next(o.signal); }
        check(); await recorderTransition(rec, 'resume', o.signal, () => rec.resume()); check();
      }
      setPlaying(true);
      let lastTick = c.serverTick(), lastMove = performance.now();
      while (c.serverTick() < range.end) {
        if (o.finish?.()) { early = true; break; }          // Stop and keep: what is recorded so far is the clip
        await next(o.signal); check();
        const tick = c.serverTick();
        if (!c.playing() && !c.ended() && tick < range.end) throw new Error('Playback was paused during export. Try again without changing playback.');
        if (tick > lastTick) { lastTick = tick; lastMove = performance.now(); }
        else if (performance.now() - lastMove > 10000) throw new Error('The replay stopped advancing. Try a shorter clip.');
        o.onProgress?.(Math.min(1, (done + Math.min(range.end - range.start, tick - range.start)) / ticks));
      }
      check(); setPlaying(false);
      if (capture.frame) await capture.frame(o.signal);
      check(); done += range.end - range.start;
      if (early) break;
      if (i + 1 < ranges.length) await recorderTransition(rec, 'pause', o.signal, () => rec.pause());
    }
    rec.stop();
    const result = await finishRecording(finished, o.signal);
    check();
    if (result instanceof Error) throw result;
    if (!result.size) throw new Error('The browser produced an empty video. Try another browser.');
    // the picture must run as long as the sound (above): a file that cannot be read this way (WebM) is not judged
    const ends = result.type.startsWith('video/mp4') ? await blobBytes(result).then(clipTrackEnds, () => null) : null;
    if (ends && clipPictureStopped(ends)) throw new ClipPictureStopped();
    o.onProgress?.(1);
    return { blob: result, extension: result.type.startsWith('video/mp4') ? 'mp4' : 'webm' };
  } catch (e) { throw e instanceof ClipPictureStopped ? e : new Error(messageOf(e)); }   // that one is told apart by its caller
  finally {
    if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch { /* already stopped */ } }
    try {
      capture?.dispose(); chunks.length = 0; offSeek(); doc.removeEventListener('visibilitychange', hidden);
      if (c.state === 'open') {
        setPlaying(false); c.setReplayLoop?.(null); setRate(saved.rate); seek(saved.tick);
        if (!c.held?.()) setPlaying(saved.playing);
      }
    } finally { subject?.restore(); }
  }
}
