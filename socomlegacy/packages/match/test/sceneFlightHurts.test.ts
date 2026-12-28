import { describe, expect, it } from 'vitest';
import { gridCast, readKitTable, type EffectProgram } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { encodeCommands, PROTOCOL_VERSION, simMapFromBytes, TICK_HZ, type Command, type ServerEvent } from '../../viewer/src/sim';
import { killLine } from '../../viewer/src/netPage';
import { Room, SCENE_ROUND_OWNER_READING, SCENE_ROUND_PRESSER_READING, type Conn } from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * Sandstorm piece 3 (lane MAPS; research 174 section 11; the fresh review's F2): a FLYING scene round that meets a body.
 * The room on the fixture's MP72 and the fixture's kit table (no disc); a hand-built program whose one command is shaped
 * as a decoded one -- `RPG` / `RPG Ammo`, no node (the offset is the world point), no direction node (the vector as
 * stored) -- fired from 150 u straight over a standing player's feet, past the RPG's arming distance (100 u).
 *
 * What it holds is the owner rule a flying scene round shares with a stationary one (`fireSceneRounds`,
 * `sceneFlightOwner`): with no presser each victim is his own (`SCENE_ROUND_OWNER_READING`; a program called without
 * flag bit 0, `CALLED_ROUND_OWNER_READING`); with a presser the round is his at an enemy and at a teammate alike, the
 * friendly-fire gate passing a scene round with friendly fire off (`SCENE_ROUND_PRESSER_READING`; Q18 (b) proved it for a
 * stationary round). A reading for the flying round: no capture has a helicopter's rocket killing anyone.
 *
 * The DIRECT hit on the body is the port's own (`SCENE_FLIGHT_ROOM_AUTHORITY_ADAPTATION`): the original's rocket passes
 * through its own actor's body (`FUN_003c9b70`) and hurts it by its blast alone; whose body that is on each console is open.
 */
const MP72 = fixture('RUN/MP72.ZDB');
const ZWEAPON = fixture('RUN/ZWEAPON.ZAR');
const HAVE = MP72 !== null && ZWEAPON !== null;
type V3 = [number, number, number];

class Client implements Conn {
  readonly cpu?: true;
  constructor(cpu = false) { if (cpu) this.cpu = true; }
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

function setUp(seats: number, accounts = false, cpu = false) {
  const map = forkSimMap(simMapFromBytes(MP72!, 'RUN/MP72.ZDB'));
  const kits = { table: readKitTable(ZWEAPON!), map: null };
  let now = 0;
  const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, roundSeconds: 600, allowFriendlyFire: false, combatReport: true }, null, kits);   // the report: to see the direct hit itself
  const clients = new Map<number, Client>();
  /** Seat `id` says hello; `seat` the page's own session (and its account): a later hello of the same `seat` is the same page's. */
  const join = (id: number, seat = id, name = `p${seat}`): Client => {
    const c = new Client(cpu && seat === id);
    clients.set(id, c);
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name, map: 'MP72', session: `${'ABCDEFGHIJ'[seat]!.repeat(21)}A` }, `10.0.0.${id}`, accounts ? { account: 100 + seat } : {});
    return c;
  };
  for (let id = 1; id <= seats; id++) join(id);
  room.step();
  const seqs = new Map<number, number>();
  const step = (n = 1, ticks = 1): void => {                       // `ticks`: the wall time each step takes (a stall: more than one)
    for (let i = 0; i < n; i++) {
      for (const id of clients.keys()) {
        const p = room.player(id);
        if (!p) continue;
        const seq = Math.max(seqs.get(id) ?? 0, p.sim.seq) + 1;
        seqs.set(id, seq);
        const c: Command = { seq, forward: 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
        room.binary(id, encodeCommands({ viewTick: room.tick, commands: [c] }));
      }
      now += (1000 / TICK_HZ) * ticks;
      room.step();
    }
  };
  step(10);
  const ids = [...clients.keys()];
  const of = (team: 'seal' | 'terrorist'): number[] => ids.filter((id) => room.player(id)!.team === team);
  /** A rocket from 150 u over `victim`'s feet, straight down; `by` the run's presser; launched `wait` seconds on. */
  const fireOver = (victim: number, by?: number, wait = 0): V3 => {
    const s = room.player(victim)!.sim.walker.state;
    const from: V3 = [s.x, s.y + 150, s.z];
    const program: EffectProgram = {
      name: 'rocket_down', root: 0, flags: 0, nodes: ['NA'],
      sequences: [{ name: 'NA', activation: 1, ops: [...(wait > 0 ? [{ op: 'wait' as const, seconds: wait, range: 0, frames: null }] : []), { op: 'fireWeapon', weapon: 'RPG', ammo: 'RPG Ammo', node: 0, f1: -1, f2: -1, offset: from, directionNode: 0, direction: [0, -1, 0] }] }],
    };
    room.world.runProgram(program, { root: null, nodes: [null], caller: null, valve: null, silent: true, ...(by !== undefined ? { by } : {}) });
    return from;
  };
  /** Whether nothing of the map stands between 150 u over `id`'s feet and his head (a roofed spawn duds the rocket inside its arming distance). */
  const openSky = (id: number): boolean => {
    const w = room.player(id)!.sim.walker.state;
    return gridCast(map.grid, map.defaultMaterial ?? '')([w.x, w.y + 150, w.z], [w.x, w.y + 45, w.z]).length === 0;
  };
  /** A seat's own counters. */
  const counts = (id: number) => {
    const p = room.player(id)! as unknown as { kills: number; deaths: number; suicides: number; teamKills: number; score: number };
    return { kills: p.kills, deaths: p.deaths, suicides: p.suicides, teamKills: p.teamKills, score: p.score };
  };
  return { room, step, join, counts, clients, seal: of('seal').filter(openSky), terrorist: of('terrorist').filter(openSky), all: ids, team: (id: number) => room.player(id)!.team, fireOver };
}

describe(`a flying scene round that meets a body${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it.skipIf(!HAVE)('no presser: the room\'s rocket meets the player and goes off there (the port\'s), and his death is his own', () => {
    const s = setUp(4);
    const T = [...s.terrorist, ...s.seal][0]!;                       // any seat standing under open sky
    expect(T).toBeDefined();
    const feet = { ...s.room.player(T)!.sim.walker.state };
    const from = s.fireOver(T);
    expect(s.room.sceneFlights()).toHaveLength(1);
    expect(s.room.sceneFlights()[0]).toMatchObject({ kind: 'RPG', state: 'flight', launch: from });
    expect(s.clients.get(T)!.of('sceneRound')).toEqual([]);          // in the air: no blast yet
    s.step(TICK_HZ);                                                 // 150 u at 400 u/s and more: well inside a second
    // Gone off: it stays listed as detonated until its removal timer (Timer2), no longer in flight.
    expect(s.room.sceneFlights().map((f) => f.state)).toEqual(['detonated']);
    const blasts = s.clients.get(T)!.of('sceneRound');
    expect(blasts).toHaveLength(1);
    expect(blasts[0]!.kind).toBe('RPG');
    // It went off on the body, between his feet and the launch, not at the launch and not after a 20 s fuse.
    expect(Math.hypot(blasts[0]!.at[0] - feet.x, blasts[0]!.at[2] - feet.z)).toBeLessThan(5);
    expect(blasts[0]!.at[1]).toBeGreaterThanOrEqual(feet.y);
    expect(blasts[0]!.at[1]).toBeLessThan(feet.y + 40);
    expect(s.room.player(T)!.alive).toBe(false);
    // The rocket's DIRECT hit on the body ran (`flySceneFrame` -> `directHit`: an 'impact' laid on him, his own), not the
    // blast alone (the fresh review's F5: a blast at his feet would kill him too). The combat report is a playtest
    // instrument with no original (INT.R5), read here only to see which path laid the damage.
    const impacts = s.clients.get(T)!.of('combat').filter((c) => c.request === 'impact' && c.status === 'applied');
    expect(impacts.length).toBeGreaterThanOrEqual(1);
    expect(impacts[0]!.weapon).not.toBeNull();
    expect([impacts[0]!.attacker?.id, impacts[0]!.target?.id]).toEqual([T, T]);
    const kill = s.clients.get(T)!.of('kill').at(-1)!;
    expect([kill.victim, kill.killer, kill.how]).toEqual([T, T, 'suicide']);
    expect(SCENE_ROUND_OWNER_READING).toBe('victim');
    // Every other page is told the same blast and the same kill.
    for (const id of s.all.filter((x) => x !== T)) {
      expect(s.clients.get(id)!.of('sceneRound')).toEqual(blasts);
      expect(s.clients.get(id)!.of('kill').at(-1)).toEqual(kill);
    }
  });

  it.skipIf(!HAVE)("an enemy presser's rocket: the kill is the presser's", () => {
    const s = setUp(4);
    const T = [...s.terrorist, ...s.seal][0]!;                       // the victim: any seat under open sky
    const S = s.all.find((id) => s.team(id) !== s.team(T))!;         // the presser: any seat of the other side
    expect(T !== undefined && S !== undefined).toBe(true);
    s.fireOver(T, S);
    s.step(TICK_HZ);
    expect(s.room.player(T)!.alive).toBe(false);
    expect(s.room.player(S)!.alive).toBe(true);
    // The direct hit is the presser's at an enemy (`sceneFlightOwner`), told to him as the attacker.
    expect(s.clients.get(S)!.of('combat').some((c) => c.request === 'impact' && c.status === 'applied' && c.target?.id === T)).toBe(true);
    const kill = s.clients.get(T)!.of('kill').at(-1)!;
    expect([kill.victim, kill.killer]).toEqual([T, S]);
    expect(SCENE_ROUND_PRESSER_READING.enemy).toBe('presser');
  });

  it.skipIf(!HAVE)("a teammate presser's rocket, friendly fire off: the gate passes a scene round and the kill is the presser's", () => {
    const s = setUp(4);
    const B = [...s.terrorist, ...s.seal][0]!;                       // the victim: any seat under open sky
    const A = s.all.find((id) => id !== B && s.team(id) === s.team(B))!;   // the presser: his teammate
    expect(A !== undefined && B !== undefined).toBe(true);
    s.fireOver(B!, A!);
    s.step(TICK_HZ);
    expect(s.room.player(B!)!.alive).toBe(false);
    expect(s.room.player(A!)!.alive).toBe(true);
    const kill = s.clients.get(B!)!.of('kill').at(-1)!;
    expect([kill.victim, kill.killer]).toEqual([B, A]);
    expect(SCENE_ROUND_PRESSER_READING.teammate).toBe('presser');
  });

  /**
   * The caller gone (LATER 3178's second half, 2026-12-22; `SCENE_ROUND_PRESSER_READING.departed`; reading, pending
   * review). Every console that sees a player leave runs `FUN_005998b0` on his body (r0001 D:L455498-455536; r0004
   * `FUN_0059f3b0` D4:L496517-496555): first every round in the level's list whose owner word is his id is freed with no
   * blast (`FUN_003cceb0` D:L321647; r0004 `FUN_003ef050` D4:L347459-347537), then his body's id is set to none. So a
   * strike's round in the air goes with him; one its program launches later looks his id up, finds nobody and is the
   * console's own player's (`FUN_0025ccb0` D:L107283-107300; r0004 D4:L113626-113642): each victim's own.
   */
  const pair = (accounts = false, cpu = false) => {
    const s = setUp(4, accounts, cpu);
    const T = [...s.terrorist, ...s.seal][0]!;                       // the victim: any seat under open sky
    const S = s.all.find((id) => s.team(id) !== s.team(T))!;         // the caller: any seat of the other side
    expect(T !== undefined && S !== undefined).toBe(true);
    return { s, T, S };
  };
  /** A newcomer in seat number `id`, stood well away from the rocket. */
  const newcomerAt = (s: ReturnType<typeof setUp>, id: number): void => {
    s.join(id, 7);
    s.room.player(id)?.sim.walker.place(1700, 60, 1300);
  };
  const NOTHING = { kills: 0, deaths: 0, suicides: 0, teamKills: 0, score: 0 };

  it.skipIf(!HAVE)("RED: the caller leaves before the launch and a newcomer takes his seat number: the newcomer gets no kill, no score and no team kill; the death is the victim's own, a suicide at 2 points, for a person and a CPU alike", () => {
    for (const [mate, cpu] of [[false, false], [true, false], [false, true]] as const) {
      const { s, T, S: enemy } = pair(false, cpu);
      const S = mate ? s.all.find((id) => id !== T && s.team(id) === s.team(T))! : enemy;
      const before = s.counts(T);
      s.fireOver(T, S, 1);
      s.step(10);
      expect(s.room.sceneFlights()).toEqual([]);                     // called, not yet launched
      s.room.leave(S);
      newcomerAt(s, S);                                              // another page, the lowest free number: the leaver's
      expect(s.room.player(S)).toBeDefined();
      const newcomer = s.counts(S);
      expect(newcomer).toEqual(NOTHING);
      s.step(2 * TICK_HZ);
      expect(s.room.player(T)!.alive).toBe(false);
      const kill = s.clients.get(T)!.of('kill').at(-1)!;
      expect([kill.victim, kill.killer, kill.how]).toEqual([T, T, 'suicide']);
      expect(killLine(kill.how, `p${T}`, `p${T}`, kill.weapon)).toBe(`p${T} commits suicide with RPG ROUND`);
      expect(s.counts(S)).toEqual(newcomer);
      expect(s.counts(T)).toEqual({ ...before, deaths: before.deaths + 1, suicides: before.suicides + 1, score: before.score - 2 });
      expect(s.clients.get(T)!.of('kill').filter((k) => k.killer === S)).toEqual([]);
    }
  });

  it.skipIf(!HAVE)("RED: a caller who leaves while his rocket flies takes it with him: no blast, nobody hurt, every page told it is gone, and a newcomer in his seat number has none", () => {
    const { s, T, S } = pair();
    s.fireOver(T, S);
    s.step(2);
    expect(s.room.sceneFlights().map((f) => f.state)).toEqual(['flight']);
    const pid = s.room.sceneFlights()[0]!.pid, health = [...s.room.player(T)!.health.hp];
    s.room.leave(S);
    expect(s.room.sceneFlights()).toEqual([]);
    for (const id of s.all.filter((x) => x !== S)) expect(s.clients.get(id)!.of('sceneProjectile').at(-1)!.projectile).toMatchObject({ pid, state: 'removed' });
    newcomerAt(s, S);
    s.step(TICK_HZ);
    expect(s.clients.get(T)!.of('sceneRound')).toEqual([]);
    expect(s.room.player(T)!.alive).toBe(true);
    expect([...s.room.player(T)!.health.hp]).toEqual(health);
    expect(s.counts(S)).toEqual(NOTHING);
    expect(SCENE_ROUND_PRESSER_READING.departed).toBe('freed');
  });

  it.skipIf(!HAVE)("another caller's rocket is not the leaver's: it flies on and its kill is its own caller's", () => {
    const { s, T, S } = pair();
    const other = s.all.find((id) => id !== T && id !== S)!;
    s.fireOver(T, S);
    s.step(2);
    s.room.leave(other);
    s.step(TICK_HZ);
    expect(s.clients.get(T)!.of('kill').at(-1)).toMatchObject({ victim: T, killer: S });
  });

  it.skipIf(!HAVE)('the caller whose connection drops and comes back into his own seat (OT.R59: parked, then resumed) is still the caller: of the rocket in the air and of one launched after', () => {
    for (const wait of [0, 1]) {
      const { s, T, S } = pair(true);
      const kills = s.counts(S).kills;
      s.fireOver(T, S, wait);
      s.step(1);
      const old = s.clients.get(S)!;
      expect(s.room.leave(S, old, true), 'parked, not gone').toBe(true);
      s.clients.delete(S);
      s.step(2);
      s.join(9, S);                                                  // his page again, on a new socket and number
      expect(s.room.lastResumed).toBe(S);
      s.clients.set(S, s.clients.get(9)!); s.clients.delete(9);
      s.step(2 * TICK_HZ);
      expect(s.clients.get(T)!.of('kill').at(-1)).toMatchObject({ victim: T, killer: S, how: 'weapon' });
      expect(s.counts(S).kills).toBe(kills + 1);
    }
  });

  it.skipIf(!HAVE)("RED: a caller's page that takes its own seat over under a new number (no account to resume by) is still the caller, of the rocket in the air and of one launched after; a newcomer in the old number is not", () => {
    for (const wait of [0, 1]) {
      const { s, T, S } = pair();
      s.fireOver(T, S, wait);
      s.step(1);
      s.clients.delete(S);
      s.join(9, S);                                                  // the same session: `takeOver`
      expect(s.room.player(S)).toBeUndefined();
      expect(s.room.player(9)!.team).not.toBe(s.team(T));
      const kills = s.counts(9).kills;
      newcomerAt(s, S);
      s.step(2 * TICK_HZ);
      // The newcomer may spawn beside the victim, on his side, and die of the same rocket: the caller's kill too.
      const told = s.clients.get(T)!.of('kill');
      expect(told[0]).toMatchObject({ victim: T, killer: 9, how: 'weapon' });
      for (const k of told) expect([k.killer, k.how]).toEqual([9, 'weapon']);
      expect(s.counts(9).kills).toBe(kills + told.length);
      if (s.room.player(S)) expect(s.counts(S)).toEqual({ ...NOTHING, deaths: told.length - 1 });
    }
  });

  it.skipIf(!HAVE)('a rocket launched in a stalled step flies that step\'s one tick, not the stall; one already in the air flies it all', () => {
    // LATER 3176: the world steps one tick a room step however late the step is, so a round its programs launch there is a
    // tick old at the most, as the pages' copy is (launched at that room tick). The stall is the older rounds' to fly.
    const plain = setUp(4), late = setUp(4);
    const at = (s: ReturnType<typeof setUp>, i: number): number => s.room.sceneFlights()[i]!.age;
    const T = [...plain.terrorist, ...plain.seal][0]!;
    plain.fireOver(T); late.fireOver(T);
    plain.step(2); late.step(1); late.step(1, 10);                 // the second step ten ticks late: the first rocket flies them
    expect(at(late, 0)).toBeGreaterThan(at(plain, 0) + 8 / TICK_HZ);
    const before = at(late, 0);
    late.fireOver(T);
    late.step(1, 10);
    expect(at(late, 0)).toBeGreaterThan(before + 8 / TICK_HZ);
    expect(at(late, 1), 'the new rocket').toBeLessThan(0.05);   // one game frame at the most: a tick is half of one, the carry may fill it
    late.step(1, 10);                                              // the next stalled step is its own to fly, as any round's
    expect(at(late, 1)).toBeGreaterThan(8 / TICK_HZ);
  });

  it.skipIf(!HAVE)("a rocket in the air when the round is decided flies on in the over phase and goes off, as every room round does", () => {
    // The room-rules second reader's note (not tested before): the room's step flies and fires its scene rounds, as it
    // flies its thrown ones, with no phase gate (room.ts `step`: fireSceneRounds, flySceneRounds, flyGrenades) -- so a
    // rocket launched before the round is decided goes off after it, and hurts as before. The port's behaviour, held; the
    // original's in its result screens is not measured.
    const s = setUp(4);
    const T = [...s.terrorist, ...s.seal][0]!;
    s.fireOver(T);
    s.step(2);
    (s.room as unknown as { endRound(decided?: 'seal' | 'terrorist' | null): void }).endRound(null);
    expect((s.room as unknown as { state: { phase: string } }).state.phase).toBe('over');
    s.step(TICK_HZ);
    expect(s.room.sceneFlights().map((f) => f.state)).toEqual(['detonated']);
    expect(s.clients.get(T)!.of('sceneRound')).toHaveLength(1);
    expect(s.room.player(T)!.alive).toBe(false);
  });
});
