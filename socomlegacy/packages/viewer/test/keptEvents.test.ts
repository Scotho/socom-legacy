// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GameSocketHost, LOBBY_HOST_EVENTS_ADAPTATION, LOBBY_HOST_TRIM_BATCH, LOBBY_KEEP_READOUT, type GameLobbyHandOff } from '../src/gameLobbyHost';
import { LobbyMatch } from '../src/lobbyMatch';
import { pinnedMatchSocket } from '../src/connectHost';
import { NetClient, type WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import {
  asKept, enterKeptReplay, heardTickOf, isKeptEvent, JOINER_KEPT_PRESENTATION_READING, KEPT_PRESENTATION_EVENTS, keptLaunchStart, leaveKeptReplay, markKeptEvent,
  markKeptPassed, noteHeard, replayingKept, replayKeptEvents,
} from '../src/net/keptEvents';
import type { ServerEvent } from '../src/net/protocol';

/**
 * `../src/net/keptEvents` (R2749, the adoption is the welcome; the coordinator's word on its limit of the fold): the doors'
 * signal (`replayingKept`, `isKeptEvent`, `asKept`) and the receipt stamp every event a connection hears carries
 * (`noteHeard`, its one line in `NetClient.event`; `heardTickOf`). Kept events must stay the same objects through every
 * keeper (GameSocketHost's pre-launch hand, LobbyMatch's keep during the load, the mount's pending) or the stamp is lost.
 */

const W = (tick: number): ServerEvent => ({
  type: 'welcome', id: 1, version: 9, map: 'MP2', tick, role: 'player', team: 'seal', queue: 0, name: 'socomc',
  players: [], rules: 'classic', round: 1, rounds: 11, ghost: false,
}) as unknown as ServerEvent;
const START = { type: 'roundStart', round: 1, seconds: 300, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: 1, startTick: 15 } as ServerEvent;
const snapshot = (tick: number): Uint8Array => encodeSnapshot({ tick, own: null, bodies: [] });
/** The walk a client drives (as `adoptionIsWelcome.test.ts`'s): every call it makes at its construction and a welcome answered. */
const WALK = {
  setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setTrigger: () => undefined, setDeathPose: () => undefined,
  setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk', setFlinchPose: () => undefined, feet: () => [0, 0, 0],
};

describe('the doors\' signal', () => {
  it('the reading is silent; the signal holds inside a replay and nowhere else, never left open by a throw', () => {
    expect(JOINER_KEPT_PRESENTATION_READING).toBe('silent');
    expect(replayingKept()).toBe(false);
    const seen: boolean[] = [];
    const evs = [{ type: 'a' }, { type: 'b' }];
    replayKeptEvents(evs, (ev) => { seen.push(replayingKept() && isKeptEvent(ev)); });
    expect(seen).toEqual([true, true]);
    expect(replayingKept()).toBe(false);
    expect(() => replayKeptEvents([{ type: 'c' }], () => { throw new Error('x'); })).toThrow('x');
    expect(replayingKept()).toBe(false);
    enterKeptReplay(); leaveKeptReplay(); leaveKeptReplay();   // an extra leave never goes below none
    expect(replayingKept()).toBe(false);
  });

  it('L7: the presentation-only events, ONE exported list for every door and the lobby\'s keep', () => {
    expect([...KEPT_PRESENTATION_EVENTS].sort()).toEqual(['blast', 'chat', 'communication', 'flinch', 'hurtVoice', 'impact', 'motion', 'reloadSound', 'sceneRound', 'shot', 'taunt']);
  });

  it('asKept: a follower handling a kept event later (outside the door\'s replay) is inside the replay for it; a live one is not', () => {
    const kept = { type: 'k' }, live = { type: 'l' };
    markKeptEvent(kept);
    expect(asKept(kept, () => replayingKept())).toBe(true);
    expect(asKept(live, () => replayingKept())).toBe(false);
    expect(replayingKept()).toBe(false);
  });
});

describe('the receipt stamp (noteHeard / heardTickOf)', () => {
  it('a welcome its own tick; an event before any snapshot the welcome\'s; after a snapshot the newest snapshot\'s', () => {
    const w = W(500), a = { type: 'joined' }, b = { type: 'kill' };
    noteHeard(w, null);
    noteHeard(a, null);
    noteHeard(b, 640);
    expect(heardTickOf(w)).toBe(500);
    expect(heardTickOf(a)).toBe(500);
    expect(heardTickOf(b)).toBe(640);
    expect(heardTickOf({ type: 'never heard' })).toBeNull();
  });

  it('through a real NetClient: each event its listeners get answers the tick of the newest snapshot heard before it', () => {
    let sock: WebSocketLike | null = null;
    const client = new NetClient({ url: 'ws://test/ws', map: 'MP2', name: 'socomc', socket: () => (sock = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike) } as never, WALK as never);
    const got: ServerEvent[] = [];
    client.on((ev) => got.push(ev));
    sock!.onopen?.({} as Event);
    sock!.onmessage?.({ data: JSON.stringify(W(700)) } as MessageEvent);
    sock!.onmessage?.({ data: snapshot(702) } as unknown as MessageEvent);
    sock!.onmessage?.({ data: JSON.stringify(START) } as MessageEvent);
    sock!.onmessage?.({ data: snapshot(704) } as unknown as MessageEvent);
    sock!.onmessage?.({ data: JSON.stringify({ type: 'joined', id: 4, name: 'lima', team: 'seal' }) } as MessageEvent);
    expect(got.map((e) => [e.type, heardTickOf(e)])).toEqual([['welcome', 700], ['roundStart', 702], ['joined', 704]]);
  });
});

describe('every keeper keeps the events BY REFERENCE, so each still answers its stamp', () => {
  type Sock = WebSocketLike & { sent: string[] };
  const PINNED = pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false);
  function lobby() {
    const socks: Sock[] = [];
    const hands: GameLobbyHandOff[] = [];
    const host = new GameSocketHost({
      pinned: PINNED, ticket: () => 'tkt', holds: () => {}, matchStart: (h) => { hands.push(h); },
      socket: () => { const sent: string[] = []; const s = { binaryType: '', readyState: 1, sent, send: (d: string) => { sent.push(d); }, close: () => {} } as unknown as Sock; socks.push(s); return s; },
    });
    host.attach({ welcomed: () => {}, gameLobby: () => {}, roundStart: () => {}, seatEnded: () => {}, dropped: () => {} });
    host.open(7);
    socks[0]!.onopen?.({});
    const say = (ev: ServerEvent): void => { socks[0]!.onmessage?.({ data: JSON.stringify(ev) }); };
    const snap = (tick: number): void => { socks[0]!.onmessage?.({ data: snapshot(tick) } as never); };
    return { host, hands, say, snap };
  }

  it('GameSocketHost\'s pre-launch hand: the round start it hands on is the event the connection heard, stamped', () => {
    const l = lobby();
    l.say(W(100));
    l.snap(120);
    l.say(START);
    l.host.handOff({ mediusWorldId: 7, gameName: 'g$~Alpha', mission: 'mp2', lateJoiner: true });
    const h = l.hands[0]!;
    expect(heardTickOf(h.welcome!)).toBe(100);
    expect(heardTickOf(h.roundStart!)).toBe(120);
  });

  it('LobbyMatch\'s keep during the load: each event it hands the mount is the one heard, stamped (a kept score is re-dated by `lessWait`: a copy, named)', async () => {
    const l = lobby();
    l.say(W(100));
    l.host.handOff({ mediusWorldId: 7, gameName: 'g$~Alpha', mission: 'mp2', lateJoiner: false });
    let t = 0;
    let loaded: () => void = () => {};
    const started: (readonly ServerEvent[])[] = [];
    const match = new LobbyMatch({
      now: () => t, screen: { show: () => {}, hide: () => {} }, load: () => new Promise<void>((res) => { loaded = res; }),
      start: (s) => { started.push(s.events); return { release: () => null, close: () => {} }; }, back: () => {}, holds: () => {},
    });
    match.start(l.hands[0]!);
    l.snap(300);
    l.say(START);
    l.say({ type: 'joined', id: 4, name: 'lima', team: 'seal' } as ServerEvent);
    loaded();
    await Promise.resolve(); await Promise.resolve();
    for (let i = 0; i < 20; i++) { t += 100; match.frame(); }
    expect(started).toHaveLength(1);
    const kept = started[0]!.filter((e) => e.type === 'roundStart' || e.type === 'joined');
    expect(kept.map((e) => [e.type, heardTickOf(e)])).toEqual([['roundStart', 300], ['joined', 300]]);
  });

  /**
   * F3 (b) (the review of 150cf52954): the lobby's connection hears the room from its welcome to the launch (the player in the
   * game's lobby, choosing a kit before READY), and the room never welcomes that connection again (one hello per connection,
   * `match/src/server.ts`; the one welcome site, `room.ts` `hello`; `lateLoad` and `loaded` send no state). So the fold must
   * run from the welcome through that period: every event heard then, kept by the lobby's host BY REFERENCE (stamped as
   * heard), handed on in the room's order -- around the round start it hands (one heard before it, before it) -- ahead of the
   * load's own. The hand's own items (the round start, the own spawn, the score, the kits held) keep their own rules.
   */
  async function launched(say: (l: ReturnType<typeof lobby>) => void) {
    const l = lobby();
    say(l);
    l.host.handOff({ mediusWorldId: 7, gameName: 'g$~Alpha', mission: 'mp2', lateJoiner: true });
    let t = 0;
    let loaded: () => void = () => {};
    const started: (readonly ServerEvent[])[] = [];
    const match = new LobbyMatch({
      now: () => t, screen: { show: () => {}, hide: () => {} }, load: () => new Promise<void>((res) => { loaded = res; }),
      start: (s) => { started.push(s.events); return { release: () => null, close: () => {} }; }, back: () => {}, holds: () => {},
    });
    match.start(l.hands[0]!);
    l.snap(900);
    l.say({ type: 'joined', id: 4, name: 'lima', team: 'seal' } as ServerEvent);
    loaded();
    await Promise.resolve(); await Promise.resolve();
    for (let i = 0; i < 20; i++) { t += 100; match.frame(); }
    expect(started).toHaveLength(1);
    return started[0]!;
  }
  /** A welcome into a round under way (`phase` 'play'): a late seat's match starts once its assets are in (`roundUnderWay`). */
  const WP = (tick: number): ServerEvent => ({ ...(W(tick) as object), phase: 'play' }) as ServerEvent;
  const PLANT = { type: 'bomb', state: 3, pos: [0, 0, 0], carrier: null, planter: 4, plantingTeam: 'seal', defuser: null, detonateTick: 2000, pickupAfterTick: 0 } as unknown as ServerEvent;
  const TAKE = { type: 'turret', id: 0, occupant: 3, ammo: 750 } as unknown as ServerEvent;
  const SMOKE = { type: 'grenade', kind: 'AN-M8', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid: 81, age: 0 } as unknown as ServerEvent;
  const BURST = { type: 'projectile', pid: 81, frame: 90, pos: [120, 50, 0], velocity: [0, 0, 0], state: 'detonated' } as unknown as ServerEvent;
  const KILL = { type: 'kill', victim: 3, killer: 4, how: 'shot', clip: 'death_front', cause: 1 } as unknown as ServerEvent;

  it('F3 (b): a plant, a turret taken, a smoke and its burst, a kill heard in the game\'s lobby reach the match after the welcome, stamped, before the load\'s own', async () => {
    const evs = await launched((l) => { l.say(WP(100)); l.snap(160); for (const e of [PLANT, TAKE, SMOKE]) l.say(e); l.snap(340); for (const e of [BURST, KILL]) l.say(e); });
    expect(evs.map((e) => e.type)).toEqual(['welcome', 'bomb', 'turret', 'grenade', 'projectile', 'kill', 'joined']);
    expect(evs.slice(1, 6).map((e) => heardTickOf(e))).toEqual([160, 160, 160, 340, 340]);
  });

  it('F3 (b): one heard before the round start the hand carries is replayed before it, one after it after; the lobby\'s own (its view, a chat line) and the presentation-only (a shot) are not kept', async () => {
    const OVER = { type: 'roundOver', round: 1, winner: 'seal', reason: 'elimination', screens: [], matchOver: false, wins: { seal: 1, terrorist: 0 } } as unknown as ServerEvent;
    const evs = await launched((l) => {
      l.say(W(100)); l.snap(160); l.say(PLANT);
      l.say({ type: 'gameLobby', seats: [], launched: true } as unknown as ServerEvent);
      l.say({ type: 'shot', id: 4, from: [0, 0, 0], to: [1, 0, 0], weapon: 1 } as unknown as ServerEvent);
      l.say(OVER); l.snap(400); l.say({ ...START, round: 2 } as ServerEvent);
      l.say({ type: 'chat', id: 4, text: 'hi' } as unknown as ServerEvent);
      l.say(KILL);
    });
    expect(evs.map((e) => e.type)).toEqual(['welcome', 'bomb', 'roundOver', 'roundStart', 'kill', 'joined']);
  });

  /**
   * F3 (b)'s bound (the coordinator's word): the keep holds a long stay in a busy game's lobby (LOBBY_HOST_EVENTS_ADAPTATION);
   * past it what is SUPERSEDED goes first (a throw's earlier position reports, once a later report or its burst is kept),
   * never a plant, a kill, a turret change or an action; with nothing superseded left the OLDEST goes and the overflow is
   * counted where the playtest instruments read it (`GameSocketHost.keepStats`, LOBBY_KEEP_READOUT).
   */
  it('M4 (the third read of 5fd582fc6d): the room\'s return to its lobby (its view not launched) starts the keep afresh -- the next match is handed nothing of the last, and the returned room\'s welcome', () => {
    const l = lobby();
    l.say(WP(100)); l.snap(160);
    l.say({ type: 'gameLobby', seats: [], launched: true } as unknown as ServerEvent);
    for (const e of [PLANT, TAKE, KILL]) l.say(e);
    l.say({ type: 'gameLobby', seats: [], launched: false } as unknown as ServerEvent);      // the room back in its lobby
    expect(l.host.keepStats().kept).toBe(0);
    l.say({ type: 'spawn', id: 4, at: [0, 0, 0], yaw: 0, after: 0, kit: [1, 2, 3, 4, 5], char: 0 } as unknown as ServerEvent);   // its start slot
    l.say({ type: 'gameLobby', seats: [], launched: true } as unknown as ServerEvent);       // the next match's launch
    l.host.handOff({ mediusWorldId: 7, gameName: 'g$~Alpha', mission: 'mp2', lateJoiner: false });
    const h = l.hands[0]!;
    expect([...(h.heard?.before ?? []), ...(h.heard?.after ?? [])].map((e) => e.type)).toEqual(['spawn']);
    expect(h.welcome).toMatchObject({ phase: 'waiting', ghost: false });
    expect(h.welcome?.join).toMatchObject({ projectiles: [], corpses: [], ghosts: [], drops: [] });   // N1: the returned room's, empty
  });

  it('M5 (the third read of 5fd582fc6d): past the bound a live throw\'s only position report and a burst report are never dropped; the trim frees a batch', async () => {
    const proj = (o: Record<string, unknown>): ServerEvent => ({ type: 'projectile', ...o }) as unknown as ServerEvent;
    const evs = await launched((l) => {
      l.say(WP(100)); l.snap(160);
      l.say({ ...SMOKE, pid: 90 } as ServerEvent);
      l.say(proj({ pid: 90, frame: 10, pos: [5, 50, 0], velocity: [3, 0, 0] }));          // its only position report
      l.say(proj({ pid: 90, frame: 20, velocity: [0, 0, 0] }));                           // its come-to-rest: the velocity alone
      l.say({ ...SMOKE, pid: 91 } as ServerEvent);
      l.say(proj({ pid: 91, frame: 90, pos: [9, 50, 0], velocity: [0, 0, 0], state: 'detonated' }));   // a burst, among the oldest
      for (let i = 0; i < LOBBY_HOST_EVENTS_ADAPTATION; i++) l.say({ type: 'doorUse', door: i % 7, open: i % 2 === 0, by: 4 } as unknown as ServerEvent);
      l.say(KILL);
    });
    const reports = evs.filter((e) => e.type === 'projectile') as unknown as { pid: number; pos?: unknown; state?: string }[];
    expect(reports.filter((r) => r.pid === 90).map((r) => r.pos !== undefined)).toEqual([true, false]);   // both of the live throw's
    expect(reports.filter((r) => r.pid === 91 && r.state === 'detonated')).toHaveLength(1);
    const readout = (globalThis as Record<string, unknown>)[LOBBY_KEEP_READOUT] as { kept: number; dropped: number };
    expect(readout.dropped).toBeGreaterThan(0);
    expect(readout.kept).toBeLessThanOrEqual(LOBBY_HOST_EVENTS_ADAPTATION - LOBBY_HOST_TRIM_BATCH + 8);   // one trim freed a batch
    expect(evs.at(-2)?.type).toBe('kill');                                   // the newest kept, before the load's own
  });

  it('N2 (the fourth read of bbc1a44985): past the bound a throw\'s own launch is kept while any report of it is -- a live one\'s and a burst smoke\'s', async () => {
    const proj = (o: Record<string, unknown>): ServerEvent => ({ type: 'projectile', ...o }) as unknown as ServerEvent;
    const evs = await launched((l) => {
      l.say(WP(100)); l.snap(160);
      l.say({ ...SMOKE, pid: 92 } as ServerEvent);                                         // live at the launch: flying
      l.say(proj({ pid: 92, frame: 40, pos: [5, 55, 0], velocity: [3, -1, 0] }));
      l.say({ ...SMOKE, pid: 93 } as ServerEvent);                                         // burst, its cloud still pouring
      l.say(proj({ pid: 93, frame: 90, pos: [9, 50, 0], velocity: [0, 0, 0], state: 'detonated' }));
      for (let i = 0; i < LOBBY_HOST_EVENTS_ADAPTATION + 200; i++) l.say({ type: 'doorUse', door: i % 7, open: i % 2 === 0, by: 4 } as unknown as ServerEvent);
    });
    const launches = evs.filter((e) => e.type === 'grenade') as unknown as { pid: number }[];
    expect(launches.map((e) => e.pid).sort()).toEqual([92, 93]);
    expect(((globalThis as Record<string, unknown>)[LOBBY_KEEP_READOUT] as { dropped: number }).dropped).toBeGreaterThan(0);
  });

  it('F3 (b): past the bound the superseded position reports go first -- the burst and every plant, kill and turret stay, no overflow counted', async () => {
    const reports = LOBBY_HOST_EVENTS_ADAPTATION + 200;
    const host: { l?: ReturnType<typeof lobby> } = {};
    const evs = await launched((l) => {
      host.l = l;
      l.say(WP(100)); l.snap(160); l.say(PLANT); l.say(SMOKE);
      for (let f = 1; f <= reports; f++) l.say({ type: 'projectile', pid: 81, frame: f, pos: [f, 50, 0], velocity: [1, 0, 0] } as unknown as ServerEvent);
      l.say(TAKE); l.say(BURST); l.say(KILL);
    });
    const types = evs.map((e) => e.type);
    expect(types.filter((t) => t === 'bomb' || t === 'turret' || t === 'kill' || t === 'grenade')).toEqual(['bomb', 'grenade', 'turret', 'kill']);
    expect(evs.some((e) => e.type === 'projectile' && (e as { state?: string }).state === 'detonated')).toBe(true);
    expect(types.length).toBeLessThanOrEqual(LOBBY_HOST_EVENTS_ADAPTATION + 2);
    expect(host.l!.host.keepStats()).toMatchObject({ dropped: 0 });
    expect(host.l!.host.keepStats().superseded).toBeGreaterThan(0);
  });

  it('F3 (b): a forced overflow (nothing superseded) drops the OLDEST and counts it -- seen by the instruments; the newest plant and kill are kept', async () => {
    const host: { l?: ReturnType<typeof lobby> } = {};
    const n = LOBBY_HOST_EVENTS_ADAPTATION + 50;
    const evs = await launched((l) => {
      host.l = l;
      l.say(WP(100)); l.snap(160); l.say(PLANT);
      for (let i = 0; i < n; i++) l.say({ type: 'doorUse', door: i % 7, open: i % 2 === 0, by: 4 } as unknown as ServerEvent);
      l.say({ ...PLANT, state: 4, defuser: 2 } as ServerEvent); l.say(KILL);
    });
    const stats = host.l!.host.keepStats();
    expect(stats.dropped).toBeGreaterThan(0);
    expect((globalThis as Record<string, unknown>)[LOBBY_KEEP_READOUT]).toMatchObject({ dropped: stats.dropped });
    const tail = evs.filter((e) => e.type === 'bomb' || e.type === 'kill');
    expect(tail.map((e) => e.type)).toEqual(['bomb', 'kill']);              // the oldest (the first plant) dropped, the newest kept
    expect((tail[0] as { state: number }).state).toBe(4);
  });
});

describe('LAUNCH_KEPT_START_READING: whose kept round start is the seat\'s own launch -- each condition by itself', () => {
  const SPAWN = { type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0 } as unknown as ServerEvent;
  const start = (over: Record<string, unknown> = {}): ServerEvent => ({ ...START, ...over }) as unknown as ServerEvent;   // startTick 15
  /** The answer for the last of `events`, seat 1, adopted at `at`. */
  const age = (events: ServerEvent[], at: number | null = 45, self: number | null = 1): number | null => {
    const own = keptLaunchStart();
    return events.map((e) => own(e, self, at)).at(-1)!;
  };
  it('spawned, then round 1\'s start: the ticks from it to the adoption, never below 0', () => {
    expect(age([W(0), SPAWN, start()])).toBe(30);
    expect(age([W(0), SPAWN, start()], 10)).toBe(0);
  });
  it('spawned, but one condition missing: null', () => {
    expect(age([W(0), SPAWN, start({ ghosts: [1] })])).toBeNull();
    expect(age([W(0), SPAWN, start({ ghosts: [2] })])).toBe(30);   // another's
    expect(age([W(0), SPAWN, start({ round: 2 })])).toBeNull();
    expect(age([W(0), SPAWN, start({ startTick: undefined })])).toBeNull();
    expect(age([W(0), SPAWN, start()], null)).toBeNull();
    expect(age([W(0), SPAWN, start()], 45, 2)).toBeNull();         // the spawn is another seat's
    const passed = start(); markKeptPassed(passed);
    expect(age([W(0), SPAWN, passed])).toBeNull();
  });
  it('a welcome after the spawn, and a start that has used it: the spawn counts no more', () => {
    expect(age([W(0), SPAWN, W(10), start()])).toBeNull();
    expect(age([W(0), SPAWN, start(), start()])).toBeNull();
  });
});
