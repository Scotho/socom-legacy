import { explicitPlaylist, nextRotation, MAP_ROTATION_CLOSE, MAP_REJOIN_MS_ADAPTATION, PendingMapRejoins, type MapRotation } from '../../match/src/playlist';
import { bansWire, hasBans } from '../../viewer/src/roomBans';
import { randomBytes } from 'node:crypto';
import { RoomBots, warmBotNavigation } from '../../match/src/roomBots';
import { BOT_MAPS, botGatesAdmit } from '../../match/src/botGates';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname } from 'node:path';
import type { ClientEvent, ServerEvent } from '../../viewer/src/sim';
import { RESPAWN_RULES_ENABLED, SEAT_HOLD_MS_ADAPTATION } from '../../viewer/src/net/protocol';
import { AccountGetIdService } from './accountGetId';
import { ClanInviteNotices } from './clanInviteLive';
import { AccountService, OWED_SAID_EVERY } from './accounts';
import { isGuestId } from './guestId';
import { accountHandler } from './accountHttp';
import type { SeatExtension } from '../../match/src/seatExtension';
import type { Entry, EntryRules, HostMarks, LinksOf, Marks, Mounts, RegistrationRule, RoundRecorder, Rounds } from './edition';
import { ClanService, PLAYER_STATUS, clanHandler, seatClanTag, seatClanTagText } from './clans';
import { clanInvitationsHandler } from './clanInvitations';
import {
  ChatRateLimit, ChatService, GAME_CHAT_SCOPE, chatCut, gameChatReaches, gameChatScope, roundChatReaches, type GameChatSide, type RoundChatSeat,
} from './chat';
import { FriendService } from './friends';
import { IgnoreService } from './ignore';
import { LadderService, MAIN_MENU_PRESENCE_PLACEHOLDER, publishedMedal, roomPresence } from './ladder';
import {
  PreMatch, clanAffiliation, clanSide, gameClanId, hostClanSide, isClanGame, type ClanSeat, type PreMatchAction, type PreMatchAnswer, type Side,
} from '../../match/src/gameLobby';
import { actionsInOrder, rejoinHeld, rejoinPlacesFull, runSwapQueue, switchOrQueue, type SwapBots, type SwapRoom } from '../../match/src/swapQueue';
import {
  GAME_STATS_HEX_LENGTH, JOIN_TYPE, LOBBY_STATUS, RANK_TIER_UNRANKED_READING, RULES_SET, RoomService, SECURITY_LEVEL, WORLD_STATUS, gameStatsD, levelStem,
  type GameReport, type JoinGameReply, type JoinGameRequest, type LiveReport, type LobbyEvent, type LobbyPlayer,
} from './lobby';
import { liveReportOf } from '../../match/src/game';
import { MAP_VARIANTS, type MapVariant } from '@s2u/archive/mapNames';
import { RESPAWN_MAX_ROUNDS, RESPAWN_ROUND_SECONDS } from '../../viewer/src/net/rules';
import { bearerIdentify, lobbyHandler } from './lobbyHttp';
import { modernHandler } from './modernHttp';
import { loadoutHandler } from './loadoutHttp';
import { OwnerFieldsService } from './ownerFields';
import { PlayerInfoService } from './playerInfo';
import { CLOSED_CLAN_GAME, DEFAULT_OPTIONS, variantOption, type Conn, type Room, type RoomOptions, type RoundOverReport } from '../../match/src/room';
import { matchRecording, type RoomStreamSource } from '../../match/src/stats/matchRecord';
import { TEAM_SIZE } from '../../viewer/src/net/lobby';
import type { GameJoin, GameJoinAnswer, GameSeat, MapSeat } from '../../match/src/server';
import type { LoadoutProfile, LoadoutSide, ServiceStore } from './serviceStore';
import { RESULTS_PUMP_SLICE_MS_ADAPTATION, ResultsWorker, seatToldOf, type ResultGame, type SeatTold } from './stats/results';
import { ResultsQueue, type HandOver, type RoomRoundResult } from '../../match/src/stats/roomResults';
import { WaitingLine } from '../../match/src/waitingLine';
import { humansCounted, humansOnSides } from '../../match/src/stats/ladderHumans';
import type { CentralLinkOptions, LinkMatchRecords } from './controlLink';
import { Directory, type HostStore, type ReleaseGrace } from './directory';
import {
  GAME_TOKEN_ISSUER, GameTokens, RETOKEN_STATUS, SEAT_HELD_ELSEWHERE_STATUS_ADAPTATION, keysHandler,
} from './gameToken';
import type { DeployState } from './deployAnnounce';
import { Placement, roomPingDoor, zeroRounds } from './placement';
import { HostResults, hostLineCheck } from './hostResults';
import { HostCounters } from './hostMetrics';
import { HostedReplays, replayGrantHandler } from './replays';
import { RoomPasses, roomAdmits, roomPassHandler } from './roomPass';
import { forgeLayoutDigest, forgeLayoutHandler } from './forgeLayout';
import type { ForgeHosts } from './forgeLobby';
import { FactsClock } from './factsSeq';
import type { Notices } from './notices';
import {
  ABANDON_BELOW_PLAYERS_READING, GAME_ENDED_CLOSE, LOAD_BARRIER_TIMEOUT_PLACEHOLDER, SEAT_FREED_CLOSE,
} from '../../match/src/gameRules';
import { TicketKeys, type KeyStore } from './tickets';

/**
 * SA-7a (the server split; the seat's ruling 2): the game half's closes, readings and placeholders live in
 * `packages/match/src/gameRules.ts`, the one source the match process (`game.ts`) and this bridge read; re-exported here
 * unchanged, so every importer of the bridge reads the same names.
 */
export {
  ABANDON_BELOW_PLAYERS_READING, ABANDON_LATE_JOINER_READING, ABANDON_TRIGGER_READING, ABANDONED_TO_LOBBY_PLACEHOLDER, CLAN_SWAP_CLIENT_KIT_READING,
  GAME_ENDED_CLOSE, HOST_SUCCESSOR_READING, LOAD_BARRIER_TIMEOUT_PLACEHOLDER, SEAT_FREED_CLOSE, STORED_LOADOUT_AT_LAUNCH_ADAPTATION,
} from '../../match/src/gameRules';

/**
 * SVC-07a, the bridge up to the match's start (research 159): a game created through the room service (SVC-06,
 * `lobby.ts`) is a match room on the match server, joined by accounts, launched as the original launches it.
 *
 * - **Registration** (§2): the host's world report (`/lobby/world-report`, `worldReport`) names the map; the bridge
 *   makes the game's room for it with the game's limits (`roomOptions`) and lists the game. From then the SERVER is the
 *   host's reporter: on the console the host posts WorldReport0 every 25 s (5 s until it has a map), its world status
 *   staging in the game lobby, active once launched, closed at the end (`FUN_002ef590` D:L191321-191411), its
 *   spectators in GameStats byte 3 (`FUN_002f7c40` D:L196715-196755); here the bridge reports at each change instead
 *   -- staging once the room is loaded, active at its first round, the spectators the room holds -- and the list's
 *   IN / SPEC counts are the room's (`livePlayers`). The room's end (its last seat gone once launched, its last player
 *   gone before) ends the game: off the list (`RoomService.endGame`); a host gone before the launch hands the game on
 *   (SVC-07b, `HOST_SUCCESSOR_READING`).
 * - **Identity** (§1): the hello's ticket names the account (`AccountService.attach`); the seat must be the account's
 *   in that game (`/lobby/join-game` first); its name in the room is the account's, never the hello's (`fixedNames`).
 * - **Readiness and launch** (§5): the game lobby's state is `PreMatch` (`gameLobby.ts`); the room's launch
 *   (`Room.launch`) follows what it answers; each change goes to every seat as `gameLobby`.
 *
 * The maps' rooms (a hello by `map`, the test room's): a hello without a ticket never reaches here (a guest's,
 * `GUEST_SEATS_IN_UNCOUNTED_ROOMS_DEFAULT`); one with a ticket is the account's (`mapSeat`, HARD-SEAT): its name, and one
 * live seat an account across every room -- a game's and a map's (an unpublished note).
 */

/** What the bridge needs of the match server (`MatchServer`): a game's own room, stepped while it lives. */
export interface RoomMaker {
  makeRoom(stem: string, opts: Partial<RoomOptions>, game?: { id: number; accounts: () => readonly number[] }): Promise<Room>;
  addRoom(room: Room): void;
  dropRoom(room: Room): void;
}

/** What the bridge needs of SVC-03's sessions (`AccountService`). */
export interface SessionKeeper {
  /** FG-28: `guest` marks a forge guest's session (OT.R55), seated by `mapSeat` in a forge room only. */
  attach(ticket: string): (LobbyPlayer & { guest?: true }) | null;
  /** LATER 50: `use: false` for a hello refused at once -- no use, its idle clock runs on (`AccountService.detach`). */
  /** LOGIN-CRASH: `parked` for a parked seat's end (`AccountService.detach`). */
  detach(ticket: string, opts?: { use?: boolean; parked?: boolean }): void;
  /** HARD-SEAT: whether the ticket still names a live session (no use, no idle clock restarted). */
  isLive(ticket: string): boolean;
  /** LOGIN-CRASH (PARKED_SEAT_NOT_HOLDING_ADAPTATION): a seat of the session parked (`AccountService.park`); absent, none told. */
  park?(ticket: string): void;
  /** OPS-A2: whether the account is actively banned now (`AccountService.banned`). */
  banned(accountId: number): boolean;
}

/**
 * Each listener of one event told, whatever one before it throws; then the first fault is thrown on, any other
 * logged by its class alone. A lobby that threw at a player's end left the bridge, the chat and the friends untold, and a
 * bridge that threw, the game's host. The sweep may tell one player's end each second while it fails, so a listener behind
 * the first that goes on failing for one `event` (an end's account, a lobby event's game and account) is logged at its
 * first fault and at every `OWED_SAID_EVERY`, with the count; once it works it is forgotten, and the next is a first again.
 */
function eachTold(log: (entry: Record<string, unknown>) => void): (event: string, ...listeners: readonly (() => void)[]) => void {
  const failing = new Map<string, number>();
  return (event, ...listeners) => {
    let fault: { error: unknown } | undefined;
    for (const [i, tell] of listeners.entries()) {
      const key = `${event} ${i}`;
      try { tell(); failing.delete(key); } catch (error) {
        if (fault === undefined) { fault = { error }; continue; }
        const tries = (failing.get(key) ?? 0) + 1;
        failing.set(key, tries);
        if (tries === 1 || tries % OWED_SAID_EVERY === 0) log({ level: 'error', msg: 'another listener of one event failed', error: error instanceof Error ? error.constructor.name : typeof error, ...(tries > 1 ? { tries } : {}) });
      }
    }
    if (fault) throw fault.error;
  };
}

/** As the error line names them. */
type BanGate = 'join' | 'seatPass' | 'retoken' | 'mint' | 'hello';

/** The account ban asked at a game's gate. An error is logged with the gate and the account. */
function askBan(gate: BanGate, accountId: number, log: (entry: Record<string, unknown>) => void, read: () => boolean, failed?: () => void): boolean {
  try {
    const banned = read();
    if (typeof banned !== 'boolean') throw new TypeError('neither yes nor no');
    return banned;
  } catch (e) {
    log({ level: 'error', msg: 'account read failed', path: gate, account: accountId, error: String(e) });
    failed?.();
    return false;
  }
}

/** The edition's address rule (`EntryRules.address`), asked for a game. */
function askAddressBan(entry: Pick<EntryRules, 'address'>, address: string, now: () => number, log: (entry: Record<string, unknown>) => void): boolean {
  try {
    return entry.address(address, now()) !== null;
  } catch (e) {
    log({ level: 'error', msg: 'address read failed', error: e instanceof Error ? e.name : typeof e });
    return false;
  }
}

export interface GameBridgeOptions {
  lobby: RoomService;
  /** OT.R71: whether a game's selected respawn (RulesSet bit 1) is played; on by default (`RESPAWN_RULES_ENABLED`), never a client field -- a test may pass false for the classic-only path. */
  respawnRules?: boolean;
  /**
   * LATER 660: the operator's (or a test's) explicit round overrides -- central's `ROUND_SECONDS` / `MAX_ROUNDS` (`main.ts`
   * `roomRoundOverrides`) -- which a game's 0 in GameStats bytes 1 and 2 plays, each figure on its own, over the original's
   * 9 x 300 s (`placement.ts` `zeroRounds`), as they reached the in-process rooms before; absent, the original's.
   */
  roundOverrides?: { rounds?: number; roundSeconds?: number };
  sessions: SessionKeeper;
  /** The match server, read when a room is made (it is built after the bridge). */
  rooms: () => RoomMaker;
  now?: () => number;
  log?: (entry: Record<string, unknown>) => void;
  /** SVC-24: an account's stored ARMORY record for a mission and side (`ServiceStore.loadout`); absent, none is read. */
  loadout?: (accountId: number, mission: string, side: LoadoutSide) => LoadoutProfile | null;
  /** SVC-18: the chat service, for the game lobby's line (`chatLine`); absent, a seat's `chat` is the room's to ignore. */
  chat?: ChatService;
  /**
   * LATER 1971 MOD-MUTE-COVERS-VOICE (an operations adaptation): whether an account's chat is refused now (a mute or a
   * timeout in force, `edition.ts`, `talkRefused`) -- its seat's voice refused by the game's room (`RoomOptions.voiceMuted`).
   */
  muted: (accountId: number) => boolean;
  /**
   * LATER 1684 (an operations adaptation, `MOD_TIMEOUT_EFFECT_ADAPTATION`): whether an account may not play now
   * (`EntryRules.playRefused`) -- it takes no maps' seat (`mapSeat`).
   */
  timedOut: (accountId: number) => boolean;
  /** PSYNC-2: the members the edition adds to a seat in a game central plays itself (`edition.ts`), asked once a seat. */
  marks: Pick<HostMarks, 'seated'>;
  /**
   * SVC-12d (W22.R1, W22.R2; research 264 §1-§2): the consumer of the results the game rooms hand over (`results`, the
   * queue), one at a time after the tick that enqueued them, each with what the bridge knew of its game when it was
   * handed over (`ResultGame`) -- SVC-07's `ResultsWorker.submit` (the journal, the one store change), the record's only
   * writer since SVC-12c's writer was retired into it (W22.R2). Absent: applied nowhere.
   */
  applyResult?: (result: HandOver, game: ResultGame) => void;
  /** PSYNC-2: what a round's report says of its seats beyond the result (`edition.ts`), journaled with it. */
  ofReport: RoundRecorder['ofReport'];
  /**
   * SVC-07c (the review's 2; research 155 §4.4): an account's pair as the server holds it now -- the stored rating and
   * `medalOf` at its standing (`seatToldOf`, the queue's own computation) -- for the seats not in a round's told list and
   * for the refresh at a seat's join. Absent: those seats are told nothing.
   */
  toldOf?: (accountId: number) => { rating: number; medal: number };
  /**
   * CLAN-TAG-ROUND (research 275 §2.1): an account's clan tag at its seat (`seatClanTag`, `CLAN_TAG_AT_SEAT_READING`),
   * told to the game's room (`Room.tellClan`) for its score rows. Absent: no tag.
   */
  clanTag?: (accountId: number) => string;
  /**
   * CLAN-JOIN (research 308 §4.2): an account's standing clan id (not disbanded), or null -- "a member" of a clan game's
   * clan when it equals the game's (`clanSide`, `CLAN_SIDE_MEMBERSHIP_READING`). Absent: every joiner an outsider.
   */
  clanOf?: (accountId: number) => number | null;
  /**
   * SA-6 (the server split): the placement, the game tokens and the hosts' directory, when central places games on
   * validated hosts. Absent -- every test of today and `main.ts` until SA-7 wires the link -- every game is this
   * process's own (the local host), exactly as before; present with no host placeable, the same.
   */
  split?: { placement: Placement; tokens: GameTokens; directory: Directory };
  /**
   * The bot navigation read (`roomBots.ts` `warmBotNavigation`) `open` and `rotate` await beside a room's load for a stem
   * the bot gates admit; a test hands its own to see which stems are read and when the read lands (BRIDGE-WARM, product
   * track, as match's `MatchGameOptions.warmNavigation`). Absent, `warmBotNavigation`.
   */
  warmNavigation?: (stem: string) => Promise<void>;
  /**
   * Assists everywhere, gap A (product track; MS-3's match record, LCM-6a's assists): central's intake of match records
   * (`MatchRecords.link`), read at each part, for the games this process plays itself (the local host); null or absent,
   * none -- with it absent a local game's room is given no record (`recorded`). `main.ts` hands it only with the local
   * host on: development and local stacks only -- the deployed central and the nightly both run `SPLIT=1` with
   * `SPLIT_LOCAL_HOST=0` (`deploy/central/install.sh`, `central.env.example`; `deploy/README.md`'s nightly test form).
   */
  localMatchRecords?: () => LinkMatchRecords | null;
}

/**
 * Assists everywhere, gap A (an adaptation, as the match record is): the host id a match central plays itself is
 * recorded under (`matches.host_id`, central's intake's first-writer binding) -- never a validated host's, whose id is a
 * key's RFC 7638 thumbprint (base64url, no colon). Its `region` is null (the directory names no such host).
 */
export const CENTRAL_LOCAL_HOST_RECORD_ID_ADAPTATION = 'central:local' as const;

/**
 * SA-6 (SA.R22 (1)-(2)): a placed game's answer -- the join's, the host's world report's, the re-token's: its status, and
 * for a placed game's success both the door and the game token; a local game's, and every refusal, neither.
 */
export interface SeatPass {
  status: number; door?: string; token?: string;
  /** SA-21: a placed game made again at central's open, its host's hello not come yet: ask again (the route's 503). */
  notYet?: true;
}


/**
 * HARD-SEAT: an account's seat in a maps' room -- the room's key, the server's room token for the account there (kept
 * across its leaves, so a rejoin is the room's reconnect), the sockets seated, and the hellos holding it (a pending
 * hello counts: one room at a time, conservatively). LOGIN-CRASH's fold (PR #649 P2, PARKED_SEAT_NOT_HOLDING_ADAPTATION):
 * `parked`, how many holders are parked seats (their socket closed without a bye, the room holding them; no longer in
 * `conns`) -- while any is, the hold and its token outlive the session (`sessionEnded`), so the account's next hello
 * there, a login's takeover after the crash, carries the same token and the room resumes the seat (`Room.hello`).
 */
interface MapHold { where: string; token: string; conns: Set<Conn>; holders: number; parked: number }

/**
 * A page's seat in a game's room: its socket's identity, so a late close of an older socket frees nothing newer.
 * `late` (NU-17, `ABANDON_LATE_JOINER_READING`): the console's game object +0xcc, the late flag -- set for a seat that
 * joined a launched game (the host's join answer with its major state 2 or more, `FUN_002b9150` D:L159282, through the
 * `late_joiner` valve's setter `FUN_002a7340` D:L149273-149290), cleared once its load is done (the load state,
 * D:L55715-55716 under D:L55678; the page's `loaded`) and when the game is back in its lobby (the host's `SetMenuState`
 * releasing a late console never READY: `FUN_0027c9f0` D:L125578-125586 -> `FUN_002b9150` D:L159233-159250 -> network
 * message 4, `FUN_002bbfa0` D:L160943-160946). Every writer: web research 315 §12.1.
 * `loading` (LATER 64): a late seat whose READY started its load (the page's `lateLoad`) -- the original keeps +0xcc
 * through that load whatever the host does (signal 13 only writes its +0x112 3, D:L159252-159253), so the return and the
 * reopen keep `late` for it until its `loaded` (research 315 §12.1). OT.R122 (ui `LATE_SEAT_MATCH_ENDING_OWNER`): the
 * game's end clears both for such a seat (`onRoundOver`; a `lateLoad` after it marks nothing) and the return every seat's,
 * its page then back in the game lobby; the reopen still keeps them.
 */
interface SeatEntry { roomId: number; conn: Conn; ticket: string; name: string; late: boolean; loading: boolean; /** When its connection was lost, its seat held since (`WaitingLine.keep`). */ lostAt?: number }

/** DAY-5b (DAY.R6; an adaptation): the variant a live game's play-list `index` is played as, or null (a plain position or game). */
function variantAt(live: LiveGame, index: number): MapVariant | null {
  if (!live.variants?.includes(index)) return null;
  const stem = live.playlist[index]?.toUpperCase();
  return MAP_VARIANTS.find((v) => v.stem === stem)?.variant ?? null;
}

interface LiveGame {
  /**
   * OT.R122 (ui `LATE_SEAT_MATCH_ENDING_OWNER`; the review's F1): the current game's end has passed (its final `roundOver`)
   * and its return not yet come -- a late seat's `lateLoad` then marks nothing (a READY that crossed the roundOver).
   */
  matchEnded?: boolean;
  /** LOBBY_COMING_BACK_ADAPTATION: a connection lost in the lobby and not told to it yet (match `game.ts` `lostUntold`). */
  lostUntold?: boolean;
  playlist: string[];
  rotation: MapRotation;
  /** DAY-5b (DAY.R6; an adaptation): the game's variant positions in `playlist` (`GameRecord.variants`); absent for a plain game. */
  variants?: number[];
  nextMap: string | null;
  rotating: boolean;
  generation: number;
  pendingRejoins: PendingMapRejoins;
  /** HS-033 (match `WAITING_LINE_ADAPTATION`): the waiting line over a map change; match `game.ts`'s mirror. */
  line: WaitingLine;
  id: number;
  stem: string | null;
  room: Room | null;
  loading: Promise<Room | null> | null;
  pre: PreMatch;
  seats: Map<number, SeatEntry>;
  /** HS-033: as match `game.ts` `wordOwed`. */
  wordOwed?: Conn | null;
  /**
   * Each account's room session token in this game, the server's (never the page's): an account's every socket says
   * hello under it, so a second socket is the room's takeover of the same seat (`Room.hello`, S2 round 4) -- no leave
   * in between -- and no page can name another's seat by a token of its own.
   */
  tokens: Map<number, string>;
  bots: RoomBots | null;
  /** Assists everywhere, gap A: each room generation's match record (`recorded`), the current one's driven by its hooks. */
  recordings: Map<number, ReturnType<typeof matchRecording>>;
}

/**
 * SVC-07 (research 264 §2): what the bridge keeps of a game's match for its results' `ResultGame` -- the players seated at
 * the match's start (OT.R33's count) and each side's seats at the round's start. Its players counted at the match's first
 * round. A round's kills are the report's own (`RoundOverSeat.roundKills`), kept nowhere here.
 */
interface MatchTrack { playersAtStart: number; sides: { seal: number; terrorist: number } }

/** SVC-12c: the account seated in the game's room under `seat`, or null (`LiveGame.seats`). */
function accountOfSeat(live: LiveGame, seat: number): number | null {
  for (const [accountId, entry] of live.seats) if (entry.roomId === seat) return accountId;
  return null;
}

/**
 * VOTE_ALL_LISTED_SLOTS_PLACEHOLDER (SVC-23e; research 264 section 4): the game list's spectator slots after VOTE ALL's
 * eject -- the created game's kept (GameStats byte 4 as the host made it), so a watcher's JoinGame is admitted by the
 * room service and its hello refused by the room (`TOO_MANY_SPECTATORS`). The original's host sets MaxSpectatorsValve to
 * 0 (`FUN_002b9bd0` D:L159602-159606), and its GameStats writer reads byte 4 from that valve (`FUN_002f7c40`
 * D:L196730-196731), so its next world report would list 0 slots; when the host sends it (`FUN_002f7c40`'s callers,
 * D:L191365, D:L204009, D:L204367) and what the list's IN MAX shows then (`playerSeats` subtracts the slots) are unread.
 * Settles: ONL-32's transcript of a game's world reports across a VOTE ALL eject.
 */
export const VOTE_ALL_LISTED_SLOTS_PLACEHOLDER = 'the created slots kept' as const;


export class GameBridge implements GameJoin {
  private readonly lobby: RoomService;
  private readonly sessions: SessionKeeper;
  private readonly rooms: () => RoomMaker;
  private readonly now: () => number;
  private readonly log: (entry: Record<string, unknown>) => void;
  private readonly loadout: GameBridgeOptions['loadout'];
  private readonly chat: ChatService | null;
  /** LATER 1971: `GameBridgeOptions.muted`, for the rooms' `voiceMuted`. */
  private readonly muted: (accountId: number) => boolean;
  private readonly marks: Pick<HostMarks, 'seated'>;
  private readonly timedOut: (accountId: number) => boolean;
  /** ROUND-CHAT: each account's game lines in the window (`ROUND_CHAT_RATE_ADAPTATION`, an adaptation), for `chatLine`. */
  private readonly chatRate = new ChatRateLimit<number>();
  private readonly toldOf: GameBridgeOptions['toldOf'];
  private readonly clanTag: GameBridgeOptions['clanTag'];
  private readonly clanOf: GameBridgeOptions['clanOf'];
  private readonly split: GameBridgeOptions['split'];
  private readonly respawnRules: boolean;
  /** LATER 660: the server's explicit round overrides (`GameBridgeOptions.roundOverrides`), winning over a 0's 9 x 300 s. */
  private readonly roundOverrides: { rounds?: number; roundSeconds?: number } | undefined;
  private readonly warmNavigation: (stem: string) => Promise<void>;
  private readonly localMatchRecords: (() => LinkMatchRecords | null) | null;
  private readonly games = new Map<number, LiveGame>();
  /** SVC-07: each game's match track (`MatchTrack`), by game id. */
  private readonly tracks = new Map<number, MatchTrack>();
  /** SVC-07: each result handed over and its game as the bridge knew it then, read when the queue drains (`applyResult`). */
  private readonly handed = new WeakMap<HandOver, ResultGame>();
  /** HARD-SEAT: each account's seat in a maps' room. */
  private readonly mapHolds = new Map<number, MapHold>();
  /**
   * HARD-SEAT (the review's BLOCKING 1): each account's game hellos being answered -- from the checks to the seat given
   * or refused, the room's load awaited between -- a hold the maps' side sees, as a seated game seat is.
   */
  private readonly gameJoins = new Map<number, number>();
  /**
   * SVC-12d (W22.R1; research 155 §4.1-§4.2): the results queue the bridge owns -- every game room's `RoundOverReport`
   * results enqueued in order (an O(1) step in the room's tick), drained after it to `applyResult`.
   */
  readonly results: ResultsQueue;
  private readonly ofReport: GameBridgeOptions['ofReport'];

  constructor(opts: GameBridgeOptions) {
    this.ofReport = opts.ofReport;
    this.lobby = opts.lobby;
    this.sessions = opts.sessions;
    this.rooms = opts.rooms;
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? (() => undefined);
    this.loadout = opts.loadout;
    this.chat = opts.chat ?? null;
    this.muted = opts.muted;
    this.marks = opts.marks;
    this.timedOut = opts.timedOut;
    this.toldOf = opts.toldOf;
    this.clanTag = opts.clanTag;
    this.clanOf = opts.clanOf;
    this.split = opts.split;
    this.respawnRules = opts.respawnRules ?? RESPAWN_RULES_ENABLED;
    this.roundOverrides = opts.roundOverrides;
    this.warmNavigation = opts.warmNavigation ?? warmBotNavigation;
    this.localMatchRecords = opts.localMatchRecords ?? null;
    // The supported maps' bot navigation read ahead (the file read asynchronously, its text parsed by `JSON.parse` on the
    // event loop when the read lands -- BRIDGE-WARM corrects an older "off the event loop"), so `RoomBots.for` finds it at
    // the first game's room; a game opened before it lands awaits it (`navigationFor`). Never rejects.
    for (const map of BOT_MAPS) void warmBotNavigation(map);
    const apply = opts.applyResult;
    this.results = new ResultsQueue({
      apply: (r) => apply?.(r, this.handed.get(r) ?? { playersAtStart: 0, password: false }), log: this.log,
    });
  }

  /**
   * The room service's live count for a game: the room's players and watchers, once it has a room (`livePlayers`).
   * BOTS-LAND (OT.R81): a CPU's seat is a player's, counted here; that a joining human may take it is `replaceableSeats`.
   */
  livePlayers(mediusWorldId: number): number | null {
    const room = this.games.get(mediusWorldId)?.room;
    if (!room) return null;
    const s = room.stats();
    return s.players + s.spectators;
  }

  /**
   * BOTS-LAND (`CPU_SEAT_REPLACEABLE_ADAPTATION`, `lobby.ts`): the room service's replaceable seats for a game -- its
   * CPUs, each a seat a joining human takes (the chain's FBA replacement), so a filled bot room stays joinable.
   */
  replaceableSeats(mediusWorldId: number): number {
    return this.games.get(mediusWorldId)?.bots?.ids().length ?? 0;
  }

  /**
   * The room service's `keepsGame`: a launched room with seats plays on through its host's leave
   * (`LAUNCHED_GAME_OUTLIVES_HOST_PLACEHOLDER`).
   */
  keepsGame(mediusWorldId: number): boolean {
    const live = this.games.get(mediusWorldId);
    return !!live?.pre.launched && live.seats.size > 0;
  }

  /**
   * LCM-3 (the LIVE cards plan; product track, an adaptation): a local game's live report (the room service's
   * `liveReport`), read from its room now by the match process's own reading (match `game.ts` `liveReportOf`), so the
   * in-process path answers as a host's report does: its seats (the seated and those a rotation holds for their rejoin,
   * as a host reports them), each side from the room's member or the pre-match seat, the rounds against GameStats byte 1's
   * count (the room's own `maxRounds`; 0 the original's 9, LATER 660), the playlist's next map. Null with no room.
   */
  liveReport(mediusWorldId: number): LiveReport | null {
    const live = this.games.get(mediusWorldId);
    const game = this.lobby.game(mediusWorldId);
    if (!live?.room || !game) return null;
    const d = gameStatsD(game.gameStats);
    const pre = new Map(live.pre.view(this.now()).seats.map((s) => [s.accountId, s.team]));
    const seats = [...new Set([...live.seats.keys(), ...live.pendingRejoins.keys()])];
    return liveReportOf({
      room: live.room, launched: live.pre.launched, maxRounds: d[1]! > 0 ? d[1]! : zeroRounds(this.roundOverrides).rounds,
      playlist: live.playlist, rotation: live.rotation, nextMap: live.nextMap,
      seats: seats.map((a) => [a, live.seats.get(a)?.roomId ?? null] as const), preTeam: (a) => pre.get(a),
    });
  }

  /** SVC-07b: whether the account's page is seated in the game's match room (the room service's `liveSeat`). */
  hasSeat(mediusWorldId: number, accountId: number): boolean {
    return this.games.get(mediusWorldId)?.seats.has(accountId) ?? false;
  }

  /** The game's room once it is loaded (the tests' and the metrics' view). */
  roomOf(mediusWorldId: number): Room | null {
    return this.games.get(mediusWorldId)?.room ?? null;
  }

  /**
   * DAY-5b (DAY.R6; an adaptation, product track): the variant of the game's current rotation index -- its map's
   * `MAP_VARIANTS` row where the index is one of the game's variant positions -- or null (a plain game, a plain index, no
   * game). Since DAY-7b the room is made with it too (`RoomOptions.variant`, through `variantOption`, at `open` and `rotate`).
   */
  roomVariant(mediusWorldId: number): MapVariant | null {
    const live = this.games.get(mediusWorldId);
    return live ? variantAt(live, live.rotation.index) : null;
  }

  /**
   * SVC-07c SEAT-TOLD (research 264 §2; research 155 §4.1): the results queue's told seats of a round applied
   * (`ResultsOptions.tell`, wired in `createServices`) handed to the game's room -- the result's game (`match.room`, the
   * room's `handOver.roomId`), each account named by its seat there now (`LiveGame.seats`; the account id stays on the
   * server), an account no longer seated in the game named in none -- and told by the room to every socket of the game
   * (`Room.tellRatings`). A respawn round tells none (the queue counts none, D:L75798); a game gone or not loaded,
   * nothing. The medal as the seat publishes it: the `oop9` name's forced 4 (`publishedMedal`, `FUN_002c5360`
   * D:L166202-166205). `SEAT_TOLD_BETWEEN_ROUNDS_READING`. Only for the live room's own match (the review's 3): a game id
   * is the room service's counter, in memory, so after a restart a journaled result the replay retries late can name a
   * new, unrelated game of the same id -- its match's serial and start then differ from the room's (`currentMatch`), and
   * nothing is sent (logged). The review's 2: the event names every account seated in the game now (`tellSeats`), the
   * round's told ones at the queue's values and the rest (a watcher, a seat the round did not rate) at their stored pair,
   * so each event is the whole game's and the page's board is replaced by it.
   */
  seatsTold(told: readonly SeatTold[], result: RoomRoundResult): void {
    const live = this.games.get(result.match.room);
    if (!live?.room || result.respawn) return;
    const now = live.room.currentMatch();
    if (now.serial !== result.match.serial || now.startedAt !== result.match.startedAt) {
      this.log({ level: 'warn', msg: 'seats told for another match than the game room\'s: not sent', game: live.id, match: result.match, live: now });
      return;
    }
    this.tellSeats(live, live.room, new Map(told.map((t) => [t.account, t])));
  }

  /**
   * SVC-07c: every account seated in the game told to every socket of it (`Room.tellRatings`), each by its seat, in the
   * seats' order: its pair from `told` (a round's, the queue's values) or as the server holds it now (`toldOf`), the medal
   * as the seat publishes it (`publishedMedal`: `oop9`'s forced 4). Run after a round's result is applied (`seatsTold`)
   * and at a seat's join (the review's 2; research 155 §4.4: the player state's +8 and +0x42 come from the server's
   * record "when a seat joins and after each round"), whatever the game's rules -- a game none of whose rounds is counted
   * (a respawn one, one under OT.R33's five) tells them at its joins. A seat with no account has no entry: a game's
   * seats are all accounts' (the hello's ticket, `GameJoin`). Only the room's players are entries
   * (`SEAT_TOLD_PLAYERS_ONLY_READING`): the pages know a watcher by name only (`score.spectators`), never by an id, and
   * whether the original publishes a player state for a spectator is unread; every socket, a watcher's too, hears it.
   */
  private tellSeats(live: LiveGame, room: Room, told?: ReadonlyMap<number, SeatTold>): void {
    const seats: { id: number; rating: number; medal: number }[] = [];
    for (const [account, seat] of live.seats) {
      if (room.lobby.member(seat.roomId)?.role !== 'player') continue;   // SEAT_TOLD_PLAYERS_ONLY_READING
      const pair = told?.get(account) ?? this.toldOf?.(account);
      if (pair) seats.push({ id: seat.roomId, rating: pair.rating, medal: publishedMedal(seat.name, pair.medal) });
    }
    if (seats.length > 0) room.tellRatings(seats);
  }

  /**
   * The host's world report from its page (`/lobby/world-report`): checked and applied by the room service; the first
   * that names a map makes the game's room. Once the room is made the map is fixed (REPORT_MAP_CHANGE_PLACEHOLDER).
   *
   * SA-6: the first that names a map places the game when a validated host is placeable (`Placement.place`), and the
   * answer waits for it: `{ status, door, token }` once placed, `{ status }` when every host refused and the room was
   * made here after all. With none placeable -- and without the split -- the room is made here at once and the answer is
   * the status, exactly as before. Every later success of a placed game answers its door and a fresh token too (the
   * seat's ruling 6); its GF3 and GameStats changes are pushed to the host (SA.R19). A report while the game is being
   * placed waits for the same placement.
   */
  worldReport(player: LobbyPlayer, mediusWorldId: number, report: GameReport): number | Promise<SeatPass> | SeatPass {
    const game = this.lobby.game(mediusWorldId);
    if (!game || game.hostAccountId !== player.accountId) return LOBBY_STATUS.Fail;
    const live = this.games.get(mediusWorldId);
    const placement = this.split?.placement;
    const fixed = live?.stem ?? placement?.where(mediusWorldId)?.stem ?? placement?.placingStem(mediusWorldId) ?? null;
    if (report.gameStats !== undefined && (typeof report.gameStats !== 'string' || report.gameStats.length > GAME_STATS_HEX_LENGTH)) {
      return LOBBY_STATUS.Fail;
    }
    const level = mapOf(report.gameLevel ?? game.gameLevel, report.gameStats ?? game.gameStats);
    if (fixed && level !== 0 && levelStem(level) !== fixed) return REPORT_MAP_CHANGE_PLACEHOLDER;
    // A first report's world and the rotation's current slot must agree, including a recovered lobby already partway
    // through its playlist (Medley and Random resolve to the stem). No page sends otherwise: it reports once, with the
    // list's first map (`ui` `GameLobbyCommands.sendReport`, v0.4.44 and b16d48870a alike; test/worldReportCases.test.ts).
    if (!fixed && level !== 0) {
      const stem = levelStem(level);
      const maps = explicitPlaylist(gameStatsD(report.gameStats ?? game.gameStats), stem);
      if (maps[game.rotation?.index ?? 0] !== stem) return REPORT_MAP_CHANGE_PLACEHOLDER;
    }
    // The placement request has already pinned every map and its variant position (Frostroads' alternate slot among
    // them). A second report may change other GameStats fields, but not the list: the host would hold another list than
    // central's at rotation and restart. No page sends a second report (test/worldReportCases.test.ts).
    if (fixed && report.gameStats !== undefined) {
      const before = explicitPlaylist(gameStatsD(game.gameStats), fixed);
      const after = explicitPlaylist(gameStatsD(report.gameStats), fixed);
      if (before.length !== after.length || before.some((stem, i) => stem !== after[i])) return REPORT_MAP_CHANGE_PLACEHOLDER;
    }
    const status = this.lobby.reportGame(player.accountId, mediusWorldId, report);
    if (status !== LOBBY_STATUS.Success) return status;
    const now = this.lobby.game(mediusWorldId)!;
    if (placement?.isPlaced(mediusWorldId)) {
      placement.worldChanged(mediusWorldId, game, now);
      return this.seatPass(player, mediusWorldId);
    }
    const placing = placement?.placing(mediusWorldId);
    if (placing) return placing.then(() => this.afterPlacement(player, mediusWorldId));
    const stem = mapOf(now.gameLevel, now.gameStats);
    if (stem !== 0 && !live?.stem) {
      const placed = placement?.place(mediusWorldId, levelStem(stem)) ?? null;
      if (!placed) { this.open(mediusWorldId, levelStem(stem)); return status; }
      return placed.then((where) => {
        const record = this.lobby.game(mediusWorldId);
        if (where && record) this.lobby.reportGame(record.hostAccountId, mediusWorldId, { worldStatus: WORLD_STATUS.Staging });   // listed
        if (!where && record && !this.games.has(mediusWorldId)) this.open(mediusWorldId, levelStem(stem));   // the local host after all
        return this.afterPlacement(player, mediusWorldId);
      });
    }
    if (live?.room?.setEquipmentLimit(gameStatsD(now.gameStats)[5]!)) this.tell(live);
    this.report(mediusWorldId);
    return status;
  }

  /** A report's answer once its game's placement settled: the pair when placed, the status when local, Fail when it ended. */
  private afterPlacement(player: LobbyPlayer, id: number): SeatPass {
    if (!this.lobby.game(id)) return { status: LOBBY_STATUS.Fail };
    return this.split?.placement.isPlaced(id) ? this.seatPass(player, id) : { status: LOBBY_STATUS.Success };
  }

  /**
   * SA-6 (SA.R22 (1)): `/lobby/join-game`. A local game's join is the room service's, exactly as before. A placed game's:
   * refused `SEAT_HELD_ELSEWHERE_STATUS_ADAPTATION` when another host or room holds the account (SA.R18, the seat's ruling
   * 1); else the room service's answer, and on success its door and a game token.
   *
   * SA-6f (the join race): every refusal is decided before the room service moves the account, never after -- a join the
   * service has made answers its door and token, so no page is told "refused" while central has seated it. The one hold the
   * check lets through is a host's in the game the move leaves (`heldElsewhere`); once the move is made that hold is freed
   * here, at once, in the left game only (`Directory.free`, a no-op when the placement's own handling of the room service's
   * `unseated` already freed it), so custody stands as the move left it whatever order the service's listeners run in. The
   * left host's `seatFreed` stays the placement's one push (`Placement.onLobbyEvent`); its late `seatReleased` is ignored.
   */
  joinGame(player: LobbyPlayer, req: JoinGameRequest): JoinGameReply & { door?: string; token?: string } {
    // OPS-A2: an actively banned account is refused PlayerBanned (the game's own ban's code) before any seat moves, a local
    // game's join as a placed one's; asked before the room service's own `banned` (`lobby.joinGame`)
    if (askBan('join', player.accountId, this.log, () => this.sessions.banned(player.accountId))) {
      return { status: LOBBY_STATUS.PlayerBanned, gameHostType: this.lobby.game(req.mediusWorldId)?.gameHostType ?? 0, mediusWorldId: -1 };
    }
    const split = this.split;
    const placed = split?.placement.where(req.mediusWorldId);
    if (!split || !placed) return this.lobby.joinGame(player, req);
    // SA-21 P3: a game made again at central's open, its host's hello not come yet, is not listed: not found, as the room
    // service answers it
    if (split.placement.awaitingHello(req.mediusWorldId)) return this.lobby.joinGame(player, req);
    // SA-28: a drained host's game takes no newcomer -- refused as the single server's drain refuses a join
    // (`DRAIN_REFUSED_PATHS`' MediusFail, -966); a seat already in it re-joins as before, so its round finishes
    if (split.directory.isDraining(placed.hostId) && !this.lobby.members(req.mediusWorldId).some((m) => m.accountId === player.accountId)) {
      return { status: LOBBY_STATUS.Fail, gameHostType: this.lobby.game(req.mediusWorldId)?.gameHostType ?? 0, mediusWorldId: -1 };
    }
    if (this.heldElsewhere(player.accountId, req.mediusWorldId)) {
      return { status: SEAT_HELD_ELSEWHERE_STATUS_ADAPTATION, gameHostType: this.lobby.game(req.mediusWorldId)?.gameHostType ?? 0, mediusWorldId: -1 };
    }
    // SA-14 P1 (SA.R8; the seat's answer 3): a running game on a host at another release (or another disc) takes no
    // newcomer -- a new player or a watcher is told WorldIsFull, the line the client draws for a full game -- while an
    // account already seated in it re-joins as before, so the match finishes on the host it began on.
    if (!split.placement.hostCurrent(req.mediusWorldId) && !this.lobby.members(req.mediusWorldId).some((m) => m.accountId === player.accountId)) {
      return { status: LOBBY_STATUS.WorldIsFull, gameHostType: this.lobby.game(req.mediusWorldId)?.gameHostType ?? 0, mediusWorldId: -1 };
    }
    const left = this.lobby.gameOf(player.accountId);
    const reply = this.lobby.joinGame(player, req);
    if (reply.status !== LOBBY_STATUS.Success) return reply;
    this.keptSeats.delete(player.accountId);                              // HS-085: joined again, a member as any other
    if (left !== null && left !== req.mediusWorldId) split.directory.free(player.accountId, left);
    // SA-7a (the seat's ruling 4): the join told to the game's host, in central's join order (`admit`).
    const member = this.lobby.members(req.mediusWorldId).find((m) => m.accountId === player.accountId);
    // The review's finding 1: every seat's pair as the server holds it now (`toldOf`), as `tellSeats` re-reads them at a seat.
    if (member && !split.placement.admitted(req.mediusWorldId, player.accountId, member.name, member.joinType, this.toldNow(req.mediusWorldId))) {
      // SA-37's F5 (SA-42): a seat not admitted (its ever-held row not written; the placement freed it) answers Fail --
      // no door and no token for a seat central does not hold
      return { status: LOBBY_STATUS.Fail, gameHostType: reply.gameHostType, mediusWorldId: -1 };
    }
    const pass = this.mintPass(player, req.mediusWorldId, placed);
    return { ...reply, door: pass.door, token: pass.token };
  }

  /**
   * SA-6 (SA.R22 (5), SA.R21 (a); `POST /lobby/game-token`): a fresh door and token for a seat the account still holds.
   * Refused, in order: the game gone (GameNotFound), the account banned from it (PlayerBanned), no seat in it now or
   * another host holding it (`SEAT_HELD_ELSEWHERE_STATUS_ADAPTATION`, Fail). A local game's held seat answers the status
   * alone (the seat's ruling 5): its page reconnects as today.
   */
  retoken(player: LobbyPlayer, game: number): SeatPass {
    if (!this.lobby.game(game)) return { status: RETOKEN_STATUS.gameGone };
    // SA-21 P3: a game made again at central's open whose host has not said hello yet holds no seat to answer for: not yet
    if (this.split?.placement.awaitingHello(game)) return { status: LOBBY_STATUS.Fail, notYet: true };
    // OPS-A2: the account ban is asked before the game's own ban, with the same code. The ban itself takes a seated player
    // out, mid-match too (`applyBan`, the host told `seatFreed`); this refuses them a fresh token, so a dropped connection
    // does not reopen the door.
    if (askBan('retoken', player.accountId, this.log, () => this.sessions.banned(player.accountId))) return { status: RETOKEN_STATUS.banned };
    if (this.lobby.isBanned(game, player.accountId)) return { status: RETOKEN_STATUS.banned };
    const member = this.lobby.members(game).find((m) => m.accountId === player.accountId);
    if (!member || this.lobby.gameOf(player.accountId) !== game) return { status: RETOKEN_STATUS.notHeld };
    if (!this.split?.placement.isPlaced(game)) return { status: LOBBY_STATUS.Success };
    // SA-7a: the reconnect's hello re-reads every seat's pair today (`tellSeats`); the host is told them first (`toldRefresh`).
    this.split.placement.toldRefresh(game, player.accountId, this.toldNow(game));   // SA-7c3: the seat it is for
    return this.seatPass(player, game);
  }

  /** SA-7a: every seat's pair of a game as the server holds it now (`toldOf`), as `tellSeats` re-reads them at a seat. */
  private toldNow(game: number): { account: number; rating: number; medal: number }[] {
    return this.toldOf ? this.lobby.members(game).map((m) => ({ account: m.accountId, ...this.toldOf!(m.accountId) })) : [];
  }

  /** SA-6 (SA.R18): whether this process seats the account -- a maps' seat, a game hello being answered, a game seat. */
  holdsLocally(accountId: number): boolean {
    return (this.mapHolds.get(accountId)?.holders ?? 0) > 0 || (this.gameJoins.get(accountId) ?? 0) > 0
      || [...this.games.values()].some((g) => g.seats.has(accountId));
  }

  /**
   * SA-6 (SA.R18): whether the account's seat is held somewhere other than `game` -- by a host (the directory's custody),
   * unless in the game the lobby seats it in now (a join moves it out, freeing that hold), or in this process's maps'
   * room (HARD-SEAT's one seat an account).
   */
  private heldElsewhere(accountId: number, game: number): boolean {
    const h = this.split?.directory.heldBy(accountId) ?? null;
    if (h && h.game !== game && !(typeof h.game === 'number' && this.lobby.gameOf(accountId) === h.game)) return true;
    return (this.mapHolds.get(accountId)?.holders ?? 0) > 0;
  }

  /** A placed game's pair for the account's seat in it, or the refusal when the account is held elsewhere. */
  private seatPass(player: LobbyPlayer, id: number): SeatPass {
    const split = this.split;
    const placed = split?.placement.where(id);
    const game = this.lobby.game(id);
    if (!split || !placed || !game) return { status: LOBBY_STATUS.Fail };
    // OPS-A2: no pass to mint
    if (askBan('seatPass', player.accountId, this.log, () => this.sessions.banned(player.accountId))) return { status: RETOKEN_STATUS.banned };
    if (this.heldElsewhere(player.accountId, id)) return { status: SEAT_HELD_ELSEWHERE_STATUS_ADAPTATION };
    return this.mintPass(player, id, placed);
  }

  /** A placed game's door and a fresh token for the account's seat in it, once every check has passed (`seatPass`, `joinGame`). */
  private mintPass(player: LobbyPlayer, id: number, placed: { hostId: string; door: string; stem: string }): SeatPass & { door: string; token: string } {
    const member = this.lobby.members(id).find((m) => m.accountId === player.accountId);
    const token = this.split!.tokens.mint({
      game: id, host: placed.hostId, accountId: player.accountId, name: player.name, joinType: member?.joinType ?? JOIN_TYPE.Player,   // SA-29: its host named
      genericField3: this.lobby.game(id)!.genericField3, stem: placed.stem,
    });
    return { status: LOBBY_STATUS.Success, door: placed.door, token };
  }

  /** The room service's events (`RoomService`'s `onEvent`): a game ended closes its room; a seat freed, its socket. */
  onLobbyEvent(event: LobbyEvent): void {
    const live = this.games.get(event.mediusWorldId);
    if (!live) return;
    if (event.kind === 'unseated') {
      if (live.pendingRejoins.delete(event.accountId)) {
        const action = live.pre.unseat(event.accountId, this.now());     // LOBBY-REDECIDE: a freed seat decides (FUN_002c5750)
        if (live.room) this.act(live, live.room, action);
        live.room?.serveLine();                                          // HS-033: the line before a side change
        if (live.room) { const held = this.swapRoom(live, live.room); this.act(live, live.room, runSwapQueue(live.pre, held.room, held.bots, (a) => live.seats.get(a)?.roomId ?? null, this.now()).action); }   // WM.R21; LATER 2532: owed places held
        if (!live.pre.launched && live.room) this.act(live, live.room, live.bots?.reconcile(this.now()) ?? null);   // HS-033: the CPUs, as at a leave
        if (live.room) this.rotationSettled(live, live.room);           // LOBBY-READY-DELAY (OT.R129): no player left pending
        this.tell(live);
      }
      // After the service's own turn: a seat freed by its game's end is told the end (`ended`, raised just after).
      const seat = live.seats.get(event.accountId);
      // One only held, no connection behind it, is ended by its room (`Room.endHeldSeat`): a close would reach nobody.
      if (seat) queueMicrotask(() => {
        if (this.games.get(live.id) !== live || live.seats.get(event.accountId) !== seat || live.room?.endHeldSeat(seat.roomId)) return;
        seat.conn.close(SEAT_FREED_CLOSE.code, SEAT_FREED_CLOSE.reason);
      });
      return;
    }
    if (event.kind === 'host') {
      // SVC-07b: the host's role handed on before the launch -- no page closed, no message; the seats told the new star.
      live.pre.setHost(event.accountId);
      this.report(live.id);
      this.tell(live);
      return;
    }
    this.games.delete(event.mediusWorldId);
    live.pendingRejoins.clear();
    live.bots?.dispose();
    live.recordings.get(live.generation)?.end();                         // gap A: a match still open at the game's end, closed abandoned
    this.tracks.delete(event.mediusWorldId);                              // SVC-07: its results already noted (`handed`)
    for (const seat of live.seats.values()) seat.conn.close(GAME_ENDED_CLOSE.code, GAME_ENDED_CLOSE.reason);
    if (live.room) this.rooms().dropRoom(live.room);
    this.log({ level: 'info', msg: 'game ended', game: event.mediusWorldId });
  }

  /** A game's room threw in its step and the match server dropped it (`MatchServer.stepRoom`): its game ends. */
  roomFailed(room: Room): void {
    for (const live of this.games.values()) {
      if (live.room !== room) continue;
      this.log({ level: 'error', msg: 'game room failed', game: live.id });
      this.lobby.endGame(live.id);
      return;
    }
  }

  /** A hello naming a game (`MatchServer`'s `games`): the account by its ticket, its seat, the game's room. */
  async join(ev: Extract<ClientEvent, { type: 'hello' }>): Promise<GameJoinAnswer> {
    const ticket = typeof ev.ticket === 'string' ? ev.ticket : '';
    const who = this.sessions.attach(ticket);
    if (!who) return { refused: 'not logged in' };
    // LATER 50: a hello refused at once never held the session -- no use (a guest's clock runs on); after the load,
    // `refuseHeld`'s socket held it through the wait, so its close is one (`detach`, as a seat's `left`).
    const refuse = (why: string): GameJoinAnswer => { this.sessions.detach(ticket, { use: false }); return { refused: why }; };
    // FG-28 (OT.R55 clause 1, forge only): a forge guest never sits in a lobby game, refused on its mark.
    if (who.guest) return refuse('no seat in that game');
    const id = ev.game!;
    const game = this.lobby.game(id);
    if (!game) return refuse('no such game');
    const member = this.lobby.members(id).find((m) => m.accountId === who.accountId);
    if (!member || this.lobby.gameOf(who.accountId) !== id) return refuse('no seat in that game');
    if ((this.mapHolds.get(who.accountId)?.holders ?? 0) > 0) return refuse(ALREADY_SEATED);   // HARD-SEAT: one seat an account
    if (this.split?.directory.heldBy(who.accountId)) return refuse(ALREADY_SEATED);           // SA-6: a host holds its seat
    // HARD-SEAT: held from here until the seat is given or refused (`seatFor`'s `seated` / `left`, or a refusal below).
    const account = who.accountId;
    this.gameJoins.set(account, (this.gameJoins.get(account) ?? 0) + 1);
    let held = true;
    const live = this.games.get(id);
    const unhold = (): void => {
      if (!held) return;
      held = false;
      live?.line.arrived(account);
      const n = (this.gameJoins.get(account) ?? 1) - 1;
      if (n > 0) this.gameJoins.set(account, n); else this.gameJoins.delete(account);
    };
    const refuseHeld = (why: string): GameJoinAnswer => { unhold(); this.sessions.detach(ticket); return { refused: why }; };
    let room: Room | null;
    let placed: Side | undefined;                                         // FREE-PLACE (match `game.ts`'s mirror)
    try {
      room = live?.rotating && live.loading ? await live.loading : live?.room ?? (live?.loading ? await live.loading : null);
      if (live && live.pendingRejoins.size && !live.pendingRejoins.has(account) && !live.seats.has(account)) {
        const answer = await live.line.letIn(account, () => live.room, member.joinType === JOIN_TYPE.Spectator, () => { const c = this.clanFor(live, id, account, false); return 'refused' in c ? null : c.side; });
        if ('refused' in answer) return refuseHeld(answer.refused);
        placed = answer.side;
        room = live.room;
      } else if (live && this.queuedBack(live, account, member.joinType === JOIN_TYPE.Spectator)) {
        // ROTATION-REJOIN-QUEUED (match `game.ts`'s mirror): no side kept, so no place owed to him -- held as a newcomer
        // is, until no kept side is still owed, then placed by the room's own join rule (queued again where it is full); FREE-PLACE: or beside them
        placed = await live.line.letBack(account, () => live.room, () => { const c = this.clanFor(live, id, account, false); return 'refused' in c ? null : c.side; }, () => this.sideOwed(live, account));
        room = live.room;
      }
    } catch (e) {
      // The load threw (the re-review's fix round): the hold and the session's attach given back, then the server's 4010.
      unhold();
      this.sessions.detach(ticket);
      throw e;
    }
    if (!live || !room || this.games.get(id) !== live || !this.lobby.game(id)) return refuseHeld('the game has no room yet');
    // After the load: the session may have ended, the account's seat moved, or a maps' seat been taken meanwhile.
    if (!this.sessions.isLive(ticket) || this.lobby.gameOf(account) !== id) return refuseHeld('no seat in that game');
    if ((this.mapHolds.get(account)?.holders ?? 0) > 0) return refuseHeld(ALREADY_SEATED);
    // CLAN-JOIN (research 308 §4.2, §3.2): the host's clan rule over the game's GF3 and the account's standing clan --
    // the host's own side (`FUN_002c5450`), a joiner's forced side or none, or an outsider's join of a members-only game
    // refused "Closed clan game" before any seat (the Game Signal's reason 4). CLAN-SWAP: under the game's swap flag as it
    // stands (`PreMatch.swapped`, D:L161286-161292) -- a join in the swap's window refused by nothing (CLAN_SWAP_LOCK_PLACEHOLDER).
    const watch = member.joinType === JOIN_TYPE.Spectator, host = game.hostAccountId === who.accountId;
    const clan = this.clanFor(live, id, account, watch);
    if ('refused' in clan) return refuseHeld(CLOSED_CLAN_GAME);
    // The account's older socket in this game (a reload, a second tab) gives way to this one by the room's takeover:
    // the same token, so the room hands the older seat to the newer socket whole -- the player, its side, its name --
    // and closes the older (4006); nothing is left, so nothing is abandoned or ended (the fix round's B3).
    let token = live.tokens.get(who.accountId);
    if (!token) { token = randomBytes(16).toString('base64url'); live.tokens.set(who.accountId, token); }
    const retained = live.pendingRejoins.has(account) ? live.pre.view(this.now()).seats.find(s => s.accountId === account)?.team : null;
    return this.seatFor(live, room, who, ticket, token, watch, host, retained ?? clan.side ?? placed ?? null, unhold);
  }

  /** The side the host's seat or the game's clan rule gives the account, null for none; or a members-only game's refusal. */
  private clanFor(live: LiveGame, id: number, account: number, watch: boolean): ClanSeat {
    const game = this.lobby.game(id), field = game?.genericField3 ?? 0;
    // The review's M1: in affiliation 4 the host is placed by the flag as a member -- it changes side with its clan
    // (R309.6) -- so a host back in a swapped game (a launched game kept through its leave, then its hello) is on its
    // clan's side; at the creation the flag is 0 and this is `FUN_002c5450`'s SEALs. Affiliations 0-3: `hostClanSide`.
    if (game?.hostAccountId === account) return { side: clanAffiliation(field) === 4 && gameClanId(field) !== 0 ? (live.pre.swapped ? 'terrorist' : 'seal') : hostClanSide(field) };
    return clanSide(field, this.clanOf?.(account) ?? null, watch, live.pre.swapped);
  }

  /**
   * HARD-SEAT (an unpublished note): a maps' hello's ticket -- the account's seat in the room keyed `where`, under its
   * persona name and the server's room token for it there, so its second socket in that room takes the seat over (the
   * room's 4006); refused while the account is seated in a game's room or in another maps' room. The session is
   * attached while the seat lives, as a game's socket holds it.
   */
  mapSeat(ticket: string, where: string): MapSeat | { refused: string } {
    const who = this.sessions.attach(ticket);
    if (!who) return { refused: 'not logged in' };
    // FG-28 (OT.R55 clause 1, forge only): a guest's ticket is seated in a forge lobby's room (`forge/<id>`) and no other.
    // LATER 50: a refusal here never held the session -- no use (a guest's clock runs on).
    if (who.guest && !where.startsWith('forge/')) { this.sessions.detach(ticket, { use: false }); return { refused: 'not logged in' }; }
    const id = who.accountId;
    if (!who.guest && this.timedOut(id)) { this.sessions.detach(ticket, { use: false }); return { refused: IN_A_TIMEOUT }; }   // LATER 1684
    this.leaveKept(id);                                                   // HS-085
    let hold = this.mapHolds.get(id);
    // SA-6 (SA.R18): a seat a host holds counts as one here (HARD-SEAT across hosts).
    const inGame = (this.gameJoins.get(id) ?? 0) > 0 || [...this.games.values()].some((g) => g.seats.has(id)) || !!this.split?.directory.heldBy(id);
    if (inGame || (hold && hold.holders > 0 && hold.where !== where)) { this.sessions.detach(ticket, { use: false }); return { refused: ALREADY_SEATED }; }
    if (!hold || hold.where !== where) {
      hold = { where, token: randomBytes(16).toString('base64url'), conns: new Set(), holders: 0, parked: 0 };
      this.mapHolds.set(id, hold);
    }
    const h = hold;
    h.holders++;
    let mine: Conn | null = null;
    let gone = false;
    let parked = false;
    return {
      name: who.name, session: h.token, accountId: id,
      ...(who.guest ? { guest: true as const } : {}),
      seated: (conn) => {
        if (gone) return;
        // The room loaded after the session ended (`sessionEnded` dropped the hold) or after the account sat elsewhere:
        // the seat is freed at once (4008), never left untracked (the review's (1)).
        // LATER 1684: or a timeout came while the room loaded.
        const inGameNow = [...this.games.values()].some((g) => g.seats.has(id));
        const timedOutNow = !who.guest && this.timedOut(id);
        if (timedOutNow || this.mapHolds.get(id) !== h || !this.sessions.isLive(ticket) || inGameNow) { conn.close(SEAT_FREED_CLOSE.code, SEAT_FREED_CLOSE.reason); return; }
        mine = conn;
        h.conns.add(conn);
      },
      // LOGIN-CRASH (PARKED_SEAT_NOT_HOLDING_ADAPTATION): parked -- the session no longer held against a login by it.
      parked: () => {
        if (gone || parked) return;
        parked = true;
        this.sessions.park?.(ticket);
        // PR #649 P2: no connection behind it now -- `sessionEnded` closes no dead socket, and keeps the hold for its token.
        if (mine) h.conns.delete(mine);
        h.parked++;
      },
      left: () => {
        if (gone) return;
        gone = true;
        this.sessions.detach(ticket, parked ? { parked: true } : {});
        if (mine) h.conns.delete(mine);
        if (parked) h.parked = Math.max(0, h.parked - 1);
        h.holders = Math.max(0, h.holders - 1);
        // PR #649 P2 (the review's 1): a hold kept past its session for a parked seat (`sessionEnded`) whose park ran out
        // with no rejoin goes with its last holder; a live session's empty hold stays (its token kept across leaves).
        if (h.holders === 0 && h.parked === 0 && this.mapHolds.get(id) === h && !this.sessions.isLive(ticket)) this.mapHolds.delete(id);
      },
    };
  }

  /**
   * A session ended (its logout, its idle or absolute expiry: `AccountService`'s `onEnd`): the account's maps' seat is
   * closed (4008) -- a game's seat goes by the room service's logoff (`unseated`).
   */
  sessionEnded(accountId: number): void {
    this.chatRate.forget(accountId);                    // ROUND-CHAT review F4: a session's rate window goes with it
    const hold = this.mapHolds.get(accountId);
    if (!hold) return;
    // LOGIN-CRASH's fold (PR #649 P2, PARKED_SEAT_NOT_HOLDING_ADAPTATION): a parked seat -- the room holds it for its
    // page's retry (OT.R59, NET-RES.R4) -- keeps the hold and its room token past the session: the account's next session
    // (a login's takeover after the crash) is given the same token there, and `Room.hello` resumes that seat rather than
    // seating a second one beside it. Its `left` at the park's end gives the hold back as before.
    if (hold.parked === 0) this.mapHolds.delete(accountId);
    for (const conn of [...hold.conns]) conn.close(SEAT_FREED_CLOSE.code, SEAT_FREED_CLOSE.reason);
  }

  /** HS-085: the accounts kept in a placed game by `keepsSeat`, the game and until when. */
  private readonly keptSeats = new Map<number, { game: number; until: number }>();

  /**
   * HS-085 (the owner, 2026-12-22: "central may keep a player on the match's list for as long as their seat is held, up to
   * 3 minutes"; a service adaptation): whether a login that took the account's session over leaves it in its game -- one
   * placed on a host that holds the account's seat there and last reported it parked, no vote having put it out. Kept
   * `SEAT_HOLD_MS_ADAPTATION` at most, a second login renewing nothing; `sweepKept` ends it.
   *
   * Against the host's own hold (180 s from the drop, 30 s before a launch): with the link up the host's hold always ends
   * it first. If the host gives the seat up while the link is down, central notices within about 6 seconds of the link
   * coming back, or ends the game when the host's grace runs out (about 20 to 40 s) -- so over a broken link, and only
   * there, a little past three minutes from the sign-in.
   */
  keepsSeat(accountId: number): boolean {
    const game = this.lobby.gameOf(accountId), directory = this.split?.directory;
    if (game === null || !directory || directory.heldBy(accountId)?.game !== game || directory.holdLive(accountId)
      || this.lobby.isBanned(game, accountId)) return false;
    const was = this.keptSeats.get(accountId);
    if (was?.game !== game) this.keptSeats.set(accountId, { game, until: this.now() + SEAT_HOLD_MS_ADAPTATION });
    return true;
  }

  /**
   * HS-085, once a second: a kept account out of its game by any other way (its leave, its logout, the hold's end told by
   * the host, the game's end) or seated again is forgotten; one whose hold is gone or whose three minutes are over is let
   * go as its leave would (`RoomService.unseatUnseen`: the host told `seatFreed`, a game with nobody left ended). Not while
   * that host's link is down -- a leave then would end its match for the others, and whether the account is back in its seat
   * is not known: the host's own grace ends the hold, or its first report after.
   */
  private sweepKept(): void {
    for (const [account, { game, until }] of this.keptSeats) {
      const seen = this.split?.directory.reportedGame(game) ?? null;
      const seated = seen !== null && seen.seats.includes(account) && !(seen.parked?.includes(account) ?? false);
      if (this.lobby.gameOf(account) === game && !seated) {
        const hold = this.split?.directory.heldBy(account) ?? null;
        if (hold?.game === game && (this.now() < until || !this.split!.directory.isLive(hold.hostId, this.now()))) continue;
        this.lobby.unseatUnseen(game, account);
      }
      this.keptSeats.delete(account);
    }
  }

  /**
   * HS-085: a kept account asks for a map room: the kept place is given up first, as `joinGame` gives a seat up for another
   * match, so the hold does not refuse it -- before the room lets the account in, so a full room costs the place too, as a
   * join elsewhere does. Nothing for a seat with a live connection, or whose host's link is closed (a silent link not yet
   * closed still answers with the host's last report).
   */
  leaveKept(accountId: number): void {
    const kept = this.keptSeats.get(accountId);
    if (!kept || this.split?.directory.holdLive(accountId)) return;
    this.keptSeats.delete(accountId);
    this.lobby.unseatUnseen(kept.game, accountId);
  }

  /**
   * LATER 1684: a timeout takes the account out of the maps' room this process seats it in (4008, `enforceModeration`);
   * it stays signed in, and `mapSeat` refuses it until the timeout ends. A forge lobby's seat is `ForgeLobbies.timeoutUnseat`'s.
   */
  timeoutUnseat(accountId: number): void {
    const hold = this.mapHolds.get(accountId);
    if (!hold || hold.where.startsWith('forge/')) return;
    for (const conn of [...hold.conns]) conn.close(SEAT_FREED_CLOSE.code, SEAT_FREED_CLOSE.reason);
  }

  // ---- inside ----

  /** The edition's members for a seat (`GameBridgeOptions.marks`); a throw: none. */
  private markOf(accountId: number): SeatExtension | null {
    try { return this.marks.seated(accountId); } catch { return null; }
  }

  private seatFor(live: LiveGame, room: Room, who: LobbyPlayer, ticket: string, session: string, watch: boolean, host: boolean, side: Side | null, unhold: () => void): GameSeat {
    let entry: SeatEntry | null = null;
    let gone = false;
    let parked = false;
    return {
      ...this.markOf(who.accountId),
      room, name: who.name, accountId: who.accountId, host, watch, session, ...(side ? { side } : {}),   // OT.R59: the seat's account
      // LATER 85: late (+0xcc) as `seated` sets it below, known before the room seats the page -- a takeover the older's.
      late: live.seats.get(who.accountId)?.late ?? live.pre.launched,
      seated: (roomId, conn) => {
        unhold();
        // A seat in a game that ended meanwhile (its room dropped, never stepped again): the socket is told and closed,
        // and its close detaches the session (`left`) -- never a page held in a dead room (the fix round's B3).
        if (this.games.get(live.id) !== live || live.room !== room) { conn.close(GAME_ENDED_CLOSE.code, GAME_ENDED_CLOSE.reason); return; }
        const older = live.seats.get(who.accountId);
        const moved = live.pendingRejoins.has(who.accountId);               // back from the map before
        const missedEnd = live.line.missedEnd(who.accountId, !!older || moved) && (moved || !live.pre.launched);   // HS-033
        // NU-17: a seat that joins a launched game is late (+0xcc) until its load; a takeover keeps the older's flag.
        entry = { roomId, conn, ticket, name: who.name, late: older ? older.late : live.pre.launched, loading: older ? older.loading : false };
        live.seats.set(who.accountId, entry);
        live.wordOwed = missedEnd ? conn : null;                            // before anything below decides, and may launch
        const team = room.lobby.member(roomId)?.team ?? null;
        // A takeover keeps the game lobby's seat (its READY, its gate); a first seat enters it.
        if ((older || moved) && live.pre.has(who.accountId)) live.pre.setTeam(who.accountId, team);
        else { live.pre.seat(who.accountId, who.name, team, this.now()); this.act(live, room, live.pre.seatChanged(this.now())); }   // LOBBY-REDECIDE: a join decides (FUN_002c5830)
        live.pendingRejoins.delete(who.accountId);
        room.serveLine();                                                   // HS-033: before a newcomer's hello goes on
        if (!live.pre.launched) this.act(live, room, live.bots?.reconcile(this.now()) ?? null);
        // BTL.R8 (`CPU_SEAT_REPLACED_AT_JOIN_ADAPTATION`): once launched, a queued human takes a CPU's place now -- the
        // places JoinGame's admission counted (`replaceableSeats`, the CPUs)
        else this.act(live, room, live.bots?.seatQueued(this.now()) ?? null);
        this.rotationSettled(live, room);                                   // LOBBY-READY-DELAY (OT.R129): the last player back decides once
        // The room took the older socket's seat over and closed it; one it still holds (no takeover) is closed here.
        if (older && older.conn !== conn && room.connOf(older.roomId) === older.conn) older.conn.close(SEAT_FREED_CLOSE.code, SEAT_FREED_CLOSE.reason);
        this.report(live.id);
        this.tell(live);
        this.tellSeats(live, room);                                         // SVC-07c: the joiner's pair, and everyone's to it
        room.tellClan(roomId, this.clanTag?.(who.accountId) ?? '');   // CLAN-TAG-ROUND (research 275)
        const action = live.pre.back(who.accountId, this.now());            // HELD_SIDE_STARTS_NOTHING_ADAPTATION, as match `game.ts`
        this.act(live, room, action);
        if (action?.kind === 'countdown') this.tell(live);
      },
      // LOGIN-CRASH (PARKED_SEAT_NOT_HOLDING_ADAPTATION): parked -- the session no longer held against a login by it.
      parked: () => {
        if (gone || parked) return;
        parked = true;
        if (entry && live.seats.get(who.accountId) === entry) { entry.lostAt = this.now(); live.lostUntold = !live.pre.launched; live.pre.hold(who.accountId); }   // HELD_SIDE_STARTS_NOTHING_ADAPTATION, as match `game.ts`
        this.sessions.park?.(ticket);
      },
      answered: () => { if (entry) live.line.answered(who.accountId, entry.conn); },
      left: () => {
        if (gone) return;
        gone = true;
        unhold();
        this.sessions.detach(ticket, parked ? { parked: true } : {});
        if (!entry || live.seats.get(who.accountId) !== entry) return;      // an older socket, given way to a newer
        live.seats.delete(who.accountId);
        this.leave(live, room, who.accountId);
      },
      text: (ev) => {
        if (!entry || live.seats.get(who.accountId) !== entry) return false;
        if (ev.type === 'lobbyBots') {
          const caller = entry;
          const current = () => this.games.get(live.id) === live && live.room === room && live.seats.get(who.accountId) === caller;
          const respond = (answer: { ok: boolean; action: PreMatchAction } | null) => {
            if (!answer || !current()) return;
            if (answer.ok) this.act(live, room, answer.action);
            this.tell(live, answer.ok ? undefined : { conn: caller.conn, reason: 'bots' });
          };
          const answer = live.bots?.requestPrepared(who.accountId, ev.team, ev.setting, () => this.now(), current) ?? { ok: false, action: null };
          if (answer instanceof Promise) void answer.then(respond).catch(() => respond({ ok: false, action: null }));
          else respond(answer);
          return true;
        }
        // NU-17: the page's load done -- the load state clears +0xcc (D:L55715-55716) -- and the room still takes it (the barrier).
        if (ev.type === 'loaded') { entry.late = false; entry.loading = false; return false; }
        // LATER 64: a late seat's READY, its load started -- kept by the bridge alone (the room ignores the type).
        if (ev.type === 'lateLoad') { if (entry.late && live.matchEnded !== true) entry.loading = true; return true; }   // OT.R122 (F1): none past the game's end
        if (ev.type === 'chat' && this.chat) {
          this.chatLine(live, room, who, entry, ev.text, ev.team === true);   // SVC-19: in every state, by its scope
          return true;
        }
        if (ev.type === 'clanSwap') {
          this.clanSwap(live, room, who.accountId, entry);                 // CLAN-SWAP: the host's FINISH
          return true;
        }
        if (ev.type !== 'lobbyReady' && ev.type !== 'switchTeams' && ev.type !== 'launch') return false;
        this.request(live, room, who.accountId, entry, ev.type);
        return true;
      },
    };
  }

  /**
   * A seat's socket gone: its lobby seat freed; a host's unstarted game handed on (SVC-07b); a launched game ended with no
   * seat at all. NU-17 (`ABANDON_LATE_JOINER_READING`): a player's leave that leaves fewer than three players
   * (`ABANDON_BELOW_PLAYERS_READING`) abandons only the late seats not yet loaded -- each closed 4007, its page on #528
   * (`FUN_002bc530` D:L161137-161141 under +0xcc) -- while the seated play on, every seat told the game as it stands
   * (`FUN_002c00f0`, D:L161134-161135). Was: the game ended for every seat on such a leave.
   */
  private leave(live: LiveGame, room: Room, accountId: number): void {
    const player = live.pre.isPlayer(accountId) && !live.pre.isAway(accountId);   // not one the match started without
    const action = live.pre.unseat(accountId, this.now());                 // LOBBY-REDECIDE: a freed seat decides (FUN_002c5750)
    if (this.games.get(live.id) === live) this.act(live, room, action);    // an ended game's room is not touched
    if (!live.pre.launched) {
      // The host's socket closing hands its unstarted game on to the next player, or ends it with none left (SVC-07b,
      // `RoomService.hostGone`; the original's `Session_master_migration`, no message).
      // This game alone: one the player has made since is theirs still.
      if (this.lobby.gamesHostedBy(accountId).includes(live.id)) this.lobby.hostGone(live.id);
    }
    // Only while this is still the player's game: they may be in another by now (`placement.ts` `seatLeft` asks the same).
    if (this.lobby.gameOf(accountId) === live.id) this.lobby.releaseSeat(accountId);
    if (!this.games.has(live.id)) return;
    // WM.R21 (SWAP_QUEUE_OWNER): the freed seat's oldest asker moves first, before the bots refill it (a no-op launched);
    // LATER 2532 (match ROTATION_REJOIN_HOLD_ADAPTATION): never into a place owed to a player still to rejoin
    room.serveLine();                                                      // HS-033: the line before a side change
    const held = this.swapRoom(live, room);
    this.act(live, room, runSwapQueue(live.pre, held.room, held.bots, (a) => live.seats.get(a)?.roomId ?? null, this.now()).action);
    if (!live.pre.launched) this.act(live, room, live.bots?.reconcile(this.now()) ?? null);
    live.pendingRejoins.reread();                                          // FREE-PLACE: then a hello waiting for a place
    this.rotationSettled(live, room);                                      // LOBBY-READY-DELAY (OT.R129): a pending seat expired or left
    if (live.pre.launched && live.seats.size === 0) {
      this.lobby.endGame(live.id);
      return;
    }
    // LATER 64: whatever the host's state -- the late console's own leave handler counts (`FUN_002bc530`); outside a launch
    // only a seat still loading from its READY is late (the return and the reopen clear every other).
    if (player && room.lobby.players().length < ABANDON_BELOW_PLAYERS_READING) {
      for (const seat of live.seats.values()) if (seat.late) seat.conn.close(GAME_ENDED_CLOSE.code, GAME_ENDED_CLOSE.reason);
    }
    this.report(live.id);
    this.tell(live);
  }

  /**
   * SVC-18: a seat's line in the game (`FUN_002ba870` D:L160067-160114, research 263 §1): the game session's, not the lobby
   * server's -- cut and filtered by the chat service (`ChatService.gameLine`) and sent, with its sender's seat and name,
   * to the game's other seats (`FUN_0030cef0(0x45a0c0, ...)` to all, D:L160109); the sender draws its own (D:L160111).
   * The game-session message goes to the DME server with target -1, which broadcasts it to the session (no peer-to-peer).
   *
   * SVC-19 (web research 266 §3.1): in every state -- neither the send nor the receiver (`FUN_002ba9d0` D:L160117-160195)
   * tests the game's state, so a line sent once the game is launched goes as one sent in its lobby
   * (`ROUND_CHAT_SCOPE_PLACEHOLDER` retired) -- and by its scope: `team` is the sender's `ChatRecipient` (the keyboard's
   * TEAM/ALL key), the scope its side's or the spectators' (`gameChatScope`, D:L160079-160102), and a seat its scope does
   * not reach is not sent the line, where the console's receiver drops it (`gameChatReaches`, D:L160137-160145): the
   * room's side of each seat now, its spectators on none. A team line carries `team: true` for the "(Team)" form
   * (S:0x3f2700, D:L160184).
   *
   * ROUND-CHAT (V21.R15a; a browser adaptation beside OT.R48, no original): in a round (`Room.chatState`) the seats
   * reached are `roundChatReaches`' by each seat's side and life and the `/team` flag, and the event carries the sender's
   * `round` (its side, dead or a spectator); outside one, the original's scope above, unchanged. A seat over
   * `ROUND_CHAT_RATE_ADAPTATION` has its line dropped silently before the chat service sees it.
   */
  private chatLine(live: LiveGame, room: Room, who: LobbyPlayer, entry: SeatEntry, text: unknown, team: boolean): void {
    if (!this.chat || typeof text !== 'string') return;
    const sideOf = (e: SeatEntry): GameChatSide => room.lobby.member(e.roomId)?.team ?? null;
    const scope = gameChatScope(team, sideOf(entry));
    const inRound = room.chatInRound();   // review F5: the room's round, never the sender's membership (fails closed)
    const seatOf = (e: SeatEntry): RoundChatSeat => ({ side: sideOf(e), alive: room.chatState(e.roomId)?.alive === true });
    const sender = seatOf(entry);
    const reached = [...live.seats]
      .filter(([, e]) => inRound ? roundChatReaches(sender, team, seatOf(e)) : gameChatReaches(scope, sideOf(e)))
      .map(([accountId]) => accountId);
    if (chatCut(text) === null || !this.chatRate.take(who.accountId, this.now())) return;
    const line = this.chat.gameLine(who, text, reached);
    if (!line) return;
    const event: Extract<ServerEvent, { type: 'chat' }> = {
      type: 'chat', sender: entry.roomId, name: who.name, text: line.message, ...(scope !== GAME_CHAT_SCOPE.all ? { team: true as const } : {}),
      ...(inRound ? { round: { side: sender.side, dead: sender.side === null || !sender.alive } } : {}),
    };
    const wire = JSON.stringify(event);
    for (const to of line.to) live.seats.get(to)?.conn.send(wire);
    if (inRound) entry.conn.send(wire);   // RC (V21.R15a): a round line back to its sender, as the server judged it
  }

  /** A page's game-lobby request: the pre-match state's answer, the room's launch from it, every seat told. */
  private request(live: LiveGame, room: Room, accountId: number, entry: SeatEntry, kind: 'lobbyReady' | 'switchTeams' | 'launch'): void {
    if (this.mapLoading(live)) {
      if (live.nextMap && !live.rotating) this.rotate(live);
      // LOBBY-READY-DELAY (OT.R129 amended, match `LOBBY_AFTER_MATCH_FREE_OWNER`; a departure on the owner's word): in the
      // returned lobby READY and SWITCH TEAMS are taken in the rotation's gap, every decision held (`PreMatch.holdLaunch`)
      // until the new room is in place and every player is back (`rotationSettled`); START stays refused, as everything
      // does where no hold stands (no return, or a rotation that could not start)
      if (kind === 'launch' || !live.pre.afterMatch || !live.pre.launchHeld) { this.tell(live, { conn: entry.conn, reason: 'map-loading' }); return; }
    }
    const now = this.now();
    const roomIdOf = (a: number): number | null => live.seats.get(a)?.roomId ?? null;
    // LATER 2532 (match ROTATION_REJOIN_HOLD_ADAPTATION): a side's places owed to its players still to rejoin count as taken,
    // for the switch and the queue's step alike
    const held = this.swapRoom(live, room);
    let answer: PreMatchAnswer;
    if (kind === 'lobbyReady') answer = live.pre.ready(accountId, now);
    else if (kind === 'launch') answer = live.pre.forceLaunch(accountId, now);
    // WM.R21 (SWAP_QUEUE_OWNER): today's switch (LOBBY-REDECIDE, FUN_002c57d0), else the ask queued or cancelled
    else answer = switchOrQueue(live.pre, held.room, held.bots, accountId, roomIdOf, now);
    const step = runSwapQueue(live.pre, held.room, held.bots, roomIdOf, now);   // WM.R21: after every request; a no-op with none queued
    // BOTS-LAND (OT.R75, the area (b) review's finding 2): the bots' reconcile after a switch may decide too (its bot list
    // changed: `setBots` -> `decide(null)`), and its launch is the room's to take -- never left in the pre-match state
    // alone. LOBBY-REDECIDE: the switch's own decision (`seatChanged`, above, before the CPUs move) is taken unless the
    // reconcile's is the launch.
    const botAction = (answer.ok && kind === 'switchTeams') || step.moved.length ? live.bots?.reconcile(now) ?? null : null;
    for (const action of actionsInOrder(answer.action, step.action, botAction)) this.act(live, room, action);   // WM.R21: in decision order
    this.tell(live, answer.ok ? undefined : { conn: entry.conn, reason: answer.reason ?? 'refused' });
  }

  /**
   * CLAN-SWAP (research 309 §4-§5, §7.2 item 3): the host page's `clanSwap` -- its `ClanGameSwapSides(FINISH)`, which on
   * the console host flips `DAT_004412d8` and sends the game object every client follows (`FUN_002c0040`
   * D:L162973-162982, `FUN_002c0850` D:L163463-163469). Taken only as `PreMatch.askSwap` says (the host, affiliation 4,
   * not launched, no countdown, its swap index 1: the lobby a match returned to, once per return); then the room's
   * players to their other sides (`Room.swapSides`), the game's own (`PreMatch.swapSides`: the flag, the host's index 0)
   * and every seat told the view -- each page's `player_team` follows it (the host's page flipped its own at FINISH). A
   * refusal goes to the requester only, nothing changed.
   */
  private clanSwap(live: LiveGame, room: Room, accountId: number, entry: SeatEntry): void {
    let answer = live.pre.askSwap(accountId);
    if (answer.ok) {
      if (room.swapSides()) {
        // OT.R129's guard (match `LOBBY_AFTER_MATCH_FREE_OWNER`): the seats may be READY before the swap, so its own
        // decision (the launch it lets go) is taken, unless the bots' reconcile's is the launch -- as after a SWITCH TEAMS
        const swapped = live.pre.swapSides(accountId);
        // BOTS-LAND (OT.R75, the review's finding 2): the bots' reconcile's decision taken, as after a SWITCH TEAMS
        const botAction = live.bots?.reconcile(this.now()) ?? null;
        this.act(live, room, botAction?.kind === 'launch' ? botAction : swapped ?? botAction);
      } else {
        answer = { ok: false, reason: 'sides', action: null };
        this.act(live, room, live.pre.seatChanged(this.now()));            // OT.R129's guard let go at the ask: decide again
      }
    }
    this.tell(live, answer.ok ? undefined : { conn: entry.conn, reason: answer.reason ?? 'refused' });
  }

  /**
   * OT.R129's guard at its lapse (the WM-2 re-review's S1; match `PreMatch.swapLapse`): each room step before the launch,
   * once the "Alternate teams" swap hold reaches `READY_GATE_AFTER_MATCH_MS_READING` after the return unasked, the host's
   * decision is taken -- the launch a lobby READY before the lapse makes -- and every seat told. Once a return; O(1) while
   * no hold stands.
   */
  private swapLapsed(live: LiveGame): void {
    const room = live.room;
    if (!room || live.pre.launched) return;
    const action = live.pre.swapLapse(this.now());
    if (!action) return;
    this.act(live, room, action);
    this.tell(live);
  }

  private act(live: LiveGame, room: Room, action: PreMatchAction): void {
    if (!action) return;
    if (action.kind === 'cancel') { room.cancelLaunch(); return; }
    const seconds = action.kind === 'launch' ? 0 : action.seconds;
    // STORED_LOADOUT_AT_LAUNCH_ADAPTATION: the stored kits go with the launch the room takes, and only with it.
    const ok = room.launched ? room.launch(seconds) : room.launchStored(seconds, this.storedLoadouts(live, room));
    if (!ok) this.log({ level: 'warn', msg: 'launch refused', game: live.id });
  }

  /**
   * `STORED_LOADOUT_AT_LAUNCH_ADAPTATION`: each seat's stored record for the game's map and side (none in a weapon-restricted
   * game). The side is the room's at the launch, so after "Alternate teams"' swap every seat is armed for its new side
   * (`CLAN_SWAP_CLIENT_KIT_READING`).
   */
  private storedLoadouts(live: LiveGame, room: Room): Map<number, LoadoutProfile | null> {
    const out = new Map<number, LoadoutProfile | null>();
    const game = this.lobby.game(live.id);
    if (!this.loadout || !live.stem || !game || gameStatsD(game.gameStats)[5] !== 0) return out;
    for (const [accountId, seat] of live.seats) {
      const team = room.player(seat.roomId)?.team;
      if (team === 'seal' || team === 'terrorist') out.set(seat.roomId, this.loadout(accountId, live.stem, team));
    }
    return out;
  }

  /**
   * LATER 2532 (ROTATION-REJOIN-REFUSED, issue #1094; match `ROTATION_REJOIN_HOLD_ADAPTATION`, swapQueue.ts; match
   * `game.ts` `swapRoom`'s mirror): the room and CPUs the swap queue moves seats through. With a player still to rejoin
   * after the 4021 close (`pendingRejoins`, his side as `pre` keeps it), his side's place counts as taken -- seated humans
   * plus owed places at `TEAM_SIZE` take no SWITCH TEAMS move and no queued move. With nobody pending, the room and its
   * CPUs themselves.
   */
  private swapRoom(live: LiveGame, room: Room): { room: SwapRoom; bots: SwapBots | null } {
    if (live.pendingRejoins.size === 0) return { room, bots: live.bots };
    return rejoinHeld(room, live.bots, (side) => {
      const sides = new Map(live.pre.view(this.now()).seats.map((s) => [s.accountId, s.team]));
      let owed = 0, seated = 0;
      for (const account of live.pendingRejoins.keys()) if (!live.seats.has(account) && sides.get(account) === side) owed++;
      for (const seat of live.seats.values()) if (room.lobby.member(seat.roomId)?.team === side) seated++;
      return rejoinPlacesFull(seated, owed, TEAM_SIZE);
    });
  }

  /**
   * LOBBY-READY-DELAY (OT.R129): the map rotation's gap -- the next map named and its room not in place (`nextMap`), or a
   * player still to rejoin the new room after the 4021 close (`pendingRejoins`) whom the launch waits for (`PreMatch.setAway`).
   */
  private mapLoading(live: LiveGame): boolean {
    return !!live.nextMap || [...live.pendingRejoins.keys()].some((a) => live.pre.isPlayer(a) && !live.pre.isAway(a));
  }

  /**
   * LOBBY-READY-DELAY (OT.R129, match `LOBBY_AFTER_MATCH_FREE_OWNER`): once the rotation's gap is over -- the new room in
   * place and no player waited for (a rejoin, a pending seat freed or expired, a launch wait over) -- the launch held through it decided once
   * (`PreMatch.releaseLaunch`) and taken on `room`. Nothing while the gap stands or where no hold stands.
   */
  private rotationSettled(live: LiveGame, room: Room): void {
    if (!live.pre.launchHeld || this.mapLoading(live) || this.games.get(live.id) !== live) return;
    this.act(live, room, live.pre.releaseLaunch(this.now()));
  }

  /**
   * LOBBY-READY-DELAY (the review's F1): the old room's launch countdown runs, or the game has launched on it -- no map
   * rotation starts (`rotate`), and none loaded meanwhile swaps the room under it (its `.then`).
   */
  private launchUnderway(live: LiveGame): boolean {
    return live.pre.launched || live.pre.countingDown;
  }

  /** A new map uses fresh authenticated sockets; no old-map frame can enter its room. */
  private rotate(live: LiveGame): void {
    const old = live.room, stem = live.nextMap;
    if (!old || !stem || live.rotating || this.games.get(live.id) !== live) return;
    if (this.launchUnderway(live)) return;                               // LOBBY-READY-DELAY (F1): not under a countdown or a launch
    live.rotating = true;
    live.pre.holdLaunch();                                               // LOBBY-READY-DELAY (OT.R129): the gap holds the launch
    const generation = live.generation;
    const options = this.recorded(live, { ...this.roomOptions(live.id, live, generation + 1), ...variantOption(variantAt(live, nextRotation(live.playlist, live.rotation).index)) }, generation + 1);
    // BRIDGE-WARM: the next map's navigation read beside its room, so `RoomBots.for` below answers from it (`navigationFor`)
    live.loading = Promise.all([
      this.rooms().makeRoom(stem, options, { id: live.id, accounts: () => [...live.seats.keys()] }),
      this.navigationFor(stem, options, live),
    ]).then(([room]) => {
      if (this.games.get(live.id) !== live || live.room !== old || live.generation !== generation) return null;
      // LOBBY-READY-DELAY (the review's F1): a countdown or a launch begun on the old room while the next one loaded (a
      // path past the hold) -- the room made is let go unused, as the line above lets one go (never added, never
      // stepped), and `nextMap` left standing: a launch on the old room returns to `onMatchReturn`, which names the same
      // next map again from the unchanged rotation and rotates; a countdown called off leaves it for the next press to
      // retry, as a failed load does. Clearing it would drop the playlist's next map and replay this one.
      // The delta review's N1: the old room stays the live one, so a hello awaiting `loading` gets it, as the catch's does.
      if (this.launchUnderway(live)) return old;
      room.continueMatchSerial(old.currentMatch().serial);
      const next = nextRotation(live.playlist, live.rotation);
      if (!this.lobby.rotateMap(live.id, stem, next)) throw new Error('next mission refused');
      live.line.keep(old, (seat) => accountOfSeat(live, seat), isClanGame(this.lobby.game(live.id)?.genericField3 ?? 0), this.now(), live.seats);
      const previous = [...live.seats];
      live.seats.clear();
      // HS-201: the old room's held seats end only now, past the last step that may refuse and keep that room; HS-033: after
      // `previous` is read, so a held member is carried over as a connected one
      old.endParks();
      for (const [account] of previous) live.pendingRejoins.set(account, this.now() + MAP_REJOIN_MS_ADAPTATION);
      live.bots?.dispose();
      live.pre.setBots([], this.now());
      live.room = room; live.stem = stem; live.rotation = next; live.nextMap = null; live.generation++;
      for (const g of live.recordings.keys()) if (g < live.generation) live.recordings.delete(g);   // gap A: the old room's record let go
      live.bots = options.variant === 'xmas' ? null : RoomBots.for(room, live.pre, this.lobby.playerSeats(live.id), () => {
        for (const [account, seat] of live.seats) live.pre.setTeam(account, room.lobby.member(seat.roomId)?.team ?? null);
      });
      this.rooms().dropRoom(old); this.rooms().addRoom(room);
      this.report(live.id);
      for (const [, seat] of previous) seat.conn.close(MAP_ROTATION_CLOSE.code, MAP_ROTATION_CLOSE.reason);
      this.rotationSettled(live, room);                                  // LOBBY-READY-DELAY: no player to wait for
      return room;
    }).catch((error: unknown) => {
      this.log({ level: 'error', msg: 'next map load failed; lobby retained for retry', game: live.id, map: stem, error: String(error) });
      // LOBBY-READY-DELAY (OT.R129): the load over, failed -- the hold let go on the lobby kept; the next press retries the
      // load and holds again (`request`)
      if (this.games.get(live.id) === live && live.room === old) {
        this.act(live, old, live.pre.releaseLaunch(this.now()));
        this.tell(live);                                                 // F1: what the release decided (a countdown), every seat told
      }
      return old;
    }).finally(() => { live.rotating = false; });
  }

  sweep(): void {
    for (const live of [...this.games.values()]) {
      if (live.lostUntold && !live.pre.launched) this.tell(live);          // LOBBY_COMING_BACK_ADAPTATION: once a second at most (match `game.ts`)
      this.expireRejoins(live);
    }
    this.sweepKept();
  }

  /**
   * ROTATION-REJOIN-QUEUED (`ROTATION_REJOIN_HOLD_ADAPTATION`, match swapQueue.ts; match `game.ts`'s mirror): a side kept
   * over the rotation is still owed to a member other than `account` -- pending, not yet back, a player by `pre`. HS-033:
   * or a member ranked ahead of `account` in the line kept is not back yet.
   */
  private sideOwed(live: LiveGame, account: number): boolean {
    for (const other of live.pendingRejoins.keys()) if (other !== account && !live.seats.has(other) && live.pre.isPlayer(other)) return true;
    return live.line.ahead(live.line.rank(account) ?? 0) > 0;
  }

  /**
   * ROTATION-REJOIN-QUEUED (match `game.ts`'s mirror, where the live case is told): a member the old room held with no
   * side by `pre` though a player by the lobby's record -- here a watcher whose claimed seat was held at the rotation's
   * instant (`onSeatHeld`'s `markPlayer`; this lobby admits no player past the players, `RoomService.joinGame`) -- is
   * given a pending rejoin with every other seat, is owed no place, and must not take one owed to a player not yet back.
   * True for such a member (pending, not seated, no side kept, no watcher) while a kept side is still owed.
   */
  private queuedBack(live: LiveGame, account: number, watch: boolean): boolean {
    return !watch && live.pendingRejoins.has(account) && !live.seats.has(account) && live.pre.has(account) && !live.pre.isPlayer(account)
      && this.sideOwed(live, account);
  }

  private expireRejoins(live: LiveGame): void {
    if (!live.room) return;
    const over = live.line.launchWaitsOver(this.now());                   // match `game.ts` `sweep`'s mirror
    for (const account of over) live.pre.setAway(account);
    if (over.length > 0) { this.rotationSettled(live, live.room); this.tell(live); }
    // ROTATION-REJOIN-QUEUED (match `game.ts`'s mirror): a member whose hello is here, held for the owed sides, is back --
    // his window does not end him as a seat never claimed
    for (const [account, until] of live.pendingRejoins) if (this.now() >= until && !live.pendingRejoins.waiting(account)) {
      live.pendingRejoins.delete(account);
      this.leave(live, live.room, account);
    }
  }

  /** The game's room for its map, with the game's limits; listed (staging) once it is loaded. */
  private open(id: number, stem: string): void {
    const game = this.lobby.game(id);
    if (!game) return;
    const playlist = explicitPlaylist(gameStatsD(game.gameStats), stem);
    // DAY-5a's review F1: the positions checked against the play list and the offer (`lobby.ts`, the placement record's helper)
    const variants = this.lobby.variantPositions(id, playlist);
    if (variants && variants.dropped.length > 0) this.log({ level: 'warn', msg: 'variant positions dropped: past the play list or no offered variant', game: id, dropped: variants.dropped });
    const pendingRejoins = new PendingMapRejoins();
    const line = new WaitingLine(pendingRejoins, (account) => live.seats.has(account), () => live.pre.view(this.now()).seats);
    const live: LiveGame = { playlist, rotation: game.rotation ?? { index: 0, serial: 0 }, ...(variants && variants.kept.length > 0 ? { variants: variants.kept } : {}), nextMap: null, rotating: false, generation: 0, pendingRejoins, line, id, stem, room: null, loading: null, pre: new PreMatch(game.hostAccountId, isClanGame(game.genericField3), clanAffiliation(game.genericField3), null, true /* WM-51: the swap queue, SWAP_QUEUE_OWNER */, () => live.room?.rules === 'respawn' /* RESPAWN-LONE-START: the room's played rules, RESPAWN_LONE_START_ADAPTATION */), seats: new Map(), tokens: new Map(), bots: null, recordings: new Map() };
    this.games.set(id, live);
    // BOTS-LAND (area (b) 6; H314 lifted 2026-10-25): this game's map's bot navigation, read beside the room's load and
    // awaited with it (BRIDGE-WARM), so `RoomBots.for` finds it when the room is made. A map is read once, when a game
    // first holds it -- never every graph the host has (the bots-all-maps batch's review, finding 3) -- and only a map the
    // bot gates admit (`navigationFor`): under `CREATE_GAME_ALL_MAPS=1` (P537-L2, a developer's test server) a disc map;
    // on a public server only `BOT_MAPS`, whose reads started at the bridge's making, so no new read starts here.
    const options = this.recorded(live, { ...this.roomOptions(id, live), ...variantOption(variantAt(live, live.rotation.index)) }, live.generation);
    live.loading = Promise.all([
      this.rooms().makeRoom(stem, options, { id, accounts: () => [...live.seats.keys()] }),
      this.navigationFor(stem, options, live),
    ]).then(([room]) => {
      if (this.games.get(id) !== live) return null;                       // ended while it loaded
      live.room = room;
      live.bots = options.variant === 'xmas' ? null : RoomBots.for(room, live.pre, this.lobby.playerSeats(id), () => {
        for (const [account, seat] of live.seats) live.pre.setTeam(account, room.lobby.member(seat.roomId)?.team ?? null);
      });
      this.rooms().addRoom(room);
      this.report(id);
      this.log({ level: 'info', msg: 'game room', game: id, map: stem });
      return room;
    }, (e: unknown) => {
      this.log({ level: 'error', msg: 'game room failed', game: id, map: stem, error: String(e) });
      if (this.games.get(id) === live) this.lobby.endGame(id);
      return null;
    });
  }

  /**
   * BRIDGE-WARM (product track, the single-server bridge's adaptation; the GitHub Codex review of PR #632, P2): the read
   * of `stem`'s bot navigation a room's load awaits, so `RoomBots.for` -- which answers null, and is never asked again,
   * while the read runs -- finds it at the room's making: under `CREATE_GAME_ALL_MAPS=1` a map no game had held was read
   * only from its open, and its room played with no CPUs (the race FF-ROTATE-WARM fixed in `match/src/game.ts`). Only
   * for a stem the bot gates admit (`botGatesAdmit` over the room's rules as `options` makes them and the game's clan, as
   * `RoomBots.for` asks them; FF-WARM-BOUND's bound): another starts no read and its room waits on none. Never rejects.
   */
  private navigationFor(stem: string, options: Partial<RoomOptions>, live: LiveGame): Promise<void> | undefined {
    return botGatesAdmit(stem, options.rules === 'respawn', live.pre.clan) ? this.warmNavigation(stem) : undefined;
  }

  /**
   * A game's room options: classic by default (OT.R21); development opt-in reads the host's selected RulesSet
   * (research 355). Held for the game lobby's launch, the accounts' names; the players its IN MAX and the watchers
   * its spectator slots (GameStats byte 4);
   * the rounds and the round's minutes the host chose (bytes 1 and 2, `FUN_002f7c40` D:L196725-196728), the server's
   * defaults where they read 0. FRIENDLY-FIRE (research 219 s5): friendly fire is the game's RulesSet bit 0, the host's
   * `mp_friendly_fire` as its world report packs it (`FUN_002ef590` D:L191375-191384) -- the host's valve is the match's
   * (`FUN_002c00f0` D:L163092-163099; every console's copy, `FUN_002c0850` D:L163354-163369); off when no report set it
   * (CreateGame1 sends 0, D:L190575). Read once, at the room's make: nothing of the original writes the host's valve
   * after CREATE GAME (`dlgCreateGame.rdr`'s `set_FF_valve` and `SetDefaultStatus` are the only scripts that do; the
   * code's other writers are a joiner's, through either branch of the join dispatcher `FUN_0027d730` -- JoinMPGame
   * `FUN_002f83b0` D:L197219-197232 and `FUN_003039b0` D:L204116 -- and the receiving consoles' copy),
   * so a later report of bit 0 changes GAME DETAILS and not the room.
   */
  private roomOptions(id: number, live: LiveGame, generation = live.generation): Partial<RoomOptions> {
    const game = this.lobby.game(id)!;
    const d = gameStatsD(game.gameStats);
    return {
      rules: this.respawnRules && (game.rulesSet & RULES_SET.AllowRespawn) !== 0 ? 'respawn' : 'classic', heldLaunch: true, fixedNames: true,
      lobbyPark: true,   // LATER 752: central's own game lobby parks a dropped seat as a host's does (`game.ts`; LOBBY_PARK_MS_ADAPTATION)
      loneStart: true,   // RESPAWN-LONE-START (RESPAWN_LONE_START_ADAPTATION): the room's side of a game lobby's lone respawn launch
      // BOTS-LAND's step; OT.R129's swap hold's lapse re-decided (the WM-2 re-review's S1, match `game.ts` `swapLapsed`)
      beforeStep: () => { if (generation === live.generation) { live.bots?.step(); this.swapLapsed(live); } },
      countdownOver: () => { if (live.pre.countdownOver()) return true; this.tell(live); return false; },
      beforeRoundStart: (newMatch) => { const hadBots = !!live.bots?.ids().length; live.bots?.beforeRound(newMatch, this.now()); if (hadBots || live.bots?.ids().length) this.tell(live); },
      botReplacementSlots: () => live.bots?.replacementSlots() ?? {},
      allowFriendlyFire: (game.rulesSet & RULES_SET.FriendlyFire) !== 0,
      // LATER 1971 (MOD-MUTE-COVERS-VOICE, an operations adaptation): a mute or a timeout in force refuses the seat's voice too
      voiceMuted: (seat: number) => { const account = accountOfSeat(live, seat); return account !== null && this.muted(account); },
      maxPlayers: this.lobby.playerSeats(id), maxSpectators: d[4]!,
      eqLimit: d[5]!,
      ...(game.bans ? { bans: game.bans } : {}),                        // ROOM-BANS: the create's (the room reads them)
      // LATER 660 (reading, pending review): a 0 is the original's load-time 9 rounds / 300 s (`placement.ts`
      // `zeroRounds`, `FUN_001f5e70`), whatever the rules; an operator's ROUND_SECONDS / MAX_ROUNDS (`roundOverrides`) still wins
      maxRounds: d[1]! > 0 ? d[1]! : zeroRounds(this.roundOverrides).rounds,
      roundSeconds: d[2]! > 0 ? d[2]! * 60 : zeroRounds(this.roundOverrides).roundSeconds,
      // ONL-18b (web research 221): the launch holds round 1 for the pages' `loaded` (the original's host barrier,
      // `FUN_002c4020` D:L165414-165441), at most LOAD_BARRIER_TIMEOUT_PLACEHOLDER; the game is launched -- active, every
      // seat told, so the pages leave the lobby and load -- from the hold, not from round 1.
      loadBarrierS: LOAD_BARRIER_TIMEOUT_PLACEHOLDER,
      onLoadHold: () => { live.bots?.loaded(); this.launchedNow(id, live); },
      // IP3 (card bbXnSJNH; a measurement instrument, `RoomOptions.onLoadEvent`): each step of the launch's load hold logged.
      onLoadEvent: (e) => { this.log({ level: 'info', msg: `load ${e.kind}`, game: id, ...e }); },
      onRoundStart: (round) => { if (round === 1) this.launchedNow(id, live); this.roundStarted(id, live, round); live.recordings.get(generation)?.onRoundStart(round); },
      // SVC-12d (W22.R1): the results handed over, the room's seats named by their accounts (`accountOfSeat`); every
      // round's end normally enqueues them (O(1)), each noted with its game (`ResultGame`, SVC-07) -- the queue's consumer
      // (`applyResult`) the record's one writer (W22.R2: SVC-12c's writer retired into it). BTL.R10 (supersedes BTL.R7): a
      // match with a bot setting or a CPU at any point hands nothing over (`BotLobby.unranked`; P537-F1).
      handOver: { roomId: id, accountOf: (seat) => accountOfSeat(live, seat) },
      onRoundOver: (report) => {
        // OT.R122 (ui `LATE_SEAT_MATCH_ENDING_OWNER`, the owner's ruling; an adaptation): at the game's end a late seat still
        // loading from its READY is late no more -- the page returns it to the game lobby then, so LATER 64's keep (the
        // original's +0xcc to its load's end) would abandon it in the lobby (4007) and mark its next hello late
        if (report.matchOver && this.games.get(id) === live && live.generation === generation) {
          live.matchEnded = true;
          for (const seat of live.seats.values()) if (seat.loading) { seat.late = false; seat.loading = false; }
        }
        live.recordings.get(generation)?.onRoundOver(report);             // gap A (MS.R3): every match recorded, before BTL.R10's return
        if (live.bots?.unranked) return;
        this.noteResults(id, live, report);
        this.results.enqueue(report.results);
      },
      // SVC-23e (research 264 section 4): a seat a passed team vote removed -- its account refused this game, JoinGame
      // -972 (`RoomService.banFromGame`; the original's `FUN_002edba0` D:L190430), for the game's life
      // (GAME_BAN_LIFE_PLACEHOLDER); the room's own part is the room's (VOTE_BAN_SCOPE_PLACEHOLDER).
      onRemoved: (seat) => {
        const account = accountOfSeat(live, seat);
        if (account !== null) this.lobby.banFromGame(id, account);
      },
      // SEAT_CLAIM_ADAPTATION (a service adaptation with no original; the owner's word, 2026-11-24): a watcher's claim is
      // taken in the lobby and in the match (HS-033), never in a clan game (its sides are forced by clan, CLAN-JOIN), the
      // game's GF3 read as it stands.
      waitingLine: live.line,
      seatClaims: () => !isClanGame(this.lobby.game(id)?.genericField3 ?? 0),
      mayPlay: (seat) => { const account = accountOfSeat(live, seat); return account === null || this.lobby.mayPlay(id, account); },   // HS-033
      // SEAT_CLAIM_ADAPTATION: a seat the room's queue made a player (a watcher's claim, or a playing joiner past the
      // players) -- its account a player in the game's record (its next hello plays, the list counts it) and its side in
      // the pre-match, so the lobby a full game returns to holds it on that side; the game's report and its seats told.
      onPromoted: (seat, team) => {
        if (this.games.get(id) !== live || live.generation !== generation) return;
        const account = accountOfSeat(live, seat);
        if (account === null) return;
        this.lobby.markPlayer(id, account);
        if (live.pre.has(account)) live.pre.setTeam(account, team);
        if (live.room) this.act(live, live.room, live.pre.seatChanged(this.now()));   // HS-033: before the launch, as a join decides
        this.report(id);
        this.tell(live);
        if (live.room) this.tellSeats(live, live.room);                     // SVC-07c: the new player's pair, as at a seat's join
      },
      onDemoted: (seat) => {                                                 // HS-033: in the line now, no place owed to him at the next map
        const account = this.games.get(id) === live && live.generation === generation ? accountOfSeat(live, seat) : null;
        if (account !== null) live.pre.setTeam(account, null);
      },
      // SEAT_CLAIM_TAKE_DELAY_MS_ADAPTATION (a fresh review's finding, 2026-11-25): a seat held for a claim -- its account
      // a player in the game's record from the hold, so the list counts the seat taken and JoinGame refuses a join past
      // it (`RoomService.joinGame`'s IN MAX) while the room holds it; the rest follows at its promotion (`onPromoted`).
      // A holder gone before its seat leaves the game as any member does.
      onSeatHeld: (seat) => {
        if (this.games.get(id) !== live || live.generation !== generation) return;
        const account = accountOfSeat(live, seat);
        if (account !== null && this.lobby.markPlayer(id, account)) this.report(id);
      },
      // SEAT_CLAIM_ADAPTATION: a claim queued behind a full room -- a CPU yields its seat to it, as to a queued joiner
      // (BTL.R8, `CPU_SEAT_REPLACED_AT_JOIN_ADAPTATION`), in the game lobby too (HS-033).
      onClaimQueued: () => {
        if (this.games.get(id) !== live || live.generation !== generation || !live.room) return;
        this.act(live, live.room, live.bots?.seatQueued(this.now()) ?? null);
      },
      onAbandon: () => {
        if (!live.pre.launched || this.games.get(id) !== live || live.generation !== generation) return;
        const room = live.room;
        // The match room's round abandoned with a side emptied (`ABANDON_TRIGGER_READING`'s first trigger): the port's
        // rule, the original's unread -- its leave handler (`FUN_002bc530` D:L161109-161146) has no side test and
        // abandons only a late console (`ABANDON_LATE_JOINER_READING`; web research 315 §3.3, §12). Below
        // `ABANDON_BELOW_PLAYERS_READING` players the game ends (every seat 4007); with more, its lobby again with no
        // seat late (ABANDONED_TO_LOBBY_PLACEHOLDER; the host's return releases a late console, research 315 §12.1).
        if (!room || room.lobby.players().length < ABANDON_BELOW_PLAYERS_READING) { this.lobby.endGame(id); return; }
        // The original releases only a late console never READY (network message 4); one READY and still loading keeps
        // +0xcc to its load's end (web research 315 §12.1; LATER 64).
        for (const seat of live.seats.values()) seat.late = seat.late && seat.loading;
        live.matchEnded = false;                                          // OT.R122: the lobby again
        live.pre.matchAbandoned(this.now());                              // OT.R129: the same game back in its lobby, no waits
        live.bots?.returnedToLobby(this.now());
        this.report(id);
        this.tell(live);
      },
      // ONL-20b (research 309 R309.1): a full game's end -- the room back in its lobby after GAME COMPLETE's hold --
      // reopens the same game's lobby: not launched, nobody ready, the sides kept, the host's READY gate 45 s from the
      // return (READY_GATE_AFTER_MATCH_MS_READING; laid aside until the next launch by OT.R129, match
      // `LOBBY_AFTER_MATCH_FREE_OWNER`); the game staging again, every seat told (the view the pages leave
      // the match on, `LobbyMatch`). CLAN-SWAP: every seat's swap index + 1, GAME COMPLETE's (`matchReturned`, CLAN_SWAP_INDEX_READING).
      onMatchReturn: () => {
        if (!live.pre.launched || this.games.get(id) !== live || live.generation !== generation) return;
        // The original releases only a late console never READY (network message 4); one READY and still loading keeps
        // +0xcc to its load's end (web research 315 §12.1; LATER 64). OT.R122 (the review's F1, a belt): the port's page is
        // back in the lobby by now, so every seat not loaded is late no more.
        for (const seat of live.seats.values()) { seat.late = false; seat.loading = false; }
        live.matchEnded = false;
        live.pre.matchReturned(this.now());
        if (live.room) live.line.matchEnded(live.room, (seat) => accountOfSeat(live, seat));   // HS-033
        live.bots?.returnedToLobby(this.now());
        const next = nextRotation(live.playlist, live.rotation), stem = live.playlist[next.index]!;
        // DAY-6 (match `game.ts`'s mirror): the same map at another variant is a new room too; a plain game's are both null
        if (stem !== live.stem || variantAt(live, next.index) !== variantAt(live, live.rotation.index)) live.nextMap = stem;
        else { live.rotation = next; this.lobby.rotateMap(id, stem, next); }
        this.report(id);
        // A host who left while launched (come back to watch since, or not) handed nothing on (`keepsGame`): his role passes now (`hostGone`, the `host` event), the
        // game staging again. With no player left to take it the game ends, as at a host's leave from the lobby.
        const host = this.lobby.game(id)?.hostAccountId;
        if (host !== undefined && !this.lobby.members(id).some((m) => m.accountId === host && m.joinType === JOIN_TYPE.Player)) {
          this.lobby.hostGone(id);
          if (this.games.get(id) !== live) return;
        }
        this.tell(live);
        if (live.nextMap) this.rotate(live);
      },
    };
  }

  /**
   * Assists everywhere, gap A (product track; MS-3, MS.R3, MS.R4; LCM-6a): a local game's room options with its match
   * record, as a placed host's (`match/src/game.ts` `recorded`) -- `matchRecording`'s stream as the room's `recorder` (an
   * observer of its broadcast; the match server tees it beside the replay's, `server.ts` `teeRecorder`) and its
   * `combatApplied` as `onCombatApplied`; the round hooks (`roomOptions`) and the game's end drive it. Each part goes to
   * central's intake in-process (`localMatchRecords`) under `CENTRAL_LOCAL_HOST_RECORD_ID_ADAPTATION`, after the room's
   * step (a microtask, in order): the intake's transaction never runs inside a room's tick. With no intake, nothing given
   * -- and so (LATER 1974, OT.R186, `ASSIST_SCORE_OWNER`'s cost) such a room scores no assist: no `assistersAt`.
   */
  private recorded(live: LiveGame, opts: Partial<RoomOptions>, generation: number): Partial<RoomOptions> {
    const intake = this.localMatchRecords;
    if (!intake) return opts;
    const record = matchRecording(this.matchSource(live, opts), (part) => {
      const sink = intake();
      if (!sink) return;
      queueMicrotask(() => {
        try { sink.matchRecord(CENTRAL_LOCAL_HOST_RECORD_ID_ADAPTATION, part); } catch (e) { this.log({ level: 'error', msg: 'a local match record not taken', game: live.id, part: part.part, error: String(e) }); }
      });
    }, () => intake() !== null);
    live.recordings.set(generation, record);
    return { ...opts, recorder: record.stream, onCombatApplied: (a, t, h, hit) => record.combatApplied(a, t, h, hit), assistsOf: (id) => record.assistsOf(id), assistersAt: (v, k) => record.assistersAt(v, k) };
  }

  /**
   * Gap A: what the match record asks of a local game (`RoomStreamSource`, as `game.ts` `matchSource`): its room now, the
   * room's options as made (the rounds and their length the room's defaults where the options leave them, respawn's for
   * a respawn room), its seats' accounts; the lobby's name left to central's intake (its own record), the host the game's.
   */
  private matchSource(live: LiveGame, opts: Partial<RoomOptions>): RoomStreamSource {
    const respawn = opts.rules === 'respawn';
    return {
      game: live.id,
      match: () => live.room?.currentMatch() ?? { serial: 0, startedAt: 0 },
      map: () => live.stem ?? '',
      variant: () => opts.variant ?? null,                               // DAY-VARIANT-STATS: the room's (`variantAt`'s, through `variantOption`)
      gameType: () => live.room?.playedType ?? 0,   // DGR A1 (OT.R137): the type the room plays, as match `game.ts`'s twin
      settings: () => ({
        roundSeconds: opts.roundSeconds ?? (respawn ? RESPAWN_ROUND_SECONDS : DEFAULT_OPTIONS.roundSeconds),
        maxRounds: opts.maxRounds ?? (respawn ? RESPAWN_MAX_ROUNDS : DEFAULT_OPTIONS.maxRounds),
        friendlyFire: opts.allowFriendlyFire === true, maxPlayers: opts.maxPlayers ?? 0, teamSize: TEAM_SIZE, eqLimit: opts.eqLimit ?? 0,
      }),
      lobbyName: () => '',                                              // central's intake names it from its own record
      host: () => { const h = this.lobby.game(live.id)?.hostAccountId ?? 0; return h > 0 ? String(h) : ''; },
      accountOf: (seat) => { const a = accountOfSeat(live, seat); return a === null ? null : String(a); },
      seats: () => {
        const bots = new Set(live.bots?.ids() ?? []);
        return (live.room?.lobby.players() ?? []).flatMap((m) => ((m.team === 'seal' || m.team === 'terrorist') && !live.room?.goneSinceLobby(m.id))
          ? [{ id: m.id, name: m.name, team: m.team, ...(bots.has(m.id) ? { bot: true } : {}) }] : []);
      },
      gone: (id) => live.room?.goneSinceLobby(id) === true,
      now: () => this.now(),
    };
  }

  /** SVC-07: the game's match track, made at its first use. */
  private track(id: number): MatchTrack {
    let t = this.tracks.get(id);
    if (!t) this.tracks.set(id, (t = { playersAtStart: 0, sides: { seal: 0, terrorist: 0 } }));
    return t;
  }

  /**
   * SVC-07: a round's start in a game's room -- each side's seats counted (the bounds' opposing seats); at the match's
   * first round its players counted (OT.R33's "when the match started").
   */
  private roundStarted(id: number, live: LiveGame, round: number): void {
    const track = this.track(id);
    const sides = { seal: 0, terrorist: 0 };
    for (const seat of live.seats?.values() ?? []) {
      const team = live.room?.goneSinceLobby(seat.roomId) ? null : live.room?.player(seat.roomId)?.team;
      if (team === 'seal' || team === 'terrorist') sides[team]++;
    }
    track.sides = sides;
    if (round === 1) {
      track.playersAtStart = live.room?.playersInMatch() ?? sides.seal + sides.terrorist;
    }
  }

  /**
   * SVC-07 (research 264 §2): each result of a round's report noted with its game as it stands -- the players at the
   * match's start (OT.R85: from round 1's report, the greater of round 1's start and its end), the password, and for a
   * round its length, each account's kills in it (the room's own count, never the match's kills less a seat id's last: a
   * takeover's new id carries the row, TAKEOVER_ROW_READING; game 3350, 2026-11-03) and the sides at its start. O(seats) inside the room's tick, no I/O.
   */
  private noteResults(id: number, live: LiveGame, report: RoundOverReport): void {
    const track = this.track(id);
    const roundKills: Record<string, number> = {};
    for (const seat of report.seats) {
      const account = accountOfSeat(live, seat.id);
      if (account !== null) roundKills[String(account)] = seat.roundKills;
    }
    if (!report.results?.length) return;
    const password = ((this.lobby.game(id)?.securityLevel ?? 0) & SECURITY_LEVEL.PlayerPassword) !== 0;   // a game's password (`RoomService`, SecurityLevel 1)
    // SVC-23b (research 264 §5): a round's per-seat signals by account, journaled with the result for its ledger lines.
    const signals = this.ofReport(report, (seat) => accountOfSeat(live, seat));
    // OT.R85 (LATER 1573; the owner's rule, product track): at round 1's report the humans on a side at its end counted
    // too, the greater kept for this match's every result after it -- the count central's intake takes (`hostResults.ts`)
    const round1 = report.results.find((r): r is RoomRoundResult => r.kind === 'round' && r.round === 1);
    if (round1) track.playersAtStart = humansCounted(track.playersAtStart, humansOnSides(round1));
    for (const r of report.results) {
      this.handed.set(r, r.kind === 'round'
        ? { playersAtStart: track.playersAtStart, password, roundMs: report.roundMs, roundKills, sidesAtStart: { ...track.sides }, ...(signals ? { signals } : {}) }
        : { playersAtStart: track.playersAtStart, password });
    }
  }

  /** The room started the match -- its load hold, or round 1 without one: the game launched, reported and told once. */
  private launchedNow(id: number, live: LiveGame): void {
    if (live.pre.launched || this.games.get(id) !== live) return;
    live.pre.markLaunched();
    this.report(id);
    this.tell(live);
  }

  /**
   * The host's world report, by the server (research 159 §2): the world status from the room -- staging until its first
   * round, active after -- and GameStats byte 3, the spectators the room holds (the host's own writer puts its count
   * there, `FUN_002f7c40` D:L196729). Nothing before the room exists: the game stays pending, unlisted (`Game.cs:96`).
   * Byte 4, the spectator slots, stays the created game's after VOTE ALL's eject (VOTE_ALL_LISTED_SLOTS_PLACEHOLDER).
   */
  private report(id: number): void {
    const live = this.games.get(id);
    const game = this.lobby.game(id);
    if (!live?.room || !game) return;
    const raw = Buffer.from(game.gameStats, 'hex');
    if (raw[0] === 0x44) raw[3] = Math.min(255, live.room.stats().spectators);
    this.lobby.reportGame(game.hostAccountId, id, {
      worldStatus: live.pre.launched ? WORLD_STATUS.Active : WORLD_STATUS.Staging, gameStats: raw.toString('hex'),
    });
  }

  /**
   * Every seat told the game lobby's state (`gameLobby`); a refused request's reason to its requester only. HS-033:
   * `wordOwed` as match `game.ts` `tell`'s.
   */
  private tell(live: LiveGame, refused?: { conn: Conn; reason: string }): void {
    live.lostUntold = false;
    const view = live.pre.view(this.now());
    const roomIds = new Map([...live.seats].map(([a, s]) => [a, s.roomId]));
    const held = new Set(view.launched ? [] : live.room?.heldSeats()), awaited = live.line.comingBack();   // LOBBY_COMING_BACK_ADAPTATION (match `game.ts`'s mirror)
    const event: Extract<ServerEvent, { type: 'gameLobby' }> = {
      type: 'gameLobby', countdown: view.countdown, launched: view.launched,
      ...(view.returned ? { returned: true as const } : {}),              // LOBBY-READY-DELAY (OT.R129): the returned lobby
      ...(view.loneStart ? { loneStart: true as const } : {}),            // RESPAWN-LONE-START: one seat launches a respawn game
      ...(live.nextMap ? { nextMap: live.nextMap } : {}),
      ...(live.room && live.room.equipmentLimit() !== 0 ? { eqLimit: live.room.equipmentLimit() } : {}),
      ...(live.room && hasBans(live.room.roomBans()) ? { bans: bansWire(live.room.roomBans()) } : {}),   // ROOM-BANS
      ...(live.bots ? { botSettings: live.bots.settings() } : {}),
      ...(awaited.length > 0 ? { awaited } : {}),
      seats: view.seats.filter((s) => s.bot || roomIds.has(s.accountId))
        .map((s) => ({ id: s.bot ? -s.accountId : roomIds.get(s.accountId)!, name: s.name, team: s.team, ready: s.ready, host: s.host, readyIn: s.readyIn, ...(s.bot ? { bot: true as const } : {}), ...(s.queued ? { queued: true as const } : {}), ...(!s.bot && held.has(roomIds.get(s.accountId)!) ? { away: true as const } : {}) })),   // WM.R21: the swap queue's mark
    };
    const text = JSON.stringify(event);
    for (const seat of live.seats.values()) {
      const word = seat.conn === live.wordOwed;
      if (word) seat.conn.send(JSON.stringify({ ...event, launched: false, nextMap: live.nextMap ?? live.stem }));
      if (!word || view.launched) seat.conn.send(seat.conn === refused?.conn ? JSON.stringify({ ...event, refused: refused.reason }) : text);
    }
    live.wordOwed = null;
  }
}


/** HARD-SEAT: the refusal of a hello whose account is seated in another room (one live seat an account). */
export const ALREADY_SEATED = 'already seated' as const;

/** LATER 1684: the refusal of a maps' hello whose account is in a timeout (`GameBridgeOptions.timedOut`). An adaptation. */
export const IN_A_TIMEOUT = 'in a timeout' as const;

/** The map a game names: GameLevel, else GameStats byte 8 (`FUN_002e1d50` D:L183890-183891). */
function mapOf(gameLevel: number, gameStatsHex: string): number {
  return gameLevel !== 0 ? gameLevel : gameStatsD(gameStatsHex)[8]!;
}

/**
 * A world report changing the map of a game whose match room is made. The original's game changes its map between
 * matches (the play list, `AdvanceMPMission`), never inside a game lobby's wait; a room is one map, so the report is
 * refused (Fail, which a report never hears: WorldReport0 has no reply). [placeholder]
 */
export const REPORT_MAP_CHANGE_PLACEHOLDER: number = LOBBY_STATUS.Fail;


export interface ServicesOptions {
  store: ServiceStore;
  /** Who may make an account by name and password (`edition.ts`), from central's start. */
  registration: RegistrationRule;
  /** PSYNC-2: what is kept of a round beside its result (`edition.ts`), from central's start. */
  rounds: Rounds;
  /** PSYNC-2: who may play and talk, and the notices (`edition.ts`), from central's start. */
  entry: Entry;
  /** PSYNC-2: the edition's linked accounts, made with the accounts. */
  links: LinksOf;
  /** PSYNC-2: the members the edition adds to a seat (`edition.ts`), made here over the store and the hosts. */
  marks: Marks['of'];
  /** PSYNC-2: the edition told of each game joined or made (`edition.ts`, `Mounts.entered`), from central's start. */
  entered: Mounts['entered'];
  /** OT.R71: whether a game's selected respawn (RulesSet bit 1) is played; on by default (`RESPAWN_RULES_ENABLED`), never a client field -- a test may pass false for the classic-only path. */
  respawnRules?: boolean;
  /**
   * The map stems the server offers (`MAPS`): a created game is bounded by FIRST_RELEASE_MAPS (`lobby.ts`) and this only
   * narrows it; the `?mp` maps' rooms play the match server's served set narrowed by `MAPS` alone (MAPS-4, OT.R45) --
   * the deploy sets `MAPS=MP1,MP2,MP5,MP6,MP7,MP8,MP11,MP12,MP51,MP52,MP53,MP64,MP71,MP72,MP81,MP83` (V13-2, V13-3, DF-14, B5, RN-1, R41, OT.R193, R993, DT; MP61, SJ, held out until the owner adds it, OT.R194).
   */
  maps: readonly string[];
  /** NB-7's served rule (`main.ts` hands it on every start since LATER 66): the match server's played set, narrowing the four for the lobby and the loadout records (OT.R58); absent (a test's), `maps`. */
  offered?: () => readonly string[];
  /** BAM.R4: explicit all-map test-server adaptation. */
  allCreateGameMaps?: boolean;
  allowedOrigins: readonly string[];
  trustProxy?: boolean;
  log: (entry: Record<string, unknown>) => void;
  /** LATER 660: the server's explicit round overrides for a 0 (`GameBridgeOptions.roundOverrides`; `main.ts`). */
  roundOverrides?: { rounds?: number; roundSeconds?: number };
  /** The match server, once built. */
  rooms: () => RoomMaker;
  /** BRIDGE-WARM: the bridge's navigation read seam (`GameBridgeOptions.warmNavigation`), for a test; absent, `warmBotNavigation`. */
  warmNavigation?: (stem: string) => Promise<void>;
  /** Assists everywhere, gap A: the local host's match-record intake (`GameBridgeOptions.localMatchRecords`); absent, none. */
  localMatchRecords?: () => LinkMatchRecords | null;
  /**
   * SA-54 ROOMS-LISTED (an adaptation): the briefing rooms the lobby lists, by name (`main.ts`'s `CENTRAL_BRIEFING_ROOMS`,
   * read by `rooms.ts` `briefingRoomsSetting`); absent, `BRIEFING_ROOMS_LISTED_ADAPTATION` (US CENTRAL).
   */
  briefingRooms?: readonly string[];
  now?: () => number;
  /** SA-43c RESTART-NOTICE (an adaptation): central's notices, carried by `/lobby/chat-lines` (`notices.ts`); absent, none. */
  notices?: Notices;
  /**
   * SA-6 (the server split): central places games on validated hosts -- the hosts' store (SA-5's validated list), the
   * game tokens' key store (SA-4's, its home `gameToken.ts` `fileKeyStore`), central's release and the expected `RUN/`
   * digests (SA.R8, SA.R16), the loopback doors for tests and devmode, central's round defaults for a placed game's
   * record (a test's; by default the original's 9 x 300 s for a 0, LATER 660). Absent, every game is this process's own, as before. Wiring the control link into
   * the process (its upgrade route, the keys' rotation) is SA-7's (the seat's ruling 8).
   */
  split?: {
    hosts: HostStore;
    keys: KeyStore;
    release: string;
    expected: Readonly<Record<string, string>>;
    /** SA-49 RELEASE-GRACE (SA.R8 as amended): the release before central's, placeable until its grace ends (`splitEnv.ts`). */
    grace?: ReleaseGrace;
    /** RELEASE-DRAIN: the update drain's limit, ms (`splitEnv.ts` `UPDATE_DRAIN_MAX_MINUTES`); absent or 0, no drain. */
    updateDrainMaxMs?: number;
    devDoors?: boolean;
    roundDefaults?: { rounds: number; roundSeconds: number };
    /** LATER 1921 (CENTRAL-DRAIN-ENDS-GAMES): central's own SIGTERM drain under way (`main.ts`'s `server.draining`). */
    draining?: () => boolean;
    /** LATER 3521: the announced deploy's state (`central.ts`'s watch of `deploy.json`); absent: none. */
    deploy?: () => DeployState | null;
  };
}

/**
 * SA-6 (SA.R21 (c)): the game ids reserved at a time in the store (`ServiceStore.reserveGameIds`): one write per this
 * many creates, the ids of a block a restart cuts short skipped. An adaptation.
 */
export const GAME_ID_BLOCK = 64;

/** SA-6 (SA.R21 (c)): the room service's game ids, from blocks the store reserves before any is used. */
export function gameIdAllocator(store: Pick<ServiceStore, 'reserveGameIds'>, block = GAME_ID_BLOCK): () => number {
  let next = 0, end = 0;
  return () => {
    if (next >= end) {
      next = store.reserveGameIds(block);
      end = next + block;
    }
    return next++;
  };
}

/** SA-6: central's half of the split, as `createServices` built it. */
export interface SplitServices {
  directory: Directory;
  placement: Placement;
  keys: TicketKeys;
  /** SA-9 (SA.R24): the validated hosts' replays, as their links report them (`replays.ts`), in memory. */
  replays: HostedReplays;
  /** The control link's options for this central (`controlLink.ts` `CentralLink`, `controlLinkServer`): SA-7 mounts it. */
  link: CentralLinkOptions;
  /** SA-7i P3: the forge registry's port to the hosts (`forgeLobby.ts` `ForgeHosts`): ids, placement, tokens, layouts. */
  forge: ForgeHosts;
  /** SA-46b HOST-VISIBILITY: the hosts' link closes, results and dead letters, counted for `/metrics` (`hostMetrics.ts`). */
  counters: HostCounters;
}

export interface Services {
  /** SA-6: the split's parts, when `ServicesOptions.split` was given. */
  split?: SplitServices;
  accounts: AccountService;
  lobby: RoomService;
  bridge: GameBridge;
  /** SVC-07: the results queue's consumer, the career record's one writer (its journal and ledger beside the store). */
  results: ResultsWorker;
  /** LIVE-3: the ladder (SVC-13), read by the public ladder view (`/api/ladder`, `lobbyLinkHttp.ts`). */
  ladder: LadderService;
  /** PSYNC-2: the edition's entry rules, as these services ask them (`edition.ts`). */
  entry: EntryRules;
  /** LATER 2152: the one clan service `/clan/*` answers from, handed to the operator surface for its clan delete (`main.ts`). */
  clans: ClanService;
  /** The HTTP handlers for the match server's `http` list: `/account/*` (SVC-03), `/lobby/*` (SVC-06, SVC-07a), `/lobby/loadout` (SVC-24) and `/clan/*` (SVC-08). */
  http: ((req: IncomingMessage, res: ServerResponse) => boolean)[];
  /** Once a second (`main.ts`): idle sessions ended, each logged off the room service. */
  sweep(): void;
}

/**
 * LATER 455 (OT.R84; product track, a browser adaptation): a listed room's ping door -- `roomPingDoor` over the
 * directory's hosts at `now`, the room's region first; with dev doors, the chosen host's loopback door its latest
 * placement named (`Placement.devDoorOf`). Null for a world id no listed room holds.
 */
function roomDoorOf(split: SplitServices, lobby: RoomService, devDoors: boolean, now: () => number): (id: number) => string | null {
  return (id) => {
    const region = lobby.roomRegionOf(id);
    if (region === null) return null;
    return roomPingDoor(split.directory.hostViews(now()), region, devDoors ? (hostId) => split.placement.devDoorOf(hostId) : undefined);
  };
}

/**
 * The services SVC-07a mounts in `main.ts` with a data directory, wired: the accounts (SVC-03) whose session's end logs
 * the account off the room service (SVC-06), the room service told the live counts and heard by the bridge, the login
 * endpoint and the lobby endpoint with the session's bearer as its `identify`.
 */
export function createServices(o: ServicesOptions): Services {
  let bridge: GameBridge | null = null;
  let lobby: RoomService | null = null;
  let chat: ChatService | null = null;
  let friends: FriendService | null = null;
  let clanInvites: ClanInviteNotices | null = null;   // CLAN-INVITES (CLAN_INVITE_LIVE_ADAPTATION), made below
  // SA-6: the split's directory and placement, made below when `o.split` is given (the closures read them late).
  let directory: Directory | null = null;
  let placement: Placement | null = null;
  // PSYNC-2: the edition's rules: who may play and talk, and the notices told once at a sign-in and once live
  const entry = o.entry({ store: o.store, now: o.now ?? Date.now, log: o.log });
  if (o.split) entry.start();
  const toldEach = eachTold(o.log);                                       // a session's end and the lobby's news, each listener told
  const accounts = new AccountService(o.store, {
    now: o.now, log: o.log,
    entry, links: o.links,
    onEnd: (accountId, tookOver) => { toldEach(`end ${accountId}`, () => lobby?.logoff(accountId, tookOver === true && (bridge?.keepsSeat(accountId) ?? false)), () => bridge?.sessionEnded(accountId), () => chat?.forget(accountId), () => friends?.forget(accountId), () => clanInvites?.forget(accountId)); },
    gameOf: (accountId) => lobby?.gameOf(accountId) ?? null,
    // SA-6 (SA.R18): a host's hold of the account's seat holds its session, as a socket here does
    ...(o.split ? { remoteHeld: (accountId: number) => directory?.heldBy(accountId) != null } : {}),
    // ROLLING-SIGN-IN: a seat in a launched game, by the room service's record (a placed game's its host's reports write); any
    // other seat, of a host's room or of this process's maps', has no match's end told here
    playing: (accountId) => {
      const game = lobby?.gameOf(accountId) ?? null;
      if (game !== null) return lobby!.game(game)?.worldStatus === WORLD_STATUS.Active ? 'match' : null;
      return directory?.heldBy(accountId) != null || (bridge?.holdsLocally(accountId) ?? false) ? 'room' : null;
    },
    // LOGIN-CRASH (PARKED_SEAT_NOT_HOLDING_ADAPTATION): a host's hold its report names parked holds no session against a login
    ...(o.split ? { remoteLive: (accountId: number) => directory?.holdLive(accountId) ?? false } : {}),
  });
  // CLAN-DOT (research 272 §12): logged in -- a live session of the account -- for the presences' menus' lobby
  // (`roomPresence`'s `loggedIn`, MAIN_MENU_PRESENCE_PLACEHOLDER); a logout or an idle expiry ends it at once (`end`)
  const loggedIn = (id: number): boolean => accounts.loginAt(id) !== null;
  // CLAN-INVITES (CLAN_INVITE_LIVE_ADAPTATION): a logged-in invitee's changed received list, carried by /lobby/chat-lines once
  clanInvites = new ClanInviteNotices({ online: loggedIn });
  const invites = clanInvites;
  let ladder: LadderService | null = null;
  // SA-6 (SA.R21 (b)): a placed game's live count, launched-with-seats and seat liveness are its host's reports (the
  // directory's mirrors); a local game's are the bridge's, as before.
  const placedHere = (id: number): boolean => placement?.isPlaced(id) ?? false;
  // SA-6's game ids (below); SA-7i P3: a forge lobby placed on a host takes its id from the same allocator, never a game's
  const gameIds = o.split ? gameIdAllocator(o.store) : null;
  lobby = new RoomService({
    maps: o.maps,
    respawnRules: o.respawnRules ?? RESPAWN_RULES_ENABLED,
    ...(o.briefingRooms ? { listed: o.briefingRooms } : {}),   // SA-54: the rooms listed, the rest hidden
    ...(o.offered ? { offered: o.offered } : {}),   // NB-7's served rule: the played set narrowing the four (OT.R58)
    allCreateGameMaps: o.allCreateGameMaps === true,
    livePlayers: (id) => {
      if (!placedHere(id)) return bridge?.livePlayers(id) ?? null;
      const n = directory?.livePlayers(id) ?? null;
      return n === null ? null : n.players + n.spectators;
    },
    // LCM-3: the live view's -- a placed game's report its host's last (the directory's), a local game's the bridge's room;
    // each member's medal (`medalOf` at its standing, `seatToldOf`) and clan tag (`seatClanTagText`, LATER 1030 (a): the view's UTF-8) from the store
    liveReport: (id) => (placedHere(id) ? directory?.reportedGame(id) ?? null : bridge?.liveReport(id) ?? null),
    liveMedal: (accountId): number => seatToldOf(o.store, board as LadderService, accountId).medal,
    liveTag: (accountId) => seatClanTagText(o.store, accountId),   // LATER 1030 (a): the view's UTF-8 text
    // BOTS-LAND (CPU_SEAT_REPLACEABLE_ADAPTATION): a local game's CPUs (the bridge's); a placed game's, its host's
    // reported `bots` (absent from an older host: 0)
    replaceableSeats: (id) => (placedHere(id) ? directory?.replaceableSeats(id) ?? 0 : bridge?.replaceableSeats(id) ?? 0),
    communityGame: (id) => {
      const host = placement?.hostOf(id) ?? null;
      // CMV-1: the flag for any host not trusted (a modded one too); no host or no directory, none
      const tier = host !== null ? directory?.tierOf(host) : undefined;
      return tier !== undefined && tier !== 'trusted';
    },
    onEvent: (e) => { toldEach(`${e.kind} ${e.mediusWorldId} ${'accountId' in e ? e.accountId : ''}`, () => bridge?.onLobbyEvent(e), () => placement?.onLobbyEvent(e)); },
    keepsGame: (id) => (placedHere(id) ? directory?.keepsGame(id) ?? false : bridge?.keepsGame(id) ?? false),
    liveSeat: (id, accountId) => (placedHere(id) ? directory?.liveSeat(id, accountId) ?? false : bridge?.hasSeat(id, accountId) ?? false),
    // SVC-14: the rank gate's tier from the ladder below (RANK_GATE_ON_SERVER_ADAPTATION)
    rankTier: (accountId) => ladder?.tier(accountId) ?? RANK_TIER_UNRANKED_READING,
    // SA-6 (SA.R21 (c); the seat's ruling 2 as it reads after the review's F1): with the split only, the game ids from the
    // store's reserved blocks, unique across central's restarts (a host outlives one); without it, today's ids in memory
    ...(gameIds ? { gameIds } : {}),
    placed: placedHere,
    // SA-21: a placed game's descriptor kept on its split row as it changes (its placement wrote the first)
    onDescriptor: (id) => {
      const on = placement?.where(id)?.hostId;
      const d = on ? lobby?.descriptor(id) ?? null : null;
      if (!on || !d) return;
      try { o.store.noteGameDescriptor(id, on, d); } catch (e) { o.log({ level: 'error', msg: 'a placed game\'s descriptor not written', game: id, error: String(e) }); }
    },
  });
  const rooms = lobby;
  // SVC-17: the store's ignore list, a row's status the room service's seat (IGNORE_PLAYER_STATUS_READING): logged in but in
  // no room the menus' lobby's status (CLAN-DOT, MAIN_MENU_PRESENCE_PLACEHOLDER), logged off Disconnected
  // SA-6 (SA.R19): an ignore list's change of an account seated in a placed game is pushed to its host (`ignoreChanged`).
  const ignoreStore = o.split ? {
    account: (id: number) => o.store.account(id),
    addIgnored: (id: number, other: number) => { o.store.addIgnored(id, other); placement?.ignoreChanged(id, o.store.account(id)?.ignored ?? []); },
    removeIgnored: (id: number, other: number) => { o.store.removeIgnored(id, other); placement?.ignoreChanged(id, o.store.account(id)?.ignored ?? []); },
  } : o.store;
  const ignore = new IgnoreService(ignoreStore, {
    presence: (id) => (rooms.gameOf(id) !== null ? PLAYER_STATUS.InGameWorld : rooms.roomOf(id) !== null ? PLAYER_STATUS.InChatWorld : loggedIn(id) ? MAIN_MENU_PRESENCE_PLACEHOLDER : PLAYER_STATUS.Disconnected),
    // SVC-15 (research 268 §3; W18.R4 PROFILE-PRIVACY): a row's status only where PLAYER INFO would show the ignorer the
    // ignored player's whereabouts (`playerInfo` is built below; the hook is called only on a list's request, after it)
    sees: (asker, target) => playerInfo.sees(asker, target),
  });
  // SVC-18: the room service's rooms and seats, the store's names (FindPlayer); `receives` SVC-17's ignore list, `line` unset on
  // purpose: CHAT_FILTER_PLACEHOLDER, research 263 §5.3.
  chat = new ChatService({
    roomMembers: (id) => rooms.roomMembers(id), roomOf: (id) => rooms.roomOf(id), gameOf: (id) => rooms.gameOf(id),
    accountByName: (name) => { const a = o.store.accountByName(name); return a ? { accountId: a.id, name: a.name } : null; },
    // LATER 1550: a player on the main menu is on the lobby (WHISPER_REACH_READING), as the friends' presence has him; a
    // forge guest (a browser adaptation, no account and no lobby page polling its lines) is not -- the review's L2
    loggedIn: (id) => !isGuestId(id) && loggedIn(id),
  }, { receives: (from, to) => ignore.receives(from, to), muted: (id) => entry.talkRefused(id) });   // MODERATION-CORE: the mute gate
  // SVC-15a (research 268 §1): PLAYER INFO's lookup -- the store's records with the ladder's live position and the session's
  // live minutes, the presence the room service's seat, PROFILE-PRIVACY's roommates and (SVC-16, research 268 §2.6) friends:
  // the asker's own list holding the player
  const playerInfo = new PlayerInfoService({
    account: (id) => o.store.account(id), accountByName: (name) => o.store.accountByName(name), accountStats: (id) => o.store.accountStats(id),
    standing: (id) => ladder?.standing(id) ?? null, loginAt: (id) => accounts.loginAt(id),
    roomOf: (id) => rooms.roomOf(id), gameOf: (id) => rooms.gameOf(id),
    friends: (asker, target) => friends?.isFriend(asker, target) ?? false,
  }, o.now);
  // SVC-16 (W18.R5; research 268 §2): the friends over the store's lists and pending requests -- a row's online state the
  // room service's seat (FRIEND_ONLINE_STATE_READING) under PROFILE-PRIVACY, a request by name FindPlayer's (SVC-18's
  // rule), a push only to a logged-in account (FRIEND_EVENTS_POLL_ADAPTATION), a request from one the invitee ignores refused
  // (SVC-17's list, FRIEND_REQUEST_IGNORED_PLACEHOLDER), the rate limit on the services' clock
  const finder = chat;
  friends = new FriendService(o.store, {
    presence: roomPresence(rooms, loggedIn), sees: (asker, target) => playerInfo.sees(asker, target),
    findPlayer: (name) => finder.findPlayer(name), online: (id) => accounts.loginAt(id) !== null,
    ignores: (ignorer, other) => ignore.ignores(ignorer, other), now: o.now,
  });
  const buddies = friends;
  // SVC-13: the ladder over the store's records, a row's online state the room service's seat (LADDER_ONLINE_STATE_READING)
  // shown under PROFILE-PRIVACY (SVC-15a); who is off it is the edition's answer (OPS-A2, PSYNC-2:
  // `EntryRules.offLadder`)
  const board = new LadderService(o.store, { presence: roomPresence(rooms, loggedIn), sees: (asker, target) => playerInfo.sees(asker, target), offLadder: (at) => entry.offLadder(at), ...(o.now ? { now: o.now } : {}) });
  ladder = board;
  // SVC-07 (W22.R2): the results applied -- the store's stats records written only here, by the queue's consumer, from the
  // game rooms' results (never by a page's post, OT.R18); the journal replayed and the ledger reconciled at this open. Each
  // seat's new rating and medal logged and, SVC-07c, told to the game's sockets through the bridge and its room (one path:
  // `seatsTold`; SEAT_TOLD_BETWEEN_ROUNDS_READING) -- none at the open's replay, before the bridge and any game exist.
  // SA-8 P4: the split's directory made before the results worker opens, so the journal's replay re-verifies each host
  // line against its host's key (SA.R23 (4)); its closures read the placement and the bridge late, as before
  // SA-9's review F2: the hosts' replays (made with the split's parts below) let go at a host's revoke
  let revokedReplays: ((hostId: string) => void) | null = null;
  const roomPasses = new RoomPasses();                                  // SA-7h F1: the account passes central issued (memory only)
  // SA-7h F1: the standing rooms' hold rule, made once the directory it reads exists (below)
  let admitsRoomRule: ((hostId: string, room: string, account: number) => boolean) | null = null;
  // SA-46b: one book of the hosts' counts, the intake's and the links'; its review's low 2: a revoked host's let go (and
  // none kept for it after: its revoke's own close is counted in central's total alone)
  const hostCounters = o.split ? new HostCounters({ revoked: (hostId) => splitDirectory?.get(hostId)?.revoked !== undefined }) : null;
  const splitDirectory = o.split ? new Directory(o.split.hosts, {
    log: o.log, now: o.now ?? Date.now,
    // SA-14 P1: central's release and disc, so the listings, /health and a running game's newcomers read placeable hosts
    release: o.split.release, expected: o.split.expected,
    ...(o.split.grace ? { grace: o.split.grace } : {}),                 // SA-49: the release before central's, in its grace
    ...(o.split.updateDrainMaxMs !== undefined ? { updateDrainMaxMs: o.split.updateDrainMaxMs } : {}),   // RELEASE-DRAIN
    ...(o.split.draining ? { centralDraining: o.split.draining } : {}),   // LATER 1921: no gone host's holds released while central drains
    onRevoked: (hostId) => { revokedReplays?.(hostId); hostCounters?.forget(hostId); },
    onCustody: (e) => { if (e.kind === 'released') accounts.unheld(e.account); },
    onReport: (hostId, state) => placement?.onReport(hostId, state),
    localHeld: (account) => bridge?.holdsLocally(account) ?? false,
    // the review's F2: a game's seat held only on the game's own host, for an account seated in it
    admits: (hostId, game, account) => placement?.admits(hostId, game, account) ?? false,
    // SA-7h (SA.R14, SA.R18; the review's F1): a standing room's seat held only for a pass central issued that account there
    admitsRoom: (hostId, room, account): boolean => admitsRoomRule?.(hostId, room, account) ?? false,
    // LATER 302: a placed forge lobby's reported seat held only on its own host, for an account its registry admitted there
    admitsForge: (hostId, game, account) => placement?.forgeAdmits(hostId, game, account) ?? false,
    // SA-6d: a game's mirrors are its own host's report only
    placedOn: (game) => placement?.where(game)?.hostId ?? null,
    // SA-6e: a dropped or revoked host's ignored reports forgotten
    onDrop: (hostId) => placement?.forgetHost(hostId),
  }) : null;
  const marks = o.marks({ store: o.store, hosts: splitDirectory });
  if (splitDirectory) admitsRoomRule = roomAdmits(splitDirectory, roomPasses, o.now ?? Date.now);   // SA-7h F1
  const results = ResultsWorker.open({
    dir: dirname(o.store.file), store: o.store, rounds: o.rounds, log: o.log, now: o.now, ladder: board,
    sliceMs: RESULTS_PUMP_SLICE_MS_ADAPTATION,                          // SA-26: a burst applied in slices of the loop
    ...(splitDirectory ? { checkHost: hostLineCheck(splitDirectory, o.store) } : {}),   // SA-8 P4, L1 (the local path: none)
    tell: (told, r) => {
      o.log({ level: 'info', msg: 'ratings after the round', game: r.match.room, round: r.round, told });
      bridge?.seatsTold(told, r);
      placement?.seatsTold(told, r);                                    // SA-7a: a placed game's, to its host (SA.R20)
    },
  });
  const clanOf = (id: number): number | null => {                     // CLAN-JOIN: seatClanTag's read of the standing clan
    const clanId = o.store.account(id)?.clanId ?? null;
    const c = clanId !== null ? o.store.clan(clanId) : null;
    return c && !c.disbanded ? clanId : null;
  };
  // SA-6: the split's parts -- the directory (custody counted as the sessions' sockets, a local seat refusing a host's
  // hold, each report mirrored on the list), the token keys and minter, and the placement over them.
  let split: SplitServices | undefined;
  let tokens: GameTokens | null = null;
  if (o.split) {
    const now = o.now ?? Date.now;
    const dir = splitDirectory!;                                         // SA-8 P4: made before the results worker
    directory = dir;
    const keys = TicketKeys.open(o.split.keys, now(), GAME_TOKEN_ISSUER);
    const facts = new FactsClock(now);                                   // SA-7a (ruling 6): one stamp, the tokens' and the pushes'
    tokens = new GameTokens({
      keys, now, factsSeq: () => facts.next(),
      clanOf: (id) => { const c = clanOf(id); return c === null ? null : { id: c, tag: seatClanTag(o.store, id) }; },
      toldOf: (id) => { const t = seatToldOf(o.store, board, id); return { rating: t.rating, medal: t.medal }; },
      loadout: (id, mission, side) => o.store.loadout(id, mission, side),
      ignored: (id) => o.store.account(id)?.ignored ?? [],
      // OPS-INT1: a banned account is minted nothing
      banned: (id) => askBan('mint', id, o.log, () => accounts.banned(id)),
    });
    placement = new Placement({
      directory: dir, lobby, release: o.split.release, expected: o.split.expected, now, log: o.log,
      ...(o.split.devDoors ? { devDoors: true } : {}), ...(o.split.roundDefaults ? { roundDefaults: o.split.roundDefaults } : {}),
      loadout: (id, mission, side) => o.store.loadout(id, mission, side),
      factsSeq: () => facts.next(),
      history: o.store,                                                  // SA-8b: the placement history and ever-held set (split rows)
      nameOf: (id) => o.store.account(id)?.name ?? null,                 // SA-21: a confirmed game's seats' names
      banned: (id) => askBan('hello', id, o.log, () => accounts.banned(id), () => accounts.oweBanCheck(id)),
      unseated: (id, game, placedAt) => entry.seatRefused(id, game, placedAt, accounts.signedInAt(id)),
      // SA-38: the told pairs and ignore lists a welcome sends again, as the tokens' and the joins' read them
      toldOf: (id) => { const t = seatToldOf(o.store, board, id); return { rating: t.rating, medal: t.medal }; },
      ignored: (id) => o.store.account(id)?.ignored ?? [],
      muted: (id) => entry.talkRefused(id),                              // MODERATION-CORE: an admission's and a welcome's muteChanged
      marks,
      ...(o.split.draining ? { draining: o.split.draining } : {}),       // LATER 1921: no host-gone end while central drains
      ...(o.split.deploy ? { deploy: o.split.deploy } : {}),             // LATER 3521
    });
    // SA-7c: the welcome tells each host central's page origins (its door's and its match processes' Origin check)
    // SA-8 P4: the link's results intake -- a host's signed results counted on central's facts (SA.R23)
    // SA-26: the link's results in group commits -- the worker's batch around the store's, one fsync a batch
    const counters = hostCounters!;                                     // SA-46b: made with the directory (above)
    const hostResults = new HostResults({ directory: dir, results, games: o.store, now, log: o.log, batch: (fn) => results.batch(() => o.store.batch(fn)), counters });
    // SA-9 (SA.R24): the hosts' replays, reported over their links (protocol 6); `GET /replays` lists them beside the local
    // the review's F2: a revoked host's rows dropped at its revoke, and never listed while the directory marks it revoked
    const hostedReplays = new HostedReplays({ log: o.log, revoked: (hostId) => dir.get(hostId)?.revoked !== undefined });
    revokedReplays = (hostId) => hostedReplays.dropHost(hostId);
    // SA-7i P3 (SA.R14; FG.R19): the forge registry's port -- a placed lobby's layout kept here while it is placing or
    // placed, for its host's signed fetch (`forgeLayout.ts`), and dropped at its end or a placement that found no host
    const forgeLayouts = new Map<number, string>();
    const pl = placement;
    const forge: ForgeHosts = {
      gameId: () => gameIds!(),
      tierOf: (hostId) => dir.tierOf(hostId),
      // CMV-6: a modded host's lobbies' provider (the record's operator) and its live declaration (`declaredPacksOf`'s read of
      // the state's member, inline: only this object's lines are claimed) -- any LIVE host (the review's should-fix 1: one off
      // central's release still seats a joiner, so its lobby's detail still carries it), else null
      operatorOf: (hostId) => dir.get(hostId)?.operator ?? null,
      declaredOf: (hostId) => { const st = dir.liveState(hostId, now()); return st ? st.declaredPacks ?? [] : null; },
      // CMV-5: a pack lobby's record names its needs (`packs`, only when there are any); the probe is the queue's method
      canPlace: (archives, packs) => pl.forgeQueue(archives, packs).length > 0,
      place: async (game, text, base, archives, packs) => {
        forgeLayouts.set(game, text);
        const out = await pl.placeForge({ game, map: base, forge: { digest: forgeLayoutDigest(text), bytes: Buffer.byteLength(text, 'utf8'), archives: [...archives], ...(packs && packs.length > 0 ? { packs: packs.map((p) => ({ id: p.id, version: p.version, hash: p.hash })) } : {}) } }, archives);
        if (!out.placed) forgeLayouts.delete(game);
        return { placed: out.placed ? { hostId: out.placed.hostId, door: out.placed.door } : null, reasons: out.reasons };
      },
      token: (seat) => keys.signForgeToken(seat, now()),
      end: (game) => { forgeLayouts.delete(game); pl.endForge(game); },
      layoutFor: (hostId, game) => (pl.hostOf(game) === hostId ? forgeLayouts.get(game) ?? null : null),
      // SA-21b P1: a placed lobby's durable row on its split row, written whole or (null) deleted
      keep: (game, lobby) => { if (lobby) o.store.noteForgeLobby(game, lobby); else o.store.endForgeLobby(game); },
      // SA-21b P2: central's open -- the kept rows, each placed again on its host (its layout held for its fetch), the names
      kept: () => o.store.openForgeLobbies(),
      restore: (game, placed, text) => {
        if (!pl.restoreForge(game, placed)) return false;
        forgeLayouts.set(game, text);
        return true;
      },
      nameOf: (id) => o.store.account(id)?.name ?? null,
      // SA-7i P5: the placed lobbies' reports, pushes and answers; a lobby ended on its host lets its layout go too
      listen: (listener) => pl.listenForge({ ...listener, closed: (game) => { forgeLayouts.delete(game); listener.closed(game); } }),
      report: (game) => pl.forgeReport(game),
      kick: (game, seat, req, account, own) => pl.forgeKick(game, seat, req, account, own),   // its host judges, answers forgeKicked
      leave: (game) => pl.forgeLeave(game),
      handOn: (game, seq, seat, account) => pl.forgeHandOn(game, seq, seat, account),
      active: (game) => pl.forgeActive(game),                         // N2
      mute: (game, account, muted) => pl.forgeMute(game, account, muted),   // LATER 1684 F7: MODERATION-CORE's muteChanged
      lock: (game, state) => pl.forgeLock(game, state),               // the last re-check: the lock, state pushed whole             // SA-7i's re-check: central's choice of the successor
    };
    split = {
      directory: dir, placement, keys, replays: hostedReplays, forge, counters,
      link: { directory: dir, games: placement, results: hostResults, replays: hostedReplays, release: o.split.release, expected: o.split.expected, now, log: o.log, origins: o.allowedOrigins, counters },
    };
  }
  bridge = new GameBridge({
    lobby, sessions: accounts, rooms: o.rooms, now: o.now, log: o.log, ...(o.warmNavigation ? { warmNavigation: o.warmNavigation } : {}),
    ...(o.localMatchRecords ? { localMatchRecords: o.localMatchRecords } : {}), loadout: (id, mission, side) => o.store.loadout(id, mission, side), chat,
    respawnRules: o.respawnRules ?? RESPAWN_RULES_ENABLED, ...(o.roundOverrides ? { roundOverrides: o.roundOverrides } : {}),   // LATER 660
    applyResult: (r, game) => results.submit(r, game),
    ofReport: results.recorder.ofReport,
    toldOf: (id) => seatToldOf(o.store, board, id),                    // SVC-07c: the join's refresh, the queue's computation
    muted: (id) => entry.talkRefused(id),                              // LATER 1971: the mute gate for the rooms' voice
    marks,
    timedOut: (id) => entry.playRefused(id),                           // LATER 1684: no maps' seat in a timeout
    clanTag: (id) => seatClanTag(o.store, id),
    clanOf,
    ...(split && tokens ? { split: { placement: split.placement, tokens, directory: split.directory } } : {}),
  });
  const b = bridge;
  // SA-6 (SA.R19): a stored loadout saved by an account seated in a placed game, for its map, is pushed to the host.
  const loadoutStore = o.split ? {
    loadouts: (id: number) => o.store.loadouts(id),
    loadout: (id: number, mission: string, side: LoadoutSide) => o.store.loadout(id, mission, side),
    setLoadout: (id: number, mission: string, side: LoadoutSide, profile: LoadoutProfile) => { o.store.setLoadout(id, mission, side, profile); placement?.loadoutChanged(id, mission); },
    deleteLoadouts: (id: number) => o.store.deleteLoadouts(id),
  } : o.store;
  // CLAN-DOT: each row's presence the room service's seat or the menus' lobby, its place under PROFILE-PRIVACY
  // (ROSTER_ONLINE_STATE_READING, ROSTER_PLACE_WITHHELD_READING). LATER 2152: one service, `/clan/*`'s and the operator's delete
  const clans = new ClanService(o.store, { ladder: board, log: o.log, presence: roomPresence(rooms, loggedIn), sees: (asker, target) => playerInfo.sees(asker, target), invitationsChanged: (id) => { invites.mark(id); } });
  const http = [
    accountHandler(accounts, { allowedOrigins: o.allowedOrigins, log: o.log, trustProxy: o.trustProxy, registration: o.registration }),
    lobbyHandler(lobby, {
      allowedOrigins: o.allowedOrigins, log: o.log, trustProxy: o.trustProxy, identify: bearerIdentify(accounts),
      report: (player, id, report) => b.worldReport(player, id, report), chat, ignore, ladder: board,
      // SA-6 (SA.R22): a placed game's join with its door and token; the re-token (only with the split)
      join: (player, req) => b.joinGame(player, req),
      ...(split ? { gameToken: (player: LobbyPlayer, game: number) => b.retoken(player, game) } : {}),
      // the edition, asked at the join and the game token
      ownerFields: new OwnerFieldsService(o.store),   // OPT-15 (research 265 §1.5): the bearer's description, +0x9f..+0xe0 only
      playerInfo,                                     // SVC-15a (research 268 §1): /lobby/player-info
      friends: buddies,                               // SVC-16 (research 268 §2): /lobby/friend-*
      // NU-14: /lobby/account-id, AccountGetID -- the store's account of the name, logged in or not (CLAN-INVITES, the
      // owner's word 2026-11-10, against the best reading): ACCOUNT_GET_ID_PRESENCE_OWNER
      accountGetId: new AccountGetIdService({ accountByName: (name) => o.store.accountByName(name) }),
      ...(o.notices ? { notices: o.notices } : {}),   // SA-43c: the live notices on /lobby/chat-lines
      clanInvites: invites,                           // CLAN-INVITES: the invitee's mark on /lobby/chat-lines (CLAN_INVITE_LIVE_ADAPTATION)
      entry: { notices: (id) => entry.notices(id, accounts.pendingLoginMessages(id)), playRefused: (id) => entry.playRefused(id), addressRefused: (address) => askAddressBan(entry, address, o.now ?? Date.now, o.log), entered: o.entered },   // MODERATION-CORE: the caller's moderation messages on /lobby/chat-lines, once
      // LATER 455 (OT.R84, an adaptation): each listed room's ping door beside /lobby/channel-list's entries, only with the split
      ...(split ? { roomDoor: roomDoorOf(split, lobby, o.split?.devDoors === true, o.now ?? Date.now) } : {}),
    }),
    loadoutHandler(loadoutStore, { allowedOrigins: o.allowedOrigins, log: o.log, trustProxy: o.trustProxy, identify: bearerIdentify(accounts), maps: o.maps, allCreateGameMaps: o.allCreateGameMaps === true, ...(o.offered ? { offered: o.offered } : {}) }),   // SVC-24; BAM.R4 uses the same scope as the lobby
    modernHandler(lobby, o.store, { allowedOrigins: o.allowedOrigins, log: o.log, trustProxy: o.trustProxy, identify: bearerIdentify(accounts), playerInfo }),   // the modern UI's two reads (MU.R6): a browser adaptation, not the original's wire
    clanHandler(clans, { allowedOrigins: o.allowedOrigins, log: o.log, trustProxy: o.trustProxy, identify: bearerIdentify(accounts) }),   // SVC-08, SVC-09
    // SVC-09: the INVITATIONS row's CheckMyClanInvitations, the caller the session's (MLS.cs:1523-1529; was SVC-09a's sessionless
    // mount in main.ts); no ticket, or one of no session, 401 as the other clan paths (INVITE-TICKETLESS, research 273 §9)
    clanInvitationsHandler({ store: o.store, identify: bearerIdentify(accounts), allowedOrigins: o.allowedOrigins, log: o.log, trustProxy: o.trustProxy }),
    // SA-6: the game tokens' public keys for the match servers (SA-4's document), only with the split
    ...(split ? [keysHandler(split.keys, o.now ?? Date.now)] : []),
    // SA-9 (SA.R24): POST /replays/grant -- a hosted replay's fetch granted at Watch -- only with the split, ahead of the
    // replays' own handler (main.ts mounts it after these)
    // SA-7i P4: GET /hosts/forge-layout/<game> -- a placed forge lobby's layout, to its host's signed fetch -- with the split
    ...(split ? [forgeLayoutHandler({ directory: split.directory, layoutFor: split.forge.layoutFor, ...(o.now ? { now: o.now } : {}), log: o.log })] : []),
    ...(split ? [replayGrantHandler({
      hosted: split.replays, keys: split.keys, directory: split.directory, identify: bearerIdentify(accounts), allowedOrigins: o.allowedOrigins,
      // PR #753 fourth pass (MS.R2): every replay public, as main.ts's mountReplays `public` with the split -- any account's Watch
      public: { keys: split.keys, publicOf: (hostId: string) => split.replays.publicOf(hostId) },
      ...(o.split?.devDoors ? { devDoors: true } : {}), ...(o.now ? { now: o.now } : {}), log: o.log,
    })] : []),
    // SA-7h S4 (SA.R14): POST /lobby/room-pass -- a standing room's door and room token -- only with the split
    ...(split ? [roomPassHandler({
      directory: split.directory, keys: split.keys, passes: roomPasses, identify: bearerIdentify(accounts), allowedOrigins: o.allowedOrigins, guests: o.registration.guests,
      seatedElsewhere: (id) => b.holdsLocally(id) || lobby.gameOf(id) !== null,   // the review's F4: central's own seats
      leaveKept: (id) => { b.leaveKept(id); },
      timedOut: (id) => entry.playRefused(id),                         // LATER 1684
      ...(o.split?.devDoors ? { devDoors: true } : {}), ...(o.now ? { now: o.now } : {}), log: o.log,
    })] : []),
  ];
  const sweepSplit = (): void => {
    // MODERATION-CORE: each chat gate that changed since the last sweep (a write, a lift, a timed act run out) told to its host
    entry.sweep((id, muted) => { split?.placement.muteChanged(id, muted); });
    if (!split) return;
    entry.askAgain({ gameOf: (id) => lobby.gameOf(id), signedInAt: (id) => accounts.signedInAt(id), end: (id) => accounts.kick(id), leaveGame: (id) => lobby.leaveGame(id) });
    const t = (o.now ?? Date.now)();
    split.placement.sweep(t);                                          // before the directory forgets a grace
    split.directory.sweep(t);
  };
  return { accounts, lobby, bridge, results, ladder: board, entry, clans, http, sweep: () => { accounts.sweepSessions(); bridge.sweep(); sweepSplit(); }, ...(split ? { split } : {}) };
}
