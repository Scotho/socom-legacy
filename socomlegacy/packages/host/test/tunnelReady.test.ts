import { afterEach, describe, expect, it } from 'vitest';
import {
  TUNNEL_DEBUG_BODY_ENV, TUNNEL_GUARD_ENV, TUNNEL_LOG, TUNNEL_MISSES_TO_REFUSE_ADAPTATION, TUNNEL_PROBE_INTERVAL_MS_ADAPTATION, TUNNEL_PROBE_TIMEOUT_MS_ADAPTATION, TUNNEL_READY_URL,
  TUNNEL_START_BOUND_MS_ADAPTATION, probeTunnel, startTunnelGuard, tunnelDebugBodyOn, tunnelGuardOn, type TunnelGuard,
} from '../src/tunnelReady';
import { fakeFetch, fakeTimers, flush, type FakeAnswer, type FakeFetch, type FakeTimers } from './helpers/tunnelFakes';

/**
 * DD-1 "door down = not placeable" (product track, an adaptation: a community host's own guard, with no original; nothing
 * the game does changes). The probe of cloudflared's readiness page and the guard's state over time, under the main
 * controller's rulings of 2026-11-11: the three cases (never answered within the start bound: not placeable; never
 * answered by the bound: open for the lifetime, one line; answered once: a tunnel host -- 200 placeable, a non-200 not, no
 * answer not after `TUNNEL_MISSES_TO_REFUSE_ADAPTATION` misses in a row), the start bound's one line and its recovery
 * line, and a later answer that turns the guard back on. A fake fetch and a fake timer table: no network, no real timer.
 */

const INTERVAL = TUNNEL_PROBE_INTERVAL_MS_ADAPTATION;
const TIMEOUT = TUNNEL_PROBE_TIMEOUT_MS_ADAPTATION;
const BOUND = TUNNEL_START_BOUND_MS_ADAPTATION;
/** A recognisable connector id and a distinctive word in a fake /ready body (invented). */
const CONNECTOR = '0d15ea5e-feed-4ace-b0b0-c0ffee5ca1ab';
const MARKER = 'quartzpelican';
const SECRET_BODY = `{"status":503,"readyConnections":0,"connectorId":"${CONNECTOR}","note":"${MARKER}"}`;

const made: TunnelGuard[] = [];
afterEach(() => { for (const g of made.splice(0)) g.stop(); });

interface Rig { g: TunnelGuard; t: FakeTimers; f: FakeFetch; logs: Record<string, unknown>[]; clock: { t: number } }

async function guard(first: FakeAnswer, o: { logBody?: boolean } = {}): Promise<Rig> {
  const t = fakeTimers();
  const f = fakeFetch(first);
  const logs: Record<string, unknown>[] = [];
  const clock = { t: 1_700_000_000_000 };
  const g = startTunnelGuard({ log: (l) => logs.push(l), fetch: f.fetch, timers: t, now: () => clock.t, ...o });
  made.push(g);
  await flush();                                                          // the first probe runs at the start
  return { g, t, f, logs, clock };
}
/** The next probe, answered `answer`. */
async function poll(r: Rig, answer: FakeAnswer): Promise<void> {
  r.f.answer = answer;
  r.clock.t += INTERVAL;
  r.t.run(INTERVAL);
  await flush();
}
const said = (r: Rig, msg: string): number => r.logs.filter((l) => l.msg === msg).length;

describe('DD-1: the constants', () => {
  it('the readiness page is the one address the script and compose give --metrics; a probe a second, its timeout under that', () => {
    expect(TUNNEL_READY_URL).toBe('http://127.0.0.1:20241/ready');
    expect(INTERVAL).toBe(1_000);
    expect(TIMEOUT).toBe(500);
    expect(TIMEOUT).toBeLessThan(INTERVAL);
    expect(BOUND).toBe(75_000);
    expect(TUNNEL_MISSES_TO_REFUSE_ADAPTATION).toBe(2);
  });
});

describe('DD-1: one probe', () => {
  const once = async (answer: FakeAnswer, body?: string, keepBody = false) => {
    const t = fakeTimers();
    const f = fakeFetch(answer);
    if (body !== undefined) f.body = body;
    const p = probeTunnel({ fetch: f.fetch, url: TUNNEL_READY_URL, timeoutMs: TIMEOUT, timers: t, keepBody });
    await flush();
    return { p, t, f };
  };

  it('200 is ready; an answered 503 is not-ready; only the body length leaves the probe, its text only when asked (200 characters)', async () => {
    expect(await (await once(200)).p).toMatchObject({ state: 'ready', status: 200 });
    const long = `{"status":503,"readyConnections":0,"pad":"${'x'.repeat(400)}"}`;
    expect(await (await once(503, long)).p).toEqual({ state: 'not-ready', status: 503, bodyLength: long.length });
    expect(await (await once(503, long, true)).p).toEqual({ state: 'not-ready', status: 503, bodyLength: long.length, body: long.slice(0, 200) });
  });

  it('no answer at all is absent: a refused connection, a fetch that throws before it returns, a hang past the timeout (aborted)', async () => {
    expect(await (await once('refused')).p).toEqual({ state: 'absent', status: null, bodyLength: 0 });
    expect(await (await once('throw')).p).toEqual({ state: 'absent', status: null, bodyLength: 0 });
    const hung = await once('hang');
    let settled = false;
    void hung.p.then(() => { settled = true; });
    await flush();
    expect(settled).toBe(false);                                         // still waiting: the timeout has not fired
    expect(hung.t.run(TIMEOUT)).toBe(1);
    expect(await hung.p).toEqual({ state: 'absent', status: null, bodyLength: 0 });
    expect(hung.f.signals[0]!.aborted).toBe(true);
    expect(hung.t.pending()).toEqual([]);
  });

  it('never throws, whatever the fetch does', async () => {
    for (const a of ['refused', 'throw', 200, 503] as FakeAnswer[]) await expect((await once(a)).p).resolves.toBeTruthy();
  });
});

describe('DD-1 case 1: never answered, inside the start bound -- not placeable', () => {
  it('a refused connection before any answer is not placeable, says nothing each second, and /health says starting', async () => {
    const r = await guard('refused');
    expect(r.g.refusing()).toBe(true);
    for (let i = 0; i < 5; i++) await poll(r, 'refused');
    expect(r.g.refusing()).toBe(true);
    expect(r.logs.map((l) => l.msg)).toEqual([TUNNEL_LOG.start]);        // the start's one line, nothing per probe
    expect(r.g.health()).toMatchObject({ state: 'absent', refuses: true, notUpAtStart: false, noMetrics: false, status: null });
    expect(r.f.calls.every((u) => u === TUNNEL_READY_URL)).toBe(true);
  });

  it('before the first probe has answered at all, not placeable', () => {
    const t = fakeTimers();
    const f = fakeFetch('hang');
    const g = startTunnelGuard({ log: () => undefined, fetch: f.fetch, timers: t, now: () => 0 });
    made.push(g);
    expect(g.refusing()).toBe(true);
    expect(g.health()).toMatchObject({ state: 'starting', refuses: true });
  });
});

describe('DD-1 case 2: never answered by the start bound -- open for the lifetime, one line', () => {
  it('the bound passes with no answer ever: placeable, the one line once, /health noMetrics; still probing', async () => {
    const r = await guard('refused');
    await poll(r, 'refused');
    expect(r.t.run(BOUND)).toBe(1);
    expect(r.g.refusing()).toBe(false);
    expect(said(r, TUNNEL_LOG.open)).toBe(1);
    expect(r.logs.find((l) => l.msg === TUNNEL_LOG.open)).toMatchObject({ level: 'warn', url: TUNNEL_READY_URL });
    for (let i = 0; i < 5; i++) await poll(r, 'refused');
    expect(r.g.refusing()).toBe(false);
    expect(said(r, TUNNEL_LOG.open)).toBe(1);
    expect(r.g.health()).toMatchObject({ refuses: false, noMetrics: true, notUpAtStart: false });
    expect(r.f.calls.length).toBeGreaterThan(5);
  });

  it('case 3 supersedes case 2: a later 503 turns the guard back on (one line, the flag cleared), a 200 then opens it', async () => {
    const r = await guard('refused');
    r.t.run(BOUND);
    expect(r.g.refusing()).toBe(false);
    await poll(r, 503);
    expect(r.g.refusing()).toBe(true);
    expect(said(r, TUNNEL_LOG.backOn)).toBe(1);
    expect(r.logs.slice(-1)[0]).toMatchObject({ msg: TUNNEL_LOG.backOn, state: 'not-ready' });   // that one line only
    expect(r.g.health()).toMatchObject({ noMetrics: false, refuses: true, state: 'not-ready', status: 503 });
    await poll(r, 503);
    expect(said(r, TUNNEL_LOG.backOn)).toBe(1);
    await poll(r, 200);
    expect(r.g.refusing()).toBe(false);
    expect(said(r, TUNNEL_LOG.backOn)).toBe(1);
  });
});

describe('DD-1 case 3: answered once -- a tunnel host', () => {
  it('after one 503, a refused connection keeps it not placeable', async () => {
    const r = await guard(503);
    expect(r.g.refusing()).toBe(true);
    await poll(r, 'refused');
    expect(r.g.refusing()).toBe(true);
    await poll(r, 'refused');
    expect(r.g.refusing()).toBe(true);
  });

  it('after a 200: one miss rides (placeable), the second in a row refuses, a 200 reopens at once', async () => {
    const r = await guard(200);
    expect(r.g.refusing()).toBe(false);
    await poll(r, 'refused');
    expect(r.g.refusing()).toBe(false);                                  // one lost poll between 200s: still placeable
    await poll(r, 200);
    expect(r.g.refusing()).toBe(false);
    expect(said(r, TUNNEL_LOG.noAnswer)).toBe(0);
    for (let i = 0; i < TUNNEL_MISSES_TO_REFUSE_ADAPTATION; i++) await poll(r, 'refused');
    expect(r.g.refusing()).toBe(true);
    expect(said(r, TUNNEL_LOG.noAnswer)).toBe(1);
    expect(r.g.health()).toMatchObject({ state: 'absent', refuses: true, misses: TUNNEL_MISSES_TO_REFUSE_ADAPTATION });
    await poll(r, 200);
    expect(r.g.refusing()).toBe(false);
    expect(said(r, TUNNEL_LOG.ready)).toBe(2);                           // the first 200, and this one
  });

  it('a hang past the timeout counts as a miss, as a refused connection does', async () => {
    const r = await guard(200);
    for (let i = 0; i < TUNNEL_MISSES_TO_REFUSE_ADAPTATION; i++) {
      r.f.answer = 'hang';
      r.t.run(INTERVAL);
      await flush();
      expect(r.t.run(TIMEOUT)).toBe(1);
      await flush();
    }
    expect(r.g.refusing()).toBe(true);
  });

  it('a non-200 refuses on the first one, no debounce; 200 reopens; one line per change, never one per probe', async () => {
    const r = await guard(200);
    await poll(r, 503);
    expect(r.g.refusing()).toBe(true);
    for (let i = 0; i < 5; i++) await poll(r, 503);
    expect(said(r, TUNNEL_LOG.notReady)).toBe(1);
    await poll(r, 200);
    expect(r.g.refusing()).toBe(false);
    for (let i = 0; i < 5; i++) await poll(r, 200);
    expect(said(r, TUNNEL_LOG.ready)).toBe(2);
    expect(r.logs.find((l) => l.msg === TUNNEL_LOG.notReady)).toMatchObject({ level: 'warn', status: 503 });
  });

  it('the health surface: the state, since when (ISO), the last status -- and no body', async () => {
    const r = await guard(200);
    const at = r.clock.t;
    await poll(r, 200);
    expect(r.g.health()).toMatchObject({ state: 'ready', since: new Date(at).toISOString(), refuses: false, status: 200 });
    expect(r.g.health()).not.toHaveProperty('body');
    await poll(r, 503);
    expect(r.g.health()).toMatchObject({ state: 'not-ready', since: new Date(r.clock.t).toISOString(), refuses: true, status: 503 });
    expect(Object.keys(r.g.health()).sort()).toEqual(['misses', 'noMetrics', 'notUpAtStart', 'refuses', 'since', 'state', 'status']);
  });

  it('the review F1 as ruled: nothing of the body leaves by default -- not /health, not the log; the change line has the status and the length', async () => {
    const r = await guard(200);
    r.f.body = SECRET_BODY;
    await poll(r, 503);
    for (let i = 0; i < 3; i++) await poll(r, 503);
    const everything = JSON.stringify(r.g.health()) + JSON.stringify(r.logs);
    for (const piece of [CONNECTOR, MARKER, 'connectorId']) expect(everything, piece).not.toContain(piece);
    expect(r.g.health()).not.toHaveProperty('body');
    expect(r.logs.filter((l) => l.msg === TUNNEL_LOG.notReady)).toEqual([{ level: 'warn', msg: TUNNEL_LOG.notReady, status: 503, bodyLength: SECRET_BODY.length }]);
  });

  it('DOOR_TUNNEL_DEBUG_BODY on: the change line alone carries the first 200 characters; /health still none of it', async () => {
    const r = await guard(200, { logBody: true });
    r.f.body = SECRET_BODY;
    await poll(r, 503);
    for (let i = 0; i < 3; i++) await poll(r, 503);
    expect(r.logs.filter((l) => l.msg === TUNNEL_LOG.notReady)).toEqual([
      { level: 'warn', msg: TUNNEL_LOG.notReady, status: 503, bodyLength: SECRET_BODY.length, body: SECRET_BODY.slice(0, 200) },
    ]);
    expect(r.logs.filter((l) => JSON.stringify(l).includes(CONNECTOR))).toHaveLength(1);   // that line only, not one a probe
    const h = JSON.stringify(r.g.health());
    for (const piece of [CONNECTOR, MARKER, 'connectorId']) expect(h, piece).not.toContain(piece);
  });
});

describe('DD-1 rule (b): the start bound has a line', () => {
  it('answered but never 200 by the bound: ONE line, /health notUpAtStart; at the first 200 ONE recovery line', async () => {
    const r = await guard(503);
    await poll(r, 503);
    r.t.run(BOUND);
    expect(said(r, TUNNEL_LOG.notUp)).toBe(1);
    expect(r.g.refusing()).toBe(true);
    expect(r.g.health()).toMatchObject({ notUpAtStart: true, noMetrics: false, refuses: true });
    for (let i = 0; i < 5; i++) await poll(r, 503);
    expect(said(r, TUNNEL_LOG.notUp)).toBe(1);
    const before = r.logs.length;
    await poll(r, 200);
    expect(r.g.refusing()).toBe(false);
    expect(r.logs.slice(before).map((l) => l.msg)).toEqual([TUNNEL_LOG.cameUp]);   // one line, not a second "ready" beside it
    expect(r.g.health()).toMatchObject({ notUpAtStart: false });
  });

  it('a 200 before the bound: no start line at the bound', async () => {
    const r = await guard(200);
    r.t.run(BOUND);
    expect(said(r, TUNNEL_LOG.notUp)).toBe(0);
    expect(said(r, TUNNEL_LOG.open)).toBe(0);
    expect(r.g.refusing()).toBe(false);
  });
});

describe('the review F3: three timing cases', () => {
  it('the start bound firing in the same turn as the first answer: the open line, then the back-on line; case 3 holds', async () => {
    const r = await guard('refused');
    r.f.answer = 503;
    r.t.run(INTERVAL);                                                   // the probe starts; its answer is a microtask away
    r.t.run(BOUND);                                                      // the bound fires in this same turn, first
    await flush();
    const lines = r.logs.map((l) => l.msg).filter((m) => m === TUNNEL_LOG.open || m === TUNNEL_LOG.backOn);
    expect(lines).toEqual([TUNNEL_LOG.open, TUNNEL_LOG.backOn]);
    expect(r.g.refusing()).toBe(true);
    expect(r.g.health()).toMatchObject({ state: 'not-ready', noMetrics: false, notUpAtStart: true, status: 503 });
  });

  it('a body that never arrives is cut at the probe timeout: the status decides (body length 0) and the loop goes on', async () => {
    const r = await guard(503);
    r.f.answer = 'hang-body';
    r.t.run(INTERVAL);
    await flush();
    expect(r.t.pending()).toContain(TIMEOUT);                            // the body read still waits, on the same timeout
    expect(r.t.pending()).not.toContain(INTERVAL);
    expect(r.t.run(TIMEOUT)).toBe(1);
    await flush();
    expect(r.g.health()).toMatchObject({ state: 'ready', status: 200, refuses: false });
    expect(r.logs.filter((l) => l.msg === TUNNEL_LOG.ready).at(-1)).toMatchObject({ status: 200, bodyLength: 0 });
    expect(r.t.pending()).toContain(INTERVAL);                           // not stalled: the next probe is scheduled
    await poll(r, 503);
    expect(r.g.refusing()).toBe(true);
  });

  it('probes never overlap: with a fetch that answers late, at most one is in flight over several intervals', async () => {
    const r = await guard(200);
    const inFlight = (): number => r.f.signals.filter((s) => !s.aborted).length;
    expect(inFlight()).toBe(0);
    r.f.answer = 'hang';
    for (let i = 0; i < 5; i++) {
      const calls = r.f.calls.length;
      expect(r.t.run(INTERVAL)).toBe(1);
      await flush();
      expect(r.f.calls.length).toBe(calls + 1);
      expect(inFlight()).toBe(1);
      expect(r.t.run(INTERVAL)).toBe(0);                                 // nothing is due while the probe is in flight
      await flush();
      expect(r.f.calls.length).toBe(calls + 1);
      expect(r.t.run(TIMEOUT)).toBe(1);
      await flush();
      expect(inFlight()).toBe(0);
    }
  });
});

describe('DD-1: the guard stops cleanly', () => {
  it('stop: no timer left, no further probe; a probe that answers after the stop changes nothing; a second stop is harmless', async () => {
    const r = await guard(200);
    r.f.answer = 'hang';
    r.t.run(INTERVAL);
    await flush();
    const calls = r.f.calls.length;
    r.g.stop();
    r.g.stop();
    expect(r.t.pending().filter((ms) => ms !== TIMEOUT)).toEqual([]);   // the bound and the next probe gone
    r.t.run(TIMEOUT);                                                   // the hung probe ends after the stop
    await flush();
    expect(r.t.pending()).toEqual([]);
    expect(r.f.calls.length).toBe(calls);
    expect(r.g.refusing()).toBe(false);
  });

  it('a log that throws does not stop the guard', async () => {
    const t = fakeTimers();
    const f = fakeFetch(503);
    const g = startTunnelGuard({ log: () => { throw new Error('log'); }, fetch: f.fetch, timers: t, now: () => 0 });
    made.push(g);
    await flush();
    f.answer = 200;
    t.run(INTERVAL);
    await flush();
    expect(g.refusing()).toBe(false);
  });
});

/**
 * The owner's choice for #785 (2026-11-12, relayed by the main controller: "Land it switched off"): the guard ships OFF
 * by default on every tier and an operator switches it on with `DOOR_TUNNEL_GUARD=on`; no live check of cloudflared's
 * `/ready` stands behind a default-on yet. Rule (a) as first carried (on by default on a community host) is replaced.
 */
describe('DD-2 rule (a): the guard is on only where an operator switched it on', () => {
  it('unset or empty: OFF on a community host and on ours; `on` turns it on and `off` off on either tier; anything else names the variable', () => {
    expect(TUNNEL_GUARD_ENV).toBe('DOOR_TUNNEL_GUARD');
    expect(tunnelGuardOn(undefined, 'community')).toEqual({ on: false });
    expect(tunnelGuardOn('', 'community')).toEqual({ on: false });
    expect(tunnelGuardOn(undefined, 'trusted')).toEqual({ on: false });
    expect(tunnelGuardOn('', 'trusted')).toEqual({ on: false });
    expect(tunnelGuardOn('on', 'community')).toEqual({ on: true });
    expect(tunnelGuardOn('off', 'community')).toEqual({ on: false });
    expect(tunnelGuardOn('on', 'trusted')).toEqual({ on: true });
    expect(tunnelGuardOn('off', 'trusted')).toEqual({ on: false });
    for (const bad of ['yes', 'ON', '1', 'true']) expect(tunnelGuardOn(bad, 'community')).toMatchObject({ error: expect.stringMatching(/^DOOR_TUNNEL_GUARD/) });
  });

  it('DOOR_TUNNEL_DEBUG_BODY: off unset or empty or off, on only for on; anything else names the variable', () => {
    expect(TUNNEL_DEBUG_BODY_ENV).toBe('DOOR_TUNNEL_DEBUG_BODY');
    expect(tunnelDebugBodyOn(undefined)).toEqual({ on: false });
    expect(tunnelDebugBodyOn('')).toEqual({ on: false });
    expect(tunnelDebugBodyOn('off')).toEqual({ on: false });
    expect(tunnelDebugBodyOn('on')).toEqual({ on: true });
    for (const bad of ['yes', 'ON', '1', 'true']) expect(tunnelDebugBodyOn(bad)).toMatchObject({ error: expect.stringMatching(/^DOOR_TUNNEL_DEBUG_BODY/) });
  });
});
