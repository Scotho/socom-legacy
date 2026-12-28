/**
 * SVC-15a (web sprint 18, wave 2; W18.R4; web research 268 §1): PLAYER INFO's lookup, without friends -- the original's
 * `PlayerInfo` (Lobby 0x31, its reply 0x32; desktop@be557831:server/horizon-server/RT.Common/Types.cs:623-624): a
 * player's stored career record served with its two live fields, the name and a presence status, and PROFILE-PRIVACY
 * (H86 call 9, answered by OT.R33 with research 155's recommendation) over what the presence shows whom.
 *
 * Sources: the retail decompilation `socom2_game.elf.decomp.c` (`D:L<n>`, `FUN_<addr>`), cited, never pasted; our
 * Horizon at the `ref/desktop` pin (desktop@be557831), evidence of the message's shape, not of Sony's server.
 *
 * - **The request.** By account id: PLAYER INFO's poster `FUN_002efe50` (D:L191683-191720) reads the id from a UI
 *   variable's text (`FUN_00191490`, `strtol` base 10, D:L9969-9978) and posts the 0x2c-byte request through
 *   `FUN_00648d30` (D:L191717; D:L560860-560880) with its page `FUN_002f0020` as the callback; the login's own-stats read
 *   posts the same request with the session's own id (`FUN_002fa870` D:L198347-198363, the id D:L198359). The origin
 *   list -- BRIEFING, CLAN, FRIEND, LADDER (S:0x3f4c18, S:0x3f4c28, S:0x3f4c30, S:0x3f4c38; research 155 §3) -- rides in
 *   the request's 21-byte MessageID (D:L191702-191716), which the reply echoes, and the page reads the presence lines
 *   from that list, not from the reply: the ladder's row D:L191791-191823, the clan's list (0x44f740) D:L191825-191857,
 *   the friends list D:L191859-191890, the room's player list D:L191891-191929. By name: the port's -- the page holds no account id after its login (the login answers a
 *   ticket, SVC-03) -- resolved by the store's name lookup, the one FindPlayer's search uses (`chat.ts`'s
 *   `accountByName`), without FindPlayer's "on the lobby" gate: PlayerInfo by id has none (Horizon reads the database,
 *   desktop@be557831:server/horizon-server/Server.Medius/Medius/MLS.cs:1409).
 * - **The answer** (`MediusPlayerInfoResponse`, desktop@be557831:server/horizon-server/RT.Models/Lobby/MediusPlayerInfoResponse.cs:19-24;
 *   the client's copy: the status at +0x18, the name at +0x1c, the record at +0x48 -- the page reads those three,
 *   D:L191788, D:L191934, D:L191790): the status, the name, the presence status (+0x40, which the page does not read), and the
 *   256-byte record from the store decoded and encoded by the one codec (`accountStatsCodec.ts`, W18.R2) with
 *   **+0x08 the live ladder position** (the ladder's order now, `LadderService.standing`; 0 off the board, as the
 *   position answer gives, `ladder.ts` `position`) and **+0x0c the live minutes** (whole minutes since the account's
 *   current login, 0 when not logged in) -- the two fields the client fills from its session at every build of the
 *   record (`FUN_002fab80` D:L198525-198532 the minutes as `(now - login) / 60`, D:L198555 the position), so the record
 *   is served as its owner's console would build it now. Every other field as stored. Horizon serves the stored blob
 *   whole (MLS.cs:1413-1414, 1424): the two live fields are the port's, as the OT.R18 note of SVC-12c asks
 *   (`STATS_SERVED_FIELDS_PLACEHOLDER`, research 261 §5).
 * - **Not found.** By id, `PLAYER_INFO_NOT_FOUND_READING` (NoResult, Horizon's, MLS.cs:1429-1433); the page draws any
 *   status but Success alike: "Could not retrieve player information." (S:0x3f4ee0, `FUN_002f0020` D:L192140-192143).
 *   By name, FindPlayer's AccountNotFound (`FIND_PLAYER_NOT_FOUND` -998, `chat.ts`), the answer the console reads as
 *   MP_PLAYER_NOT_FOUND after its FindPlayer (`FUN_002f4a20` D:L194614-194619, the whisper's; `FUN_00300db0` D:L202258-202262, the ignore list's).
 * - **PROFILE-PRIVACY** (W18.R4): the record -- its hometown and description among it -- to anyone logged in (the
 *   bearer: the route answers no one else); **where a player is** only to the player himself, his roommates (the asker
 *   in the same briefing room or the same game, `seesWhereabouts`) and his friends (SVC-16's, `friends`: the asker's own
 *   list holding him, which only his confirmation of the asker's request, or his own request first, puts him on --
 *   research 268 §2.6). To anyone else the presence is withheld (`PLAYER_INFO_WITHHELD_STATUS_READING`) and so are the live minutes,
 *   which say he is on line: 0, an account not logged in's. The original showed whereabouts to the ladder's readers too
 *   (the row's online state, `FUN_002f0020` D:L191791-191822); each departure is a deviation, research 268 §1.5.
 */
import type { LobbyPlayer, RoomService } from './lobby';
import { LOBBY_STATUS } from './lobby';
import { PLAYER_STATUS } from './clans';
import { MAIN_MENU_PRESENCE_PLACEHOLDER } from './ladder';
import { FIND_PLAYER_NOT_FOUND } from './chat';
import { decodeAccountStats, encodeAccountStats } from './stats/accountStatsCodec';
import { serveAccountStats } from './stats/accountStatsStore';
import type { AccountStatsRecord } from '../../match/src/stats/accountStats';

/**
 * PLAYER_INFO_NOT_FOUND_READING (research 268 §1.3): the status of a PlayerInfo by account id for no such account --
 * NoResult (1), our Horizon's (desktop@be557831:server/horizon-server/Server.Medius/Medius/MLS.cs:1429-1433). The
 * client's half is read: the page tests the status for Success only and draws every other alike, "Could not retrieve
 * player information." (`FUN_002f0020` D:L191788, D:L192140-192143). Which non-zero status Sony's server sent is
 * unobserved. Settles: ONL-32's transcript of a PlayerInfo for an unknown account. [reading]
 */
export const PLAYER_INFO_NOT_FOUND_READING = LOBBY_STATUS.NoResult;

/**
 * PLAYER_INFO_WITHHELD_STATUS_READING (research 268 §1.4): the presence a stranger is answered under PROFILE-PRIVACY --
 * Disconnected (0). `MediusPlayerStatus` has no "on line, place withheld" (Disconnected, InAuthWorld, InChatWorld,
 * InGameWorld, InOtherUniverse: desktop@be557831:server/horizon-server/RT.Common/Types.cs:155-163), and Disconnected is
 * the state the page draws as NOT CURRENTLY LOGGED IN (S:0x3f4dc0, `FUN_002f0020` D:L192014-192017): the neutral answer,
 * which tells a stranger nothing more here than an account logged off would. The live minutes go with it (0). Settles:
 * nothing in the original (it had no privacy rule); the owner, if he rules another neutral answer. [reading]
 */
export const PLAYER_INFO_WITHHELD_STATUS_READING = PLAYER_STATUS.Disconnected;

/**
 * PLAYER_INFO_STATUS_READING (research 268 §1.4): the presence status a roommate or a friend is answered -- the room
 * service's seat: InGameWorld (3) seated in a game, InChatWorld (2) in a briefing room, logged in and in neither the
 * menus' lobby's status (`MAIN_MENU_PRESENCE_PLACEHOLDER`, `ladder.ts`; CLAN-DOT, research 272 §12 -- the port's
 * narrowing to Disconnected retired), else Disconnected (0), as the ignore list's (`IGNORE_PLAYER_STATUS_READING`) and
 * the ladder's (`LADDER_ONLINE_STATE_READING`). Horizon answers the session's status
 * (desktop@be557831:server/horizon-server/Server.Medius/Medius/MLS.cs:1422). The page does not read this field (it
 * reads the list it was opened from, D:L191791-191929). Settles: ONL-32's transcript of a PlayerInfo for a player on the
 * menus. [reading]
 */
export const PLAYER_INFO_STATUS_READING = 'in a game 3, in a room 2, logged in the menus\' lobby 2, else Disconnected 0' as const;

/** The minutes the record's +0x0c carries: whole minutes since the login (`FUN_002fab80` D:L198525-198532), an unsigned word. */
export function minutesSince(loginAt: number | null, now: number): number {
  if (loginAt === null || now <= loginAt) return 0;
  return Math.min(Math.floor((now - loginAt) / 60_000), 0xffffffff) >>> 0;
}

/** What a seat is, for the roommates' test: the room service's room and game of an account. */
export type Seats = Pick<RoomService, 'roomOf' | 'gameOf'>;

/**
 * PROFILE-PRIVACY's one test (W18.R4): whether `asker` may see where `target` is -- himself; a roommate, in the same
 * briefing room or seated in the same game; or a friend (`friends`, SVC-16's: the asker's list holding the target,
 * `FriendService.isFriend`; research 268 §2.6).
 */
export function seesWhereabouts(seats: Seats, asker: number, target: number, friends?: (asker: number, target: number) => boolean): boolean {
  if (asker === target) return true;
  const room = seats.roomOf(asker);
  if (room !== null && seats.roomOf(target) === room) return true;
  const game = seats.gameOf(asker);
  if (game !== null && seats.gameOf(target) === game) return true;
  return friends ? friends(asker, target) : false;
}

/** The presence status from the room service's seat, and with `loggedIn` the menus' lobby's for one in neither (`PLAYER_INFO_STATUS_READING`). */
export function seatStatus(seats: Seats, accountId: number, loggedIn?: (accountId: number) => boolean): number {
  return seats.gameOf(accountId) !== null ? PLAYER_STATUS.InGameWorld : seats.roomOf(accountId) !== null ? PLAYER_STATUS.InChatWorld
    : loggedIn?.(accountId) ? MAIN_MENU_PRESENCE_PLACEHOLDER : PLAYER_STATUS.Disconnected;
}

/** What the lookup reads: the store's accounts and records, the ladder's order, the sessions' logins, the room service's seats. */
export interface PlayerInfoWorld extends Seats {
  account(id: number): { id: number; name: string } | null;
  accountByName(name: string): { id: number; name: string } | null;
  accountStats(id: number): Uint8Array;
  /** The account's place on the board now, or null off it (`LadderService.standing`). */
  standing(accountId: number): { position: number } | null;
  /** The account's current login (ms, the session's), or null: not logged in (`AccountService.loginAt`). */
  loginAt(accountId: number): number | null;
  /** SVC-16's friends: whether the asker's list holds the target (`FriendService.isFriend`, research 268 §2.6); absent, none. */
  friends?: (asker: number, target: number) => boolean;
}

/** A PlayerInfo request: by account id (the original's), or by name (the page's own, see the header). */
export type PlayerInfoRequest = { accountId: number } | { name: string };

/** `MediusPlayerInfoResponse` as the page reads it: the status, the name, the presence status, the record (hex, 256 bytes). */
export interface PlayerInfoReply { status: number; accountName: string; playerStatus: number; stats: string }

export class PlayerInfoService {
  constructor(private readonly world: PlayerInfoWorld, private readonly now: () => number = Date.now) {}

  /** Whether `asker` sees where `target` is (PROFILE-PRIVACY; `seesWhereabouts` with the world's friends). */
  sees(asker: number, target: number): boolean {
    return seesWhereabouts(this.world, asker, target, this.world.friends);
  }

  /**
   * The record as served to `asker`: the stored one decoded (the default for a blob that is not `'E'`, `FUN_002f9ac0`
   * D:L198207-198222), +0x08 the live position (0 off the board), +0x0c the live minutes -- 0 when the account is not
   * logged in, or when the asker may not see where it is (PROFILE-PRIVACY).
   */
  served(asker: number, accountId: number): AccountStatsRecord {
    const record = decodeAccountStats(this.world.accountStats(accountId));
    const minutes = this.sees(asker, accountId) ? minutesSince(this.world.loginAt(accountId), this.now()) : 0;
    return serveAccountStats(record, { ladderPosition: this.world.standing(accountId)?.position ?? 0, minutesOnline: minutes });
  }

  /** PlayerInfo for `asker`: the answer above, or the not-found answer (by id `PLAYER_INFO_NOT_FOUND_READING`, by name AccountNotFound). */
  lookup(asker: LobbyPlayer, req: PlayerInfoRequest): PlayerInfoReply {
    const account = 'name' in req ? this.world.accountByName(req.name) : this.world.account(req.accountId);
    if (!account) {
      const none = { playerStatus: PLAYER_STATUS.Disconnected, stats: '' };
      return 'name' in req ? { status: FIND_PLAYER_NOT_FOUND, accountName: req.name, ...none } : { status: PLAYER_INFO_NOT_FOUND_READING, accountName: '', ...none };
    }
    const status = this.sees(asker.accountId, account.id) ? seatStatus(this.world, account.id, (id) => this.world.loginAt(id) !== null) : PLAYER_INFO_WITHHELD_STATUS_READING;
    const stats = Buffer.from(encodeAccountStats(this.served(asker.accountId, account.id))).toString('hex');
    return { status: LOBBY_STATUS.Success, accountName: account.name, playerStatus: status, stats };
  }
}
