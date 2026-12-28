import { FIND_PLAYER_NOT_FOUND, type FindPlayerReply } from './chat';
import { PLAYER_STATUS, type OnlineState } from './clans';
import type { LobbyPlayer } from './lobby';
import { PasswordTries } from '../../match/src/limits';
import { StoreError, type FriendRequestRecord } from './serviceStore';

/**
 * SVC-16 (web sprint 18, wave 2; W18.R5, W18.R4; web research 268 §2): friends (buddies) with the original client's
 * confirmation -- the request, its forward to the invitee, his confirmation or rejection told back, the pending requests,
 * the direct add, the remove, the list with each friend's whereabouts -- over the store's `friends` lists and its pending
 * `friendRequests`, and PROFILE-PRIVACY's friends hook (`isFriend`, for `playerInfo.ts`'s `seesWhereabouts`). The page's
 * FRIENDS screen is ONL-24's; nothing is drawn here.
 *
 * Sources: the retail decompilation `socom2_game.elf.decomp.c` (`D:L<n>`, `FUN_<addr>`), cited, never pasted; the message
 * ids the client registers, read from its ELF by `tools/dump-medius-ids.ts` (research 97 R97.1: a slot's id is its
 * ordinal in its class); the FRIENDS dialog (`dlgFriendList.rdr`) and its captions 308-337 off the disc
 * (`tools/dump-dialogs.ts`); our Horizon at the `ref/desktop` pin (desktop@be557831), which has the list, the direct add
 * and the remove and **no confirmation** (desktop@be557831:server/horizon-server/Server.Medius/Medius/MLS.cs:543-681;
 * no model for LobbyExt 0x05-0x09). Where the two disagree the original decides (W18.R5).
 *
 * **The console's side** (research 268 §2.1-§2.2):
 * - ADD NEW FRIEND takes a name (`PLAYER_FRIEND_NAME`, `S:0x3eee20`; `UIAddFriend` `FUN_0027a050` D:L124254-124269) to
 *   `FUN_003013c0` (D:L202483-202544): a name on its friends list (D:L202500), on its list of requests to it (D:L202514)
 *   or its own (`0x66a4f4`, D:L202522) raises MP_PLAYER_IS_FRIEND (D:L202535, D:L202541; caption 335 "You cannot invite
 *   yourself, players whom you have already invited, or players who are already on your Friends list.") and sends
 *   nothing; else FindPlayer by name (D:L202524-202528), whose reply `FUN_003015d0` (D:L202547-202580) raises
 *   MP_PLAYER_NOT_FOUND on a failure (D:L202564; caption 334 "... does not exist or is not currently logged in") and on a
 *   success sends **AddToBuddyListConfirmation**, LobbyExt 0x05 (0x30 bytes: the account found at +0x28, 0 at +0x2c;
 *   D:L202569-202573, `FUN_006492d8` D:L561069-561089) and at once raises MP_FRIEND_CONFIRMATION_REQUESTED (D:L202576;
 *   caption 337 "An authorization request has been sent to that player.").
 * - Its reply is Lobby 0x44 (0x40 bytes; the handler `FUN_0064c3f8` D:L562814-562823 calls the callback the builder kept,
 *   D:L561081): `FUN_00300be0` (D:L202178-202189) re-asks the friends list when its status is 2, RequestAccepted
 *   (D:L202185-202186), and does nothing else -- no message for any other status.
 * - The invitee receives **AddToBuddyListFwdConfirmation**, LobbyExt 0x06 (0x40 bytes; the handler `FUN_0064c428`
 *   D:L562826-562835 calls the callback `FUN_00647318` filed at the init, D:L559817, which `FUN_00300840` D:L202025-202045
 *   gave as `FUN_003009c0`): `FUN_003009c0` (D:L202089-202108) keeps it on its list of requests (`FUN_00301db0`
 *   D:L202828-202881: one an account, by +0x18) and draws "%s has invited you to join their friends list." with the
 *   name at +0x1c (`S:0x3f5f20`, D:L202099).
 * - CONFIRM FRIEND (caption 327 "Allow someone to add you to their Friends list.") and REJECT FRIEND (328 "Prevent
 *   someone from adding you to their Friends list.") send **AddToBuddyListFwdConfirmationResponse**, LobbyExt 0x07 (0x38
 *   bytes: the status at +0x18, 2 RequestAccepted or -985 RequestDenied, the requester at +0x30; `FUN_00300a70`
 *   D:L202111-202132, `FUN_00300af0` D:L202135-202156, `FUN_00649378` D:L561092-561111 with no callback: **no reply**)
 *   and drop the request from the list (D:L202130, D:L202154). After CONFIRM the dialog asks "Would you like to add them
 *   to your Friends list?" (caption 336, `AskToAddFriend`) and on yes sends **AddToBuddyList**, Lobby 0x3f, for the
 *   requester (`UIAddFriendDirectly` `FUN_00279fb0` D:L124233-124251 -> `FUN_00300b70` D:L202159-202175; its reply
 *   Lobby 0x40 `FUN_00300c10` D:L202192-202205 re-asks the list on Success, nothing else).
 * - The pending requests: **GetBuddyInvitations**, LobbyExt 0x08 (0x15 bytes, `FUN_003012f0` D:L202435-202454,
 *   `FUN_0064b368` D:L562113-562132), asked at the usage agreement after the login (`dlgUsagePolicy`'s `retrieve_usage`,
 *   research 156 §1.2); each reply LobbyExt 0x09 (0x48 bytes, `FUN_0064dad0` D:L564029-564038) is kept by `FUN_00301350`
 *   (D:L202457-202480: the account +0x1c, the name +0x20, a word +0x40) -- a row with no name skipped (`FUN_00301db0`).
 * - REMOVE FRIEND: **RemoveFromBuddyList**, Lobby 0x41 (`FUN_003016a0` D:L202583-202598); its reply Lobby 0x42
 *   (`FUN_00301710` D:L202601-202614) re-asks the list on Success.
 * - The list: **GetBuddyList_ExtraInfo**, Lobby 0xd6 (0x15 bytes, `FUN_00301750` D:L202617-202629, `FUN_0064ae58`
 *   D:L561915-561934), asked as the FRIENDS dialog opens and at every entry into the lobby (`dlgWorldOfSOCOM`'s
 *   `get_friend_list`); each Success row of its reply (Lobby 0xd7, 0xd0 bytes) kept, one an account (`FUN_003020a0`
 *   D:L202951+), the list drawn at the row ending it or at any other status (`FUN_003017a0` D:L202632-202651): the
 *   account, the name, one glyph for a PlayerStatus of 0 and another for the rest, and the lobby and game names
 *   (`FUN_00301a70` D:L202724-202778; a lobby named "Medius..." drawn "MAIN MENU").
 */

/** The statuses these messages answer, as `MediusCallbackStatus` numbers them (desktop@be557831:server/horizon-server/RT.Common/Types.cs:72-138). */
export const FRIEND_STATUS = {
  Success: 0, NoResult: 1, RequestAccepted: 2, AccountNotFound: -998, DBError: -988, RequestDenied: -985, DataAlreadyExists: -958,
  MaxExceeded: -956,
} as const;

/**
 * The messages, each with the id the console registers for it (`FUN_0064db00` D:L564041-564312, read by
 * `tools/dump-medius-ids.ts`; Horizon's names, desktop@be557831:server/horizon-server/RT.Common/Types.cs:635-644, :788-789,
 * :836-840) and its length: a request's the builder's (`FUN_00621268`'s sixth argument), a reply's the handler's return.
 * `forward` is the server's to the invitee; `answer` has no reply.
 */
export const FRIEND_MESSAGES = [
  { op: 'list', request: 'Lobby 0xd6', length: 0x15, reply: 'Lobby 0xd7', replyLength: 0xd0 },
  { op: 'request', request: 'LobbyExt 0x05', length: 0x30, reply: 'Lobby 0x44', replyLength: 0x40 },
  { op: 'forward', request: 'LobbyExt 0x06', length: 0x40, reply: null, replyLength: null },
  { op: 'answer', request: 'LobbyExt 0x07', length: 0x38, reply: null, replyLength: null },
  { op: 'invitations', request: 'LobbyExt 0x08', length: 0x15, reply: 'LobbyExt 0x09', replyLength: 0x48 },
  { op: 'add', request: 'Lobby 0x3f', length: 0x2c, reply: 'Lobby 0x40', replyLength: 0x1c },
  { op: 'remove', request: 'Lobby 0x41', length: 0x2c, reply: 'Lobby 0x42', replyLength: 0x1c },
] as const;

/**
 * FRIEND_LIST_CAP_PLACEHOLDER: the most friends a list holds, the most requests waiting on one account, and the status
 * past either. The client has no cap of its own and no "list full" message: its friends list is a vector of pointers
 * that no boot step sizes (`FUN_00402420` D:L328705-328708) and that grows with every Success row (`FUN_003020a0`); its
 * list of requests is sized to 64 empty records at boot (D:L328717) and grows past them; a refused request or direct add
 * shows nothing (`FUN_00300be0` reads 2 only; `FUN_00300c10` Success only). Horizon has no cap (its store appends,
 * desktop@be557831:server/horizon-server/Server.Database/DbController.cs:815-829). 64 is the client's one number, as the
 * ignore list's cap (`IGNORE_LIST_CAP_PLACEHOLDER`), and MaxExceeded (-956) the status the port's caps answer. Applied
 * to the requester's list at the request and again at the confirmation (the list it grows), to the adder's at a direct
 * add, and to the invitee's waiting requests. Settles: ONL-32's transcript of a request past the original's cap. [placeholder]
 */
export const FRIEND_LIST_CAP_PLACEHOLDER = { entries: 0x40, pending: 0x40, status: FRIEND_STATUS.MaxExceeded } as const;

/**
 * FRIEND_REQUEST_REFUSED_PLACEHOLDER: the status a request is refused with when its asker is the account asked, the
 * account is already on the asker's list, a request from the asker already waits on it, or one from it waits on the
 * asker. The console refuses all but the third itself before sending (MP_PLAYER_IS_FRIEND, `FUN_003013c0`
 * D:L202500-202541) and cannot see the third (it keeps no list of the requests it sent), which caption 335 names with
 * them ("players whom you have already invited"): so the server refused it, with a status unread -- the console reads
 * none (`FUN_00300be0` D:L202185). DataAlreadyExists (-958, Types.cs:112), one status for the refusals. The console
 * raises MP_PLAYER_IS_FRIEND only before it sends (D:L202535, D:L202541), never from an answer, so the page shows #337
 * for -958 as for every status but FindPlayer's -998 (`FRIEND_REQUEST_EVENT_READING`, research 269 §3.6 item 1;
 * SVC-15's rewording of ONL-24's review N2). Settles: ONL-32's transcript of a second request to the same player. [placeholder]
 */
export const FRIEND_REQUEST_REFUSED_PLACEHOLDER = FRIEND_STATUS.DataAlreadyExists;

/**
 * FRIEND_LIST_ONE_WAY_READING (research 268 §2.3): a confirmed request puts the invitee on the requester's list, and
 * the invitee's own list is unchanged. The requester's console re-asks its list when the answer is 2 (`FUN_00300be0`
 * D:L202185-202186); the invitee's sends its answer with no reply awaited and asks next "Would you like to add them to
 * your Friends list?" (caption 336, `AskToAddFriend`), sending AddFriendDirectly on yes -- an add that would be pointless
 * if the confirmation had made the lists mutual. So the lists are each one's own; mutual by the invitee's choice. The
 * remove takes the account off the remover's list only (Horizon's, MLS.cs:585-625). [reading: the client's sequence]
 */
export const FRIEND_LIST_ONE_WAY_READING = 'a confirmation puts the invitee on the requester\'s list only' as const;

/**
 * FRIEND_DIRECT_ADD_READING (research 268 §2.4): AddToBuddyList (Lobby 0x3f) adds without a confirmation, and the
 * console sends it at one place only -- `AskToAddFriend`, after its CONFIRM FRIEND, for the requester it has just let
 * add it (`dlgFriendList`'s `OnConfirmListPress`). So it is accepted only toward an account whose list holds the adder
 * (what that confirmation has just made); any other is refused RequestDenied (-985, Types.cs:85), for the console a
 * failure it does not show (`FUN_00300c10`). Horizon adds any account (MLS.cs:543-583); the original's server is unread;
 * the narrowing is W18.R4's (PROFILE-PRIVACY: where a player is goes to his friends, and a direct add to anyone would
 * make anyone a "friend" without his consent). Settles: ONL-32's transcript of a direct add to a stranger. [reading]
 */
export const FRIEND_DIRECT_ADD_READING = 'only toward an account whose list holds the adder; else RequestDenied' as const;

/**
 * FRIEND_REQUESTS_OUTSTANDING_PLACEHOLDER (research 268 §2.4; a hardening deviation under OT.R26, the original's server
 * unread): the most requests one account may have waiting on others at once, and the status past it. 16 is the one client number for invitations one sends: `CanInviteMorePlayersToClan`, the
 * roster and the invitations sent under 16 (research 97 R97.6, ELF 0x2e5fe0); MaxExceeded (-956) as the other caps. An
 * answer (confirmed or rejected) frees its place. Settles: the owner, or ONL-32's transcript of many requests. [placeholder]
 */
export const FRIEND_REQUESTS_OUTSTANDING_PLACEHOLDER = { entries: 16, status: FRIEND_STATUS.MaxExceeded } as const;

/**
 * FRIEND_REQUEST_RATE_PLACEHOLDER (research 268 §2.4; a hardening deviation under OT.R26, the original's server unread):
 * one requester's requests in a window -- every request that reaches the rate counted, whatever its answer, from the
 * window's first -- and the status past it. It bounds the re-ask after a rejection (kept: whether Sony's server refused it is unread) and a burst
 * at many accounts. The numbers are the login attempt limit's (`LOGIN_ATTEMPTS_PLACEHOLDER`,
 * `LOGIN_WINDOW_MS_PLACEHOLDER`, `accounts.ts`), counted by the same windowed counter as the password tries
 * (`PasswordTries`, `limits.ts`). Settles: the owner. [placeholder]
 */
export const FRIEND_REQUEST_RATE_PLACEHOLDER = { requests: 10, windowMs: 15 * 60 * 1000, status: FRIEND_STATUS.MaxExceeded } as const;

/**
 * FRIEND_REQUEST_IGNORED_PLACEHOLDER (research 268 §2.4; a deviation, the original's server unread): a request from an
 * account on the invitee's ignore list (SVC-17's, `ignore.ts`) is refused with `FRIEND_REQUEST_REFUSED_PLACEHOLDER`, and nothing is kept or forwarded to the invitee. The
 * console's ignore list filters lines only (research 263 §4.2), never a forward; the port keeps an ignored player from
 * pushing requests at the one who ignores him. One way: the ignorer may still ask. Settles: the owner. [placeholder]
 */
export const FRIEND_REQUEST_IGNORED_PLACEHOLDER = 'refused as an earlier request; nothing forwarded' as const;

/**
 * FRIEND_REQUEST_LIFE_PLACEHOLDER (research 268 §2.5): a request waits until its account answers it -- across logouts
 * and restarts (the store keeps it): the console asks its waiting requests after each login (GetBuddyInvitations from
 * the usage agreement), so the original's server kept them past a session. No expiry: none is read. Settles: ONL-32's
 * transcript of a request left unanswered across days, or the owner. [placeholder]
 */
export const FRIEND_REQUEST_LIFE_PLACEHOLDER = 'kept until answered; no expiry' as const;

/**
 * FRIEND_CONFIRMATION_REPLY_READING (research 268 §2.2): when Lobby 0x44, the request's reply, comes. Its one reader
 * acts on status 2 only (`FUN_00300be0`), so it carries the invitee's answer; whether Sony's server also answered at
 * once (another status, read as nothing) is unread. The port answers the request at once with its status (Success: kept
 * and forwarded; or a refusal) and tells the requester the invitee's answer when it is made -- 2, -985, or the cap's
 * status when his list filled meanwhile -- as an `answer` event (`FRIEND_EVENTS_POLL_ADAPTATION`). Settles: ONL-32's
 * transcript of a request and its confirmation. [reading]
 */
export const FRIEND_CONFIRMATION_REPLY_READING = 'the request answered at once; the invitee\'s answer told when made' as const;

/**
 * FRIEND_ONLINE_STATE_READING (research 268 §2.6): a row's online state (+0x40 `MediusPlayerOnlineState`, which the
 * list draws, `FUN_00301a70`, and PLAYER INFO opened from FRIEND copies whole, `FUN_002f0020` D:L191859-191890): the
 * presence hook's -- in createServices the room service's seat (`roomPresence`, as `LADDER_ONLINE_STATE_READING`): in a
 * game InGameWorld, in a room InChatWorld, with the world ids and names; else Disconnected, the ids -1, the names empty
 * (Horizon: the game -1 and the lobby its default channel's id, MLS.cs:652-656). A logged-in friend in no room is the
 * menus' lobby, which the original drew "MAIN MENU" (a lobby named "Medius", `S:0x3f6090` / `S:0x3f6098`,
 * D:L202759-202762): `roomPresence`'s `loggedIn` (CLAN-DOT, research 272 §12: `MAIN_MENU_PRESENCE_PLACEHOLDER`,
 * `MAIN_MENU_LOBBY_NAME_PLACEHOLDER`, `MAIN_MENU_LOBBY_WORLD_ID_PLACEHOLDER`; the port's narrowing to Disconnected
 * retired). Shown only where PROFILE-PRIVACY lets the asker see (`sees`). [reading]
 */
export const FRIEND_ONLINE_STATE_READING = 'the room service\'s seat; logged in in no room the menus\' lobby; offline Disconnected, ids -1, names empty' as const;

/**
 * FRIEND_ADD_TYPE_READING: the word the console sends at a request's +0x2c -- 0 (D:L202571) -- and reads back into its
 * record from the forward's +0x3c and the pending row's +0x40 (D:L202477; `FUN_00301db0`), never reading it after.
 * Carried as sent; what it chose on Sony's server is unread. [reading]
 */
export const FRIEND_ADD_TYPE_READING = 0;

/**
 * FRIEND_EVENTS_POLL_ADAPTATION (a browser adaptation of the transport, as `CHAT_POLL_ADAPTATION`): the lobby server
 * pushes the forward (LobbyExt 0x06) and the request's reply (Lobby 0x44) on the console's connection; the HTTP seam has
 * no push, so each waits in the receiver's mailbox -- only while he is logged in (the `online` hook), at most
 * `FRIEND_LIST_CAP_PLACEHOLDER.pending`, oldest dropped first -- and the page takes them with `/lobby/friend-events`.
 * What is lost with a mailbox (a logout, a restart) the console would not have had either: the requests themselves wait
 * in the store for GetBuddyInvitations, and the list is re-asked at every lobby entry.
 */
export const FRIEND_EVENTS_POLL_ADAPTATION = 'the receiver\'s pushes wait for its poll' as const;

/**
 * FRIEND_REQUEST_BY_NAME_ADAPTATION (a browser adaptation of the request's two steps): the console finds the account by
 * name (FindPlayer) and sends the request by its id; `/lobby/friend-request` takes either -- `{ accountId }` the
 * original's second step, `{ name }` both, the name resolved by FindPlayer's own rule (`chat.ts` `findPlayer`: found
 * only on the lobby, caption 334) and its not-found answered as FindPlayer's (-998, MP_PLAYER_NOT_FOUND).
 */
export const FRIEND_REQUEST_BY_NAME_ADAPTATION = 'a name resolved by FindPlayer\'s rule' as const;

/** GetBuddyList_ExtraInfo's reply row (Lobby 0xd7, desktop@be557831:server/horizon-server/RT.Models/Lobby/MediusGetBuddyList_ExtraInfoResponse.cs:20-24): what `FUN_003020a0` keeps. */
export interface FriendEntry { status: number; accountId: number; accountName: string; onlineState: OnlineState; endOfList: boolean }

/** GetBuddyInvitations' reply row (LobbyExt 0x09): the account +0x1c, the name +0x20, the word +0x40 (`FUN_00301350`); the status and the end as a list's. */
export interface FriendInvitation { status: number; accountId: number; accountName: string; addType: number; endOfList: boolean }

/**
 * A push the receiver's console reads (`FRIEND_EVENTS_POLL_ADAPTATION`): `forward`, LobbyExt 0x06 to the invitee -- who
 * asked (+0x18, +0x1c) and the word (+0x3c); `answer`, Lobby 0x44 to the requester -- whom he asked and the status
 * (`FRIEND_CONFIRMATION_REPLY_READING`).
 */
export type FriendEvent =
  | { kind: 'forward'; accountId: number; accountName: string; addType: number }
  | { kind: 'answer'; accountId: number; accountName: string; status: number };

/** A request: by account id (LobbyExt 0x05's +0x28, the original's), or by name (`FRIEND_REQUEST_BY_NAME_ADAPTATION`). */
export type FriendRequest = { accountId: number } | { name: string };

/** LobbyExt 0x07: the requester (+0x30) and the answer (+0x18): RequestAccepted (2) or RequestDenied (-985). */
export interface FriendAnswer { accountId: number; status: number }

/** What the friends read and write of the store (`ServiceStore`). */
export interface FriendStore {
  account(id: number): { id: number; name: string; friends: readonly number[]; friendRequests: readonly FriendRequestRecord[] } | null;
  addFriend(id: number, otherId: number): void;
  removeFriend(id: number, otherId: number): void;
  addFriendRequest(toId: number, fromId: number): void;
  /** How many requests from the account wait on others (`FRIEND_REQUESTS_OUTSTANDING_PLACEHOLDER`). */
  friendRequestsFrom(fromId: number): number;
  dropFriendRequest(toId: number, fromId: number): void;
  acceptFriendRequest(toId: number, fromId: number): void;
}

export interface FriendOptions {
  /** A friend's online state, or null (offline): `FRIEND_ONLINE_STATE_READING`. */
  presence?: (accountId: number) => OnlineState | null;
  /** PROFILE-PRIVACY (`playerInfo.ts` `sees`): whether the asker may see where the account is; absent, his list holding it. */
  sees?: (asker: number, target: number) => boolean;
  /** FindPlayer by name (`chat.ts`), for a request by name; absent, a name is not found. */
  findPlayer?: (name: string) => FindPlayerReply;
  /** Whether the account is logged in, for a push (`FRIEND_EVENTS_POLL_ADAPTATION`); absent, every account. */
  online?: (accountId: number) => boolean;
  /** SVC-17's ignore list: whether `ignorerId`'s list holds `otherId` (`FRIEND_REQUEST_IGNORED_PLACEHOLDER`); absent, no one. */
  ignores?: (ignorerId: number, otherId: number) => boolean;
  /** The rate limit's clock (ms; tests set it). */
  now?: () => number;
}

const OFFLINE: OnlineState = { connectStatus: PLAYER_STATUS.Disconnected, lobbyWorldId: -1, gameWorldId: -1, lobbyName: '', gameName: '' };

export class FriendService {
  private readonly mail = new Map<number, FriendEvent[]>();
  /** Each requester's requests in the window (`FRIEND_REQUEST_RATE_PLACEHOLDER`). */
  private readonly asked: PasswordTries;

  constructor(private readonly store: FriendStore, private readonly opts: FriendOptions = {}) {
    this.asked = new PasswordTries(FRIEND_REQUEST_RATE_PLACEHOLDER.windowMs, opts.now ?? Date.now);
  }

  /**
   * GetBuddyList_ExtraInfo (MLS.cs:627-681): a Success row per friend in the list's order, its online state where the
   * asker may see it (`FRIEND_ONLINE_STATE_READING`), the last ending the list (:666); none, one NoResult row ending it
   * (:672-679); the asker's account not read, one DBError row. A listed account the store no longer holds is skipped.
   */
  list(player: LobbyPlayer): FriendEntry[] {
    const me = this.store.account(player.accountId);
    if (!me) return [{ status: FRIEND_STATUS.DBError, accountId: 0, accountName: '', onlineState: OFFLINE, endOfList: true }];
    const rows: FriendEntry[] = [];
    for (const id of me.friends) {
      const other = this.store.account(id);
      if (!other) continue;
      const state = this.sees(me.id, other.id) ? this.opts.presence?.(other.id) ?? OFFLINE : OFFLINE;
      rows.push({ status: FRIEND_STATUS.Success, accountId: other.id, accountName: other.name, onlineState: { ...state }, endOfList: false });
    }
    if (rows.length === 0) return [{ status: FRIEND_STATUS.NoResult, accountId: 0, accountName: '', onlineState: OFFLINE, endOfList: true }];
    rows[rows.length - 1]!.endOfList = true;
    return rows;
  }

  /**
   * AddToBuddyListConfirmation (LobbyExt 0x05; no Horizon handler): by name, FindPlayer's answer first
   * (`FRIEND_REQUEST_BY_NAME_ADAPTATION`: not found -998, which the page shows as the console's not-found; SVC-15, ONL-24's review N1); then, past the requester's rate, `FRIEND_REQUEST_RATE_PLACEHOLDER`; an unknown account
   * AccountNotFound; the asker himself, a friend already, a request already waiting either way, or the asker on the
   * account's ignore list (`FRIEND_REQUEST_IGNORED_PLACEHOLDER`), `FRIEND_REQUEST_REFUSED_PLACEHOLDER`; the asker's list or
   * the invitee's waiting requests full `FRIEND_LIST_CAP_PLACEHOLDER`, the asker's own waiting requests
   * `FRIEND_REQUESTS_OUTSTANDING_PLACEHOLDER`; else the request kept (`FRIEND_REQUEST_LIFE_PLACEHOLDER`), forwarded to the
   * invitee (LobbyExt 0x06) and answered Success (`FRIEND_CONFIRMATION_REPLY_READING`); a store that fails the write,
   * DBError.
   */
  request(player: LobbyPlayer, req: FriendRequest): { status: number } {
    let targetId: number;
    if ('name' in req) {
      // FindPlayer first (the console's own order: FUN_003013c0 D:L202524-202528, its reply FUN_003015d0 D:L202564), so
      // an unknown name answers the not-found the console shows.
      const found = this.opts.findPlayer?.(req.name);
      if (!found || found.status !== FRIEND_STATUS.Success) return { status: FIND_PLAYER_NOT_FOUND };
      targetId = found.accountId;
    } else targetId = req.accountId;
    const key = `${player.accountId}`;
    if (this.asked.limited(key, FRIEND_REQUEST_RATE_PLACEHOLDER.requests)) return { status: FRIEND_REQUEST_RATE_PLACEHOLDER.status };
    this.asked.fail(key);
    const me = this.store.account(player.accountId);
    const other = this.store.account(targetId);
    if (!me) return { status: FRIEND_STATUS.DBError };
    if (!other) return { status: FRIEND_STATUS.AccountNotFound };
    if (other.id === me.id || me.friends.includes(other.id) || other.friendRequests.some((r) => r.from === me.id)
      || me.friendRequests.some((r) => r.from === other.id)
      || (this.opts.ignores?.(other.id, me.id) ?? false)) return { status: FRIEND_REQUEST_REFUSED_PLACEHOLDER };
    if (me.friends.length >= FRIEND_LIST_CAP_PLACEHOLDER.entries || other.friendRequests.length >= FRIEND_LIST_CAP_PLACEHOLDER.pending) {
      return { status: FRIEND_LIST_CAP_PLACEHOLDER.status };
    }
    if (this.store.friendRequestsFrom(me.id) >= FRIEND_REQUESTS_OUTSTANDING_PLACEHOLDER.entries) return { status: FRIEND_REQUESTS_OUTSTANDING_PLACEHOLDER.status };
    const out = this.write(() => this.store.addFriendRequest(other.id, me.id));
    if (out.status === FRIEND_STATUS.Success) this.post(other.id, { kind: 'forward', accountId: me.id, accountName: me.name, addType: FRIEND_ADD_TYPE_READING });
    return out;
  }

  /**
   * AddToBuddyListFwdConfirmationResponse (LobbyExt 0x07; no reply, no Horizon handler): the invitee's answer to the
   * request waiting from `accountId` -- none waiting, nothing. RequestAccepted: the invitee added to the requester's list
   * (`FRIEND_LIST_ONE_WAY_READING`) and the request gone in one change -- the requester's list full meanwhile, the request
   * gone and no one added; already on it, the request gone. RequestDenied: the request gone. The requester is told the
   * outcome (`answer`: 2, -985 or the cap's status). A store that fails the write changes nothing and tells no one.
   */
  answer(player: LobbyPlayer, ans: FriendAnswer): void {
    const me = this.store.account(player.accountId);
    if (!me || !me.friendRequests.some((r) => r.from === ans.accountId)) return;
    const from = this.store.account(ans.accountId);
    if (!from) return;
    let told: number = FRIEND_STATUS.RequestDenied;
    let change = (): void => this.store.dropFriendRequest(me.id, from.id);
    if (ans.status === FRIEND_STATUS.RequestAccepted) {
      if (from.friends.includes(me.id)) told = FRIEND_STATUS.RequestAccepted;
      else if (from.friends.length >= FRIEND_LIST_CAP_PLACEHOLDER.entries) told = FRIEND_LIST_CAP_PLACEHOLDER.status;
      else { told = FRIEND_STATUS.RequestAccepted; change = () => this.store.acceptFriendRequest(me.id, from.id); }
    }
    if (this.write(change).status !== FRIEND_STATUS.Success) return;
    this.post(from.id, { kind: 'answer', accountId: me.id, accountName: me.name, status: told });
  }

  /**
   * GetBuddyInvitations (LobbyExt 0x08 -> 0x09; no Horizon handler): a Success row per request waiting on the asker, in
   * the order asked, the last ending the list; none, one NoResult row with no name (which the console skips,
   * `FUN_00301db0`), ending it; the asker's account not read, one DBError row. A requester the store no longer holds is
   * skipped.
   */
  invitations(player: LobbyPlayer): FriendInvitation[] {
    const me = this.store.account(player.accountId);
    const none = (status: number): FriendInvitation[] => [{ status, accountId: 0, accountName: '', addType: FRIEND_ADD_TYPE_READING, endOfList: true }];
    if (!me) return none(FRIEND_STATUS.DBError);
    const rows: FriendInvitation[] = [];
    for (const r of me.friendRequests) {
      const from = this.store.account(r.from);
      if (from) rows.push({ status: FRIEND_STATUS.Success, accountId: from.id, accountName: from.name, addType: FRIEND_ADD_TYPE_READING, endOfList: false });
    }
    if (rows.length === 0) return none(FRIEND_STATUS.NoResult);
    rows[rows.length - 1]!.endOfList = true;
    return rows;
  }

  /**
   * AddToBuddyList (Lobby 0x3f -> 0x40; MLS.cs:543-583, DbController.cs:807-843): either account unknown, DBError (the
   * store's false, MLS.cs:574-581); already on the list, Success and no second row; not an account whose list holds the
   * adder -- himself among them -- `FRIEND_DIRECT_ADD_READING` (RequestDenied); the adder's list full,
   * `FRIEND_LIST_CAP_PLACEHOLDER`; else added, Success (MLS.cs:564-571); a store that fails the write, DBError.
   */
  add(player: LobbyPlayer, req: { accountId: number }): { status: number } {
    const me = this.store.account(player.accountId);
    const other = this.store.account(req.accountId);
    if (!me || !other) return { status: FRIEND_STATUS.DBError };
    if (me.friends.includes(other.id)) return { status: FRIEND_STATUS.Success };
    if (other.id === me.id || !other.friends.includes(me.id)) return { status: FRIEND_STATUS.RequestDenied };
    if (me.friends.length >= FRIEND_LIST_CAP_PLACEHOLDER.entries) return { status: FRIEND_LIST_CAP_PLACEHOLDER.status };
    return this.write(() => this.store.addFriend(me.id, other.id));
  }

  /**
   * RemoveFromBuddyList (Lobby 0x41 -> 0x42; MLS.cs:585-625, DbController.cs:850-887): either account unknown, DBError;
   * not on the list, Success and no change (the store's filter, :860-871); else off the remover's list only, Success; a
   * store that fails the write, DBError.
   */
  remove(player: LobbyPlayer, req: { accountId: number }): { status: number } {
    const me = this.store.account(player.accountId);
    const other = this.store.account(req.accountId);
    if (!me || !other) return { status: FRIEND_STATUS.DBError };
    if (!me.friends.includes(other.id)) return { status: FRIEND_STATUS.Success };
    return this.write(() => this.store.removeFriend(me.id, other.id));
  }

  /** PROFILE-PRIVACY's friends (`playerInfo.ts` `seesWhereabouts`): whether `asker`'s list holds `target`. */
  isFriend(asker: number, target: number): boolean {
    return this.store.account(asker)?.friends.includes(target) ?? false;
  }

  /** The receiver's waiting pushes, oldest first, taken (`FRIEND_EVENTS_POLL_ADAPTATION`). */
  events(accountId: number): FriendEvent[] {
    const out = this.mail.get(accountId) ?? [];
    this.mail.delete(accountId);
    return out;
  }

  /** The session ended (`AccountService`'s `onEnd`): its waiting pushes go (the requests stay in the store). */
  forget(accountId: number): void {
    this.mail.delete(accountId);
  }

  private sees(asker: number, target: number): boolean {
    return this.opts.sees ? this.opts.sees(asker, target) : this.isFriend(asker, target);
  }

  private post(to: number, event: FriendEvent): void {
    if (this.opts.online && !this.opts.online(to)) return;
    const box = this.mail.get(to) ?? [];
    box.push(event);
    if (box.length > FRIEND_LIST_CAP_PLACEHOLDER.pending) box.splice(0, box.length - FRIEND_LIST_CAP_PLACEHOLDER.pending);
    this.mail.set(to, box);
  }

  private write(change: () => void): { status: number } {
    try {
      change();
      return { status: FRIEND_STATUS.Success };
    } catch (e: unknown) {
      if (e instanceof StoreError) return { status: FRIEND_STATUS.DBError };
      throw e;
    }
  }
}
