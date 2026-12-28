import { afterEach, describe, expect, it } from 'vitest';
import { createServer as createNetServer, type Server, type Socket } from 'node:net';
import { DOOR_UPSTREAM_ANSWER_MS_ADAPTATION, startDoor, type Door } from '../src/door';
import { attempt, startStubMatch, type StubMatch } from './helpers/stubMatch';

/**
 * WM-43a (LATER 367, the release review's M4; product track, an adaptation with no original): the door's splice gives up on
 * a game's process that takes the connection and never answers the upgrade -- a hung process (its event loop blocked)
 * still has its kernel complete the loopback handshake into the listen backlog, so the hang is "connected, no answer".
 * The page is told 504 before the handshake, counted under the existing `upstream` refusal, and the link let go. Over the
 * loopback, port 0; every server here is the test's own and stopped by it.
 */

const doors: Door[] = [];
const stubs: StubMatch[] = [];
const silent: { server: Server; sockets: Set<Socket> }[] = [];

afterEach(async () => {
  for (const d of doors.splice(0)) await d.stop();
  for (const s of stubs.splice(0)) await s.stop();
  for (const s of silent.splice(0)) {
    for (const k of s.sockets) k.destroy();
    await new Promise<void>((ok) => s.server.close(() => ok()));
  }
});

/** A process that takes every connection and never writes a byte (the hung match process, as the door sees it). */
async function silentProcess(): Promise<{ port: number; taken: () => number }> {
  const sockets = new Set<Socket>();
  let taken = 0;
  const server = createNetServer((s) => { taken++; sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => undefined); });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  silent.push({ server, sockets });
  return { port: (server.address() as { port: number }).port, taken: () => taken };
}

describe('the door\'s answer wait (DOOR_UPSTREAM_ANSWER_MS_ADAPTATION)', () => {
  it('is 10 s, a named adaptation', () => {
    expect(DOOR_UPSTREAM_ANSWER_MS_ADAPTATION).toBe(10_000);
  });

  it('a process that takes the connection and never answers: the page told 504 within the wait, counted upstream, let go', async () => {
    const logs: Record<string, unknown>[] = [];
    const d = await startDoor({ port: 0, host: '127.0.0.1', log: (e) => logs.push(e), upstreamAnswerMs: 150 });
    doors.push(d);
    const p = await silentProcess();
    d.route(5, p.port);
    const t0 = Date.now();
    const r = await Promise.race([
      attempt(`ws://127.0.0.1:${d.port}/g/5`),
      new Promise<'hung'>((ok) => setTimeout(() => ok('hung'), 3_000)),
    ]);
    expect(r).toEqual({ kind: 'refused', status: 504 });
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(p.taken()).toBe(1);
    expect(d.stats().refused.upstream).toBe(1);
    expect(d.stats().sockets).toBe(0);
    expect(logs.filter((l) => l['level'] === 'warn' && /did not answer in time/.test(String(l['msg'])))).toHaveLength(1);
  });

  it('a process that answers in time is spliced as before (the wait never fires on a live link)', async () => {
    const d = await startDoor({ port: 0, host: '127.0.0.1', log: () => undefined, upstreamAnswerMs: 150 });
    doors.push(d);
    const s = await startStubMatch('alive');
    stubs.push(s);
    d.route(6, s.port);
    const r = await attempt(`ws://127.0.0.1:${d.port}/g/6`);
    expect(r.kind).toBe('open');
    // held open past the wait: still open, nothing refused
    await new Promise((ok) => setTimeout(ok, 400));
    if (r.kind === 'open') { expect(r.ws.readyState).toBe(r.ws.OPEN); r.ws.close(); }
    expect(d.stats().refused.upstream).toBe(0);
  });
});
