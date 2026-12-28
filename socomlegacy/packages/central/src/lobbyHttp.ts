import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RoomBans } from '../../viewer/src/roomBans';
import { parseJson, readBody } from './accountHttp';
import type { AccountGetIdService } from './accountGetId';
import {
  LOBBY_STATUS, PAGE_SIZE_MAX_READING, type ClearFilterRequest, type CreateChannelRequest, type CreateGameRequest, type FindWorldRequest,
  type GameReport, type JoinChannelRequest, type JoinGameReply, type JoinGameRequest, type LobbyPlayer, type RoomService, type SetFilterRequest,
} from './lobby';
import {
  GAME_PASSWORD_TRIES_PER_ADDRESS_PLACEHOLDER, GAME_PASSWORD_TRIES_PER_WORLD_PLACEHOLDER, GAME_PASSWORD_WINDOW_MS_PLACEHOLDER, PasswordTries,
} from '../../match/src/limits';
import { clientAddress } from '../../match/src/server';
import type { ChatMessageRequest, ChatService } from './chat';
import type { Say, SayWithdrawn, SystemNotice } from './notices';
import type { PlayerNotice } from './edition';
import { FRIEND_STATUS, type FriendRequest, type FriendService } from './friends';
import type { IgnoreRequest, IgnoreService } from './ignore';
import {
  asksTheRating, clanListRequestValid, clanPositionRequestValid, LADDER_TYPE, listRequestValid, type ClanLadderListRequest, type ClanLadderPositionRequest,
  type LadderListRequest, type LadderPositionRequest, type LadderService,
} from './ladder';
import { OWNER_FIELDS, type OwnerFieldsService } from './ownerFields';
import { fitsField, WIDTHS } from './serviceStore';
import type { PlayerInfoRequest, PlayerInfoService } from './playerInfo';
import { roomPlayerList } from './roomPlayers';

/**
 * SVC-06's endpoint beside the WebSocket (research 154 §4), in the shape of SVC-05's `textsHandler`: `POST` JSON in
 * and out, the Origin checked before the body is read, one log line per request (the operation, the HTTP status, the
 * address; never a field of the body). A browser adaptation of the console's Medius requests: the transport is ours,
 * the requests' and replies' fields are the original's (`lobby.ts`). Unlike the texts, every operation is a logged-in
 * player's (Horizon refuses each without a session, `MLS.cs`).
 *
 * **The `identify` contract** (the mounting code's, SVC-07a / ONL-07; held by `test/lobbyHttp.test.ts`):
 * - it names the account from a server-side session the request carries (a cookie or a bearer token the server issued
 *   and can look up), never from the body: no field of a body is ever read as the caller's account;
 * - it returns null for a request it cannot tie to a live session: the endpoint answers 401 and reads no body -- the
 *   401's own body empty, or `{ reason }` when `bearerIdentify` noted one for the request (`SESSION_ENDED_REASONS`:
 *   SESSION-TAKEOVER's `SESSION_TAKEN_OVER_REASON`, a service adaptation);
 * - it may throw (its store down): the endpoint answers 500 with no body, logs the error's class only (never its
 *   message or stack) and goes on serving.
 *
 * A list's PageID and PageSize are 1..`PAGE_SIZE_MAX_READING` (400 past it). The request rate is the server's door's
 * (HARD-FLOOD, `limits.ts`); the password tries of `join-game` and `join-channel` are this handler's (HARD-FLOOD-2):
 * wrong tries counted per address and per world (`GAME_PASSWORD_TRIES_*_PLACEHOLDER`), and past either a try that
 * carries a password is answered 429 with InvalidPassword before it is compared -- the status the console shows for a
 * wrong password, so the page needs no new dialog (OT.R27); a join with an empty password is neither refused nor
 * counted by it. The address key spans every game: 10 wrong tries anywhere lock that address out of every private
 * game for the window (the owner's trade-off, HUMAN_TASKS H89).
 *
 * | path | body | answer |
 * |---|---|---|
 * | `/lobby/channel-list` | `{ pageId, pageSize }` | `{ entries: ChannelListEntry[] }` |
 * | `/lobby/create-channel` | CreateChannelRequest | WorldReply |
 * | `/lobby/find-world` | FindWorldRequest | WorldReply |
 * | `/lobby/join-channel` | JoinChannelRequest | WorldReply |
 * | `/lobby/set-filter` | SetFilterRequest | FilterReply |
 * | `/lobby/clear-filter` | ClearFilterRequest | `{ status }` |
 * | `/lobby/game-list` | `{ pageId, pageSize }` | `{ entries: GameListEntry[] }` |
 * | `/lobby/create-game` | CreateGameRequest | WorldReply |
 * | `/lobby/join-game` | JoinGameRequest | JoinGameReply |
 * | `/lobby/leave-game` | `{}` | `{ status }`: BACK out of a game's lobby (`leaveGame`: the host's leave ends its game) |
 * | `/lobby/leave-channel` | `{}` | `{ status }`: BACK out of a briefing room (`leaveRoom`) |
 *
 * SVC-07a's three (`LOBBY_BRIDGE_PATHS`, research 159 §4):
 *
 * | path | body | answer |
 * |---|---|---|
 * | `/lobby/world-report` | `{ mediusWorldId }` and WorldReport0's fields but the world status (`GameReport`) | `{ status }` (the host's only; the world status is the match room's: a body naming one is 400) |
 * | `/lobby/update-user-state` | `{ userAction }` (Lobby 0x49: 1 JoinedChatWorld, ...) | 204, no body: the message has no reply |
 * | `/lobby/version-server` | `{}` (Lobby 0x86) | 204, no body: our Horizon answers nothing (`MLS.cs:4075`) |
 *
 * SVC-18's three (`LOBBY_CHAT_PATHS`, research 263 §1-§3), mounted with a `chat` service:
 *
 * | path | body | answer |
 * |---|---|---|
 * | `/lobby/find-player` | `{ name }` (Lobby 0x39, search by name: a whisper's first step) | FindPlayerReply |
 * | `/lobby/chat` | ChatMessageRequest (Lobby 0x3b: `messageType` 0 a room's line with `targetId` -1, 1 a whisper) | 204, no body: the message has no reply |
 * | `/lobby/chat-lines` | `{}` | `{ lines: ChatFwd[], system?: SystemNotice[], says?: (Say \| SayWithdrawn)[], clanInvitations?: true }`: the caller's waiting `ChatFwdMessage`s (Lobby 0x3c), oldest first (`CHAT_POLL_ADAPTATION`); SA-43c: `system`, central's live notices (`notices.ts`), only when one is live; OA-2: `says`, the says in force and the pending withdrawals, only when one is; CLAN-INVITES: `clanInvitations`, once after the caller's received list changed (`CLAN_INVITE_LIVE_ADAPTATION`, `clanInviteLive.ts`); MODERATION-CORE: `modMessages`, the caller's messages not yet told live, once (`MessageShown[]`, `moderationService.ts`) |
 *
 * SVC-17's three (`LOBBY_IGNORE_PATHS`, research 263 §4), mounted with an `ignore` service:
 *
 * | path | body | answer |
 * |---|---|---|
 * | `/lobby/ignore-list` | `{}` (Lobby 0xc0 GetIgnoreList) | `{ entries: IgnoreEntry[] }`: the caller's rows, the last ending the list |
 * | `/lobby/ignore-add` | IgnoreRequest (Lobby 0xc2 AddToIgnoreList: `ignoreAccountId`) | `{ status }` |
 * | `/lobby/ignore-remove` | IgnoreRequest (Lobby 0xc4 RemoveFromIgnoreList) | `{ status }` |
 *
 * SVC-13's three and CLAN-BOARD-SERVER's two (`LOBBY_LADDER_PATHS`, research 261 §9, research 310 §3), mounted with a
 * `ladder` service; a body asking another stat than 0 or another order than 1 is one no console sends (400), and so is a
 * clan request with a tag the console does not write (`CLAN_LADDER_TAGS`):
 *
 * | path | body | answer |
 * |---|---|---|
 * | `/lobby/ladder-position` | `{ ladderStatIndex: 0, sortOrder: 1 }` (Lobby 0xf1 LadderPosition_ExtraInfo; SVC-15: the bearer's own account, as the console's +0x18 is the session's -- an `accountId` the bearer's alone) | LadderPositionReply |
 * | `/lobby/total-rankings` | `{ ladderType }` (Lobby 0xd8 GetTotalRankings: 0 the players', 1 the clans') | TotalRankingsReply |
 * | `/lobby/ladder-list` | LadderListRequest (Lobby 0xef LadderList_ExtraInfo0: stat 0, order 1, `startPosition`, `pageSize`) | `{ entries: LadderRow[] }`: the rows from the start (+0x20 each one's account id, SVC-15), the last ending the list |
 * | `/lobby/clan-ladder-position` | `{ clanId, ladderStatIndex: 0, sortOrder: 1, tag? }` (Lobby 0xd4 ClanLadderPosition, CLAN-BOARD-SERVER: any clan's id; `tag` "GetSurrounding" or absent) | ClanLadderPositionReply: `{ tag, status, ladderPosition, totalRankings }`, ClanNotFound off the clans' board |
 * | `/lobby/clan-ladder-list` | ClanLadderListRequest (Lobby 0xd2 ClanLadderList: `tag` "ClanLadderList" or "ClanLadderLeaders", stat 0, order 1, `startPosition`, `pageSize`) | `{ entries: ClanLadderRow[] }`: `{ tag, status, clanId, clanName, ladderPosition, endOfList }` from the start, the last ending the list; past the end one NoResult row |
 *
 * SVC-15a's one (`LOBBY_PLAYER_INFO_PATHS`, research 268 §1), mounted with a `playerInfo` service:
 *
 * | path | body | answer |
 * |---|---|---|
 * | `/lobby/player-info` | `{ accountId }` (Lobby 0x31 PlayerInfo, the original's) or `{ name }` (the page's own lookup), one of the two | PlayerInfoReply: `{ status, accountName, playerStatus, stats }`, the record served live and PROFILE-PRIVACY applied for the bearer (`playerInfo.ts`) |
 *
 * SVC-16's seven (`LOBBY_FRIEND_PATHS`, research 268 §2), mounted with a `friends` service; every list and request the
 * bearer's (`identify`), never a body's account:
 *
 * | path | body | answer |
 * |---|---|---|
 * | `/lobby/friend-list` | `{}` (Lobby 0xd6 GetBuddyList_ExtraInfo) | `{ entries: FriendEntry[] }`: the bearer's friends, each one's online state by PROFILE-PRIVACY, the last ending the list |
 * | `/lobby/friend-request` | `{ accountId }` (LobbyExt 0x05 AddToBuddyListConfirmation's +0x28) or `{ name }` (`FRIEND_REQUEST_BY_NAME_ADAPTATION`), one of the two | `{ status }` |
 * | `/lobby/friend-answer` | `{ accountId, status }` (LobbyExt 0x07: the requester, 2 to confirm or -985 to reject) | 204, no body: the message has no reply |
 * | `/lobby/friend-invitations` | `{}` (LobbyExt 0x08 GetBuddyInvitations) | `{ entries: FriendInvitation[] }`: the requests waiting on the bearer |
 * | `/lobby/friend-add` | `{ accountId }` (Lobby 0x3f AddToBuddyList, the direct add) | `{ status }` |
 * | `/lobby/friend-remove` | `{ accountId }` (Lobby 0x41 RemoveFromBuddyList) | `{ status }` |
 * | `/lobby/friend-events` | `{}` | `{ events: FriendEvent[] }`: the bearer's waiting pushes -- LobbyExt 0x06's forwards and Lobby 0x44's answers -- oldest first (`FRIEND_EVENTS_POLL_ADAPTATION`) |
 *
 * SVC-15's one (`LOBBY_ROOM_PLAYER_PATHS`, research 268 §3), the room service's own (mounted with it, as SVC-06's):
 *
 * | path | body | answer |
 * |---|---|---|
 * | `/lobby/room-player-list` | `{ mediusWorldId }` (Lobby 0xdc GetLobbyPlayerNames_ExtraInfo: the world the client is in, `FUN_002f1240` D:L192337) | `{ entries: RoomPlayerEntry[] }`: the bearer's room's players, the last ending the list; another world, or none, one NoResult row (`roomPlayers.ts`) |
 *
 * NU-14's one (`LOBBY_ACCOUNT_ID_PATHS`, research 273 §2.2, research 269 §1.6), mounted with an `accountGetId` service:
 *
 * | path | body | answer |
 * |---|---|---|
 * | `/lobby/account-id` | `{ accountName }` (Lobby 0x17 AccountGetID: the clan invite's and the ignore list's lookup of a typed name) | `{ status, accountId }` (`accountGetId.ts`) |
 *
 * SA-6's one (`LOBBY_GAME_TOKEN_PATHS`; the server split, SA.R22 (5); a product-track adaptation, no original), mounted
 * with a `gameToken` hook (central's split, `bridge.ts` `retoken`):
 *
 * | path | body | answer |
 * |---|---|---|
 * | `/lobby/game-token` | exactly `{ game }` (a positive integer: the game's `mediusWorldId`) | `{ status, door?, token? }`: a placed game's held seat both; a local game's held seat `{ status: 0 }` alone; refused GameNotFound (-977, the game ended), PlayerBanned (-972), Fail (-966: no seat held there now, or another host holds it); SA-21: HTTP 503 `{ refused: 'not yet' }` for a placed game central made again at its restart whose host has not said hello yet (ask again) |
 *
 * SA-6 also widens two answers for a **placed** game (SA.R22 (1)-(2)): `/lobby/join-game`'s and `/lobby/world-report`'s
 * success carries `door` and `token` beside its fields; a local game's answers are as above, byte for byte.
 */
export const LOBBY_PATHS = [
  '/lobby/channel-list', '/lobby/create-channel', '/lobby/find-world', '/lobby/join-channel', '/lobby/set-filter',
  '/lobby/clear-filter', '/lobby/game-list', '/lobby/create-game', '/lobby/join-game', '/lobby/leave-game',
  '/lobby/leave-channel',
] as const;

/**
 * SVC-07a's paths beside SVC-06's eleven: the host's world report, and the two session posts the client makes entering a
 * room (`FUN_002efc80` D:L191614-191667) -- Lobby 0x49 UpdateUserState, which has no reply (`FUN_00647c60`
 * D:L560224-560240 is posted with no callback; our Horizon acts on KeepAlive only, `MLS.cs:1440-1465`), and Lobby 0x86
 * VersionServer, which our Horizon leaves unanswered (no handler: `MLS.cs:4073-4077` logs it). Both answer 204: the
 * page waits for neither (ONL-11), and any request of the session -- these among them -- keeps it (`sessionOf`).
 */
export const LOBBY_BRIDGE_PATHS = ['/lobby/world-report', '/lobby/update-user-state', '/lobby/version-server'] as const;

/**
 * SVC-18's paths (`chat.ts`): answered only when the handler is given a `chat` service. A message longer than the
 * briefing room's keyboard (99 bytes, research 119 §5) is a body no console sends: 400 past `CHAT_BODY_CHARS_MAX`.
 */
export const LOBBY_CHAT_PATHS = ['/lobby/find-player', '/lobby/chat', '/lobby/chat-lines'] as const;

/** SVC-17's paths (`ignore.ts`): answered only when the handler is given an `ignore` service; the list is the caller's (identify's). */
export const LOBBY_IGNORE_PATHS = ['/lobby/ignore-list', '/lobby/ignore-add', '/lobby/ignore-remove'] as const;

/**
 * SVC-13's paths (`ladder.ts`): answered only when the handler is given a `ladder` service. The position is the bearer's
 * own (SVC-15): the console's 0xf1 carries the session's account (`DAT_0066a4f0` at +0x18, `FUN_002eafb0` D:L188987,
 * `FUN_002eb2c0` D:L189109) and no other, so a body naming another account is one no console sends (400); the ranking
 * page's rows show every account's position. CLAN-BOARD-SERVER's two (research 310 §3): the clan position takes the clan
 * id the console writes (`DAT_0044f59c` at +0x18, `FUN_002eab80` D:L188816) for any clan, as the list shows every clan's
 * place; the clan list takes the tag the console writes at +0 and echoes it in every row.
 */
export const LOBBY_LADDER_PATHS = [
  '/lobby/ladder-position', '/lobby/total-rankings', '/lobby/ladder-list', '/lobby/clan-ladder-position', '/lobby/clan-ladder-list',
] as const;

/**
 * OPT-15's path (`ownerFields.ts`; web research 265 §1, W22.R1): answered only when the handler is given an
 * `ownerFields` service. `{ description }` writes the caller's own record's description (+0x9f, cut at 0x40 bytes, `DESCRIPTION_SENT_MAX`) and
 * answers `{ description }`, the stored text; a body naming any other field, an account or no string description is
 * one no page of ours sends (400). The account is the bearer's (`identify`), never the body's.
 */
export const LOBBY_OWNER_PATHS = ['/lobby/owner-fields'] as const;

/**
 * SVC-15a's path (`playerInfo.ts`; research 268 §1): answered only when the handler is given a `playerInfo` service.
 * Any logged-in player may ask any account, as the original's PLAYER INFO does; what the answer shows the asker is
 * PROFILE-PRIVACY's (the record to anyone, where the player is to his roommates and friends). A body with both keys, neither,
 * another key, a non-integer id or a name past `CHAT_BODY_CHARS_MAX` is one no page sends (400).
 */
export const LOBBY_PLAYER_INFO_PATHS = ['/lobby/player-info'] as const;

/**
 * SVC-15's path (`roomPlayers.ts`; research 268 §3): the room's PLAYER LIST, the room service's own -- always this
 * handler's, as SVC-06's. Exactly `{ mediusWorldId }`, a safe integer (`exactBody`); any other body is one no page
 * sends (400). The rows are the bearer's room's only (`identify`'s player): another world is answered as one in none.
 */
export const LOBBY_ROOM_PLAYER_PATHS = ['/lobby/room-player-list'] as const;

/**
 * NU-14's path (`accountGetId.ts`): answered only when the handler is given an `accountGetId` service. Exactly
 * `{ accountName }`, a string of at most `CHAT_BODY_CHARS_MAX` (as `/lobby/find-player`'s name, which the two pages
 * asked before); any other body is one no page sends (400). A name past the account field is answered, not refused:
 * AccountNotFound, as the console's popup expects.
 */
export const LOBBY_ACCOUNT_ID_PATHS = ['/lobby/account-id'] as const;

/** SA-6's path (SA.R22 (5)): answered only when the handler is given a `gameToken` hook. */
export const LOBBY_GAME_TOKEN_PATHS = ['/lobby/game-token'] as const;

/** SA-6: an answer that may carry a placed game's door and token (SA.R22). */
export interface SeatPassAnswer {
  status: number; door?: string; token?: string;
  /** SA-21: the re-token of a game whose host has not confirmed it since central's restart -- answered 503 `{ refused: 'not yet' }`. */
  notYet?: true;
}

/**
 * SVC-16's paths (`friends.ts`; research 268 §2): answered only when the handler is given a `friends` service. Every body
 * is exact, as `/lobby/player-info`'s (`exactBody`): no key but its own, an id a positive safe integer, a name a string
 * that fits the account name's field (`fitsField`, 31 bytes); the request `{ accountId }` or `{ name }`, the answer's
 * status one of the two the console sends (D:L202125, D:L202149); the three reads `{}`. Any other is a body no page sends (400).
 */
export const LOBBY_FRIEND_PATHS = [
  '/lobby/friend-list', '/lobby/friend-request', '/lobby/friend-answer', '/lobby/friend-invitations', '/lobby/friend-add',
  '/lobby/friend-remove', '/lobby/friend-events',
] as const;

/** The longest `message` (and `name`) a chat body may carry: the briefing room's keyboard's 99 bytes (research 119 §5). */
export const CHAT_BODY_CHARS_MAX = 99;

/**
 * The `identify` SVC-07a mounts: the session a request's `Authorization: Bearer <ticket>` names (the ticket a login
 * answered, SVC-03's `AccountService.sessionOf`), else null. Never a cookie (a cross-site request carries none of
 * ours) and never a field of the body.
 */
export function bearerIdentify(sessions: {
  sessionOf(ticket: string): LobbyPlayer | null;
  endedBy?(ticket: string): string | null;
}): (req: IncomingMessage) => LobbyPlayer | null {
  return (req) => {
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    if (!m) return null;
    const who = sessions.sessionOf(m[1]!);
    // SESSION-TAKEOVER: a ticket a takeover displaced -- its 401 says so (`SESSION_ENDED_REASONS`).
    const why = who === null ? sessions.endedBy?.(m[1]!) ?? null : null;
    if (why !== null) SESSION_ENDED_REASONS.set(req, why);
    return who;
  };
}

/**
 * SESSION-TAKEOVER's fold (the merge controller's condition, 2026-10-15; server `accounts.ts`,
 * `SESSION_TAKEN_OVER_REASON`): why `bearerIdentify` found no session for a request, when the accounts know -- a ticket
 * a login's takeover displaced. The lobby endpoint's 401 carries it as `{ reason }`, so the page that held the ticket
 * can say the account signed in elsewhere (viewer `connectHost.ts`, `SIGNED_IN_ELSEWHERE_ADAPTATION`). Told only to a
 * request that carries that ticket. A service adaptation (OT.R27): the console's lobby connection had no such answer.
 */
export const SESSION_ENDED_REASONS = new WeakMap<IncomingMessage, string>();

/**
 * FG-28 (W19.R6; the owner's ruling OT.R55, clause 1 -- forge only; a product-track adaptation): the forge's own
 * bearer, for the forge lobby's routes and no other's. As `bearerIdentify`, and a guest's ticket too
 * (`AccountService.sessionOf(ticket, { guests: true })`): the guest's id and name, marked `guest: true`. Every other
 * mount keeps `bearerIdentify`, to which a guest's ticket is no session (401).
 */
export function forgeBearerIdentify(
  sessions: { sessionOf(ticket: string, opts: { guests: true }): (LobbyPlayer & { guest?: true }) | null },
): (req: IncomingMessage) => (LobbyPlayer & { guest?: true }) | null {
  return (req) => {
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    return m ? sessions.sessionOf(m[1]!, { guests: true }) : null;
  };
}

export interface LobbyHttpOptions {
  /** The page origins allowed to call the endpoint, as `accountHttp.ts`'s and `serverTexts.ts`'s. */
  allowedOrigins: readonly string[];
  log: (entry: Record<string, unknown>) => void;
  trustProxy?: boolean;
  /** The account a request is made for, from its server-side session (the contract above); null: 401; a throw: 500. */
  identify: (req: IncomingMessage) => LobbyPlayer | null;
  /**
   * The host's world report, checked and applied (SVC-07a's `GameBridge.worldReport`, which makes the game's match room
   * and drives the world status); absent, the service's `reportGame` as it stands. Answers the status -- a number,
   * answered `{ status }` -- or (SA-6) a placed game's answer, at once or once its placement settles.
   */
  report?: (player: LobbyPlayer, mediusWorldId: number, report: GameReport) => number | SeatPassAnswer | Promise<SeatPassAnswer>;
  /** SA-6: the join (`GameBridge.joinGame`: a placed game's with its door and token); absent, the service's `joinGame`. */
  join?: (player: LobbyPlayer, req: JoinGameRequest) => JoinGameReply & { door?: string; token?: string };
  /** SA-6: the re-token (`GameBridge.retoken`); absent, `LOBBY_GAME_TOKEN_PATHS` are not this handler's. */
  gameToken?: (player: LobbyPlayer, game: number) => SeatPassAnswer;
  /** The password tries' clock (ms; tests set it). */
  now?: () => number;
  /** SVC-18: the chat service; absent, `LOBBY_CHAT_PATHS` are not this handler's. */
  chat?: ChatService;
  /** SVC-17: the ignore list; absent, `LOBBY_IGNORE_PATHS` are not this handler's. */
  ignore?: IgnoreService;
  /** SVC-13: the ladder; absent, `LOBBY_LADDER_PATHS` are not this handler's. */
  ladder?: LadderService;
  /** OPT-15: the owner-fields operation; absent, `LOBBY_OWNER_PATHS` are not this handler's. */
  ownerFields?: OwnerFieldsService;
  /** SVC-15a: PLAYER INFO's lookup; absent, `LOBBY_PLAYER_INFO_PATHS` are not this handler's. */
  playerInfo?: PlayerInfoService;
  /** SVC-16: the friends; absent, `LOBBY_FRIEND_PATHS` are not this handler's. */
  friends?: FriendService;
  /** NU-14: AccountGetID; absent, `LOBBY_ACCOUNT_ID_PATHS` are not this handler's. */
  accountGetId?: AccountGetIdService;
  /**
   * SA-43c RESTART-NOTICE (an adaptation): central's notices (`notices.ts` `Notices`), their live ones carried by
   * `/lobby/chat-lines` as `system`; absent, the reply is the lines alone. OA-2 (OA.R2, OA.R3; an adaptation): the says
   * in force (`says`) and the withdrawals still before their say's `until` (`withdrawn`), carried as `says`; a store
   * without them carries none.
   */
  notices?: { live(now: number): readonly SystemNotice[]; says?(now: number): readonly Say[]; withdrawn?(now: number): readonly SayWithdrawn[] };
  /**
   * CLAN-INVITES (`CLAN_INVITE_LIVE_ADAPTATION`, `clanInviteLive.ts`; a browser adaptation): the caller's mark, taken
   * by `/lobby/chat-lines` -- `clanInvitations: true` once after its received list changed. Absent, never carried.
   */
  clanInvites?: { take(accountId: number): boolean };
  /**
   * The edition's notices (LATER 1682; product track, an adaptation): the caller's messages not yet told
   * live (the edition's, `edition.ts`, told by the asking), carried by `/lobby/chat-lines` as `modMessages`.
   */
  entry: {
    notices(accountId: number): readonly PlayerNotice[];
    playRefused(accountId: number): boolean;
    /** Whether a request from `address` is refused: a join, a game token, a world report -- PlayerBanned, before it is applied. */
    addressRefused(address: string): boolean;
    /** Told a join's or a create's account and address once it is answered Success; never changes the answer, a throw ignored. */
    entered(accountId: number, address: string): void;
  };
  /**
   * LATER 455 (OT.R84; product track, a browser adaptation): a listed room's door origin for the page's PING probe
   * (`placement.ts` `roomPingDoor`), or null; `/lobby/channel-list` then answers `{ entries, doors }`, one door an entry
   * in the entries' order (the original's eight-field entries unchanged). Absent, `{ entries }` alone.
   */
  roomDoor?: (mediusWorldId: number) => string | null;
}

type Body = Record<string, unknown>;
/** The body's fields of the given kinds, or null when one is missing or of another kind. */
function fields<T>(body: Body, ints: readonly string[], texts: readonly string[] = []): T | null {
  const out: Body = {};
  for (const k of ints) {
    if (!Number.isSafeInteger(body[k])) return null;
    out[k] = body[k];
  }
  for (const k of texts) {
    if (typeof body[k] !== 'string') return null;
    out[k] = body[k];
  }
  return out as T;
}

const PAGE = ['pageId', 'pageSize'] as const;
/** A page the client could ask: PageID and PageSize from 1, PageSize at most PAGE_SIZE_MAX_READING. */
function pageOf(body: Body): { pageId: number; pageSize: number } | null {
  const p = fields<{ pageId: number; pageSize: number }>(body, PAGE);
  return p && p.pageId >= 1 && p.pageId <= 0xffff && p.pageSize >= 1 && p.pageSize <= PAGE_SIZE_MAX_READING ? p : null;
}
/** The world report's fields a page may send: WorldReport0's but the world status, which is the match room's. */
const REPORT_INTS = ['minPlayers', 'maxPlayers', 'gameLevel', 'playerSkillLevel', 'rulesSet', 'genericField1', 'genericField2', 'genericField3'] as const;
const REPORT_TEXTS = ['gameName', 'gameStats'] as const;
/** A report's fields, each optional but of its kind, or null. */
function reportOf(body: Body): { mediusWorldId: number; report: GameReport } | null {
  if (!Number.isSafeInteger(body['mediusWorldId']) || 'worldStatus' in body) return null;
  const report: Record<string, unknown> = {};
  for (const k of REPORT_INTS) {
    if (body[k] === undefined) continue;
    if (!Number.isSafeInteger(body[k])) return null;
    report[k] = body[k];
  }
  for (const k of REPORT_TEXTS) {
    if (body[k] === undefined) continue;
    if (typeof body[k] !== 'string') return null;
    report[k] = body[k];
  }
  return { mediusWorldId: body['mediusWorldId'] as number, report: report as GameReport };
}

/** An answer with no body (a Medius message with no reply): the handler sends 204. */
const NO_REPLY = Symbol('no reply');

const CREATE_GAME_INTS = ['applicationId', 'minPlayers', 'maxPlayers', 'gameLevel', 'playerSkillLevel', 'rulesSet', 'genericField1', 'genericField2', 'genericField3', 'gameHostType'] as const;

/** A reply the handler sends 429: a password try past the limiter (`PasswordTries`). */
const TRIES_REFUSED = Symbol('password tries');

/**
 * A join that carries a password, through the limiter: refused (TRIES_REFUSED, with the reply the service would give a
 * wrong password) when its address or its world is past its wrong tries; else answered, and a wrong password counted
 * against both.
 */
function triedJoin<T extends { status: number }>(tries: PasswordTries, address: string, world: string, password: string, refused: T, join: () => T): T | { [TRIES_REFUSED]: T } {
  const keys = [`a:${address}`, `w:${world}`];
  if (password !== '' && (tries.limited(keys[0]!, GAME_PASSWORD_TRIES_PER_ADDRESS_PLACEHOLDER) || tries.limited(keys[1]!, GAME_PASSWORD_TRIES_PER_WORLD_PLACEHOLDER))) {
    return { [TRIES_REFUSED]: refused };
  }
  const out = join();
  // An empty password is the page asking (the join of a game it took for open), not a guess: never counted.
  if (out.status === S_INVALID_PASSWORD && password !== '') tries.fail(...keys);
  return out;
}
/** `MediusCallbackStatus` InvalidPassword (`LOBBY_STATUS`, -978): what a wrong password, and a try past the limiter, answer. */
const S_INVALID_PASSWORD = LOBBY_STATUS.InvalidPassword;

/** A join's answer passed on, its address told to the edition (`LobbyHttpOptions.entry.entered`) when it is Success; whatever that does, the answer is the same. */
function entered<T extends { status: number }>(opts: LobbyHttpOptions, player: LobbyPlayer, address: string, out: T): T {
  if (out.status === LOBBY_STATUS.Success) {
    try { opts.entry.entered(player.accountId, address); } catch { /* a failure there is the edition's own to log */ }
  }
  return out;
}

/** The operation of a path, answered from the service for the identified player; null: a malformed body. */
function answer(lobby: RoomService, op: string, player: LobbyPlayer, body: Body, opts: LobbyHttpOptions, tries: PasswordTries, address: string): unknown {
  switch (op) {
    case 'world-report': {
      const r = reportOf(body);
      if (!r) return null;
      // the c8845eed65 review, finding 6: asked before the report is applied
      if (opts.entry.addressRefused(address)) return { status: LOBBY_STATUS.PlayerBanned };
      const out = (opts.report ?? ((p, id, rep) => lobby.reportGame(p.accountId, id, rep)))(player, r.mediusWorldId, r.report);
      return typeof out === 'number' ? { status: out } : out;           // SA-6: a placed game's answer, or its promise
    }
    case 'game-token': {
      const r = exactBody(body, { game: 'id' }) as { game: number } | null;
      // the edition is asked before a token is minted
      if (r && opts.gameToken && opts.entry.addressRefused(address)) return { status: LOBBY_STATUS.PlayerBanned };   // gameToken.ts RETOKEN_STATUS.banned
      return r && opts.gameToken ? opts.gameToken(player, r.game) : null;
    }
    case 'update-user-state':
      return Number.isSafeInteger(body['userAction']) ? NO_REPLY : null;
    case 'version-server':
      return NO_REPLY;
    case 'channel-list': {
      const p = pageOf(body);
      if (!p) return null;
      const entries = lobby.channelList(p.pageId, p.pageSize);
      // LATER 455 (OT.R84): each room's ping door beside the original's entries, never in them
      const roomDoor = opts.roomDoor;
      return roomDoor ? { entries, doors: entries.map((e) => (e.status === LOBBY_STATUS.Success ? roomDoor(e.mediusWorldId) : null)) } : { entries };
    }
    case 'create-channel': {
      const r = fields<CreateChannelRequest>(body, ['applicationId', 'maxPlayers'], ['lobbyName', 'lobbyPassword']);
      return r && lobby.createChannel(player, r);
    }
    case 'find-world': {
      const r = fields<FindWorldRequest>(body, ['worldType'], ['name']);
      return r && lobby.findWorldByName(player, r);
    }
    case 'join-channel': {
      const r = fields<JoinChannelRequest>(body, ['mediusWorldId'], ['lobbyChannelPassword']);
      return r && triedJoin(tries, address, `room:${r.mediusWorldId}`, r.lobbyChannelPassword, { status: S_INVALID_PASSWORD, mediusWorldId: -1 }, () => lobby.joinChannel(player, r));
    }
    case 'set-filter': {
      const r = fields<SetFilterRequest>(body, ['filterField', 'comparisonOperator', 'baselineValue']);
      return r && lobby.setGameListFilter(player, r);
    }
    case 'clear-filter': {
      const r = fields<ClearFilterRequest>(body, ['filterId']);
      return r && lobby.clearGameListFilter(player, r);
    }
    case 'game-list': {
      const p = pageOf(body);
      return p && { entries: lobby.gameList(player, p.pageId, p.pageSize) };
    }
    case 'create-game': {
      const r = fields<CreateGameRequest>(body, CREATE_GAME_INTS, ['gameName', 'gamePassword', 'spectatorPassword']);
      // MOD_TIMEOUT_EFFECT_ADAPTATION: a timeout in force makes no game -- Fail, before anything moves
      if (r && opts.entry.playRefused(player.accountId)) return { status: LOBBY_STATUS.Fail, mediusWorldId: -1 };
      // DAY-5a (DAY.R5; an adaptation): the optional variant positions handed on whole -- `createGame` refuses a malformed one Fail;
      // ROOM-BANS (an adaptation): the optional bans the same way
      return r && entered(opts, player, address, lobby.createGame(player, {
        ...r,
        ...(body['variants'] !== undefined ? { variants: body['variants'] as number[] } : {}),
        ...(body['bans'] !== undefined ? { bans: body['bans'] as RoomBans } : {}),
      }));
    }
    case 'join-game': {
      const r = fields<JoinGameRequest>(body, ['mediusWorldId', 'joinType'], ['gamePassword']);
      // MOD_TIMEOUT_EFFECT_ADAPTATION: a timeout in force joins no game -- Fail, before any seat moves
      if (r && opts.entry.playRefused(player.accountId)) return { status: LOBBY_STATUS.Fail, gameHostType: 0, mediusWorldId: -1 };
      // the edition is asked before any seat moves
      if (r && opts.entry.addressRefused(address)) return { status: LOBBY_STATUS.PlayerBanned, gameHostType: lobby.game(r.mediusWorldId)?.gameHostType ?? 0, mediusWorldId: -1 };
      if (!r) return r;
      // the join's address told once the answer is Success, on both paths below (`entered`)
      const joined = () => entered(opts, player, address, opts.join ? opts.join(player, r) : lobby.joinGame(player, r));
      // LATER 2514 (PW-TRIES-CREATOR; product track, an adaptation of the port's own limiter): the game's own host account's
      // join -- the create screen's join of the game it just made -- is not the limiter's, neither refused by it nor
      // counted, so a creator whose address is limited is not locked out of its own game; another account at that address,
      // and the world's own count, are as before
      if (lobby.game(r.mediusWorldId)?.hostAccountId === player.accountId) return joined();
      return triedJoin(tries, address, `game:${r.mediusWorldId}`, r.gamePassword, {
        status: S_INVALID_PASSWORD, gameHostType: lobby.game(r.mediusWorldId)?.gameHostType ?? 0, mediusWorldId: -1,
      }, joined);
    }
    case 'leave-game':
      lobby.leaveGame(player.accountId);
      return { status: 0 };
    case 'leave-channel':
      lobby.leaveRoom(player.accountId);
      return { status: 0 };
    case 'find-player': {
      const r = fields<{ name: string }>(body, [], ['name']);
      return r && opts.chat && r.name.length <= CHAT_BODY_CHARS_MAX ? opts.chat.findPlayer(r.name) : null;
    }
    case 'account-id': {
      const keys = Object.keys(body);
      const name = body['accountName'];
      if (!opts.accountGetId || keys.length !== 1 || keys[0] !== 'accountName' || typeof name !== 'string' || name.length > CHAT_BODY_CHARS_MAX) return null;
      return opts.accountGetId.lookup(player, { accountName: name });
    }
    case 'chat': {
      const r = fields<ChatMessageRequest>(body, ['messageType', 'targetId'], ['message']);
      if (!r || !opts.chat || r.message.length > CHAT_BODY_CHARS_MAX) return null;
      opts.chat.send(player, r);
      return NO_REPLY;
    }
    case 'chat-lines': {
      if (!opts.chat) return null;
      const now = (opts.now ?? Date.now)();
      const system = opts.notices?.live(now) ?? [];   // SA-43c: the key only when a notice is live
      // OA-2 (OA.R3): the says under their own key, so `system` keeps its shape and content and a page from before OA
      // never routes a say into the restart popup; the says in force, then the withdrawals (`{ id, withdrawn: true }`)
      // still before their say's until. Told at every poll, as `system` is: central keeps no per-page watermark, the
      // page shows each id once (OA-3). A say's `game` is the page's filter; every requester is told every say.
      const says: (Say | SayWithdrawn)[] = [
        ...(opts.notices?.says?.(now) ?? []),
        ...(opts.notices?.withdrawn?.(now) ?? []).map(({ id }) => ({ id, withdrawn: true as const })),
      ];
      const invites = opts.clanInvites?.take(player.accountId) === true;   // CLAN_INVITE_LIVE_ADAPTATION: the key only when marked
      const modMessages = opts.entry.notices(player.accountId);   // the key only when one is told
      return {
        lines: opts.chat.lines(player.accountId), ...(system.length > 0 ? { system } : {}), ...(says.length > 0 ? { says } : {}),
        ...(invites ? { clanInvitations: true as const } : {}), ...(modMessages.length > 0 ? { modMessages } : {}),
      };
    }
    case 'ignore-list':
      return opts.ignore ? { entries: opts.ignore.list(player) } : null;
    case 'ignore-add':
    case 'ignore-remove': {
      const r = fields<IgnoreRequest>(body, ['ignoreAccountId']);
      if (!r || !opts.ignore) return null;
      return op === 'ignore-add' ? opts.ignore.add(player, r) : opts.ignore.remove(player, r);
    }
    case 'ladder-position': {
      // SVC-15: the bearer's own position (0xf1's +0x18 the session's account); an `accountId` only the bearer's.
      const r = fields<Omit<LadderPositionRequest, 'accountId'>>(body, ['ladderStatIndex', 'sortOrder']);
      if (!r || !opts.ladder || !asksTheRating(r) || ('accountId' in body && body['accountId'] !== player.accountId)) return null;
      return opts.ladder.position({ ...r, accountId: player.accountId });
    }
    case 'total-rankings': {
      const r = fields<{ ladderType: number }>(body, ['ladderType']);
      return r && opts.ladder && (r.ladderType === LADDER_TYPE.Player || r.ladderType === LADDER_TYPE.Clan) ? opts.ladder.totalRankings(r) : null;
    }
    case 'ladder-list': {
      const r = fields<LadderListRequest>(body, ['ladderStatIndex', 'sortOrder', 'startPosition', 'pageSize']);
      // SVC-15a: the rows' online state under PROFILE-PRIVACY for the bearer (research 268 §1.5).
      return r && opts.ladder && listRequestValid(r) ? { entries: opts.ladder.list(r, player.accountId) } : null;
    }
    case 'clan-ladder-position': {
      // CLAN-BOARD-SERVER (0xd4): the clan id, stat 0, order 1; the optional tag ("GetSurrounding") a string when present.
      const r = fields<ClanLadderPositionRequest>(body, ['clanId', 'ladderStatIndex', 'sortOrder']);
      if (!r || !opts.ladder || ('tag' in body && typeof body['tag'] !== 'string')) return null;
      const req: ClanLadderPositionRequest = 'tag' in body ? { ...r, tag: body['tag'] as string } : r;
      return clanPositionRequestValid(req) ? opts.ladder.clanPosition(req) : null;
    }
    case 'clan-ladder-list': {
      // CLAN-BOARD-SERVER (0xd2): the tag, stat 0, order 1, the start and the page, as the players' list's bounds.
      const r = fields<ClanLadderListRequest>(body, ['ladderStatIndex', 'sortOrder', 'startPosition', 'pageSize'], ['tag']);
      return r && opts.ladder && clanListRequestValid(r) ? { entries: opts.ladder.clanList(r) } : null;
    }
    case 'owner-fields': {
      // The owned fields only (`OWNER_FIELDS`): any other key -- a counter, the rating, an account -- refuses the body.
      if (!opts.ownerFields || typeof body['description'] !== 'string' || !Object.keys(body).every((k) => (OWNER_FIELDS as readonly string[]).includes(k))) return null;
      return opts.ownerFields.write(player.accountId, { description: body['description'] });
    }
    case 'player-info': {
      const r = playerInfoRequestOf(body);
      return r && opts.playerInfo ? opts.playerInfo.lookup(player, r) : null;
    }
    case 'friend-list':
      return opts.friends && exactBody(body, {}) ? { entries: opts.friends.list(player) } : null;
    case 'friend-request': {
      const r = exactBody(body, { accountId: 'id' }) ?? exactBody(body, { name: 'name' });
      return r && opts.friends ? opts.friends.request(player, r as FriendRequest) : null;
    }
    case 'friend-answer': {
      const r = exactBody(body, { accountId: 'id', status: 'int' }) as { accountId: number; status: number } | null;
      if (!r || !opts.friends || (r.status !== FRIEND_STATUS.RequestAccepted && r.status !== FRIEND_STATUS.RequestDenied)) return null;
      opts.friends.answer(player, r);
      return NO_REPLY;
    }
    case 'friend-invitations':
      return opts.friends && exactBody(body, {}) ? { entries: opts.friends.invitations(player) } : null;
    case 'friend-add':
    case 'friend-remove': {
      const r = exactBody(body, { accountId: 'id' }) as { accountId: number } | null;
      if (!r || !opts.friends) return null;
      return op === 'friend-add' ? opts.friends.add(player, r) : opts.friends.remove(player, r);
    }
    case 'friend-events':
      return opts.friends && exactBody(body, {}) ? { events: opts.friends.events(player.accountId) } : null;
    case 'room-player-list': {
      const r = exactBody(body, { mediusWorldId: 'int' }) as { mediusWorldId: number } | null;
      return r && { entries: roomPlayerList(lobby, player, r) };
    }
    default:
      return null;
  }
}

/** A PlayerInfo body: exactly `{ accountId }` (a safe integer) or `{ name }` (a string of at most `CHAT_BODY_CHARS_MAX`), else null. */
function playerInfoRequestOf(body: Body): PlayerInfoRequest | null {
  const keys = Object.keys(body);
  if (keys.length !== 1) return null;
  if (keys[0] === 'accountId') return Number.isSafeInteger(body['accountId']) ? { accountId: body['accountId'] as number } : null;
  if (keys[0] === 'name') return typeof body['name'] === 'string' && body['name'].length <= CHAT_BODY_CHARS_MAX ? { name: body['name'] } : null;
  return null;
}

/**
 * SVC-16: a body of exactly the keys `shape` names, each of its kind -- `id` a positive safe integer, `int` a safe integer,
 * `name` a string that fits the account name's field (`fitsField`, `WIDTHS.accountName`) -- and no other key; else null.
 */
function exactBody(body: Body, shape: Record<string, 'id' | 'int' | 'name'>): Body | null {
  const keys = Object.keys(body);
  if (keys.length !== Object.keys(shape).length || !keys.every((k) => k in shape)) return null;
  for (const [k, kind] of Object.entries(shape)) {
    const v = body[k];
    if (kind === 'name' ? !(typeof v === 'string' && fitsField(v, WIDTHS.accountName))
      : !Number.isSafeInteger(v) || (kind === 'id' && (v as number) <= 0)) return null;
  }
  return body;
}

/**
 * LATER 805 (product track: central's own logging, no original behind it). The window over which the lobby's answered
 * requests are counted per op and written as one line (`{ msg: 'lobby', polls: { <op>: n }, windowMs, from }`, no address:
 * every count falls in the window that starts at `from` and lasts `windowMs`, since a request past it writes the line first),
 * in place of a line per request: central wrote 1.27 million of those a day, each with the caller's address
 * (agent-mail evidence central-logs-2026-11-09).
 */
export const LOBBY_LOG_WINDOW_MS = 60_000;
/** LATER 805: an answer that took this long or longer keeps its own line, with `ms`, though it is a 2xx. */
export const LOBBY_SLOW_MS = 1_000;

/**
 * LATER 805: the per-op count of answered requests. Written by the first request after the window has passed (lazily,
 * so no timer outlives the handler); a window with no request writes nothing, and the count of the last window before a
 * quiet spell is written by the request that ends it. A restart drops the window it is in (up to `LOBBY_LOG_WINDOW_MS` of
 * counts); a successful call's own time is no longer in the journal -- a slow or failed one keeps its line.
 */
class PollCounts {
  private counts = new Map<string, number>();
  private since: number;
  constructor(private readonly clock: () => number, private readonly log: (entry: Record<string, unknown>) => void) {
    this.since = clock();
  }
  count(op: string): void { this.counts.set(op, (this.counts.get(op) ?? 0) + 1); }
  flushIfDue(): void {
    const now = this.clock();
    if (now - this.since < LOBBY_LOG_WINDOW_MS) return;
    if (this.counts.size > 0) {
      this.log({ level: 'info', msg: 'lobby', polls: Object.fromEntries([...this.counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), windowMs: LOBBY_LOG_WINDOW_MS, from: new Date(this.since).toISOString() });
      this.counts = new Map();
    }
    this.since = now;
  }
}

/** The handler a `MatchServer`'s `http` list takes: true when the path is its own. */
export function lobbyHandler(lobby: RoomService, opts: LobbyHttpOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const allowed = new Set(opts.allowedOrigins);
  const tries = new PasswordTries(GAME_PASSWORD_WINDOW_MS_PLACEHOLDER, opts.now ?? Date.now);
  const clock = opts.now ?? Date.now;
  const polls = new PollCounts(clock, opts.log);
  return (req, res) => {
    polls.flushIfDue();
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (!(LOBBY_PATHS as readonly string[]).includes(path) && !(LOBBY_BRIDGE_PATHS as readonly string[]).includes(path)
      && !(LOBBY_ROOM_PLAYER_PATHS as readonly string[]).includes(path)
      && !(opts.chat && (LOBBY_CHAT_PATHS as readonly string[]).includes(path))
      && !(opts.ignore && (LOBBY_IGNORE_PATHS as readonly string[]).includes(path))
      && !(opts.ladder && (LOBBY_LADDER_PATHS as readonly string[]).includes(path))
      && !(opts.ownerFields && (LOBBY_OWNER_PATHS as readonly string[]).includes(path))
      && !(opts.playerInfo && (LOBBY_PLAYER_INFO_PATHS as readonly string[]).includes(path))
      && !(opts.friends && (LOBBY_FRIEND_PATHS as readonly string[]).includes(path))
      && !(opts.accountGetId && (LOBBY_ACCOUNT_ID_PATHS as readonly string[]).includes(path))
      && !(opts.gameToken && (LOBBY_GAME_TOKEN_PATHS as readonly string[]).includes(path))) return false;
    const op = path.slice('/lobby/'.length);
    const origin = req.headers.origin;
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, opts.trustProxy ?? false);
    const began = clock();
    // LATER 805: a 2xx answered in time is counted, not written; a refusal, an error or a slow answer keeps its own line
    const line = (http: number): void => {
      const ms = clock() - began;
      if (http >= 200 && http < 300 && ms < LOBBY_SLOW_MS) { polls.count(op); return; }
      opts.log({ level: 'info', msg: 'lobby', op, http, address, ...(ms >= LOBBY_SLOW_MS ? { ms } : {}) });
    };
    if (typeof origin !== 'string' || !allowed.has(origin)) {
      res.writeHead(403, { 'cache-control': 'no-store' });
      res.end();
      req.resume();
      line(403);
      return true;
    }
    const cors = { 'access-control-allow-origin': origin, vary: 'Origin', 'cache-control': 'no-store' };
    const reply = (http: number, body: unknown = null): void => {
      res.writeHead(http, body === null ? cors : { ...cors, 'content-type': 'application/json' });
      res.end(body === null ? undefined : JSON.stringify(body));
      line(http);
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...cors, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type, authorization',
        'access-control-max-age': '600',
      });
      res.end();
      return true;
    }
    if (req.method !== 'POST') { req.resume(); reply(405); return true; }
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) { req.resume(); reply(415); return true; }
    let player: LobbyPlayer | null;
    try {
      player = opts.identify(req);
    } catch (e: unknown) {
      req.resume();
      reply(500);
      opts.log({ level: 'error', msg: 'lobby', op, error: e instanceof Error ? e.name : 'unknown' });
      return true;
    }
    if (!player) { const why = SESSION_ENDED_REASONS.get(req); req.resume(); reply(401, why === undefined ? null : { reason: why }); return true; }
    const who = player;
    void readBody(req).then(async (raw) => {
      const body = raw === null ? null : parseJson(raw);
      // SA-6: a placed game's world report answers once its placement settles (`await` passes every other answer as it is).
      const out: unknown = body ? await answer(lobby, op, who, body, opts, tries, address) : null;
      if (out === null) { reply(400); return; }
      if (typeof out === 'object' && TRIES_REFUSED in out) { reply(429, (out as { [TRIES_REFUSED]: unknown })[TRIES_REFUSED]); return; }
      if (out === NO_REPLY) { reply(204); return; }
      // SA-21 P3: a re-token before the game's host has said hello again since central's restart: ask again
      if (op === 'game-token' && typeof out === 'object' && (out as SeatPassAnswer).notYet === true) { reply(503, { refused: 'not yet' }); return; }
      reply(200, out);
    }).catch((e: unknown) => {
      if (!res.headersSent) reply(500);
      opts.log({ level: 'error', msg: 'lobby', op, error: e instanceof Error ? e.name : 'unknown' });
    });
    return true;
  };
}
