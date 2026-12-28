/**
 * WM-43a (LATER 367, the release review's M4; product track, an adaptation with no original): the supervisor's watchdog
 * over its ready match processes. Nothing watched a child's liveness, so a hung process (its event loop blocked) held its
 * cap slot and its players until the host restarted. A child's `status` is sent on events only (`match/src/game.ts`
 * `report()`: seats, rounds, the launch), so an idle lobby may send none for minutes and no report age tells hung from
 * quiet. The watchdog instead asks each ready child's own `GET /health` on the loopback every `HOST_REPORT_MS`, each ask
 * bounded by `WATCHDOG_PROBE_TIMEOUT_MS_ADAPTATION`; a child with no answer for `MATCH_HUNG_MS_ADAPTATION` is hung.
 *
 * DETECT AND SAY only (the main controller's ruling, 2026-11-15): one warn line when a child turns hung, the count of hung
 * children (`hung()`, the host's `/metrics` line `s2u_host_games_hung`), one info line when it answers again. It never
 * ends a process -- ending one that still holds players is the owner's decision (a HUMAN_TASKS row) -- and no message
 * between the host and central, or on a child's pipe, changes.
 */
import { request } from 'node:http';
import { HOST_REPORT_MS } from './link';

/**
 * How long a ready match process may go without answering its `/health` before the watchdog calls it hung (an
 * adaptation, never a game value): six probes at `HOST_REPORT_MS`, so a GC pause or one heavy tick is ridden out, and a
 * hung process is still said minutes before its players give up on it.
 */
export const MATCH_HUNG_MS_ADAPTATION = 30_000;

/** Each probe's wait for an answer (an adaptation): a live process answers its `/health` in milliseconds. */
export const WATCHDOG_PROBE_TIMEOUT_MS_ADAPTATION = 2_000;

/**
 * One `GET /health` on the loopback at `port`: true when the process answered anything (a status line), false on no answer
 * within `timeoutMs`, a refused connection, a reset, or `signal` aborted (the watchdog's stop: the batch review's B1, so no
 * probe's socket outlives the supervisor's stop).
 */
export function httpProbe(port: number, timeoutMs: number = WATCHDOG_PROBE_TIMEOUT_MS_ADAPTATION, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(false); return; }
    let done = false;
    // the fold check's B-N1: the abort listener is removed at every settle -- the watchdog's signal lives as long as the
    // supervisor, so a listener left on it per probe would keep each request alive (a leak on a 24/7 host)
    const onAbort = (): void => { settle(false); req.destroy(); };
    const settle = (v: boolean): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(v);
    };
    const req = request({ host: '127.0.0.1', port, path: '/health', method: 'GET', agent: false, headers: { connection: 'close' } }, (res) => {
      res.resume();
      settle(true);
      req.destroy();
    });
    const timer = setTimeout(() => { settle(false); req.destroy(); }, timeoutMs);
    timer.unref?.();
    req.on('error', () => settle(false));
    signal?.addEventListener('abort', onAbort, { once: true });
    req.end();
  });
}

export interface WatchdogOptions {
  /** The ask: whether the process on `port` answered within `timeoutMs`. `httpProbe` unless a test scripts it. */
  probe?: (port: number, timeoutMs: number, signal?: AbortSignal) => Promise<boolean>;
  /** The clock in ms; `Date.now` unless a test steps it. */
  now?: () => number;
  log: (entry: Record<string, unknown>) => void;
  /** `HOST_REPORT_MS` unless a test changes it. */
  periodMs?: number;
  /** `MATCH_HUNG_MS_ADAPTATION` unless a test changes it. */
  hungMs?: number;
  /** `WATCHDOG_PROBE_TIMEOUT_MS_ADAPTATION` unless a test changes it. */
  probeTimeoutMs?: number;
  /** false: no interval of its own (a test calls `tick`). */
  timers?: boolean;
}

export interface Watchdog {
  /**
   * A ready process on `port` for `game` (a placed game's id, or a standing room's key -- the batch review's B2): watched
   * from now (its last answer counted as now). A second call moves it.
   */
  watch(game: number | string, port: number): void;
  /** The process went (its exit): no longer watched or counted. */
  unwatch(game: number | string): void;
  /** One period's asks, each process not already being asked; resolves when they are settled. */
  tick(): Promise<void>;
  /** How many watched processes are hung now. */
  hung(): number;
  stop(): void;
}

interface Watched { game: number | string; port: number; lastAnswer: number; hung: boolean; asking: boolean }

export function startWatchdog(o: WatchdogOptions): Watchdog {
  const probe = o.probe ?? httpProbe;
  const now = o.now ?? Date.now;
  const hungMs = o.hungMs ?? MATCH_HUNG_MS_ADAPTATION;
  const probeTimeoutMs = o.probeTimeoutMs ?? WATCHDOG_PROBE_TIMEOUT_MS_ADAPTATION;
  const watched = new Map<number | string, Watched>();
  let stopped = false;
  const abort = new AbortController();                                   // the batch review's B1: every probe ends at the stop

  const ask = async (w: Watched): Promise<void> => {
    w.asking = true;
    let answered = false;
    try { answered = await probe(w.port, probeTimeoutMs, abort.signal); } catch { answered = false; }
    w.asking = false;
    if (stopped || watched.get(w.game) !== w) return;                 // unwatched (or moved) meanwhile
    const t = now();
    if (answered) {
      w.lastAnswer = t;
      if (w.hung) {
        w.hung = false;
        o.log({ level: 'info', msg: 'a match process answering again', game: w.game, port: w.port });
      }
      return;
    }
    const silentMs = t - w.lastAnswer;
    if (!w.hung && silentMs >= hungMs) {
      w.hung = true;
      o.log({ level: 'warn', msg: 'a match process not answering: hung (said only; not ended)', game: w.game, port: w.port, silentMs });
    }
  };

  const tick = async (): Promise<void> => {
    if (stopped) return;
    await Promise.all([...watched.values()].filter((w) => !w.asking).map((w) => ask(w)));
  };

  const interval = o.timers === false ? null : setInterval(() => { void tick(); }, o.periodMs ?? HOST_REPORT_MS);
  interval?.unref?.();

  return {
    watch(game, port) { watched.set(game, { game, port, lastAnswer: now(), hung: false, asking: false }); },
    unwatch(game) { watched.delete(game); },
    tick,
    hung: () => [...watched.values()].filter((w) => w.hung).length,
    stop() { stopped = true; if (interval) clearInterval(interval); watched.clear(); abort.abort(); },
  };
}
