import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { AssetSource } from '@s2u/archive';
import { PROTOCOL_VERSION } from '../../viewer/src/sim';
import { MatchServer, type StandingSeats } from '../src/server';

/**
 * SA-29's re-check M1 (product track: our match server's hardening, an adaptation): a hello held for its token's key
 * (`StandingSeats.awaitKey`, `ForgeJoin.awaitKey`) is judged again after the wait, outside the socket's own message
 * handler -- a throw there costs that connection a strike, as a throw inside the handler does, never an unhandled
 * rejection (which ends the process, and every room on it). A standing room's seats doubled here: the key's wait
 * answered at once, the judgment after it throwing. No disc is read (the hello throws before any room is made).
 */

const source: AssetSource = { list: async () => ['RUN/MP2.ZDB'], read: async () => { throw new Error('no disc here'); } };

const servers: MatchServer[] = [];
const rejections: unknown[] = [];
const onRejection = (e: unknown): void => { rejections.push(e); };
afterEach(async () => {
  process.off('unhandledRejection', onRejection);
  for (const s of servers.splice(0)) await s.stop();
});

const counter = (server: MatchServer, limit: string): number =>
  Number(new RegExp(`^s2u_limit_total\\{limit="${limit}"\\} (\\d+)$`, 'm').exec(server.metrics())?.[1] ?? NaN);

describe("SA-29's re-check M1: the judgment after a key's wait", () => {
  it('throws: one strike and a "frame threw" line -- no unhandled rejection, the socket and the process stay', async () => {
    process.on('unhandledRejection', onRejection);
    const log: Record<string, unknown>[] = [];
    let judged = 0;
    const standing: StandingSeats = {
      awaitKey: () => Promise.resolve(),
      seat: () => { judged++; throw new Error('the judgment threw'); },
    };
    const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: ['MP2'], room: {}, log: (e) => { log.push(e as Record<string, unknown>); }, standing });
    servers.push(server);
    const port = await server.start();
    const before = counter(server, 'frame_rate');
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    let closed: number | null = null;
    ws.on('close', (code) => { closed = code; });
    await new Promise<void>((ok, fail) => { ws.on('open', () => ok()); ws.on('error', fail); });
    ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, map: 'MP2', rules: 'classic', token: 'a.b.c' }));
    const end = Date.now() + 5_000;
    while (judged === 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 100));
    expect(judged).toBe(1);
    expect(rejections).toEqual([]);
    expect(log).toContainEqual(expect.objectContaining({ level: 'warn', msg: 'frame threw' }));
    expect(counter(server, 'frame_rate') - before).toBe(1);
    expect(closed).toBeNull();
    ws.terminate();
  });
});
