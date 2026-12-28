import { createPublicKey, verify } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NODE_PRIVATE_PREFIX, NODE_PUBLIC_PREFIX, NodeKey, helloSignatureInput, hostIdOf, keygen } from '../src/keys';
import {
  CONTROL_CLOSE, CONTROL_PROTOCOL_VERSION, HOST_RECONNECT_BASE_MS, HOST_RECONNECT_MAX_MS, HOST_REPORT_MS, HostLink,
  reconnectDelay, type HostState, type LinkPort,
} from '../src/link';
import * as hostLink from '../src/link';
import type { DeclaredPack } from '../../match/src/pipe';

/** P3's review F2: the hello's closed list's keep and bound (absent before the fold: its RED). */
const HOST_CLOSED_KEEP_MS_ADAPTATION = (hostLink as Record<string, unknown>).HOST_CLOSED_KEEP_MS_ADAPTATION as number;
const HOST_CLOSED_IN_HELLO_MAX = (hostLink as Record<string, unknown>).HOST_CLOSED_IN_HELLO_MAX as number;
import { startLocalSupervisor } from '../src/supervisor';

/**
 * SA-5 (the server split, SA.R5, SA.R16, SA.R18): the host's side -- its node key (an Ed25519 pair it generates; the
 * owner validates the public half on central), and the control link as a state machine with no socket in it. Product
 * track: the link is ours (OT.R27). Keys are generated at run time; none is in this file, and none may be printed.
 */

const state = (over: Partial<HostState> = {}): HostState => ({
  version: '20261018-abc1234', region: 'us-east', cap: 4, stems: ['MP1', 'MP2'],
  digests: { 'RUN/MP1.ZDB': 'a'.repeat(64) }, games: [], standing: [], users: 0, ...over,
});

/** A port that records what the link sends and how it closes. */
function port(): LinkPort & { sent: Record<string, unknown>[]; closedWith: [number, string] | null } {
  const p = {
    sent: [] as Record<string, unknown>[],
    closedWith: null as [number, string] | null,
    send(text: string) { p.sent.push(JSON.parse(text) as Record<string, unknown>); },
    close(code: number, reason: string) { p.closedWith = [code, reason]; },
  };
  return p;
}

const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
const welcome = (hostId: string, over: Record<string, unknown> = {}): string =>
  msg({ t: 'welcome', hostId, name: 'FIREHUGE', region: 'us-east', release: '20261018-abc1234', digests: { 'RUN/MP1.ZDB': 'a'.repeat(64) }, reportMs: HOST_REPORT_MS, origins: ['https://site.test'], ...over });

describe('SA-5: the node key', () => {
  it('keygen gives a public and a private text, each with its own prefix, and the private never prints', () => {
    const pair = keygen();
    expect(pair.publicKey.startsWith(NODE_PUBLIC_PREFIX)).toBe(true);
    expect(pair.privateKey.startsWith(NODE_PRIVATE_PREFIX)).toBe(true);
    const key = NodeKey.import(pair.privateKey);
    expect(key.publicKey).toBe(pair.publicKey);
    expect(key.hostId).toBe(hostIdOf(pair.publicKey));
    const secret = pair.privateKey.slice(NODE_PRIVATE_PREFIX.length);
    for (const shown of [JSON.stringify(key), String(key), inspect(key, { showHidden: true, depth: 5 })]) expect(shown).not.toContain(secret);
  });

  it('the hostId is the public key\'s RFC 7638 thumbprint: one key, one id, on both sides', () => {
    const a = keygen(), b = keygen();
    expect(hostIdOf(a.publicKey)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hostIdOf(a.publicKey)).not.toBe(hostIdOf(b.publicKey));
  });

  it('refuses a malformed private text, naming none of its bytes', () => {
    const pair = keygen();
    expect(() => NodeKey.import(pair.publicKey)).toThrow(/not a node key/);
    const bad = `${NODE_PRIVATE_PREFIX}${'A'.repeat(10)}`;
    try { NodeKey.import(bad); expect.unreachable(); } catch (e) { expect(String(e)).not.toContain('AAAAAAAAAA'); }
  });

  it('signs the challenge: Ed25519 over the context, the protocol version, the nonce, the hostId and the release', () => {
    const pair = keygen();
    const key = NodeKey.import(pair.privateKey);
    const sig = key.signHello('nonce-1', '20261018-abc1234');
    const x = pair.publicKey.slice(NODE_PUBLIC_PREFIX.length);
    const pub = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
    const input = helloSignatureInput('nonce-1', key.hostId, '20261018-abc1234');
    expect(input.toString('utf8')).toBe(`s2u-host-hello\n7\nnonce-1\n${key.hostId}\n20261018-abc1234`);   // protocol 7 since SA-7h (6 SA-9, 5 P3's review F2)
    expect(verify(null, input, pub, Buffer.from(sig, 'base64url'))).toBe(true);
    expect(verify(null, helloSignatureInput('nonce-2', key.hostId, '20261018-abc1234'), pub, Buffer.from(sig, 'base64url'))).toBe(false);
  });
});

describe('SA-5: the host side of the control link', () => {
  const key = NodeKey.import(keygen().privateKey);

  it('answers the challenge with a signed hello carrying its state, then reports only once welcomed', () => {
    const link = new HostLink({ key, state: () => state(), now: () => 1_234 });
    const p = port();
    link.opened(p);
    link.report();
    expect(p.sent).toEqual([]);                                               // nothing before the challenge's answer
    link.receive(msg({ t: 'challenge', nonce: 'n-1' }));
    expect(p.sent).toHaveLength(1);
    const hello = p.sent[0]!;
    expect(hello).toMatchObject({ v: 7, t: 'hello', hostId: key.hostId, ...state(), now: 1_234 });
    expect(hello.sig).toBe(key.signHello('n-1', state().version));
    link.report();
    expect(p.sent).toHaveLength(1);                                           // not welcomed yet
    link.receive(welcome(key.hostId));
    expect(link.phase).toBe('live');
    link.report();
    expect(p.sent.at(-1)).toEqual({ v: 7, t: 'report', ...state(), respawn: true, now: 1_234 });   // SA-23: the host's clock, checked by central; OT.R71: respawn played
  });

  it('reports on change, and not when nothing changed', () => {
    let s = state();
    const link = new HostLink({ key, state: () => s });
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(welcome(key.hostId));
    const before = p.sent.length;
    link.changed();
    expect(p.sent).toHaveLength(before);
    s = state({ users: 3 });
    link.changed();
    expect(p.sent).toHaveLength(before + 1);
    expect(p.sent.at(-1)).toMatchObject({ t: 'report', users: 3 });
  });

  it('holds and releases seats, and re-asserts its holds after each welcome (central released them at the drop)', () => {
    const link = new HostLink({ key, state: () => state() });
    let p = port();
    link.hold({ account: 7, game: 41 });                                     // before the link is up: kept, not sent
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(welcome(key.hostId));
    expect(p.sent.filter((m) => m.t === 'seatHeld')).toEqual([{ v: 7, t: 'seatHeld', account: 7, game: 41 }]);
    link.hold({ account: 8, game: 'MP2/classic', guest: true });
    link.release(7, 41);
    expect(p.sent.slice(-2)).toEqual([
      { v: 7, t: 'seatHeld', account: 8, game: 'MP2/classic', guest: true },
      { v: 7, t: 'seatReleased', account: 7, game: 41 },
    ]);
    link.closed(1006, '');
    p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n2' }));
    link.receive(welcome(key.hostId));
    expect(p.sent.filter((m) => m.t === 'seatHeld')).toEqual([{ v: 7, t: 'seatHeld', account: 8, game: 'MP2/classic', guest: true }]);
  });

  it('a seatRefused drops the hold and is handed to the supervisor', () => {
    const refused: unknown[] = [];
    const link = new HostLink({ key, state: () => state(), onSeatRefused: (r) => refused.push(r) });
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(welcome(key.hostId));
    link.hold({ account: 9, game: 5 });
    link.receive(msg({ t: 'seatRefused', account: 9, game: 5, reason: 'held elsewhere' }));
    expect(refused).toEqual([{ account: 9, game: 5, reason: 'held elsewhere' }]);
    expect(link.holds()).toEqual([]);
  });

  it('logs the welcome\'s digests that differ or are missing, and another release, naming the files (SA.R16)', () => {
    const lines: Record<string, unknown>[] = [];
    const link = new HostLink({ key, state: () => state(), log: (l) => lines.push(l) });
    link.opened(port());
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(welcome(key.hostId, { release: 'other', digests: { 'RUN/MP1.ZDB': 'b'.repeat(64), 'RUN/ZWEAPON.ZAR': 'c'.repeat(64) } }));
    const not = lines.find((l) => l.msg === 'not placeable');
    expect(not).toMatchObject({ release: 'other', version: '20261018-abc1234', files: [{ file: 'RUN/MP1.ZDB', why: 'differs' }, { file: 'RUN/ZWEAPON.ZAR', why: 'missing' }] });
  });

  it('closes a malformed message from central; SA-28: takes central\'s drain (its reason, or `drain` when it names none)', () => {
    const lines: Record<string, unknown>[] = [];
    const drains: string[] = [];
    const link = new HostLink({ key, state: () => state(), log: (l) => lines.push(l), onDrain: (r) => drains.push(r) });
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(welcome(key.hostId));
    link.receive(msg({ t: 'drain' }));
    link.receive(msg({ t: 'drain', reason: 'revoke' }));
    expect(p.closedWith).toBeNull();
    expect(drains).toEqual(['drain', 'revoke']);
    expect(link.drainedBy).toBe('revoke');
    link.receive('{ not json');
    expect(p.closedWith).toEqual([CONTROL_CLOSE.malformed.code, CONTROL_CLOSE.malformed.reason]);
  });

  it('SA-7c (protocol 3): keeps the welcome\'s page origins; refuses a welcome without them or with a bad one', () => {
    const ok = new HostLink({ key, state: () => state() });
    const p = port();
    ok.opened(p);
    ok.receive(msg({ t: 'challenge', nonce: 'n' }));
    ok.receive(welcome(key.hostId, { origins: ['https://site.test', 'http://127.0.0.1:5342'] }));
    expect(ok.phase).toBe('live');
    expect(ok.welcomed?.origins).toEqual(['https://site.test', 'http://127.0.0.1:5342']);
    for (const origins of [undefined, 'https://site.test', [''], [7], ['x'.repeat(257)]]) {
      const link = new HostLink({ key, state: () => state() });
      const q = port();
      link.opened(q);
      link.receive(msg({ t: 'challenge', nonce: 'n' }));
      link.receive(welcome(key.hostId, { origins }));
      expect(q.closedWith?.[0], JSON.stringify(origins)).toBe(CONTROL_CLOSE.malformed.code);
    }
  });

  it('refuses a welcome for another host', () => {
    const link = new HostLink({ key, state: () => state() });
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(welcome('someone-else'));
    expect(p.closedWith?.[0]).toBe(CONTROL_CLOSE.malformed.code);
    expect(link.phase).not.toBe('live');
  });

  it('reconnects with a capped backoff: doubling from the base to the cap, reset once welcomed', () => {
    expect(HOST_RECONNECT_BASE_MS).toBe(1_000);
    expect(HOST_RECONNECT_MAX_MS).toBe(30_000);
    expect([0, 1, 2, 3, 4, 5, 6, 40].map(reconnectDelay)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
    const link = new HostLink({ key, state: () => state() });
    expect([1006, 1006, 1006].map((c) => link.closed(c, ''))).toEqual([1_000, 2_000, 4_000]);
    link.opened(port());
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(welcome(key.hostId));
    expect(link.closed(1006, '')).toBe(1_000);
  });

  it('the release review\'s L6: the backoff\'s wait spread +-20% (a fleet dropped together does not return in step); the refusals\' and the rate\'s waits never spread', () => {
    const jitter = (hostLink as Record<string, unknown>).jitterReconnect as ((ms: number, random?: () => number) => number) | undefined;
    expect(jitter, 'link.ts jitterReconnect (L6)').toBeTypeOf('function');
    expect((hostLink as Record<string, unknown>).HOST_RECONNECT_JITTER_ADAPTATION).toBe(0.2);
    expect([0, 0.25, 0.5, 1].map((r) => jitter!(1_000, () => r))).toEqual([800, 900, 1_000, 1_200]);
    expect(jitter!(30_000, () => 1)).toBe(36_000);
    expect(jitter!(1_000, () => 7)).toBe(1_200);                             // a bad source held to the bounds
    for (let i = 0; i < 200; i++) { const w = jitter!(16_000); expect(w).toBeGreaterThanOrEqual(12_800); expect(w).toBeLessThanOrEqual(19_200); }
    // which waits are the backoff's (the adapter spreads only those)
    const link = new HostLink({ key, state: () => state() });
    const backing = (): unknown => (link as unknown as { backingOff: unknown }).backingOff;
    link.closed(1006, '');
    expect(backing()).toBe(true);
    link.closed(CONTROL_CLOSE.revoked.code, CONTROL_CLOSE.revoked.reason);
    expect(backing()).toBe(false);
    link.closed(CONTROL_CLOSE.rate.code, CONTROL_CLOSE.rate.reason);
    expect(backing()).toBe(false);
  });

  it('the release review\'s L6: the ws adapter waits the spread backoff before its next connect', async () => {
    const times: number[] = [];
    const server = createServer((s) => { times.push(Date.now()); s.destroy(); });   // every connect fails: the backoff's 1 s
    await new Promise<void>((res) => server.listen(0, '127.0.0.1', res));
    const { port: p } = server.address() as AddressInfo;
    const link = new HostLink({ key, state: () => state(), log: () => undefined });
    const conn = hostLink.connectHostLink(`ws://127.0.0.1:${p}/hosts/control`, link, { random: () => 1 } as hostLink.HostLinkLiveness);
    try {
      const t0 = Date.now();
      while (times.length < 2 && Date.now() - t0 < 5_000) await new Promise((r) => setTimeout(r, 20));
      expect(times.length).toBeGreaterThanOrEqual(2);
      expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(1_150);          // 1 s spread to 1.2 s (unspread: 1 s)
    } finally {
      conn.stop();
      await new Promise<void>((res) => server.close(() => res()));
    }
  }, 10_000);

  it('a refusal (unknown, revoked, a bad signature) waits the cap before the next try', () => {
    const link = new HostLink({ key, state: () => state() });
    expect(link.closed(CONTROL_CLOSE.revoked.code, CONTROL_CLOSE.revoked.reason)).toBe(HOST_RECONNECT_MAX_MS);
    expect(link.closed(CONTROL_CLOSE.unknown.code, CONTROL_CLOSE.unknown.reason)).toBe(HOST_RECONNECT_MAX_MS);
    expect(link.closed(CONTROL_CLOSE.badSignature.code, CONTROL_CLOSE.badSignature.reason)).toBe(HOST_RECONNECT_MAX_MS);
  });

  it('bye: says goodbye and closes normally, and a stopped link does not reconnect', () => {
    const link = new HostLink({ key, state: () => state() });
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(welcome(key.hostId));
    link.bye();
    expect(p.sent.at(-1)).toEqual({ v: 7, t: 'bye' });
    expect(p.closedWith).toEqual([1000, 'bye']);
    expect(link.closed(1000, 'bye')).toBeNull();
  });
});

describe('SA-6: the host answers a placement and takes central\'s pushes (protocol 2)', () => {
  const key = NodeKey.import(keygen().privateKey);
  const record = { game: 41, map: 'MP2', rulesSet: 0, rounds: 11, roundSeconds: 360, spectatorSlots: 0, weaponRestriction: 0, maxPlayers: 8, playerSeats: 8, host: 7, genericField3: 0, password: false, seats: [] };
  const live = (opts: ConstructorParameters<typeof HostLink>[0]) => {
    const link = new HostLink(opts);
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(welcome(key.hostId));
    return { link, p };
  };
  const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

  it('place: onPlace\'s door answered placed; its refusal placeRefused; with no onPlace refused "not placing"', async () => {
    const asked: unknown[] = [];
    const a = live({ key, state: () => state(), onPlace: (r) => { asked.push(r); return { door: 'ws://127.0.0.1:5343/g/41' }; } });
    a.link.receive(msg({ t: 'place', game: 41, record }));
    await flush();
    expect(asked).toEqual([record]);
    expect(a.p.sent.at(-1)).toEqual({ v: 7, t: 'placed', game: 41, door: 'ws://127.0.0.1:5343/g/41' });
    const b = live({ key, state: () => state(), onPlace: async () => ({ refused: 'full' }) });
    b.link.receive(msg({ t: 'place', game: 41, record }));
    await flush();
    expect(b.p.sent.at(-1)).toEqual({ v: 7, t: 'placeRefused', game: 41, reason: 'full' });
    const c = live({ key, state: () => state() });
    c.link.receive(msg({ t: 'place', game: 41, record }));
    await flush();
    expect(c.p.sent.at(-1)).toEqual({ v: 7, t: 'placeRefused', game: 41, reason: 'not placing' });
    const d = live({ key, state: () => state(), onPlace: () => { throw new Error('boom'); } });
    d.link.receive(msg({ t: 'place', game: 41, record }));
    await flush();
    expect(d.p.sent.at(-1)).toEqual({ v: 7, t: 'placeRefused', game: 41, reason: 'failed' });
  });

  it('an answer after the link went is not sent (central times the placement out)', async () => {
    let answer: ((a: { door: string }) => void) | null = null;
    const a = live({ key, state: () => state(), onPlace: () => new Promise((ok) => { answer = ok; }) });
    a.link.receive(msg({ t: 'place', game: 41, record }));
    a.link.closed(1006, '');
    const sent = a.p.sent.length;
    answer!({ door: 'ws://127.0.0.1:5343/g/41' });
    await flush();
    expect(a.p.sent).toHaveLength(sent);
  });

  it('a malformed place closes the link (no record, another game\'s record)', () => {
    const a = live({ key, state: () => state() });
    a.link.receive(msg({ t: 'place', game: 41, record: { ...record, game: 42 } }));
    expect(a.p.closedWith?.[0]).toBe(CONTROL_CLOSE.malformed.code);
    const b = live({ key, state: () => state() });
    b.link.receive(msg({ t: 'place', game: 41 }));
    expect(b.p.closedWith?.[0]).toBe(CONTROL_CLOSE.malformed.code);
  });

  it('central\'s pushes reach onGame whole; with no onGame they are logged and ignored; one with no game closes', () => {
    const got: unknown[] = [];
    const a = live({ key, state: () => state(), onGame: (m) => got.push(m) });
    const pushes = [
      { t: 'seatFreed', game: 41, account: 7, close: 4008 }, { t: 'gameEnded', game: 41 }, { t: 'worldChanged', game: 41, genericField3: 5 },
      { t: 'loadoutChanged', game: 41, account: 7, loadouts: [] }, { t: 'ignoreChanged', game: 41, account: 7, ignore: [8] },
    ];
    for (const m of pushes) a.link.receive(msg(m));
    expect(got).toEqual(pushes.map((m) => ({ v: 7, ...m })));
    expect(a.p.closedWith).toBeNull();
    const lines: Record<string, unknown>[] = [];
    const b = live({ key, state: () => state(), log: (l) => lines.push(l) });
    b.link.receive(msg({ t: 'gameEnded', game: 41 }));
    expect(b.p.closedWith).toBeNull();
    expect(lines.some((l) => l.t === 'gameEnded')).toBe(true);
    b.link.receive(msg({ t: 'seatFreed', account: 7 }));
    expect(b.p.closedWith?.[0]).toBe(CONTROL_CLOSE.malformed.code);
  });

  it('handOver tells central the game\'s new host, only while live', () => {
    const a = live({ key, state: () => state() });
    a.link.handOver(41, 8);
    expect(a.p.sent.at(-1)).toEqual({ v: 7, t: 'hostHandOver', game: 41, host: 8 });
    a.link.closed(1006, '');
    const n = a.p.sent.length;
    a.link.handOver(41, 9);
    expect(a.p.sent).toHaveLength(n);
  });

  it('P3\'s review F2 (protocol 5): the hello lists the games closed in the last HOST_CLOSED_KEEP_MS_ADAPTATION, at most a bound', () => {
    expect(HOST_CLOSED_KEEP_MS_ADAPTATION).toBe(120_000);
    const clock = { t: 1_000 };
    const link = new HostLink({ key, state: () => state(), now: () => clock.t });
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(welcome(key.hostId));
    link.closed(1006, '');
    link.gameClosed(41, 'ended');                                          // dropped on the wire: the link is down
    clock.t += 60_000;
    const p2 = port();
    link.opened(p2);
    link.receive(msg({ t: 'challenge', nonce: 'n2' }));
    expect(p2.sent[0]).toMatchObject({ t: 'hello', closed: [{ game: 41, reason: 'ended' }] });
    link.receive(welcome(key.hostId));
    link.closed(1006, '');
    clock.t += HOST_CLOSED_KEEP_MS_ADAPTATION;
    const p3 = port();
    link.opened(p3);
    link.receive(msg({ t: 'challenge', nonce: 'n3' }));
    expect(p3.sent[0]).toMatchObject({ t: 'hello', closed: [] });          // past the keep: forgotten
    for (let g = 1; g <= HOST_CLOSED_IN_HELLO_MAX + 5; g++) link.gameClosed(g, 'empty');
    const p4 = port();
    link.closed(1006, '');
    link.opened(p4);
    link.receive(msg({ t: 'challenge', nonce: 'n4' }));
    expect((p4.sent[0]!.closed as unknown[]).length).toBe(HOST_CLOSED_IN_HELLO_MAX);   // the newest kept
  });

  it('SA-8a (protocol 4): central\'s resultAck goes to onResultAck, logged with none; a malformed one closes the link', () => {
    const acks: unknown[] = [];
    const a = live({ key, state: () => state(), onResultAck: (x) => acks.push(x) });
    const ack = { t: 'resultAck', game: 41, match: { serial: 2, startedAt: 9_000 }, key: 3, outcome: 'counted' };
    a.link.receive(msg(ack));
    a.link.receive(msg({ ...ack, key: 'end', outcome: 'seen' }));
    expect(a.p.closedWith).toBeNull();
    expect(acks).toEqual([
      { game: 41, match: { serial: 2, startedAt: 9_000 }, key: 3, outcome: 'counted' },
      { game: 41, match: { serial: 2, startedAt: 9_000 }, key: 'end', outcome: 'seen' },
    ]);
    const lines: Record<string, unknown>[] = [];
    const b = live({ key, state: () => state(), log: (l) => lines.push(l) });
    b.link.receive(msg(ack));
    expect(b.p.closedWith).toBeNull();
    expect(lines.some((l) => l.msg === 'a result ack, and no outbox to take it')).toBe(true);
    for (const bad of [{ ...ack, key: 0 }, { ...ack, outcome: 'maybe' }, { ...ack, match: { serial: 2 } }, { ...ack, game: 'x' }]) {
      const c = live({ key, state: () => state() });
      c.link.receive(msg(bad));
      expect(c.p.closedWith?.[0], JSON.stringify(bad)).toBe(CONTROL_CLOSE.malformed.code);
    }
  });

  it('SA-7c2 (protocol 3): gameClosed and voteBan tell central, only while live', () => {
    const a = live({ key, state: () => state() });
    a.link.gameClosed(41, 'crashed');
    a.link.voteBan(41, 7);
    expect(a.p.sent.slice(-2)).toEqual([
      { v: 7, t: 'gameClosed', game: 41, reason: 'crashed' },
      { v: 7, t: 'voteBan', game: 41, account: 7 },
    ]);
    a.link.closed(1006, '');
    const n = a.p.sent.length;
    a.link.gameClosed(42, 'failed');
    a.link.voteBan(42, 7);
    expect(a.p.sent).toHaveLength(n);
    // the batch review's F4: a reason past central's bound is cut to it, never sent whole (central would close the link)
    const b = live({ key, state: () => state() });
    b.link.gameClosed(43, 'x'.repeat(100));
    expect((b.p.sent.at(-1) as { reason: string }).reason).toHaveLength(32);
  });

  it('LATER 537 (protocol 7 unchanged, additive): a close the supervisor reports carries its bounded detail, live and in the next hello', () => {
    const clock = { t: 1_000 };
    const a = live({ key, state: () => state(), now: () => clock.t });
    const close = a.link.gameClosed.bind(a.link) as (game: number, reason: string, detail?: unknown) => void;
    close(41, 'crashed', { code: null, signal: 'SIGABRT', fatal: 'heap' });
    close(42, 'failed', { code: 70, signal: null, fatal: 'TypeError' });
    close(43, 'ended');                                                    // the process's own close: no detail
    // bounded at the link too: a signal or a fatal outside its form is dropped, never sent (central would drop it)
    close(44, 'crashed', { code: 3, signal: 'ENOSPAWN', fatal: '/srv/app/x.js:1' });
    close(45, 'crashed', { code: 1.5, signal: 'SIG' + 'A'.repeat(13), fatal: 'x'.repeat(33) });
    expect(a.p.sent.filter((m) => m.t === 'gameClosed')).toEqual([
      { v: 7, t: 'gameClosed', game: 41, reason: 'crashed', detail: { code: null, signal: 'SIGABRT', fatal: 'heap' } },
      { v: 7, t: 'gameClosed', game: 42, reason: 'failed', detail: { code: 70, signal: null, fatal: 'TypeError' } },
      { v: 7, t: 'gameClosed', game: 43, reason: 'ended' },
      { v: 7, t: 'gameClosed', game: 44, reason: 'crashed', detail: { code: 3, signal: null } },
      { v: 7, t: 'gameClosed', game: 45, reason: 'crashed', detail: { code: null, signal: null } },
    ]);
    a.link.closed(1006, '');
    close(46, 'crashed', { code: null, signal: 'SIGKILL' });              // the link down: kept for the hello
    const p2 = port();
    a.link.opened(p2);
    a.link.receive(msg({ t: 'challenge', nonce: 'n2' }));
    const closed = (p2.sent[0] as { closed: unknown[] }).closed;
    expect(closed).toContainEqual({ game: 41, reason: 'crashed', detail: { code: null, signal: 'SIGABRT', fatal: 'heap' } });
    expect(closed).toContainEqual({ game: 43, reason: 'ended' });
    expect(closed).toContainEqual({ game: 46, reason: 'crashed', detail: { code: null, signal: 'SIGKILL' } });
  });
  it("SA-24 (the mid-lane review's 3.1): a vote ban is never dropped -- kept until its game closes, told at once while live and again at every welcome (a ban sent into a dead socket before its cut was found is not lost)", () => {
    const a = live({ key, state: () => state() });
    a.link.voteBan(41, 7);
    expect(a.p.sent.filter((m) => m.t === 'voteBan')).toEqual([{ v: 7, t: 'voteBan', game: 41, account: 7 }]);
    a.link.closed(1006, '');
    a.link.voteBan(42, 8);                                                // the link down: kept
    const p2 = port();
    a.link.opened(p2);
    a.link.receive(msg({ t: 'challenge', nonce: 'n2' }));
    a.link.receive(welcome(key.hostId));
    expect(p2.sent.filter((m) => m.t === 'voteBan')).toEqual([
      { v: 7, t: 'voteBan', game: 41, account: 7 }, { v: 7, t: 'voteBan', game: 42, account: 8 },
    ]);
    a.link.gameClosed(41, 'ended');                                       // its game over: its bans let go
    a.link.closed(1006, '');
    const p3 = port();
    a.link.opened(p3);
    a.link.receive(msg({ t: 'challenge', nonce: 'n3' }));
    a.link.receive(welcome(key.hostId));
    expect(p3.sent.filter((m) => m.t === 'voteBan')).toEqual([{ v: 7, t: 'voteBan', game: 42, account: 8 }]);
  });

  it('SEAT_CLAIM_ADAPTATION (protocol 7 unchanged, additive): seatPlaying only to a central whose welcome says seatClaims; kept until its game closes and told again at each such welcome', () => {
    const a = live({ key, state: () => state() });                     // welcomed without seatClaims: an older central
    a.link.seatPlaying(41, 7);
    expect(a.p.sent.filter((m) => m.t === 'seatPlaying')).toEqual([]);
    a.link.closed(1006, '');
    a.link.seatPlaying(42, 8);                                            // the link down: kept
    a.link.seatPlaying(42, 8);                                            // the same promotion: one
    const p2 = port();
    a.link.opened(p2);
    a.link.receive(msg({ t: 'challenge', nonce: 'n2' }));
    a.link.receive(welcome(key.hostId, { seatClaims: true }));
    expect(p2.sent.filter((m) => m.t === 'seatPlaying')).toEqual([
      { v: 7, t: 'seatPlaying', game: 41, account: 7 }, { v: 7, t: 'seatPlaying', game: 42, account: 8 },
    ]);
    a.link.seatPlaying(43, 9);                                            // live and taken: at once
    expect(p2.sent.at(-1)).toEqual({ v: 7, t: 'seatPlaying', game: 43, account: 9 });
    a.link.seatPlaying(44, 10);
    a.link.release(10, 44, true);                                         // its account left that game: let go (a fresh review's finding, 2026-11-25)
    a.link.gameClosed(41, 'ended');                                       // its game over: let go
    a.link.closed(1006, '');
    const p3 = port();
    a.link.opened(p3);
    a.link.receive(msg({ t: 'challenge', nonce: 'n3' }));
    a.link.receive(welcome(key.hostId, { seatClaims: true }));
    expect(p3.sent.filter((m) => m.t === 'seatPlaying').map((m) => (m as { game: number }).game)).toEqual([42, 43]);
    const b = live({ key, state: () => state() });
    b.link.closed(1006, '');
    const p4 = port();
    b.link.opened(p4);
    b.link.receive(msg({ t: 'challenge', nonce: 'n4' }));
    b.link.receive(welcome(key.hostId, { seatClaims: 'yes' }));          // a malformed flag: the welcome refused
    expect(p4.closedWith?.[0]).toBe(CONTROL_CLOSE.malformed.code);
  });

  it('SA-24: the bans kept are bounded (HOST_VOTE_BANS_MAX_ADAPTATION): past it the oldest is let go, logged; a ban told twice is one', () => {
    const MAX = (hostLink as Record<string, unknown>).HOST_VOTE_BANS_MAX_ADAPTATION as number;
    expect(MAX).toBeGreaterThan(0);
    const lines: Record<string, unknown>[] = [];
    const a = live({ key, state: () => state(), log: (l) => lines.push(l) });
    a.link.closed(1006, '');
    a.link.voteBan(40, 1);
    a.link.voteBan(40, 1);                                                // the same ban: one
    for (let i = 0; i < MAX; i++) a.link.voteBan(41, 100 + i);
    const p2 = port();
    a.link.opened(p2);
    a.link.receive(msg({ t: 'challenge', nonce: 'n2' }));
    a.link.receive(welcome(key.hostId));
    const told = p2.sent.filter((m) => m.t === 'voteBan');
    expect(told).toHaveLength(MAX);
    expect(told[0]).toEqual({ v: 7, t: 'voteBan', game: 41, account: 100 });   // the oldest (40/1) let go
    expect(lines.some((l) => l.msg === 'vote bans past their bound: the oldest let go')).toBe(true);
  });
});

describe('SA-5: the supervisor skeleton', () => {
  const root = mkdtempSync(join(tmpdir(), 'sa5-sup-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('reads its disc, owns the link and the report: version, region, cap, stems, digests; no games or rooms yet', async () => {
    for (const f of ['RUN/MP1.ZDB', 'RUN/MP12.ZDB', 'RUN/READERC.ZAR']) {
      mkdirSync(join(root, 'RUN'), { recursive: true });
      writeFileSync(join(root, f), f);
    }
    const pair = keygen();
    let connectedTo: string | null = null;
    let stopped = false;
    const sup = await startLocalSupervisor({
      central: 'ws://127.0.0.1:1/hosts/control', privateKey: pair.privateKey, version: 'r1', region: 'eu-west', cap: 2, disc: root,
      connect: (url) => { connectedTo = url; return { stop: () => { stopped = true; } }; },
    });
    expect(connectedTo).toBe('ws://127.0.0.1:1/hosts/control');
    expect(sup.hostId).toBe(hostIdOf(pair.publicKey));
    const s = sup.state();
    expect(s).toMatchObject({ version: 'r1', region: 'eu-west', cap: 2, stems: ['MP1', 'MP12'], games: [], standing: [], users: 0 });
    expect(Object.keys(s.digests)).toEqual(['RUN/MP1.ZDB', 'RUN/MP12.ZDB', 'RUN/READERC.ZAR']);
    sup.stop();
    expect(stopped).toBe(true);
  });
});

/**
 * MS-3 (the match stats plan; MS.R4, MS.R6; product track, an adaptation): central's welcome advertises the match records
 * (`matchRecords: true`, additive at protocol 7) -- the host reads it, and sends a game's `matchRecord` part only while its
 * last welcome said so; a welcome without it (an older central, which would close the link on the type) gets none.
 */
describe('MS-3: the welcome\'s matchRecords flag and the matchRecord part', () => {
  const key = NodeKey.import(keygen().privateKey);
  const part = { t: 'matchRecord' as const, part: 'close' as const, game: 41, match: { room: '41', serial: 1, startedAt: 9_000 }, ended: 'abandoned' as const, endedAt: 9_500, totals: [] };
  const live = (over: Record<string, unknown> = {}) => {
    const link = new HostLink({ key, state: () => state() });
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n-1' }));
    link.receive(welcome(key.hostId, over));
    return { link, p };
  };

  it('MS-3: the hello flag is read and matchRecord forwarded', () => {
    const { link, p } = live({ matchRecords: true });
    expect(link.phase).toBe('live');
    expect(link.welcomed?.matchRecords).toBe(true);
    link.matchRecord(part);
    expect(p.sent.at(-1)).toEqual({ v: 7, ...part });
    expect(hostLink.CONTROL_MESSAGES.matchRecord).toEqual({ from: 'host', implemented: true, since: 7 });
  });

  it('MS-3: a welcome without the flag sends no record; a malformed flag closes the link', () => {
    const { link, p } = live();
    expect(link.welcomed).not.toHaveProperty('matchRecords');
    const before = p.sent.length;
    link.matchRecord(part);
    expect(p.sent).toHaveLength(before);
    const bad = live({ matchRecords: 'yes' });
    expect(bad.p.closedWith?.[0]).toBe(CONTROL_CLOSE.malformed.code);
  });

  it('MS-3: no record while not live; HS-234: it is kept, and sent after the welcome', () => {
    const link = new HostLink({ key, state: () => state() });
    const p = port();
    link.opened(p);
    link.matchRecord(part);
    expect(p.sent).toEqual([]);
    link.receive(msg({ t: 'challenge', nonce: 'n-1' }));
    link.matchRecord({ ...part, endedAt: 9_600 });
    expect(p.sent.map((m) => m.t)).toEqual(['hello']);                        // nothing of a record before the welcome
    link.receive(welcome(key.hostId, { matchRecords: true }));
    expect(p.sent.slice(1)).toEqual([{ v: 7, ...part }, { v: 7, ...part, endedAt: 9_600 }]);
  });
});

/**
 * HS-234 (the match stats plan, MS.R7 amended by OT.R268; product track, an adaptation): a match record's parts handed
 * over while central is unreachable are kept in the host's memory and sent, in order, after the next welcome that takes
 * them -- bounded, in slices under central's rate -- and the parts sent just before a drop are sent again first.
 */
describe('HS-234: the match records kept while central is unreachable', () => {
  const key = NodeKey.import(keygen().privateKey);
  /** The bounds as `matchRecordQueue.ts` names them (pinned below). */
  const QUEUE_PARTS = 2_048, QUEUE_BYTES = 32 * 1_048_576, SLICE_PARTS = 16, SLICE_BYTES = 512 * 1_024, SLICE_MS = 1_000, RESEND_MS = 30_000, RESEND_PARTS = 256;
  type Part = Parameters<HostLink['matchRecord']>[0];
  const identity = (serial: number) => ({ t: 'matchRecord' as const, game: 41, match: { room: '41', serial, startedAt: 9_000 } });
  const open = (serial = 1): Part => ({ ...identity(serial), part: 'open', map: 'MP2', mode: 'DEMOLITION', gameType: 2,
    settings: { roundSeconds: 300, maxRounds: 7, friendlyFire: false, maxPlayers: 16, teamSize: 8, eqLimit: 0 }, lobbyName: '', host: '1', seats: [] });
  const round = (n: number, reason = 'time', serial = 1): Part => ({ ...identity(serial), part: 'round', round: n, winner: 0, reason, ms: 1_000, seats: [], events: [], eventsDropped: 0 });
  const close = (serial = 1): Part => ({ ...identity(serial), part: 'close', ended: 'complete', endedAt: 9_500, totals: [] });
  /** A record part in short: its serial, its kind and a round's number. */
  const short = (m: Record<string, unknown>): string => `${(m.match as { serial: number }).serial}:${String(m.part)}${m.round === undefined ? '' : String(m.round)}`;
  const records = (p: ReturnType<typeof port>): string[] => p.sent.filter((m) => m.t === 'matchRecord').map(short);

  const rig = (over: Partial<ConstructorParameters<typeof HostLink>[0]> = {}) => {
    const lines: Record<string, unknown>[] = [];
    const clock = { t: 1_000_000 };
    const link = new HostLink({ key, state: () => state(), log: (l) => lines.push(l), now: () => clock.t, ...over });
    /** A new link to central, welcomed (`matchRecords: true` unless said otherwise). */
    const connect = (flags: Record<string, unknown> = { matchRecords: true }, p: ReturnType<typeof port> & { buffered?: () => number } = port()) => {
      link.opened(p);
      link.receive(msg({ t: 'challenge', nonce: 'n-1' }));
      link.receive(welcome(key.hostId, flags));
      return p;
    };
    const warnings = () => lines.filter((l) => l.level === 'warn' && /match record/.test(String(l.msg)));
    return { link, clock, lines, connect, warnings };
  };

  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('a round and a close handed over while the link is down are sent after the welcome, in order, the results first', () => {
    const entry = { hostId: key.hostId, game: 41, match: { serial: 1, startedAt: 9_000 }, key: 1 as const, raw: '{}', sig: 's' };
    const { link, clock, connect, warnings } = rig({ outbox: { pending: () => [entry], acked: () => undefined, setAside: () => undefined } });
    const first = connect();
    link.matchRecord(open());
    expect(records(first)).toEqual(['1:open']);
    clock.t += RESEND_MS + 1;                                                 // long since taken: not sent again
    link.closed(1006, 'dropped');
    link.matchRecord(round(1));
    link.matchRecord(close());
    expect(records(first)).toEqual(['1:open']);
    const second = connect();
    expect(records(second)).toEqual(['1:round1', '1:close']);
    const kinds = second.sent.map((m) => m.t);
    expect(kinds.indexOf('roundResult')).toBeGreaterThan(-1);
    expect(kinds.indexOf('roundResult')).toBeLessThan(kinds.indexOf('matchRecord'));
    expect(second.sent.find((m) => m.part === 'round')).toEqual({ v: 7, ...round(1) });
    vi.advanceTimersByTime(10 * SLICE_MS);
    expect(records(second)).toHaveLength(2);                                  // once
    expect(warnings()).toEqual([]);
  });

  it('a long queue leaves in slices, bounded in parts and in bytes, and a new part goes behind it', () => {
    const { link, connect } = rig();
    for (let n = 1; n <= 40; n++) link.matchRecord(round(n));
    const p = connect();
    expect(records(p)).toHaveLength(SLICE_PARTS);
    link.matchRecord(close());                                                // handed over while the queue drains
    expect(records(p)).toHaveLength(SLICE_PARTS);
    vi.advanceTimersByTime(SLICE_MS);
    expect(records(p)).toHaveLength(2 * SLICE_PARTS);
    vi.advanceTimersByTime(SLICE_MS);
    expect(records(p)).toEqual([...Array.from({ length: 40 }, (_, i) => `1:round${i + 1}`), '1:close']);
    link.matchRecord(open(2));                                                // the queue empty: at once, as before
    expect(records(p).at(-1)).toBe('2:open');

    const big = rig();
    for (let n = 1; n <= 5; n++) big.link.matchRecord(round(n, 'x'.repeat(250_000)));
    const q = big.connect();
    for (let seen = 0; seen < 5;) {
      const slice = q.sent.filter((m) => m.t === 'matchRecord').slice(seen);
      expect(slice.length).toBeGreaterThan(0);
      expect(slice.reduce((sum, m) => sum + Buffer.byteLength(JSON.stringify(m), 'utf8'), 0)).toBeLessThanOrEqual(SLICE_BYTES);
      seen += slice.length;
      vi.advanceTimersByTime(SLICE_MS);
    }
    expect(records(q)).toHaveLength(5);
  });

  it('a link that drops while the queue drains keeps the rest, in order', () => {
    const { link, clock, connect } = rig();
    for (let n = 1; n <= 20; n++) link.matchRecord(round(n));
    connect();
    clock.t += RESEND_MS + 1;
    link.closed(1006, 'dropped');
    vi.advanceTimersByTime(5 * SLICE_MS);
    expect(records(connect())).toEqual(['1:round17', '1:round18', '1:round19', '1:round20']);
  });

  it('past the count the oldest rounds go, never the open or the close; one warning an outage', () => {
    const { link, connect, warnings } = rig();
    link.matchRecord(open());
    for (let n = 1; n <= QUEUE_PARTS; n++) link.matchRecord(round(n));
    link.matchRecord(close());
    expect(warnings()).toHaveLength(1);
    const p = connect();
    for (let i = 0; i < QUEUE_PARTS / SLICE_PARTS; i++) vi.advanceTimersByTime(SLICE_MS);
    const got = records(p);
    expect(got).toHaveLength(QUEUE_PARTS);
    expect(got.slice(0, 2)).toEqual(['1:open', '1:round3']);                  // rounds 1 and 2 dropped
    expect(got.at(-1)).toBe('1:close');
    expect(warnings()).toHaveLength(1);
    link.closed(1006, 'dropped');                                             // another outage: its own one warning
    for (let n = 1; n <= QUEUE_PARTS + 5; n++) link.matchRecord(round(n, 'time', 2));
    expect(warnings()).toHaveLength(2);
  });

  it('with opens and closes alone past the count, the oldest go', () => {
    const { link, connect } = rig();
    for (let n = 1; n <= QUEUE_PARTS + 1; n++) link.matchRecord(close(n));
    expect(records(connect())[0]).toBe('2:close');
  });

  it('past the bytes the oldest rounds go', () => {
    const { link, connect, warnings } = rig();
    const text = 'x'.repeat(250_000);
    const each = Buffer.byteLength(JSON.stringify({ v: 7, ...round(100, text) }), 'utf8');
    const fit = Math.floor(QUEUE_BYTES / each);
    for (let n = 100; n < 100 + fit + 3; n++) link.matchRecord(round(n, text));
    expect(warnings()).toHaveLength(1);
    expect(records(connect())[0]).toBe('1:round103');
  });

  it('an older central (a welcome without the flag) gets nothing, and what was kept is dropped', () => {
    const { link, connect } = rig();
    link.matchRecord(round(1));
    link.matchRecord(close());
    const old = connect({});
    vi.advanceTimersByTime(10 * SLICE_MS);
    link.matchRecord(open(2));
    expect(records(old)).toEqual([]);
    link.closed(1006, 'dropped');
    expect(records(connect())).toEqual([]);
  });

  it('the parts sent just before a drop are sent again, before the queue; the ones sent earlier are not', () => {
    const { link, clock, connect } = rig();
    connect();
    link.matchRecord(open());
    clock.t += RESEND_MS + 1;
    link.matchRecord(round(1));
    clock.t += RESEND_MS;
    link.matchRecord(round(2));
    link.closed(1006, 'dropped');
    link.matchRecord(close());
    clock.t += 3_600_000;                                                     // a long outage ages none of them
    expect(records(connect())).toEqual(['1:round1', '1:round2', '1:close']);
  });

  it('at most RESEND_PARTS are sent again, the newest', () => {
    const { link, connect } = rig();
    connect();
    for (let n = 1; n <= RESEND_PARTS + 4; n++) link.matchRecord(round(n));
    link.closed(1006, 'dropped');
    const p = connect();
    for (let i = 0; i < RESEND_PARTS / SLICE_PARTS; i++) vi.advanceTimersByTime(SLICE_MS);
    expect(records(p)).toHaveLength(RESEND_PARTS);
    expect(records(p)[0]).toBe('1:round5');
  });

  it('a link central closed as malformed, or for a message too long, sends nothing again: never a loop on one part', () => {
    for (const code of [CONTROL_CLOSE.malformed.code, 1009]) {
      const { link, connect } = rig();
      connect();
      link.matchRecord(round(1));
      link.closed(code, 'refused');
      link.matchRecord(round(2));
      expect(records(connect()), String(code)).toEqual(['1:round2']);
    }
  });

  it('the stop: one more slice before the bye when live, no wait; none when not live, and none after', () => {
    const { link, connect, warnings } = rig();
    for (let n = 1; n <= 40; n++) link.matchRecord(round(n));
    const p = connect();
    link.bye();
    expect(records(p)).toHaveLength(2 * SLICE_PARTS);
    expect(p.sent.at(-1)!.t).toBe('bye');
    expect(p.closedWith).toEqual([1000, 'bye']);
    expect(warnings()).toHaveLength(1);                                       // the 8 left are lost, and said
    link.matchRecord(close());
    vi.advanceTimersByTime(10 * SLICE_MS);
    expect(records(p)).toHaveLength(2 * SLICE_PARTS);

    const down = rig();
    down.link.matchRecord(round(1));
    down.link.bye();
    expect(down.warnings()).toHaveLength(1);
  });

  it('no slice leaves while the socket still holds more than one unsent: looked at again a slice\'s interval later', () => {
    const { link, connect } = rig();
    for (let n = 1; n <= 40; n++) link.matchRecord(round(n));
    let held = SLICE_BYTES + 1;
    const p = connect({ matchRecords: true }, Object.assign(port(), { buffered: () => held }));
    expect(records(p)).toEqual([]);
    vi.advanceTimersByTime(3 * SLICE_MS);
    expect(records(p)).toEqual([]);
    held = SLICE_BYTES;                                                       // one slice's bytes: let through
    vi.advanceTimersByTime(SLICE_MS - 1);
    expect(records(p)).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(records(p)).toHaveLength(SLICE_PARTS);
    held = SLICE_BYTES + 1;
    vi.advanceTimersByTime(3 * SLICE_MS);
    expect(records(p)).toHaveLength(SLICE_PARTS);
    link.bye();                                                               // nor at the stop: the bye alone
    expect(records(p)).toHaveLength(SLICE_PARTS);
    expect(p.sent.at(-1)!.t).toBe('bye');
  });

  it('recordsWaiting: the parts that wait, those put back after a drop among them', () => {
    const { link, connect } = rig();
    expect(link.recordsWaiting).toBe(0);
    link.matchRecord(round(1));
    expect(link.recordsWaiting).toBe(1);
    connect();
    expect(link.recordsWaiting).toBe(0);
    link.closed(1006, 'dropped');
    expect(link.recordsWaiting).toBe(1);
  });

  it('the bounds are the named ones', () => {
    const named = hostLink as Record<string, unknown>;
    expect([
      named.MATCH_RECORD_QUEUE_PARTS_MAX_ADAPTATION, named.MATCH_RECORD_QUEUE_BYTES_MAX_ADAPTATION, named.MATCH_RECORD_SLICE_PARTS_ADAPTATION,
      named.MATCH_RECORD_SLICE_BYTES_ADAPTATION, named.MATCH_RECORD_SLICE_MS_ADAPTATION, named.MATCH_RECORD_RESEND_MS_ADAPTATION, named.MATCH_RECORD_RESEND_PARTS_ADAPTATION,
    ]).toEqual([QUEUE_PARTS, QUEUE_BYTES, SLICE_PARTS, SLICE_BYTES, SLICE_MS, RESEND_MS, RESEND_PARTS]);
  });
});

describe('HS-234: the ws adapter says what its socket still holds', () => {
  it('the port\'s buffered() is the socket\'s unsent bytes', async () => {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise<void>((ok) => wss.once('listening', () => ok()));
    let opened!: (p: LinkPort) => void;
    const got = new Promise<LinkPort>((ok) => { opened = ok; });
    const link = { opened, receive: () => undefined, report: () => undefined, closed: () => null, pongMissed: () => undefined, bye: () => undefined } as unknown as HostLink;
    const conn = hostLink.connectHostLink(`ws://127.0.0.1:${(wss.address() as AddressInfo).port}`, link);
    try {
      const p = await got;
      expect(p.buffered?.()).toBe(0);
      // no turn of the loop between them, so nothing is read; more than any system's own buffers take (one send may be whole)
      for (let i = 0; i < 3; i++) p.send('x'.repeat(16_000_000));
      expect(p.buffered?.()).toBeGreaterThan(0);
    } finally {
      conn.stop();
      for (const c of wss.clients) c.terminate();
      await new Promise<void>((ok) => wss.close(() => ok()));
    }
  }, 20_000);
});

/**
 * MS-6 (the match stats plan; MS.R2; product track, an adaptation): the host's hello says `publicReplays: true` -- its
 * door's verifier takes central's public grants (`replays.ts`) -- additive at protocol 7: a central that does not know
 * the member ignores it (`readHostState` copies known members only).
 */
describe('MS-6: the hello\'s publicReplays flag', () => {
  it('MS-6: the hello carries publicReplays: true beside its state, every hello', () => {
    const key = NodeKey.import(keygen().privateKey);
    const link = new HostLink({ key, state: () => state(), now: () => 1_234 });
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n-1' }));
    expect(p.sent[0]).toMatchObject({ v: 7, t: 'hello', hostId: key.hostId, ...state(), publicReplays: true });
  });
});

/**
 * CMV-3 Part 3 (the community-mods plan; simulation track for process, our control link only): the link takes an injected
 * `declaredPacks` (the seam an operator's pack reader plugs into, the spec's CM-15; nothing reads a disk here), and the
 * hello carries `declaredPacks` ONLY when the host's own tier claim is `modded` AND the function is given -- never in a
 * report. No host build can claim `modded` yet (`community.ts` is CMV-4's): the link is built directly with that claim.
 * Pack ids, versions and hashes invented.
 */
describe("CMV-3: the hello declares a modded host's packs, and nothing else does", () => {
  const key = NodeKey.import(keygen().privateKey);
  const PACKS: DeclaredPack[] = [
    { id: 'alpha.content', version: '1.2.0', hash: 'a'.repeat(64), sides: 'client', kinds: ['content'] },
    { id: 'bravo.rules', version: '0.3.1', hash: 'b'.repeat(64), sides: 'both', kinds: ['rules', 'system'] },
  ];
  /** The hello and the first report of a link claiming `tier`, `declaredPacks` injected or not (the options a variable: the RED's commit has no such option yet). */
  function helloAndReport(tier: HostState['tier'], declaredPacks?: () => readonly DeclaredPack[]) {
    const o = { key, state: () => state(tier ? { tier } : {}), now: () => 1_234, ...(declaredPacks ? { declaredPacks } : {}) };
    const link = new HostLink(o);
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n-1' }));
    link.receive(welcome(key.hostId));
    link.report();
    return { hello: p.sent.find((m) => m.t === 'hello')!, report: p.sent.find((m) => m.t === 'report')! };
  }

  it('a trusted and a community claim send no declaredPacks, whatever is injected; nor does no claim at all', () => {
    for (const tier of [undefined, 'trusted', 'community'] as const) {
      for (const inject of [undefined, () => PACKS, () => [] as DeclaredPack[]]) {
        const { hello, report } = helloAndReport(tier, inject);
        expect(hello, String(tier)).toBeDefined();
        expect(hello, String(tier)).not.toHaveProperty('declaredPacks');
        expect(report, String(tier)).not.toHaveProperty('declaredPacks');
      }
    }
  });

  it('a modded claim with the function: the hello carries the list as given; the report never does', () => {
    const { hello, report } = helloAndReport('modded', () => PACKS);
    expect(hello).toMatchObject({ t: 'hello', tier: 'modded' });
    expect(hello.declaredPacks).toEqual(PACKS);
    expect(report).toBeDefined();
    expect(report).not.toHaveProperty('declaredPacks');
    expect(helloAndReport('modded', () => []).hello.declaredPacks).toEqual([]);   // an empty list is a declaration of none
  });

  it('a modded claim without the function sends none', () => {
    const { hello } = helloAndReport('modded');
    expect(hello).toMatchObject({ t: 'hello', tier: 'modded' });
    expect(hello).not.toHaveProperty('declaredPacks');
  });

  /**
   * The fresh review's finding 1: the reader is the operator's (CM-15) and may throw or return a list that does not read.
   * The link fails closed (`heldPacks`): the hello still goes, declaring none; a valid list goes as its canonical copy.
   */
  function helloWith(read: () => readonly DeclaredPack[]): { threw: unknown; hello: Record<string, unknown> | undefined } {
    const link = new HostLink({ key, state: () => state({ tier: 'modded' }), now: () => 1_234, declaredPacks: read });
    const p = port();
    link.opened(p);
    let threw: unknown = null;
    try { link.receive(msg({ t: 'challenge', nonce: 'n-1' })); } catch (e) { threw = e; }
    return { threw, hello: p.sent.find((m) => m.t === 'hello') };
  }

  it('a modded claim whose reader THROWS still sends its hello, declaring none (declaredPacks: [])', () => {
    const { threw, hello } = helloWith(() => { throw new Error('the operator\'s pack directory is unreadable'); });
    expect(threw).toBeNull();                                                   // nothing escapes receive
    expect(hello).toMatchObject({ t: 'hello', tier: 'modded' });
    expect(hello!.declaredPacks).toEqual([]);
    expect(JSON.stringify(hello)).not.toContain('unreadable');
  });

  it('a reader returning the same id twice sends declaredPacks: []', () => {
    const twice = [PACKS[0]!, { ...PACKS[0]!, version: '9.9.9' }];
    const { threw, hello } = helloWith(() => twice);
    expect(threw).toBeNull();
    expect(hello!.declaredPacks).toEqual([]);
  });

  it('a valid unsorted list, kinds out of order, goes as the sorted canonical copy', () => {
    const unsorted: DeclaredPack[] = [
      { id: 'zulu.rules', version: '0.3.1', hash: 'c'.repeat(64), sides: 'both', kinds: ['system', 'rules'] },
      { id: 'alpha.content', version: '1.2.0', hash: 'a'.repeat(64), sides: 'client', kinds: ['content'] },
    ];
    const { threw, hello } = helloWith(() => unsorted);
    expect(threw).toBeNull();
    expect(hello!.declaredPacks).toEqual([
      { id: 'alpha.content', version: '1.2.0', hash: 'a'.repeat(64), sides: 'client', kinds: ['content'] },
      { id: 'zulu.rules', version: '0.3.1', hash: 'c'.repeat(64), sides: 'both', kinds: ['rules', 'system'] },
    ]);
  });
});
