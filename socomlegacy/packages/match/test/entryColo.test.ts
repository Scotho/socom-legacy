import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { AssetSource } from '@s2u/archive';
import { groundGrid, packGround, PROTOCOL_VERSION, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import { MatchServer } from '../src/server';
import { entryColo } from '../src/entryColo';

/**
 * The entry colo (an operator's instrument, product track, no original; LAG-READ-20261117-v4 s6): Cloudflare's edge
 * stamps each request `cf-ray: <hex id>-<COLO>`, and the host's door forwards it unchanged; the match process puts the
 * colo -- never more of the header, and no address -- on each `joined` line, so a player's own line can be told from
 * the route to us. A malformed, absent or array-valued header is null and never throws. No game value is touched.
 */

describe('entryColo: the cf-ray suffix, or null', () => {
  it('reads the colo of a well-formed ray', () => {
    expect(entryColo('8a1b2c3d4e5f6789-LHR')).toBe('LHR');
    expect(entryColo('0123456789abcdef-SJC')).toBe('SJC');
    expect(entryColo('8a1b2c3d4e5f6789-ABCD')).toBe('ABCD');
  });

  it('anything else is null, never a throw', () => {
    for (const bad of [
      undefined, '', '-', 'LHR', '8a1b2c3d4e5f6789', '8a1b2c3d4e5f6789LHR', '8a1b2c3d4e5f6789-lhr', '8a1b2c3d4e5f6789-LH',
      '8a1b2c3d4e5f6789-ABCDE', '8A1B2C3D-LHR', 'zz-LHR', '-LHR', '8a1b-LHR ', ' 8a1b-LHR', '8a1b-LHR\n', '8a1b-L1R',
      '8a1b-LHR-SJC', `${'a'.repeat(70)}-LHR`, 'garbage<script>',
    ]) expect(entryColo(bad)).toBeNull();
    expect(entryColo(['8a1b2c3d4e5f6789-LHR'])).toBeNull();
    expect(entryColo(['8a1b-LHR', '8a1b-SJC'])).toBeNull();
    expect(entryColo([])).toBeNull();
    expect(entryColo(42 as unknown as string)).toBeNull();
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
const until = async (test: () => boolean, ms = 5000): Promise<void> => {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe('the joined line names the entry colo, its address untouched', () => {
  const log: Record<string, unknown>[] = [];
  let server: MatchServer, port = 0;
  beforeAll(async () => {
    vi.spyOn(parse, 'parse').mockImplementation(() => Promise.resolve({ map: flatSimMap(), skeleton: { seal: [], terrorist: [] }, kits: null }));
    server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => log.push(e) });
    port = await server.start();
  });
  afterAll(async () => { await server.stop(); vi.restoreAllMocks(); });

  const joins = (): Record<string, unknown>[] => log.filter((e) => e.msg === 'joined');

  it('a CF-Ray header gives its colo; a socket without one gives null; the address is as before', async () => {
    const a = await open(port, { headers: { 'CF-Ray': '0123456789abcdef-SJC' } });
    a.ws.send(hello('EEEEEEEEEEEEEEEEEEEEEA'));
    await until(() => joins().length === 1);
    const first = joins()[0]!;
    expect(first['colo']).toBe('SJC');
    expect(typeof first['address']).toBe('string');
    expect(first['address']).toMatch(/127\.0\.0\.1$/);
    // The colo sits right after the address, every other key where it was.
    const keys = Object.keys(first);
    expect(keys[keys.indexOf('address') + 1]).toBe('colo');

    const b = await open(port);
    b.ws.send(hello('FFFFFFFFFFFFFFFFFFFFFA'));
    await until(() => joins().length === 2);
    const second = joins()[1]!;
    expect(second).toHaveProperty('colo', null);
    expect(second['address']).toBe(first['address']);
    a.ws.close(); b.ws.close();
  });
});
