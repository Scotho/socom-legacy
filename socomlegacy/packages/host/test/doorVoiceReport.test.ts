import { afterEach, describe, expect, it } from 'vitest';
import { createServer, get, request, type IncomingMessage, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { DOOR_VOICE_REPORTS_IN_FLIGHT_ADAPTATION, DOOR_VOICE_REPORT_WAIT_MS_ADAPTATION, doorEnv, startDoor, type Door, type DoorOptions } from '../src/door';
import type { ClientRequest } from 'node:http';
import { VOICE_REPORT_BODY_MAX_BYTES, VOICE_REPORT_PATH } from '../../match/src/reportBounds';

/**
 * SA-7d VOICE-REPORT-DOOR (the server split; product track, a playtest instrument with no original): a placed game's page
 * posts its voice counters to `POST /g/<id>/dev/voice-report` on its door, and the door forwards them to that game's
 * process at its own `/dev/voice-report` -- only with `VOICE_REPORT=1`, after the address's bucket, the Origin checked,
 * the body bounded (`VOICE_REPORT_BODY_MAX_BYTES`, match's), with exactly one `X-Forwarded-For`: the door's reading of the
 * client. A loopback HTTP server stands in for the match process and records what reaches it; everything on port 0.
 */

const doors: Door[] = [];
const fakes: Server[] = [];
afterEach(async () => {
  for (const d of doors.splice(0)) await d.stop();
  for (const s of fakes.splice(0)) await new Promise<void>((r) => s.close(() => r()));
});

interface Got { method: string; url: string; raw: string[]; body: string }

/** The match process's stand-in: answers `status` (or never, `hang`), recording each request. */
async function fakeProcess(o: { status?: number; hang?: boolean } = {}): Promise<{ port: number; got: Got[] }> {
  const got: Got[] = [];
  const s = createServer((req: IncomingMessage, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c: string) => { body += c; });
    req.on('end', () => {
      got.push({ method: req.method ?? '', url: req.url ?? '', raw: [...req.rawHeaders], body });
      if (o.hang) return;
      res.writeHead(o.status ?? 204);
      res.end();
    });
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  fakes.push(s);
  const a = s.address();
  return { port: typeof a === 'object' && a ? a.port : 0, got };
}

const door = async (o: Partial<DoorOptions> = {}): Promise<Door> => {
  // fronts [] (as door.test's direct client): the test's own loopback peer is the client, not a front
  const d = await startDoor({ port: 0, host: '127.0.0.1', log: () => undefined, fronts: [], voiceReport: true, ...o });
  doors.push(d);
  return d;
};

/** A POST to the door: the status, and nothing else (the report's answer has no body). */
function post(d: Door, path: string, o: { body?: string | Buffer; headers?: Record<string, string>; method?: string; chunked?: boolean } = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const body = o.body ?? '{"kind":"voice"}';
    const headers: Record<string, string> = { 'content-type': 'text/plain;charset=UTF-8', ...(o.chunked ? {} : { 'content-length': String(Buffer.byteLength(body)) }), ...o.headers };
    const req = request({ host: '127.0.0.1', port: d.port, path, method: o.method ?? 'POST', headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
    req.on('error', reject);
    if (o.chunked) { req.write(body); req.end(); } else req.end(body);
  });
}

const metric = (d: Door, reason: string): Promise<number> => new Promise((resolve, reject) => {
  get({ host: '127.0.0.1', port: d.port, path: '/metrics' }, (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (c: string) => { text += c; });
    res.on('end', () => resolve(Number(new RegExp(`^s2u_door_refused_total\\{reason="${reason}"\\} (\\d+)$`, 'm').exec(text)?.[1] ?? NaN)));
  }).on('error', reject);
});

async function freePort(): Promise<number> {
  const s = createNetServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const a = s.address();
  const port = typeof a === 'object' && a ? a.port : 0;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

const ROUTE = `/g/42${VOICE_REPORT_PATH}`;

describe('SA-7d: the door forwards a placed game\'s voice report to its process', () => {
  it('forwards the POST to the process\'s /dev/voice-report: one X-Forwarded-For (the door\'s reading) first, the page\'s proxy headers dropped, the Origin and the body passed; the 204 relayed', async () => {
    const p = await fakeProcess();
    const d = await door({ allowedOrigins: ['https://site.test'] });
    d.route(42, p.port);
    const status = await post(d, ROUTE, { headers: { origin: 'https://site.test', 'x-forwarded-for': '198.51.100.9', 'x-real-ip': '198.51.100.9' } });
    expect(status).toBe(204);
    expect(p.got).toHaveLength(1);
    const g = p.got[0]!;
    expect([g.method, g.url, g.body]).toEqual(['POST', VOICE_REPORT_PATH, '{"kind":"voice"}']);
    const names = g.raw.filter((_, i) => i % 2 === 0).map((n) => n.toLowerCase());
    expect(names[0]).toBe('x-forwarded-for');
    expect(g.raw[1]).toBe('127.0.0.1');
    expect(names.filter((n) => n === 'x-forwarded-for')).toHaveLength(1);
    expect(names).not.toContain('x-real-ip');
    expect(g.raw[names.indexOf('origin') * 2 + 1]).toBe('https://site.test');
  });

  it('relays the process\'s refusals (409 no such seat, 429 too soon)', async () => {
    for (const code of [409, 429]) {
      const p = await fakeProcess({ status: code });
      const d = await door();
      d.route(42, p.port);
      expect(await post(d, ROUTE)).toBe(code);
    }
  });

  it('without VOICE_REPORT: 404, nothing forwarded (as the process\'s own path is off)', async () => {
    const p = await fakeProcess();
    const d = await door({ voiceReport: false });
    d.route(42, p.port);
    expect(await post(d, ROUTE)).toBe(404);
    expect(p.got).toHaveLength(0);
  });

  it('not a POST 405; another page\'s Origin 403 (counted origin); an unknown game 404', async () => {
    const p = await fakeProcess();
    const d = await door({ allowedOrigins: ['https://site.test'] });
    d.route(42, p.port);
    expect(await post(d, ROUTE, { method: 'PUT', headers: { origin: 'https://site.test' } })).toBe(405);
    expect(await post(d, ROUTE, { headers: { origin: 'https://other.test' } })).toBe(403);
    expect(await metric(d, 'origin')).toBe(1);
    expect(await post(d, `/g/43${VOICE_REPORT_PATH}`, { headers: { origin: 'https://site.test' } })).toBe(404);
    expect(p.got).toHaveLength(0);
  });

  it('a body past VOICE_REPORT_BODY_MAX_BYTES: 413, declared or streamed, nothing past the bound forwarded (counted body)', async () => {
    const p = await fakeProcess();
    const d = await door();
    d.route(42, p.port);
    const big = 'x'.repeat(VOICE_REPORT_BODY_MAX_BYTES + 1);
    expect(await post(d, ROUTE, { body: big })).toBe(413);
    expect(p.got).toHaveLength(0);
    expect(await post(d, ROUTE, { body: big, chunked: true })).toBe(413);
    expect(p.got.every((g) => g.body.length <= VOICE_REPORT_BODY_MAX_BYTES)).toBe(true);
    expect(await metric(d, 'body')).toBe(2);
    expect(await post(d, ROUTE, { body: 'x'.repeat(VOICE_REPORT_BODY_MAX_BYTES) })).toBe(204);
  });

  it('the process gone: 502 (counted upstream); silent past the wait: 504', async () => {
    const d = await door({ voiceReportWaitMs: 200 });
    d.route(42, await freePort());
    expect(await post(d, ROUTE)).toBe(502);
    expect(await metric(d, 'upstream')).toBe(1);
    const slow = await fakeProcess({ hang: true });
    d.route(44, slow.port);
    expect(await post(d, `/g/44${VOICE_REPORT_PATH}`)).toBe(504);
    expect(DOOR_VOICE_REPORT_WAIT_MS_ADAPTATION).toBe(5000);
  });

  it('every report spends the address\'s request bucket: past it 429, nothing forwarded', async () => {
    const p = await fakeProcess();
    const d = await door({ limits: { httpRate: 0.001, httpBurst: 2 } });
    d.route(42, p.port);
    expect([await post(d, ROUTE), await post(d, ROUTE), await post(d, ROUTE)]).toEqual([204, 204, 429]);
    expect(p.got).toHaveLength(2);
  });

  it('doorEnv reads VOICE_REPORT (the variable every match process gets): 1 on, anything else off', () => {
    expect(doorEnv({ VOICE_REPORT: '1' }).voiceReport).toBe(true);
    expect(doorEnv({ VOICE_REPORT: '0' })).not.toHaveProperty('voiceReport');   // the review's F3: off leaves doorEnv's shape as it was
    expect(doorEnv({})).not.toHaveProperty('voiceReport');
  });
});

describe('SA-7d review F1: reports in flight are capped; an aborted page lets the process go at once', () => {
  /** A report whose body is held open: its first bytes sent, the rest never -- the request left in flight. */
  function held(d: Door, path: string): { req: ClientRequest; status: Promise<number> } {
    let req!: ClientRequest;
    const status = new Promise<number>((resolve) => {
      req = request({ host: '127.0.0.1', port: d.port, path, method: 'POST', headers: { 'content-type': 'text/plain', 'content-length': '100' } },
        (res) => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
      req.on('error', () => resolve(-1));
      req.write('x'.repeat(10));
    });
    return { req, status };
  }

  it('past the per-address cap a report is refused 503 (counted in_flight) while the held one stays; the cap frees when it ends', async () => {
    const p = await fakeProcess();
    const d = await door({ voiceReportsInFlight: { perAddress: 1, total: 8 } });
    d.route(42, p.port);
    const one = held(d, ROUTE);
    await new Promise((r) => setTimeout(r, 100));
    expect(await post(d, ROUTE)).toBe(503);
    expect(await metric(d, 'in_flight')).toBe(1);
    one.req.end('x'.repeat(90));
    expect(await one.status).toBe(204);
    expect(await post(d, ROUTE)).toBe(204);
  });

  it('the per-door total caps reports from every address together', async () => {
    const p = await fakeProcess();
    const d = await door({ voiceReportsInFlight: { perAddress: 8, total: 1 } });
    d.route(42, p.port);
    const one = held(d, ROUTE);
    await new Promise((r) => setTimeout(r, 100));
    expect(await post(d, ROUTE)).toBe(503);
    one.req.destroy();
  });

  it('a page that aborts mid-body: the upstream request to the process ends at once, not at the wait', async () => {
    const closedAt: number[] = [];
    const s = createServer((req) => { req.resume(); req.on('close', () => { closedAt.push(Date.now()); }); });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    fakes.push(s);
    const a = s.address();
    const d = await door();
    d.route(42, typeof a === 'object' && a ? a.port : 0);
    const one = held(d, ROUTE);
    await new Promise((r) => setTimeout(r, 150));
    const abortedAt = Date.now();
    one.req.destroy();
    const end = Date.now() + 2000;
    while (closedAt.length === 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    expect(closedAt).toHaveLength(1);
    expect(closedAt[0]! - abortedAt).toBeLessThan(1000);      // the wait is DOOR_VOICE_REPORT_WAIT_MS_ADAPTATION, 5 s
  });

  it('the in-flight cap defaults are named, with reasons', () => {
    expect(DOOR_VOICE_REPORTS_IN_FLIGHT_ADAPTATION).toEqual({ perAddress: 4, total: 32 });
  });
});
