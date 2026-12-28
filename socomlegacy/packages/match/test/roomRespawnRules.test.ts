import { describe, expect, it } from 'vitest';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type GameType, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { Room, type Conn, type RoomOptions } from '../src/room';
import { roomRoundOverrides } from '../src/server';

/** RSP-2 (research 348 §1): the original CREATE GAME's 1200/1 settings through Room's hello and emitted events. */
function flatMap(gameType: GameType = 5): SimMap {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const ground = packGround(params, [floor], owners);
  const slot = (side: 0 | 1): SpawnSlot => ({
    side, index: 0, position: [side === 0 ? -400 : 400, 0, 0], onFloor: true, step: side === 0 ? 2 : 6,
    facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots: [slot(0), slot(1)], respawns: [], notes: [], gameType };
}

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* no socket */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

function join(room: Room, id: number): Client {
  const client = new Client();
  expect(room.hello(id, client, { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99' }, `192.0.2.${id}`)).toBe(true);
  return client;
}

describe('RSP-2: the room carries the original rules-specific round defaults', () => {
  it('a normal respawn room welcomes with one 1200-second round, including when no rules option is given, and on a DEMOLITION map (OT.R282)', () => {
    for (const [type, opts] of [[5, {}], [5, { rules: 'respawn' }], [2, { rules: 'respawn' }]] satisfies [GameType, Partial<RoomOptions>][]) {
      const room = new Room(flatMap(type), null, opts);
      const client = join(room, 1);
      expect(client.of('welcome')[0]).toMatchObject({ rules: 'respawn', round: 1, rounds: 1 });
      expect(client.of('score').at(-1)).toMatchObject({ timeLeft: 1200 });
      expect(room.timeLeft()).toBe(1200);
    }
  });

  it('classic keeps 360 seconds and 11 rounds, on a SUPPRESSION map and a DEMOLITION one', () => {
    for (const [gameType, rules] of [[5, 'classic'], [2, 'classic']] as const) {
      const room = new Room(flatMap(gameType), null, { rules, launchCountdownS: 0 });
      const client = join(room, 1);
      join(room, 2);
      room.step();
      expect(client.of('welcome')[0]).toMatchObject({ rules: 'classic', rounds: 11 });
      expect(client.of('roundStart')[0]).toMatchObject({ round: 1, seconds: 360, rounds: 11 });
    }
  });

  it('an explicitly shortened test clock stays short and the next match still carries one round', () => {
    // A two-second clock is an explicit test instrument; the result holds retain the existing room timings.
    const room = new Room(flatMap(), null, { rules: 'respawn', roundSeconds: 2, now: () => 0 });
    const client = join(room, 1);
    join(room, 2);
    expect(client.of('score').at(-1)).toMatchObject({ timeLeft: 2 });
    for (let i = 0; i < (2 + 16 + 23 + 1) * TICK_HZ; i++) room.step();
    expect(client.of('roundStart')).toHaveLength(1);
    expect(client.of('roundStart')[0]).toMatchObject({ round: 1, seconds: 2, rounds: 1 });
  });

  it("unset environment overrides preserve each ruleset's originals, and explicit operator instruments are retained", () => {
    for (const env of [{}, { ROUND_SECONDS: '', MAX_ROUNDS: '' }, { ROUND_SECONDS: 'invalid', MAX_ROUNDS: '-1' }]) {
      const overrides = roomRoundOverrides(env);
      expect(overrides).toEqual({});
      const room = new Room(flatMap(), null, { ...overrides, rules: 'respawn' });
      const client = join(room, 1);
      expect(client.of('welcome')[0]).toMatchObject({ rounds: 1 });
      expect(room.timeLeft()).toBe(1200);
      const classic = new Room(flatMap(), null, { ...overrides, rules: 'classic', launchCountdownS: 0 });
      const classicClient = join(classic, 1);
      join(classic, 2);
      classic.step();
      expect(classicClient.of('roundStart')[0]).toMatchObject({ seconds: 360, rounds: 11 });
    }
    const overrides = roomRoundOverrides({ ROUND_SECONDS: '2', MAX_ROUNDS: '3' });
    expect(overrides).toEqual({ roundSeconds: 2, maxRounds: 3 });
    const room = new Room(flatMap(), null, { ...overrides, rules: 'respawn' });
    expect(join(room, 1).of('welcome')[0]).toMatchObject({ rounds: 3 });
    expect(room.timeLeft()).toBe(2);
  });
});
