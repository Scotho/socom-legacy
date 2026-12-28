import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, connect as tcpConnect, type Server, type Socket } from 'node:net';
import { WebSocket } from 'ws';
import type { AssetSource } from '@s2u/archive';
import { groundGrid, packGround, PROTOCOL_VERSION, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import { MatchServer } from '../src/server';

/**
 * RECONNECT-GHOST (C) -- why the owner's page's match socket "closed" while the room still held its seat (the brief,
 * `docs/plans/briefs/2026-10-16-reconnect-ghost.md`; product track, a reading of the port's own code, no game value).
 *
 * The box's journal named the owner's second socket `joined ... "replaced":1`: the room took its hello as a takeover
 * (`Room.hello` -> `takeOver`), which it does only while the OLD connection is still the seat's (`Room.live`), i.e. the
 * server had not yet heard the old socket's close when the page's retry (`NetPage.retry`, 1 s after the close) said
 * hello. These cases pin that discriminator over real sockets, the page's side seen through a TCP relay standing in for
 * the tunnel (Cloudflare's edge and cloudflared, `deploy/nightly/cloudflared.yml`):
 * - a close the server hears (here its own heartbeat's terminate; any close it makes or receives is heard the same way,
 *   `server.ts` 'close' -> `Room.leave`) is a leave: the retry with the same token is NO takeover (`replaced` absent);
 * - a close the page hears with nothing reaching the server -- the relay drops the page's leg and keeps the server's,
 *   as a tunnel connection or the page's own network failing would -- leaves the seat held, and the retry inside the
 *   heartbeat's tolerance IS a takeover (`replaced`: the old id), the old connection released by the room (4006).
 * The second is the journal's shape; the first is why no close the server makes can produce it. Both hold today: a
 * reproduction, not a red (the port has no close path of its own that fits; see the report's ranking).
 */

const parse = MatchServer.prototype as unknown as { parse(upper: string): Promise<{ map: SimMap; skeleton: { seal: never[]; terrorist: never[] }; kits: null }> };
const source: AssetSource = { list: async () => ['RUN/MP2.ZDB'], read: async () => { throw new Error('no disc here'); } };

/** A flat floor with a start slot for each side (as `server.test.ts`'s): no disc needed. */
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

interface Peer { ws: WebSocket; events: ServerEvent[] }

function open(port: number, options: ConstructorParameters<typeof WebSocket>[2] = {}): Promise<Peer> {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, options);
    const peer: Peer = { ws, events: [] };
    ws.on('message', (data, binary) => { if (!binary) peer.events.push(JSON.parse(data.toString()) as ServerEvent); });
    ws.on('open', () => ok(peer));
    ws.on('error', fail);
  });
}

const hello = (session: string): string =>
  JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'HelloWorld', map: 'MP2', rules: 'classic', session });
const welcome = (p: Peer): Extract<ServerEvent, { type: 'welcome' }> | undefined =>
  p.events.find((e) => e.type === 'welcome') as Extract<ServerEvent, { type: 'welcome' }> | undefined;
const closed = (p: Peer): Promise<number> => new Promise((ok) => {
  if (p.ws.readyState === p.ws.CLOSED) ok(-1); else p.ws.on('close', (code) => ok(code));
});
const until = async (test: () => boolean, ms = 5000): Promise<void> => {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

/**
 * The tunnel's stand-in: a TCP relay to the server. `cut()` drops every page-side leg it carries (the page hears its
 * socket end, no close frame) and keeps the server-side legs open and unread -- nothing reaches the server.
 */
function relay(target: number): Promise<{ port: number; cut(): void; free(): void; stop(): Promise<void> }> {
  const pairs: { page: Socket; box: Socket }[] = [];
  /** Server-side legs whose page leg was cut: still open toward the match server until the relay stops. */
  const held: Socket[] = [];
  const server: Server = createServer((page) => {
    const box = tcpConnect(target, '127.0.0.1');
    page.pipe(box, { end: false });
    box.pipe(page, { end: false });
    page.on('error', () => undefined); box.on('error', () => undefined);
    pairs.push({ page, box });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({
    port: (server.address() as { port: number }).port,
    cut: () => { for (const { page, box } of pairs.splice(0)) { box.unpipe(page); page.unpipe(box); page.destroy(); held.push(box); } },
    /** The cut legs' server side dropped at last (the tunnel's own late close). */
    free: () => { for (const b of held.splice(0)) b.destroy(); },
    stop: () => new Promise<void>((done) => { for (const b of held.splice(0)) b.destroy(); for (const { page, box } of pairs.splice(0)) { page.destroy(); box.destroy(); } server.close(() => done()); }),
  })));
}

describe('RECONNECT-GHOST (C): `replaced` means the server never heard the old socket close', () => {
  const log: Record<string, unknown>[] = [];
  let server: MatchServer, port = 0;
  beforeAll(async () => {
    vi.spyOn(parse, 'parse').mockImplementation(() => Promise.resolve({ map: flatSimMap(), skeleton: { seal: [], terrorist: [] }, kits: null }));
    // The heartbeat short (a twentieth of the shipped), so the server-made close comes inside the test.
    server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => log.push(e), heartbeatMs: 250, peerSilenceMs: 600 });
    port = await server.start();
  });
  afterAll(async () => { await server.stop(); vi.restoreAllMocks(); });

  const joins = (lines = log): Record<string, unknown>[] => lines.filter((e) => e.msg === 'joined');

  it('a close the server makes (its heartbeat\'s terminate) is a leave: the page\'s retry with the same token is no takeover', async () => {
    const TAB = 'EEEEEEEEEEEEEEEEEEEEEA';                         // the tab's session (`net/session.ts`)
    const a = await open(port, { autoPong: false });                // a socket that stops answering the pings
    a.ws.send(hello(TAB));
    await until(() => welcome(a) !== undefined);
    const first = welcome(a)!.id;
    expect(await closed(a)).toBe(1006);                             // terminated: the page hears no close frame
    await until(() => log.some((e) => e.msg === 'left' && e.id === first));   // the server heard it: `Room.leave`
    // RECONNECT-GHOST step 1's instrument (OT.R59): the `left` line names the close's code.
    expect(log.find((e) => e.msg === 'left' && e.id === first)).toMatchObject({ code: 1006 });
    const before = joins().length;
    const b = await open(port);                                     // the page's retry, the same tab's token
    b.ws.send(hello(TAB));
    await until(() => welcome(b) !== undefined);
    expect(joins().length).toBe(before + 1);
    expect(joins().at(-1)).not.toHaveProperty('replaced');
    b.ws.close();
    await closed(b);
    await until(() => log.filter((e) => e.msg === 'left').length >= 2);   // b's close heard too
  });

  it('a close only the page hears (its leg dropped on the way, the server\'s kept) leaves the seat held: the retry is a takeover, `replaced` the old id', async () => {
    const TAB = 'FFFFFFFFFFFFFFFFFFFFFA';
    // Its own server with the shipped heartbeat (5 s, 20 s): the retry comes well inside it, as the owner's did.
    const own: Record<string, unknown>[] = [];                     // this server's lines only (its ids start again at 1)
    const shipped = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => own.push(e) });
    const at = await shipped.start();
    const tunnel = await relay(at);
    try {
      const a = await open(tunnel.port);
      a.ws.send(hello(TAB));
      await until(() => welcome(a) !== undefined);
      const first = welcome(a)!.id;
      const aClosed = closed(a);
      tunnel.cut();                                                 // the page's leg dropped; nothing reaches the server
      expect(await aClosed).toBe(1006);                             // the page's `closeCode`: abnormal, no close frame
      await new Promise((r) => setTimeout(r, 200));
      expect(own.some((e) => e.msg === 'left' && e.id === first)).toBe(false);   // the server still holds the seat
      const before = joins(own).length;
      const b = await open(tunnel.port);                            // the page's retry (`NetPage.retry`), the same token
      b.ws.send(hello(TAB));
      await until(() => welcome(b) !== undefined);
      expect(joins(own).length).toBe(before + 1);
      expect(joins(own).at(-1)).toMatchObject({ replaced: first, id: welcome(b)!.id });   // the journal's shape
      expect(welcome(b)!.id).not.toBe(first);
      // RECONNECT-GHOST step 1's instrument (OT.R59): the takeover names how long the old connection had been silent --
      // its last frame (the room's) and its last pong (the heartbeat's) -- and the replaced socket's own late close is
      // logged with its code once it comes.
      const line = joins(own).at(-1)!;
      expect(typeof line['silentMs']).toBe('number');
      expect(typeof line['pongMs']).toBe('number');
      expect(line['silentMs'] as number).toBeGreaterThanOrEqual(150);
      tunnel.free();
      await until(() => own.some((e) => e.msg === 'replaced closed' && e.id === first));
      expect(own.find((e) => e.msg === 'replaced closed')).toMatchObject({ id: first, code: 1006 });
      b.ws.close();
      await closed(b);
    } finally {
      await tunnel.stop();
      await shipped.stop();
    }
  });

  it('the review\'s F5: an account\'s resume over real sockets -- seated under the resumed id, the bridge told, the old socket\'s late close leaves nothing', async () => {
    const own: Record<string, unknown>[] = [];
    const seats: { seated: number; left: number }[] = [];
    const TAB_G = 'GGGGGGGGGGGGGGGGGGGGGA';                         // the bridge's room key for the account (`MapSeat.session`)
    // The bridge's seat as `mapSeat` answers it (`bridge.ts`): one account, its key the same on every socket.
    const games = {
      join: async () => ({ refused: 'no games here' }),
      mapSeat: () => {
        const seat = { seated: 0, left: 0 };
        seats.push(seat);
        return { name: 'Acct', accountId: 7, session: TAB_G, seated: () => { seat.seated++; }, left: () => { seat.left++; } };
      },
    };
    const shipped = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => own.push(e), games: games as never });
    const at = await shipped.start();
    const tunnel = await relay(at);
    const ticketed = (): string => JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'x', map: 'MP2', rules: 'classic', ticket: 'acct' });
    try {
      const a = await open(tunnel.port);
      a.ws.send(ticketed());
      await until(() => welcome(a) !== undefined);
      const first = welcome(a)!.id;
      const room = shipped.loadedRoom('MP2/classic')!;
      await until(() => room.player(first)?.alive === true);          // a body standing (the waiting room's)
      const aClosed = closed(a);
      tunnel.cut();
      expect(await aClosed).toBe(1006);
      const b = await open(tunnel.port);
      b.ws.send(ticketed());
      await until(() => welcome(b) !== undefined);
      expect(welcome(b)!.id).toBe(first);                             // the socket seated under the resumed id
      expect(joins(own).at(-1)).toMatchObject({ id: first, replaced: first, resumed: true });
      expect(seats.map((x) => x.seated)).toEqual([1, 1]);              // the bridge told of both seats
      expect(room.connOf(first)).toBeDefined();
      tunnel.free();                                                  // the old socket's real close, at last
      await until(() => own.some((e) => e.msg === 'replaced closed' && e.id === first));
      expect(own.some((e) => e.msg === 'left')).toBe(false);          // no leave: the room keeps the seat
      expect(room.player(first)?.alive).toBe(true);
      expect(seats[0]!.left).toBe(1);                                 // the old socket's own hold given back
      expect(seats[1]!.left).toBe(0);
      b.ws.close();
      await closed(b);
    } finally {
      await tunnel.stop();
      await shipped.stop();
    }
  });

  it('step 2: a close the server heard parks the account\'s seat -- no left, its game and account left deferred -- and the retry inside the window resumes it, the deferred left fired once the new socket is seated', async () => {
    const own: Record<string, unknown>[] = [];
    const seats: { seated: number; left: number; parked: number }[] = [];
    const TAB_H = 'HHHHHHHHHHHHHHHHHHHHHA';
    const games = {
      join: async () => ({ refused: 'no games here' }),
      mapSeat: () => {
        const seat = { seated: 0, left: 0, parked: 0 };
        seats.push(seat);
        // LOGIN-CRASH (k3r8P8nY): the seat told it is parked (`MapSeat.parked`), so central's takeover stops counting it.
        return { name: 'Acct', accountId: 8, session: TAB_H, seated: () => { seat.seated++; }, left: () => { seat.left++; }, parked: () => { seat.parked++; } };
      },
    };
    const shipped = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => own.push(e), games: games as never });
    const at = await shipped.start();
    const ticketed = (): string => JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'x', map: 'MP2', rules: 'classic', ticket: 'acct' });
    try {
      // A second seat on the other side, so the room plays a round (a parked seat is a seat in a round in play).
      const other = await open(at);
      other.ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'y', map: 'MP2', rules: 'classic', session: 'IIIIIIIIIIIIIIIIIIIIIA' }));
      await until(() => welcome(other) !== undefined);
      const a = await open(at);
      a.ws.send(ticketed());
      await until(() => welcome(a) !== undefined);
      const first = welcome(a)!.id;
      const room = shipped.loadedRoom('MP2/classic')!;
      await until(() => a.events.some((e) => e.type === 'roundStart'), 30_000);   // the launch's countdown, then round 1 in play
      await until(() => room.player(first)?.alive === true, 15_000);
      a.ws.send(JSON.stringify({ type: 'ping', t: 0 }));              // a frame now: the window is open
      await until(() => a.events.some((e) => e.type === 'pong'));
      a.ws.terminate();                                               // a close the server hears, no close frame (1006): not the page's own
      await closed(a);
      await until(() => own.some((e) => e.msg === 'parked' && e.id === first));
      expect(own.some((e) => e.msg === 'left' && e.id === first)).toBe(false);
      expect(seats[0]!.left).toBe(0);                                 // deferred while parked
      expect(seats[0]!.parked).toBe(1);                               // LOGIN-CRASH: told at the park, once
      const b = await open(at);
      b.ws.send(ticketed());
      await until(() => welcome(b) !== undefined);
      expect(welcome(b)!.id).toBe(first);
      expect(joins(own).at(-1)).toMatchObject({ id: first, resumed: true });
      expect(seats.map((x) => x.seated)).toEqual([1, 1]);
      expect(seats[0]!.left).toBe(1);                                 // fired once the new socket was seated
      expect(seats[1]!.left).toBe(0);
      expect(seats[1]!.parked).toBe(0);
      b.ws.close(); other.ws.close();
      await Promise.all([closed(b), closed(other)]);
    } finally {
      await shipped.stop();
    }
  }, 60_000);
});
