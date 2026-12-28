import { afterEach, describe, expect, it } from 'vitest';
import { getEventListeners } from 'node:events';
import { createServer as createNetServer, type Server, type Socket } from 'node:net';
import { HOST_REPORT_MS } from '../src/link';
import { httpProbe, MATCH_HUNG_MS_ADAPTATION, startWatchdog, WATCHDOG_PROBE_TIMEOUT_MS_ADAPTATION, type Watchdog } from '../src/watchdog';
import { startStubMatch, type StubMatch } from './helpers/stubMatch';

/**
 * WM-43a (LATER 367; product track, an adaptation with no original): the supervisor's watchdog over its ready match
 * processes. A child's `status` is sent on events only (`match/src/game.ts` `report()`), so no report age tells hung from
 * quiet; the watchdog asks each ready child's own `GET /health` on the loopback every `HOST_REPORT_MS`, and a child with no
 * answer for `MATCH_HUNG_MS_ADAPTATION` is hung. DETECT AND SAY only (the main controller's ruling, 2026-11-15): a warn
 * line, the count on `/metrics`, "answering again" on recovery -- the process is never ended here.
 */

const stops: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const s of stops.splice(0)) await s(); });

/** A watchdog on a stepping clock with a scripted probe: `alive` per port, flipped by the test. */
function rig(): { w: Watchdog; clock: { t: number }; alive: Map<number, boolean>; logs: Record<string, unknown>[]; asked: number[] } {
  const clock = { t: 1_000_000 };
  const alive = new Map<number, boolean>();
  const logs: Record<string, unknown>[] = [];
  const asked: number[] = [];
  const w = startWatchdog({
    now: () => clock.t,
    probe: async (port) => { asked.push(port); return alive.get(port) ?? false; },
    log: (e) => logs.push(e),
    timers: false,
  });
  stops.push(() => w.stop());
  return { w, clock, alive, logs, asked };
}

/** Steps the clock by one probe period and runs that period's probes. */
async function step(r: ReturnType<typeof rig>, n = 1): Promise<void> {
  for (let i = 0; i < n; i++) { r.clock.t += HOST_REPORT_MS; await r.w.tick(); }
}

const hungLines = (logs: Record<string, unknown>[]) => logs.filter((l) => l['level'] === 'warn' && /not answering/.test(String(l['msg'])));

describe('the watchdog\'s figures', () => {
  it('30 s without an answer is hung; each probe waits 2 s; probes every HOST_REPORT_MS', () => {
    expect(MATCH_HUNG_MS_ADAPTATION).toBe(30_000);
    expect(WATCHDOG_PROBE_TIMEOUT_MS_ADAPTATION).toBe(2_000);
    expect(HOST_REPORT_MS).toBe(5_000);
  });
});

describe('a child that stops answering', () => {
  it('is noticed at 30 s and not before: one warn line, the hung count 1', async () => {
    const r = rig();
    r.alive.set(4001, true);
    r.w.watch(7, 4001);
    await step(r, 2);                                     // answering at +5 s, +10 s
    r.alive.set(4001, false);                             // last answer at +10 s
    await step(r, 5);                                     // +15 .. +35 s: 25 s since the last answer
    expect(r.w.hung()).toBe(0);
    expect(hungLines(r.logs)).toHaveLength(0);
    await step(r);                                        // +40 s: 30 s since the last answer
    expect(r.w.hung()).toBe(1);
    expect(hungLines(r.logs)).toHaveLength(1);
    expect(hungLines(r.logs)[0]).toMatchObject({ game: 7, port: 4001, silentMs: 30_000 });
    await step(r, 6);                                     // still silent: said once, not every period
    expect(hungLines(r.logs)).toHaveLength(1);
    expect(r.w.hung()).toBe(1);
  });

  it('a child that never answered is hung 30 s after it was watched', async () => {
    const r = rig();
    r.w.watch(8, 4002);
    await step(r, 5);
    expect(r.w.hung()).toBe(0);
    await step(r);
    expect(r.w.hung()).toBe(1);
  });

  it('answering again is said, and the count falls back', async () => {
    const r = rig();
    r.w.watch(9, 4003);
    await step(r, 6);
    expect(r.w.hung()).toBe(1);
    r.alive.set(4003, true);
    await step(r);
    expect(r.w.hung()).toBe(0);
    expect(r.logs.filter((l) => l['level'] === 'info' && /answering again/.test(String(l['msg'])))).toHaveLength(1);
  });

  it('a child unwatched (its exit) leaves the count and is asked no more', async () => {
    const r = rig();
    r.w.watch(10, 4004);
    await step(r, 6);
    expect(r.w.hung()).toBe(1);
    r.w.unwatch(10);
    expect(r.w.hung()).toBe(0);
    const asked = r.asked.length;
    await step(r, 3);
    expect(r.asked.length).toBe(asked);
  });
});

describe('a child that answers on time', () => {
  it('is never hung over ten minutes, and nothing is said', async () => {
    const r = rig();
    r.alive.set(4005, true);
    r.w.watch(11, 4005);
    await step(r, 120);
    expect(r.w.hung()).toBe(0);
    expect(r.logs).toEqual([]);
  });

  it('one hung child beside one answering: the count is 1', async () => {
    const r = rig();
    r.alive.set(4006, true);
    r.w.watch(12, 4006);
    r.w.watch(13, 4007);
    await step(r, 6);
    expect(r.w.hung()).toBe(1);
  });
});

describe('the batch review\'s folds', () => {
  it('B2: a standing room is watched by its key (a string) beside the games, and counted', async () => {
    const r = rig();
    r.alive.set(4010, true);
    r.w.watch(14, 4010);
    r.w.watch('MP2/respawn', 4011);
    await step(r, 6);
    expect(r.w.hung()).toBe(1);
    expect(hungLines(r.logs)[0]).toMatchObject({ game: 'MP2/respawn', port: 4011 });
    r.w.unwatch('MP2/respawn');
    expect(r.w.hung()).toBe(0);
  });

  it('B1: the stop aborts a probe still in flight (no socket outlives it)', async () => {
    let seen: AbortSignal | undefined;
    const w = startWatchdog({ log: () => undefined, timers: false, probe: (_p, _t, signal) => { seen = signal; return new Promise<boolean>((ok) => signal?.addEventListener('abort', () => ok(false))); } });
    w.watch(15, 4012);
    const pending = w.tick();
    expect(seen?.aborted).toBe(false);
    w.stop();
    expect(seen?.aborted).toBe(true);
    await pending;                                                        // settles: the probe saw the abort
  });
});

describe('httpProbe (the real ask: GET /health on the loopback)', () => {
  it('a settled probe leaves no listener on the watchdog\'s long-lived signal (the fold check\'s B-N1: no leak)', async () => {
    const s: StubMatch = await startStubMatch('probe-leak');
    stops.push(() => s.stop());
    const ac = new AbortController();
    for (let i = 0; i < 20; i++) expect(await httpProbe(s.port, 1_000, ac.signal)).toBe(true);
    const dead = createNetServer();
    await new Promise<void>((ok) => dead.listen(0, '127.0.0.1', () => ok()));
    const deadPort = (dead.address() as { port: number }).port;
    await new Promise<void>((ok) => dead.close(() => ok()));
    expect(await httpProbe(deadPort, 500, ac.signal)).toBe(false);     // a refused one settles too
    expect(getEventListeners(ac.signal, 'abort')).toHaveLength(0);
  });

  it('an aborted probe answers false at once, its request destroyed', async () => {
    const sockets = new Set<Socket>();
    const server: Server = createNetServer((k) => { sockets.add(k); k.on('error', () => undefined); });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
    stops.push(() => new Promise<void>((ok) => { for (const k of sockets) k.destroy(); server.close(() => ok()); }));
    const ac = new AbortController();
    const t0 = Date.now();
    const p = httpProbe((server.address() as { port: number }).port, 5_000, ac.signal);
    setTimeout(() => ac.abort(), 50);
    expect(await p).toBe(false);
    expect(Date.now() - t0).toBeLessThan(2_000);
  });

  it('a process that answers anything is alive', async () => {
    const s: StubMatch = await startStubMatch('probe');
    stops.push(() => s.stop());
    expect(await httpProbe(s.port, 1_000)).toBe(true);           // the stub answers 404: an answer all the same
  });

  it('a process that takes the connection and never answers is not, within the probe\'s wait', async () => {
    const sockets = new Set<Socket>();
    const server: Server = createNetServer((k) => { sockets.add(k); k.on('error', () => undefined); });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
    stops.push(() => new Promise<void>((ok) => { for (const k of sockets) k.destroy(); server.close(() => ok()); }));
    const t0 = Date.now();
    expect(await httpProbe((server.address() as { port: number }).port, 150)).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1_500);
  });

  it('nothing listening is not alive', async () => {
    const server = createNetServer();
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
    const port = (server.address() as { port: number }).port;
    await new Promise<void>((ok) => server.close(() => ok()));
    expect(await httpProbe(port, 500)).toBe(false);
  });
});
