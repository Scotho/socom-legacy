import { nextRotation, MAP_ROTATION_CLOSE, MAP_REJOIN_MS_ADAPTATION, PendingMapRejoins, type MapRotation } from './playlist';
import { bansWire, hasBans } from '../../viewer/src/roomBans';
import { MAP_VARIANTS, type MapVariant } from '@s2u/archive/mapNames';
import { randomBytes } from 'node:crypto';
import { RoomBots, warmBotNavigation } from './roomBots';
import { botGatesAdmit } from './botGates';
import { FF_LOBBY_PLACES_ADAPTATION } from './botLobby';
import type { ClientEvent, ServerEvent } from '../../viewer/src/sim';
import { RESPAWN_RULES_ENABLED, SERVER_UPDATE_CLOSE } from '../../viewer/src/net/protocol';
import type { ArmoryProfile } from '../../viewer/src/armoryState';
import { CLOSED_CLAN_GAME, variantOption, type Conn, type Room, type RoomOptions, type RoundOverReport } from './room';
import type { RoomRuleHost } from './creator/rules/seam';
import type { GameJoin, GameJoinAnswer, GameSeat } from './server';
import {
  PreMatch, clanAffiliation, clanSide, gameClanId, hostClanSide, isClanGame, type ClanSeat, type PreMatchAction, type PreMatchAnswer, type Side,
} from './gameLobby';
import { actionsInOrder, rejoinHeld, rejoinPlacesFull, runSwapQueue, switchOrQueue, type SwapBots, type SwapRoom } from './swapQueue';
import {
  ABANDON_BELOW_PLAYERS_READING, GAME_ENDED_CLOSE, LOAD_BARRIER_TIMEOUT_PLACEHOLDER, SEAT_FREED_CLOSE,
} from './gameRules';
import { ChatRateLimit, GAME_CHAT_SCOPE, chatCut, gameChatReaches, gameChatScope, roundChatReaches, type GameChatSide, type RoundChatSeat } from './gameChat';
import { publishedMedal } from './medal';
import type { MatchEdition } from './edition';
import { NO_SEAT_EXTENSION, type ReadSeatExtension, type SeatExtension } from './seatExtension';
import { ResultsQueue, type HandOver, type RoomRoundResult } from './stats/roomResults';
import { WaitingLine } from './waitingLine';
import { humansCounted, humansOnSides } from './stats/ladderHumans';
import { matchRecording, type RoomStreamSource } from './stats/matchRecord';
import { TEAM_SIZE } from '../../viewer/src/net/lobby';
import { NOT_LOGGED_IN, NO_SEAT_IN_THAT_GAME, parsePublicKeys, verifyToken, type GameTokenClaims, type VerifyKeys } from './ticket';
import type { CloseReason, DownMessage, LiveRosterSeat, PlacementRecord, ReportedGame, ResultInfo, ResultStarts, SideLists, SideLoadout, ToldWire, UpMessage } from './pipe';
import { halfRounds } from '../../viewer/src/net/rules';
import type { Role, Team } from '../../viewer/src/net/protocol';

/**
 * SA-7a (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R6, SA.R12 as amended, SA.R13, SA.R18-SA.R21; the
 * seat's rulings of 2026-10-18): **one game, run by its match process** -- the game half of today's in-process bridge
 * (`packages/central/src/bridge.ts` `GameBridge`), ported, so that a placed game's room, its game lobby (`PreMatch`) and
 * its seats are the match server's and read nothing of central's services. It is `MatchServer`'s `GameJoin` (`games`):
 * a hello naming the game is seated from its **game token** alone (SA-4's `verifyToken`), never a login ticket.
 *
 * **Simulation track for `Room`'s move** (the parity rule): every call the bridge makes into the room and the pages is
 * made here in the same order with the same values -- the comparison test (`packages/central/test/matchProcessReplay`)
 * holds a replay recorded through this class byte-identical to one recorded through the bridge from the same inputs.
 * Each method names the bridge's lines it ports. What differs is only where a fact comes from:
 *
 * | the bridge reads (central)                             | this class reads                                         |
 * |--------------------------------------------------------|----------------------------------------------------------|
 * | the login's session (`attach`, `bridge.ts:486-543`)     | the game token's claims (`verifyToken`)                  |
 * | the room service's game and members, live              | the record (`boot`) and central's `admit` / `seatFreed`  |
 * | `clanOf`, `clanTag`, `toldOf`, `loadout`, the ignore list | the per-seat cache: the token's facts and central's pushes, the newest `factsSeq` winning (SA.R19; ruling 6) |
 * | GenericField3 and GameStats byte 5, live               | the record and `worldChanged`                            |
 * | the results queue's consumer and its tell (`:306-315`)  | `roundResult` up and `seatsTold` down, with the `MatchId` guard (SA.R20) |
 *
 * and what it writes goes up the pipe instead of into central's room service: `status` (the bridge's `report`),
 * `seatHeld` / `seatReleased` (the session's attach and detach, and `releaseSeat`: SA.R18, ruling 3), `hostHandOver`
 * (`hostGone`'s pick, SA.R13), `voteBan` (`banFromGame`), `gameClosed` (`endGame`). Every effect the bridge has on the room
 * or the pages at once -- a close, a tell, a launch -- happens here at once too; only central's list waits on the pipe.
 */

/** The bridge's RoomMaker (`bridge.ts:64-68`): the match server's half the game needs, its room made and stepped. */
export interface GameRooms {
  makeRoom(stem: string, opts: Partial<RoomOptions>, game?: { id: number; accounts: () => readonly number[] }): Promise<Room>;
  addRoom(room: Room): void;
  dropRoom(room: Room): void;
  /** The seasonal map's files verified on this server (`edition.ts` `SeasonalMap.ready`): rejects without them. Absent: not asked. */
  eventReady?(): Promise<void>;
}

/**
 * RulesSet bit 0, friendly fire (`packages/central/src/lobby.ts` `RULES_SET.FriendlyFire`, the host's world report's
 * `mp_friendly_fire`, `FUN_002ef590` D:L191375-191384, as `roomOptions` reads it); `packages/central/test/sa7aHelpers`
 * pins it equal to the lobby's.
 */
export const RULES_SET_FRIENDLY_FIRE = 1;

/** RulesSet bit 1, mp_allow_respawn (`FUN_002ef590` D:L191375-191384; central RULES_SET, research 355 section 1). */
export const RULES_SET_ALLOW_RESPAWN = 2;

/**
 * An adaptation (the seat's ruling 5): a match process with no socket seated for this long ends its game (`gameClosed`
 * 'idle', logged). Today an unlaunched game whose members hold no socket stays listed, and a placed one still ends on
 * central's `gameEnded`; this is only the safety net for a process central has forgotten. Thirty minutes.
 */
export const EMPTY_EXIT_MS = 30 * 60_000;

/** An adaptation: the least time between two asks for the key document on an unknown key id (`keysWanted`). */
export const KEYS_WANTED_MIN_MS = 10_000;

/**
 * An adaptation (SA-7c3; a transport's, no original -- product track: no room call is made before the seat): how long a
 * hello waits for what central sends ahead of it over the link -- its account's `admit` (a hello that beats it would be
 * refused `no seat in that game`) or the key document naming its token's key (`keys`, after a rotation) -- before it is
 * refused as today. Over the in-process bridge both were there first; over a real link the order is likely, not
 * guaranteed (SA-7a's fold re-review, the plan's Log 2026-10-18T09:53Z). Two seconds: a link's round trip many times over,
 * far inside the client's 30 s door connect -- a figure in a comment, `packages/central/src/tickets.ts:28` (research 343
 * §7, `FUN_00617788`'s wait; no constant holds it) -- and the token's 60 s life (`GAME_TOKEN_LIFETIME_PLACEHOLDER`).
 *
 * The batch review's drain note (a hello held here as the drain begins was seated in the drained room) is closed by HS-202:
 * the server judges the seat once the game has answered (`server.ts` `drainRefuses`), so only a seat the room holds is given.
 */
export const HELLO_HOLD_MS_ADAPTATION = 2_000;

/**
 * NCW-12 -- an adaptation (product track: the game's reopen after an abandon is the port's service, not the original's
 * simulation, whose dlgNetAbandoned sends every console back to the world): how long after a team-out abandon's reopen
 * (`onAbandon`) the host role is held for the pages coming back when the host's leave finds no player member to take it.
 * The abandon's dialog (#528) closes every page's socket within about 0.15 s (ef's live read, 2026-11-04/05), and each
 * leave takes its account out of `members` until central admits it again -- so `hostGone` found nobody and closed the game
 * `host-gone` (game 3587) though its players were already on their way back (game 3589: all 8 rejoined). While held, the
 * role goes to the first player central admits again (`HOST_SUCCESSOR_READING`'s order, never a watcher); nobody back
 * by the end, the game closes `host-gone` as before. Thirty seconds: many times the field's burst and a re-join's round
 * trips through central (the game token, the hello), far inside `EMPTY_EXIT_MS`; a page not back by then is taken as gone.
 * Central's re-join time is unmeasured: NCW-6's audit or central's journal gives the measure later. NCW-14: the same hold
 * is entered at the reopen when the host's own leave came while launched (his side the one that emptied).
 */
export const ABANDON_HOST_GRACE_MS_ADAPTATION = 30_000;

/** A seat's facts as the game holds them (SA.R19), each with the stamp of the message that set it (ruling 6). */
interface Facts {
  clan?: { value: { id: number; tag: string } | null; seq: number };
  told?: { value: { rating: number; medal: number } | null; seq: number };
  loadouts?: { value: SideLoadout[]; seq: number };
  ignore?: { value: number[]; seq: number };
}

/** A page's seat in the game's room (`bridge.ts:170`); `loading` LATER 64's, as the bridge's (a late seat's READY, its load). */
/** LOGIN-CRASH: `parked` -- the seat's socket closed without a `bye` and the room holds it (`GameSeat.parked`). */
interface SeatEntry { roomId: number; conn: Conn; name: string; late: boolean; loading: boolean; parked?: true; /** When its connection was lost, its seat held since (`WaitingLine.keep`). */ lostAt?: number }

/**
 * The match's track for its results (`bridge.ts:193`). SA-8b: and the accounts seated on each side at the match's start
 * and at the round's (`starts`, the lists central counts from).
 */
interface MatchTrack {
  playersAtStart: number; sides: { seal: number; terrorist: number };
  matchStart: SideLists; roundStart: SideLists;
}

export interface MatchGameOptions {
  record: PlacementRecord;
  /** OT.R71: whether a game's selected respawn (RulesSet bit 1) is played; on by default (`RESPAWN_RULES_ENABLED`), never a client field -- a test may pass false for the classic-only path. */
  respawnRules?: boolean;
  /** The key document from central (`/.well-known/s2u-keys`), as `boot` carries it. */
  keys: unknown;
  /** Central's issuer (`GAME_TOKEN_ISSUER`). */
  iss: string;
  /** SA-29 (the mid-lane review's 3.5): this host's id (its supervisor's): a game token naming another host is refused. */
  hostId: string;
  rooms: GameRooms;
  /** Every message up the pipe. */
  up: (m: UpMessage) => void;
  now?: () => number;
  log?: (entry: Record<string, unknown>) => void;
  /** A room session token for an account (`bridge.ts:541`); 128 random bits unless a test hands its own. */
  roomSession?: () => string;
  /** The results queue's drain (`ResultsQueue`); after the tick (`setImmediate`) unless a test hands its own. */
  schedule?: (drain: () => void) => void;
  /** SA-7c3: `HELLO_HOLD_MS_ADAPTATION` unless a test shortens it. */
  holdMs?: number;
  /** SA-7c3: the hold's timer (answers its cancel); `setTimeout` unless a test hands its own. */
  timer?: (ms: number, f: () => void) => () => void;
  /**
   * FF-5 (product track, a server adaptation: the original has no server-owned lobby; plan
   * 2026-10-27-ff-respawn-247-lobby.md FF.R9): the random source, in [0, 1), an FF lobby's CPU READY delays are drawn
   * from (`FF_CPU_READY_SPREAD_MS_ADAPTATION`); `Math.random` unless a test seeds it. Unread for every other game.
   */
  ffCpuReadyRandom?: () => number;
  /** The bots' own random (`RoomBots` -> `MatchBots`); absent, `Math.random` as before. A test seeds it (the async fill's review). */
  botRandom?: () => number;
  /**
   * The 24/7 lobby's navigation read (`roomBots.ts` `warmBotNavigation`) `rotate` asks for an admitted next map; a test
   * hands its own to see which stems are read (FF-WARM-BOUND, product track). Absent, `warmBotNavigation`.
   */
  warmNavigation?: (stem: string) => Promise<void>;
  /**
   * The match process's memory line at a rotation (product track, an operator's instrument; `memoryLine.ts`): told
   * `before` the next map's room is made and `after` the rotation settles (in or failed), with the next map. Absent,
   * nothing; a throw here is the instrument's, never the rotation's.
   */
  onRotate?: (phase: 'before' | 'after', map: string) => void;
  /**
   * A community plugin's rule host (product-track adaptation). Absent: the room is built as before, with no
   * `ruleHost`. Set only after a declared plugin loaded. A retail match does not pass it.
   */
  ruleHost?: RoomRuleHost;
  /** PSYNC-3: what a round's result carries beside the round (`edition.ts`). The match process always hands its edition's; absent (a test's), nothing. */
  roundData?: MatchEdition['roundData'];
  /** PSYNC-3: what an admit adds to its seat (`edition.ts`). The match process always hands its edition's; absent (a test's), nothing. */
  seatExtension?: ReadSeatExtension;
}

export class MatchGame implements GameJoin {
  readonly record: PlacementRecord;
  private readonly playlist: string[];
  private rotation: MapRotation;
  private nextMap: string | null = null;
  private rotating = false;
  /** LATER 1800 (TOO_MANY_PLAYERS_LINE_ADAPTATION): when the last rotation swapped the room, for the operator's line. */
  private rotatedAt: number | null = null;
  private readonly onRotate: ((phase: 'before' | 'after', map: string) => void) | undefined;
  private readonly ruleHost: RoomRuleHost | undefined;
  private generation = 0;
  /**
   * LATER 1586 (product track, an operator's instrument; no rule changed): whether the match under way has logged BTL.R10's
   * dropped results (`onRoundOver`) -- one line a match, at its first round dropped; cleared at each match's round 1.
   */
  private resultsDropLogged = false;
  private readonly pendingRejoins = new PendingMapRejoins();
  /** HS-033 (`WAITING_LINE_ADAPTATION`): the waiting line over a map change; central `bridge.ts`'s mirror. */
  private readonly line = new WaitingLine(this.pendingRejoins, (account) => this.seats.has(account), () => this.pre.view(this.now()).seats);
  /** HS-033: the connection of a page back on its kept seat that did not hear its match's end: told so with its first view (`tell`). */
  private wordOwed: Conn | null = null;
  private keys: VerifyKeys;
  private readonly iss: string;
  private readonly hostId: string;
  private readonly respawnRules: boolean;
  private readonly rooms: GameRooms;
  private readonly up: (m: UpMessage) => void;
  private readonly now: () => number;
  private readonly log: (entry: Record<string, unknown>) => void;
  private readonly roomSession: () => string;
  /** Central's members, in central's join order (the record's seats, then each `admit`; a `seatFreed` or a leave removes). */
  private readonly members = new Map<number, { name: string; join: 0 | 1 }>();
  /** HS-033: the watchers central would not let in as players (its admit's `watchOnly`; an older central names none). */
  private readonly watchOnly = new Set<number>();
  /** PSYNC-3: the edition's own part of each member's last admit; none: no entry. */
  private readonly extensions = new Map<number, SeatExtension>();
  private readonly roundData: MatchEdition['roundData'];
  private readonly seatExtension: ReadSeatExtension;
  /**
   * HOTFIX spin-spectate (2026-11-07; LATER 64 / 85 / 266 / 274): the lobby's roster the launch started from -- every
   * account seated in the pre-match lobby (`pre`, a map rejoin's pending seat included) when `launchedNow` marked it
   * launched. The original has no late joiner from its own lobby's launch (+0xcc is set only for a console that joined
   * a launched game, research 322 §5.3), so a seat of this roster is never late, however long its page's load or its
   * socket's drop over it: a flag read from `pre.launched` at the hello made a slow loader's re-hello late (a ghost of
   * round 1, or dead at its load). Taken again at each launch and emptied at round 1's start: past it, a seat freed and
   * seated again is late until its load, as NET-RES.R8 rules (`netResGame.test.ts`, game 260's 4007).
   */
  private launchRoster = new Set<number>();
  /**
   * OT.R122 (ui `LATE_SEAT_MATCH_ENDING_OWNER`; the review's F1): the current game's end has passed (its final `roundOver`)
   * and its return not yet come -- a late seat's `lateLoad` then marks nothing (a READY that crossed the roundOver).
   */
  private matchEnded = false;
  private readonly facts = new Map<number, Facts>();
  private gf3: number;
  private weaponRestriction: number;
  private host: number;
  /** NCW-12: when the last team-out abandon reopened the lobby (`onAbandon`), or null; `ABANDON_HOST_GRACE_MS_ADAPTATION`'s start. */
  private abandonedAt: number | null = null;
  /** NCW-12: the host role held for the abandon's return -- until when -- or null (`hostGone`, `admit`, `sweep`). */
  private hostHeldUntil: number | null = null;
  /**
   * FF-2 (product track, a browser/server adaptation: the original has no server-owned lobby; plan
   * 2026-10-27-ff-respawn-247-lobby.md FF.R3/FF.R8): the record's `ffLobby` -- the game central keeps open: its CPUs set
   * by the server at the boot, no session master (its host the system account, never a seat, reported as none), and
   * neither the close at its last seat nor the empty sweep ends it. False for every other game, which runs as before.
   */
  private readonly ffLobby: boolean;
  /**
   * OPL (`docs/plans/2026-11-07-operator-lobby.md`; product track, an operator tool with no original): a game central keeps
   * open itself -- an FF lobby, or an operator's lobby (the record's `opLobby`, any disc map, no CPUs). Its host is the
   * system account (never a seat, reported as none, never handed on), and neither the close at its last seat nor the empty
   * sweep ends it. The CPU fill and readiness stay the FF lobby's alone (`ffLobby`).
   */
  private readonly kept: boolean;
  /**
   * OBF-4 (OBF.R4, the owner 2026-10-30: "close matches that are in progress after they end before going back to lobby
   * when a match server is queued for deployment like we do with the bot matches"; product track, a service adaptation
   * with no original): this host's update is pending -- its supervisor's welcome names a release of central's that is not
   * the host's (`updatePending` down the pipe; central's `Placement.hostLags`, by which FF-7 ends its bot lobbies at their
   * match's end). While true, the match's end closes the game (`closeAtMatchEnd`: after GAME COMPLETE's hold, every seat
   * told SERVER_UPDATE_CLOSE, central `gameClosed 'update'`) instead of returning to its lobby, so the host empties and
   * its update (`update-host.sh`, which skips while games run) goes ahead. A round played, the rounds between, and a game
   * with no update pending are unchanged.
   */
  private pending = false;
  /** MS-3 (MS.R4): central's hello advertised the match records (`matchRecords` down the pipe, after the boot). */
  private matchRecords = false;
  /**
   * SEAT_CLAIM_ADAPTATION: central's welcome advertised `seatClaims` (`seatClaims` down the pipe, after the boot) -- it
   * takes a promotion's `seatPlaying`. Until told, the room takes no claim: a central before it would keep the seated
   * watcher a spectator in its record and refuse the round results that name it (a fresh review's finding, 2026-11-25).
   */
  private centralSeatClaims = false;
  /** MS-3: each room's match record by its generation (the room now's, and a rotation's next until it is swapped in). */
  private readonly recordings = new Map<number, ReturnType<typeof matchRecording>>();
  readonly pre: PreMatch;
  private room: Room | null = null;
  private bots: RoomBots | null = null;
  private loading: Promise<Room | null> | null = null;
  private readonly seats = new Map<number, SeatEntry>();
  /** ROUND-CHAT: each account's game lines in the window (`ROUND_CHAT_RATE_ADAPTATION`, an adaptation), for `chatLine`. */
  private readonly chatRate = new ChatRateLimit<number>();
  /** MODERATION-CORE (LATER 1682): the seats central told muted (`muteChanged`); their game lines go nowhere. */
  private readonly muted = new Set<number>();
  private readonly tokens = new Map<number, string>();
  private track: MatchTrack | null = null;
  private readonly handed = new WeakMap<HandOver, ResultInfo>();
  /** SA-8b: each result's start lists (`ResultStarts`), sent beside its `info`. */
  private readonly startsOf = new WeakMap<HandOver, ResultStarts>();
  readonly results: ResultsQueue;
  /** The holds up the pipe (SA.R18): each account's hellos and seats holding it, and whether its seat left meanwhile. */
  private readonly holds = new Map<number, { count: number; left: boolean }>();
  private ended: CloseReason | null = null;
  private readonly closed: ((reason: CloseReason) => void)[] = [];
  private emptySince: number;
  /** LOBBY_COMING_BACK_ADAPTATION: a connection lost in the lobby and not told to it yet; the next sweep tells it, one word for all lost since. */
  private lostUntold = false;
  private keysAskedAt = -Infinity;
  /**
   * SA-7c3 (the review's F1, F2): each account's highest token stamp ever seated in this game -- kept after its seat
   * leaves, the maximum on a takeover -- so pairs stamped below it came after a hello of its (`tellIfLate`).
   */
  private readonly helloSeq = new Map<number, number>();
  /** SA-7c3: the hellos held (`holdHello`), each re-checked at every message down and at the close. */
  private readonly held = new Set<() => void>();
  private readonly holdMs: number;
  private readonly timer: (ms: number, f: () => void) => () => void;

  constructor(o: MatchGameOptions) {
    this.record = { ...o.record };
    this.playlist = o.record.playlist ?? [o.record.map];
    this.rotation = o.record.rotation ?? { index: 0, serial: 0 };
    this.keys = parsePublicKeys(o.keys);
    this.iss = o.iss;
    this.hostId = o.hostId;
    this.respawnRules = o.respawnRules ?? RESPAWN_RULES_ENABLED;
    this.rooms = o.rooms;
    this.roundData = o.roundData ?? (() => undefined);
    this.seatExtension = o.seatExtension ?? NO_SEAT_EXTENSION;
    this.up = o.up;
    this.now = o.now ?? Date.now;
    this.log = o.log ?? (() => undefined);
    this.roomSession = o.roomSession ?? (() => randomBytes(16).toString('base64url'));
    this.holdMs = o.holdMs ?? HELLO_HOLD_MS_ADAPTATION;
    this.timer = o.timer ?? ((ms, f) => { const t = setTimeout(f, ms); return () => clearTimeout(t); });
    for (const s of o.record.seats) this.members.set(s.account, { name: s.name, join: s.join });
    this.gf3 = o.record.genericField3;
    this.weaponRestriction = o.record.weaponRestriction;
    this.host = o.record.host;
    this.ffLobby = o.record.ffLobby === true;
    this.kept = this.ffLobby || o.record.opLobby === true;
    this.botRandom = o.botRandom;
    this.warmNavigation = o.warmNavigation ?? warmBotNavigation;
    this.onRotate = o.onRotate;
    this.ruleHost = o.ruleHost;
    // FF-5 (FF.R9.2): an FF lobby's PreMatch counts its CPUs' READY, each drawn from `ffCpuReadyRandom`; every other as before
    // WM-51: the team swap queue on (SWAP_QUEUE_OWNER, WM.R21 -- a departure on the owner's word; the Forge's lobby keeps it off)
    // RESPAWN-LONE-START (the owner's departure, RESPAWN_LONE_START_ADAPTATION): the rules the room plays (its `rules`,
    // `playedRules` applied), read at each decision; none in the FF 24/7 lobby, whose launch stays its own
    this.pre = new PreMatch(o.record.host, isClanGame(o.record.genericField3), clanAffiliation(o.record.genericField3),
      this.ffLobby ? { random: o.ffCpuReadyRandom ?? Math.random } : null, true,
      this.ffLobby ? undefined : () => this.room?.rules === 'respawn');
    this.emptySince = this.now();
    this.results = new ResultsQueue({
      apply: (r) => {
        const starts = this.startsOf.get(r);
        this.up({ t: 'roundResult', game: this.record.game, result: r, info: this.handed.get(r) ?? { playersAtStart: 0, password: false }, ...(starts ? { starts } : {}) });
      },
      log: this.log, ...(o.schedule ? { schedule: o.schedule } : {}),
    });
  }

  get game(): number { return this.record.game; }
  /** The game's room once made. */
  roomNow(): Room | null { return this.room; }
  /** Why the game closed, or null while it runs. */
  get closedBy(): CloseReason | null { return this.ended; }
  /** OBF-4: whether this host's update is pending, as its supervisor last told (`updatePending`). */
  get updatePending(): boolean { return this.pending; }
  /** The game's close, told once (`main.ts` stops the server and exits). */
  onClose(handler: (reason: CloseReason) => void): void { this.closed.push(handler); }

  /**
   * DAY-6 (DAY.R6; an adaptation, product track): the variant of the room the game holds for its rotation index -- the
   * index's map's `@s2u/archive` `MAP_VARIANTS` row where the index is one of the record's `variants` -- or null. `open`
   * and `rotate` make each room at that index (the cursor moves with the room, `rotate`'s swap). Since DAY-7b each room is
   * also made with it (`RoomOptions.variant`, through `room.ts`'s `variantOption`).
   */
  roomVariant(): MapVariant | null { return this.variantAt(this.rotation.index); }

  /** DAY-6: the variant the play list's `index` is played as, or null (a plain position, a plain game). */
  private variantAt(index: number): MapVariant | null {
    if (!this.record.variants?.includes(index)) return null;
    const stem = this.playlist[index]?.toUpperCase();
    return MAP_VARIANTS.find((v) => v.stem === stem)?.variant ?? null;
  }

  /**
   * The game's room for the record's map with the game's limits, stepped from now (`bridge.ts:776-793` `open`): the room
   * made, added to the server, the game reported. Resolves to null if the game ended while it loaded; throws on a failed
   * load (the caller answers `bootFailed`).
   */
  open(): Promise<Room | null> {
    // 24/7 uses only stock maps with CPU navigation. Never start a rotation containing an event slot.
    if (this.ffLobby && this.record.variants?.length) return Promise.reject(new FfLobbyRefused());
    if (this.loading) return this.loading;
    const id = this.record.game;
    // A later event slot: its files asked for now, so a host without them refuses the placement and the next one is asked,
    // instead of the game stopping at that rotation. The first room's own load checks them itself.
    const laterEvent = this.playlist.some((_, i) => i !== this.rotation.index && this.variantAt(i) === 'xmas');
    const ready = laterEvent && this.rooms.eventReady ? this.rooms.eventReady() : null;
    const first = () => this.rooms.makeRoom(this.record.map, this.recorded({ ...this.roomOptions(), ...variantOption(this.roomVariant()) }, this.generation), { id, accounts: this.seatAccounts });
    this.loading = (ready ? ready.then(first) : first()).then((room) => {
      if (this.ended) return null;
      this.room = room;
      // FF-2 (FF.R8): an FF lobby's CPUs fill to 15 places (`FF_LOBBY_PLACES_ADAPTATION`), one held free
      this.bots = this.botsFor(room);
      if (this.ffLobby) this.fillByServer(room);
      this.rooms.addRoom(room);
      this.report();
      this.log({ level: 'info', msg: 'game room', game: id, map: this.record.map });
      return room;
    });
    return this.loading;
  }

  /**
   * ROOM-ROTATE-RETENTION (product track, the match process's memory; `test/roomRotateRetention.test.ts`): the seats'
   * accounts a room's recording asks (`makeRoom`'s `game`), one closure for every room, made outside `rotate` -- a closure
   * made in `rotate` shares its context, which holds `old`, so each room's recorder kept the room before it alive.
   */
  private readonly seatAccounts = (): readonly number[] => [...this.seats.keys()];

  /**
   * A room's bots (`RoomBots.for`, the boot's and each rotation's: an FF lobby's capacity `FF_LOBBY_PLACES_ADAPTATION`,
   * every other game's its record's places), its `syncHumans` made here so that it holds no context of `rotate`'s.
   */
  private botsFor(room: Room): RoomBots | null {
    if (this.roomVariant() === 'xmas') return null;
    const capacity = this.ffLobby ? FF_LOBBY_PLACES_ADAPTATION : this.record.playerSeats;
    return RoomBots.for(room, this.pre, capacity, () => {
      for (const [account, seat] of this.seats) this.pre.setTeam(account, room.lobby.member(seat.roomId)?.team ?? null);
    }, this.botRandom);
  }

  /**
   * LOBBY-READY-DELAY (OT.R129; central `bridge.ts`'s mirror): the map rotation's gap -- the next map named and its room
   * not in place (`nextMap`), or a player still to rejoin the new room after the 4021 close (`pendingRejoins`) whom the
   * launch waits for (`PreMatch.setAway`).
   */
  private mapLoading(): boolean {
    return !!this.nextMap || [...this.pendingRejoins.keys()].some((a) => this.pre.isPlayer(a) && !this.pre.isAway(a));
  }

  /**
   * LOBBY-READY-DELAY (OT.R129, `LOBBY_AFTER_MATCH_FREE_OWNER`; central `bridge.ts`'s mirror): once the rotation's gap is
   * over -- the new room in place and no player waited for (a rejoin, a pending seat freed or expired, a launch wait over:
   * `WaitingLine.launchWaitsOver`) -- the launch held through it decided once (`PreMatch.releaseLaunch`) and taken on
   * `room`. Nothing while the gap stands or where no hold stands.
   */
  private rotationSettled(room: Room): void {
    if (!this.pre.launchHeld || this.mapLoading() || this.ended) return;
    this.act(room, this.pre.releaseLaunch(this.now()));
  }

  /**
   * LATER 2532 (ROTATION-REJOIN-REFUSED, issue #1094; `ROTATION_REJOIN_HOLD_ADAPTATION`, swapQueue.ts; central `bridge.ts`'s
   * mirror): the room and CPUs the swap queue moves seats through. With a player still to rejoin after the 4021 close
   * (`pendingRejoins`, his side as `pre` keeps it), his side's place counts as taken -- seated humans plus owed places at
   * `TEAM_SIZE` take no SWITCH TEAMS move and no queued move. With nobody pending, the room and its CPUs themselves.
   */
  private swapRoom(room: Room): { room: SwapRoom; bots: SwapBots | null } {
    if (this.pendingRejoins.size === 0) return { room, bots: this.bots };
    return rejoinHeld(room, this.bots, (side) => {
      const sides = new Map(this.pre.view(this.now()).seats.map((s) => [s.accountId, s.team]));
      let owed = 0, seated = 0;
      for (const account of this.pendingRejoins.keys()) if (!this.seats.has(account) && sides.get(account) === side) owed++;
      for (const seat of this.seats.values()) if (room.lobby.member(seat.roomId)?.team === side) seated++;
      return rejoinPlacesFull(seated, owed, TEAM_SIZE);
    });
  }

  /**
   * ROTATION-REJOIN-QUEUED (`ROTATION_REJOIN_HOLD_ADAPTATION`, swapQueue.ts; central `bridge.ts`'s mirror): a side kept
   * over the rotation is still owed to a member other than `account` -- pending, not yet back, a player by `pre`. HS-033:
   * or a member ranked ahead of `account` in the line kept is not back yet.
   */
  private sideOwed(account: number): boolean {
    for (const other of this.pendingRejoins.keys()) if (other !== account && !this.seats.has(other) && this.pre.isPlayer(other)) return true;
    return this.line.ahead(this.line.rank(account) ?? 0) > 0;
  }

  /**
   * ROTATION-REJOIN-QUEUED (`ROTATION_REJOIN_HOLD_ADAPTATION`; central `bridge.ts`'s mirror). The live "Too many players"
   * of 2026-12-19 fits this door; that it was the cause is not proved. `rotate` gives every seat of the old room a pending
   * rejoin, a member with no side by `pre` among them: a playing join the old room had QUEUED past the players, or a
   * watcher whose claimed seat was still held at the rotation. He is owed no place, and his hello must not take one: unheld, the room's balance seated him at once
   * in a place owed to a player not yet back, whose hello was then refused (the room's forced side, full). True for such a
   * member -- pending, not seated, no side kept, no watcher (a watcher takes no place) -- while a kept side is still owed.
   */
  private queuedBack(account: number): boolean {
    return this.pendingRejoins.has(account) && !this.seats.has(account) && this.pre.has(account) && !this.pre.isPlayer(account)
      && this.members.get(account)?.join !== 1 && this.sideOwed(account);
  }

  /**
   * LOBBY-READY-DELAY (the review's F1; central `bridge.ts`'s mirror): the old room's launch countdown runs, or the game
   * has launched on it -- no map rotation starts (`rotate`), and none loaded meanwhile swaps the room under it.
   */
  private launchUnderway(): boolean {
    return this.pre.launched || this.pre.countingDown;
  }

  private rotate(): void {
    const old = this.room, stem = this.nextMap;
    if (!old || !stem || this.rotating || this.ended) return;
    if (this.launchUnderway()) return;                                   // LOBBY-READY-DELAY (F1): not under a countdown or a launch
    this.rotating = true;
    this.pre.holdLaunch();                                               // LOBBY-READY-DELAY (OT.R129): the gap holds the launch
    this.rotated('before', stem);
    const generation = this.generation;
    // The 24/7 lobby's rotation hotfix (game 2755, v0.3.34-36: every rotation to MP51 closed `failed`): the next map's bot
    // navigation read beside its room, as `main.ts` reads the boot map's beside the boot -- `RoomBots.for` below answers
    // from the read, which a cold one never had (`hostNavigation` only starts it). The old room steps on meanwhile, as it
    // does while the next map loads; a hello waits on `loading`. A read that fails (no file) still settles, so the refusal
    // is the boot's, as before. FF-WARM-BOUND (dot's second review, P2): only a stem the bot gates admit is read
    // (`botNavigationAdmits`); for another, `RoomBots.for` refuses before it asks the navigation, so its read is unused.
    const next = Promise.all([
      // the retainer chain was Room.opts.recorder -> RoomRecording.open -> this closure -> rotate's context -> old (heap snapshot, 2026-11-02)
      this.rooms.makeRoom(stem, this.recorded({ ...this.roomOptions(generation + 1), ...variantOption(this.variantAt(nextRotation(this.playlist, this.rotation).index)) }, generation + 1), { id: this.game, accounts: this.seatAccounts }),
      this.botNavigationAdmits(stem) ? this.warmNavigation(stem) : undefined,
    ]).then(([made]) => made);
    this.loading = next.then(room => {
      if (this.ended || this.room !== old || this.generation !== generation) return null;
      // LOBBY-READY-DELAY (the review's F1; central `bridge.ts`'s mirror): a countdown or a launch begun on the old room
      // while the next one loaded -- the room made let go unused, as the line above lets one go, and `nextMap` left
      // standing (the launch's `onMatchReturn` names the same next map again; a countdown called off, the next press retries)
      // The delta review's N1: the old room stays the live one, so a hello awaiting `loading` gets it, as the catch's does.
      if (this.launchUnderway()) return old;
      room.continueMatchSerial(old.currentMatch().serial);
      this.line.keep(old, (seat) => this.accountOfSeat(seat), isClanGame(this.gf3), this.now(), this.seats);
      const previous = [...this.seats];
      this.seats.clear();
      old.endParks();                                                    // HS-033: after the clear -- a held seat is carried over as a connected one
      for (const [account] of previous) this.pendingRejoins.set(account, this.now() + MAP_REJOIN_MS_ADAPTATION);
      this.bots?.dispose();
      this.pre.setBots([], this.now());
      this.rotation = nextRotation(this.playlist, this.rotation);
      this.record.rotation = this.rotation; this.record.map = stem;
      for (const facts of this.facts.values()) delete facts.loadouts;
      this.room = room; this.nextMap = null; this.generation++;
      try { this.rotatedAt = this.now(); } catch { this.rotatedAt = null; }   // LATER 1800: the operator line's time since the rotation; never the rotation's failure
      for (const g of this.recordings.keys()) if (g < this.generation) this.recordings.delete(g);   // MS-3: the old room's record let go
      // ROT-247 (the 24/7 lobby's adaptation, product track): an FF lobby's CPUs on the next map as its boot sets them
      // (`open`: the capacity `FF_LOBBY_PLACES_ADAPTATION`, then `fillByServer`); every other game as before. `botsFor`, not
      // a closure made here: the new RoomBots' `syncHumans` would hold rotate's context, and `old` with it.
      this.bots = this.botsFor(room);
      this.rooms.dropRoom(old); this.rooms.addRoom(room);
      if (this.ffLobby && !this.refill(room)) {
        for (const [, seat] of previous) seat.conn.close(GAME_ENDED_CLOSE.code, GAME_ENDED_CLOSE.reason);
        return null;
      }
      this.report();
      for (const [, seat] of previous) seat.conn.close(MAP_ROTATION_CLOSE.code, MAP_ROTATION_CLOSE.reason);
      this.rotationSettled(room);                                        // LOBBY-READY-DELAY: no player to wait for (a bots-only FF lobby)
      return room;
    }).catch((error: unknown) => {
      this.log({ level: 'error', msg: 'next map load failed; lobby retained for retry', game: this.game, map: stem, error: String(error) });
      // LOBBY-READY-DELAY (OT.R129): the load over, failed -- the hold let go on the lobby kept; the next press retries the
      // load and holds again (`request`)
      if (!this.ended && this.room === old) {
        this.act(old, this.pre.releaseLaunch(this.now()));
        this.tell();                                                     // F1: what the release decided (a countdown), every seat told
      }
      return old;
    }).finally(() => { this.rotating = false; this.rotated('after', stem); });
  }

  /** The memory line's rotation hook (`onRotate`), its throw swallowed: the instrument's trouble is not the rotation's. */
  private rotated(phase: 'before' | 'after', map: string): void {
    try { this.onRotate?.(phase, map); } catch { /* the instrument's */ }
  }

  /**
   * FF-2 (product track, a browser/server adaptation: the original has no server-owned lobby; plan
   * 2026-10-27-ff-respawn-247-lobby.md FF.R3/FF.R8): the FF lobby's boot fill -- the existing pre-launch CPU seating
   * (`RoomBots.for`'s gates and capacity, `BotLobby`'s FILL counts) set by the server, with no human host's request
   * (FF.R11). A game `RoomBots.for` refuses (not Frostfire respawn, a clan game, no navigation on this host) fails its
   * boot: thrown, so the process answers `bootFailed` and central's seeder retries -- never an FF lobby with no CPUs that,
   * its last-seat close and empty sweep skipped, would sit empty for ever (review F2).
   */
  private fillByServer(room: Room): void {   // throws FfLobbyRefused (below the class) when RoomBots.for refused
    if (!this.bots) {
      this.log({ level: 'error', msg: 'an FF lobby with no CPUs: RoomBots.for refused its room', game: this.record.game, map: this.record.map });
      throw new FfLobbyRefused();
    }
    // FF-8 (the seat box's first run: the synchronous fill was 9.8 s of a 10 s boot): `open` resolves -- `ready` goes up --
    // before the CPUs; they are prepared in yielded steps and seated after, the game reported again so the list rises.
    // The review of the async fill: a failure other than a close -- in the preparation or in the seating after it -- closes
    // the game `failed` (F1: never a lobby listed for good with no CPUs, its last-seat close and sweep skipped), so the
    // seeder retries; while it is pending no READY is taken (F2: no launch before the CPUs, `ffFilling`).
    const bots = this.bots;
    const failed = (e: unknown): void => {
      if (this.ended) return;
      this.log({ level: 'error', msg: 'the FF lobby\'s CPUs could not be prepared', game: this.record.game, error: e instanceof Error ? e.message : String(e) });
      this.close('failed');
    };
    this.ffFilling = true;
    this.filling = bots.fillByServerPrepared(() => this.now()).then((action) => {
      if (this.ended || this.room !== room) return;
      this.ffFilling = false;
      this.act(room, action);
      this.report();
      this.tell();
    }).catch(failed).finally(() => { this.ffFilling = false; });
  }

  /**
   * ROT-247 (Scotho, 2026-10-31: "make it rotate between frostfire and vig"; **product track, the 24/7 lobby's adaptation** --
   * the original's online had no server-owned lobby): an FF lobby rotated to the next map of its play list (`rotate`, the
   * original's rotation, `playlist.ts`) fills its CPUs again by its boot's own path, `fillByServer` (FF-2, FF-8): the
   * prepared fill, its READY refused until seated, and a failure in it closing the game `failed`. A room `RoomBots.for`
   * refuses (the next map not one of `BOT_MAPS`, or its navigation not held on this host) is the boot's refusal: the game is
   * closed `failed`, so central's seeder makes it again -- never an FF lobby left on a map with no CPUs. Answers whether the
   * fill began. No value of its own: the boot's.
   */
  private refill(room: Room): boolean {
    try {
      this.fillByServer(room);
      return true;
    } catch (e) {
      if (!(e instanceof FfLobbyRefused)) throw e;
      this.close('failed');
      return false;
    }
  }

  /** FF-8 (the async fill's review F2): an FF lobby's CPUs still being prepared -- its READY refused meanwhile. */
  private ffFilling = false;

  /** FF-8: an FF lobby's boot fill, settled (seated, abandoned at a close, or failed and logged); resolved at once otherwise. */
  get ffFilled(): Promise<void> { return this.filling; }
  private filling: Promise<void> = Promise.resolve();
  private readonly botRandom: (() => number) | undefined;
  private readonly warmNavigation: (stem: string) => Promise<void>;

  /**
   * Whether this game's room on `stem` passes the bot gates of its record (`botGates.ts` `botGatesAdmit`, as
   * `RoomBots.for` asks them: the map, the room's rules as `roomOptions` makes them, the clan game) -- the stems whose
   * navigation the match process reads (FF-WARM-BOUND, product track: `main.ts` `bootNavigationStems`, `rotate`).
   */
  botNavigationAdmits(stem: string): boolean {
    return botGatesAdmit(stem, this.roomOptions().rules === 'respawn', this.pre.clan);
  }

  // ---- the hello (GameJoin) ----

  /**
   * A hello naming the game (`bridge.ts:486-543`): the account by its game token -- checked offline against central's
   * keys, for this game -- its seat a member's of central's, the clan rule over the game's GF3 and the account's clan.
   * Refusals as the bridge's: `not logged in` (no good token), `no such game` (closed), `no seat in that game`,
   * `the game has no room yet`, `Closed clan game`.
   */
  async join(ev: Extract<ClientEvent, { type: 'hello' }>): Promise<GameJoinAnswer> {
    const token = (ev as { token?: unknown }).token;
    let claims = verifyToken(token, this.keys, this.now(), { game: this.record.game, iss: this.iss, host: this.hostId });
    if ('refused' in claims && claims.refused === NOT_LOGGED_IN) {
      // SA-7c3: a token by a key this process does not hold yet (central rotated): asked for, and the hello held for it
      const kid = this.unknownKey(token);
      if (kid !== null && await this.holdHello(() => this.keys.keys.has(kid))) {
        claims = verifyToken(token, this.keys, this.now(), { game: this.record.game, iss: this.iss, host: this.hostId });
      }
    }
    if ('refused' in claims) return { refused: claims.refused };
    if (this.ended) return { refused: 'no such game' };
    const account = claims.acct;
    this.learnToken(claims);
    // SA-7c3: a hello before its account's admit (over the link, central's push can come after the page) is held for it
    if (!this.members.has(account) && !await this.holdHello(() => this.members.has(account))) {
      return { refused: this.ended ? 'no such game' : NO_SEAT_IN_THAT_GAME };
    }
    if (this.ended) return { refused: 'no such game' };
    const seq = (claims.facts as { factsSeq?: number } | undefined)?.factsSeq ?? 0;
    this.hold(account);
    let held = true;
    const release = (): void => { if (held) { held = false; this.line.arrived(account); this.release(account); } };
    const refuse = (why: string): GameJoinAnswer => { release(); return { refused: why }; };
    let room: Room | null;
    let placed: Side | undefined;                                         // FREE-PLACE: a newcomer's side beside the places owed
    try {
      room = this.rotating && this.loading ? await this.loading : this.room ?? (this.loading ? await this.loading : null);
      if (this.pendingRejoins.size && !this.pendingRejoins.has(account) && !this.seats.has(account)) {
        const answer = await this.line.letIn(account, () => this.room, this.members.get(account)?.join === 1, () => { const c = this.clanFor(account, false); return 'refused' in c ? null : c.side; });
        if ('refused' in answer) return refuse(answer.refused);
        placed = answer.side;
        room = this.room;
      } else if (this.queuedBack(account)) {
        // ROTATION-REJOIN-QUEUED: no side kept, so no place owed to him -- held as a newcomer is, until no kept side is
        // still owed, then placed by the room's own join rule (queued again where the room is full); FREE-PLACE: or beside them
        placed = await this.line.letBack(account, () => this.room, () => { const c = this.clanFor(account, false); return 'refused' in c ? null : c.side; }, () => this.sideOwed(account));
        room = this.room;
      }
    } catch (e) {
      release();
      throw e;
    }
    if (!room || this.ended) return refuse('the game has no room yet');
    const member = this.members.get(account);
    if (!member) return refuse(NO_SEAT_IN_THAT_GAME);
    const watch = member.join === 1, host = this.host === account;
    const clan = this.clanFor(account, watch);
    if ('refused' in clan) return refuse(CLOSED_CLAN_GAME);
    let session = this.tokens.get(account);
    if (!session) { session = this.roomSession(); this.tokens.set(account, session); }
    const retained = this.pendingRejoins.has(account) ? this.pre.view(this.now()).seats.find(s => s.accountId === account)?.team : null;
    const side = retained ?? clan.side ?? placed ?? null;
    // LATER 1800: where a forced side came from, for the room's operator line at a refusal (nothing of the player)
    const sideFrom = side === null || host ? undefined : retained ? 'retained' as const : clan.side ? 'clan' as const : undefined;
    return this.seatFor(room, { accountId: account, name: claims.name, seq }, session, watch, host, side, release, sideFrom);
  }

  /** The side the host's seat or the game's clan rule gives the account, null for none; or a members-only game's refusal. */
  private clanFor(account: number, watch: boolean): ClanSeat {
    const field = this.gf3;
    if (this.host === account) return { side: clanAffiliation(field) === 4 && gameClanId(field) !== 0 ? (this.pre.swapped ? 'terrorist' : 'seal') : hostClanSide(field) };
    return clanSide(field, this.facts.get(account)?.clan?.value?.id ?? null, watch, this.pre.swapped);
  }

  /** A room failed in its step (`MatchServer.stepRoom`): the game ends (`bridge.ts:476-483`); the process exits 70. */
  roomFailed(room: Room): void {
    if (room !== this.room) return;
    this.log({ level: 'error', msg: 'game room failed', game: this.record.game });
    this.close('failed');
  }

  // ---- the pipe, down ----

  /** One message from the supervisor (a relay of central's pushes, SA.R19, SA.R20; `boot` and `drain` are `main.ts`'s). */
  down(m: DownMessage): void {
    this.apply(m);
    this.wakeHellos();                                                    // SA-7c3: an admit, the keys, the end
  }

  private apply(m: DownMessage): void {
    if ('game' in m && m.game !== this.record.game) {
      this.log({ level: 'warn', msg: 'a message for another game: ignored', t: m.t, game: m.game });
      return;
    }
    switch (m.t) {
      case 'keys':
        try { this.keys = parsePublicKeys(m.keys); } catch (e) { this.log({ level: 'warn', msg: 'a key document that does not read: kept the old', error: String(e) }); }
        return;
      case 'admit': {
        // Central's join order (`lobby.ts:705`: a member already seated keeps its place; a new one comes last).
        // HS-033: an admit that is no join (it carries no `told`) may cross the seat's own promotion on the way: a player here, or one whose place is held, stays one
        const seated = m.told === undefined ? this.seats.get(m.account) : undefined;
        const lobby = this.room?.lobby;
        const plays = seated !== undefined && (lobby?.member(seated.roomId)?.role === 'player' || lobby?.reserved(seated.roomId) === true);
        this.members.set(m.account, { name: m.name, join: plays ? 0 : m.join });
        const added = this.seatExtension(m);                              // each admit says it again
        if (added !== null) this.extensions.set(m.account, added); else this.extensions.delete(m.account);
        if (this.watchOnly.has(m.account) !== (m.watchOnly === true)) {      // HS-033: the same, and the line asked again
          if (m.watchOnly === true) this.watchOnly.add(m.account); else this.watchOnly.delete(m.account);
          this.room?.serveLine();
        }
        // LATER 1971 (the review of 500fe32d94, P1): an admit leaves the account's mute as it is -- central follows every
        // admit with the member's gate, true or false (`placement.ts` `admitted`, `resync`, the placement), so a stale true
        // from an earlier stay fails closed until its false lands, and a muted member is never open between the two messages
        // The review's finding 1: every seat's pair as central holds it at the join -- the bridge re-reads `toldOf` for
        // every seated player at each seat (`bridge.ts` `tellSeats`), and a medal moves whenever any account's rating does
        // (another game's round among them) -- taken into the cache before the joiner's seat tells it, the newest stamp winning.
        // SA-7c3 (the review's F4): a member's re-join (`lobby.ts:698` keeps the seat; `bridge.ts:397` admits again with
        // fresh pairs, the token minted after) whose hello came first -- it is a member, so nothing held it -- is told the
        // fresh pairs now, as for a late refresh.
        this.tellIfLate(m.account, m.told ?? []);
        // NCW-12: a player back while the abandon's return holds the host role takes it (`hostGone`'s order; never a watcher)
        if (m.join === 0 && this.hostHeldUntil !== null && !this.ended) this.hostGone(null);
        return;
      }
      case 'seatFreed': {
        // The room service freed the seat (`bridge.ts:455-460`): out of the members, its socket told 4008.
        this.members.delete(m.account);
        // A seat only held, no connection behind it, since before the match or its end: ended by the room, which has it leave as at its hold's end (`left`) -- the
        // host's role, the report and everybody's `tell` with it. A close would reach nobody.
        const heldSeat = this.seats.get(m.account);
        if (heldSeat && this.room?.endHeldSeat(heldSeat.roomId)) return;
        if (this.pendingRejoins.delete(m.account)) {
          const action = this.pre.unseat(m.account, this.now());          // LOBBY-REDECIDE: a freed seat decides (FUN_002c5750)
          if (this.room) this.act(this.room, action);
          this.room?.serveLine();                                        // HS-033: the line before a side change
          if (this.room) { const held = this.swapRoom(this.room); this.act(this.room, runSwapQueue(this.pre, held.room, held.bots, (a) => this.seats.get(a)?.roomId ?? null, this.now()).action); }   // WM.R21; LATER 2532: owed places held
          if (!this.pre.launched && this.room) this.act(this.room, this.bots?.reconcile(this.now()) ?? null);   // HS-033: the CPUs, as at a leave
          if (this.room) this.rotationSettled(this.room);                // LOBBY-READY-DELAY (OT.R129): no player left pending
          this.report(); this.tell();
        }
        const seat = this.seats.get(m.account);
        if (seat) seat.conn.close(SEAT_FREED_CLOSE.code, SEAT_FREED_CLOSE.reason);
        // LATER 225: the unlaunched game's host with no socket here (its BACK before the door; LATER 224's unseen-unseat)
        // hands the role on as its leave would (`leave` -> `hostGone`), central told (`hostHandOver`): central leaves a
        // placed game's hand-over to this process (SA.R13, `RoomService.hostGone`). A seated host's own close does it.
        else if (!this.ended && !this.pre.launched && this.host === m.account) this.hostGone(m.account);
        return;
      }
      case 'seatRefused': {
        // SA.R18: central refused the hold (the account held elsewhere): the seat given here goes (4008).
        this.log({ level: 'warn', msg: 'seat refused by central: freed', game: this.record.game, account: m.account, reason: m.reason });
        const seat = this.seats.get(m.account);
        if (seat) seat.conn.close(SEAT_FREED_CLOSE.code, SEAT_FREED_CLOSE.reason);
        return;
      }
      case 'gameEnded':
        this.close('ended');
        return;
      case 'matchRecords':
        // MS-3 (MS.R4): central's hello advertised the match records -- told right after the boot; each match's record sent from its next open
        this.matchRecords = true;
        return;
      case 'seatClaims':
        // SEAT_CLAIM_ADAPTATION: whether central's welcome takes `seatPlaying` -- at the boot, and again when a welcome
        // changes it (a central rolled back); the room's claims open and close with it (its gate is read each step)
        this.centralSeatClaims = m.on;
        return;
      case 'updatePending':
        if (this.pending !== m.pending) this.log({ level: 'info', msg: m.pending ? 'host update pending: the match closes at its end' : 'host update no longer pending', game: this.record.game });
        this.pending = m.pending;
        return;
      case 'toldRefresh': {
        // A seat's re-token (its reconnect, SA-6c) is coming: every seat's pair as central holds it now, into the cache before
        // that hello's seat tells them -- the bridge re-reads them at every hello (`tellSeats`), the newest stamp winning.
        // SA-7c3 (SA.R20; simulation track, the tell's timing): over a real link the refresh can come after that hello
        // (`tellIfLate`): then the hello's tell went out with the older pairs, and they are told again now.
        this.tellIfLate(m.account, m.told);
        return;
      }
      case 'hostChanged':
        // Central's own hand-over mirrored (`bridge.ts:461-466`). FF-2 (FF.R11): an FF lobby has no session master to hand on.
        if (this.ended || this.host === m.host || this.kept) return;   // OPL: nor an operator's lobby
        this.hostHeldUntil = null; this.abandonedAt = null;               // NCW-12: central's own decision ends a hold and its grace
        this.host = m.host;
        this.pre.setHost(m.host);
        this.report();
        this.tell();
        return;
      case 'worldChanged':
        if (m.genericField3 !== undefined) this.gf3 = m.genericField3;
        if (m.weaponRestriction !== undefined && !this.room?.launched) {
          this.weaponRestriction = m.weaponRestriction;
          if (this.room?.setEquipmentLimit(m.weaponRestriction)) this.tell();
        }
        return;
      case 'loadoutChanged':
        this.learn(m.account, 'loadouts', m.loadouts, m.factsSeq);
        return;
      case 'ignoreChanged':
        this.learn(m.account, 'ignore', [...m.ignore], m.factsSeq);
        return;
      case 'muteChanged':
        // MODERATION-CORE (LATER 1682): central's chat gate for the seat -- a muted seat's game line goes nowhere
        if (m.muted) this.muted.add(m.account); else this.muted.delete(m.account);
        return;
      case 'seatsTold':
        this.seatsTold(m);
        return;
      default:
        return;
    }
  }

  /**
   * SA.R20: a round's told pairs (`bridge.ts:306-315` `seatsTold`): only for the room's own match (the `MatchId` guard,
   * its serial and its start); applied whenever it comes -- late (after the next round's start) logged as late (the
   * seat's ruling 7) -- told to every socket as the bridge tells it (`tellSeats`).
   */
  private seatsTold(m: Extract<DownMessage, { t: 'seatsTold' }>): void {
    const room = this.room;
    if (!room || this.ended) return;
    const now = room.currentMatch();
    if (now.serial !== m.match.serial || now.startedAt !== m.match.startedAt) {
      // Dropped whole, its pairs too (as the bridge's guard drops the tell): a stale match's pairs are not cached -- the next
      // join's `admit` carries every seat's pair as central holds it then (the review's finding 1), so nothing waits on them.
      this.log({ level: 'warn', msg: 'seats told for another match than the game room\'s: not sent', game: this.record.game, match: m.match, live: now });
      return;
    }
    for (const t of m.told) this.learn(t.account, 'told', { rating: t.rating, medal: t.medal }, t.factsSeq);
    const round = room.stats().round;
    if (round > m.round) this.log({ level: 'info', msg: 'seats told late', game: this.record.game, round: m.round, now: round });
    this.tellSeats(room, new Map(m.told.map((t) => [t.account, { rating: t.rating, medal: t.medal }])));
  }

  /** Main's one-second sweep: the empty game's safety net (`EMPTY_EXIT_MS`). */
  sweep(now = this.now()): void {
    if (this.lostUntold && !this.ended && !this.pre.launched) this.tell();   // once a second at most, whoever comes and goes
    // NCW-12: the abandon's return held the host role and no player came back within ABANDON_HOST_GRACE_MS_ADAPTATION: the
    // role to a player still a member (NCW-14's hold, entered at the reopen, can have one whose page never left), else
    // `hostGone`'s close `host-gone`, as before the hold
    if (this.hostHeldUntil !== null && !this.ended && now >= this.hostHeldUntil) {
      this.log({ level: 'info', msg: 'the abandon\'s host hold over', game: this.record.game, ms: ABANDON_HOST_GRACE_MS_ADAPTATION });
      this.hostHeldUntil = null;
      this.abandonedAt = null;
      this.hostGone(this.host);
      if (this.ended) return;
    }
    if (this.room && !this.ended) {
      const over = this.line.launchWaitsOver(now);                        // the launch waits for these no longer; their places stay owed
      for (const account of over) this.pre.setAway(account);
      if (over.length > 0) { this.rotationSettled(this.room); this.tell(); }
    }
    // ROTATION-REJOIN-QUEUED: a member whose hello is here, held for the owed sides (`waiting`), is back: his window does
    // not end him as a seat never claimed -- the others' ends let his hello go on, and it settles his pending rejoin
    if (this.room && !this.ended) for (const [account, until] of this.pendingRejoins) if (now >= until && !this.pendingRejoins.waiting(account)) {
      this.pendingRejoins.delete(account);
      const held = this.holds.has(account);
      this.leave(this.room, account);
      if (!held) this.up({ t: 'seatReleased', game: this.game, account, left: true });
    }
    if (this.ended || this.seats.size > 0 || this.holds.size > 0 || this.pendingRejoins.size > 0) return;
    if (this.kept) return;                                                // FF-2 (FF.R3), OPL: central keeps the game; no sweep
    if (now - this.emptySince < EMPTY_EXIT_MS) return;
    this.log({ level: 'warn', msg: 'no seat for EMPTY_EXIT_MS: the game closed', game: this.record.game, ms: now - this.emptySince });
    this.close('idle');
  }

  /**
   * The game ends here (`bridge.ts:468-472`, the room service's `ended`): every seat told 4007, the room dropped (its
   * parks and its recording end), central told why (`gameClosed`), then the process's close handlers. Once.
   */
  close(reason: CloseReason): void {
    if (this.ended) return;
    if (reason === 'drain') this.room?.reportCut();                       // LATER 3498: a match under way gives its 15 back
    this.ended = reason;
    this.pendingRejoins.clear();
    this.bots?.dispose();
    this.ruleHost?.dispose?.();
    // The process may exit from onClose before setImmediate. This queue only forwards up messages, so finish it now.
    this.results.drain();
    this.track = null;
    this.recordings.get(this.generation)?.end();                         // MS-3: a match still open at the game's end, closed abandoned
    const close = reason === 'update' ? SERVER_UPDATE_CLOSE : GAME_ENDED_CLOSE;   // OBF-4: the page's warning and reload
    for (const seat of this.seats.values()) seat.conn.close(close.code, close.reason);
    if (this.room) this.rooms.dropRoom(this.room);
    this.log({ level: 'info', msg: 'game ended', game: this.record.game, reason });
    this.up({ t: 'gameClosed', game: this.record.game, reason });
    this.wakeHellos();                                                    // SA-7c3: a held hello refused (no such game)
    for (const h of this.closed) h(reason);
  }

  // ---- the seat (`bridge.ts:604-655`) ----

  private seatFor(room: Room, who: { accountId: number; name: string; seq: number }, session: string, watch: boolean, host: boolean, side: Side | null, release: () => void, sideFrom?: 'retained' | 'clan'): GameSeat {
    let entry: SeatEntry | null = null;
    let gone = false;
    return {
      ...this.extensions.get(who.accountId),                           // the edition's, under the seat's own members
      room, name: who.name, accountId: who.accountId, host, watch, session, ...(side ? { side } : {}), ...(side && sideFrom ? { sideFrom } : {}),
      // LATER 85: late (+0xcc) as `seated` sets it below, known before the room seats the page -- a takeover the older's.
      late: this.seats.get(who.accountId)?.late ?? this.lateNow(who.accountId),
      seated: (roomId, conn) => {
        // A seat in a game that ended meanwhile: told and closed; its close releases it (`left`).
        if (this.ended || this.room !== room) { conn.close(GAME_ENDED_CLOSE.code, GAME_ENDED_CLOSE.reason); return; }
        const older = this.seats.get(who.accountId);
        // NAMES-MIDDLE (5): one name per seat -- the room's (`Lobby.join`: drawable characters, a suffix where two differ
        // only by case, `uniqueName`), never the account's own where they differ; the lobby list and game chat carry it.
        const name = room.lobby.member(roomId)?.name ?? who.name;
        const moved = this.pendingRejoins.has(who.accountId);                // back from the map before
        const missedEnd = this.line.missedEnd(who.accountId, !!older || moved) && (moved || !this.pre.launched);   // HS-033
        entry = { roomId, conn, name, late: older ? older.late : this.lateNow(who.accountId), loading: older ? older.loading : false };
        this.wordOwed = missedEnd ? conn : null;                             // before anything below decides, and may launch
        this.helloSeq.set(who.accountId, Math.max(this.helloSeq.get(who.accountId) ?? 0, who.seq));   // SA-7c3: never lowered
        this.seats.set(who.accountId, entry);
        this.line.arrived(who.accountId);
        const team = room.lobby.member(roomId)?.team ?? null;
        if ((older || moved) && this.pre.has(who.accountId)) this.pre.setTeam(who.accountId, team);
        else { this.pre.seat(who.accountId, name, team, this.now()); this.act(room, this.pre.seatChanged(this.now())); }   // LOBBY-REDECIDE: a join decides (FUN_002c5830)
        this.pendingRejoins.delete(who.accountId);
        room.serveLine();                                                    // HS-033: before a newcomer's hello goes on
        if (!this.pre.launched) this.act(room, this.bots?.reconcile(this.now()) ?? null);
        else this.act(room, this.bots?.seatQueued(this.now()) ?? null);      // BTL.R8: a queued human takes a CPU's place now; FF-4 (FF.R8): his side's
        this.rotationSettled(room);                                          // LOBBY-READY-DELAY (OT.R129): the last player back decides once
        if (older && older.conn !== conn && room.connOf(older.roomId) === older.conn) older.conn.close(SEAT_FREED_CLOSE.code, SEAT_FREED_CLOSE.reason);
        this.report();
        this.tell();
        this.tellSeats(room);
        room.tellClan(roomId, this.facts.get(who.accountId)?.clan?.value?.tag ?? '');
        // HELD_SIDE_STARTS_NOTHING_ADAPTATION: a start may have waited for this seat. Last, so its page has heard the lobby.
        const action = this.pre.back(who.accountId, this.now());
        this.act(room, action);
        if (action?.kind === 'countdown') this.tell();
      },
      // LOGIN-CRASH (central `accounts.ts` PARKED_SEAT_NOT_HOLDING_ADAPTATION): the seat parked -- reported, so central's
      // takeover no longer counts its hold; a hello that takes it back seats a new entry (not parked).
      parked: () => {
        if (gone || !entry || this.seats.get(who.accountId) !== entry || entry.parked) return;
        entry.parked = true;
        entry.lostAt = this.now();
        this.pre.hold(who.accountId);
        this.lostUntold = !this.pre.launched;
        this.report();
      },
      answered: () => { if (entry) this.line.answered(who.accountId, entry.conn); },
      left: () => {
        if (gone) return;
        gone = true;
        const current = !!entry && this.seats.get(who.accountId) === entry;
        if (current) {
          this.seats.delete(who.accountId);
          if (this.seats.size === 0) this.emptySince = this.now();
          this.leave(room, who.accountId);
        }
        release();
      },
      text: (ev) => {
        if (!entry || this.seats.get(who.accountId) !== entry) return false;
        if (ev.type === 'loaded') { entry.late = false; entry.loading = false; return false; }
        // LATER 64 (as the bridge's): a late seat's READY, its load started -- kept here alone (the room ignores the type).
        if (ev.type === 'lateLoad') { if (entry.late && !this.matchEnded) entry.loading = true; return true; }   // OT.R122 (F1): none past the game's end
        if (ev.type === 'lobbyBots') {
          const caller = entry;
          const current = () => !this.ended && this.room === room && this.seats.get(who.accountId) === caller;
          const respond = (answer: { ok: boolean; action: PreMatchAction } | null) => {
            if (!answer || !current()) return;
            if (answer.ok) this.act(room, answer.action);
            this.tell(answer.ok ? undefined : { conn: caller.conn, reason: 'bots' });
          };
          const answer = this.bots?.requestPrepared(who.accountId, ev.team, ev.setting, () => this.now(), current) ?? { ok: false, action: null };
          if (answer instanceof Promise) void answer.then(respond).catch(() => respond({ ok: false, action: null }));
          else respond(answer);
          return true;
        }
        if (ev.type === 'chat') {
          this.chatLine(room, who, entry, ev.text, ev.team === true);
          return true;
        }
        if (ev.type === 'clanSwap') {
          this.clanSwap(room, who.accountId, entry);
          return true;
        }
        if (ev.type !== 'lobbyReady' && ev.type !== 'switchTeams' && ev.type !== 'launch') return false;
        this.request(room, who.accountId, entry, ev.type);
        return true;
      },
    };
  }

  /**
   * A seat's socket gone (`bridge.ts:664-684`): its lobby seat freed; a host's unstarted game handed on; a launched game
   * with no seat ends; below three, the late seats not yet loaded closed 4007.
   */
  private leave(room: Room, accountId: number): void {
    const player = this.pre.isPlayer(accountId) && !this.pre.isAway(accountId);   // not one the match started without
    const action = this.pre.unseat(accountId, this.now());              // LOBBY-REDECIDE: a freed seat decides (FUN_002c5750)
    if (!this.ended) this.act(room, action);
    if (!this.ended && !this.pre.launched && this.host === accountId) this.hostGone(accountId);
    // `RoomService.releaseSeat` (`bridge.ts:673`): out of the members; central told with the hold's release (ruling 3).
    this.members.delete(accountId);
    const h = this.holds.get(accountId);
    if (h) h.left = true;
    if (this.ended) return;
    // WM.R21 (SWAP_QUEUE_OWNER): the freed seat's oldest asker moves first, before the bots refill it (a no-op launched);
    // LATER 2532 (ROTATION_REJOIN_HOLD_ADAPTATION): never into a place owed to a player still to rejoin
    room.serveLine();                                                      // HS-033: the line before a side change
    const held = this.swapRoom(room);
    this.act(room, runSwapQueue(this.pre, held.room, held.bots, (a) => this.seats.get(a)?.roomId ?? null, this.now()).action);
    if (!this.pre.launched) this.act(room, this.bots?.reconcile(this.now()) ?? null);
    // FF-4 (review F2): the refill's one entry. Every way a seat is freed comes here: the room's own removals (the idle kick,
    // a vote's kick) close the socket, and the server's close calls the seat's `left` (server.ts:1276), which calls this;
    // a parked socket's `left` waits for the park's end (server.ts:1266-1268), the seat still held meanwhile, so no early refill.
    else if (this.ffLobby) this.act(room, this.bots?.humanLeft(this.now()) ?? null);   // FF-4 (FF.R8): one CPU joins his side
    this.pendingRejoins.reread();                                          // FREE-PLACE: then a hello waiting for a place
    this.rotationSettled(room);                                            // LOBBY-READY-DELAY (OT.R129): a pending seat expired or left
    // FF-2 (FF.R3): an FF lobby's match plays on with its CPUs past its last human, and returns to its lobby at its end
    if (this.pre.launched && this.seats.size === 0 && !this.kept) { this.close('empty'); return; }   // OPL: nor an operator's lobby
    // LATER 64 (as the bridge's): whatever the host's state -- outside a launch only a seat still loading from its READY is late.
    if (player && room.lobby.players().length < ABANDON_BELOW_PLAYERS_READING) {
      for (const seat of this.seats.values()) if (seat.late) seat.conn.close(GAME_ENDED_CLOSE.code, GAME_ENDED_CLOSE.reason);
    }
    this.report();
    this.tell();
  }

  /** The host is one of the game's players now: a watcher has no READY and no START, so he hosts nothing (`hostGone`). */
  private hostPlays(): boolean { return this.members.get(this.host)?.join === 0; }

  /**
   * The unstarted game's host gone (`RoomService.hostGone`, `lobby.ts:870-895`, `HOST_SUCCESSOR_READING`): the first player
   * in central's join order whose page is seated here, else the first player in that order; never a watcher, never the
   * leaver. None: the game ends. Else the role passes with no message, every seat told, central told (`hostHandOver`).
   *
   * NCW-12 (product track, `ABANDON_HOST_GRACE_MS_ADAPTATION`): none within the grace of a team-out abandon's reopen --
   * every page's leave in the abandon's return took its account out of `members` (`leave`) -- and the role is held, not
   * the game closed; the first player central admits again takes it (`leaver` null: the `admit` case), the held host
   * himself included -- then central, which still names him, is told nothing. The grace over with nobody back: `sweep`
   * closes the game `host-gone`, as here. NCW-14: `onAbandon` enters the same hold for a host who left while launched.
   */
  private hostGone(leaver: number | null): void {
    const players = [...this.members].filter(([a, m]) => m.join === 0 && a !== leaver).map(([a]) => a);
    const next = players.find((a) => this.seats.has(a)) ?? players[0] ?? null;
    if (next === null) {
      if (leaver === null) return;
      const now = this.now();
      if (this.abandonedAt !== null && now - this.abandonedAt < ABANDON_HOST_GRACE_MS_ADAPTATION) {
        if (this.hostHeldUntil === null) {
          this.hostHeldUntil = this.abandonedAt + ABANDON_HOST_GRACE_MS_ADAPTATION;
          this.log({ level: 'info', msg: 'host gone in the abandon\'s return: the role held for the first player back', game: this.record.game, host: leaver });
        }
        return;
      }
      this.close('host-gone');
      return;
    }
    const held = this.hostHeldUntil !== null, was = this.host;
    this.hostHeldUntil = null;
    if (held) this.abandonedAt = null;                                    // the review's finding 2: a hold resolved ends the grace
    this.host = next;
    this.pre.setHost(next);
    this.report();
    this.tell();
    if (!held || next !== was) this.up({ t: 'hostHandOver', game: this.record.game, host: next });
  }

  /**
   * A seat's game line (`bridge.ts:700-712`): cut, scoped, and sent to the seats its scope reaches that do not ignore the
   * sender. ROUND-CHAT (V21.R15a; a browser adaptation beside OT.R48): in a round (`Room.chatState`) the seats reached are
   * `roundChatReaches`' by each seat's side and life, and the event carries the sender's `round`; outside one, the
   * original's scope as before. A seat over `ROUND_CHAT_RATE_ADAPTATION` has its line dropped silently.
   */
  private chatLine(room: Room, who: { accountId: number; name: string }, entry: SeatEntry, text: unknown, team: boolean): void {
    if (typeof text !== 'string') return;
    const sideOf = (e: SeatEntry): GameChatSide => room.lobby.member(e.roomId)?.team ?? null;
    const scope = gameChatScope(team, sideOf(entry));
    const inRound = room.chatInRound();   // review F5: the room's round, never the sender's membership (fails closed)
    const seatOf = (e: SeatEntry): RoundChatSeat => ({ side: sideOf(e), alive: room.chatState(e.roomId)?.alive === true });
    const sender = seatOf(entry);
    const reached = [...this.seats]
      .filter(([, e]) => inRound ? roundChatReaches(sender, team, seatOf(e)) : gameChatReaches(scope, sideOf(e)))
      .map(([accountId]) => accountId);
    // `ChatService.gameLine` (`chat.ts`): `filtered` -- the cut, no filter (`CHAT_FILTER_PLACEHOLDER`), the cut again -- and
    // `takes` -- SVC-17's `receives`: a receiver whose ignore list holds the sender takes nothing.
    if (this.muted.has(who.accountId)) return;                            // MODERATION-CORE: central's mute (`muteChanged`), silently
    const cut = chatCut(text);
    const message = cut === null ? null : chatCut(cut);
    if (message === null) return;
    if (!this.chatRate.take(who.accountId, this.now())) return;
    const to = reached.filter((r) => r !== who.accountId && !(this.facts.get(r)?.ignore?.value ?? []).includes(who.accountId));
    const event: Extract<ServerEvent, { type: 'chat' }> = {
      type: 'chat', sender: entry.roomId, name: entry.name, text: message, ...(scope !== GAME_CHAT_SCOPE.all ? { team: true as const } : {}),   // NAMES-MIDDLE (5): the room's name
      ...(inRound ? { round: { side: sender.side, dead: sender.side === null || !sender.alive } } : {}),
    };
    const wire = JSON.stringify(event);
    for (const r of to) this.seats.get(r)?.conn.send(wire);
    if (inRound) entry.conn.send(wire);   // RC (V21.R15a): a round line back to its sender, as the server judged it
  }

  /** A game-lobby request (`bridge.ts:715-730`). */
  private request(room: Room, accountId: number, entry: SeatEntry, kind: 'lobbyReady' | 'switchTeams' | 'launch'): void {
    if (this.mapLoading()) {
      if (this.nextMap && !this.rotating) this.rotate();
      // LOBBY-READY-DELAY (OT.R129 amended, `LOBBY_AFTER_MATCH_FREE_OWNER`; a departure on the owner's word; central
      // `bridge.ts`'s mirror): in the returned lobby READY and SWITCH TEAMS are taken in the rotation's gap, every decision
      // held (`PreMatch.holdLaunch`) until the new room is in place and every player is back (`rotationSettled`); START
      // stays refused, as everything does where no hold stands (no return, or a rotation that could not start)
      if (kind === 'launch' || !this.pre.afterMatch || !this.pre.launchHeld) { this.tell({ conn: entry.conn, reason: 'map-loading' }); return; }
    }
    const now = this.now();
    const roomIdOf = (a: number): number | null => this.seats.get(a)?.roomId ?? null;
    // LATER 2532 (ROTATION_REJOIN_HOLD_ADAPTATION): a side's places owed to its players still to rejoin count as taken, for
    // the switch and the queue's step alike
    const held = this.swapRoom(room);
    let answer: PreMatchAnswer;
    if (kind === 'lobbyReady' && this.ffFilling) answer = { ok: false, reason: 'gate', action: null };   // FF-8 review F2: as the READY gate, not yet open
    else if (kind === 'lobbyReady') answer = this.pre.ready(accountId, now);
    else if (kind === 'launch') answer = this.pre.forceLaunch(accountId, now);
    // WM.R21 (SWAP_QUEUE_OWNER): today's switch (LOBBY-REDECIDE, FUN_002c57d0), else -- the far side full -- the ask queued
    // or cancelled; `sides` as before where the queue is off
    else answer = switchOrQueue(this.pre, held.room, held.bots, accountId, roomIdOf, now);
    // WM.R21: the queue's step after every request -- a countdown called off lets it run; a no-op with nothing queued
    const step = runSwapQueue(this.pre, held.room, held.bots, roomIdOf, now);
    // Review (b) 2: the reconcile's own action (its launch) is acted on, never dropped.
    const botAction = (answer.ok && kind === 'switchTeams') || step.moved.length ? this.bots?.reconcile(now) ?? null : null;
    for (const action of actionsInOrder(answer.action, step.action, botAction)) this.act(room, action);   // WM.R21: in decision order
    this.tell(answer.ok ? undefined : { conn: entry.conn, reason: answer.reason ?? 'refused' });
  }

  /** The host's FINISH of "Alternate teams" (`bridge.ts:741-748`). */
  private clanSwap(room: Room, accountId: number, entry: SeatEntry): void {
    let answer = this.pre.askSwap(accountId);
    if (answer.ok) {
      if (room.swapSides()) {
        // OT.R129's guard (`LOBBY_AFTER_MATCH_FREE_OWNER`): the swap's own decision (the launch it lets go) taken, unless
        // the bots' reconcile's is the launch (`bridge.ts`'s clan swap does the same)
        const swapped = this.pre.swapSides(accountId);
        // BOTS-LAND (the area (b) re-read's finding 2): the bots' reconcile's decision taken, as after a SWITCH TEAMS
        const botAction = this.bots?.reconcile(this.now()) ?? null;
        this.act(room, botAction?.kind === 'launch' ? botAction : swapped ?? botAction);
      } else {
        answer = { ok: false, reason: 'sides', action: null };
        this.act(room, this.pre.seatChanged(this.now()));                 // OT.R129's guard let go at the ask: decide again
      }
    }
    this.tell(answer.ok ? undefined : { conn: entry.conn, reason: answer.reason ?? 'refused' });
  }

  /**
   * FF-5 (product track, a server adaptation: the original has no server-owned lobby; plan
   * 2026-10-27-ff-respawn-247-lobby.md FF.R9.2-R9.3): each room step of an FF lobby before its launch, the CPUs whose
   * READY delay has run out ready (`PreMatch.readyCpus`) and the launch or countdown it makes is taken, the pages told.
   * Called for a flagged game only.
   */
  private ffCpusReady(): void {
    const room = this.room;
    if (!room || this.ended || this.pre.launched) return;
    const answer = this.pre.readyCpus(this.now());
    if (!answer.ok) return;
    this.act(room, answer.action);
    this.tell();
  }

  /**
   * OT.R129's guard at its lapse (the WM-2 re-review's S1; `PreMatch.swapLapse`): each room step before the launch, once the
   * "Alternate teams" swap hold reaches `READY_GATE_AFTER_MATCH_MS_READING` after the return unasked, the host's decision is
   * taken -- the launch a lobby READY before the lapse makes -- and the pages told. Once a return; O(1) while no hold stands.
   */
  private swapLapsed(): void {
    const room = this.room;
    if (!room || this.ended || this.pre.launched) return;
    const action = this.pre.swapLapse(this.now());
    if (!action) return;
    this.act(room, action);
    this.tell();
  }

  /** The pre-match state's action on the room (`bridge.ts:750-757`). */
  private act(room: Room, action: PreMatchAction): void {
    if (!action) return;
    if (action.kind === 'cancel') { room.cancelLaunch(); return; }
    const seconds = action.kind === 'launch' ? 0 : action.seconds;
    const ok = room.launched ? room.launch(seconds) : room.launchStored(seconds, this.storedLoadouts(room));
    if (!ok) this.log({ level: 'warn', msg: 'launch refused', game: this.record.game });
  }

  /**
   * `STORED_LOADOUT_AT_LAUNCH_ADAPTATION` (`bridge.ts:764-773`): each seat's stored record for the map and its side now,
   * from the cache (the token's seeds, `loadoutChanged`); none in a weapon-restricted game (GameStats byte 5).
   */
  private storedLoadouts(room: Room): Map<number, ArmoryProfile | null> {
    const out = new Map<number, ArmoryProfile | null>();
    if (this.weaponRestriction !== 0) return out;
    for (const [accountId, seat] of this.seats) {
      const team = room.player(seat.roomId)?.team;
      if (team !== 'seal' && team !== 'terrorist') continue;
      const loadouts = this.facts.get(accountId)?.loadouts?.value ?? [];
      out.set(seat.roomId, (loadouts.find((l) => l.side === team)?.profile ?? null) as ArmoryProfile | null);
    }
    return out;
  }

  /** The room's options from the record (`bridge.ts:808-864` `roomOptions`). */
  private roomOptions(generation = this.generation): Partial<RoomOptions> {
    const r = this.record;
    return {
      rules: this.respawnRules && (r.rulesSet & RULES_SET_ALLOW_RESPAWN) !== 0 ? 'respawn' : 'classic', heldLaunch: true, fixedNames: true, lobbyPark: true,   // LATER 752: a game lobby parks a dropped seat (LOBBY_PARK_MS_ADAPTATION)
      ...(this.ruleHost ? { ruleHost: this.ruleHost } : {}),
      // RESPAWN-LONE-START (the owner's departure, RESPAWN_LONE_START_ADAPTATION): the room's side of the lone launch -- a
      // game lobby's room, never the FF 24/7 lobby's (its launch stays its own)
      ...(this.ffLobby ? {} : { loneStart: true }),
      // FF-5 (FF.R9.2): the FF lobby's CPU READYs; OT.R129's swap hold's lapse re-decided (the WM-2 re-review's S1)
      beforeStep: () => { this.bots?.step(); if (this.ffLobby) this.ffCpusReady(); this.swapLapsed(); },
      countdownOver: () => { if (this.pre.countdownOver()) return true; this.tell(); return false; },   // HELD_SIDE_STARTS_NOTHING_ADAPTATION
      beforeRoundStart: (newMatch) => { const hadBots = !!this.bots?.ids().length; this.bots?.beforeRound(newMatch, this.now()); if (hadBots || this.bots?.ids().length) this.tell(); },
      botReplacementSlots: () => this.bots?.replacementSlots() ?? {},
      ...(this.ffLobby ? { humanJoinSide: () => this.bots?.ffJoinSide() } : {}),
      // LATER 1800 (TOO_MANY_PLAYERS_LINE_ADAPTATION, an operator's instrument with no original): one line at each "Too many
      // players" refusal -- the room's counts, the rejoins still pending, the time since the rotation; nothing of the player
      onTooManyPlayers: (facts) => {
        if (generation !== this.generation) return;
        const now = this.now();
        let pendingRejoins = 0;
        for (const until of this.pendingRejoins.values()) if (until > now) pendingRejoins++;
        this.log({ level: 'info', msg: 'too many players', game: this.record.game, map: this.room?.map.stem ?? this.record.map, ...facts,
          pendingRejoins, sinceRotationMs: this.rotatedAt === null ? null : now - this.rotatedAt });
      },
      allowFriendlyFire: (r.rulesSet & RULES_SET_FRIENDLY_FIRE) !== 0,
      // LATER 1971 (MOD-MUTE-COVERS-VOICE, an operations adaptation): central's mute (`muteChanged`) refuses the seat's voice too
      voiceMuted: (seat) => { const account = this.accountOfSeat(seat); return account !== null && this.muted.has(account); },
      maxPlayers: r.playerSeats, maxSpectators: r.spectatorSlots,
      eqLimit: this.weaponRestriction,
      ...(r.bans ? { bans: r.bans } : {}),                              // ROOM-BANS: the record's (the room reads them)
      maxRounds: r.rounds, roundSeconds: r.roundSeconds,
      loadBarrierS: LOAD_BARRIER_TIMEOUT_PLACEHOLDER,
      onLoadHold: () => { this.bots?.loaded(); this.launchedNow(); },
      // IP3 (card bbXnSJNH; a measurement instrument, `RoomOptions.onLoadEvent`): each step of the launch's load hold logged
      // (ticks at the room's `TICK_HZ`, 60 Hz), so a slow seat's load against round 1's start reads off the host's log.
      onLoadEvent: (e) => { this.log({ level: 'info', msg: `load ${e.kind}`, game: this.record.game, ...e }); },
      // BOTS-LAND (the area (b) re-read's finding 1): with bots, the game reported again once the round runs, so its report
      // names the match under way (`match`, sent only while a round runs) with its CPUs -- the launched report at the load
      // hold comes before round 1 -- and central's refusal of a bot match's results has its serial (`Placement.noteBots`)
      // LCM-3: and every game at each round's start, so its live report names the round now (`liveReportOf`)
      onRoundStart: (round) => { if (round === 1) { this.launchedNow(); this.launchRoster.clear(); this.resultsDropLogged = false; } this.roundStarted(round); this.report(); this.recordings.get(generation)?.onRoundStart(round); },
      handOver: { roomId: r.game, accountOf: (seat) => this.accountOfSeat(seat) },
      hostSeat: () => (this.kept ? null : this.seats.get(this.host)?.roomId ?? null),   // LATER 3178: BREACH_POINT_HOST_ADAPTATION
      onRoundOver: (report) => {
        // OT.R122 (ui `LATE_SEAT_MATCH_ENDING_OWNER`, the owner's ruling; an adaptation, as central's bridge): at the game's
        // end a late seat still loading from its READY is late no more -- the page returns it to the game lobby then, so
        // LATER 64's keep (the original's +0xcc to its load's end) would abandon it in the lobby (4007) and mark its next hello late
        if (report.matchOver && generation === this.generation) {
          this.matchEnded = true;
          for (const seat of this.seats.values()) if (seat.loading) { seat.late = false; seat.loading = false; }
        }
        this.recordings.get(generation)?.onRoundOver(report);          // MS-3 (MS.R3, MS.R4): every match recorded, before BTL.R10's return
        if (generation === this.generation) this.report();               // LCM-3: the round's wins on the live report
        // BTL.R10 (supersedes BTL.R7): a match that had a CPU or a bot setting at any point sends no result (central
        // refuses it too: the bridge's own check, and split-mode `noteBots` from the report's `unranked`).
        if (this.bots?.unranked) {
          // LATER 1586 (an operator's instrument): the drop said once a match in the journal; the return itself unchanged
          if (!this.resultsDropLogged) {
            this.resultsDropLogged = true;
            this.log({ level: 'info', msg: 'results not sent: a bot setting was on (BTL.R10)', game: this.record.game, round: report.round });
          }
          return;
        }
        this.noteResults(report);
        this.results.enqueue(report.results);
      },
      onRemoved: (seat) => {
        const account = this.accountOfSeat(seat);
        if (account !== null) this.up({ t: 'voteBan', game: r.game, account });
      },
      // SEAT_CLAIM_ADAPTATION (a service adaptation with no original; the owner's word, 2026-11-24; `bridge.ts`'s twin): a
      // watcher's claim taken in the lobby and in the match (HS-033), never in a clan game (the game's GF3 as it stands, `gf3`).
      // Only for a central that takes the promotion (`centralSeatClaims`, the supervisor's word of its welcome).
      waitingLine: this.line,
      seatClaims: () => this.centralSeatClaims && !isClanGame(this.gf3),
      mayPlay: (seat) => { const account = this.accountOfSeat(seat); return account === null || !this.watchOnly.has(account); },   // HS-033
      // SEAT_CLAIM_ADAPTATION: a seat the room's queue made a player -- its side in the pre-match, and central told
      // (`seatPlaying`: the account a player in the game's record and its ever-held set, so its reconnect plays).
      onPromoted: (seat, team) => {
        if (generation !== this.generation) return;
        const account = this.accountOfSeat(seat);
        if (account === null) return;
        const member = this.members.get(account);
        if (member && member.join !== 0) this.members.set(account, { ...member, join: 0 });   // its reconnect here plays
        if (this.pre.has(account)) this.pre.setTeam(account, team);
        if (this.room) this.act(this.room, this.pre.seatChanged(this.now()));   // HS-033: before the launch, as a join decides
        this.up({ t: 'seatPlaying', game: r.game, account });
        this.report();
        this.tell();
        if (this.room) this.tellSeats(this.room);                 // SVC-07c: the new player's pair, as at a seat's join
      },
      onDemoted: (seat) => {                                               // HS-033: in the line now, no place owed to him at the next map
        const account = generation === this.generation ? this.accountOfSeat(seat) : null;
        if (account !== null) this.pre.setTeam(account, null);
      },
      // SEAT_CLAIM_TAKE_DELAY_MS_ADAPTATION (`bridge.ts`'s twin; a fresh review's finding, 2026-11-25): a seat held for a
      // claim -- central told at the hold (`seatPlaying`, idempotent there), so its record counts the seat a player's and
      // admits no joiner to it while the room holds it; the rest follows at its promotion.
      onSeatHeld: (seat) => {
        if (generation !== this.generation) return;
        const account = this.accountOfSeat(seat);
        if (account === null) return;
        const member = this.members.get(account);
        if (member && member.join !== 0) this.members.set(account, { ...member, join: 0 });
        this.up({ t: 'seatPlaying', game: r.game, account });
      },
      // SEAT_CLAIM_ADAPTATION: a claim queued behind a full room -- a CPU yields to it, as to a queued joiner (BTL.R8).
      onClaimQueued: () => {
        if (generation !== this.generation || !this.room) return;
        this.act(this.room, this.bots?.seatQueued(this.now()) ?? null);
      },
      onAbandon: () => {
        if (!this.pre.launched || this.ended || generation !== this.generation) return;
        const room = this.room;
        if (!room || room.lobby.players().length < ABANDON_BELOW_PLAYERS_READING) { this.close('abandoned'); return; }
        for (const seat of this.seats.values()) seat.late = seat.late && seat.loading;   // LATER 64: a loading seat keeps +0xcc
        this.matchEnded = false;                                          // OT.R122: the lobby again
        this.pre.matchAbandoned(this.now());                              // OT.R129: the same game back in its lobby, no waits
        this.abandonedAt = this.now();                                    // NCW-12: the pages' return begins (`hostGone`)
        // NCW-14 (folded into NCW-12): a host whose leave came while launched -- his side's, before the abandon, so `hostGone`
        // never ran -- is no player now: the same hold, the first player admitted taking the role (an FF lobby has no host)
        if (!this.kept && !this.hostPlays()) this.hostHeldUntil = this.abandonedAt + ABANDON_HOST_GRACE_MS_ADAPTATION;
        if (this.ffLobby) { this.bots?.ffNormalize(); this.act(room, this.bots?.reconcile(this.now()) ?? null); }   // FF-5 (FF.R9.1): normalized once
        this.bots?.returnedToLobby(this.now());
        this.report();
        this.tell();
      },
      // OBF-4: at the match's end with this host's update pending, the game closed in place of the return (and its rotation)
      closeAtMatchEnd: () => {
        if (this.ended) return true;
        if (!this.pending || generation !== this.generation) return false;
        this.close('update');
        return true;
      },
      onMatchReturn: () => {
        if (!this.pre.launched || this.ended || generation !== this.generation) return;
        // OT.R122 (the review's F1, a belt; was LATER 64's keep of a loading seat's +0xcc): every seat not loaded is late no more
        for (const seat of this.seats.values()) { seat.late = false; seat.loading = false; }
        this.matchEnded = false;
        // A host who left while launched (come back to watch since, or not) handed nothing on (`leave` asks `hostGone` of an unlaunched game only): the role passes
        // here as his leave from the lobby would pass it. Before `matchReturned`, which names the swap due by the host there is.
        if (!this.kept && !this.hostPlays()) {
          this.hostGone(this.host);
          if (this.ended) return;
        }
        this.pre.matchReturned(this.now());
        if (this.room) this.line.matchEnded(this.room, (seat) => this.accountOfSeat(seat));   // HS-033
        if (this.ffLobby && this.room) { this.bots?.ffNormalize(); this.act(this.room, this.bots?.reconcile(this.now()) ?? null); }
        this.bots?.returnedToLobby(this.now());
        const next = nextRotation(this.playlist, this.rotation), stem = this.playlist[next.index]!;
        // DAY-6: the same map at another variant is a new room too (`rotate`); an unflagged record's variants are both null
        if (stem !== this.record.map || this.variantAt(next.index) !== this.variantAt(this.rotation.index)) this.nextMap = stem;
        else { this.rotation = next; this.record.rotation = next; }
        this.report();
        this.tell();
        if (this.nextMap) this.rotate();
      },
    };
  }

  /**
   * MS-3 (the match stats plan; MS.R3, MS.R4, MS.R6; product track, an adaptation): a room's options with its match
   * record -- the recorder handed to the room as its `recorder` (an observer of the broadcast stream, as the replay
   * recorder: PT.R2), the game's round hooks above driving it (`matchRecording`). Nothing is sent unless the process
   * was told `matchRecords` (central's hello flag); the results path (`onRoundOver`'s hand-over, BTL.R10) is untouched.
   * A server with `REPLAYS_DIR` keeps this recorder beside its own file's (`server.ts` `recording`, `teeRecorder`).
   */
  private recorded(opts: Partial<RoomOptions>, generation: number): Partial<RoomOptions> {
    const record = matchRecording(this.matchSource(opts.variant ?? null), (part) => this.up(part), () => this.matchRecords);
    this.recordings.set(generation, record);
    // LCM-6a: the room's combat observer feeds the record's assists and damage (an adaptation; the room ignores it)
    // WM-DATA (a), protocol 17: the score rows' assists read from this record (one count; a product adaptation)
    // LATER 1974 (OT.R186, the owner's divergence, R427 / R505): and the assisters of each death, whom the room pays
    // ASSIST_SCORE_OWNER -- a real score point, carried as any score in the rows, parts and close this record sends
    return { ...opts, recorder: record.stream, onCombatApplied: (a, t, h, hit) => record.combatApplied(a, t, h, hit), assistsOf: (id) => record.assistsOf(id), assistersAt: (v, k) => record.assistersAt(v, k) };
  }

  /**
   * MS-3: what the match record asks of this game -- its room now, its record, its seats' accounts. DAY-VARIANT-STATS: the
   * variant the recorded room is made with (`RoomOptions.variant`, `variantOption`), beside the stem; null for a plain room.
   */
  private matchSource(variant: MapVariant | null): RoomStreamSource {
    return {
      game: this.record.game,
      match: () => this.room?.currentMatch() ?? { serial: 0, startedAt: 0 },
      map: () => this.record.map,
      variant: () => variant,
      gameType: () => this.room?.playedType ?? 0,                     // DGR A1 (OT.R137): the type the room plays
      settings: () => ({
        roundSeconds: this.record.roundSeconds, maxRounds: this.record.rounds, friendlyFire: (this.record.rulesSet & RULES_SET_FRIENDLY_FIRE) !== 0,
        maxPlayers: this.record.playerSeats, teamSize: TEAM_SIZE, eqLimit: this.weaponRestriction,
      }),
      lobbyName: () => '',                                              // not on the host: the lobby's name is central's
      host: () => (this.kept ? '' : String(this.host)),
      accountOf: (id) => { const a = this.accountOfSeat(id); return a === null ? null : String(a); },
      seats: () => {
        const bots = new Set(this.bots?.ids() ?? []);
        return (this.room?.lobby.players() ?? []).flatMap((m) => ((m.team === 'seal' || m.team === 'terrorist') && !this.room?.goneSinceLobby(m.id))
          ? [{ id: m.id, name: m.name, team: m.team, ...(bots.has(m.id) ? { bot: true } : {}) }] : []);
      },
      gone: (id) => this.room?.goneSinceLobby(id) === true,
      now: () => this.now(),
    };
  }

  private accountOfSeat(seat: number): number | null {
    for (const [accountId, entry] of this.seats) if (entry.roomId === seat) return accountId;
    return null;
  }

  private matchTrack(): MatchTrack {
    this.track ??= { playersAtStart: 0, sides: { seal: 0, terrorist: 0 }, matchStart: { seal: [], terrorist: [] }, roundStart: { seal: [], terrorist: [] } };
    return this.track;
  }

  /**
   * A round's start (`bridge.ts:877-889`). SA-8b: the same seats' accounts by side, in the same loop -- the round's start
   * list, and at round 1 the match's (what the game already reads at the round's start; the room is not asked anything
   * more).
   */
  private roundStarted(round: number): void {
    const track = this.matchTrack();
    const sides = { seal: 0, terrorist: 0 };
    const lists: SideLists = { seal: [], terrorist: [] };
    for (const [accountId, seat] of this.seats) {
      const team = this.room?.goneSinceLobby(seat.roomId) ? null : this.room?.player(seat.roomId)?.team;
      if (team === 'seal' || team === 'terrorist') { sides[team]++; lists[team].push(accountId); }
    }
    lists.seal.sort((a, b) => a - b);
    lists.terrorist.sort((a, b) => a - b);
    track.sides = sides;
    track.roundStart = lists;
    if (round === 1) {
      track.playersAtStart = this.room?.playersInMatch() ?? sides.seal + sides.terrorist;
      track.matchStart = { seal: [...lists.seal], terrorist: [...lists.terrorist] };
    }
  }

  /** A round's report noted with its game (`bridge.ts:896-913`); the password the record's (it never changes after the create). */
  private noteResults(report: RoundOverReport): void {
    const track = this.matchTrack();
    // Each account's kills this round: the room's own count (`RoundOverSeat.roundKills`). Not `kills` less the seat id's
    // last: a takeover seats the same person under a new id with its row, match kills and all (TAKEOVER_ROW_READING), so
    // that difference was the match's -- game 3350's "19 kills in a round against 8 seated", dead-lettered (2026-11-03).
    const roundKills: Record<string, number> = {};
    for (const seat of report.seats) {
      const account = this.accountOfSeat(seat.id);
      if (account !== null) roundKills[String(account)] = seat.roundKills;
    }
    if (!report.results?.length) return;
    const password = this.record.password;
    const signals = this.roundData(report, (seat) => this.accountOfSeat(seat));
    const copy = (l: SideLists): SideLists => ({ seal: [...l.seal], terrorist: [...l.terrorist] });
    // OT.R85 (LATER 1573; the owner's rule, product track): at round 1's report the humans on a side at its end counted
    // too, the greater kept for the match -- central's own count (`hostResults.ts`), so its "differ" log stays quiet
    const round1 = report.results.find((r): r is RoomRoundResult => r.kind === 'round' && r.round === 1);
    if (round1) track.playersAtStart = humansCounted(track.playersAtStart, humansOnSides(round1));
    for (const r of report.results) {
      this.handed.set(r, r.kind === 'round'
        ? { playersAtStart: track.playersAtStart, password, roundMs: report.roundMs, roundKills, sidesAtStart: { ...track.sides }, ...(signals ? { signals } : {}) }
        : { playersAtStart: track.playersAtStart, password });
      // SA-8b: the start lists by side -- the match's for both, the round's for a round's result
      this.startsOf.set(r, r.kind === 'round' ? { match: copy(track.matchStart), round: copy(track.roundStart) } : { match: copy(track.matchStart) });
    }
  }

  /** LATER 85 (+0xcc): a seat with no entry is late only in a launched game whose launch roster it was not in (HOTFIX spin-spectate). */
  private lateNow(accountId: number): boolean {
    return this.pre.launched && !this.launchRoster.has(accountId);
  }

  /** The match started (`bridge.ts:916-921`). */
  private launchedNow(): void {
    if (this.pre.launched || this.ended) return;
    this.launchRoster = new Set(this.pre.view(this.now()).seats.map((s) => s.accountId).filter((a) => !this.pre.isAway(a)));   // HOTFIX spin-spectate; one launched without joins late
    this.pre.markLaunched();
    this.abandonedAt = null; this.hostHeldUntil = null;                   // NCW-12 (the review's finding 2): launched again, no abandon's grace
    this.report();
    this.tell();
  }

  /** The game's state to central (`bridge.ts:929-938` `report`): the room's counts, launched, the host, the seats. */
  private report(): void {
    const room = this.room;
    if (!room || this.ended) return;
    const s = room.stats();
    const game: ReportedGame = {
      game: this.record.game, map: this.record.map, rules: s.rules, round: s.round,
      ...(this.playlist.length > 1 ? { rotation: { ...this.rotation } } : {}),
      // OT.R81: a CPU is a player, counted where players are (review (a) 8, (b) 4); `bots` says how many, and `match` the
      // match under way (only while its round runs -- before round 1 the serial is still the last match's), for central's
      // refusal of a bot match's result (BTL.R7, defence in depth).
      players: s.players, spectators: s.spectators,
      // FF-2 (FF.R11): an FF lobby reports no host -- its system account is no session master (and the pipe reads hosts from 1)
      launched: this.pre.launched, host: this.kept ? null : this.host, seats: [...new Set([...this.seats.keys(), ...this.pendingRejoins.keys()])],
      ...(this.bots ? { bots: this.bots.ids().length, ...(room.roundRunning ? { match: room.currentMatch().serial } : {}) } : {}),
      // P537-F1, BTL.R10: the match under way marked unranked (`BotLobby`) -- central's split-mode refusal of the same
      // match, a CPU seated or not (an all-human match launched with a bot setting)
      ...(this.bots?.unranked && room.roundRunning ? { unranked: true as const } : {}),
    };
    // LOGIN-CRASH: the seats parked by an unannounced close (central's `ReportedGame.parked`), when any
    const parked = [...this.seats].filter(([, s]) => s.parked === true).map(([a]) => a);
    if (parked.length > 0) game.parked = parked;
    // LCM-3: the live report (central's live view, the LIVE cards) -- each reported seat's side, the rounds, the next map
    const pre = new Map(this.pre.view(this.now()).seats.map((s) => [s.accountId, s.team]));
    Object.assign(game, liveReportOf({
      room, launched: this.pre.launched, maxRounds: this.record.rounds, playlist: this.playlist, rotation: this.rotation, nextMap: this.nextMap,
      seats: game.seats.map((a) => [a, this.seats.get(a)?.roomId ?? null] as const), preTeam: (a) => pre.get(a),
    }));
    this.up({ t: 'status', game });
  }

  /**
   * Every seat told the game lobby (`bridge.ts:941-953`). HS-033: `wordOwed`, a page back on its kept seat that did not
   * hear its match's end, is told the room's map as `nextMap` in the lobby not launched: it leaves the match for it. Where
   * the new map's match has started without it, or starts by its very return, that word goes first, to this one connection,
   * and the launched view follows: the page loads the map, once. With the first view it is told, whatever that comes from.
   */
  private tell(refused?: { conn: Conn; reason: string }): void {
    this.lostUntold = false;
    const view = this.pre.view(this.now());
    const roomIds = new Map([...this.seats].map(([a, s]) => [a, s.roomId]));
    const held = new Set(view.launched ? [] : this.room?.heldSeats()), awaited = this.line.comingBack();   // LOBBY_COMING_BACK_ADAPTATION
    const event: Extract<ServerEvent, { type: 'gameLobby' }> = {
      type: 'gameLobby', countdown: view.countdown, launched: view.launched,
      ...(view.returned ? { returned: true as const } : {}),              // LOBBY-READY-DELAY (OT.R129): the returned lobby
      ...(view.loneStart ? { loneStart: true as const } : {}),            // RESPAWN-LONE-START: one seat launches a respawn game
      ...(this.nextMap ? { nextMap: this.nextMap } : {}),
      ...(this.room && this.room.equipmentLimit() !== 0 ? { eqLimit: this.room.equipmentLimit() } : {}),
      ...(this.room && hasBans(this.room.roomBans()) ? { bans: bansWire(this.room.roomBans()) } : {}),   // ROOM-BANS
      ...(this.bots ? { botSettings: this.bots.settings() } : {}),
      ...(awaited.length > 0 ? { awaited } : {}),
      seats: view.seats.filter((s) => s.bot || roomIds.has(s.accountId))
        .map((s) => ({ id: s.bot ? -s.accountId : roomIds.get(s.accountId)!, name: s.name, team: s.team, ready: s.ready, host: s.host, readyIn: s.readyIn, ...(s.bot ? { bot: true as const } : {}), ...(s.queued ? { queued: true as const } : {}), ...(!s.bot && held.has(roomIds.get(s.accountId)!) ? { away: true as const } : {}) })),   // WM.R21: the swap queue's mark
    };
    const text = JSON.stringify(event);
    for (const seat of this.seats.values()) {
      const word = seat.conn === this.wordOwed;
      if (word) seat.conn.send(JSON.stringify({ ...event, launched: false, nextMap: this.nextMap ?? this.record.map }));
      if (!word || view.launched) seat.conn.send(seat.conn === refused?.conn ? JSON.stringify({ ...event, refused: refused.reason }) : text);
    }
    this.wordOwed = null;
  }

  /** Every seated player's pair told (`bridge.ts:328-336` `tellSeats`): `told`'s, else the cache's. */
  private tellSeats(room: Room, told?: ReadonlyMap<number, { rating: number; medal: number }>): void {
    const seats: { id: number; rating: number; medal: number }[] = [];
    for (const [account, seat] of this.seats) {
      if (room.lobby.member(seat.roomId)?.role !== 'player') continue;   // SEAT_TOLD_PLAYERS_ONLY_READING
      const pair = told?.get(account) ?? this.facts.get(account)?.told?.value ?? undefined;
      if (pair) seats.push({ id: seat.roomId, rating: pair.rating, medal: publishedMedal(seat.name, pair.medal) });
    }
    if (seats.length > 0) room.tellRatings(seats);
  }

  // ---- the cache and the holds ----

  /** A good token's facts into the cache (SA.R19), each field taken only when its stamp is the newest (ruling 6). */
  private learnToken(claims: GameTokenClaims): void {
    const f = claims.facts;
    const seq = (f as { factsSeq?: number } | undefined)?.factsSeq ?? 0;
    this.learn(claims.acct, 'clan', f?.clan ? { id: f.clan.id, tag: f.clan.tag } : null, seq);
    this.learn(claims.acct, 'told', f?.told ? { rating: f.told.rating, medal: f.told.medal } : null, seq);
    this.learn(claims.acct, 'loadouts', (f?.loadouts ?? []) as SideLoadout[], seq);
    this.learn(claims.acct, 'ignore', [...(f?.ignore ?? [])], seq);
  }

  private learn<K extends keyof Facts>(account: number, key: K, value: NonNullable<Facts[K]>['value'], seq: number): void {
    let f = this.facts.get(account);
    if (!f) this.facts.set(account, (f = {}));
    const have = f[key];
    if (have && have.seq > seq) return;
    (f as Record<string, unknown>)[key] = { value, seq };
  }

  /** SA.R18: a hello or seat holds the account; the first tells central (`seatHeld`). */
  private hold(account: number): void {
    const h = this.holds.get(account);
    if (h) { h.count++; return; }
    this.holds.set(account, { count: 1, left: false });
    this.up({ t: 'seatHeld', game: this.record.game, account });
  }

  /** SA.R18 and the seat's ruling 3: the last hold given back tells central, with whether the seat left the game. */
  private release(account: number): void {
    const h = this.holds.get(account);
    if (!h) return;
    if (--h.count > 0) return;
    this.holds.delete(account);
    if (this.holds.size === 0 && this.seats.size === 0) this.emptySince = this.now();
    this.up({ t: 'seatReleased', game: this.record.game, account, left: h.left });
  }

  /**
   * A token refused for a key this process does not hold: the key document asked again, at most once a
   * `KEYS_WANTED_MIN_MS`. Answers that key's id (SA-7c3: the hello is held for it), or null for a token that names none.
   */
  private unknownKey(token: unknown): string | null {
    if (typeof token !== 'string') return null;
    let kid: unknown;
    try { kid = (JSON.parse(Buffer.from(token.split('.')[0] ?? '', 'base64url').toString('utf8')) as { kid?: unknown }).kid; } catch { return null; }
    if (typeof kid !== 'string' || kid.length === 0 || kid.length > 128 || this.keys.keys.has(kid)) return null;
    const now = this.now();
    if (now - this.keysAskedAt >= KEYS_WANTED_MIN_MS) {
      this.keysAskedAt = now;
      this.up({ t: 'keysWanted', kid });
    }
    return kid;
  }

  /**
   * SA-7c3 (`HELLO_HOLD_MS_ADAPTATION`): a hello held until `ready()` holds -- re-checked at every message down -- or the
   * game ends, or the hold's time passes. Answers whether it became ready (false at the end or the time). Its timer is
   * cancelled on every way out; nothing is held or seated while it waits.
   */
  private holdHello(ready: () => boolean): Promise<boolean> {
    if (this.ended) return Promise.resolve(false);
    if (ready()) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const finish = (ok: boolean): void => { this.held.delete(check); cancel(); resolve(ok); };
      const check = (): void => { if (this.ended) finish(false); else if (ready()) finish(true); };
      const cancel = this.timer(this.holdMs, () => finish(false));
      this.held.add(check);
    });
  }

  /**
   * SA-7c3 (SA.R20; simulation track, the tell's timing; the 7c3 review's F1-F4): `told` taken into the cache, the newest
   * stamp winning, and told at once when they came after a hello of `account`'s -- every stamp below the highest token
   * stamp ever seated for it here (`helloSeq`: central mints the re-token after its `toldRefresh`, `bridge.ts` `retoken`
   * `:408-417`, and the join's token after its `admit`, `:397-398`) -- and a seated player's pair changed. That hello's
   * tell went out with the older pairs; every seat's pair is told again, once, as the bridge's re-read at that hello told
   * them (`bridge.ts:636`, `tellSeats` `:312-320`; only the seated players are told, so only their pairs count). In order
   * -- before any such hello -- nothing is told: the hello's own tell carries them, and a replay with nothing late is
   * unchanged.
   */
  private tellIfLate(account: number, told: readonly ToldWire[]): void {
    const seen = this.helloSeq.get(account);
    const late = seen !== undefined && told.length > 0 && told.every((t) => t.factsSeq < seen);
    let changed = false;
    for (const t of told) {
      const was = this.facts.get(t.account)?.told?.value;
      this.learn(t.account, 'told', { rating: t.rating, medal: t.medal }, t.factsSeq);
      const now = this.facts.get(t.account)?.told?.value;
      const seat = this.seats.get(t.account);
      const player = seat !== undefined && this.room !== null && this.room.lobby.member(seat.roomId)?.role === 'player';
      if (player && (was?.rating !== now?.rating || was?.medal !== now?.medal)) changed = true;
    }
    if (late && changed && this.room && !this.ended) this.tellSeats(this.room);
  }

  /** SA-7c3: every held hello re-checked (a message down, the close). */
  private wakeHellos(): void {
    for (const check of [...this.held]) check();
  }
}

/**
 * LCM-3 (the LIVE cards plan, `docs/plans/2026-11-09-live-cards-and-match-pages.md`; product track, an adaptation): how a
 * live report reads a respawn match's side totals -- each side's players' round points summed over the scoreboard's rows,
 * the very sums the room's `endRound` compares for respawn's winner (`objectives/success2`, research 348 §2), CPUs'
 * rows included. Reading them for a report is the adaptation; nothing of the round changes.
 */
export const RESPAWN_SIDE_TOTALS_ADAPTATION = "each side's players' round points summed, as endRound compares them" as const;

/** LCM-3: what `liveReportOf` reads of a room -- `Room`'s own members, narrowed so a test can stand one in. */
export interface LiveReportRoom {
  readonly wins: { readonly seal: number; readonly terrorist: number };
  stats(): { round: number; rules: string };
  currentMatch(): { serial: number; startedAt: number };
  scoreEvent(): ServerEvent;
  readonly lobby: { member(id: number): { team: Team | null; role: Role } | undefined };
}

/** LCM-3: what a game knows beside its room -- its seats (account, room seat if any), launched, the record's rounds, the playlist. */
export interface LiveReportSource {
  room: LiveReportRoom;
  /** The reported seats, in the report's order: each account and its room seat (null: none yet, a pending rejoin). */
  seats: Iterable<readonly [account: number, roomId: number | null]>;
  /** The pre-match seat's side (null a watcher's), undefined for an account the pre-match does not seat. */
  preTeam: (account: number) => Side | null | undefined;
  launched: boolean;
  maxRounds: number;
  playlist: readonly string[];
  rotation: MapRotation;
  /** The map a finished match already rotates to, if any. */
  nextMap: string | null;
}

/**
 * LCM-3 (product track, an adaptation): the live report's fields from a game's room, the one reading for the host's
 * status (`MatchGame.report`) and the in-process bridge (central `bridge.ts` `GameBridge.liveReport`), so both paths
 * answer the same. Each seat's side is its room member's (a watcher's role `spectator`), else its pre-match seat's, else
 * none. A classic match's rounds are its wins per side (`Room.wins`, the ended rounds only), the round now
 * (`stats().round`) and the wins that end it (`halfRounds`: `mp_half_rounds`, `FUN_002a6c50` L149073, as `isMatchOver`
 * reads it); a respawn match has none (its one round) but its side totals (RESPAWN_SIDE_TOTALS_ADAPTATION). Before the
 * match's first round (unlaunched, or launched and holding for the load) the rounds and totals read 0 and there is no
 * start: the room still holds the last match's until its next starts. The next map: the one a finished match rotates
 * to, else the playlist's next (`nextRotation`), none for a single map.
 */
export function liveReportOf(s: LiveReportSource): Required<Pick<ReportedGame, 'roster' | 'rounds' | 'respawnScore' | 'nextMap' | 'matchStartedAt'>> {
  const { room } = s;
  const roster: LiveRosterSeat[] = [];
  for (const [account, roomId] of s.seats) {
    const member = roomId === null ? undefined : room.lobby.member(roomId);
    if (member) { roster.push({ seat: account, team: member.team, spectator: member.role === 'spectator' }); continue; }
    const team = s.preTeam(account);
    roster.push({ seat: account, team: team ?? null, spectator: team === null });
  }
  const stats = room.stats();
  const begun = s.launched && stats.round >= 1;
  let rounds: ReportedGame['rounds'] = null, respawnScore: ReportedGame['respawnScore'] = null;
  if (stats.rules === 'respawn') {
    respawnScore = { seal: 0, terrorist: 0 };
    const ev = begun ? room.scoreEvent() : null;
    if (ev?.type === 'score') for (const row of ev.rows) if (row.team === 'seal' || row.team === 'terrorist') respawnScore[row.team] += row.roundScore ?? 0;
  } else {
    rounds = begun
      ? { seal: room.wins.seal, terrorist: room.wins.terrorist, current: stats.round, toWin: halfRounds(s.maxRounds) }
      : { seal: 0, terrorist: 0, current: 0, toWin: halfRounds(s.maxRounds) };
  }
  const nextMap = s.nextMap ?? (s.playlist.length > 1 ? s.playlist[nextRotation(s.playlist, s.rotation).index] ?? null : null);
  return { roster, rounds, respawnScore, nextMap, matchStartedAt: begun ? room.currentMatch().startedAt : null };
}

/**
 * FF-2 (product track, a server adaptation; plan 2026-10-27-ff-respawn-247-lobby.md FF.R3, review F2): an FF lobby whose
 * room `RoomBots.for` refused (the map, the rules or this host's navigation) -- its boot fails, `main.ts` answers
 * `bootFailed` with `FF_BOOT_REFUSED_REASON`, which operators read in central's log and the seeder's back-off line.
 */
export const FF_BOOT_REFUSED_REASON = "FF lobby: the room's CPU gates refused (map/rules/navigation)";
export class FfLobbyRefused extends Error {
  constructor() { super(FF_BOOT_REFUSED_REASON); this.name = 'FfLobbyRefused'; }
}
