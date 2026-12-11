import { describe, expect, it } from 'vitest';
import { actorToWorldDir, actorToWorldPoint, maxThrowDistance, throwAnim, throwVelocity, type CollisionOwner, type Grenade, type GridParams, type SpawnSlot, type WorldPoly } from '@s2u/scene';
import { encodeCommands, groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type ClientEvent, type Command, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { Room, type Conn } from '../src/room';

/**
 * GRENADE-BODIES-AS-THROWN (a browser and network adaptation; the owner's approval of 2026-12-03): a thrown hand grenade
 * meets the other bodies where the thrower's page drew them -- the rewind a round already has (`viewTick` / `shownTick`,
 * capped by `rewindCapTicks`) -- not at the room's present. In the original the thrower's console flies its own grenade
 * (research 193 s2.3, s4.3), so by inference one that clears a teammate on the thrower's screen clears them.
 *
 * The case (match 5774-3-1796182859881, Crossroads, tick 11427): a teammate jumping into the line. The thrower's page drew
 * him ~100 ms back and the grenade cleared him; the room met him at its present, bounced it back and killed the thrower.
 * Re-flown on the map's hull and the posed boxes: the room's present bounces, 5 ticks back or more clears.
 */

type V3 = [number, number, number];
type Throw = Extract<ClientEvent, { type: 'throw' }>;

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void {}
}

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),   // its front UP
};
/** A ledge 12 up under `IN_LINE`: the lob passes 24 up there, a standing body's chest. */
const LEDGE: WorldPoly = { ...FLOOR, path: 'worldmodel/ledge', points: Float32Array.from([-20, 12, 384, 20, 12, 384, 20, 12, 366, -20, 12, 366]) };

function flatMap(): SimMap {
  const polys = [FLOOR, LEDGE];
  const owners: CollisionOwner[] = polys.map((q, i) => ({ modelName: 'worldmodel', path: q.path, first: i, count: 1, flags: 0x1001 }));
  const ground = packGround(PARAMS, polys, owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -600, 400 + i * 50), slot(1, i, 600, 400 + i * 50)]);
  return { stem: 'MP98', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [], meta: null } as unknown as SimMap;
}

const THROWER: V3 = [0, 0, 400];
/** In the throw's line, 24 ahead of the thrower (the hand at yaw 0 faces -z), on the ledge; and well out of it. */
const IN_LINE: V3 = [3, 12, 376], ASIDE: V3 = [300, 0, 376];

/**
 * Seat 1 throws a real M67 (its `throw` event, judged by the room) down -z at tick T; seat 2 stands at `at(tick - T)`.
 * The room's tick runs on the fake clock; the returned grenade is the room's own, flown until it passes the body or turns.
 */
function thrown(at: (since: number) => V3, ticks: (T: number) => Partial<Throw> & { viewTick?: number; shownTick?: number }): { turned: boolean; passed: boolean } {
  let now = 0, seed = 1;
  const room = new Room(flatMap(), null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 60 });
  const clients = [1, 2].map((id) => { const c = new Client(); room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `p${id}`, map: 'MP98' }, `10.0.0.${id}`); return c; });
  room.step();
  const T = room.tick + 80;                                      // the history (72 ticks) full of the body's past
  const step = (): void => {
    const p = room.player(1)!;
    p.sim.walker.place(...THROWER);
    room.player(2)!.sim.walker.place(...at(room.tick + 1 - T));
    const cmd: Command = { seq: p.sim.seq + 1, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
    room.binary(1, encodeCommands({ viewTick: room.tick, commands: [cmd] }));
    now += 1000 / TICK_HZ;
    room.step();
  };
  while (room.tick < T) step();
  const hand = [...throwAnim(0.895, 0, 'stand').offset] as V3;
  const p = room.player(1)!, w = p.sim.walker.state;
  const from = actorToWorldPoint([w.x, w.y, w.z], w.yaw, hand) as V3;
  const velocity = actorToWorldDir(w.yaw, throwVelocity(0.895, 0, hand, maxThrowDistance('stand')).velocity) as V3;
  room.text(1, { type: 'throw', seq: p.sim.seq, kind: 'M67', from, velocity, ...ticks(room.tick) } as Throw);
  const flying = (room as unknown as { flying: { g: Grenade }[] }).flying;
  for (let i = 0; i < 4 && !flying.length; i++) step();
  expect(flying.length, `the throw was taken: ${JSON.stringify(clients[0]!.events.filter((e) => e.type === 'stale'))}`).toBe(1);
  const g = flying[0]!.g;
  expect(velocity[2]).toBeLessThan(0);
  for (let i = 0; i < 20 && g.vel[2] < 0 && g.pos[2] > 330; i++) step();
  return { turned: g.vel[2] >= 0, passed: g.pos[2] <= 345 };
}

/** The body stands `a` up to the throw's tick, `b` from it on. */
const moves = (a: V3, b: V3, when = 0) => (since: number): V3 => (since < when ? a : b);

describe('GRENADE-BODIES-AS-THROWN: a hand grenade meets the bodies where the thrower\'s page drew them', () => {
  it('a throw that names no view tick (a bot, an older page) meets the bodies at the room\'s present, as before', () => {
    expect(thrown(moves(ASIDE, IN_LINE), () => ({}))).toEqual({ turned: true, passed: false });
    expect(thrown(moves(IN_LINE, ASIDE), () => ({}))).toEqual({ turned: false, passed: true });
  });

  it('a teammate who stepped into the line after the picture the thrower saw does not turn the grenade back', () => {
    expect(thrown(moves(ASIDE, IN_LINE), (T) => ({ viewTick: T - 8, shownTick: T - 8 }))).toEqual({ turned: false, passed: true });
  });

  it('a body the thrower still saw in the line turns the grenade, though it has stepped out since', () => {
    expect(thrown(moves(IN_LINE, ASIDE), (T) => ({ viewTick: T - 8, shownTick: T - 8 }))).toEqual({ turned: true, passed: false });
  });

  it('the picture is held to the seat\'s rewind cap: an ancient tick buys nothing', () => {
    // Out of the line since 40 ticks before the throw; the cap is at most 24.
    expect(thrown(moves(IN_LINE, ASIDE, -40), (T) => ({ viewTick: T - 60, shownTick: T - 60 }))).toEqual({ turned: false, passed: true });
  });

  // Both directions of the additive wire. An old PAGE names no tick: the first case above. An old HOST shapes the throw's
  // known keys alone and takes the rest as they come -- held here on a key no build knows.
  it('a throw carrying a key the room does not know is taken as without it (a newer page on an older host)', () => {
    expect(thrown(moves(ASIDE, IN_LINE), () => ({ aKeyNoBuildKnows: 1 } as never))).toEqual({ turned: true, passed: false });
  });

  it('a tick that is not a number, or is ahead of the room, is the present\'s', () => {
    expect(thrown(moves(ASIDE, IN_LINE), () => ({ viewTick: 'x' as unknown as number }))).toEqual({ turned: true, passed: false });
    expect(thrown(moves(ASIDE, IN_LINE), (T) => ({ viewTick: T + 500, shownTick: T + 500 }))).toEqual({ turned: true, passed: false });
  });
});

/**
 * A throw let go at tick T with the others drawn at T - 6, its line then holding everything `held` ticks; the room's clock
 * jumps `hitchMs` once, four steps into the flight. `behind`: how far behind the room's present each flown frame met the bodies.
 */
function flight(o: { held?: number; hitchMs?: number; diesAt?: number; bodyAt?: (since: number) => V3 }): { turned: boolean; behind: number[] } {
  let now = 0, seed = 1;
  const room = new Room(flatMap(), null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 60 });
  for (const id of [1, 2]) room.hello(id, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: `p${id}`, map: 'MP98' }, `10.0.0.${id}`);
  room.step();
  const T = room.tick + 80;
  let next = room.player(1)!.sim.seq + 1;
  const command = (): Command => ({ seq: next++, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 });
  const step = (commands: Command[]): void => {
    room.player(1)!.sim.walker.place(...THROWER);
    room.player(2)!.sim.walker.place(...(o.bodyAt ?? (() => ASIDE))(room.tick + 1 - T));
    if (o.diesAt !== undefined && room.tick + 1 - T >= o.diesAt) room.player(2)!.alive = false;
    for (let i = 0; i < commands.length; i += 4) room.binary(1, encodeCommands({ viewTick: room.tick, commands: commands.slice(i, i + 4) }));
    now += 1000 / TICK_HZ;
    room.step();
  };
  while (room.tick < T) step([command()]);
  const hand = [...throwAnim(0.895, 0, 'stand').offset] as V3, w = room.player(1)!.sim.walker.state;
  const from = actorToWorldPoint([w.x, w.y, w.z], w.yaw, hand) as V3;
  const velocity = actorToWorldDir(w.yaw, throwVelocity(0.895, 0, hand, maxThrowDistance('stand')).velocity) as V3;
  const release = next, late: Command[] = [];
  for (let i = 0; i < (o.held ?? 0); i++) { late.push(command()); step([]); }
  late.push(command());
  const inner = room as unknown as { flying: { g: Grenade }[]; seenTick(f: unknown): number | null };
  const behind: number[] = [], seenTick = inner.seenTick.bind(room);
  inner.seenTick = (f) => { const at = seenTick(f); behind.push(room.tick - at!); return at; };
  room.text(1, { type: 'throw', seq: release, kind: 'M67', from, velocity, viewTick: T - 6, shownTick: T - 6 } as Throw);
  step(late);
  for (let i = 0; i < 4 && !inner.flying.length; i++) step([command()]);
  expect(inner.flying.length, 'the throw was taken').toBe(1);
  const g = inner.flying[0]!.g;
  let turned = g.vel[2] >= 0;
  for (let i = 0; i < 24; i++) { if (i === 4) now += o.hitchMs ?? 0; step([command()]); turned ||= g.vel[2] >= 0; }
  return { turned, behind };
}

describe('LATER 2000, the fresh review: the whole flight meets the thrower\'s picture, never the room\'s present', () => {
  /** The page draws the others 6 ticks back at the release; a game frame is two ticks, and the command waits one. */
  const held = (behind: number[]): void => {
    expect(behind.length).toBeGreaterThan(8);
    expect(Math.min(...behind), behind.map((b) => b.toFixed(0)).join(' ')).toBeGreaterThanOrEqual(5);
    // Run on with the flight: the later frames stay near the picture, not back at the release's (the rewind cap, 12).
    expect(Math.max(...behind.slice(behind.length >> 1)), behind.map((b) => b.toFixed(0)).join(' ')).toBeLessThanOrEqual(10);
  };

  it('a healthy line: every frame, run on with the flight', () => { held(flight({}).behind); });

  it('F1: a throw its line held for 20 ticks', () => { held(flight({ held: 20 }).behind); });

  it('F1: a teammate who stepped in after the thrower\'s grenade had passed does not turn a late throw back', () => {
    expect(flight({ held: 20, bodyAt: moves(ASIDE, IN_LINE, 12) }).turned).toBe(false);
  });

  it('F3: a body dead now, alive in the thrower\'s picture, turns the grenade; one dead in the picture does not', () => {
    const dies = (when: number): boolean => flight({ bodyAt: () => IN_LINE, diesAt: when }).turned;
    expect([dies(6), dies(-30)]).toEqual([true, false]);   // it dies 6 ticks into the flight; the grenade is there ~11 in
  });

  it('F2: the room\'s own hitch of 200 ms during the flight', () => { held(flight({ hitchMs: 200 }).behind); });
});

describe('LATER 2000, Codex F1: a hostage is met as the thrower\'s picture had it, alive or not', () => {
  /** A hostage at the origin, `alive(tick)` in its past and `alive(now)` now; whether a hand grenade's frame across it, seen `back` ticks ago, meets it. */
  const met = (alive: (since: number) => boolean, back: number | null): boolean => {
    const room = new Room(flatMap(), null, { now: () => 0, random: () => 0.5, launchCountdownS: 0 });
    room.hello(1, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: 'p1', map: 'MP98' });
    for (let i = 0; i < 40; i++) room.step();
    const now = room.tick;
    const column = [{ part: 1, bone: 0, box: Float32Array.of(-1, 1, -1, 1, 15, 1), w: Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1) }];
    const pivot = { stand: [0, 0, 0], crouch: [0, 0, 0], prone: [0, 0, 0] };
    const history = Array.from({ length: 31 }, (_, i) => ({ tick: now - 30 + i, feet: [0, 0, 0], yaw: 0, posture: 'stand', alive: alive(i - 30), tilt: null }));
    const hostage = { id: 240, at: [0, 0, 0], yaw: 0, motion: null, history };
    const r = room as unknown as Record<string, unknown> & { bodyCast(hull: () => [], owner: unknown, met: unknown[], hand: boolean, seen: number | null): (a: V3, b: V3) => unknown[] };
    r.extraction = { hostages: [hostage], targetable: () => alive(0), posture: () => 'stand' };
    r.hostageVolumes = () => ({ stand: column, crouch: column, prone: column, pivot });
    return r.bodyCast(() => [], room.player(1), [], true, back === null ? null : now - back)([0, 8, 10], [0, 8, -10]).length > 0;
  };

  it('dead or faded since, alive in the picture: it turns the grenade', () => { expect(met((t) => t < -2, 8)).toBe(true); });
  it('gone in the picture, there now: the grenade passes', () => { expect(met((t) => t >= -2, 8)).toBe(false); });
  it('no picture named: as it stands now', () => { expect([met((t) => t < -2, null), met(() => true, null)]).toEqual([false, true]); });
});
