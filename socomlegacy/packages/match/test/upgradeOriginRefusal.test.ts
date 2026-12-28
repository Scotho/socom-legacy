import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { AssetSource } from '@s2u/archive';
import { MatchServer, type ServerOptions } from '../src/server';

/**
 * LATER 110 (product track: our match server's hardening, OT.R26; no game value, the game's behaviour is unchanged).
 * An upgrade refused for its `Origin` (403) is an HTTP request like any other: it takes the address's request bucket
 * first (an unpublished note's one limiter for every path, NET-STORE's upgrade bucket), so a flood of wrong-origin
 * upgrades from one address is metered like any request and is never bucket-free; each is counted `upgrade_origin` on
 * /metrics, and the `refused` / `origin` log line is written at most once a window (`resetRates`, once a second), so
 * the log's volume is bounded however many arrive (one line a window for the whole server: the counter keeps the
 * volume, the line is a sample). Behind a proxy the bucket keys on the forwarded client, as every request's does.
 */

const source: AssetSource = { list: async () => ['RUN/MP2.ZDB'], read: async () => { throw new Error('no disc here'); } };

const ALLOWED = 'https://allowed.example';
const OTHER = 'https://other.example';

async function withServer(extra: Partial<ServerOptions>, body: (port: number, server: MatchServer, log: Record<string, unknown>[]) => Promise<void>): Promise<void> {
  const log: Record<string, unknown>[] = [];
  const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => { log.push(e as Record<string, unknown>); }, allowedOrigins: [ALLOWED], ...extra });
  const port = await server.start();
  try { await body(port, server, log); } finally { await server.stop(); }
}

/** The upgrade's answer: 'open', or the HTTP status it was refused with. */
const upgrade = (port: number, origin?: string, forwardedFor?: string): Promise<'open' | number> => new Promise((ok) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
    ...(origin ? { origin } : {}), ...(forwardedFor ? { headers: { 'x-forwarded-for': forwardedFor } } : {}),
  });
  ws.on('open', () => { ws.terminate(); ok('open'); });
  ws.on('unexpected-response', (_req, res) => { ok(res.statusCode ?? 0); ws.terminate(); });
  ws.on('error', () => undefined);
});

const counter = (server: MatchServer, limit: string): number =>
  Number(new RegExp(`^s2u_limit_total\\{limit="${limit}"\\} (\\d+)$`, 'm').exec(server.metrics())?.[1] ?? NaN);

const originLines = (log: Record<string, unknown>[]): number => log.filter((e) => e['msg'] === 'refused' && e['reason'] === 'origin').length;

describe('LATER 110: an origin-refused upgrade is metered and its log bounded', () => {
  it('a flood of wrong-origin upgrades from one address spends its request bucket: past the burst they are refused 503 (http_rate), never bucket-free', async () => {
    await withServer({ limits: { httpRate: 0.001, httpBurst: 3 } }, async (port, server) => {
      const answers: ('open' | number)[] = [];
      for (let i = 0; i < 10; i++) answers.push(await upgrade(port, OTHER));
      expect(answers.slice(0, 3)).toEqual([403, 403, 403]);
      expect(answers.slice(3)).toEqual(Array(7).fill(503));
      expect(counter(server, 'upgrade_origin')).toBe(3);
      expect(counter(server, 'http_rate')).toBe(7);
    });
  });

  it('the origin refusals share the bucket with every request from the address: an allowed page\'s upgrade after them is refused 503', async () => {
    await withServer({ limits: { httpRate: 0.001, httpBurst: 2 } }, async (port) => {
      expect(await upgrade(port, OTHER)).toBe(403);
      expect(await upgrade(port, OTHER)).toBe(403);
      expect(await upgrade(port, ALLOWED)).toBe(503);
    });
  });

  it('behind a proxy (trustProxy) the bucket keys on the forwarded client, as before: one client\'s flood leaves another\'s bucket whole', async () => {
    await withServer({ trustProxy: true, limits: { httpRate: 0.001, httpBurst: 2 } }, async (port) => {
      expect([await upgrade(port, OTHER, '198.51.100.1'), await upgrade(port, OTHER, '198.51.100.1'), await upgrade(port, OTHER, '198.51.100.1')]).toEqual([403, 403, 503]);
      expect(await upgrade(port, OTHER, '198.51.100.2')).toBe(403);
      expect(await upgrade(port, ALLOWED, '198.51.100.2')).toBe('open');
    });
  });

  it('each origin refusal is counted, the refused line written at most once a window (resetRates opens the next)', async () => {
    await withServer({}, async (port, server, log) => {
      for (let i = 0; i < 6; i++) expect(await upgrade(port, OTHER)).toBe(403);
      expect(counter(server, 'upgrade_origin')).toBe(6);
      expect(originLines(log)).toBe(1);
      server.resetRates();
      expect(await upgrade(port, OTHER)).toBe(403);
      expect(await upgrade(port, OTHER)).toBe(403);
      expect(counter(server, 'upgrade_origin')).toBe(8);
      expect(originLines(log)).toBe(2);
    });
  });

  it('unchanged: the allowed page and a client with no Origin open; no origin list lets every Origin through', async () => {
    await withServer({}, async (port, server) => {
      expect(await upgrade(port, ALLOWED)).toBe('open');
      expect(await upgrade(port)).toBe('open');
      expect(counter(server, 'upgrade_origin')).toBe(0);
    });
    await withServer({ allowedOrigins: [] }, async (port) => {
      expect(await upgrade(port, OTHER)).toBe('open');
    });
  });
});
