import { afterEach, describe, expect, it } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import * as central from '../../central/src/tickets';
import { PROTOCOL_VERSION } from '../../viewer/src/sim';
import { syncPipe, type UpMessage } from '../src/pipe';
import { STANDING_STATUS_MS, startStandingProcess, type StandingProcess } from '../src/standing';
import { HELLO_HOLD_MS_ADAPTATION } from '../src/game';

/**
 * SA-7h (the server split, SA.R14; product track, an adaptation): **a standing room's process** -- one map's classic room
 * (the test room's `?mp`), started by its host's supervisor at boot from the pipe's `bootStanding`, its map loaded before
 * it listens (`standingReady`). Every hello is seated by its room token alone: a signed-in account's under its account
 * and persona name, its seat held up the pipe by the room's key (`roomHeld`, `roomReleased`); a typed-name guest's under
 * the token's name, no account, no hold; no token, another room's, a game token: refused 4003. Its status goes up as
 * `standing`. No result and no replay: the process has no game bridge and records nothing. `room.ts` is not touched.
 * Over the synchronous pipe and the fixtures' disc, its listener on 127.0.0.1 port 0. Skipped without the fixtures, said.
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const HAVE = fixture('RUN/MP72.ZDB') !== null && fixture('RUN/READERC.ZAR') !== null;
const ISS = 's2u-central';
const ROOM = 'MP72/classic';
const HOST = 'A'.repeat(43);
const OTHER_HOST = 'B'.repeat(43);

const running: StandingProcess[] = [];
afterEach(async () => {
  for (const r of running.splice(0)) r.drain(), r.drain();
  await new Promise((ok) => setTimeout(ok, 100));
});

function launch(o: { room?: string; origins?: string[]; doc?: unknown } = {}) {
  const pipe = syncPipe();
  const up: UpMessage[] = [];
  const exits: number[] = [];
  const logs: Record<string, unknown>[] = [];
  const ticks: (() => void)[] = [];
  pipe.supervisor.onMessage((m) => { if (m) up.push(m); });
  const keys = central.TicketKeys.open(central.memoryKeyStore(), Date.now(), ISS);
  const started = startStandingProcess({
    env: { HOST: '127.0.0.1', PORT: '0', ...(o.origins ? { ALLOWED_ORIGINS: o.origins.join(',') } : {}) }, pipe: pipe.match, log: (l) => logs.push(l), exit: (code) => exits.push(code),
    source: new FsAssetSource(FIXTURES), every: (_ms, f) => { ticks.push(f); return { stop: () => undefined }; },
  }).then((r) => { if (r) running.push(r); return r; });
  pipe.supervisor.send({ t: 'bootStanding', room: o.room ?? ROOM, host: HOST, keys: o.doc ?? keys.publicKeys(Date.now()), iss: ISS });
  const pass = (seat: { room?: string; host?: string; name: string; acct?: number }): string =>
    keys.signRoomToken({ room: seat.room ?? ROOM, host: seat.host ?? HOST, name: seat.name, ...(seat.acct !== undefined ? { acct: seat.acct } : {}) }, Date.now());
  return { pipe, up, exits, logs, keys, pass, started, tick: () => { for (const f of ticks) f(); } };
}

/** A page's hello at the process's `/ws`: its first event, or how the socket closed (a `refused` frame is followed by its close). */
function hello(port: number, ev: Record<string, unknown>, origin?: string): Promise<{ ws: WebSocket; first: Record<string, unknown> } | { code: number; reason: string }> {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, origin ? { origin } : {});
    ws.on('unexpected-response', (_req, res) => ok({ code: res.statusCode ?? 0, reason: 'http' }));
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, map: 'MP72', rules: 'classic', ...ev })));
    ws.once('message', (d) => {
      const first = JSON.parse(d.toString()) as Record<string, unknown>;
      if (first.type !== 'refused') ok({ ws, first });
    });
    ws.on('close', (code, reason) => ok({ code, reason: reason.toString() }));
    ws.on('error', fail);
  });
}

/** A hello that was seated: its socket and first event (a refusal fails the test, naming its close). */
function seatedOf(h: Awaited<ReturnType<typeof hello>>): { ws: WebSocket; first: Record<string, unknown> } {
  if (!('first' in h)) throw new Error(`refused ${h.code} ${h.reason}`);
  return h;
}

const until = async (test: () => boolean, ms = 10_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe.skipIf(!HAVE)(`SA-7h: a standing room's process (${HAVE ? 'fixtures' : FIXTURES_ABSENT})`, { timeout: 30_000 }, () => {
  it('boots from bootStanding, loads its map before it listens, and says standingReady with its port', async () => {
    const l = launch();
    const r = (await l.started)!;
    expect(l.up).toContainEqual({ t: 'standingReady', room: ROOM, port: r.port });
    expect(r.port).toBeGreaterThan(0);
    expect(STANDING_STATUS_MS).toBe(1000);
  });

  it('an account\'s room token: seated under its persona name, its seat held and released by the room\'s key', async () => {
    const l = launch();
    const r = (await l.started)!;
    const token = l.pass({ name: 'Alfa', acct: 7 });
    const a = await hello(r.port, { token, name: 'not this' });
    expect('first' in a && a.first.type).toBe('welcome');
    await until(() => l.up.some((m) => m.t === 'roomHeld'));
    expect(l.up.filter((m) => m.t === 'roomHeld')).toEqual([{ t: 'roomHeld', room: ROOM, account: 7 }]);
    const room = await r.server.mapRoom('MP72', 'classic');
    const id = seatedOf(a).first.id as number;
    expect(room.lobby.member(id)?.name).toBe('Alfa');
    l.tick();
    await until(() => l.up.some((m) => m.t === 'standing'));
    expect(l.up.filter((m) => m.t === 'standing').at(-1)).toMatchObject({ t: 'standing', room: { room: ROOM, map: 'MP72', rules: 'classic', players: 1, seats: [7] } });
    seatedOf(a).ws.close();
    await until(() => l.up.some((m) => m.t === 'roomReleased'));
    expect(l.up.filter((m) => m.t === 'roomReleased')).toEqual([{ t: 'roomReleased', room: ROOM, account: 7, left: true }]);
  });

  // #421 review F6, the merge controller's (b): a standing room is classic (`STANDING_MAPS` takes `MP<n>/classic`; LATER
  // 313 is standing respawn rooms). Since OT.R71 the page may ask for respawn: on a SUPPRESSION map the ask must still be
  // served the classic room, as before the range -- never refused "not logged in" for keying another room.
  it('a hello asking for respawn on a SUPPRESSION map\'s standing room is served that classic room (F6), never refused', async () => {
    if (fixture('RUN/MP2.ZDB') === null) return;
    const l = launch({ room: 'MP2/classic' });
    const r = (await l.started)!;
    const a = await hello(r.port, { token: l.pass({ room: 'MP2/classic', name: 'Alfa', acct: 7 }), map: 'MP2', rules: 'respawn' });
    expect('first' in a && a.first.type, JSON.stringify(a)).toBe('welcome');
    expect(seatedOf(a).first).toMatchObject({ rules: 'classic', rounds: 11 });
    seatedOf(a).ws.close();
  });

  it('a guest\'s room token: seated under the token\'s name, no account, no hold, and its name kept', async () => {
    const l = launch();
    const r = (await l.started)!;
    const token = l.pass({ name: 'typed name' });
    const g = await hello(r.port, { token, name: 'another' });
    expect('first' in g && g.first.type).toBe('welcome');
    const room = await r.server.mapRoom('MP72', 'classic');
    const id = seatedOf(g).first.id as number;
    expect(room.lobby.member(id)?.name).toBe('typed name');
    seatedOf(g).ws.send(JSON.stringify({ type: 'name', name: 'renamed' }));
    await new Promise((ok) => setTimeout(ok, 100));
    expect(room.lobby.member(id)?.name).toBe('typed name');
    expect(l.up.some((m) => m.t === 'roomHeld')).toBe(false);
    seatedOf(g).ws.close();
  });

  it('no token, a ticket, another room\'s token, a game token: refused 4003 before any seat', async () => {
    const l = launch();
    const r = (await l.started)!;
    const now = Date.now();
    expect(await hello(r.port, { name: 'guest' })).toEqual({ code: 4003, reason: 'not logged in' });
    expect(await hello(r.port, { ticket: 'a login ticket' })).toEqual({ code: 4003, reason: 'not logged in' });
    expect(await hello(r.port, { token: l.pass({ room: 'MP2/classic', name: 'Alfa', acct: 7 }) })).toEqual({ code: 4003, reason: 'no seat in that room' });
    // the review's F2: this room's key on another host is no seat here
    expect(await hello(r.port, { token: l.pass({ host: OTHER_HOST, name: 'Alfa', acct: 7 }) })).toEqual({ code: 4003, reason: 'no seat in that room' });
    expect(await hello(r.port, { token: l.keys.sign({ game: 5, host: 'H'.repeat(43), acct: 7, name: 'Alfa', join: 0, flags: 0 }, now) })).toEqual({ code: 4003, reason: 'not logged in' });
    expect(l.up.some((m) => m.t === 'roomHeld')).toBe(false);
  });

  it('the re-check\'s info: a room token without a host claim is refused at the hello (one with it, same key, is seated)', async () => {
    // a key of the test's own in the boot's document, so a token of the older shape can be signed at all
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const kid = 'test-kid';
    const x = (publicKey.export({ format: 'jwk' }) as { x: string }).x;
    const l = launch({ doc: { keys: [{ kty: 'OKP', crv: 'Ed25519', x, kid, alg: 'EdDSA', use: 'sig' }], maxAge: 300 } });
    const r = (await l.started)!;
    const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
    const forge = (claims: Record<string, unknown>): string => {
      const input = `${b64({ alg: 'EdDSA', kid, typ: 's2u-room' })}.${b64(claims)}`;
      return `${input}.${sign(null, Buffer.from(input, 'ascii'), privateKey).toString('base64url')}`;
    };
    const now = Date.now();
    const claims = { v: 1, iss: ISS, room: ROOM, name: 'Alfa', acct: 7, iat: now, exp: now + 60_000 };
    expect(await hello(r.port, { token: forge(claims) })).toEqual({ code: 4003, reason: 'not logged in' });
    const withHost = await hello(r.port, { token: forge({ ...claims, host: HOST }) });
    expect('first' in withHost && withHost.first.type).toBe('welcome');
    seatedOf(withHost).ws.close();
  });

  it('central refusing a hold (roomRefused) closes that account\'s seat', async () => {
    const l = launch();
    const r = (await l.started)!;
    const a = await hello(r.port, { token: l.pass({ name: 'Alfa', acct: 7 }) });
    const ws = seatedOf(a).ws;
    const closed = new Promise<{ code: number; reason: string }>((ok) => ws.on('close', (code, reason) => ok({ code, reason: reason.toString() })));
    await until(() => l.up.some((m) => m.t === 'roomHeld'));
    l.pipe.supervisor.send({ t: 'roomRefused', room: ROOM, account: 7, reason: 'held elsewhere' });
    expect(await closed).toEqual({ code: 4003, reason: 'held elsewhere' });
  });

  it('never a result or a replay: nothing up but the room\'s own messages, and no bridge on its server', async () => {
    const l = launch();
    const r = (await l.started)!;
    const a = await hello(r.port, { token: l.pass({ name: 'Alfa', acct: 7 }) });
    l.tick();
    seatedOf(a).ws.close();
    await until(() => l.up.some((m) => m.t === 'roomReleased'));
    const allowed = new Set(['standingReady', 'standing', 'roomHeld', 'roomReleased', 'keysWanted']);
    expect(l.up.filter((m) => !allowed.has(m.t))).toEqual([]);
    expect((r.server as unknown as { opts: { games?: unknown; replays?: unknown } }).opts.games).toBeUndefined();
    expect((r.server as unknown as { opts: { games?: unknown; replays?: unknown } }).opts.replays).toBeUndefined();
  });

  it('a room key that is not a standing room\'s, or no boot in time: exit 2, nothing listens', async () => {
    const l = launch({ room: 'MP99/classic' });
    expect(await l.started).toBeNull();
    expect(l.exits).toEqual([0]);                                      // a map it cannot load: closed, no ready
    expect(l.up.some((m) => m.t === 'standingReady')).toBe(false);
    const pipe = syncPipe();
    const exits: number[] = [];
    expect(await startStandingProcess({ env: {}, pipe: pipe.match, log: () => undefined, exit: (c) => exits.push(c), source: new FsAssetSource(FIXTURES), bootWaitMs: 10 })).toBeNull();
    expect(exits).toEqual([2]);
  });

  it('the review\'s F3: central\'s origins replaced at each welcome (origins down): a new page origin is let in, the old refused', async () => {
    const l = launch({ origins: ['https://old.test'] });
    const r = (await l.started)!;
    expect(await hello(r.port, { token: l.pass({ name: 'A' }) }, 'https://new.test')).toEqual({ code: 403, reason: 'http' });
    l.pipe.supervisor.send({ t: 'origins', origins: ['https://new.test'] });
    expect('first' in (await hello(r.port, { token: l.pass({ name: 'A' }) }, 'https://new.test'))).toBe(true);
    expect(await hello(r.port, { token: l.pass({ name: 'B' }) }, 'https://old.test')).toEqual({ code: 403, reason: 'http' });
  });

  it('the drain: the room closed once its round is not going on, then exit 0', async () => {
    const l = launch();
    const r = (await l.started)!;
    running.splice(running.indexOf(r), 1);
    l.pipe.supervisor.send({ t: 'drain' });
    await until(() => l.exits.length > 0);
    expect(l.exits).toEqual([0]);
  });
});

/**
 * SA-29's review F1 (product track, an adaptation): central rotated mid-run -- a room token signed by the new key reaches
 * the room before its host's keys do. The hello is held for the key (`keysWanted` up, as `MatchGame` holds a game's), seated
 * once the supervisor's `keys` come; with none inside `HELLO_HOLD_MS_ADAPTATION`, refused 4003 as before.
 */
describe.skipIf(!HAVE)(`SA-29's review F1: a standing room's hello by a key not held yet (${HAVE ? 'fixtures' : FIXTURES_ABSENT})`, { timeout: 30_000 }, () => {
  it('a rotation mid-run: the room token by the new key is held, keysWanted up, and seated when the keys come', async () => {
    const l = launch();
    const r = (await l.started)!;
    l.keys.rotate(Date.now());
    const pending = hello(r.port, { token: l.pass({ name: 'Alfa', acct: 7 }) });
    await until(() => l.up.some((m) => m.t === 'keysWanted'));
    expect(l.up.filter((m) => m.t === 'keysWanted')).toEqual([{ t: 'keysWanted', kid: l.keys.activeKid }]);
    l.pipe.supervisor.send({ t: 'keys', keys: l.keys.publicKeys(Date.now()) });
    const a = await pending;
    expect('first' in a && a.first.type).toBe('welcome');
    await until(() => l.up.some((m) => m.t === 'roomHeld'));
    seatedOf(a).ws.close();
  });

  it('bounded: no keys within HELLO_HOLD_MS_ADAPTATION -- refused 4003 not logged in, nothing held', async () => {
    const l = launch();
    const r = (await l.started)!;
    l.keys.rotate(Date.now());
    const t0 = Date.now();
    expect(await hello(r.port, { token: l.pass({ name: 'Alfa', acct: 7 }) })).toEqual({ code: 4003, reason: 'not logged in' });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(HELLO_HOLD_MS_ADAPTATION - 100);
    expect(l.up.some((m) => m.t === 'roomHeld')).toBe(false);
  });
});

describe.skipIf(!HAVE)(`SA-43c Part 2: a standing room's process tells its seats a system message (${HAVE ? 'fixtures' : FIXTURES_ABSENT})`, { timeout: 30_000 }, () => {
  it('after standingReady it reaches a seated socket, once; one sent before the room listens is dropped', async () => {
    const l = launch();
    l.pipe.supervisor.send({ t: 'system', severity: 0, text: 'too early' });   // the map still loading: nothing listens
    const r = (await l.started)!;
    const a = seatedOf(await hello(r.port, { token: l.pass({ name: 'Alfa', acct: 7 }) }));
    const events: { type: string }[] = [];
    a.ws.on('message', (d, binary) => { if (!binary) events.push(JSON.parse(d.toString()) as { type: string }); });
    l.pipe.supervisor.send({ t: 'system', severity: 0, text: 'The server is restarting now.' });
    await until(() => events.some((e) => e.type === 'system'));
    await new Promise((ok) => setTimeout(ok, 50));
    expect(events.filter((e) => e.type === 'system')).toEqual([{ type: 'system', severity: 0, text: 'The server is restarting now.' }]);
    a.ws.close();
  });
});
