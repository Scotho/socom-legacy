/** REPLAY-CLIPS: acknowledges an actual completed world draw, not a parent page animation frame. */
export interface CaptureFrames {
  drawn(): void;
  /** Runs synchronously before draw waiters resolve: WebGL's drawing buffer may be discarded afterward. */
  subscribe(copy: () => void): () => void;
  next(signal: AbortSignal): Promise<void>;
}
export function captureFrames(): CaptureFrames {
  const pending = new Set<() => void>(), copies = new Set<() => void>();
  return {
    drawn: () => { for (const copy of copies) copy(); for (const done of [...pending]) done(); },
    subscribe: copy => { copies.add(copy); return () => { copies.delete(copy); }; },
    next: signal => new Promise((resolve, reject) => {
      const finish = (error?: Error): void => { clearTimeout(timer); pending.delete(done); signal.removeEventListener('abort', abort); error ? reject(error) : resolve(); };
      const done = (): void => finish();
      const abort = (): void => finish(new Error('Export cancelled.'));
      const timer = setTimeout(() => finish(new Error('The replay did not draw a frame. Keep it visible and try again.')), 10000);
      pending.add(done); signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    }),
  };
}
