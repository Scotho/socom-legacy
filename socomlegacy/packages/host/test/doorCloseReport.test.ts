import { afterEach, describe, expect, it } from 'vitest';
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import { doorEnv, startDoor, type Door, type DoorOptions } from '../src/door';
import { CLOSE_REPORT_BODY_MAX_BYTES, CLOSE_REPORT_PATH, VOICE_REPORT_PATH } from '../../match/src/reportBounds';

/**
 * LATER 62 (CLOSE_REPORT_ADAPTATION; a development and playtest instrument with no original, off by default on the server
 * and the door, never on in a release): a placed game's page posts why its match ended and its socket's close code to
 * `POST /g/<id>/dev/close-report` on its door, and the door forwards it to that game's process at its own
 * `/dev/close-report` -- only with the host's `CLOSE_REPORT=1`, as SA-7d forwards the voice report (the same Origin
 * check, in-flight caps and one `X-Forwarded-For`); off, the path answers as an unknown one (404, nothing counted). A
 * loopback HTTP server stands in for the match process; everything on port 0.
 */

const doors: Door[] = [];
const fakes: Server[] = [];
afterEach(async () => {
  for (const d of doors.splice(0)) await d.stop();
  for (const s of fakes.splice(0)) await new Promise<void>((r) => s.close(() => r()));
});

async function fakeProcess(status = 204): Promise<{ port: number; got: { url: string; body: string; xff: string | undefined }[] }> {
  const got: { url: string; body: string; xff: string | undefined }[] = [];
  const s = createServer((req: IncomingMessage, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c: string) => { body += c; });
    req.on('end', () => {
      const xff = req.headers['x-forwarded-for'];
      got.push({ url: req.url ?? '', body, xff: typeof xff === 'string' ? xff : undefined });
      res.writeHead(status);
      res.end();
    });
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  fakes.push(s);
  const a = s.address();
  return { port: typeof a === 'object' && a ? a.port : 0, got };
}

const door = async (o: Partial<DoorOptions> = {}): Promise<Door> => {
  const d = await startDoor({ port: 0, host: '127.0.0.1', log: () => undefined, fronts: [], closeReport: true, ...o });
  doors.push(d);
  return d;
};

function post(d: Door, path: string, body = '{"kind":"s2u-dev-close-report"}'): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: d.port, path, method: 'POST', headers: { 'content-type': 'text/plain', 'content-length': String(Buffer.byteLength(body)) } },
      (res) => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
    req.on('error', reject);
    req.end(body);
  });
}

const ROUTE = `/g/42${CLOSE_REPORT_PATH}`;

describe('LATER 62: the door forwards a placed game\'s close report to its process', () => {
  it('with CLOSE_REPORT: forwarded to the process\'s /dev/close-report, the door\'s one X-Forwarded-For, the 204 relayed', async () => {
    const p = await fakeProcess();
    const d = await door();
    d.route(42, p.port);
    expect(await post(d, ROUTE)).toBe(204);
    expect(p.got).toEqual([{ url: CLOSE_REPORT_PATH, body: '{"kind":"s2u-dev-close-report"}', xff: '127.0.0.1' }]);
  });

  it('the process\'s refusal relayed (409: no recent close of that seat from that address)', async () => {
    const p = await fakeProcess(409);
    const d = await door();
    d.route(42, p.port);
    expect(await post(d, ROUTE)).toBe(409);
  });

  it('without CLOSE_REPORT: 404, nothing forwarded -- as an unknown path answers; VOICE_REPORT alone opens only its own route', async () => {
    const p = await fakeProcess();
    const off = await door({ closeReport: false, voiceReport: true });
    off.route(42, p.port);
    expect(await post(off, ROUTE)).toBe(404);
    expect(await post(off, `/g/42/dev/no-such-report`)).toBe(404);
    expect(p.got.map((g) => g.url)).toEqual([]);
    expect(await post(off, `/g/42${VOICE_REPORT_PATH}`)).toBe(204);              // its own flag, its own route
    expect(p.got.map((g) => g.url)).toEqual([VOICE_REPORT_PATH]);
  });

  it('a body past CLOSE_REPORT_BODY_MAX_BYTES: 413, nothing forwarded', async () => {
    const p = await fakeProcess();
    const d = await door();
    d.route(42, p.port);
    expect(await post(d, ROUTE, 'x'.repeat(CLOSE_REPORT_BODY_MAX_BYTES + 1))).toBe(413);
    expect(p.got).toHaveLength(0);
  });

  it('doorEnv: CLOSE_REPORT=1 turns it on; unset or anything else, off', () => {
    expect(doorEnv({ CLOSE_REPORT: '1', DOOR_PUBLIC_URL: 'wss://h.play.test' } as never).closeReport).toBe(true);
    expect(doorEnv({ DOOR_PUBLIC_URL: 'wss://h.play.test' } as never).closeReport).toBeUndefined();
    expect(doorEnv({ CLOSE_REPORT: 'yes', DOOR_PUBLIC_URL: 'wss://h.play.test' } as never).closeReport).toBeUndefined();
  });
});
