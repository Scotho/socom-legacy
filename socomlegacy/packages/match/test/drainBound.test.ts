import { describe, expect, it } from 'vitest';
import type { AssetSource } from '@s2u/archive';
import { MatchServer } from '../src/server';
import type { Room } from '../src/room';

/**
 * CHT: a drain that is still playing a round when the cap arrives ends `bound`. The rooms still playing are
 * the caller's to close. Product track, an adaptation of the transport.
 */

const source: AssetSource = { list: async () => [], read: async () => new Uint8Array() };

describe('a drain at its cap', () => {
  it('ends bound while a round is still playing', async () => {
    const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined });
    const room = { stats: () => ({ players: 1, spectators: 0 }), roundRunning: true } as Room;
    (server as unknown as { rooms: Map<string, Room> }).rooms.set('playing', room);
    await expect(server.drain(20)).resolves.toBe('bound');
  });

  it('LATER 3498: a room the drain closes between rounds reports its cut match before its parks end and its pages are closed', async () => {
    const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined });
    const order: string[] = [];
    const room = {
      stats: () => ({ players: 1, spectators: 0, round: 1 }), roundRunning: false, map: { stem: 'MP1' },
      reportCut: () => { order.push('cut'); }, endParks: () => { order.push('parks'); },
    } as unknown as Room;
    const inside = server as unknown as { gameRooms: Set<Room>; sessions: Set<unknown> };
    inside.gameRooms.add(room);
    inside.sessions.add({ room, socket: { close: () => { order.push('page'); } } });
    await expect(server.drain(20)).resolves.toBe('finished');
    expect(order).toEqual(['cut', 'parks', 'page']);
  });
});
