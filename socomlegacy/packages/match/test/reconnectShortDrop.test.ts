import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { AssetSource } from '@s2u/archive';
import { encodeCommands, groundGrid, packGround, PROTOCOL_VERSION, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import { RECENT_HIT_DEATH_MS_ADAPTATION, RECONNECT_ALIVE_WINDOW_MS_ADAPTATION, type Room } from '../src/room';
import { MatchServer } from '../src/server';

/**
 * RECONNECT-SHORT-DROP (R373; the room's part is the simulation track -- the port's own netcode, OT.R59 / OT.R77 /
 * LATER 359, an adaptation with no original: the game has no reconnect, `KEPT_RECONNECT_READING`). Written red-first
 * (the box's reds: (a), (b), (c)); the fix (R377's accepted design, narrowed by R383) is `server.ts`
 * RATE_CLOSE_PARKS_ONCE_A_ROUND_ADAPTATION and SEND_BACKLOG_CLOSE_PARKS_ADAPTATION. (c), the page's pagehide, is NOT
 * built (R383: the page's resume after a persisted pagehide is LATER 1964, built whole later): its case below
 * asserts today's at-once leave.
 *
 * The owner's intent (R373): a player dropped about a second mid-round read "RECONNECTED -- OUT UNTIL THE NEXT ROUND"
 * and was given a death. A brief drop that returns inside the grace (`RECONNECT_ALIVE_WINDOW_MS_ADAPTATION`, 20 s) gets
 * the LIVING BODY BACK and NO DEATH, for the closes it covers (the first rate close of a round, the send backlog, a silent drop, a takeover, a re-tokened hello); the kill credit (`RECENT_HIT_DEATH_MS_ADAPTATION`,
 * NET-RES.R11 (a)) is for a player who does not come back.
 *
 * Each case: a classic round in play, two a side, the account's body alive and just hit by an enemy (so a takeaway
 * would credit that enemy a kill, `Room.takeAway`); its old socket ends by one path; a second later the same page's
 * hello (the same account through the bridge's `mapSeat`, so the room's key is the account's hold token); then, as
 * the intent says it should be: (i) the body handed back alive -- the same seat, a player, no ghost; (ii) no death on
 * its record and no kill credited to the enemy, also once the window has run out and the round has ended; (iii) the
 * welcome would not make the page show RECONNECT_GHOST_LINE_ADAPTATION (viewer `netPage.ts`: the line shows on a welcome
 * with `role` 'player' and `ghost` on a page seated before -- the rejoin's page always was).
 *
 * The harness is `reconnectGhostClose.test.ts`'s (step 2's): the real `MatchServer` and its room over real sockets, a
 * flat map with no disc, the bridge's account seat stubbed. Two additions: the room's clock (`RoomOptions.now`) is the
 * wall clock plus a skew the test moves on, so the 20 s window ends without a 20 s wait (the round's own clock is
 * ticks, `endsAt`, so the skew does not end the round); and a short round (`roundSeconds`), so its end comes inside
 * the test. The enemy's hit is the room's one applied-damage path (`combat`), as `seatHold.test.ts`'s NET-RES.R11 cases
 * lay it.
 */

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

type Welcome = Extract<ServerEvent, { type: 'welcome' }>;
const welcome = (p: Peer): Welcome | undefined => p.events.find((e) => e.type === 'welcome') as Welcome | undefined;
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
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The page's room key for the account (`MapSeat.session`: the bridge's hold token, the same on every ticket of it). */
const ACCOUNT_KEY = 'VVVVVVVVVVVVVVVVVVVVVA';
/** The page's own tab token (`net/session.ts`), sent on its hello as the page sends it; the bridge's key replaces it. */
const PAGE_TAB = 'PPPPPPPPPPPPPPPPPPPPPA';
const GUEST_TABS = ['JJJJJJJJJJJJJJJJJJJJJA', 'KKKKKKKKKKKKKKKKKKKKKA', 'LLLLLLLLLLLLLLLLLLLLLA'];
/** Past the body's window and the kill credit's, from the drop and from the hit (both 20 s since LATER 359). */
const PAST_WINDOW_MS = RECONNECT_ALIVE_WINDOW_MS_ADAPTATION + 2_000;

const ticketed = (ticket: string): string =>
  JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'x', map: 'MP2', rules: 'classic', session: PAGE_TAB, ticket });
const guestHello = (i: number, rules: RoomRules = 'classic'): string =>
  JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: `G${i + 1}`, map: 'MP2', rules, session: GUEST_TABS[i]! });
/** A game's hello (`MatchServer.joinGame`): the respawn room's account seat comes through the game half (`GameSeat`). */
const gameHello = (): string =>
  JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'x', map: 'MP2', game: 1, session: PAGE_TAB });

/** The room's rules a scene plays: classic (the map hello's account seat) or respawn (a game's seat, late on its return). */
type RoomRules = 'classic' | 'respawn';

type Combat = { combat(a: unknown, t: unknown, d: Record<string, unknown>): void };
/** `by` hits `victim` for `amount` on the torso (part 1): the room's one applied-damage path (`seatHold.test.ts`'s). */
function hit(room: Room, by: number, victim: number, amount: number): void {
  const v = room.player(victim)!;
  const healthBefore = [...v.health.hp], armourBefore = [...v.health.armour];
  v.health.hp[1] = v.health.hp[1]! - amount;
  (room as unknown as Combat).combat(room.player(by)!, v, { status: 'applied', request: 'fire', weapon: null, healthBefore, armourBefore });
}

/** The server's sessions, read for path (b) only (the socket whose sends back up). */
type ServerSession = { id: number; room: Room | null; socket: WebSocket };

interface Scene {
  rules: RoomRules;
  server: MatchServer;
  port: number;
  room: Room;
  log: Record<string, unknown>[];
  clock: { skew: number };
  tickets: string[];
  victim: Peer;
  first: number;
  guests: Peer[];
  foe: number;
  foeKills: number;
}

/**
 * The scene every case starts from: its own server (its own clock and log), three guests and the account's page in a
 * classic room, round 1 in play (the launch's countdown, as `reconnectGhostClose.test.ts`'s step 2 waits it), the
 * account's body alive, hit by an enemy, and a frame from its page just now (its window open).
 *
 * `respawn` (step 1's facts, R377): the same in a respawn room (`respawnRules`; MP2's game type 0 keeps the asked
 * rules, `RESPAWN_TYPE0_KEEPS_CHOICE_ADAPTATION`), its round long (600 s) so it does not end inside the case, and the
 * account's page seated through a game (`GameSeat`, the bridge stubbed): its first seat not late, every later one late
 * (`GameSeat.late`, as `game.ts` `seatFor` marks a seat freed and seated again in a launched game -- `netResGame.test.ts`
 * 2a), so a return that is not a hand-back enters dead at its load (LATE_SEAT_ACTOR_READING).
 */
async function scene(rules: RoomRules = 'classic'): Promise<Scene> {
  const log: Record<string, unknown>[] = [];
  const clock = { skew: 0 };
  const tickets: string[] = [];
  let gameSeats = 0;
  const games = {
    join: async () => rules !== 'respawn' ? { refused: 'no games here' } : {
      room: server.loadedRoom('MP2')!, name: 'Acct', accountId: 8, session: ACCOUNT_KEY, host: false, watch: false,
      ...(gameSeats++ > 0 ? { late: true } : {}),
      seated: () => undefined, left: () => undefined, parked: () => undefined, text: () => false,
    },
    // The bridge's `mapSeat` (central `bridge.ts`): one account; its room token is the account's hold's, kept while a
    // seat of it is held or parked, so every ticket of the account (a re-token's included) gets the same key.
    mapSeat: (ticket: string) => {
      tickets.push(ticket);
      return { name: 'Acct', accountId: 8, session: ACCOUNT_KEY, seated: () => undefined, left: () => undefined, parked: () => undefined };
    },
  };
  const server = new MatchServer({
    source, port: 0, host: '127.0.0.1', maps: [], log: (e) => log.push(e), games: games as never,
    room: { now: () => Date.now() + clock.skew, roundSeconds: rules === 'respawn' ? 600 : 12 },
    ...(rules === 'respawn' ? { respawnRules: true } : {}),
  });
  const port = await server.start();
  const guests: Peer[] = [];
  for (let i = 0; i < GUEST_TABS.length; i++) {
    const g = await open(port);
    g.ws.send(guestHello(i, rules));
    await until(() => welcome(g) !== undefined);
    guests.push(g);
  }
  const victim = await open(port);
  victim.ws.send(rules === 'respawn' ? gameHello() : ticketed('acct'));
  await until(() => welcome(victim) !== undefined);
  const first = welcome(victim)!.id;
  const room = server.loadedRoom(rules === 'respawn' ? 'MP2' : 'MP2/classic')!;
  expect(room.rules, 'the room plays the scene\'s rules').toBe(rules);
  if (rules === 'classic') await until(() => victim.events.some((e) => e.type === 'roundStart'), 30_000);   // the launch's countdown, then round 1 in play
  await until(() => room.player(first)?.alive === true, 15_000);
  const team = room.lobby.member(first)!.team;
  const ids = guests.map((g) => welcome(g)!.id);
  const foe = ids.find((id) => room.lobby.member(id)?.team !== team)!;
  expect(foe, 'an enemy seated').toBeDefined();
  expect(ids.filter((id) => room.lobby.member(id)?.team === team), 'a teammate, so the side is not emptied').toHaveLength(1);
  const foeKills = room.player(foe)!.kills;
  hit(room, foe, first, 20);                                      // recently hit by the enemy
  victim.ws.send(JSON.stringify({ type: 'ping', t: 0 }));          // a frame now: the window is open
  await until(() => victim.events.some((e) => e.type === 'pong'));
  return { rules, server, port, room, log, clock, tickets, victim, first, guests, foe, foeKills };
}

/** Every `kill` any guest's page was told with one of `ids` its victim. */
const killsOf = (s: Scene, ids: readonly number[]): Extract<ServerEvent, { type: 'kill' }>[] =>
  s.guests.flatMap((g) => g.events.filter((e): e is Extract<ServerEvent, { type: 'kill' }> => e.type === 'kill' && ids.includes(e.victim)));

/** The server heard the old socket's close: its seat parked or left (`server.ts` 'close'). */
const heardClose = (s: Scene): Promise<void> =>
  until(() => s.log.some((e) => (e.msg === 'parked' || e.msg === 'left') && e.id === s.first));

/**
 * (i) and (iii): the returning page's welcome and the room's seat -- the body handed back alive under its own id, a
 * player, and nothing the page reads as a ghost (netPage `RECONNECT_GHOST_LINE_ADAPTATION`'s condition).
 */
function expectHandedBack(s: Scene, back: Peer): void {
  const w = welcome(back)!;
  // (i) the body handed back alive: the same seat, a player, not a ghost
  expect(w.id, '(i) the same seat (a hand-back keeps its id)').toBe(s.first);
  expect(w.role, '(i) a player').toBe('player');
  expect(s.room.player(w.id)?.alive, '(i) the body alive').toBe(true);
  expect(w.resumed, '(i) the welcome says resumed').toBe(true);
  // (iii) the page would not show "RECONNECTED -- OUT UNTIL THE NEXT ROUND"
  expect(w.role === 'player' && w.ghost === true, '(iii) no ghost line on the page').toBe(false);
}

/** (ii): no death on the seat's record and no kill credited to the enemy. */
function expectNoDeath(s: Scene, back: Peer, when: string): void {
  const ids = [...new Set([s.first, welcome(back)!.id])];
  expect(killsOf(s, ids), `(ii) no kill line naming the seat ${when}`).toEqual([]);
  for (const id of ids) expect(s.room.player(id)?.deaths ?? 0, `(ii) no death on seat ${id}'s record ${when}`).toBe(0);
  expect(s.room.player(s.foe)!.kills, `(ii) no kill credited to the enemy ${when}`).toBe(s.foeKills);
}

/** The same page's hello a second after the close; then (i)-(iii), the window run out, the round's end. */
async function returnAndJudge(s: Scene, ticket = 'acct'): Promise<void> {
  await wait(1000);                                               // the page's retry, a second later (`NetPage.retry`)
  const back = await open(s.port);
  back.ws.send(ticketed(ticket));
  await until(() => welcome(back) !== undefined);
  expectHandedBack(s, back);
  expectNoDeath(s, back, 'at the return');
  s.clock.skew += PAST_WINDOW_MS;                                 // the 20 s window (and the credit's) run out
  await wait(500);
  expectNoDeath(s, back, 'after the 20 s window');
  await until(() => s.guests[0]!.events.some((e) => e.type === 'roundOver'), 40_000);   // the round's end
  await wait(300);
  expectNoDeath(s, back, 'after the round\'s end');
  back.ws.close();
  await closed(back);
}

/**
 * The three paths the box found red (R377), each closing the account's old socket as the case closes it and checking
 * the close code: (a) the server's rate close, (b) its send-backlog close, (c) the page's pagehide `bye` then its close
 * (every pagehide but a kept seat's reload says it, viewer `netPage.ts` `onPageHideBye`).
 */
const CLOSES: Record<'a' | 'b' | 'c', (s: Scene) => Promise<void>> = {
  a: async (s) => {
    // The stall's backlog in one burst (`rateFlush.test.ts`'s frame): this server runs no sweep (`main.ts`'s
    // `resetRates`), so nothing is banked and 400 command frames -- under 7 s of a page's 60 Hz ticks -- pass the 120
    // a window and 200 strikes: `strike` closes 4005.
    const code = closed(s.victim);
    const frame = encodeCommands({ viewTick: 0, commands: [] });
    for (let i = 0; i < 400; i++) s.victim.ws.send(frame);
    expect(await code).toBe(4005);
    await heardClose(s);
  },
  b: async (s) => {
    // A reader whose sends back up past the bound (`sendBounded`, an unpublished note): the server-side socket's
    // unsent bytes read as past `limits.sendBacklog`, so the room's next send to it closes it 1008.
    const sessions = (s.server as unknown as { sessions: Set<ServerSession> }).sessions;
    const mine = [...sessions].find((x) => x.room === s.room && x.id === s.first)!;
    expect(mine, 'the account\'s server-side session').toBeDefined();
    const code = closed(s.victim);
    Object.defineProperty(mine.socket, 'bufferedAmount', { configurable: true, get: () => Number.MAX_SAFE_INTEGER });
    expect(await code).toBe(1008);
    await heardClose(s);
  },
  c: async (s) => {
    // What the page sends on a pagehide (viewer `netPage.ts` `onPageHideBye` -> `NetClient.sayBye`: `{ type: 'bye' }`,
    // then `onPageHide` -> `NetClient.close`: 1000 'left'); the same page's hello comes a second later.
    const code = closed(s.victim);
    s.victim.ws.send(JSON.stringify({ type: 'bye' }));
    s.victim.ws.close(1000, 'left');
    expect(await code).toBe(1000);
    await heardClose(s);
  },
};

type ScoreEvent = Extract<ServerEvent, { type: 'score' }>;
/** The scoreboard row for `id` in the last `score` a page was told (from its event `from` on) that carries one (what its board draws). */
const boardRow = (p: Peer, id: number, from = 0): ScoreEvent['rows'][number] | undefined =>
  p.events.slice(from).reverse().find((e): e is ScoreEvent => e.type === 'score' && e.rows.some((r) => r.id === id))?.rows.find((r) => r.id === id);

/** A row laid on the account's seat before its drop (by hand, the room's own fields): 2 kills, 20 points. */
const LAID_ROW = { kills: 2, score: 20 } as const;

/**
 * Step 1 (R377): TODAY's return on one of the red paths -- the row laid, the old socket closed by its path, the same
 * page's hello a second later (a respawn page then says `loaded`, its late seat's load), and everything the page and
 * the room read for the returning seat, gathered at the return and again once the 20 s window has run out.
 *
 * Step 2 (the fix) changed (a) and (b): a first rate close in the round (RATE_CLOSE_PARKS_ONCE_A_ROUND_ADAPTATION) and a
 * send-backlog close (SEND_BACKLOG_CLOSE_PARKS_ADAPTATION) park the seat, so the return is the body handed back -- the
 * same row (the laid kills and score kept), alive, no death, no ghost line, no load death. (c), the page's `bye`, still
 * departs at once: every pagehide says it (R383 reverted the persisted pagehide's drop; its page side is LATER 1964).
 */
async function today(rules: RoomRules, path: 'a' | 'b' | 'c'): Promise<void> {
  const handedBack = path !== 'c';
  const s = await scene(rules);
  try {
    Object.assign(s.room.player(s.first)!, LAID_ROW);
    (s.room as unknown as { scoreDirty: boolean }).scoreDirty = true;   // the laid row on the pages' boards too
    await CLOSES[path](s);
    if (handedBack) {
      // the fix: the old seat PARKED (no `bye`), it did not leave
      expect(s.log.some((e) => e.msg === 'parked' && e.id === s.first), 'today (fixed): parked').toBe(true);
      expect(s.log.some((e) => e.msg === 'left' && e.id === s.first), 'today (fixed): not departed').toBe(false);
    } else {
      // the old seat LEFT at once (the page's `bye`), it was not parked
      expect(s.log.find((e) => e.msg === 'left' && e.id === s.first)?.bye, 'today: the close departed the seat (bye)').toBe(true);
      expect(s.log.some((e) => e.msg === 'parked' && e.id === s.first), 'today: not parked').toBe(false);
    }
    await wait(1000);
    const back = await open(s.port);
    const guest = s.guests[0]!, mark = guest.events.length;          // a guest's board from the return on (not the old seat's rows)
    back.ws.send(rules === 'respawn' ? gameHello() : ticketed('acct'));
    await until(() => welcome(back) !== undefined);
    const w = welcome(back)!;
    if (rules === 'respawn') back.ws.send(JSON.stringify({ type: 'loaded' }));   // the page's load: the late seat's entry
    expect(w.id, 'today: the same id (a hand-back keeps it; a new seat takes the freed one, the lowest)').toBe(s.first);
    expect(w.role).toBe('player');
    const p = s.room.player(w.id)!;
    if (handedBack) {
      // the fix: the body handed back -- `resumed`, no ghost line, no load death
      expect(w.resumed, 'today (fixed): handed back').toBe(true);
      expect(w.ghost, 'today (fixed): no ghost line').toBe(false);
    } else {
      // the welcome: a NEW seat (no `resumed`)
      expect(w.resumed, 'today: not handed back').toBeUndefined();
    }
    if (handedBack) {
      await wait(300);
      expect(back.events.some((e) => e.type === 'deadAtLoad'), 'today (fixed): no load death told').toBe(false);
    } else if (rules === 'classic') {
      // classic: a GHOST until the next round -- the page shows RECONNECT_GHOST_LINE_ADAPTATION; no body, no death screen
      expect(w.ghost, 'today (classic): the welcome seats a ghost -- "RECONNECTED -- OUT UNTIL THE NEXT ROUND"').toBe(true);
      expect(back.events.some((e) => e.type === 'deadAtLoad'), 'today (classic): no load death told').toBe(false);
    } else {
      // respawn: no ghost line, but the late seat ENTERS DEAD at its load -- the page is told `deadAtLoad` and draws its
      // dead view (netPage: health 0, `died`, the respawn wait) though no death is counted
      expect(w.ghost, 'today (respawn): no ghost line').toBe(false);
      await until(() => back.events.some((e) => e.type === 'deadAtLoad' && e.id === w.id));
      expect((p as unknown as { deadAtLoad?: boolean }).deadAtLoad, 'today (respawn): dead at load (LATE_SEAT_ACTOR_READING)').toBe(true);
    }
    // a guest's board: from the return on for a new seat (not the old seat's rows); a hand-back's row is the old seat's own
    const from = handedBack ? 0 : mark;
    await until(() => (handedBack || boardRow(back, w.id) !== undefined) && boardRow(guest, w.id, from) !== undefined);
    // a new seat: a fresh row, no body (a depart keeps no row); a hand-back: the laid row, the body alive
    const row = handedBack ? { kills: LAID_ROW.kills, deaths: 0, score: LAID_ROW.score } : { kills: 0, deaths: 0, score: 0 };
    const judge = (when: string): void => {
      expect(p.alive, `today: the returning seat's body alive ${when}`).toBe(handedBack);
      // the room's record: no death counted on any path
      expect({ kills: p.kills, deaths: p.deaths, score: p.score, roundDeaths: (p as unknown as { roundDeaths?: number }).roundDeaths }, `today: the room's row ${when}`).toEqual({ ...row, roundDeaths: 0 });
      // what the page's board draws for it (its own copy, when it has one, and a guest's)
      for (const [peer, at] of [[back, 0], [guest, from]] as const) {
        const drawn = boardRow(peer, w.id, at);
        if (!drawn && peer === back && handedBack) continue;           // no score since the hand-back: its board draws the last one it had
        expect({ kills: drawn!.kills, deaths: drawn!.deaths, score: drawn!.score, alive: drawn!.alive }, `today: the board's row ${when}`).toEqual({ ...row, alive: handedBack });
      }
      // no kill line names it and no kill is credited (a depart credits none; `takeAway` is a park's alone)
      expect(killsOf(s, [w.id]), `today: no kill line naming the seat ${when}`).toEqual([]);
      expect(s.room.player(s.foe)!.kills, `today: no kill credited to the enemy ${when}`).toBe(s.foeKills);
    };
    judge('at the return');
    s.clock.skew += PAST_WINDOW_MS;                                 // the 20 s window (and the credit's) run out
    await wait(500);
    judge('after the 20 s window');
    back.ws.close();
    await closed(back);
  } finally { await end(s); }
}

async function end(s: Scene): Promise<void> {
  for (const g of s.guests) g.ws.close();
  await Promise.all(s.guests.map(closed));
  await s.server.stop();
}

describe('RECONNECT-SHORT-DROP (R373): a ~1 s drop inside the grace gets the living body back and no death, whatever ended the old socket', () => {
  beforeAll(() => {
    vi.spyOn(parse, 'parse').mockImplementation(() => Promise.resolve({ map: flatSimMap(), skeleton: { seal: [], terrorist: [] }, kits: null }));
  });
  afterAll(() => { vi.restoreAllMocks(); });

  it('the windows are the ones the intent names: the body 20 s, the kill credit 20 s', () => {
    expect(RECONNECT_ALIVE_WINDOW_MS_ADAPTATION).toBe(20_000);
    expect(RECENT_HIT_DEATH_MS_ADAPTATION).toBe(20_000);
  });

  it('(a) the server\'s rate close 4005 after a stall\'s backlog lands in one window, back 1 s later: body back alive, no death', async () => {
    const s = await scene();
    try {
      await CLOSES.a(s);
      await returnAndJudge(s);
    } finally { await end(s); }
  }, 120_000);

  it('(b) the server\'s send-backlog close (1008), back 1 s later: body back alive, no death', async () => {
    const s = await scene();
    try {
      await CLOSES.b(s);
      await returnAndJudge(s);
    } finally { await end(s); }
  }, 120_000);

  it('not built (LATER 1964): (c) a pagehide (persisted or not) says bye, back 1 s later: an at-once leave, the return a new seat', async () => {
    const s = await scene();
    try {
      // R383: the page's persisted pagehide is not built -- every pagehide but a kept seat's reload says `bye` (viewer
      // `netPage.ts` `onPageHideBye`), so the room hears a leave, not a drop, and the return is a new seat (classic: a
      // ghost until the next round). This asserts today's behaviour; the page's resume, built whole, is LATER 1964.
      await CLOSES.c(s);
      expect(s.log.find((e) => e.msg === 'left' && e.id === s.first)?.bye, 'an at-once leave (bye)').toBe(true);
      expect(s.log.some((e) => e.msg === 'parked' && e.id === s.first), 'not parked').toBe(false);
      await wait(1000);
      const back = await open(s.port);
      back.ws.send(ticketed('acct'));
      await until(() => welcome(back) !== undefined);
      const w = welcome(back)!;
      expect(w.resumed, 'a new seat, not handed back').toBeUndefined();
      expect(w.role === 'player' && w.ghost === true, 'a ghost: "RECONNECTED -- OUT UNTIL THE NEXT ROUND"').toBe(true);
      back.ws.close();
      await closed(back);
    } finally { await end(s); }
  }, 120_000);

  it('(a) a SECOND rate close in the same round, back 1 s later: still a leave -- a new seat, a ghost (RATE_CLOSE_PARKS_ONCE_A_ROUND_ADAPTATION)', async () => {
    const s = await scene();
    try {
      await CLOSES.a(s);                                            // the first: parked
      expect(s.log.some((e) => e.msg === 'parked' && e.id === s.first)).toBe(true);
      await wait(1000);
      const back = await open(s.port);
      back.ws.send(ticketed('acct'));
      await until(() => welcome(back) !== undefined);
      expectHandedBack(s, back);
      // the second, in the same round, from the handed-back connection
      const from = s.log.length;
      const code = closed(back);
      const frame = encodeCommands({ viewTick: 0, commands: [] });
      for (let i = 0; i < 400; i++) back.ws.send(frame);
      expect(await code).toBe(4005);
      await until(() => s.log.slice(from).some((e) => (e.msg === 'parked' || e.msg === 'left') && e.id === s.first));
      expect(s.log.slice(from).find((e) => e.msg === 'left' && e.id === s.first)?.bye, 'the second departs (bye)').toBe(true);
      expect(s.log.slice(from).some((e) => e.msg === 'parked'), 'not parked').toBe(false);
      await wait(1000);
      const again = await open(s.port);
      again.ws.send(ticketed('acct'));
      await until(() => welcome(again) !== undefined);
      const w = welcome(again)!;
      expect(w.resumed, 'not handed back').toBeUndefined();
      expect(w.role === 'player' && w.ghost === true, 'a ghost: "RECONNECTED -- OUT UNTIL THE NEXT ROUND"').toBe(true);
      again.ws.close();
      await closed(again);
    } finally { await end(s); }
  }, 120_000);

  it('(d) a re-tokened re-hello (a new ticket of the same account) after a drop, 1 s later: body back alive, no death', async () => {
    const s = await scene();
    try {
      // The old socket given up with no `bye` (as a silent link's), then the page's hello on its re-token's ticket: the
      // same account (`accountId`) and the bridge's same hold token for it, as `mapSeat` answers a second ticket of an
      // account whose seat is held.
      const code = closed(s.victim);
      s.victim.ws.close(1000, 'link silent');
      expect(await code).toBe(1000);
      await heardClose(s);
      await returnAndJudge(s, 'acct-retokened');
      expect(s.tickets).toEqual(['acct', 'acct-retokened']);
    } finally { await end(s); }
  }, 120_000);

  it('(e) the old socket still open (a takeover by the same page), 1 s later: body back alive, no death', async () => {
    const s = await scene();
    try {
      const code = closed(s.victim);
      await returnAndJudge(s);
      expect(await code).toBe(4006);                               // the old connection released (`SESSION_REPLACED_CLOSE`)
    } finally { await end(s); }
  }, 120_000);

  it('(f) the page\'s 4 s link-silence drop (a close with no bye), back 1 s later: body back alive, no death', async () => {
    const s = await scene();
    try {
      // viewer `netPage.ts` `linkWatch` -> `NetClient.drop`: 1000 'link silent', no `bye` (LINK_SILENCE_MS_ADAPTATION).
      const code = closed(s.victim);
      s.victim.ws.close(1000, 'link silent');
      expect(await code).toBe(1000);
      await heardClose(s);
      expect(s.log.some((e) => e.msg === 'parked' && e.id === s.first)).toBe(true);
      await returnAndJudge(s);
    } finally { await end(s); }
  }, 120_000);

  it('(2) a seat back inside the window is credited no death by RECENT_HIT_DEATH, even hit again while it was away', async () => {
    const s = await scene();
    try {
      const code = closed(s.victim);
      s.victim.ws.close(1000, 'link silent');
      expect(await code).toBe(1000);
      await heardClose(s);
      hit(s.room, s.foe, s.first, 10);                             // the held body hit again during its hold
      await returnAndJudge(s);
    } finally { await end(s); }
  }, 120_000);

  it('(2) today\'s credit: a body that does not come back is credited to the hitter at the 20 s window\'s end', async () => {
    const s = await scene();
    try {
      const code = closed(s.victim);
      s.victim.ws.close(1000, 'link silent');
      expect(await code).toBe(1000);
      await until(() => s.log.some((e) => e.msg === 'parked' && e.id === s.first));
      await wait(500);
      expect(killsOf(s, [s.first]), 'no credit while the body is held').toEqual([]);
      expect(s.room.player(s.first)!.alive).toBe(true);
      s.clock.skew += PAST_WINDOW_MS;                               // the body's window ends: `takeAway`
      await until(() => killsOf(s, [s.first]).length > 0, 5000);
      // every guest hears the one kill line: the killer is the foe in each, and the credit is counted ONCE (the room's kills, below)
      expect([...new Set(killsOf(s, [s.first]).map((k) => k.killer))]).toEqual([s.foe]);
      expect(s.room.player(s.foe)!.kills).toBe(s.foeKills + 1);
      expect(s.room.player(s.first)!.deaths).toBe(1);
    } finally { await end(s); }
  }, 120_000);

  it('(2) today\'s credit: a close whose last frame is already past the window is credited at once', async () => {
    const s = await scene();
    try {
      s.clock.skew += PAST_WINDOW_MS;                               // its last frame (the ping, after the hit) now stale
      await wait(300);
      expect(killsOf(s, [s.first]), 'no credit while it is connected').toEqual([]);
      const code = closed(s.victim);
      s.victim.ws.close(1000, 'link silent');
      expect(await code).toBe(1000);
      await until(() => s.log.some((e) => e.msg === 'parked' && e.id === s.first));
      await until(() => killsOf(s, [s.first]).length > 0, 2000);  // `park`: no body held, `takeAway` at once
      // every guest hears the one kill line: the killer is the foe in each, and the credit is counted ONCE (the room's kills, below)
      expect([...new Set(killsOf(s, [s.first]).map((k) => k.killer))]).toEqual([s.foe]);
      expect(s.room.player(s.foe)!.kills).toBe(s.foeKills + 1);
    } finally { await end(s); }
  }, 120_000);
});

/**
 * Step 1 (R377: one more test first -- the death the player reported is not reproduced): what the returning seat reads
 * TODAY on each red path, in a classic room and in a respawn room (a late seat, LATE_SEAT_ACTOR_READING) -- the room's
 * record, the board's row the pages draw, a kill line, and what the page is told. FACTS of today's behaviour, each
 * named 'today: ...'; they pass today.
 */
describe('RECONNECT-SHORT-DROP step 1 (R377): what a returning seat reads today on the three red paths', () => {
  beforeAll(() => {
    vi.spyOn(parse, 'parse').mockImplementation(() => Promise.resolve({ map: flatSimMap(), skeleton: { seal: [], terrorist: [] }, kits: null }));
  });
  afterAll(() => { vi.restoreAllMocks(); });

  for (const rules of ['classic', 'respawn'] as const) {
    it(`today: (a) ${rules} -- after a first rate close 4005 the return is the body handed back with its row: no death, no kill line (fixed)`, () => today(rules, 'a'), 120_000);
    it(`today: (b) ${rules} -- after a send-backlog close 1008 the return is the body handed back with its row: no death, no kill line (fixed)`, () => today(rules, 'b'), 120_000);
    it(`today: (c) ${rules} -- after a pagehide bye the return is a new seat with a fresh row: no death counted, no kill line`, () => today(rules, 'c'), 120_000);
  }
});
