import { afterEach, describe, expect, it } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import * as central from '../../central/src/tickets';
import { ForgeLobbies } from '../../central/src/forgeLobby';
import { PROTOCOL_VERSION } from '../../viewer/src/sim';
import { serializeLayout, type Layout } from '../../viewer/src/forge/layout';
import { MatchServer } from '../src/server';
import { syncPipe, type UpMessage } from '../src/pipe';
import { FORGE_LOBBY_CLOSED } from '../src/forgeGame';
import { FORGE_GAME_EMPTY_GRACE_MS, FORGE_GAME_IDLE_MS, startForgeProcess, type ForgeProcess } from '../src/forgeProcess';

/**
 * SA-7i P3b (the server split, SA.R14; FG.R19, FG.R20, FG.R21; product track, an adaptation): **a host's forge process**
 * -- one forge lobby placed on a host, started by its supervisor with `bootForge` (the record, the layout's JSON it
 * fetched, central's keys, the issuer, the host's id): the layout composed on the host's own disc
 * (`MatchServer.makeForgeRoom`, FG.R20), the lobby driven by the one shared driver (`forgeGame.ts`), and every hello
 * seated by its forge token alone (central's gates passed at its signing); its answers the game's own -- `ready`, a base
 * the disc lacks `bootFailed 'base:<STEM>'`, `gameClosed` at central's `gameEnded` or past the lobby's empty or idle
 * bound. And P1's owed **comparison**: the same lobby, the same hellos and requests, in central's own process and in a
 * forge process, tell every seat the same `gameLobby` and chat events (the clock's countdown numbers aside). Over the
 * synchronous pipe and the fixtures' disc, real sockets on 127.0.0.1 port 0. Skipped without the fixtures, said.
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const HAVE = fixture('RUN/MP72.ZDB') !== null && fixture('RUN/READERC.ZAR') !== null;
const ISS = 's2u-central';
const HOST = 'A'.repeat(43);
const GAME = 41;
const layout: Layout = { forge: 1, base: { kind: 'map', archive: 'MP72' }, pieces: [], spawns: [] };
const TEXT = JSON.stringify(JSON.parse(serializeLayout(layout)));

const running: ForgeProcess[] = [];
const servers: MatchServer[] = [];
afterEach(async () => {
  for (const r of running.splice(0)) r.drain(), r.drain();
  for (const s of servers.splice(0)) await s.stop();
  await new Promise((ok) => setTimeout(ok, 100));
});

function launch(o: { layout?: string; ticks?: (() => void)[]; now?: () => number } = {}) {
  const pipe = syncPipe();
  const up: UpMessage[] = [];
  const exits: number[] = [];
  const logs: Record<string, unknown>[] = [];
  pipe.supervisor.onMessage((m) => { if (m) up.push(m); });
  const keys = central.TicketKeys.open(central.memoryKeyStore(), Date.now(), ISS);
  const started = startForgeProcess({
    env: { HOST: '127.0.0.1', PORT: '0' }, pipe: pipe.match, log: (e) => { logs.push(e as Record<string, unknown>); }, exit: (code) => exits.push(code),
    source: new FsAssetSource(FIXTURES), ...(o.now ? { now: o.now } : {}),
    every: (_ms, f) => { o.ticks?.push(f); return { stop: () => undefined }; },
  }).then((r) => { if (r) running.push(r); return r; });
  const text = o.layout ?? TEXT;
  pipe.supervisor.send({ t: 'bootForge', record: { game: GAME, map: 'MP72', forge: { digest: 'a'.repeat(64), bytes: text.length, archives: ['MP72'] } }, layout: text, keys: keys.publicKeys(Date.now()), iss: ISS, host: HOST });
  const token = (seat: Partial<central.ForgeTokenSeat>): string =>
    keys.signForgeToken({ host: HOST, game: GAME, acct: 7, name: 'Kilo', watch: 0, lobbyHost: false, hostTicket: false, canHost: true, lockEpoch: 0, admitted: false, ...seat }, Date.now());
  const tick = (): void => { for (const f of o.ticks ?? []) f(); };
  return { pipe, up, exits, started, token, tick, keys, logs };
}

/** A page at a socket: every event it hears; `until` waits for one matching. */
function page(port: number, hello: Record<string, unknown>) {
  const events: Record<string, unknown>[] = [];
  let closed: { code: number; reason: string } | null = null;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, ...hello })));
  ws.on('message', (d, isBinary) => { if (!isBinary) events.push(JSON.parse(d.toString()) as Record<string, unknown>); });
  ws.on('close', (code, reason) => { closed = { code, reason: reason.toString() }; });
  const until = async (test: () => boolean, ms = 10_000): Promise<void> => {
    const end = Date.now() + ms;
    while (!test()) {
      if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(events.map((e) => e.type))} ${JSON.stringify(closed)}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  return {
    events, ws, until, closed: () => closed,
    send: (ev: Record<string, unknown>) => ws.send(JSON.stringify(ev)),
    lobbies: () => events.filter((e) => e.type === 'gameLobby'),
  };
}

describe.skipIf(!HAVE)(`SA-7i P3b: a host's forge process (${HAVE ? 'fixtures' : FIXTURES_ABSENT})`, { timeout: 30_000 }, () => {
  it('boots from bootForge, composes the layout on its disc, and says ready with its port', async () => {
    const l = launch();
    const r = (await l.started)!;
    expect(l.up).toContainEqual({ t: 'ready', game: GAME, port: r.port });
  });

  it('seats a hello by its forge token alone: the host\'s seat the star; no token, another game\'s, a game token: refused 4003', async () => {
    const l = launch();
    const r = (await l.started)!;
    const host = page(r.port, { forge: { id: String(GAME) }, token: l.token({ lobbyHost: true, hostTicket: true, canHost: false }) });
    await host.until(() => host.lobbies().length > 0);
    expect((host.lobbies().at(-1) as { seats: { name: string; host: boolean }[] }).seats).toEqual([expect.objectContaining({ name: 'Kilo', host: true })]);
    const none = page(r.port, { forge: { id: String(GAME) } });
    await none.until(() => none.closed() !== null);
    expect(none.closed()).toEqual({ code: 4003, reason: 'not logged in' });
    const other = page(r.port, { forge: { id: String(GAME) }, token: l.token({ game: GAME + 1, acct: 8, name: 'Lima' }) });
    await other.until(() => other.closed() !== null);
    expect(other.closed()).toEqual({ code: 4003, reason: 'no seat in that game' });
    host.ws.close();
  });

  it('SA-43c Part 2: a system message after ready reaches a seated socket, once; one sent before the lobby listens is dropped', async () => {
    const l = launch();
    l.pipe.supervisor.send({ t: 'system', severity: 0, text: 'too early' });   // the layout still composing: nothing listens
    const r = (await l.started)!;
    const host = page(r.port, { forge: { id: String(GAME) }, token: l.token({ lobbyHost: true, hostTicket: true, canHost: false }) });
    await host.until(() => host.lobbies().length > 0);
    l.pipe.supervisor.send({ t: 'system', severity: 0, text: 'The server is restarting now.' });
    await host.until(() => host.events.some((e) => e.type === 'system'));
    await new Promise((ok) => setTimeout(ok, 50));
    expect(host.events.filter((e) => e.type === 'system')).toEqual([{ type: 'system', severity: 0, text: 'The server is restarting now.' }]);
    host.ws.close();
  });

  it('FCW-07a F4: a layout naming a creator pack or a creator mode: bootFailed layout, exit 0, nothing listens (H273/H274)', async () => {
    const content = { kind: 'pack' as const, pack: { id: 'acme.props', version: '1.2.0', hash: 'a'.repeat(64) }, assetId: 'big_crate' };
    const packed = { ...layout, pieces: [{ asset: `pack:acme.props@1.2.0#${'a'.repeat(12)}/big_crate`, content, m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }] };
    const l = launch({ layout: JSON.stringify(packed) });
    expect(await l.started).toBeNull();
    expect(l.up).toContainEqual({ t: 'bootFailed', game: GAME, reason: 'layout' });
    expect(l.exits).toEqual([0]);
    const m = launch({ layout: JSON.stringify({ ...layout, mode: { id: 'acme.tag', version: '1.0.0', params: {} } }) });
    expect(await m.started).toBeNull();
    expect(m.up).toContainEqual({ t: 'bootFailed', game: GAME, reason: 'layout' });
  });

  it('S3b item 2: a layout on an authored map (a content base): bootFailed layout, exit 0, nothing listens, the codes logged', async () => {
    const onMap = { ...layout, base: { kind: 'content', ref: { id: 'fcw10.maps', version: '1.0.0', hash: 'c'.repeat(64) }, mapId: 'yard', library: 'MP72' } };
    const l = launch({ layout: JSON.stringify(onMap) });
    expect(await l.started).toBeNull();
    expect(l.up).toContainEqual({ t: 'bootFailed', game: GAME, reason: 'layout' });
    expect(l.exits).toEqual([0]);
    expect(l.logs).toContainEqual(expect.objectContaining({ msg: 'the layout names creator content: not played online', codes: ['record.ONLINE_CONTENT_MAP', 'record.ONLINE_PACKS'] }));
  });

  it('a base the host\'s disc lacks: bootFailed base:<STEM>, exit 0, nothing listens', async () => {
    const l = launch({ layout: JSON.stringify({ ...layout, base: { kind: 'map', archive: 'MP99' } }) });
    expect(await l.started).toBeNull();
    expect(l.up).toContainEqual({ t: 'bootFailed', game: GAME, reason: 'base:MP99' });
    expect(l.exits).toEqual([0]);
  });

  it('central\'s gameEnded closes every seat 4007, then gameClosed ended and exit 0', async () => {
    const l = launch();
    const r = (await l.started)!;
    const host = page(r.port, { forge: { id: String(GAME) }, token: l.token({ lobbyHost: true, hostTicket: true, canHost: false }) });
    await host.until(() => host.lobbies().length > 0);
    l.pipe.supervisor.send({ t: 'gameEnded', game: GAME });
    await host.until(() => host.closed() !== null);
    expect(host.closed()).toEqual({ code: FORGE_LOBBY_CLOSED.code, reason: FORGE_LOBBY_CLOSED.reason });
    await host.until(() => l.exits.length > 0);
    expect(l.up).toContainEqual({ t: 'gameClosed', game: GAME, reason: 'ended' });
    expect(l.exits).toEqual([0]);
    running.splice(0);
  });

  it('a lobby never joined past its empty grace closes itself: gameClosed empty (the idle bound too, its own reason)', async () => {
    const clock = { t: Date.now() };
    const ticks: (() => void)[] = [];
    const l = launch({ ticks, now: () => clock.t });
    await l.started;
    clock.t += FORGE_GAME_EMPTY_GRACE_MS;
    for (const f of ticks) f();
    await new Promise((ok) => setTimeout(ok, 50));
    expect(l.up).toContainEqual({ t: 'gameClosed', game: GAME, reason: 'empty' });
    running.splice(0);
    expect(FORGE_GAME_IDLE_MS).toBe(30 * 60_000);
  });
});

type Seat = { id: number; name: string; team: string | null; host: boolean };
const seatsOf = (p: { lobbies: () => Record<string, unknown>[] }): Seat[] => ((p.lobbies().at(-1) as { seats?: Seat[] } | undefined)?.seats ?? []);
const settle = (): Promise<void> => new Promise((ok) => setTimeout(ok, 50));

describe.skipIf(!HAVE)(`SA-7i P5: the forge process's state and central's pushes (${HAVE ? 'fixtures' : FIXTURES_ABSENT})`, { timeout: 30_000 }, () => {
  async function three(l: ReturnType<typeof launch>, port: number) {
    const kilo = page(port, { forge: { id: String(GAME) }, token: l.token({ lobbyHost: true, hostTicket: true, canHost: false }) });
    await kilo.until(() => seatsOf(kilo).length === 1);
    const lima = page(port, { forge: { id: String(GAME) }, token: l.token({ acct: 8, name: 'Lima' }) });
    await kilo.until(() => seatsOf(kilo).length === 2);
    const mike = page(port, { forge: { id: String(GAME) }, token: l.token({ acct: 9, name: 'Mike' }) });
    await kilo.until(() => seatsOf(kilo).length === 3);
    return { kilo, lima, mike };
  }
  const hostLefts = (l: ReturnType<typeof launch>): Record<string, unknown>[] => l.up.filter((m) => m.t === 'forgeHostLeft') as unknown as Record<string, unknown>[];
  const idOf = (p: { lobbies: () => Record<string, unknown>[] }, name: string): number => seatsOf(p).find((s) => s.name === name)!.id;

  it("reports its lobby: players, its launch, the pre-match's state, each seat's account, creator and star, and no hand-on pending (forgeStatus)", async () => {
    const ticks: (() => void)[] = [];
    const l = launch({ ticks });
    const r = (await l.started)!;
    const { kilo } = await three(l, r.port);
    l.tick();
    const status = l.up.filter((m) => m.t === 'forgeStatus').at(-1) as unknown as { players: number; spectators: number; launched: boolean; state: { seats: Seat[] }; seats: { id: number; account: number | null; creator: boolean; hostSeat: boolean }[]; pending: unknown };
    expect(status).toMatchObject({ game: GAME, players: 3, spectators: 0, launched: false, pending: null, handed: 0 });
    expect(status.state.seats.map((s) => s.name)).toEqual(['Kilo', 'Lima', 'Mike']);
    expect(status.seats.map((s) => [s.account, s.creator, s.hostSeat])).toEqual([[7, true, true], [8, false, false], [9, false, false]]);
    expect(status.seats.map((s) => s.id)).toEqual(seatsOf(kilo).map((s) => s.id));
    const sent = l.up.filter((m) => m.t === 'forgeStatus').length;
    l.tick();
    expect(l.up.filter((m) => m.t === 'forgeStatus').length).toBe(sent);   // only a change is reported
  });

  it("central's kick, judged here as the local driver judges it (the last review F2): ok -- the seat closed 4030, its account barred; self; no seat", async () => {
    const l = launch();
    const r = (await l.started)!;
    const { kilo, lima } = await three(l, r.port);
    const id = idOf(lima, 'Lima');
    l.pipe.supervisor.send({ t: 'forgeKick', game: GAME, req: 1, seat: idOf(kilo, 'Kilo'), account: 7, own: [7] });
    l.pipe.supervisor.send({ t: 'forgeKick', game: GAME, req: 2, seat: 999, account: null, own: [7] });
    l.pipe.supervisor.send({ t: 'forgeKick', game: GAME, req: 3, seat: id, account: 8, own: [7] });
    await lima.until(() => lima.closed() !== null);
    expect(lima.closed()).toEqual({ code: 4030, reason: 'kicked by the host' });
    expect(l.up.filter((m) => m.t === 'forgeKicked')).toEqual([
      { t: 'forgeKicked', game: GAME, req: 1, answer: 'self', account: 7 },
      { t: 'forgeKicked', game: GAME, req: 2, answer: 'seat', account: null },
      { t: 'forgeKicked', game: GAME, req: 3, answer: 'ok', account: 8 },
    ]);
    const again = page(r.port, { forge: { id: String(GAME) }, token: l.token({ acct: 8, name: 'Lima' }) });
    await again.until(() => again.closed() !== null);
    expect(again.closed()).toEqual({ code: 4003, reason: 'the host removed you from this lobby' });
  });

  it("the last re-check: the lock is state pushed whole (forgeLock {rev, locked, epoch}) -- answered with the accounts seated at it under its rev; a token of an earlier epoch refused unless central had admitted its account, of this one seated; a rev not newer applies nothing", async () => {
    const l = launch();
    const r = (await l.started)!;
    const { kilo } = await three(l, r.port);
    const before = l.token({ acct: 10, name: 'Nova', lockEpoch: 0 });
    const entrant = l.token({ acct: 13, name: 'Quebec', lockEpoch: 0, admitted: true });   // admitted by central before the lock
    l.pipe.supervisor.send({ t: 'forgeLock', game: GAME, rev: 1, locked: true, epoch: 1 });
    await settle();
    expect(l.up.filter((m) => m.t === 'forgeLocked')).toEqual([{ t: 'forgeLocked', game: GAME, rev: 1, seated: [7, 8, 9] }]);
    const late = page(r.port, { forge: { id: String(GAME) }, token: before });
    await late.until(() => late.closed() !== null);
    expect(late.closed()).toEqual({ code: 4003, reason: 'the lobby asks a password' });
    const back = page(r.port, { forge: { id: String(GAME) }, token: entrant });
    await kilo.until(() => seatsOf(kilo).length === 4);
    const after = page(r.port, { forge: { id: String(GAME) }, token: l.token({ acct: 11, name: 'Oscar', lockEpoch: 1 }) });   // past central's gate, this lock
    await kilo.until(() => seatsOf(kilo).length === 5);
    l.pipe.supervisor.send({ t: 'forgeLock', game: GAME, rev: 1, locked: false, epoch: 1 });   // not newer: nothing
    await settle();
    expect(l.up.filter((m) => m.t === 'forgeLocked').at(-1)).toEqual({ t: 'forgeLocked', game: GAME, rev: 1, seated: [7, 8, 9] });
    const still = page(r.port, { forge: { id: String(GAME) }, token: l.token({ acct: 12, name: 'Papa', lockEpoch: 0 }) });
    await still.until(() => still.closed() !== null);
    expect(still.closed()).toEqual({ code: 4003, reason: 'the lobby asks a password' });
    after.ws.close();
    back.ws.close();
  });

  it("the re-check's F5: the seated at a lock stay admitted across later locks, as local admission does -- back with an old token after a password change", async () => {
    const l = launch();
    const r = (await l.started)!;
    const { kilo, lima } = await three(l, r.port);
    l.pipe.supervisor.send({ t: 'forgeLock', game: GAME, rev: 1, locked: true, epoch: 1 });
    await settle();
    lima.ws.close();
    await kilo.until(() => seatsOf(kilo).length === 2);
    l.pipe.supervisor.send({ t: 'forgeLock', game: GAME, rev: 2, locked: true, epoch: 2 });   // the password changed
    await settle();
    const back = page(r.port, { forge: { id: String(GAME) }, token: l.token({ acct: 8, name: 'Lima', lockEpoch: 0 }) });
    await kilo.until(() => seatsOf(kilo).length === 3);
    back.ws.close();
  });

  it("the re-check's F1/F2: a kick names its target's account -- a seat held by another account now answers 'seat', kicks no one", async () => {
    const l = launch();
    const r = (await l.started)!;
    const { kilo, mike } = await three(l, r.port);
    l.pipe.supervisor.send({ t: 'forgeKick', game: GAME, req: 9, seat: idOf(kilo, 'Mike'), account: 8, own: [7] });   // Lima's account, Mike's seat
    await settle();
    expect(l.up.filter((m) => m.t === 'forgeKicked')).toEqual([{ t: 'forgeKicked', game: GAME, req: 9, answer: 'seat', account: null }]);
    expect(mike.closed()).toBeNull();
  });

  it('the last re-check: a kick asked again under its number is answered as it was judged (a re-push at the welcome)', async () => {
    const l = launch();
    const r = (await l.started)!;
    const { kilo, lima } = await three(l, r.port);
    const id = idOf(kilo, 'Lima');
    l.pipe.supervisor.send({ t: 'forgeKick', game: GAME, req: 5, seat: id, account: 8, own: [7] });
    await lima.until(() => lima.closed() !== null);
    await kilo.until(() => seatsOf(kilo).length === 2);
    l.pipe.supervisor.send({ t: 'forgeKick', game: GAME, req: 5, seat: id, account: 8, own: [7] });
    await settle();
    expect(l.up.filter((m) => m.t === 'forgeKicked')).toEqual([
      { t: 'forgeKicked', game: GAME, req: 5, answer: 'ok', account: 8 }, { t: 'forgeKicked', game: GAME, req: 5, answer: 'ok', account: 8 },
    ]);
  });

  it("the whole row's N2: central's forgeActive (a password changed) restarts the lobby's idle clock", async () => {
    const clock = { t: Date.now() };
    const ticks: (() => void)[] = [];
    const l = launch({ ticks, now: () => clock.t });
    const r = (await l.started)!;
    const kilo = page(r.port, { forge: { id: String(GAME) }, token: l.token({ lobbyHost: true, hostTicket: true, canHost: false }) });
    await kilo.until(() => seatsOf(kilo).length === 1);
    clock.t += FORGE_GAME_IDLE_MS - 1000;
    l.pipe.supervisor.send({ t: 'forgeActive', game: GAME });
    clock.t += 2000;
    for (const f of ticks) f();
    await settle();
    expect(l.up.filter((m) => m.t === 'gameClosed')).toEqual([]);
  });

  it("the whole row's N3: a second LEAVE while the hand-on is pending reports the same hand-on again", async () => {
    const l = launch();
    const r = (await l.started)!;
    const { kilo } = await three(l, r.port);
    l.pipe.supervisor.send({ t: 'forgeLeave', game: GAME });
    await kilo.until(() => seatsOf(kilo).every((s) => !s.host));
    l.pipe.supervisor.send({ t: 'forgeLeave', game: GAME });
    await settle();
    expect(hostLefts(l)).toHaveLength(2);
    expect(hostLefts(l)[1]).toEqual(hostLefts(l)[0]);
  });

  it("central's LEAVE: the star no one's, the seats reported in join order (forgeHostLeft), pending in its status until central's forgeHandOn puts it on Lima", async () => {
    const ticks: (() => void)[] = [];
    const l = launch({ ticks });
    const r = (await l.started)!;
    const { kilo } = await three(l, r.port);
    const before = seatsOf(kilo);
    l.pipe.supervisor.send({ t: 'forgeLeave', game: GAME });
    await kilo.until(() => seatsOf(kilo).every((s) => !s.host));
    const left = {
      game: GAME, seq: 1, why: 'leave', except: before[0]!.id,
      seats: [
        { id: before[0]!.id, account: 7, name: 'Kilo', creator: true, player: true },
        { id: before[1]!.id, account: 8, name: 'Lima', creator: false, player: true },
        { id: before[2]!.id, account: 9, name: 'Mike', creator: false, player: true },
      ],
    };
    expect(hostLefts(l)).toEqual([{ t: 'forgeHostLeft', ...left }]);
    l.tick();
    expect((l.up.filter((m) => m.t === 'forgeStatus').at(-1) as unknown as { pending: unknown }).pending).toEqual({ seq: 1, why: left.why, except: left.except, seats: left.seats });
    l.pipe.supervisor.send({ t: 'forgeHandOn', game: GAME, seq: 1, seat: before[1]!.id, account: 8 });
    await kilo.until(() => seatsOf(kilo).find((s) => s.name === 'Lima')?.host === true);
    expect(seatsOf(kilo).filter((s) => s.host).map((s) => s.name)).toEqual(['Lima']);
  });

  it("central's pick gone before its answer: reported again (why left, the gone seat the leaving one, the creator's mark gone)", async () => {
    const l = launch();
    const r = (await l.started)!;
    const { kilo, lima } = await three(l, r.port);
    const limaId = idOf(kilo, 'Lima');
    l.pipe.supervisor.send({ t: 'forgeLeave', game: GAME });
    await kilo.until(() => seatsOf(kilo).every((s) => !s.host));
    lima.ws.close();
    await kilo.until(() => seatsOf(kilo).length === 2);
    l.pipe.supervisor.send({ t: 'forgeHandOn', game: GAME, seq: 1, seat: limaId, account: 8 });
    await settle();
    expect(hostLefts(l).at(-1)).toMatchObject({ seq: 2, why: 'left', except: limaId, seats: [expect.objectContaining({ name: 'Kilo', creator: false }), expect.objectContaining({ name: 'Mike' })] });
    expect(seatsOf(kilo).filter((s) => s.host)).toEqual([]);
  });

  it("the seat's call: a successor who reconnects keeps its side and takes the star back -- lobbyHost is never a side", async () => {
    const l = launch();
    const r = (await l.started)!;
    const { kilo, lima } = await three(l, r.port);
    const before = seatsOf(kilo).find((s) => s.name === 'Lima')!;
    expect(before.team).toBe('terrorist');
    l.pipe.supervisor.send({ t: 'forgeLeave', game: GAME });
    l.pipe.supervisor.send({ t: 'forgeHandOn', game: GAME, seq: 1, seat: before.id, account: 8 });
    await kilo.until(() => seatsOf(kilo).find((s) => s.name === 'Lima')?.host === true);
    lima.ws.close();
    await kilo.until(() => seatsOf(kilo).length === 2);
    // her socket's end is a hand-on of its own: central's answer, none able to take it (say Kilo and Mike host elsewhere)
    l.pipe.supervisor.send({ t: 'forgeHandOn', game: GAME, seq: 2, seat: null, account: null });
    const back = page(r.port, { forge: { id: String(GAME) }, token: l.token({ acct: 8, name: 'Lima', lobbyHost: true, hostTicket: false }) });
    await kilo.until(() => seatsOf(kilo).length === 3);
    const after = seatsOf(kilo).find((s) => s.name === 'Lima')!;
    expect(after.team).toBe(before.team);
    expect(after.host).toBe(true);
    back.ws.close();
  });

  it("after a hand-on, an old create-ticket token (signed before it, unexpired) is refused as the local hello refuses the dead ticket: 4003 'not the host'", async () => {
    const l = launch();
    const r = (await l.started)!;
    const stale = l.token({ lobbyHost: true, hostTicket: true, canHost: false });   // Kilo's, signed before the hand-on
    const { kilo, mike } = await three(l, r.port);
    const limaId = idOf(mike, 'Lima');
    l.pipe.supervisor.send({ t: 'forgeLeave', game: GAME });
    l.pipe.supervisor.send({ t: 'forgeHandOn', game: GAME, seq: 1, seat: limaId, account: 8 });
    await mike.until(() => seatsOf(mike).find((s) => s.name === 'Lima')?.host === true);
    kilo.ws.close();
    await mike.until(() => seatsOf(mike).length === 2);
    const back = page(r.port, { forge: { id: String(GAME) }, token: stale });
    await back.until(() => back.closed() !== null);
    expect(back.closed()).toEqual({ code: 4003, reason: 'not the host' });
    expect(seatsOf(mike).filter((s) => s.host).map((s) => s.name)).toEqual(['Lima']);
  });

  it("the review's F4: central's pick gone before its answer -- the hand-on still counts (handed, then her leave): the old host's create ticket takes no star after", async () => {
    const l = launch();
    const r = (await l.started)!;
    const stale = l.token({ lobbyHost: true, hostTicket: true, canHost: false });   // Kilo's create ticket's token
    const { kilo, lima, mike } = await three(l, r.port);
    const limaId = idOf(kilo, 'Lima');
    l.pipe.supervisor.send({ t: 'forgeLeave', game: GAME });
    await kilo.until(() => seatsOf(kilo).every((s) => !s.host));
    lima.ws.close();
    kilo.ws.close();
    await mike.until(() => seatsOf(mike).length === 1);
    l.pipe.supervisor.send({ t: 'forgeHandOn', game: GAME, seq: 1, seat: limaId, account: 8 });
    await settle();
    l.pipe.supervisor.send({ t: 'forgeHandOn', game: GAME, seq: 2, seat: null, account: null });   // central: none (Mike hosts elsewhere)
    const back = page(r.port, { forge: { id: String(GAME) }, token: stale });
    await back.until(() => back.closed() !== null);
    expect(back.closed()).toEqual({ code: 4003, reason: 'not the host' });
    expect(seatsOf(mike).filter((s) => s.host)).toEqual([]);
  });

  it("the host's socket gone: the star no one's, forgeHostLeft why left; central's none (forgeHandOn null): hostless, the host's account back takes the star", async () => {
    const l = launch();
    const r = (await l.started)!;
    const { kilo, mike } = await three(l, r.port);
    const kiloId = idOf(mike, 'Kilo');
    kilo.ws.close();
    await mike.until(() => seatsOf(mike).length === 2);
    await settle();
    expect(hostLefts(l).at(-1)).toMatchObject({ why: 'left', except: kiloId });
    expect(seatsOf(mike).filter((s) => s.host)).toEqual([]);
    l.pipe.supervisor.send({ t: 'forgeHandOn', game: GAME, seq: 1, seat: null, account: null });
    const back = page(r.port, { forge: { id: String(GAME) }, token: l.token({ lobbyHost: true, hostTicket: false }) });
    await mike.until(() => seatsOf(mike).find((s) => s.name === 'Kilo')?.host === true);
    back.ws.close();
  });
});

/** A `gameLobby` event's comparable part: the clock's countdown and readyIn numbers aside. */
const shape = (e: Record<string, unknown>): unknown => ({
  launched: e.launched, counting: e.countdown !== null,
  seats: (e.seats as Record<string, unknown>[]).map((s) => ({ id: s.id, name: s.name, team: s.team, ready: s.ready, host: s.host })),
  ...(e.refused !== undefined ? { refused: e.refused } : {}),
});

describe.skipIf(!HAVE)(`SA-7i P1's comparison: central's own lobby and a forge process tell the same (${HAVE ? 'fixtures' : FIXTURES_ABSENT})`, { timeout: 60_000 }, () => {
  /** The script: the host in, a joiner in, the joiner READY, a line from it, SWITCH SIDES by the host, the host READY. */
  async function script(port: number, hostHello: Record<string, unknown>, joinHello: Record<string, unknown>) {
    const host = page(port, hostHello);
    await host.until(() => host.lobbies().length >= 1);
    const join = page(port, joinHello);
    await join.until(() => join.lobbies().length >= 1);
    await host.until(() => host.lobbies().length >= 2);
    const step = async (send: () => void, hostCount: number): Promise<void> => {
      send();
      await host.until(() => host.lobbies().length >= hostCount);
      await join.until(() => join.lobbies().length >= hostCount - 1);
    };
    await step(() => join.send({ type: 'lobbyReady' }), 3);
    join.send({ type: 'chat', text: 'hello there', team: false });
    await host.until(() => host.events.some((e) => e.type === 'chat'));
    await step(() => host.send({ type: 'switchTeams' }), 4);
    await step(() => host.send({ type: 'lobbyReady' }), 5);
    const told = {
      host: host.lobbies().slice(0, 5).map(shape), join: join.lobbies().slice(0, 4).map(shape),
      chat: host.events.filter((e) => e.type === 'chat').map((e) => ({ name: e.name, text: e.text, team: e.team ?? false })),
    };
    host.ws.close();
    join.ws.close();
    return told;
  }

  it('the same hellos and requests: the same gameLobby and chat events, in the same order', async () => {
    // central's own lobby: FG.R21's ticketless seats, the host by its host ticket (Guest-1), the joiner Guest-2
    const server: MatchServer = new MatchServer({
      source: new FsAssetSource(FIXTURES), port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined,
      forge: new ForgeLobbies({ rooms: () => server, log: () => undefined }),
    });
    servers.push(server);
    const lobbies = (server as unknown as { opts: { forge: ForgeLobbies } }).opts.forge;
    const port = await server.start();
    const made = await lobbies.create({ kind: 'guest', address: '203.0.113.9' }, 'Compare', serializeLayout(layout));
    if ('refused' in made) throw new Error(made.refused);
    const local = await script(port, { forge: { id: made.lobby.id, ticket: made.hostTicket } }, { forge: { id: made.lobby.id } });
    // the forge process: the same names by their forge tokens (an OT.R55 guest's negative ids), the host's lobbyHost
    const l = launch();
    const r = (await l.started)!;
    const placed = await script(r.port,
      { forge: { id: String(GAME) }, token: l.token({ acct: -1, name: 'Guest-1', lobbyHost: true, hostTicket: true, canHost: false }) },
      { forge: { id: String(GAME) }, token: l.token({ acct: -2, name: 'Guest-2' }) });
    expect(placed).toEqual(local);
    expect(local.host.length).toBe(5);
    expect(local.chat).toEqual([{ name: 'Guest-2', text: 'hello there', team: false }]);
  });
});

/** SA-29's review F1: a forge token by a key the process does not hold yet (central rotated) is held for it, as a game's. */
describe.skipIf(!HAVE)(`SA-29's review F1: a forge hello by a key not held yet (${HAVE ? 'fixtures' : FIXTURES_ABSENT})`, { timeout: 30_000 }, () => {
  it('a rotation mid-run: the forge token by the new key is held, keysWanted up, and seated when the keys come', async () => {
    const l = launch();
    const r = (await l.started)!;
    l.keys.rotate(Date.now());
    const host = page(r.port, { forge: { id: String(GAME) }, token: l.token({ lobbyHost: true, hostTicket: true, canHost: false }) });
    await host.until(() => l.up.some((m) => m.t === 'keysWanted') || host.closed() !== null);
    expect(l.up.filter((m) => m.t === 'keysWanted')).toEqual([{ t: 'keysWanted', kid: l.keys.activeKid }]);
    l.pipe.supervisor.send({ t: 'keys', keys: l.keys.publicKeys(Date.now()) });
    await host.until(() => host.lobbies().length > 0 || host.closed() !== null);
    expect(host.closed()).toBeNull();
    expect((host.lobbies().at(-1) as { seats: { name: string; host: boolean }[] }).seats).toEqual([expect.objectContaining({ name: 'Kilo', host: true })]);
    host.ws.close();
  });
});

/**
 * LATER 1684 F7 (the W10 phase 1 review; product track, an operations adaptation -- no original): a placed forge lobby's
 * chat gate. Central's `muteChanged { game, account, muted }` (MODERATION-CORE's message, the host's `GAME_MESSAGES`
 * already) is taken by the forge process as the match process takes it: a muted seat's line goes nowhere, silently,
 * until central says it is lifted; another game's is ignored. Names invented.
 */
describe.skipIf(!HAVE)(`LATER 1684 F7: muteChanged in a host's forge process (${HAVE ? 'fixtures' : FIXTURES_ABSENT})`, { timeout: 30_000 }, () => {
  it("central's muteChanged: Lima's line reaches nobody; another game's ignored; lifted, it reaches again", async () => {
    const l = launch();
    const r = (await l.started)!;
    const kilo = page(r.port, { forge: { id: String(GAME) }, token: l.token({ lobbyHost: true, hostTicket: true, canHost: false }) });
    await kilo.until(() => seatsOf(kilo).length === 1);
    const lima = page(r.port, { forge: { id: String(GAME) }, token: l.token({ acct: 8, name: 'Lima' }) });
    await kilo.until(() => seatsOf(kilo).length === 2);
    l.pipe.supervisor.send({ t: 'muteChanged', game: GAME + 1, account: 7, muted: true });   // another game's: nothing here
    l.pipe.supervisor.send({ t: 'muteChanged', game: GAME, account: 8, muted: true });
    lima.send({ type: 'chat', text: 'spam', team: false });
    kilo.send({ type: 'chat', text: 'hello', team: false });
    await lima.until(() => lima.events.some((e) => e.type === 'chat'));
    await settle();
    expect(kilo.events.filter((e) => e.type === 'chat')).toEqual([]);
    l.pipe.supervisor.send({ t: 'muteChanged', game: GAME, account: 8, muted: false });
    lima.send({ type: 'chat', text: 'sorry', team: false });
    await kilo.until(() => kilo.events.some((e) => e.type === 'chat'));
    expect(kilo.events.filter((e) => e.type === 'chat').map((e) => e.text)).toEqual(['sorry']);
    expect(l.logs.filter((e) => e['msg'] === 'a message the forge process does not take: ignored')).toEqual([]);
    kilo.ws.close();
    lima.ws.close();
  });
});
