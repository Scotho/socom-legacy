import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readHostedReplayRow } from '../../central/src/controlLink';
import { TicketKeys, memoryKeyStore } from '../../central/src/tickets';
import { replayId, writeSidecar, type ReplaySidecar } from '../../match/src/replay/sidecar';
import { NODE_REPLAYS_FS } from '../../match/src/replay/sidecarIndex';
import { startDoor, type Door, type DoorOptions } from '../src/door';
import { HOST_REPLAY_STREAMS_ADAPTATION, HostReplays, replayRoute, reportable, rowOf, type ReplayRouteOptions } from '../src/replays';

/**
 * SA-9 P3 (the server split, SA.R9, SA.R21 (d), SA.R24; product track, an adaptation): **the host's replays** -- the
 * index over `<HOST_DATA_DIR>/replays`, the retention's sweep run by the supervisor alone, and the door's
 * `/replays/<id>` behind a replay grant central signed, checked offline. Every refusal is 404, an origin not allowed
 * included; the 200 the file as stored with exactly its headers. Temporary directories and a door on 127.0.0.1 port 0;
 * the grants are signed by central's own `TicketKeys` over a key made here; the names and ids are invented.
 */

const ORIGIN = 'https://site.test';
const ISS = 's2u-central';
const HOST_ID = `host-under-test_${'h'.repeat(27)}`;            // a hostId's form: 43 base64url characters
const A = 918273, B = 918274, STRANGER = 555001;
const BODY = gzipSync(Buffer.from('a closed replay, gzipped whole, kept on the host'));

const dirs: string[] = [];
const tempDir = (): string => { const d = mkdtempSync(join(tmpdir(), 'sa9-host-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const side = (rel: string, over: Partial<ReplaySidecar> = {}): ReplaySidecar => ({
  id: replayId(rel), room: 'game/MP2/7', kind: 'game', map: 'MP2', rules: 'classic', gameType: '5',
  startedAt: '2026-10-18T10:00:00.000Z', endedAt: '2026-10-18T10:20:00.000Z', ticks: 72_000, bytes: BODY.byteLength, reason: 'match-over',
  players: [{ name: 'Alpha One', team: 'seal' }, { name: 'Bravo Two', team: 'terrorist' }], accounts: [A, B], ...over,
});
async function plant(dir: string, rel: string, s: ReplaySidecar | null, body: Uint8Array = BODY): Promise<string> {
  const file = join(dir, ...rel.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
  if (s) await writeSidecar(file, s);
  return file;
}

const R7 = 'game_MP2_7/2026-10-18T10-00-00.000Z.s2r';           // A and B's game
const R8 = 'game_MP2_8/2026-10-18T11-00-00.000Z.s2r';           // B's, the newest
const RD = 'MP2_classic/2026-10-18T09-00-00.000Z.s2r';          // a standing room's: no accounts, never reported
const RG = 'game_MP2_9/2026-10-18T08-00-00.000Z.s2r';           // a game with no stored account (an id 0 only): never reported

describe('SA-9: the host\'s replays (HostReplays)', () => {
  it('one file of three that cannot be read costs that file alone: the other two are listed, it is named with its code, and listed once it reads', async () => {
    const dir = tempDir();
    const R9 = 'game_MP2_7/2026-10-18T12-00-00.000Z.s2r';
    for (const rel of [R7, R8, R9]) await plant(dir, rel, side(rel));
    let fail = `${R9.split('/')[1]}.json`;
    const fs = { ...NODE_REPLAYS_FS, readFile: async (p: string) => { if (fail && p.endsWith(fail)) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return NODE_REPLAYS_FS.readFile(p); } };
    const replays = new HostReplays({ dir, fs });
    const missed: unknown[] = [];
    expect((await replays.rows((u) => missed.push(...u))).map((r) => r.id).sort()).toEqual([replayId(R7), replayId(R8)].sort());
    expect(missed).toEqual([{ path: `${R9}.json`, code: 'EACCES' }]);
    fail = '';
    missed.length = 0;
    expect(await replays.rows((u) => missed.push(...u))).toHaveLength(3);
    expect(missed).toEqual([]);
  });

  it('a directory that cannot be read at all is refused with its code, never an empty inventory', async () => {
    const dir = tempDir();
    await plant(dir, R7, side(R7));
    const replays = new HostReplays({ dir, fs: { ...NODE_REPLAYS_FS, readdir: async () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); } } });
    await expect(replays.rows()).rejects.toThrow('EIO');
  });

  it('reports a game room\'s replays with an account: the sidecar\'s public fields, its accounts and bytes, newest first; never a standing room\'s', async () => {
    const dir = tempDir();
    await plant(dir, R7, side(R7, { result: { round: 3, winner: 'seal', wins: { seal: 2, terrorist: 1 }, matchOver: true } }));
    await plant(dir, R8, side(R8, { room: 'game/MP2/8', startedAt: '2026-10-18T11:00:00.000Z', endedAt: '2026-10-18T11:20:00.000Z', accounts: [0, B] }));
    await plant(dir, RD, side(RD, { room: 'MP2/classic', kind: 'dedicated', accounts: [] }));
    await plant(dir, RG, side(RG, { room: 'game/MP2/9', accounts: [0] }));
    const replays = new HostReplays({ dir });
    const rows = await replays.rows();
    expect(rows.map((r) => r.id)).toEqual([replayId(R8), replayId(R7)]);
    expect(rows[1]).toEqual({
      id: replayId(R7), room: 'game/MP2/7', map: 'MP2', rules: 'classic', startedAt: '2026-10-18T10:00:00.000Z', endedAt: '2026-10-18T10:20:00.000Z',
      ticks: 72_000, players: [{ name: 'Alpha One', team: 'seal' }, { name: 'Bravo Two', team: 'terrorist' }],
      result: { round: 3, winner: 'seal', wins: { seal: 2, terrorist: 1 }, matchOver: true }, accounts: [A, B], bytes: BODY.byteLength,
    });
    // only positive ids: a sidecar holds none below 0 (the recorder adds none, files.ts; `readSidecar` refuses one), and 0 is no account
    expect(rows[0]!.accounts).toEqual([B]);
    expect(await replays.find(replayId(RD))).toBeNull();
    expect(await replays.find(replayId(RG))).toBeNull();
    expect((await replays.find(replayId(R7)))?.side.id).toBe(replayId(R7));
    expect(await replays.find('not-an-id')).toBeNull();
    expect(reportable(side(R7, { kind: 'solo' }))).toBe(false);
    expect(rowOf(side(R7)).accounts).toEqual([A, B]);
    // DAY-VARIANT-REPLAYS: the sidecar's map variant reaches central's hosted row; none when the sidecar has none
    expect(rowOf(side(R7, { variant: 'day' })).variant).toBe('day');
    expect('variant' in rowOf(side(R7))).toBe(false);
  });

  it('retains the Christmas variant through host reporting and central intake for MP72 alone', () => {
    const row = rowOf(side(R7, { map: 'MP72', variant: 'xmas' }));
    expect(readHostedReplayRow(row)?.variant).toBe('xmas');
    expect(readHostedReplayRow({ ...row, map: 'MP5' })?.variant).toBeUndefined();
  });

  it('the directory is made if missing; a sweep past the days deletes the old replay and tells its id, a kept one stays', async () => {
    const dir = join(tempDir(), 'replays');
    const gone: string[][] = [];
    const replays = new HostReplays({ dir, retention: { keepDays: 1 }, onGone: (ids) => gone.push(ids), now: () => Date.parse('2026-10-18T12:00:00.000Z') });
    expect(existsSync(dir)).toBe(true);
    const old = await plant(dir, R7, side(R7, { endedAt: '2026-10-10T10:20:00.000Z' }));
    await plant(dir, R8, side(R8, { room: 'game/MP2/8', endedAt: '2026-10-18T11:20:00.000Z' }));
    replays.sweep();
    replays.sweep();                                                         // asked while one runs: one more after it
    await replays.idle();
    expect(existsSync(old)).toBe(false);
    expect(gone.flat()).toEqual([replayId(R7)]);
    expect((await replays.rows()).map((r) => r.id)).toEqual([replayId(R8)]);
  });
});

// ---- the door's /replays/<id> ----

const doors: Door[] = [];
afterEach(async () => { for (const d of doors.splice(0)) await d.stop(); });

interface Rig { door: Door; replays: HostReplays; keys: TicketKeys; dir: string; logs: Record<string, unknown>[]; refreshes: () => number; clock: { t: number } }

async function rig(o: { route?: Partial<ReplayRouteOptions>; door?: Partial<DoorOptions>; noKeys?: boolean } = {}): Promise<Rig> {
  const dir = tempDir();
  const clock = { t: Date.parse('2026-10-18T12:00:00.000Z') };
  const keys = TicketKeys.open(memoryKeyStore(), clock.t, ISS);
  const replays = new HostReplays({ dir });
  const logs: Record<string, unknown>[] = [];
  let refreshes = 0;
  let doc: unknown = o.noKeys ? null : keys.publicKeys(clock.t);
  const route = replayRoute({
    replays, hostId: HOST_ID, iss: ISS, keys: () => doc, refreshKeys: async () => { refreshes++; doc = keys.publicKeys(clock.t); return doc; },
    now: () => clock.t, log: (l) => logs.push(l), ...o.route,
  });
  const door = await startDoor({ port: 0, host: '127.0.0.1', fronts: [], log: () => undefined, allowedOrigins: [ORIGIN], replays: route, ...o.door });
  doors.push(door);
  return { door, replays, keys, dir, logs, refreshes: () => refreshes, clock };
}

function call(d: Door, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ status: number; body: Buffer; headers: IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: d.port, path, method, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks), headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

const id7 = replayId(R7);
const grantOf = (r: Rig, over: { host?: string; rid?: string; acct?: number } = {}, at = r.clock.t): string =>
  r.keys.signReplayGrant({ host: HOST_ID, rid: id7, acct: A, ...over }, at);
const asked = (r: Rig, grant: string, path = `/replays/${id7}`, origin: string | null = ORIGIN) =>
  call(r.door, path, { ...(origin === null ? {} : { origin }), authorization: `Bearer ${grant}` });

describe('SA-9: the door\'s /replays/<id> behind the grant (SA.R24)', () => {
  it('a good grant: 200, the file as stored, exactly octet-stream, its length, no-store, the Origin echoed with Vary; no credentials, no redirect', async () => {
    const r = await rig();
    await plant(r.dir, R7, side(R7));
    const got = await asked(r, grantOf(r));
    expect(got.status).toBe(200);
    expect(got.body.equals(BODY)).toBe(true);
    const h = { ...got.headers };
    delete h.date; delete h.connection; delete h['keep-alive'];
    expect(h).toEqual({
      'access-control-allow-origin': ORIGIN, vary: 'Origin', 'cache-control': 'no-store',
      'content-type': 'application/octet-stream', 'content-length': String(BODY.byteLength),
    });
    // B, the other participant, with a grant of their own
    expect((await asked(r, grantOf(r, { acct: B }))).status).toBe(200);
  });

  it('the preflight: 204 for an allowed origin, GET and the authorization header, ten minutes; any other origin 404 with no CORS header', async () => {
    const r = await rig();
    const ok = await call(r.door, `/replays/${id7}`, { origin: ORIGIN, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' }, 'OPTIONS');
    expect(ok.status).toBe(204);
    expect(ok.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(ok.headers['access-control-allow-methods']).toBe('GET');
    expect(ok.headers['access-control-allow-headers']).toBe('authorization');
    expect(ok.headers['access-control-max-age']).toBe('600');
    const bad = await call(r.door, `/replays/${id7}`, { origin: 'https://evil.test' }, 'OPTIONS');
    expect(bad.status).toBe(404);
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('every refusal is 404 with no body -- never 403 -- and the replay\'s bytes never leave', async () => {
    const r = await rig();
    await plant(r.dir, R7, side(R7));
    await plant(r.dir, RD, side(RD, { room: 'MP2/classic', kind: 'dedicated', accounts: [] }));
    const good = grantOf(r);
    const gameToken = r.keys.sign({ game: 7, host: 'H'.repeat(43), acct: A, name: 'Alpha One', join: 0, flags: 0 }, r.clock.t);
    const cases: [string, Promise<{ status: number; body: Buffer; headers: IncomingHttpHeaders }>][] = [
      ['an origin not allowed', asked(r, good, `/replays/${id7}`, 'https://evil.test')],
      ['no origin', asked(r, good, `/replays/${id7}`, null)],
      ['no bearer', call(r.door, `/replays/${id7}`, { origin: ORIGIN })],
      ['another scheme', call(r.door, `/replays/${id7}`, { origin: ORIGIN, authorization: `Basic ${good}` })],
      ['a login ticket', asked(r, 'tk-a-login-ticket-0123456789')],
      ['a game token', asked(r, gameToken)],
      ['another host\'s grant', asked(r, grantOf(r, { host: 'B'.repeat(43) }))],
      ['another replay\'s grant', asked(r, grantOf(r, { rid: replayId(R8) }))],
      ['an account not among the replay\'s', asked(r, grantOf(r, { acct: STRANGER }))],
      ['an expired grant', asked(r, grantOf(r, {}, r.clock.t - 120_000))],
      ['a forged grant', asked(r, `${good.slice(0, -2)}${good.at(-2) === 'A' ? 'B' : 'A'}${good.slice(-1)}`)],
      ['a replay not here', asked(r, grantOf(r, { rid: replayId(R8) }), `/replays/${replayId(R8)}`)],
      ['a standing room\'s', asked(r, grantOf(r, { rid: replayId(RD) }), `/replays/${replayId(RD)}`)],
      ['upper case', asked(r, good, `/replays/${id7.toUpperCase()}`)],
      ['a query', asked(r, good, `/replays/${id7}?x=1`)],
      ['a short id', asked(r, good, `/replays/${id7.slice(1)}`)],
      ['a second segment', asked(r, good, `/replays/${id7}/x`)],
      ['the bare listing', asked(r, good, '/replays')],
      ['a traversal', asked(r, good, '/replays/..%2f..%2fetc')],
    ];
    for (const [why, p] of cases) {
      const got = await p;
      expect(got.status, why).toBe(404);
      expect(got.body.length, why).toBe(0);
      expect(got.headers['access-control-allow-origin'], why).toBeUndefined();
    }
    const post = await call(r.door, `/replays/${id7}`, { origin: ORIGIN, authorization: `Bearer ${good}` }, 'POST');
    expect(post.status).toBe(404);
    expect(r.logs.some((l) => JSON.stringify(l).includes(good) || JSON.stringify(l).includes(id7))).toBe(false);   // never the grant or the id
  });

  it('a file swept after its grant: 404', async () => {
    const r = await rig();
    const file = await plant(r.dir, R7, side(R7));
    const g = grantOf(r);
    rmSync(file);
    rmSync(`${file}.json`);
    expect((await asked(r, g)).status).toBe(404);
  });

  it('a grant naming a key the door has not seen: the document refetched once, then served; no document at all: 404', async () => {
    const r = await rig();
    await plant(r.dir, R7, side(R7));
    r.keys.rotate(r.clock.t);                                                // central rotated; the door holds the old document
    expect((await asked(r, grantOf(r))).status).toBe(200);
    expect(r.refreshes()).toBe(1);
    const none = await rig({ noKeys: true, route: { refreshKeys: async () => null } });
    await plant(none.dir, R7, side(R7));
    expect((await asked(none, grantOf(none))).status).toBe(404);
  });

  it('the streams\' cap: past an address\'s share, 503 (the replay is there, not refused as missing); none held after', async () => {
    expect(HOST_REPLAY_STREAMS_ADAPTATION).toEqual({ perAddress: 2, total: 16 });
    const r = await rig({ route: { streams: { perAddress: 1, total: 1 } } });
    await plant(r.dir, R7, side(R7), Buffer.alloc(8 * 1024 * 1024, 7));      // a body that does not fit one socket buffer
    const g = grantOf(r);
    const held = await new Promise<{ destroy(): void }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: r.door.port, path: `/replays/${id7}`, headers: { origin: ORIGIN, authorization: `Bearer ${g}` }, agent: false }, (res) => {
        res.pause();                                                           // the first download held open, unread
        resolve({ destroy: () => { res.destroy(); req.destroy(); } });
      });
      req.on('error', reject);
      req.end();
    });
    const second = await asked(r, g);
    expect(second.status).toBe(503);
    held.destroy();
    await new Promise((ok) => setTimeout(ok, 100));
    expect((await asked(r, g)).status).toBe(200);
  }, 20_000);

  it('a door with no replays\' route answers /replays/<id> 404, as before', async () => {
    const d = await startDoor({ port: 0, host: '127.0.0.1', fronts: [], log: () => undefined, allowedOrigins: [ORIGIN] });
    doors.push(d);
    expect((await call(d, `/replays/${id7}`, { origin: ORIGIN })).status).toBe(404);
  });
});

/**
 * MS-6 (the match stats plan; MS.R2, the owner 2026-11-07; the spec's B4; product track, an adaptation): central's 302
 * names the door with `?grant=<public grant>` -- the grant's claims `public: true` in place of `acct`. The door serves a
 * public grant with no account and without an Origin (a `curl` has none; a redirected page's is `null`); everything else
 * holds -- the signature, the 60 s, the replay, the host. A grant naming an account still needs a page Origin.
 */
describe('MS-6: a public grant at the door (MS.R2)', () => {
  const publicOf = (r: Rig, over: { host?: string; rid?: string } = {}, at = r.clock.t): string =>
    r.keys.signPublicReplayGrant({ host: HOST_ID, rid: id7, ...over }, at);

  it('a public grant in the query: 200 with no Origin and no CORS header; a page Origin echoed; any other Origin *', async () => {
    const r = await rig();
    await plant(r.dir, R7, side(R7));
    const bare = await call(r.door, `/replays/${id7}?grant=${publicOf(r)}`);
    expect(bare.status).toBe(200);
    expect(bare.body.equals(BODY)).toBe(true);
    expect(bare.headers['access-control-allow-origin']).toBeUndefined();
    expect(bare.headers['cache-control']).toBe('no-store');
    expect((await call(r.door, `/replays/${id7}?grant=${publicOf(r)}`, { origin: ORIGIN })).headers['access-control-allow-origin']).toBe(ORIGIN);
    const redirected = await call(r.door, `/replays/${id7}?grant=${publicOf(r)}`, { origin: 'null' });
    expect(redirected.status).toBe(200);
    expect(redirected.headers['access-control-allow-origin']).toBe('*');
    // as a bearer, too, with no Origin
    expect((await call(r.door, `/replays/${id7}`, { authorization: `Bearer ${publicOf(r)}` })).status).toBe(200);
  });

  it('a public grant for another replay, another host, expired or forged: 404; an account\'s grant still needs its Origin', async () => {
    const r = await rig();
    await plant(r.dir, R7, side(R7));
    const good = publicOf(r);
    const cases: [string, string, Record<string, string>][] = [
      ['another replay', `/replays/${id7}?grant=${publicOf(r, { rid: replayId(R8) })}`, {}],
      ['another host', `/replays/${id7}?grant=${publicOf(r, { host: 'B'.repeat(43) })}`, {}],
      ['expired', `/replays/${id7}?grant=${publicOf(r, {}, r.clock.t - 120_000)}`, {}],
      ['forged', `/replays/${id7}?grant=${good.slice(0, -2)}${good.at(-2) === 'A' ? 'B' : 'A'}${good.slice(-1)}`, {}],
      ['an account\'s grant, no Origin', `/replays/${id7}?grant=${grantOf(r)}`, {}],
      ['an account\'s grant, another Origin', `/replays/${id7}?grant=${grantOf(r)}`, { origin: 'https://evil.test' }],
      ['a grant twice (query and bearer)', `/replays/${id7}?grant=${good}`, { authorization: `Bearer ${good}` }],
      ['another query', `/replays/${id7}?grant=${good}&x=1`, {}],
      ['an empty grant', `/replays/${id7}?grant=`, {}],
    ];
    for (const [why, path, headers] of cases) {
      const got = await call(r.door, path, headers);
      expect(got.status, why).toBe(404);
      expect(got.body.length, why).toBe(0);
    }
    // an account's grant in the query, from the page: served as before
    expect((await call(r.door, `/replays/${id7}?grant=${grantOf(r)}`, { origin: ORIGIN })).status).toBe(200);
    expect(r.logs.some((l) => JSON.stringify(l).includes(good) || JSON.stringify(l).includes(id7))).toBe(false);   // never the grant or the id
  });
});
