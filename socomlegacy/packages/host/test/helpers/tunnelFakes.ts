import type { TunnelFetch, TunnelTimers } from '../../src/tunnelReady';

/**
 * DD-1/DD-2 ("door down = not placeable"; product track, an adaptation): the tunnel guard's fakes -- a timer table the
 * test fires by delay, and a fetch whose answer the test sets. No real network and no real timer: cloudflared's metrics
 * address is never asked from a test.
 */

/** Timers held until the test fires them: `run(ms)` fires every pending timer set with that delay (the ones it set itself wait for the next run). */
export interface FakeTimers extends TunnelTimers {
  /** The delays of the timers still pending. */
  pending(): number[];
  run(ms: number): number;
}

export function fakeTimers(): FakeTimers {
  let id = 0;
  const live = new Map<number, { f: () => void; ms: number }>();
  return {
    setTimeout(f, ms) { id += 1; live.set(id, { f, ms }); return id; },
    clearTimeout(handle) { live.delete(handle as number); },
    pending: () => [...live.values()].map((t) => t.ms),
    run(ms) {
      const due = [...live.entries()].filter(([, t]) => t.ms === ms);
      for (const [k] of due) live.delete(k);
      for (const [, t] of due) t.f();
      return due.length;
    },
  };
}

/**
 * What the fake metrics address answers next: an HTTP status, a refused connection, nothing at all (a hang), a throw
 * before a promise, or a 200 whose body never arrives (`hang-body`).
 */
export type FakeAnswer = number | 'refused' | 'hang' | 'throw' | 'hang-body';

export interface FakeFetch {
  fetch: TunnelFetch;
  /** Every URL asked, in order. */
  calls: string[];
  /** The signal handed with each call. */
  signals: AbortSignal[];
  answer: FakeAnswer;
  body: string;
}

export function fakeFetch(first: FakeAnswer = 200): FakeFetch {
  const f: FakeFetch = {
    calls: [], signals: [], answer: first, body: '{"status":200,"readyConnections":4}',
    fetch: (url, init) => {
      f.calls.push(url);
      f.signals.push(init.signal);
      const a = f.answer;
      // a fetch that throws before it returns a promise: the probe must still never throw
      if (a === 'throw') throw new Error('synchronous');
      if (a === 'refused') return Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }));
      if (a === 'hang') return new Promise<never>(() => undefined);
      if (a === 'hang-body') return Promise.resolve({ status: 200, text: () => new Promise<string>(() => undefined) });
      const body = f.body;
      return Promise.resolve({ status: a, text: () => Promise.resolve(body) });
    },
  };
  return f;
}

/** Lets the probe's promises settle (a few turns of the real event loop; no timer of the guard's runs here). */
export async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise<void>((ok) => setImmediate(ok));
}
