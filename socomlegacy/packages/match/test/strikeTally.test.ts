import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { AssetSource } from '@s2u/archive';
import { groundGrid, packGround, PROTOCOL_VERSION, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import { encodeCommands } from '../../viewer/src/net/codec';
import { MatchServer } from '../src/server';
import { STRIKE_CAUSES, StrikeTally, textFrameType } from '../src/strikeTally';

/**
 * NET-4005 (closes 4005 'rate' with no line saying which
 * frames struck): the rate close's instrument -- each session's strikes counted by their cause (the binary rate by the
 * frame's kind, the text rate by the event's type, bad JSON, a second hello, a frame that threw, a frame the room
 * refused) and its frames by kind, logged as one `rate close` line at a 4005 and counted on `/metrics` as
 * `s2u_strike_total{cause}`. A playtest instrument (product track; a labelled adaptation, no original): it changes
 * no limit, no close and no frame's handling.
 */

describe('StrikeTally: one session\'s strikes by cause and frames by kind', () => {
  it('counts strikes and frames by key, the window\'s apart from the session\'s', () => {
    const t = new StrikeTally();
    t.frame('text:ping'); t.frame('text:ping'); t.frame('binary:commands');
    t.strike('text:ping'); t.strike('json');
    expect(t.summary()).toEqual({
      strikes: { 'text:ping': 1, json: 1 },
      frames: { 'text:ping': 2, 'binary:commands': 1 },
      window: { 'text:ping': 2, 'binary:commands': 1 },
      lastWindow: {},
    });
    t.roll();                                                     // a second passed (`resetRates`)
    t.frame('binary:voice');
    const s = t.summary();
    expect(s.window).toEqual({ 'binary:voice': 1 });
    expect(s.lastWindow).toEqual({ 'text:ping': 2, 'binary:commands': 1 });
    expect(s.frames).toEqual({ 'text:ping': 2, 'binary:commands': 1, 'binary:voice': 1 });
  });

  it('a client\'s keys are bounded: past the cap every new key is `other` (a page names the types; a modified one cannot grow the map)', () => {
    const t = new StrikeTally();
    for (let i = 0; i < 100; i++) t.strike(`text:t${i}`);
    expect(Object.keys(t.summary().strikes).length).toBeLessThanOrEqual(StrikeTally.KEYS + 1);
    expect(t.summary().strikes['other']).toBeGreaterThan(0);
  });

  it('textFrameType: a page\'s event type from the frame\'s head, unparsed; anything else `other`', () => {
    expect(textFrameType('{"type":"ping","t":1}')).toBe('ping');
    expect(textFrameType(JSON.stringify({ type: 'reloadPress', seq: 3 }))).toBe('reloadPress');
    expect(textFrameType('{"t":1,"type":"ping"}')).toBe('other');
    expect(textFrameType('not json')).toBe('other');
    expect(textFrameType(`{"type":"${'x'.repeat(40)}"}`)).toBe('other');
  });

  it('the causes /metrics counts are a fixed set', () => {
    expect([...STRIKE_CAUSES]).toEqual(['binary_rate', 'text_rate', 'json', 'hello', 'threw', 'room_refused']);
  });
});

const parse = MatchServer.prototype as unknown as { parse(upper: string): Promise<{ map: SimMap; skeleton: { seal: never[]; terrorist: never[] }; kits: null }> };
const source: AssetSource = { list: async () => ['RUN/MP2.ZDB'], read: async () => { throw new Error('no disc here'); } };

/** A flat floor with a start slot for each side (as `reconnectGhostClose.test.ts`'s): no disc needed. */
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
function open(port: number): Promise<Peer> {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const peer: Peer = { ws, events: [] };
    ws.on('message', (data, binary) => { if (!binary) peer.events.push(JSON.parse(data.toString()) as ServerEvent); });
    ws.on('open', () => ok(peer));
    ws.on('error', fail);
  });
}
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
const hello = (session: string): string =>
  JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'Striker', map: 'MP2', rules: 'classic', session });
const counter = (server: MatchServer, cause: string): number =>
  Number(new RegExp(`^s2u_strike_total\\{cause="${cause}"\\} (\\d+)$`, 'm').exec(server.metrics())?.[1] ?? NaN);

describe('the rate close names what struck (`rate close` line, `s2u_strike_total`)', () => {
  const log: Record<string, unknown>[] = [];
  let server: MatchServer, port = 0;
  beforeAll(async () => {
    vi.spyOn(parse, 'parse').mockImplementation(() => Promise.resolve({ map: flatSimMap(), skeleton: { seal: [], terrorist: [] }, kits: null }));
    server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => log.push(e) });
    port = await server.start();
  });
  afterAll(async () => { await server.stop(); vi.restoreAllMocks(); });

  const closes = (): Record<string, unknown>[] => log.filter((e) => e.msg === 'rate close');

  it('a text flood: the close\'s line counts the strikes under the event\'s type, and the frames in the window', async () => {
    const before = counter(server, 'text_rate');
    const p = await open(port);
    const code = closed(p);
    for (let i = 0; i < 300; i++) p.ws.send(JSON.stringify({ type: 'ping', t: i }));
    expect(await code).toBe(4005);
    await until(() => closes().length === 1);
    const line = closes()[0]! as { strikes: Record<string, number>; window: Record<string, number>; frames: Record<string, number>; ms: number };
    expect(line.strikes).toEqual({ 'text:ping': 201 });          // the 41st..241st ping: the 201st strike closes
    expect(line.window['text:ping']).toBe(241);
    expect(line.frames['text:ping']).toBe(241);
    expect(typeof line.ms).toBe('number');
    expect(counter(server, 'text_rate') - before).toBeGreaterThanOrEqual(201);   // a frame read after the close counts too
  });

  it('a seated page\'s command flood: the strikes are `binary:commands`; a second hello is `hello`; bad JSON is `json`', async () => {
    const p = await open(port);
    p.ws.send(hello('GGGGGGGGGGGGGGGGGGGGGA'));
    await until(() => p.events.some((e) => e.type === 'welcome'));
    const helloBefore = counter(server, 'hello'), jsonBefore = counter(server, 'json'), binaryBefore = counter(server, 'binary_rate');
    p.ws.send(hello('GGGGGGGGGGGGGGGGGGGGGA'));                 // a second hello on a seated socket
    p.ws.send('{not json');
    const code = closed(p);
    const frame = encodeCommands({ viewTick: 0, commands: [] });
    for (let i = 0; i < 400; i++) p.ws.send(frame);
    expect(await code).toBe(4005);
    await until(() => closes().length === 2);
    const line = closes()[1]! as { id: number; strikes: Record<string, number>; window: Record<string, number> };
    expect(line.strikes).toEqual({ hello: 1, json: 1, 'binary:commands': 199 });
    expect(line.window['binary:commands']).toBe(319);
    expect(line.window['text:hello']).toBe(2);
    expect(line.window['text:other']).toBe(1);                   // the bad JSON's frame
    expect(counter(server, 'hello') - helloBefore).toBe(1);
    expect(counter(server, 'json') - jsonBefore).toBe(1);
    expect(counter(server, 'binary_rate') - binaryBefore).toBeGreaterThanOrEqual(199);
  });

  /**
   * NET-4005's finding (a reproduction at unit level, not a red): an honest page's command stream -- one frame a 60 Hz tick
   * (`walk.ts` `tap` -> `client.ts` `tick`), each a batch of the last `COMMAND_REDUNDANCY` commands -- held on the way by
   * an uplink stall and flushed at once arrives in one rate window. The room takes it (its queue holds `QUEUE_MAX` = 600
   * commands, 10 s; nothing refused 'ahead', nothing dropped 'flood'); the rate closes the socket 4005 on a long enough flush. Held at B135.
   *
   * NET-RES-1 (`RATE_BANK_ADAPTATION`, `test/rateFlush.test.ts`): a connection now banks each window's unused allowance,
   * so a real stall's flush is paid from the windows it was silent in and is not closed. Here the flushes come with no
   * stall's windows behind them -- one window banked (120) before the 4 s flush, none before the 6 s -- so the bank covers
   * the first and the second still closes 4005: the bank pays only for windows a connection was quiet in.
   */
  it('a stalled uplink\'s flush: 4 s of an honest page\'s commands pass; 6 s close the socket 4005 though the room takes them', async () => {
    const p = await open(port);
    p.ws.send(hello('HHHHHHHHHHHHHHHHHHHHHA'));
    await until(() => p.events.some((e) => e.type === 'welcome'));
    server.resetRates();                                            // a fresh window, the hello's strikes none
    let seq = 0;
    const tick = (): Uint8Array => {
      seq++;
      const cmd = (n: number) => ({ seq: n, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 });
      return encodeCommands({ viewTick: 0, commands: [seq - 2, seq - 1, seq].filter((n) => n > 0).map(cmd) });
    };
    const flush = (seconds: number): void => { for (let i = 0; i < seconds * 60; i++) p.ws.send(tick()); };
    const code = closed(p);
    const n = closes().length, lines = log.length;
    flush(4);                                                       // 240 frames in one window: 120 at the rate, 120 banked
    await new Promise((r) => setTimeout(r, 300));
    expect(p.ws.readyState).toBe(p.ws.OPEN);
    server.resetRates();                                            // the second ends: nothing left to bank, no strike
    // The room refused nothing ('ahead') and cut no flood ('flood'). Here the flush comes with no stall's time behind it,
    // so the room drops the backlog it cannot buy (HIGH-1's 'backlog', the designed path); a real stall's unrun ticks
    // would credit its catch-up instead (`CATCHUP_WINDOW_TICKS_PLACEHOLDER`: "a 5 s stall drains in it").
    const drops = Object.assign({}, ...log.slice(lines).filter((e) => e.msg === 'dropped').map((e) => e.drops)) as Record<string, number>;
    expect(Object.keys(drops).filter((k) => k === 'command: ahead' || k === 'command: flood')).toEqual([]);
    flush(6);                                                       // a 6 s stall: 360 frames in one window
    expect(await code).toBe(4005);
    await until(() => closes().length === n + 1);
    const line = closes().at(-1)! as { strikes: Record<string, number>; window: Record<string, number> };
    expect(line.strikes['binary:commands']).toBe(201);              // NET-RES-1: the 4 s flush struck nothing (the bank)
    expect(line.window['binary:commands']).toBe(321);               // the close at the window's 321st frame
  });

  it('strikes that decay away leave no line: only a 4005 writes one', async () => {
    const p = await open(port);
    const n = closes().length, before = counter(server, 'text_rate');
    for (let i = 0; i < 100; i++) p.ws.send(JSON.stringify({ type: 'ping', t: i }));   // 60 strikes
    await until(() => counter(server, 'text_rate') - before === 60);
    server.resetRates();
    p.ws.close();
    await closed(p);
    expect(closes().length).toBe(n);
  });
});
