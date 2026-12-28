import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { AssetSource } from '@s2u/archive';
import { Frame, groundGrid, packGround, PROTOCOL_VERSION, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import { decodeSnapshot } from '../../viewer/src/net/codec';
import { sealKey, unsealFrame } from '../../viewer/src/net/seal';
import { MatchServer } from '../src/server';

/**
 * THE SNAPSHOT SEAL at the server (`../src/server.ts` `conn.send`; `../../viewer/src/net/seal`): a BROWSER ADAPTATION of
 * the port's own WebSocket wire with no original, the product track (the owner's request of 2026-12-05). A hello saying `seal: true` is welcomed with the connection's nonce (`seal`, 32 hex characters) and
 * every snapshot frame after it goes sealed (`Frame.Sealed`); a hello without the word gets the clear frames, byte for
 * byte as before; with `sealRequired` a hello without it is refused 4003 'seal required'. Real sockets against a real
 * server on a flat floor (as `entryColo.test.ts`), no disc. Written blind (R589): no run on the host that wrote it.
 */

const parse = MatchServer.prototype as unknown as { parse(upper: string): Promise<{ map: SimMap; skeleton: { seal: never[]; terrorist: never[] }; kits: null }> };
const source: AssetSource = { list: async () => ['RUN/MP2.ZDB'], read: async () => { throw new Error('no disc here'); } };

/** A flat floor with a start slot for each side (as `entryColo.test.ts`'s): no disc needed. */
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

interface Peer { ws: WebSocket; events: ServerEvent[]; frames: Uint8Array[]; closed: { code: number; reason: string } | null }

function open(port: number): Promise<Peer> {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const peer: Peer = { ws, events: [], frames: [], closed: null };
    ws.on('message', (data, binary) => {
      if (binary) peer.frames.push(new Uint8Array(data as Buffer));
      else peer.events.push(JSON.parse(data.toString()) as ServerEvent);
    });
    ws.on('close', (code, reason) => { peer.closed = { code, reason: reason.toString() }; });
    ws.on('open', () => ok(peer));
    ws.on('error', fail);
  });
}

const hello = (session: string, seal: boolean): string =>
  JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'Sealer', map: 'MP2', rules: 'classic', session, ...(seal ? { seal: true } : {}) });
const until = async (test: () => boolean, ms = 5000): Promise<void> => {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};
const welcomeOf = (p: Peer): Extract<ServerEvent, { type: 'welcome' }> | undefined =>
  p.events.find((e) => e.type === 'welcome') as Extract<ServerEvent, { type: 'welcome' }> | undefined;

describe('the snapshot seal: a hello that says the word gets sealed snapshots; one without, the clear frames', () => {
  let server: MatchServer, port = 0;
  beforeAll(async () => {
    vi.spyOn(parse, 'parse').mockImplementation(() => Promise.resolve({ map: flatSimMap(), skeleton: { seal: [], terrorist: [] }, kits: null }));
    server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined, seal: true });
    port = await server.start();
  });
  afterAll(async () => { await server.stop(); vi.restoreAllMocks(); });

  it('(a) seal: true -- the welcome carries a 32-hex nonce and the snapshot frames after it are sealed, and unseal to snapshots', async () => {
    const a = await open(port);
    a.ws.send(hello('SSSSSSSSSSSSSSSSSSSSSA', true));
    await until(() => welcomeOf(a) !== undefined && a.frames.length >= 3);
    const seal = welcomeOf(a)!.seal;
    expect(typeof seal).toBe('string');
    expect(seal).toMatch(/^[0-9a-f]{32}$/);
    const key = sealKey(seal!);
    expect(key).not.toBeNull();
    const ivs = new Set<number>();
    for (const frame of a.frames) {
      expect(frame[0]).toBe(Frame.Sealed);
      ivs.add((frame[1]! | (frame[2]! << 8) | (frame[3]! << 16) | (frame[4]! << 24)) >>> 0);
      expect(() => decodeSnapshot(frame)).toThrow();                            // a clear reader reads nothing
      const clear = unsealFrame(key!, frame);
      expect(clear).not.toBeNull();
      expect(clear![0]).toBe(Frame.Snapshot);
      expect(() => decodeSnapshot(clear!)).not.toThrow();
    }
    expect(ivs.size).toBe(a.frames.length);                                    // the counter advances a frame
    a.ws.close();
  });

  it('(b) no seal word -- no nonce on the welcome, and the snapshot frames are clear', async () => {
    const b = await open(port);
    b.ws.send(hello('SSSSSSSSSSSSSSSSSSSSSB', false));
    await until(() => welcomeOf(b) !== undefined && b.frames.length >= 3);
    expect(welcomeOf(b)!).not.toHaveProperty('seal');
    for (const frame of b.frames) {
      expect(frame[0]).toBe(Frame.Snapshot);
      expect(() => decodeSnapshot(frame)).not.toThrow();
    }
    b.ws.close();
  });

  it('two sealed connections are told different nonces', async () => {
    const c = await open(port), d = await open(port);
    c.ws.send(hello('SSSSSSSSSSSSSSSSSSSSSC', true));
    d.ws.send(hello('SSSSSSSSSSSSSSSSSSSSSD', true));
    await until(() => welcomeOf(c) !== undefined && welcomeOf(d) !== undefined);
    expect(welcomeOf(c)!.seal).not.toBe(welcomeOf(d)!.seal);
    c.ws.close(); d.ws.close();
  });
});

describe('the snapshot seal is off unless the server is told (`seal`, S2U_SNAPSHOT_SEAL=1): a hello with the word gets the clear frames', () => {
  let server: MatchServer, port = 0;
  beforeAll(async () => {
    vi.spyOn(parse, 'parse').mockImplementation(() => Promise.resolve({ map: flatSimMap(), skeleton: { seal: [], terrorist: [] }, kits: null }));
    server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined, sealRequired: true });
    port = await server.start();
  });
  afterAll(async () => { await server.stop(); vi.restoreAllMocks(); });

  it('(d) the server not told to seal: the word is ignored -- no nonce, clear snapshot frames; and `sealRequired` alone refuses nobody', async () => {
    for (const word of [true, false]) {
      const d = await open(port);
      d.ws.send(hello(word ? 'SSSSSSSSSSSSSSSSSSSSSD' : 'SSSSSSSSSSSSSSSSSSSSSE', word));
      await until(() => welcomeOf(d) !== undefined && d.frames.length >= 3);
      expect(welcomeOf(d)!).not.toHaveProperty('seal');
      for (const frame of d.frames) expect(frame[0]).toBe(Frame.Snapshot);
      d.ws.close();
    }
  });
});

describe('the snapshot seal required (`sealRequired`, S2U_SEAL_REQUIRED=1): a hello without the word is refused', () => {
  let server: MatchServer, port = 0;
  beforeAll(async () => {
    vi.spyOn(parse, 'parse').mockImplementation(() => Promise.resolve({ map: flatSimMap(), skeleton: { seal: [], terrorist: [] }, kits: null }));
    server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined, seal: true, sealRequired: true });
    port = await server.start();
  });
  afterAll(async () => { await server.stop(); vi.restoreAllMocks(); });

  it('(c) the hello without seal: true is refused and closed 4003 "seal required"; the one with it is welcomed', async () => {
    const plain = await open(port);
    plain.ws.send(hello('SSSSSSSSSSSSSSSSSSSSSE', false));
    await until(() => plain.closed !== null);
    expect(plain.closed).toEqual({ code: 4003, reason: 'seal required' });
    expect(plain.events.find((e) => e.type === 'refused')).toMatchObject({ type: 'refused', reason: 'seal required' });
    expect(welcomeOf(plain)).toBeUndefined();

    const sealed = await open(port);
    sealed.ws.send(hello('SSSSSSSSSSSSSSSSSSSSSF', true));
    await until(() => welcomeOf(sealed) !== undefined);
    expect(welcomeOf(sealed)!.seal).toMatch(/^[0-9a-f]{32}$/);
    expect(sealed.closed).toBeNull();
    sealed.ws.close();
  });
});
