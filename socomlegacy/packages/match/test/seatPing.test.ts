import { createServer, connect as tcpConnect, type Server, type Socket } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { AssetSource } from '@s2u/archive';
import { groundGrid, packGround, PROTOCOL_VERSION, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import { MatchServer } from '../src/server';
import { PING_ROW_MAX_MS_ADAPTATION, PING_SCORE_RESEND_MS_ADAPTATION, Room, SCORE_EVERY_TICKS_PLACEHOLDER, smoothPing, type Conn } from '../src/room';

/**
 * PT195-4 (LATER 329, #458; product track, `PING_FROM_HEARTBEAT_ADAPTATION`): the score row's ping is the server's
 * own heartbeat round trip, smoothed, and the room log names it. The original's SELECT board has KILLS, DEATH and SCORE
 * columns and no ping (research 87 §12, research 91 §11: `FUN_0022a8b0` draws the board, `FUN_0022a290` its rows), so
 * the number is an adaptation and changes no rule of play. No disc: a flat map, the parser stubbed.
 */

describe('smoothPing (PT195-4)', () => {
  it('takes the first sample whole, then moves an eighth of the way, and drops what is not a round trip', () => {
    expect(smoothPing(0, 80)).toBe(80);
    expect(smoothPing(80, 160)).toBe(90);                         // 80 + (160 - 80) / 8
    expect(smoothPing(0, 0.4)).toBe(1);                           // a sub-millisecond loopback still reads
    expect(smoothPing(0, 5_000)).toBe(PING_ROW_MAX_MS_ADAPTATION);
    expect(smoothPing(80, -1)).toBe(80);
    expect(smoothPing(80, Number.NaN)).toBe(80);
    expect(smoothPing(80, 50_000)).toBe(80);                      // a stalled tab, not a round trip
  });
});

const parse = MatchServer.prototype as unknown as { parse(upper: string): Promise<{ map: SimMap; skeleton: { seal: never[]; terrorist: never[] }; kits: null }> };
const source: AssetSource = { list: async () => ['RUN/MP2.ZDB'], read: async () => { throw new Error('no disc here'); } };

function flatSimMap(): SimMap {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const ground = packGround(params, [floor], owners);
  const slot = (side: 0 | 1, x: number): SpawnSlot => ({
    side, index: 0, position: [x, 0, 0], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  return { stem: 'MP2', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots: [slot(0, -400), slot(1, 400)], respawns: [], notes: [] };
}

/** One way of delay on a TCP relay, so a heartbeat ping's round trip is about twice this. */
const ONE_WAY_MS = 40;

function delayingRelay(target: number, delayMs: number): Promise<{ port: number; stop(): Promise<void> }> {
  const sockets: Socket[] = [];
  const server: Server = createServer((page) => {
    const box = tcpConnect({ host: '127.0.0.1', port: target });
    sockets.push(page, box);
    const pipe = (from: Socket, to: Socket): void => {
      from.on('data', (buf: Buffer) => {
        const copy = Buffer.from(buf);
        setTimeout(() => { if (!to.destroyed) to.write(copy); }, delayMs);
      });
      from.on('error', () => to.destroy());
      from.on('end', () => { setTimeout(() => { if (!to.destroyed) to.end(); }, delayMs); });
    };
    pipe(page, box);
    pipe(box, page);
  });
  return new Promise((ok) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      ok({
        port,
        stop: () => new Promise((done) => { for (const s of sockets) s.destroy(); server.close(() => done()); }),
      });
    });
  });
}

interface Peer { ws: WebSocket; events: ServerEvent[] }

function open(port: number): Promise<Peer> {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const peer: Peer = { ws, events: [] };
    ws.on('message', (data, binary) => { if (!binary) peer.events.push(JSON.parse(data.toString()) as ServerEvent); });
    ws.on('open', () => ok(peer));
    ws.on('error', fail);
  });
}

const until = async (test: () => boolean, ms = 5000): Promise<void> => {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe('a seated round trip fills the scoreboard ping and the log (PT195-4)', () => {
  const log: Record<string, unknown>[] = [];
  let server: MatchServer;
  let relay: { port: number; stop(): Promise<void> };
  beforeAll(async () => {
    vi.spyOn(parse, 'parse').mockImplementation(() => Promise.resolve({ map: flatSimMap(), skeleton: { seal: [], terrorist: [] }, kits: null }));
    server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => log.push(e), heartbeatMs: 500, peerSilenceMs: 20_000 });
    const at = await server.start();
    relay = await delayingRelay(at, ONE_WAY_MS);
  });
  afterAll(async () => { await relay.stop(); await server.stop(); vi.restoreAllMocks(); });

  it('under a delayed line the score row ping is a plausible round trip, and one rtt line is written', async () => {
    const peer = await open(relay.port);
    peer.ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'Ping', map: 'MP2', rules: 'classic', session: 'PPPPPPPPPPPPPPPPPPPPPA' }));
    await until(() => peer.events.some((e) => e.type === 'welcome'));
    const id = (peer.events.find((e) => e.type === 'welcome') as Extract<ServerEvent, { type: 'welcome' }>).id;
    await until(() => log.some((e) => e.msg === 'rtt' && e.seat === id));
    await new Promise((r) => setTimeout(r, 1_200));                // more samples inside the 30 s log interval
    expect(log.filter((e) => e.msg === 'rtt' && e.seat === id)).toHaveLength(1);
    const line = log.find((e) => e.msg === 'rtt' && e.seat === id)!;
    expect(line['map']).toBe('MP2');
    const rtt = line['rttMs'] as number;
    const logged = line['ping'] as number;
    expect(rtt).toBeGreaterThanOrEqual(ONE_WAY_MS);
    expect(rtt).toBeLessThanOrEqual(ONE_WAY_MS * 2 + 200);
    expect(logged).toBeGreaterThanOrEqual(ONE_WAY_MS);
    expect(logged).toBeLessThanOrEqual(999);
    // Counted here, not at the welcome: a score the room sent at the join (ping 0) may still be on the delayed line.
    const before = peer.events.filter((e) => e.type === 'score').length;
    peer.ws.send(JSON.stringify({ type: 'score' }));
    await until(() => peer.events.filter((e) => e.type === 'score').length > before);
    const score = peer.events.filter((e): e is Extract<ServerEvent, { type: 'score' }> => e.type === 'score').at(-1)!;
    const ping = score.rows.find((r) => r.id === id)?.ping ?? 0;
    expect(ping).toBeGreaterThanOrEqual(ONE_WAY_MS);
    expect(ping).toBeLessThanOrEqual(999);
    peer.ws.close();
  });
});

const flatRoom = (): Room => new Room(flatSimMap(), null, { now: () => 0, random: () => 0.5, launchCountdownS: 0 }, null, null);
class Quiet implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void {}
}

describe('the row is rounded from an unrounded smoothed ping (PT195-4, the takeover review F3)', () => {
  it('a seat held at 100 that then answers a steady 96 reaches 96 on its score row', () => {
    const room = flatRoom();
    room.hello(1, new Quiet(), { type: 'hello', version: PROTOCOL_VERSION, name: 'Steady', map: 'MP2' }, '198.51.100.1');
    expect(room.noteRoundTrip(1, 100)).toBe(100);                 // the first sample whole: 100 held
    for (let i = 0; i < 40; i++) room.noteRoundTrip(1, 96);        // 4 ms off shrinks by 7/8 a sample: under 0.5 by the 16th
    const score = room.scoreEvent() as Extract<ServerEvent, { type: 'score' }>;
    expect(score.rows.find((r) => r.id === 1)?.ping).toBe(96);
  });
});

/** One way of delay longer than the heartbeat's interval: each pong comes back after the next ping has gone. */
const SLOW_ONE_WAY_MS = 150;

describe('a pong is timed against its own ping, however late (PT195-4, the takeover review F1)', () => {
  const log: Record<string, unknown>[] = [];
  let server: MatchServer;
  let relay: { port: number; stop(): Promise<void> };
  beforeAll(async () => {
    vi.spyOn(parse, 'parse').mockImplementation(() => Promise.resolve({ map: flatSimMap(), skeleton: { seal: [], terrorist: [] }, kits: null }));
    // A sweep every 100 ms under a 300 ms round trip: two more pings leave before each pong is back.
    server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => log.push(e), heartbeatMs: 100, peerSilenceMs: 20_000 });
    const at = await server.start();
    relay = await delayingRelay(at, SLOW_ONE_WAY_MS);
  });
  afterAll(async () => { await relay.stop(); await server.stop(); vi.restoreAllMocks(); });

  it('the logged round trip and the score row read the whole round trip, not the time since the last sweep', async () => {
    await lateRoundTrip(relay.port, log, 'PPPPPPPPPPPPPPPPPPPPPB');
  });
});

/** The case above, on its own server under `relay` (one seat): the rtt line's round trip, then the score row's. */
async function lateRoundTrip(port: number, log: Record<string, unknown>[], session: string): Promise<void> {
  const peer = await open(port);
  peer.ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'Late', map: 'MP2', rules: 'classic', session }));
  await until(() => peer.events.some((e) => e.type === 'welcome'));
  const id = (peer.events.find((e) => e.type === 'welcome') as Extract<ServerEvent, { type: 'welcome' }>).id;
  await until(() => log.some((e) => e.msg === 'rtt' && e.seat === id));
  const line = log.find((e) => e.msg === 'rtt' && e.seat === id)!;
  const rtt = line['rttMs'] as number;
  expect(rtt).toBeGreaterThanOrEqual(SLOW_ONE_WAY_MS * 2 - 20);  // a sweep's own clock would read under 100 + a tick
  expect(rtt).toBeLessThanOrEqual(SLOW_ONE_WAY_MS * 2 + 400);
  // LATER 473: a score the room sent before the first round trip was folded (ping 0) may still be on the delayed line
  // here; the answer is the first score after the request whose row carries a folded ping (any sample reads at least 1,
  // `smoothPing`) -- waited for, bounded (`until`'s 5 s): a row never filled times out red, a short one fails below.
  const scores = (): Extract<ServerEvent, { type: 'score' }>[] => peer.events.filter((e): e is Extract<ServerEvent, { type: 'score' }> => e.type === 'score');
  const pingOf = (s: Extract<ServerEvent, { type: 'score' }>): number => s.rows.find((r) => r.id === id)?.ping ?? 0;
  const before = scores().length;
  peer.ws.send(JSON.stringify({ type: 'score' }));
  await until(() => scores().slice(before).some((s) => pingOf(s) > 0));
  const score = scores().slice(before).find((s) => pingOf(s) > 0)!;
  expect(pingOf(score)).toBeGreaterThanOrEqual(SLOW_ONE_WAY_MS * 2 - 20);
  peer.ws.close();
}

/**
 * LATER 473: the interleaving the AWS gate box hit (B141's run 9), forced. The room's own scores -- the dirty-score
 * broadcast `SCORE_EVERY_TICKS_PLACEHOLDER` ticks after the join's lobby change, a round's start -- carry the ping as it
 * was when they left; one sent just before the first pong is folded (ping 0) is still on the delayed line when the rtt
 * line is read and `before` counted, and a wait for "one more score" takes it for the answer. Here the room broadcasts a
 * score just before it folds the first seated round trip, so that score is always on the line. A test-side ordering
 * only: the room's own `noteRoundTrip` runs unchanged after it.
 */
describe('a room score already on the line is not the score request\'s answer (PT195-4, LATER 473)', () => {
  const log: Record<string, unknown>[] = [];
  let server: MatchServer;
  let relay: { port: number; stop(): Promise<void> };
  beforeAll(async () => {
    vi.spyOn(parse, 'parse').mockImplementation(() => Promise.resolve({ map: flatSimMap(), skeleton: { seal: [], terrorist: [] }, kits: null }));
    const real = Room.prototype.noteRoundTrip;
    let forced = false;
    vi.spyOn(Room.prototype, 'noteRoundTrip').mockImplementation(function (this: Room, id: number, sampleMs: number) {
      const room = this as unknown as { players: Map<number, unknown>; broadcast(ev: ServerEvent): void };
      if (!forced && room.players.has(id)) {
        forced = true;
        room.broadcast(this.scoreEvent());                        // the seat's ping still 0: on the line from here
      }
      return real.call(this, id, sampleMs);
    });
    server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => log.push(e), heartbeatMs: 100, peerSilenceMs: 20_000 });
    const at = await server.start();
    relay = await delayingRelay(at, SLOW_ONE_WAY_MS);
  });
  afterAll(async () => { await relay.stop(); await server.stop(); vi.restoreAllMocks(); });

  it('the score row read is the answer\'s, with the whole round trip, under the forced ordering', async () => {
    await lateRoundTrip(relay.port, log, 'PPPPPPPPPPPPPPPPPPPPPC');
  });
});

/**
 * NCW-7 (`PING_SCORE_RESEND_MS_ADAPTATION`; product track, the owner's word 2026-11-05): the SELECT board's PING column
 * rides the `score` rows, sent only when the board changes. Once a heartbeat sweep (`Room.notePingSweep`), a seat's shown
 * ping that moved 5 ms or more from the value its last score rows carried, or its first reading, marks the board changed -- once a room
 * per sweep, whatever the number of seats; a smaller drift does not.
 */
describe('a moved ping re-sends the score rows once a heartbeat sweep (NCW-7)', () => {
  const setup = () => {
    const room = flatRoom();
    const a = new Quiet(), b = new Quiet(), w = new Quiet();
    room.hello(1, a, { type: 'hello', version: PROTOCOL_VERSION, name: 'Alfa', map: 'MP2' }, '198.51.100.1');
    room.hello(2, b, { type: 'hello', version: PROTOCOL_VERSION, name: 'Bravo', map: 'MP2' }, '198.51.100.2');
    room.hello(3, w, { type: 'hello', version: PROTOCOL_VERSION, name: 'Watcher', map: 'MP2', watch: true }, '198.51.100.3');
    const settle = (): void => { for (let k = 0; k <= SCORE_EVERY_TICKS_PLACEHOLDER; k++) room.step(); };
    settle();
    const scores = (c: Quiet) => c.events.filter((e): e is Extract<ServerEvent, { type: 'score' }> => e.type === 'score');
    const clear = (): void => { for (const c of [a, b, w]) c.events.length = 0; };
    clear();
    return { room, a, b, w, settle, scores, clear };
  };

  it('names the threshold: 5 ms', () => { expect(PING_SCORE_RESEND_MS_ADAPTATION).toBe(5); });

  it('a first reading and a 5 ms move are sent to every player and the spectator, once; a 2 ms move is not', () => {
    const s = setup();
    s.settle();
    expect(s.scores(s.a)).toHaveLength(0);                       // a quiet room sends no score
    expect(s.room.noteRoundTrip(1, 100)).toBe(100);
    expect(s.room.noteRoundTrip(2, 60)).toBe(60);
    s.settle();
    expect(s.scores(s.a)).toHaveLength(0);                       // a fold alone marks nothing: the sweep does
    expect(s.room.notePingSweep()).toBe(true);                   // the first readings
    s.settle();
    for (const c of [s.a, s.b, s.w]) {
      expect(s.scores(c)).toHaveLength(1);                       // one score for both seats' readings
      expect(s.scores(c)[0]!.rows.map((r) => [r.id, r.ping])).toEqual([[1, 100], [2, 60]]);
    }
    s.clear();
    expect(s.room.notePingSweep()).toBe(false);                  // nothing moved since
    s.room.noteRoundTrip(1, 116);                                // 100 + 16 / 8 = 102: a 2 ms move
    expect(s.room.notePingSweep()).toBe(false);
    s.settle();
    expect(s.scores(s.a)).toHaveLength(0);
    s.room.noteRoundTrip(1, 126);                                // 102 + 24 / 8 = 105: 5 from the 100 last sent
    expect(s.room.notePingSweep()).toBe(true);
    s.settle();
    for (const c of [s.a, s.b, s.w]) expect(s.scores(c).at(-1)!.rows.find((r) => r.id === 1)!.ping).toBe(105);
    expect(s.scores(s.a)).toHaveLength(1);
  });

  it('compares against the ping the rows carried, not the one marked: a fold between the mark and the send is corrected (the review F1)', () => {
    const s = setup();
    s.room.noteRoundTrip(1, 100);
    expect(s.room.notePingSweep()).toBe(true);                   // marked at 100
    expect(s.room.noteRoundTrip(1, 132)).toBe(104);              // 100 + 32 / 8: folded before the send
    s.settle();
    expect(s.scores(s.a).at(-1)!.rows.find((r) => r.id === 1)!.ping).toBe(104);   // the board shows 104
    s.clear();
    expect(s.room.noteRoundTrip(1, 64)).toBe(99);                // 104 - 40 / 8: the ping settles at 99
    expect(s.room.notePingSweep()).toBe(true);                   // 5 from the 104 shown, though 1 from the 100 marked
    s.settle();
    for (const c of [s.a, s.b, s.w]) expect(s.scores(c).at(-1)!.rows.find((r) => r.id === 1)!.ping).toBe(99);
  });

  it("a score one page asks for between a pong and the sweep does not stop the sweep's broadcast to the others (Codex P2)", () => {
    const s = setup();
    s.room.noteRoundTrip(1, 100);                                // a first reading, folded
    s.room.text(1, { type: 'score' });                           // seat 1 asks: a score built for it alone
    expect(s.scores(s.a).at(-1)!.rows.find((r) => r.id === 1)!.ping).toBe(100);
    expect(s.scores(s.b)).toHaveLength(0);
    expect(s.room.notePingSweep()).toBe(true);                   // the others were never sent it
    s.settle();
    for (const c of [s.b, s.w]) expect(s.scores(c).at(-1)!.rows.find((r) => r.id === 1)!.ping).toBe(100);
    s.clear();
    s.room.noteRoundTrip(1, 164);                                // 100 + 64 / 8 = 108: a move, asked for again
    s.room.text(2, { type: 'score' });
    expect(s.room.notePingSweep()).toBe(true);
    s.settle();
    for (const c of [s.a, s.w]) expect(s.scores(c).at(-1)!.rows.find((r) => r.id === 1)!.ping).toBe(108);
  });

  it('a room with no players marks nothing', () => {
    const room = flatRoom();
    expect(room.notePingSweep()).toBe(false);
  });
});

describe("the match server sweeps the rooms' pings at its heartbeat (NCW-7)", () => {
  let server: MatchServer;
  let port = 0;
  beforeAll(async () => {
    vi.spyOn(parse, 'parse').mockImplementation(() => Promise.resolve({ map: flatSimMap(), skeleton: { seal: [], terrorist: [] }, kits: null }));
    server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined, heartbeatMs: 100, peerSilenceMs: 20_000 });
    port = await server.start();
  });
  afterAll(async () => { await server.stop(); vi.restoreAllMocks(); });

  it("a seat's first reading reaches its score row with no score asked for", async () => {
    const peer = await open(port);
    peer.ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'Sweep', map: 'MP2', rules: 'classic', session: 'PPPPPPPPPPPPPPPPPPPPPD' }));
    await until(() => peer.events.some((e) => e.type === 'welcome'));
    const id = (peer.events.find((e) => e.type === 'welcome') as Extract<ServerEvent, { type: 'welcome' }>).id;
    await until(() => peer.events.some((e) => e.type === 'score' && e.rows.some((r) => r.id === id && r.ping > 0)));
    peer.ws.close();
  });
});
