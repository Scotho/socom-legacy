/**
 * SHOT_BUFFER_POOL_ADAPTATION (a browser memory adaptation for the Xbox class's matches from the front end, with either engine; no
 * original -- the console's voices read their samples in place and make no storage at a play).
 *
 * A one-shot's playback storage, kept for the next one. Each play made an `AudioBuffer` of its own, and the browser
 * frees one only when its collector next runs. On the Series X (Developer Mode, 2026-11-20, after a restart of the
 * console) the page's collector ran seldom -- its young generation stood at 64 MiB -- and a firefight's forty plays a
 * second stood as 300 MiB of ended sounds: the app passed its 1,024 MiB limit inside one match (1,030, 1,003, 1,027,
 * 1,020 MiB in four runs; 800 with a collection forced each second). Before that restart the same code peaked at 645 to
 * 719: what the page holds must not rest on when the browser collects.
 *
 * So the storage is kept by size class -- half-octave steps of frames, the least that holds the sound -- and a play takes
 * one of its class (or, none idle, of a class up to twice it), writes its frames at the start and plays that many (`AudioBufferSourceNode.start`'s duration);
 * what an earlier sound left past them is never played. A voice gives its storage back when its node reports its end
 * (played out, or stopped and its ramp over); one cut without an end reported gives none.
 */

/** The part of an `AudioBuffer` the pool reads. */
export interface PooledBuffer { readonly numberOfChannels: number; readonly length: number; readonly sampleRate: number }

/** The least frames a pooled buffer has, and the most idle entries the pool keeps. */
export const SHOT_BUFFER_MIN_FRAMES = 4096;
const MAX_IDLE = 96;

/**
 * The size class of a sound of `frames`: the least of the floor's half-octave steps (the floor times a power of two, and
 * that times the square root of two, rounded up) that holds it. Powers of two alone left the mean one-shot of a fight
 * (40,000 frames, four channels with its send) in a class of 65,536: a third of the storage in play held nothing.
 */
export function shotBufferFrames(frames: number): number {
  for (let size = SHOT_BUFFER_MIN_FRAMES; ; size *= 2) {
    if (size >= frames) return size;
    const half = Math.ceil(size * Math.SQRT2);
    if (half >= frames) return half;
  }
}

export class ShotBufferPool<B extends PooledBuffer> {
  private readonly idle: B[] = [];
  private held = 0;
  private readonly counts = { taken: 0, made: 0 };

  /** `budget`: the most idle storage kept, in bytes; past it the oldest idle entry is let go. */
  constructor(private readonly budget: number) {
    if (!Number.isSafeInteger(budget) || budget < 0) throw new RangeError('Invalid shot buffer budget');
  }

  /**
   * An idle buffer with these channels and rate that holds `frames`: the shortest of its class or of the classes up to
   * twice it (a fight's lengths spread over many classes, and an idle buffer one class up serves where a new one would be
   * made beside it); none idle, one from `make(classFrames)`.
   */
  take(channels: number, frames: number, rate: number, make: (frames: number) => B): B {
    const size = shotBufferFrames(frames);
    let i = -1;
    for (let k = 0; k < this.idle.length; k++) {
      const b = this.idle[k]!;
      if (b.numberOfChannels !== channels || b.sampleRate !== rate || b.length < size || b.length > size * 2) continue;
      if (i < 0 || b.length < this.idle[i]!.length) i = k;
    }
    if (i < 0) { this.counts.made++; return make(size); }
    const buffer = this.idle.splice(i, 1)[0]!;
    this.held -= this.bytes(buffer);
    this.counts.taken++;
    return buffer;
  }

  /** Gives a buffer back: one whose node has ended, and that nothing else plays. */
  put(buffer: B): void {
    const bytes = this.bytes(buffer);
    if (!bytes || bytes > this.budget || this.idle.includes(buffer)) return;
    while (this.held + bytes > this.budget || this.idle.length >= MAX_IDLE) this.held -= this.bytes(this.idle.shift()!);
    this.idle.push(buffer); this.held += bytes;
  }

  clear(): void { this.idle.length = 0; this.held = 0; }

  /** Plays served from the pool, buffers made, and the idle storage held now (bytes). */
  stats(): { taken: number; made: number; idleBytes: number } { return { ...this.counts, idleBytes: this.held }; }

  private bytes(buffer: B): number { return buffer.numberOfChannels * buffer.length * Float32Array.BYTES_PER_ELEMENT; }
}
