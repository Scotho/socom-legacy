import { describe, expect, it } from 'vitest';
import { type CollisionOwner, type GridParams, type SpawnSlot, type WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type ServerEvent, type SimMap, type Team } from '../../viewer/src/sim';
import { IDLE_KICK_MAX_MS, Room, SEAT_CLAIM_REPEAT_MS_ADAPTATION, SEAT_CLAIM_TAKE_DELAY_MS_ADAPTATION, type Conn } from '../src/room';
import { freeId } from '../src/server';

/**
 * SEAT_CLAIM_ADAPTATION (a service adaptation with no original -- the original keeps a watcher a spectator for good,
 * research 314 R314.1, R314.7; the owner's word, 2026-11-24): a watcher's `seatClaim`. A free seat takes it at once
 * (`promoted`, the room's ordinary promotion), a full room queues it (`queue`) until a leave seats it, `on: false`
 * withdraws it, and the watchers are told the open seats (`seats`) on each change. On a synthetic floor (the room
 * tests' convention), so it runs without the disc.
 */

function flatMap(): SimMap {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, -1000, 1000, 0, -1000, 1000, 0, 1000, -1000, 0, 1000]),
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
  closed = false;
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { this.closed = true; }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] { return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[]; }
  last<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }> | undefined { return this.of(type).at(-1); }
}

/** A respawn room of `maxPlayers` seats, `players` of them taken, with one watcher (id 50, session `w-session`). */
function room(o: { maxPlayers: number; players: number; claims?: () => boolean }) {
  let now = 0;
  const promoted: { seat: number; team: Team }[] = [];
  const r = new Room(flatMap(), null, {
    now: () => now, random: () => 0.5, rules: 'respawn', maxPlayers: o.maxPlayers,
    ...(o.claims ? { seatClaims: o.claims } : {}), onPromoted: (seat, team) => promoted.push({ seat, team }),
  });
  const join = (id: number, watch = false, session?: string): Client => {
    const c = new Client();
    expect(r.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99', ...(watch ? { watch: true } : {}), ...(session ? { session } : {}) }, `192.0.2.${id}`)).toBe(true);
    return c;
  };
  const players = Array.from({ length: o.players }, (_, i) => join(i + 1));
  const w = join(50, true, 'w-session-0000000000000000');
  const steps = (n: number): void => { for (let i = 0; i < n; i++) { now += 1000 / TICK_HZ; r.step(); } };
  const claim = (id: number, on: boolean): void => { r.text(id, { type: 'seatClaim', on }); };
  /** The held seat's delay passed (SEAT_CLAIM_TAKE_DELAY_MS_ADAPTATION), a step over. */
  const held = (): void => steps(Math.ceil((SEAT_CLAIM_TAKE_DELAY_MS_ADAPTATION / 1000) * TICK_HZ) + 1);
  return { r, w, players, join, steps, claim, promoted, held };
}

describe('SEAT_CLAIM: a watcher takes a seat from the spectator view', () => {
  it('a watcher is told the open seats at its welcome, and again when a leave frees one', () => {
    const g = room({ maxPlayers: 2, players: 2 });
    expect(g.w.of('seats')).toEqual([{ type: 'seats', open: 0, claim: true }]);
    g.r.leave(2);
    expect(g.w.last('seats')).toEqual({ type: 'seats', open: 1, claim: true });
    expect(g.players[0]!.of('seats')).toEqual([]);              // a player is told nothing
  });

  it('a free seat is held for the claim (seatComing), and taken after the delay: promoted, its spawn, the others and services told', () => {
    const g = room({ maxPlayers: 2, players: 1 });
    expect(g.w.last('seats')).toEqual({ type: 'seats', open: 1, claim: true });
    g.claim(50, true);
    const coming = g.w.last('seatComing');
    expect(coming).toBeDefined();
    expect(g.w.of('promoted')).toEqual([]);                    // told first, seated after the delay
    g.steps(Math.floor((SEAT_CLAIM_TAKE_DELAY_MS_ADAPTATION / 1000) * TICK_HZ) - 2);
    expect(g.w.of('promoted')).toEqual([]);
    g.held();
    const p = g.w.last('promoted');
    expect(p?.team).toBe(coming!.team);
    expect(p).toBeDefined();
    expect(g.r.lobby.member(50)).toMatchObject({ role: 'player', team: p!.team });
    expect(g.promoted).toEqual([{ seat: 50, team: p!.team }]);
    expect(g.players[0]!.of('joined').map((e) => e.id)).toContain(50);
    g.steps(2);
    expect(g.w.of('spawn').some((e) => e.id === 50)).toBe(true);
    expect(g.r.lobby.watching(50)).toBe(false);
  });

  it('a full room queues the claim (queue 1); the next leave seats it', () => {
    const g = room({ maxPlayers: 2, players: 2 });
    g.claim(50, true);
    expect(g.w.last('queue')).toEqual({ type: 'queue', position: 1 });
    expect(g.w.of('promoted')).toEqual([]);
    g.r.leave(1);
    expect(g.w.of('seatComing')).toHaveLength(1);
    g.held();
    expect(g.w.of('promoted')).toHaveLength(1);
    expect(g.promoted.map((e) => e.seat)).toEqual([50]);
  });

  it('a held seat\'s holder leaving before the delay: the seat goes to the queue\'s next, the holder\'s never taken', () => {
    const g = room({ maxPlayers: 2, players: 2 });
    const w2 = g.join(51, true);
    g.claim(50, true);
    g.claim(51, true);
    g.r.leave(1);                                               // held for 50
    expect(g.w.of('seatComing')).toHaveLength(1);
    g.r.leave(50);                                              // gone inside the delay
    expect(w2.of('seatComing')).toHaveLength(1);
    g.held();
    expect(w2.of('promoted')).toHaveLength(1);
    expect(g.promoted.map((e) => e.seat)).toEqual([51]);
  });

  it('first press wins: of two watchers at one free seat the first is seated, the second queued', () => {
    const g = room({ maxPlayers: 2, players: 1 });
    const w2 = g.join(51, true);
    g.claim(51, true);
    g.claim(50, true);
    g.held();
    expect(w2.of('promoted')).toHaveLength(1);
    expect(g.w.of('promoted')).toEqual([]);
    expect(g.w.last('queue')).toEqual({ type: 'queue', position: 1 });
  });

  it('withdraw: queue 0, a watcher again; the seat it would have taken then goes to nobody', () => {
    const g = room({ maxPlayers: 2, players: 2 });
    g.claim(50, true);
    g.steps(TICK_HZ + 1);                                       // past SEAT_CLAIM_REPEAT_MS_ADAPTATION: a second press, not a flap
    g.claim(50, false);
    expect(g.w.last('queue')).toEqual({ type: 'queue', position: 0 });
    expect(g.r.lobby.watching(50)).toBe(true);
    g.r.leave(1);
    expect(g.w.of('promoted')).toEqual([]);
    expect(g.w.last('seats')).toEqual({ type: 'seats', open: 1, claim: true });
  });

  it('claims closed (`seatClaims` false): told `claim: false`, and a claim changes nothing', () => {
    const g = room({ maxPlayers: 2, players: 1, claims: () => false });
    expect(g.w.last('seats')).toEqual({ type: 'seats', open: 1, claim: false });
    g.claim(50, true);
    expect(g.w.of('promoted')).toEqual([]);
    expect(g.r.lobby.watching(50)).toBe(true);
  });

  it('a player\'s claim, or a malformed one, changes nothing', () => {
    const g = room({ maxPlayers: 2, players: 1 });
    g.claim(1, true);
    g.r.text(50, { type: 'seatClaim', on: 'yes' } as unknown as { type: 'seatClaim'; on: boolean });
    expect(g.r.lobby.member(1)).toMatchObject({ role: 'player' });
    expect(g.r.lobby.watching(50)).toBe(true);
  });

  it('a reconnect inside the held seat\'s delay keeps the seat: the new connection is seated when it falls due', () => {
    const g = room({ maxPlayers: 2, players: 2 });
    g.claim(50, true);
    g.r.leave(1);                                               // held for 50
    expect(g.w.of('seatComing')).toHaveLength(1);
    const again = g.join(60, true, 'w-session-0000000000000000');   // the page's newer connection takes the seat over
    expect(g.r.lobby.reserved(60)).toBe(true);
    g.held();
    expect(again.of('promoted')).toHaveLength(1);
    expect(g.r.lobby.member(60)).toMatchObject({ role: 'player' });
    expect(g.promoted.map((e) => e.seat)).toEqual([60]);
  });

  it('a reconnect of the queued watcher (its service still seats it a watcher) keeps its place in the queue', () => {
    const g = room({ maxPlayers: 2, players: 2 });
    g.claim(50, true);
    const again = g.join(60, true, 'w-session-0000000000000000');
    expect(again.last('welcome')?.queue).toBe(1);
    expect(g.r.lobby.enlisted(60)).toBe(true);
    g.r.leave(1);
    g.held();
    expect(again.of('promoted')).toHaveLength(1);
  });

  it('the idle kick (W3.R13) with a claim first in line: the idler moved out, its seat held for the claim (seatComing), then taken', () => {
    const g = room({ maxPlayers: 2, players: 2 });
    g.claim(50, true);
    expect(g.w.last('queue')?.position).toBe(1);
    // Both players send nothing; the watcher's page pings, as an open page does. Past the idle time's top, a second at a time.
    for (let s = 0; s <= IDLE_KICK_MAX_MS / 1000 && !g.w.last('seatComing'); s++) { g.r.text(50, { type: 'ping', t: 0 }); g.steps(TICK_HZ); }
    expect(g.w.of('seatComing')).toHaveLength(1);
    expect([g.players[0]!.closed, g.players[0]!.of('demoted')]).toEqual([false, [{ type: 'demoted', position: 1 }]]);   // moved out, not closed
    g.held();
    expect(g.w.of('promoted')).toHaveLength(1);
    expect(g.r.lobby.member(50)).toMatchObject({ role: 'player' });
    expect(g.promoted.map((e) => e.seat)).toContain(50);
  });
});

describe('SEAT_CLAIM: the line with several watchers (the owner\'s scenarios, 2026-11-25)', () => {
  const sides = (g: ReturnType<typeof room>, ids: number[]): Record<string, number> => {
    const n: Record<string, number> = {};
    for (const id of ids) { const t = g.r.lobby.member(id)?.team ?? 'none'; n[t] = (n[t] ?? 0) + 1; }
    return n;
  };

  it('two spots open at once, two in line: both held, both seated, the sides kept even', () => {
    const g = room({ maxPlayers: 4, players: 4 });
    const w2 = g.join(51, true);
    g.claim(50, true);
    g.claim(51, true);
    expect([g.w.last('queue')?.position, w2.last('queue')?.position]).toEqual([1, 2]);
    g.r.leave(1);
    g.r.leave(3);                                               // the same moment
    expect([g.w.of('seatComing').length, w2.of('seatComing').length]).toEqual([1, 1]);
    g.held();
    expect([g.w.of('promoted').length, w2.of('promoted').length]).toEqual([1, 1]);
    expect(g.promoted.map((e) => e.seat)).toEqual([50, 51]);   // in the line's order
    expect(sides(g, [2, 4, 50, 51])).toEqual({ seal: 2, terrorist: 2 });
    expect([g.r.lobby.reserved(50), g.r.lobby.reserved(51), g.r.lobby.enlisted(50), g.r.lobby.enlisted(51)]).toEqual([false, false, false, false]);
  });

  it('two spots one after the other: the first in line seated, the second moved up to first, then seated', () => {
    const g = room({ maxPlayers: 4, players: 4 });
    const w2 = g.join(51, true);
    g.claim(50, true);
    g.claim(51, true);
    g.r.leave(1);
    expect([g.w.of('seatComing').length, w2.of('seatComing').length, w2.last('queue')?.position]).toEqual([1, 0, 1]);
    g.held();
    expect(g.w.of('promoted')).toHaveLength(1);
    g.steps(5 * TICK_HZ);                                       // a while later
    g.r.leave(2);
    expect(w2.of('seatComing')).toHaveLength(1);
    g.held();
    expect(w2.of('promoted')).toHaveLength(1);
    expect(sides(g, [3, 4, 50, 51])).toEqual({ seal: 2, terrorist: 2 });
  });

  it('three in line, two spots: the first two seated, the third first in line', () => {
    const g = room({ maxPlayers: 4, players: 4 });
    const w2 = g.join(51, true), w3 = g.join(52, true);
    for (const id of [50, 51, 52]) g.claim(id, true);
    expect(w3.last('queue')?.position).toBe(3);
    g.r.leave(1);
    g.r.leave(3);
    g.held();
    expect([g.w.of('promoted').length, w2.of('promoted').length, w3.of('promoted').length]).toEqual([1, 1, 0]);
    expect([w3.last('queue')?.position, g.r.lobby.enlisted(52)]).toEqual([1, true]);
    g.r.leave(2);                                               // the next spot is the third's
    g.held();
    expect(w3.of('promoted')).toHaveLength(1);
  });

  it('the first in line leaves the line: the second moves up and takes the next spot; the first stays a watcher', () => {
    const g = room({ maxPlayers: 2, players: 2 });
    const w2 = g.join(51, true);
    g.claim(50, true);
    g.claim(51, true);
    g.steps(TICK_HZ + 1);                                       // past SEAT_CLAIM_REPEAT_MS_ADAPTATION
    g.claim(50, false);
    expect([g.w.last('queue')?.position, w2.last('queue')?.position]).toEqual([0, 1]);
    g.r.leave(1);
    g.held();
    expect([g.w.of('promoted').length, w2.of('promoted').length]).toEqual([0, 1]);
    expect(g.r.lobby.watching(50)).toBe(true);
  });

  it('a second spot opens inside the first one\'s hold: each held its own seat, each seated at its own time', () => {
    const g = room({ maxPlayers: 4, players: 4 });
    const w2 = g.join(51, true);
    g.claim(50, true);
    g.claim(51, true);
    g.r.leave(1);
    g.steps(Math.floor((SEAT_CLAIM_TAKE_DELAY_MS_ADAPTATION / 1000) * TICK_HZ / 2));   // half-way through 50's hold
    g.r.leave(3);
    expect(w2.of('seatComing')).toHaveLength(1);
    g.held();
    expect(g.promoted.map((e) => e.seat)).toContain(50);
    g.held();
    expect(g.promoted.map((e) => e.seat)).toEqual([50, 51]);
    expect(sides(g, [2, 4, 50, 51])).toEqual({ seal: 2, terrorist: 2 });
  });

  it('a playing joiner and a watcher\'s claim share one line, in the order they asked', () => {
    const g = room({ maxPlayers: 2, players: 2 });
    const joiner = g.join(60);                                  // joins to play: the game is full, so it waits in line
    expect(joiner.last('welcome')?.queue).toBe(1);
    g.claim(50, true);
    expect(g.w.last('queue')?.position).toBe(2);
    g.r.leave(1);
    expect([joiner.of('promoted').length, g.w.last('queue')?.position]).toEqual([1, 1]);   // the joiner at once
    g.r.leave(2);
    g.held();
    expect(g.w.of('promoted')).toHaveLength(1);
  });

  it('VOTE ALL\'s eject with one watcher holding a seat and two in line: the held seat is its holder\'s, the line and the watchers closed (VOTE_ALL_SPARES_HELD_SEAT_ADAPTATION)', () => {
    const g = room({ maxPlayers: 4, players: 4 });
    const w2 = g.join(51, true), w3 = g.join(52, true), w4 = g.join(53, true);
    for (const id of [50, 51, 52]) g.claim(id, true);           // 53 only watches
    g.r.leave(1);                                               // held for 50; 51 and 52 in line
    expect(g.w.of('seatComing')).toHaveLength(1);
    // The owner's rule (2026-11-25): the one already joining is not kicked, the others are. The holder is a spectator
    // in the room's lists still (`Lobby.spectators`), so the eject spares it by name, not by an omission.
    for (const id of [2, 3, 4]) g.r.text(id, { type: 'voteAll', on: true });
    expect([g.r.spectatorsEjected, g.w.closed, w2.closed, w3.closed, w4.closed]).toEqual([true, false, true, true, true]);
    expect(g.r.lobby.spectators().map((m) => m.id)).toEqual([50]);   // nobody else was handed a seat on the way out
    expect([w2.of('seatComing'), w3.of('seatComing')]).toEqual([[], []]);
    g.held();
    expect(g.promoted.map((e) => e.seat)).toEqual([50]);
    expect([g.r.lobby.member(50)?.role, g.r.lobby.reserved(50), g.r.lobby.member(51), g.r.lobby.member(52), g.r.lobby.member(53)]).toEqual(['player', false, undefined, undefined, undefined]);
    expect([g.r.lobby.players().length, g.r.lobby.openSeats()]).toEqual([4, 0]);
    const late = new Client();                                  // and a watcher after it is refused (MaxSpectatorsValve 0)
    expect(g.r.hello(70, late, { type: 'hello', version: PROTOCOL_VERSION, name: 'P70', map: 'MP99', watch: true }, '192.0.2.70')).toBe(false);
  });
});

describe('SEAT_CLAIM: a fresh review\'s findings (2026-11-25), each on the room', () => {
  const SESSION = (n: number): string => `s-session-${String(n).padStart(16, '0')}`;
  /** A room of `maxPlayers` with no seat yet; `join` takes an account and a session (a game's seat, parkable). */
  function bare(o: { maxPlayers: number; rules?: 'classic' | 'respawn'; claims?: () => boolean }) {
    let now = 0;
    const promoted: number[] = [];
    const held: number[] = [];
    const r = new Room(flatMap(), null, {
      now: () => now, random: () => 0.5, rules: o.rules ?? 'respawn', maxPlayers: o.maxPlayers, launchCountdownS: 0,
      ...(o.claims ? { seatClaims: o.claims } : {}), onPromoted: (seat) => promoted.push(seat), onSeatHeld: (seat) => held.push(seat),
    });
    const join = (id: number, watch = false, account?: number): Client => {
      const c = new Client();
      const ok = r.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99', ...(watch ? { watch: true } : {}), ...(account !== undefined ? { session: SESSION(id) } : {}) },
        `192.0.2.${id}`, account !== undefined ? { account } : {});
      expect(ok).toBe(true);
      return c;
    };
    const steps = (n: number): void => { for (let i = 0; i < n; i++) { now += 1000 / TICK_HZ; r.step(); } };
    const hold = (): void => steps(Math.ceil((SEAT_CLAIM_TAKE_DELAY_MS_ADAPTATION / 1000) * TICK_HZ) + 1);
    return { r, join, steps, hold, promoted, held, wait: (ms: number): void => { now += ms; } };
  }

  it('a held seat\'s id is taken: the next connection is given another (`freeId`), and the holder is a spectator in the room\'s count', () => {
    const g = bare({ maxPlayers: 2 });
    const w = g.join(1, true);                                  // the lowest id is the watcher's
    g.join(2);
    g.join(3);
    g.r.text(1, { type: 'seatClaim', on: true });
    g.r.leave(3);                                               // held for 1; id 3 is free again
    expect([w.of('seatComing').length, g.r.lobby.reserved(1)]).toEqual([1, true]);
    expect(freeId(g.r)).toBe(3);                                // never the holder's 1
    expect(g.r.stats()).toMatchObject({ players: 1, spectators: 1 });
  });

  it('a lone watcher\'s claim in an empty room: the room counts it (so the server steps it) and the held seat is taken', () => {
    const g = bare({ maxPlayers: 2 });
    const w = g.join(50, true);
    g.r.text(50, { type: 'seatClaim', on: true });
    const st = g.r.stats();
    expect(st.players + st.spectators).toBeGreaterThan(0);      // `MatchServer.stepRoom`'s test: a room with nobody is not stepped
    g.hold();
    expect(w.of('promoted')).toHaveLength(1);
  });

  it('a classic round in play, the last player of a side gone with a claim first in line: the claim seated at once, no abandon', () => {
    const g = bare({ maxPlayers: 2, rules: 'classic' });
    const a = g.join(1), b = g.join(2);
    const w = g.join(50, true);
    for (let s = 0; s < 30 && !g.r.roundRunning; s++) g.steps(TICK_HZ);
    expect(g.r.roundRunning).toBe(true);
    g.r.text(50, { type: 'seatClaim', on: true });
    expect(w.last('queue')?.position).toBe(1);
    const side = g.r.lobby.member(2)!.team;
    g.r.leave(2);                                               // its side has nobody now but the claim
    expect(a.of('abandoned')).toEqual([]);
    expect(w.of('promoted')).toMatchObject([{ team: side, claim: true }]);   // seated on the leave itself: no hold over an empty side
    expect([g.r.lobby.member(50)?.role, g.r.lobby.reserved(50), g.held]).toEqual(['player', false, []]);
    void b;
  });

  it('a claim\'s dropped connection is not kept (a watcher leaves at once): its place goes, a held seat passes to the next in line', () => {
    const g = bare({ maxPlayers: 2 });
    g.join(1, false, 101); g.join(2, false, 102);
    const dead = g.join(50, true, 150), live = g.join(51, true, 151);
    g.r.text(50, { type: 'seatClaim', on: true });
    g.r.text(51, { type: 'seatClaim', on: true });
    expect(g.r.leave(50, dead, true)).toBe(false);              // an unannounced close: not parked
    expect([g.r.lobby.member(50), live.last('queue')?.position]).toEqual([undefined, 1]);
    const next = g.join(52, true, 152);
    g.r.text(52, { type: 'seatClaim', on: true });
    g.r.leave(1);                                               // held for 51
    expect(g.r.leave(51, live, true)).toBe(false);              // the holder's socket dies inside the hold
    expect([g.r.lobby.member(51), g.r.lobby.reserved(52), next.of('seatComing').length]).toEqual([undefined, true, 1]);
  });

  it('claims closing with no change of the roster (a game back in its lobby) is told: `seats` with `claim` false at the next step', () => {
    let open = true;
    const g = bare({ maxPlayers: 2, claims: () => open });
    g.join(1);
    const w = g.join(50, true);
    expect(w.last('seats')).toEqual({ type: 'seats', open: 1, claim: true });
    open = false;
    g.steps(1);
    expect(w.last('seats')).toEqual({ type: 'seats', open: 1, claim: false });
    open = true;
    g.steps(1);
    expect(w.last('seats')).toEqual({ type: 'seats', open: 1, claim: true });
  });

  it('a claim pressed again inside SEAT_CLAIM_REPEAT_MS_ADAPTATION changes nothing: twenty on/off pairs in a second are one claim', () => {
    const g = bare({ maxPlayers: 2 });
    g.join(1); g.join(2);
    const w = g.join(50, true);
    for (let i = 0; i < 20; i++) {
      g.r.text(50, { type: 'seatClaim', on: true });
      g.r.text(50, { type: 'seatClaim', on: false });
      g.wait(25);
    }
    expect(w.of('queue').map((e) => e.position)).toEqual([1]);  // the first claim stands; nothing after it was taken
    g.wait(SEAT_CLAIM_REPEAT_MS_ADAPTATION);
    g.r.text(50, { type: 'seatClaim', on: false });
    expect(w.last('queue')?.position).toBe(0);
    // A second hold right after the first is never refused: the floor is under one hold (0.6 s) -- 0.7 s apart here
    expect(SEAT_CLAIM_REPEAT_MS_ADAPTATION).toBeLessThan(600);
    g.wait(700);
    g.r.text(50, { type: 'seatClaim', on: true });
    expect(w.last('queue')?.position).toBe(1);
  });

  it('`promoted` says whose it is: a claim\'s is marked (`claim`), a playing joiner\'s is not; the services hear of a held seat at once', () => {
    const g = bare({ maxPlayers: 2 });
    g.join(1); g.join(2);
    const joiner = g.join(3);                                   // past the players: first in line
    const w = g.join(50, true);
    g.r.text(50, { type: 'seatClaim', on: true });
    g.r.leave(1);
    expect(joiner.of('promoted')).toHaveLength(1);
    expect(joiner.last('promoted')).not.toHaveProperty('claim');
    g.r.leave(2);
    expect(g.held).toEqual([50]);                               // at the hold, before the seat is taken
    g.hold();
    expect(w.last('promoted')).toMatchObject({ claim: true });
    expect(g.promoted).toEqual([3, 50]);
  });

  it.each([true, false])('a held seat taken over by its page\'s newer connection (its hello\'s watch %s: the services count it a player from the hold): the hold kept, the new one told the seat is coming', (watch) => {
    const g = bare({ maxPlayers: 2 });
    g.join(1, false, 101); g.join(2, false, 102);
    g.join(50, true, 150);
    const next = g.join(51, true, 151);
    g.r.text(50, { type: 'seatClaim', on: true });
    g.r.text(51, { type: 'seatClaim', on: true });
    g.r.leave(1);                                               // held for 50; 51 next in line
    const again = new Client();
    expect(g.r.hello(60, again, { type: 'hello', version: PROTOCOL_VERSION, name: 'P50', map: 'MP99', ...(watch ? { watch: true } : {}), session: SESSION(50) }, '192.0.2.50', { account: 150 })).toBe(true);
    expect([g.r.lobby.reserved(60), again.of('seatComing').length, g.r.lobby.queuePosition(60)]).toEqual([true, 1, 0]);
    expect([next.of('seatComing').length, next.last('queue')?.position]).toEqual([0, 1]);   // the next in line still waits
    expect(g.held).toEqual([50]);                               // the services told of the hold once
    g.hold();
    expect(again.last('promoted')).toMatchObject({ claim: true });
    expect(g.promoted).toEqual([60]);
  });

  it('a classic round in play: a side\'s last seated player gone while a seat is held for it -- the hold taken at once, no abandon', () => {
    const g = bare({ maxPlayers: 4, rules: 'classic' });
    const pages = [1, 2, 3, 4].map((id) => g.join(id));
    const w = g.join(50, true);
    for (let s = 0; s < 30 && !g.r.roundRunning; s++) g.steps(TICK_HZ);
    expect(g.r.roundRunning).toBe(true);
    g.r.text(50, { type: 'seatClaim', on: true });
    expect(w.last('queue')?.position).toBe(1);
    const seals = [1, 2, 3, 4].filter((id) => g.r.lobby.member(id)!.team === 'seal');
    const terrorist = [1, 2, 3, 4].find((id) => g.r.lobby.member(id)!.team === 'terrorist')!;
    expect(seals).toHaveLength(2);
    g.r.leave(seals[0]!);                                       // a SEAL gone: its seat held for the claim, the other still seated
    expect([w.of('seatComing').length, g.r.lobby.reserved(50), w.of('promoted').length]).toEqual([1, true, 0]);
    g.r.leave(seals[1]!);                                       // the side's last seated player gone inside the hold
    expect(pages[terrorist - 1]!.of('abandoned')).toEqual([]);
    expect(w.of('promoted')).toMatchObject([{ team: 'seal', claim: true }]);
    expect([g.r.roundRunning, g.r.lobby.reserved(50)]).toEqual([true, false]);
  });
});

