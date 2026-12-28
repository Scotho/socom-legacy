import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { type CollisionOwner, type GridParams, type SpawnSlot, type WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { Room, type Conn, type RoomLoadEvent } from '../src/room';

/**
 * IP3 (card bbXnSJNH, "the round can start before a slow player has finished loading"): a measurement instrument with
 * no original (product track). The room tells each step of the launch's load hold -- the hold, every seat's `loaded`
 * (counted or not, and how many ticks after the hold began), and the barrier's pass (every seat in, or the ceiling, with
 * the seats it did not wait for) -- through `onLoadEvent`; the game's process logs them. A seat's `loaded` is told once
 * per hold and never before one (the load-log flood, 2026-11-04). The room's behaviour is the same with it on or off.
 * On a synthetic floor, as the room tests are.
 */

function flatMap(): SimMap {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const ground = packGround(params, [floor], owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}

class Client implements Conn {
  events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
}

const HOLD_S = 30;

function gameRoom(withLog: boolean) {
  let now = 0;
  const rounds: number[] = [];
  const log: RoomLoadEvent[] = [];
  const room = new Room(flatMap(), null, {
    now: () => now, random: () => 0.5, rules: 'classic', heldLaunch: true, fixedNames: true, loadBarrierS: HOLD_S,
    onRoundStart: (r) => rounds.push(r), ...(withLog ? { onLoadEvent: (e: RoomLoadEvent) => { log.push(e); } } : {}),
  });
  const clients: Client[] = [];
  const join = (id: number, name: string, host = false): void => {
    const c = new Client();
    clients.push(c);
    expect(room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name, map: 'MP99' }, `192.0.2.${id}`, { host })).toBe(true);
  };
  const steps = (n: number): void => { for (let i = 0; i < n; i++) { now += 1000 / TICK_HZ; room.step(); } };
  const loaded = (id: number): void => room.text(id, { type: 'loaded' });
  return { room, join, steps, loaded, log, rounds, clients };
}

describe('IP3 (a measurement instrument): the launch load hold told step by step', () => {
  it('the hold, each counted `loaded` with its ticks after the hold, and the pass by every seat', () => {
    const g = gameRoom(true);
    g.join(1, 'Kilo', true); g.join(2, 'Lima');
    g.room.launch(0);
    const holdTick = (g.log[0] as Extract<RoomLoadEvent, { kind: 'hold' }>).tick;
    expect(g.log).toEqual([{ kind: 'hold', tick: holdTick, seats: [1, 2], ceilingTicks: HOLD_S * TICK_HZ }]);
    g.steps(5); g.loaded(1);
    g.steps(7); g.loaded(2);
    expect(g.log.slice(1)).toEqual([
      { kind: 'loaded', seat: 1, tick: holdTick + 5, sinceHold: 5, counted: true, pending: 1, late: false, sinceSeatMs: expect.any(Number) },
      { kind: 'loaded', seat: 2, tick: holdTick + 12, sinceHold: 12, counted: true, pending: 0, late: false, sinceSeatMs: expect.any(Number) },
      { kind: 'passed', tick: holdTick + 12, sinceHold: 12, by: 'all', waiting: [] },
    ]);
  });

  it("the ceiling's pass names the seat it did not wait for; that seat's later `loaded` is told, not counted", () => {
    const g = gameRoom(true);
    g.join(1, 'Kilo', true); g.join(2, 'Lima');
    g.room.launch(0);
    const holdTick = (g.log[0] as Extract<RoomLoadEvent, { kind: 'hold' }>).tick;
    g.loaded(1);
    g.steps(HOLD_S * TICK_HZ + 1);
    const passed = g.log.find((e) => e.kind === 'passed');
    expect(passed).toMatchObject({ kind: 'passed', by: 'ceiling', waiting: [2] });
    g.steps(TICK_HZ * 2);
    expect(g.rounds).toEqual([1]);                                   // round 1 started without seat 2
    g.loaded(2);
    expect(g.log[g.log.length - 1]).toMatchObject({ kind: 'loaded', seat: 2, counted: false });
    expect((g.log[g.log.length - 1] as Extract<RoomLoadEvent, { kind: 'loaded' }>).sinceHold).toBeGreaterThan(HOLD_S * TICK_HZ);
    expect(holdTick).toBeGreaterThanOrEqual(0);
  });

  it('the room sends the same frames with the instrument on or off', () => {
    const run = (withLog: boolean): string[] => {
      const g = gameRoom(withLog);
      g.join(1, 'Kilo', true); g.join(2, 'Lima');
      g.room.launch(0); g.steps(3); g.loaded(2); g.steps(4); g.loaded(1); g.steps(TICK_HZ);
      return g.clients.flatMap((c) => c.events.map((e) => JSON.stringify(e)));
    };
    expect(run(true)).toEqual(run(false));
  });

  // The load-log flood (2026-11-04, product track): a CPU seat's controller sends `loaded` every step (`MatchBots.step`),
  // and each one was told -- one info line per bot per tick on both servers (~900 lines/s with 15 bots). A `loaded`
  // before any hold, or a seat's repeat within one, is no step of the hold: nothing is told.
  it('a `loaded` before any load hold is not told (the waiting room, bots sending it every step)', () => {
    const g = gameRoom(true);
    g.join(1, 'Kilo', true); g.join(2, 'Lima');
    for (let i = 0; i < 30; i++) { g.loaded(1); g.loaded(2); g.steps(1); }
    expect(g.log).toEqual([]);
  });

  it("a seat's repeat `loaded` is told once per hold: the hold's own lines are as before, the repeats through round 1 silent", () => {
    const g = gameRoom(true);
    g.join(1, 'Kilo', true); g.join(2, 'Lima');
    g.room.launch(0);
    const holdTick = (g.log[0] as Extract<RoomLoadEvent, { kind: 'hold' }>).tick;
    g.steps(5); g.loaded(1);
    for (let i = 0; i < 6; i++) { g.steps(1); g.loaded(1); }         // seat 1's controller repeats it each step
    g.steps(1); g.loaded(2);
    for (let i = 0; i < TICK_HZ * 2; i++) { g.steps(1); g.loaded(1); g.loaded(2); }   // and on through round 1
    expect(g.rounds).toEqual([1]);
    expect(g.log).toEqual([
      { kind: 'hold', tick: holdTick, seats: [1, 2], ceilingTicks: HOLD_S * TICK_HZ },
      { kind: 'loaded', seat: 1, tick: holdTick + 5, sinceHold: 5, counted: true, pending: 1, late: false, sinceSeatMs: expect.any(Number) },
      { kind: 'loaded', seat: 2, tick: holdTick + 12, sinceHold: 12, counted: true, pending: 0, late: false, sinceSeatMs: expect.any(Number) },
      { kind: 'passed', tick: holdTick + 12, sinceHold: 12, by: 'all', waiting: [] },
    ]);
  });

  it("a seat that left and is back under its id has its page's first `loaded` told again (the review's fold)", () => {
    const g = gameRoom(true);
    const hello = (id: number): void => {
      expect(g.room.hello(id, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: 'Lima', map: 'MP99', session: 'L'.repeat(24) }, `192.0.2.${id}`)).toBe(true);
    };
    g.join(1, 'Kilo', true); hello(2); g.join(3, 'Mike'); g.join(4, 'Oscar');   // two a side: a leave empties none
    g.room.launch(0);
    g.loaded(2); g.steps(2); g.loaded(2);
    g.room.leave(2);
    hello(2);                                                       // back inside the same hold, under the same id
    g.steps(3); g.loaded(2); g.steps(1); g.loaded(2);
    const seat2 = g.log.filter((e) => e.kind === 'loaded' && e.seat === 2);
    expect(seat2).toHaveLength(2);
    expect(seat2[1]).toMatchObject({ kind: 'loaded', seat: 2, sinceHold: 5 });
  });

  it("the game's process and central's own rooms log each event (game.ts and bridge.ts wire onLoadEvent to their logs)", () => {
    const game = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/game.ts'), 'utf8');
    expect(game).toMatch(/onLoadEvent: \(e\) => \{ this\.log\(\{ level: 'info', msg: `load \$\{e\.kind\}`, game: this\.record\.game, \.\.\.e/);
    const bridge = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../central/src/bridge.ts'), 'utf8');
    expect(bridge).toMatch(/onLoadEvent: \(e\) => \{ this\.log\(\{ level: 'info', msg: `load \$\{e\.kind\}`, game: id, \.\.\.e/);
  });
});
