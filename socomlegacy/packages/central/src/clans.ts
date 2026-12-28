import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseJson, readBody } from './accountHttp';
import { CLAN_STATUS, PLAYER_STATUS } from './clanStatus';
export { CLAN_STATUS, PLAYER_STATUS } from './clanStatus';
import type { LobbyPlayer } from './lobby';
import { invitationPage, myClanInvitations, type ClanInvitationReply, type ClanInvitationsQuery } from './clanInvitations';
import { clientAddress } from '../../match/src/server';
import { fitsField, StoreError, WIDTHS, type ClanRecord, type ServiceStore } from './serviceStore';
import { NO_RECORD_CLAN, readAccountStats, withRecordClan, type RecordClanFields } from './stats/accountStatsStore';

/**
 * SVC-08: clan identity on the service side (web research 262 §1-§3) -- create, disband, look up by id and by name,
 * transfer the leadership, the console's own look-up (GetMyClans) and the roster it marks the leader in, and the clan
 * stats post the console makes right after a create (where the icon digits and the tag live). One method per Medius
 * request/response pair (`CLAN_PAIRS`), over SVC-04's store (`ClanRecord`; no store change was needed). The answers are
 * our Horizon's (`desktop@be557831` `server/horizon-server/`: `Server.Medius/Medius/MLS.cs`
 * :1471-2325, `Server.Database/DbController.cs` :1415-1660, simulated mode, the project's own server, V24); the console
 * tells success from failure only (research 97 R97.5: `FUN_002f42d0` is `status == 0`) but prints a disband failure's
 * status by name ("Clan Disband Error: %s", `FUN_002e68e0` D:L186531-186536). Where Horizon answers no named code the
 * status is a named placeholder (`NOT_CLAN_LEADER_STATUS_PLACEHOLDER`, `NO_SUCH_CLAN_STATUS_PLACEHOLDER`,
 * `IN_A_CLAN_CREATE_STATUS_PLACEHOLDER`). Every request is a logged-in player's (Horizon refuses each without one): the
 * caller is the session's account, never a field of the body. This module never logs but its one line per request.
 *
 * SVC-09 adds the membership (research 262 §4): invite, respond (accept joins, decline closes), revoke, remove, quit (a
 * remove of the caller's own account) and the leader's list of invitations sent, one method per pair
 * (`CLAN_MEMBERSHIP_PAIRS`; `MLS.cs:1570-1612`, `:1732-1777`, `:1930-2041`; `DbController.cs:1662-1940`), the codes
 * Horizon answers or, where it answers only MediusFail, the title's code as a named placeholder (262 §3.3, §5.5);
 * the clan cap `CLAN_CAP_PLACEHOLDER` (H-next b). CheckMyClanInvitations is `clanInvitations.ts`'s.
 *
 * SVC-10 adds the clan messages (research 262 §5): the leader posts, modifies and deletes, a member reads, one method per
 * pair (`CLAN_MESSAGE_PAIRS`; `MLS.cs:2083-2285`, `DbController.cs:1947-2083`); DeleteClanMessage has no handler in
 * Horizon (V20), so its answer is `DELETE_CLAN_MESSAGE_PLACEHOLDER`. The console's own half of the leader's screen
 * (`leaderMessageRows`, `leaderMessageCommand`, `consoleDeleteSends`) and of the member's pane (`memberMessagesView`) is
 * transcribed beside it, as `rosterLeaderColumn` is.
 */

/** `MediusClanStatus` (`Types.cs:191-195`): what a look-up answers of a clan. */
export const CLAN_STATE = { ClanActive: 0, ClanDisbanded: -1 } as const;

/** The title's application id (V23: 10472; CreateGame1's +0x28 0x28e8, `FUN_002edda0` D:L190492-190585): one title, one value. */
export const CLAN_APPLICATION_ID = 10472;

/**
 * The pairs, with Horizon's Lobby ids (`Types.cs:658-667`, `:698-699`, `:706-707`, `:792-793`) and the length the
 * console's builder posts (research 97 §2.1); null where the console never sends the request (no V1 action sends
 * GetClanByID or GetClanByName: the roadmap's look-ups, answered as Horizon answers them).
 */
export const CLAN_PAIRS = [
  { op: 'create', request: 'Lobby 0x54', length: 0x4c, reply: 'Lobby 0x55' },
  { op: 'disband', request: 'Lobby 0x56', length: 0x2c, reply: 'Lobby 0x57' },
  { op: 'byId', request: 'Lobby 0x58', length: null, reply: 'Lobby 0x59' },
  { op: 'byName', request: 'Lobby 0x5a', length: null, reply: 'Lobby 0x5b' },
  { op: 'transferLeadership', request: 'Lobby 0x5c', length: 0x4c, reply: 'Lobby 0x5d' },
  { op: 'myClans', request: 'Lobby 0x7c', length: 0x30, reply: 'Lobby 0x7d' },
  { op: 'updateStats', request: 'Lobby 0x84', length: 300, reply: 'Lobby 0x85' },
  { op: 'roster', request: 'Lobby 0xda', length: 0x24, reply: 'Lobby 0xdb' },
] as const;

/**
 * CLAN_NAME_CHARS_PLACEHOLDER: the most characters a clan name may have. The original server's rules for a clan name
 * are unobservable (ONL-33; HUMAN_TASKS H85, answered with the client's rules standing): this is the client keyboard's
 * cap on dlgCreateClan's `SetVariable` -- 13 characters of 31 bytes (research 119 §5) -- beside the field's 31 bytes
 * (`WIDTHS.clanName`, `CLANNAME_MAXLEN`). Horizon refuses only what its text filter refuses, with MediusFail
 * (`MLS.cs:1484-1493`), after the desktop's own addition cuts an over-long name to `CLANNAME_MAXLEN` (`MLS.cs:1481-1483`,
 * marked LOCAL; `MediusText.ClanName`) and so accepts it shortened; ours has no word list (H85) and refuses a name past
 * the cap or the field with MediusFail instead. No console effect: the keyboard sends at most 13. [placeholder]
 */
export const CLAN_NAME_CHARS_PLACEHOLDER = 13;

/**
 * NOT_CLAN_LEADER_STATUS_PLACEHOLDER: the answer to a disband, a leadership transfer or a stats post by an account that
 * does not lead the clan. Horizon answers MediusFail (`DbController.cs:1576-1577` -> `MLS.cs:2071-2076`; `:1621-1622`
 * -> `MLS.cs:2315-2320`); the title's own code for it is NotClanLeader (-990, `Types.cs:80`, a name the console's
 * status table holds, `FUN_002f4300` D:L194356-194524), which a disband failure prints. The console never sends either
 * from a member's screen (dlgManageRosterLeader is the leader's), so no capture can show it. SVC-09 answers it too for a
 * member's invite, revoke or removal of another (Horizon: Fail, `DbController.cs:1728-1729`, `:1910-1911`,
 * `:1675-1676`). [placeholder]
 */
export const NOT_CLAN_LEADER_STATUS_PLACEHOLDER = CLAN_STATUS.NotClanLeader;

/**
 * NO_SUCH_CLAN_STATUS_PLACEHOLDER: a disband of a clan id that names no standing clan, or a transfer by an account in no
 * clan. Horizon answers both MediusFail: the first from its store (`DbController.cs:1576` -> `MLS.cs:2071-2076`), the
 * second by the catch of the exception it throws (`MLS.cs:2297-2299` -> `:4086-4095`, the request's default failure;
 * research 262 §5.5); ClanNotFound (-971) is the code its look-ups answer (`MLS.cs:1810`). SVC-09 answers it too for an
 * invite or a revoke by an account in no clan (Horizon: MediusFail by the catch, `MLS.cs:1940-1942`, `:2014-2016`) and a
 * removal from a clan id of no standing clan (Fail, `DbController.cs:1670-1672`); not for the sent list, which answers
 * NoResult as Horizon does. [placeholder]
 */
export const NO_SUCH_CLAN_STATUS_PLACEHOLDER = CLAN_STATUS.ClanNotFound;

/**
 * IN_A_CLAN_CREATE_STATUS_PLACEHOLDER: a create by an account already in a standing clan. Horizon checks nothing
 * (`DbController.cs:1516-1541` checks the name only, then moves the creator's clan id to the new clan); the store keeps
 * one clan an account (SVC-04), so the create is refused: AlreadyLeaderOfClan (-992, `Types.cs:78`) for a leader, the
 * title's code for it; MediusFail for a member, for whom the title names none. The console reaches dlgCreateClan from
 * no clan screen, and reads any refusal as MP_CREATE_CLAN_FAILURE (`FUN_002e7b80` D:L187184-187191). [placeholder]
 */
export const IN_A_CLAN_CREATE_STATUS_PLACEHOLDER = { leader: CLAN_STATUS.AlreadyLeaderOfClan, member: CLAN_STATUS.Fail } as const;

// --- SVC-09: membership (research 262 §4) ---

/** The membership statuses beyond `CLAN_STATUS`, as `MediusCallbackStatus` numbers them (`RT.Common/Types.cs:114, :119, :123`). */
export const CLAN_MEMBERSHIP_STATUS = { MaxExceeded: -956, LeaderCannotLeaveClan: -951, NotClanMember: -947 } as const;

/**
 * The membership pairs, with Horizon's Lobby ids (`Types.cs:670-679`, `:696-697`) and the length the console's builder
 * posts (research 97 §2.1). QuitClan is RemovePlayerFromClan with the caller's own account (`FUN_002e8ef0`
 * D:L187861-187867). AddPlayerToClan (0x5e), which the leader's console sends for an accepted invitation it lists
 * (`FUN_002e6f50` D:L186758-186772), is not answered: Horizon has no handler for it, and with the lists Horizon's
 * (`INVITATION_LISTS_UNDECIDED_PLACEHOLDER`) the console never sends it.
 */
export const CLAN_MEMBERSHIP_PAIRS = [
  { op: 'invite', request: 'Lobby 0x62', length: 0xf4, reply: 'Lobby 0x63' },
  { op: 'myInvitations', request: 'Lobby 0x64', length: 0x30, reply: 'Lobby 0x65' },
  { op: 'respond', request: 'Lobby 0x66', length: 0xf8, reply: 'Lobby 0x67' },
  { op: 'revoke', request: 'Lobby 0x68', length: 0x2c, reply: 'Lobby 0x69' },
  { op: 'remove', request: 'Lobby 0x60', length: 0x30, reply: 'Lobby 0x61' },
  { op: 'invitationsSent', request: 'Lobby 0x7a', length: 0x30, reply: 'Lobby 0x7b' },
] as const;

/**
 * CLAN_CAP_PLACEHOLDER: a clan's seats, its members and its undecided invitations together. The original server's cap
 * is unobservable: the console's only refusal of a full clan is the server's -956 (MediusMaxExceeded) to an invitation,
 * which it shows as MP_CLAN_FULL (`FUN_002e7960` D:L187095-187097), and its own rule is roster + invitations sent < 16
 * (`CanInviteMorePlayersToClan`, ELF 0x2e5fe0; research 97 R97.6) beside UIMnLOC 384's "16". Horizon has no cap
 * (`DbController.cs:1714-1771`). 16 on the owner's default (H-next b, H34) until he rules or ONL-32's transcript shows
 * the server's number. [placeholder]
 */
export const CLAN_CAP_PLACEHOLDER = 16;

/**
 * CLAN_INVITE_RATE_ADAPTATION (OT.R335, the owner, 2026-12-24; research 262 §6; an intended deviation of our own, the
 * original's server unread and Horizon has none): how many invitations go out in a while. `all`: one leader's, and one
 * clan's, in any seven days. `same`: those to one account from the same leader or the same clan in any seven days. Each
 * invitation counts for seven days from its own sending (no week starts anew); only one that is stored counts, taken
 * back or declined ones too. Past either the answer is MediusRequestDenied, for which the console raises no dialog (`FUN_002e7960`
 * D:L187087-187108): its other two say the clan is full or the player not found, and neither is so. Beside it the reply
 * names the limit (`InviteReply.limit`), a field of our own transport, for the page's words (`CLAN_INVITE_LIMIT_WORDS`,
 * `@s2u/ui`'s `invitedPlayersCommands`).
 */
export const CLAN_INVITE_RATE_ADAPTATION = {
  all: { invitations: 50, windowMs: 7 * 24 * 60 * 60 * 1000 }, same: { invitations: 3, windowMs: 7 * 24 * 60 * 60 * 1000 }, status: -985,
} as const;

/** The times of what was sent under a key, each counted for `windowMs` from its own. */
class SentTimes {
  private readonly sent = new Map<string, number[]>();
  private lastPrune = -Infinity;

  constructor(private readonly windowMs: number, private readonly now: () => number) {}

  /** Whether `limit` of `key` still count. */
  full(key: string, limit: number): boolean { return this.live(key, this.now()).length >= limit; }

  /** One sent under each key. Once a window, every key with none left is forgotten. */
  add(...keys: string[]): void {
    const now = this.now();
    if (now - this.lastPrune > this.windowMs) {
      for (const k of this.sent.keys()) if (this.live(k, now).length === 0) this.sent.delete(k);
      this.lastPrune = now;
    }
    for (const k of keys) this.sent.set(k, [...this.live(k, now), now]);
  }

  private live(key: string, now: number): number[] { return (this.sent.get(key) ?? []).filter((t) => now - t <= this.windowMs); }
}

/**
 * IN_A_CLAN_ACCEPT_STATUS_PLACEHOLDER: the accept of an account already in a standing clan. Horizon checks nothing and
 * moves the account (`DbController.cs:1859-1863`, leaving it on the other clan's roster); the store keeps one clan an
 * account (SVC-04), so the accept is refused and the invitation stays undecided, with the create's codes
 * (`IN_A_CLAN_CREATE_STATUS_PLACEHOLDER`): AlreadyLeaderOfClan for a leader, MediusFail for a member. The console reads
 * any refusal of a response alike (`FUN_002e8a60` D:L187717-187718 refreshes the list). [placeholder]
 */
export const IN_A_CLAN_ACCEPT_STATUS_PLACEHOLDER = { leader: CLAN_STATUS.AlreadyLeaderOfClan, member: CLAN_STATUS.Fail } as const;

/**
 * LEADER_LEAVE_STATUS_PLACEHOLDER: the leader's own quit, or a removal of the leader. Horizon refuses it with MediusFail
 * (`DbController.cs:1678-1680`, "must transfer or disband" -> `MLS.cs:1602-1606`); the title's code for it is
 * MediusLeaderCannotLeaveClan (-951, `Types.cs:119`). The console's remove refuses its own row before sending
 * (MP_PLAYER_IS_LEADER, `FUN_002e7450` D:L186925-186928) and its quit's callback is silent on a failure (`FUN_002e8f70`
 * D:L187881-187882), so no console screen shows the code. [placeholder]
 */
export const LEADER_LEAVE_STATUS_PLACEHOLDER = CLAN_MEMBERSHIP_STATUS.LeaderCannotLeaveClan;

/**
 * INVITATION_LISTS_UNDECIDED_PLACEHOLDER: which invitations the two lists answer, and when an accept joins. Horizon lists the
 * undecided only (CheckMyClanInvitations `MLS.cs:1537`, GetClanInvitationsSent `:1748`) and joins the account on its
 * accept (`DbController.cs:1858-1863`). The console's rows draw "Accepted" and "Declined" too (`FUN_002e8780`
 * D:L187642-187654, `FUN_002e70b0` D:L186810-186822), and its leader, for each accepted invitation the sent list
 * answers, sends AddPlayerToClan with "Everyon Welcome %s to the clan" (`S:0x3f4070`) and then the revoke labelled
 * "ClanInviteRevokeHack" (`S:0x3f40f0`; `FUN_002e6f50` D:L186758-186772) -- a server that listed decided invitations and
 * joined on the leader's add. Ours ships Horizon's model, against the client's reading -- the pairing the console is
 * known to run against -- until ONL-32's transcript or the owner settles it (the plan's H-next h); the client's evidence
 * is in research 262 §4.4. [placeholder]
 */
export const INVITATION_LISTS_UNDECIDED_PLACEHOLDER = 'the undecided only; an accept joins (Horizon), the leader\'s AddPlayerToClan unanswered' as const;

/**
 * REVOKE_LIVE_INVITATION_READING: which invitation a revoke closes. The console revokes a row of the sent list it was
 * answered -- the name looked up among those rows, their account sent (`FUN_002e72a0` D:L186855-186878) -- and under
 * `INVITATION_LISTS_UNDECIDED_PLACEHOLDER` those rows are the undecided invitations, so the one it means is the live one:
 * ours revokes the clan's undecided invitation to the account. Horizon takes the clan's first invitation to the account
 * (`DbController.cs:1914`) and fails when that one is decided, so after a decline and a second invitation it cannot
 * revoke the second, a row the console shows. [reading]
 */
export const REVOKE_LIVE_INVITATION_READING = 'the clan\'s undecided invitation to the account' as const;

/**
 * CLAN_STATS_POSTER_PLACEHOLDER: who may post a clan's stats. Horizon takes any logged-in account's post for any clan
 * (`MLS.cs:1891-1929`, no check); the console posts only as the leader -- the create's callback (`FUN_002e7b80`
 * D:L187204-187216, the creator) and dlgManageRosterLeader's `clan_tag` (`UpdateClanStats`, the leader's screen; ONL-33's
 * pin) -- so another account's post is refused (NOT_CLAN_LEADER_STATUS_PLACEHOLDER) and no console post is. A refusal
 * Horizon does not make, inferred from what the console sends. [placeholder]
 */
export const CLAN_STATS_POSTER_PLACEHOLDER = 'leader' as const;

/**
 * CLAN_STATS_TAIL_READING: the bytes after the clan stats' string. The console formats the string into a 256-byte
 * stack buffer and copies all 256 (`FUN_00195800` is a plain copy, D:L187213), so the tail is its stack's, unspecified;
 * every reader stops at the string's NUL (`atoi` of 3 bytes, the tag from +15). Zero here. [reading]
 */
export const CLAN_STATS_TAIL_READING = 0;

/**
 * CLAN-ROSTER-LADDER (research 310 §2.3, §6 item 1): a roster row's three ladder fields, which retired Horizon's
 * stand-ins (`ROSTER_LADDER_READING`, research 262 §6: LadderPosition 1, TotalRankings 0, LadderStat the request's
 * index). The console asks GetClanMemberList_ExtraInfo with ladder stat index 0 and sort order 1 (`FUN_002e69f0`
 * D:L186573-186576) and keeps each row's LadderStat (+0x1cc), position (+0x1d0) and total (+0x1d4) (`FUN_002e9590`
 * D:L188060-188138); its roster draw sums the first eight's LadderStat into the clan rating, divided by 8 toward zero,
 * 0 under eight rows (`FUN_002e6af0` D:L186634, D:L186682, D:L186690), prints the position in the RANK column
 * (D:L186655) and draws the medal of the position against its own players' total (`FUN_002eaee0` D:L186663, never the
 * row's total). So:
 * - **LadderStat** is the member's ladder stat 0, the rating every console posts as its own (`UpdateLadderStats` type 0,
 *   `FUN_002faa80` D:L198436-198440; research 155 §1.3): the stored record's +0x04 (`readAccountStats`), whether or not
 *   the member is on the board -- a new account's console posts its default rating at its first login (its record not
 *   `'E'`, D:L198403-198405) and its rating after each counted game, so the original server held one for every member.
 * - **The position** is the member's place on the players' board (SVC-13's `LadderService.board`, `LADDER_ENTRY_OWNER`,
 *   `LADDER_TIE_ORDER_OWNER`), from 1; a member off it `ROSTER_UNRANKED_POSITION_READING`.
 * - **The total** is the board's length, in every row.
 */

/**
 * ROSTER_UNRANKED_POSITION_READING (research 310 §2.3, §5): the position a roster row carries for a member with no
 * place on the players' board -- 0, the port's own "no position" (the players' position answer off the board,
 * `LadderService.position`'s NoResult; a ClanNotFound row). What the original's server sent is unread. What the
 * console then draws: "0" in the RANK column (D:L186655), and the medal `FUN_002eaee0` (D:L188934-188970) of position 0
 * against its own players' total -- the top-ten medal (5) whenever that total is 1 or more (every position under 11,
 * position 0 included, D:L188946-188954) -- in r0004 ENSIGN (1) instead at a total of 12 or more (r4 0x00307e80, LATER
 * 1782) -- no medal while it holds none. Not -1, which the medal function replaces by
 * the viewer's own position (D:L188943-188944). Settled by ONL-32's roster transcript with an unranked member. [reading]
 */
export const ROSTER_UNRANKED_POSITION_READING = 0;

/**
 * ROSTER_ONLINE_STATE_READING: a roster row's online state comes from the `presence` hook; without one, every member is
 * Horizon's offline state (Disconnected, world ids -1, names empty, `MLS.cs:1700-1707`). createServices wires the room
 * service's seat (CLAN-DOT, research 272 §12; it had wired none, so every row answered offline): in a game InGameWorld, in
 * a room InChatWorld, each with its world's id and name; logged in and in neither the menus' lobby (`roomPresence`'s
 * `loggedIn`: `MAIN_MENU_PRESENCE_PLACEHOLDER`, `MAIN_MENU_LOBBY_NAME_PLACEHOLDER`, `MAIN_MENU_LOBBY_WORLD_ID_PLACEHOLDER`,
 * `ladder.ts`); logged off, offline. The console asks it at the page's entry, GetMyClans' success and a removal's success
 * (`FUN_002e69f0`'s callers, D:L124385, D:L186964, D:L187823): each answer is the state then. The place is
 * PROFILE-PRIVACY's (`ROSTER_PLACE_WITHHELD_READING`). [reading]
 */
export const ROSTER_ONLINE_STATE_READING = 'the room service\'s seat; logged in in no room the menus\' lobby; offline without a presence hook' as const;

/**
 * ROSTER_PLACE_WITHHELD_READING (CLAN-DOT, research 272 §12; the seat's ruling (c) on W18.R4): a roster row tells the
 * asker the member's status (+0x140, the ONLINE glyph, `FUN_002e6af0` D:L186647-186653) and his place -- the world ids
 * +0x144 / +0x148, the lobby's and the game's names +0x14c / +0x18c, which PLAYER INFO opened from the roster copies whole
 * (`FUN_002f0020` D:L191830-191854, research 272 §5) -- only to one PROFILE-PRIVACY lets see where he is (`sees`:
 * himself, a roommate or a friend, `seesWhereabouts`); to any other asker the place is blanked (ids -1, names empty,
 * the offline state's). The original had no privacy rule: it sent every member's state whole. [reading]
 */
export const ROSTER_PLACE_WITHHELD_READING = 'the status to every clanmate; the place (ids, names) only where PROFILE-PRIVACY lets the asker see' as const;

/** The roster's mark of the leader's row (`S:0x3f4010`), a space on the others (`S:0x3f3f18`). */
export const LEADER_MARK = '(Leader)';

/**
 * The roster's leader column as the console fills it (`FUN_002e6af0` D:L186633, D:L186656-186662): "(Leader)" when the
 * row's account id (+0x1c) is the clan's leader id that GetMyClans answered (`FUN_002e8bd0` D:L187811: +0x44), else
 * " ". The server sends the ids; the mark is the console's.
 */
export function rosterLeaderColumn(accountId: number, leaderAccountId: number): string {
  return accountId === leaderAccountId ? LEADER_MARK : ' ';
}

// --- the clan stats record (V6, V21; research 262 §2) ---

/**
 * The clan stats as the console posts them (`FUN_002e7b80` D:L187204-187216 after a create, `FUN_002e7d70`
 * D:L187237-187246 from the leader's tag): `sprintf("%.3d%.12d%s", 0, rating, tag)` -- the icon digits a literal 0
 * (the call's third argument is `$zero`, ELF 0x2e7c98 / 0x2e7dec), the clan rating `DAT_0044f770` (the roster's mean,
 * `FUN_002e6af0` D:L186682-186690), the tag (`Clan_Description`) -- in 256 bytes, the tail CLAN_STATS_TAIL_READING.
 */
export function consoleClanStats(rating: number, tag: string): Uint8Array {
  const digits = (n: number, width: number): string => (n < 0 ? '-' : '') + String(Math.abs(Math.trunc(n))).padStart(width, '0');
  const text = Buffer.from(digits(0, 3) + digits(rating, 12) + tag, 'latin1');
  const out = new Uint8Array(WIDTHS.clanStats).fill(CLAN_STATS_TAIL_READING);
  out.set(text.subarray(0, WIDTHS.clanStats - 1));
  out[Math.min(text.length, WIDTHS.clanStats - 1)] = 0;
  return out;
}

/** The C string at `from` (to its NUL or the end). */
const cString = (bytes: Uint8Array, from: number): string => {
  const end = bytes.indexOf(0, from);
  return Buffer.from(bytes.subarray(from, end < 0 ? bytes.length : end)).toString('latin1');
};

/** The icon index as `cbGetMyClans` reads it: `atoi` of the first 3 characters (`FUN_002e8bd0` D:L187819-187821). */
export function clanIconIndex(stats: Uint8Array): number {
  const m = /^\s*[+-]?\d+/.exec(cString(stats.subarray(0, 3), 0));
  return m ? Number.parseInt(m[0], 10) : 0;
}

/** The icon's file name the console makes of it: `clan_icon_%.2d.tif` (`S:0x3f4310`, D:L187822). */
export function clanIconFile(stats: Uint8Array): string {
  const i = clanIconIndex(stats);
  return `clan_icon_${(i < 0 ? '-' : '') + String(Math.abs(i)).padStart(2, '0')}.tif`;
}

/** The clan tag, from +15 of the stats (`Clan_Description` set from 0x44f5f7 = the record + 0xf, D:L187818). */
export function clanTag(stats: Uint8Array): string {
  return cString(stats, 15);
}

/**
 * The published player state's tag: 16 bytes at +0x2e, its byte 15 (+0x3d) zeroed after the copy -- at most 15
 * characters (`FUN_002c5450` D:L166288-166289; research 91 §13, research 275 §1.3).
 */
export const SEAT_CLAN_TAG_CHARS = 15;

/**
 * CLAN_TAG_AT_SEAT_READING (CLAN-TAG-ROUND; research 275 §1, §3): a seat's clan tag in a round is the account's standing
 * clan's tag as the server holds it when the seat is taken (`seatClanTag`, read by the bridge at each seat). The
 * original publishes the console's own `Clan_Description` -- the bare tag, never the `#C`-coloured name -- into its
 * player state's +0x2e once, when the state is made at the game's join (`FUN_002c5450` D:L166281-166293), and that
 * variable holds what the console's last write left: GetMyClans' tag at the stats' +15 (D:L187818) or "" (D:L187794), a
 * quit's "" (`FUN_002e8f70` D:L187873-187895), the leader's own keyboard, or the disband's " " (S:0x3f3f18, D:L186541: "[ ]" on the board until the next
 * GetMyClans, where the port draws none). So the two differ when the clan's tag changed after a member's last GetMyClans,
 * after a leader's disband in the same session, and for a spectator: the builder's one role test picks the team word
 * only (D:L166237-166264), so a watcher's console publishes his tag as a player's does (SPECTATOR-CLAN-TAG, read
 * 2026-10-15, research 275 §5, pending review). It shows where the port reaches: a talking clan-member spectator's
 * speaker line, "[tag] name" on the other spectators' screens (`FUN_00238ac0` D:L85680-85690; the lobby's bar
 * `FUN_0027cbf0` D:L125668-125677), and his own info box in the free and scenic cameras (`FUN_00238500`
 * D:L85558-85568; `SPECTATOR_OWN_INFO_PLACEHOLDER`'s); no board, list, MVP or name tag draws a spectator's tag. The bridge reads a
 * watcher's tag at his seat and the room tells it with every seat's (`seatClans`, `Room.tellClan`; AD-13, 2026-10-15,
 * research 275 §5 item 5), so the other spectators' speaker line and the lobby's bar draw his "[tag] name" (narrowed:
 * was "the page draws his name alone -- a gap"). The two still differ where the server's tag and the console's
 * `Clan_Description` do (the tag changed after his last GetMyClans, a leader's disband). [reading]
 */
export const CLAN_TAG_AT_SEAT_READING = 'the account\'s standing clan\'s tag as the server holds it when the seat is taken' as const;

/**
 * A seat's clan tag (`CLAN_TAG_AT_SEAT_READING`): the account's standing clan's tag (`clanTag`, the stats' +15), cut to
 * `SEAT_CLAN_TAG_CHARS`; no clan, a disbanded one, or an empty tag, "" -- the original's no-clan state (`FUN_002c5450`
 * D:L166293, the empty string S:0x3f2a30), which the board draws as its one-space seed (research 269 §5.2).
 */
export function seatClanTag(store: Pick<ServiceStore, 'account' | 'clan'>, accountId: number): string {
  const clanId = store.account(accountId)?.clanId ?? null;
  const c = clanId !== null ? store.clan(clanId) : null;
  if (!c || c.disbanded) return '';
  return clanTag(new Uint8Array(Buffer.from(c.stats, 'base64'))).slice(0, SEAT_CLAN_TAG_CHARS);
}

/**
 * LATER 1030 (a) (2026-11-14; product track, central's display decode): at most `max` bytes of a UTF-8 string, cut on a
 * whole character -- a sequence the cut would split is dropped whole. An adaptation: the original's 15-byte cut
 * (`FUN_002c5450`) is a byte cut and may split a character; this view drops the split character whole rather than show
 * U+FFFD for it (the review's F2). Bytes past the cut are not looked at; an invalid sequence inside is left for the
 * decoder (U+FFFD).
 */
export function utf8WholeChars(bytes: Uint8Array, max: number): Uint8Array {
  let n = Math.min(bytes.length, max);
  if (n < bytes.length) {
    let i = n;
    while (i > 0 && (bytes[i - 1]! & 0xc0) === 0x80) i--;            // back over the continuation bytes before the cut
    if (i > 0) {
      const lead = bytes[i - 1]!;
      const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
      if (n - (i - 1) < need) n = i - 1;                              // its sequence would be split: dropped whole
    }
  }
  return bytes.subarray(0, n);
}

/**
 * LATER 1030 (a) (2026-11-14; product track, a browser adaptation's views): a seat's clan tag as a person reads it on the web
 * views -- /api/live, the lobby link's player cells and ladder rows, the stats cards. The page posts the tag in UTF-8, as
 * the original's keyboard writes it (research 119 R119.5-R119.6, section 6), and the store keeps those bytes; `seatClanTag`
 * gives them one character a byte (Latin-1), which showed "«G»" as "Â«GÂ»". Here the stats' +15 C string is cut to
 * `SEAT_CLAN_TAG_CHARS` bytes on a whole character (`utf8WholeChars`) and decoded as UTF-8, an invalid sequence U+FFFD.
 * `seatClanTag` stays the room's byte carrier (its told tag, the game token's clan): the page's lobby bar decodes it as
 * bytes, and the in-round board's format is the row's part (c), simulation track. No stored byte is changed.
 */
export function seatClanTagText(store: Pick<ServiceStore, 'account' | 'clan'>, accountId: number): string {
  const clanId = store.account(accountId)?.clanId ?? null;
  const c = clanId !== null ? store.clan(clanId) : null;
  if (!c || c.disbanded) return '';
  const stats = new Uint8Array(Buffer.from(c.stats, 'base64'));
  const end = stats.indexOf(0, 15);
  const bytes = stats.subarray(15, end < 0 ? stats.length : end);
  return new TextDecoder('utf-8').decode(utf8WholeChars(bytes, SEAT_CLAN_TAG_CHARS));
}

/**
 * RECORD_CLAN_FIELDS_READING (CLAN-RECORD-POST; research 272 §3, §5, §8 item 4): an account's stats record's clan fields
 * -- the tag +0x34, the name +0x40, the leader bit +0x02 bit 7 (`withRecordClan`) -- are written by the services, from
 * the clan store (`recordClanOf`), at the account's own GetMyClans reply (`myClans`), at its own quit's Success
 * (`remove` of the caller's own id) and -- LATER 55, difference (e) below -- at its own create's, own disband's and own
 * tag post's Success (`create`, `disband`, `updateStats`). The original's console writes them only by posting its own record (`FUN_002faa80`
 * D:L198411-198443, the record built by `FUN_002fab80` D:L198533-198547 from its client clan): after a no-clan reply to a
 * request made in a clan (D:L187799), after a quit's Success (D:L187892), and -- whatever its client clan holds then:
 * what a GetMyClans Success taught it (D:L187810-187818), or its own create's, disband's or tag's reply -- at the lobby's
 * next post, 120 s after entering state 11 and every 300 s after (`FUN_002ee540` D:L190777-190797), or at a round's or a
 * match's end (research 155 §1.3). The page posts no record (the server is authoritative, OT.R27; research 265 §1), so the
 * services write what that post carries, at the account's own GetMyClans reply and quit and (LATER 55) its own create's,
 * disband's and tag post's Success. Not at the clan store's change
 * itself: a member's record would move before his console
 * knew, and the record's name is what MP_CLAN_DISBANDED's test reads for a member whose clan was disbanded while he was
 * away (D:L187753; the page's reading of that test, research 272 §8 item 3) -- cleared at the disband, that notice could never be
 * given. Where the two differ: (a) a Success's fields are written at the reply, where the console's lobby post carries
 * them up to 120 s or 300 s later; (b) the leader's own disband leaves Clan_Description " " (S:0x3f3f18, D:L186541),
 * which reaches the record only by a lobby post before the next GetMyClans clears it (D:L187794, D:L187799) -- the
 * services write it at the disband's own Success (LATER 55, `DISBANDED_RECORD_CLAN`) and "" at that GetMyClans; (c) an own quit's Success that changed no membership (a clan id not his: no
 * change, `remove`) clears the console's client clan and posts it empty, where the services write the standing clan's;
 * (d) a no-clan reply to a request not made in a clan posts nothing (D:L187795), where the services write the empty
 * fields when the record holds others; (e) three changes the console learns from its own reply, with no GetMyClans --
 * its create (`FUN_002e7b80` D:L187192-187203: the clan id, the leader its own id, the name from CLANNAMEVAR,
 * Clan_Description ""), the leader's own disband (`FUN_002e68e0` D:L186540-186548: the ids -1, the name zeroed,
 * Clan_Description " ") and the leader's own tag (CLAN TAG's keyboard into Clan_Description, which `FUN_002e7d70`
 * D:L187223-187252 posts to the clan) -- reach its record at the lobby's next post (D:L190789); the services write them
 * at the reply (LATER 55, 2026-10-21; reading, pending review), as (a) has GetMyClans': the create's from the store (the
 * name, the leader bit, the new clan's tag ""), the tag post's from the store (the stats' +15, as the next GetMyClans
 * would), the disband's as that post carries them -- the tag " ", the name zeroed, no leader bit (`DISBANDED_RECORD_CLAN`)
 * -- until the leader's next GetMyClans clears the tag as (b) says. Left: a tag post the services refuse writes nothing,
 * where the console's Clan_Description keeps the typed tag (CLAN TAG's keyboard writes it before the post; the reply,
 * `FUN_002e7e70` D:L187255-187279, changes it on neither branch) and its next post carries it. Settled by ONL-32's
 * capture: an account's record read back (PLAYER INFO) between a clan change and its console's next post.
 * [reading]
 */
export const RECORD_CLAN_FIELDS_READING = 'the record\'s clan fields written by the services at the account\'s own GetMyClans reply, own quit and own create\'s, disband\'s and tag post\'s Success' as const;

/**
 * LATER 55: the record's clan fields the leader's console posts after its own disband -- Clan_Description " " (S:0x3f3f18,
 * D:L186541), the clan's name zeroed and its ids -1 (D:L186545-186548, so no leader bit, D:L198542-198547).
 */
export const DISBANDED_RECORD_CLAN: RecordClanFields = { tag: ' ', name: '', leader: false };

/**
 * LATER 2152 (the owner's word, R793; PRODUCT
 * track, an adaptation of our own service with no original -- the original's servers had no operator, and nothing a game
 * does changes): an operator's clan delete (`ClanService.operatorDelete`) is the leader's disband run by an operator -- `store.disbandClan`, the invitees told --
 * and, while this is true, each released member's stats-record copy of the clan's tag and name cleared at once
 * (`NO_RECORD_CLAN`), the leader's included. WHAT IT DEPARTS FROM: the leader's own disband leaves the other members'
 * copies until each one's own next GetMyClans (`RECORD_CLAN_FIELDS_READING`: the services write a record only at its own
 * account's moments). WHY: a deleted clan's tag would otherwise stay on the public ladder, the player page and PLAYER INFO
 * for every member who never comes back. The page's MP_CLAN_DISBANDED test reads the client's clan id alone (ui
 * `CLAN_DISBANDED_OWN_RECORD_READING`), so the clearing takes no notice from a member in this port. False cuts the
 * clearing alone; the disband stands.
 */
export const OPERATOR_CLAN_DELETE_ADAPTATION: boolean = true;

/**
 * LATER 2152: a clan's tag as an operator reads it -- the stats' +15 C string (`clanTag`'s place) cut to
 * `SEAT_CLAN_TAG_CHARS` bytes on a whole character and decoded as UTF-8, as `seatClanTagText` reads a seat's (LATER 1030 (a)).
 */
export function clanTagText(c: Pick<ClanRecord, 'stats'>): string {
  const stats = new Uint8Array(Buffer.from(c.stats, 'base64'));
  const end = stats.indexOf(0, 15);
  return new TextDecoder('utf-8').decode(utf8WholeChars(stats.subarray(15, end < 0 ? stats.length : end), SEAT_CLAN_TAG_CHARS));
}

/** LATER 2152: what an operator's delete took (`ClanService.operatorDelete`), read before the change. */
export interface OperatorClanDelete {
  id: number;
  name: string;
  /** `clanTagText` of the clan's stats. */
  tag: string;
  leaderId: number;
  /** Every member released, the leader among them. */
  memberIds: number[];
  /** The accounts whose undecided invitation was revoked with the clan. */
  inviteeIds: number[];
  /** The members' records the store refused to clear (`OPERATOR_CLAN_DELETE_ADAPTATION`); 0 when every one was. */
  recordFaults: number;
}

/**
 * The record's clan fields of an account as its console's build would write them, the client clan being the account's
 * standing clan (`RECORD_CLAN_FIELDS_READING`): the tag Clan_Description holds after GetMyClans' Success -- the clan
 * stats' +15 (`clanTag`, D:L187818) --, the reply's name (+0x24, D:L187813), the leader bit when the reply's leader
 * (+0x44, D:L187811) is the account (D:L198542-198547); no clan, or a disbanded one, `NO_RECORD_CLAN`.
 */
export function recordClanOf(store: Pick<ServiceStore, 'account' | 'clan'>, accountId: number): RecordClanFields {
  const clanId = store.account(accountId)?.clanId ?? null;
  const c = clanId !== null ? store.clan(clanId) : null;
  if (!c || c.disbanded) return NO_RECORD_CLAN;
  return { tag: clanTag(new Uint8Array(Buffer.from(c.stats, 'base64'))), name: c.name, leader: c.leaderId === accountId };
}

// --- the replies (the fields the console's callbacks read; Horizon's response models, `RT.Models/Lobby/`) ---

export interface CreateClanReply { status: number; clanId: number }
export interface StatusReply { status: number }
/** An invitation's: past `CLAN_INVITE_RATE_ADAPTATION` alone, which count refused it -- the week's (`all`) or the one player's (`same`). */
export interface InviteReply extends StatusReply { limit?: 'week' | 'player' }
/** `MediusGetClanByIDResponse`; the stats as 512 hex digits (as the lobby's GameStats). */
export interface ClanByIdReply {
  status: number; applicationId: number; clanName: string; leaderAccountId: number; leaderAccountName: string; stats: string; clanStatus: number;
}
/** `MediusGetClanByNameResponse`. */
export interface ClanByNameReply {
  status: number; clanId: number; leaderAccountId: number; leaderAccountName: string; stats: string; clanStatus: number;
}
/** `MediusGetMyClansResponse` (`FUN_002e8bd0` reads +0x18 status, +0x1c clan id, +0x24 name, +0x44 leader id, +0x68 stats). */
export interface MyClansReply {
  status: number; clanId: number; applicationId: number; clanName: string; leaderAccountId: number; leaderAccountName: string; stats: string;
  clanStatus: number; endOfList: boolean;
}
/** `MediusPlayerOnlineState`. */
export interface OnlineState { connectStatus: number; lobbyWorldId: number; gameWorldId: number; lobbyName: string; gameName: string }
/** `MediusGetClanMemberList_ExtraInfoResponse` (the console's rows: +0x1c id, +0x20 name, +0x140 the state, +0x1cc, +0x1d0, +0x1d8). */
export interface RosterEntry {
  status: number; accountId: number; accountName: string; stats: string; onlineState: OnlineState; ladderStat: number; ladderPosition: number;
  totalRankings: number; endOfList: boolean;
}

export interface CreateClanRequest { clanName: string }
export interface ClanIdRequest { clanId: number }
export interface ClanNameRequest { clanName: string }
export interface TransferLeadershipRequest { newLeaderAccountId: number; newLeaderAccountName?: string }
export interface UpdateClanStatsRequest { clanId: number; stats: string }
export interface RosterRequest { clanId: number; ladderStatIndex: number; sortOrder: number }

/** `MediusInvitePlayerToClanRequest` (`FUN_002e7850` D:L187071-187076: the account +0x28, from AccountGetID's reply +0x18; the text +0x2c:200). */
export interface InviteRequest { playerAccountId: number; message: string }
/** `MediusRespondToClanInvitationRequest` (`FUN_002e89f0` / `FUN_002e8980`: the id +0x28, 1 accept or 2 decline +0x2c, the text +0x30:200). */
export interface RespondRequest { clanInvitationId: number; response: 1 | 2; message: string }
/** `MediusRevokeClanInvitationRequest` (`FUN_002e72a0` D:L186875-186878: the invitee's account at +0x28). */
export interface RevokeRequest { playerAccountId: number }
/** `MediusRemovePlayerFromClanRequest` (`FUN_002e7450` D:L186931-186936: the account +0x28, the clan +0x2c). */
export interface RemoveRequest { playerAccountId: number; clanId: number }
/** QuitClan (`FUN_002e8ef0`): the clan; the account is the caller's own. */
export interface QuitRequest { clanId: number }
/** `MediusGetClanInvitationsSentResponse` (the console's rows, `FUN_002e9030`: +0x1c the account, +0x20 the name, +0x40 the response text, +0x108 the response status). */
export interface SentInvitationReply {
  status: number; accountId: number; accountName: string; responseMessage: string; responseStatus: number; responseTime: number; endOfList: boolean;
}

// --- SVC-10: clan messages (research 262 §5) ---

/**
 * The message pairs, with Horizon's Lobby ids (`Types.cs:682-689`, `:700-701`) and the length the console's builder posts
 * (research 97 §2.1): GetMyClanMessages, the member's pane (`FUN_002e8460` -> `FUN_00645ec0`); SendClanMessage
 * (`FUN_002e8310` / `FUN_002e60c0` -> `FUN_00645f60`); ModifyClanMessage (`FUN_002e60c0` -> `FUN_00646008`);
 * DeleteClanMessage (`FUN_002e6010` -> `FUN_006460b0`); GetAllClanMessages, the leader's list with the ids
 * (`FUN_002e6310` -> `FUN_00646520`).
 */
export const CLAN_MESSAGE_PAIRS = [
  { op: 'myMessages', request: 'Lobby 0x6c', length: 0x34, reply: 'Lobby 0x6d' },
  { op: 'send', request: 'Lobby 0x6e', length: 0xee, reply: 'Lobby 0x6f' },
  { op: 'modify', request: 'Lobby 0x70', length: 0xf4, reply: 'Lobby 0x71' },
  { op: 'delete', request: 'Lobby 0x72', length: 0x2c, reply: 'Lobby 0x73' },
  { op: 'allMessages', request: 'Lobby 0x7e', length: 0x30, reply: 'Lobby 0x7f' },
] as const;

/** `MediusClanMessageStatus` (`Types.cs:1007-1013`); GetAllClanMessages answers ClanMessageRead on every row (`MLS.cs:2157`). */
export const CLAN_MESSAGE_STATE = { ClanMessageUnread: 0, ClanMessageModified: 1, ClanMessageDeleted: 2, ClanMessageRead: 3 } as const;

/** The events the leader's console raises before sending (`S:0x3f3e80`, `0x3f3ea0`; dlgManageRosterLeader's, `S:0x3e23c0`, `0x3e23e0`). */
export const CLAN_MESSAGE_EVENT = { Empty: 'CLAN_MESSAGE_EMPTY', IdErr: 'CLAN_MESSAGE_ID_ERR' } as const;

/** The member's pane when the read is refused or answers none (`S:0x3f3f60`; `FUN_002e84e0` D:L187521-187523). */
export const NO_CLAN_MESSAGES = 'No clan messages.';

/** The leader's row for a new message: its id column "-1" (`S:0x3f3f10`), which `FUN_002e60c0` sends as SendClanMessage. */
export const CLAN_MESSAGE_NEW_SLOT_ID = -1;

/** The leader's screen offers the new-message row only while it lists fewer than five (`FUN_002e6400` D:L186377). */
export const CLAN_MESSAGE_SLOTS = 5;

/**
 * CLAN_MESSAGES_CAP_PLACEHOLDER: how many messages a clan keeps, and the answer to one more. The original server's cap is
 * unobservable; Horizon keeps any number (`DbController.cs:2004-2008`, no check). The console's own limit is its five
 * slots: the leader's screen draws the "-1" row to write a new message only below five (`FUN_002e6400` D:L186377-186384),
 * so no console sends a sixth. Ours keeps five and answers a sixth MaxExceeded (-956, `Types.cs:114`), the title's code
 * for a full list; the console's send callback shows no status (`FUN_002e83f0` D:L187472-187475 formats "Failed To Send
 * Message. Error -> %s", `S:0x3f4430`, into a buffer it never draws). [placeholder]
 */
export const CLAN_MESSAGES_CAP_PLACEHOLDER = { messages: CLAN_MESSAGE_SLOTS, status: CLAN_MEMBERSHIP_STATUS.MaxExceeded } as const;

/**
 * CLAN_MESSAGES_ORDER_PLACEHOLDER: the order both reads answer. The original server's is unobservable; Horizon's store
 * appends (`DbController.cs:2004`) and pages the list as kept (`:1960-1962`), oldest first, and an edit keeps a message's
 * place (`:2061`). The console draws the rows in the order they come (`FUN_002e84e0` D:L187554-187556; the leader's,
 * `FUN_002e65b0` D:L186393-186450, `FUN_002e6400` D:L186363-186375). Ours is Horizon's, by message id. [placeholder]
 */
export const CLAN_MESSAGES_ORDER_PLACEHOLDER = 'oldest first, by message id (Horizon\'s list)' as const;

/**
 * CLAN_MESSAGE_EMPTY_STATUS_PLACEHOLDER: a post or an edit whose text is empty (or empty at its first NUL). The console
 * refuses it before sending with CLAN_MESSAGE_EMPTY (`FUN_002e8310` D:L187446-187447; `FUN_002e60c0` D:L186239-186248),
 * so no console request carries one; Horizon would store it (`MLS.cs:2195-2207`, no check). The store refuses an empty
 * field (`fitsField`), so ours answers MediusFail, the status Horizon gives a text its filter refuses
 * (`MLS.cs:2197-2205`). [placeholder]
 */
export const CLAN_MESSAGE_EMPTY_STATUS_PLACEHOLDER = CLAN_STATUS.Fail;

/**
 * DELETE_CLAN_MESSAGE_PLACEHOLDER: the answer to DeleteClanMessage. The console sends it from the leader's list for any
 * row but the "-1" one (`FUN_002e6010` D:L186196-186201: the id at +0x28, 0x2c bytes) and asks the list again only on
 * Success (`FUN_002e6080` D:L186215-186218; a failure is silent). Horizon has no handler (V20): its default answers every
 * unhandled request with the model's default failure (`MLS.cs:4073-4082` -> `:4104-4111`), MediusFail for this one
 * (`RT.Models/Lobby/MediusDeleteClanMessageRequest.cs`), so against it the message stays and the console shows nothing.
 * The original server's answer is unobservable. Ours deletes as Horizon edits (`DbController.cs:2038-2083`): the leader
 * only (else `NOT_CLAN_LEADER_STATUS_PLACEHOLDER`), by id within the caller's clan (else MediusFail), then Success and the
 * message gone. [placeholder]
 */
export const DELETE_CLAN_MESSAGE_PLACEHOLDER = 'the leader deletes by id: Success, the message removed' as const;

/**
 * MY_CLAN_MESSAGES_PAGE_READING: which messages GetMyClanMessages answers. The console asks start 1, page 999 with its
 * clan id (`FUN_002e8460` D:L187497-187500; after GetMyClans, `FUN_002e8bd0` D:L187824-187831) and adds every Success
 * reply's text to the pane (`FUN_002e84e0` D:L187554-187556): it means all of them. Horizon's handler asks its store for (0, 1), the first
 * message only, whatever the request (`MLS.cs:2097`), where its GetAllClanMessages pages the request's start and size
 * (`MLS.cs:2145`; `DbController.cs:1960-1962`: skip (start - 1) x size). Ours pages the request as Horizon's
 * GetAllClanMessages does. [reading]
 */
export const MY_CLAN_MESSAGES_PAGE_READING = 'the page the request asks, as GetAllClanMessages pages it' as const;

/**
 * The text as the console's field holds it: a C string of the 200-byte field (`WIDTHS.clanMessage`, CLANMSG_MAXLEN,
 * `Constants.cs:15`; the builders' `FUN_0064f3d8` at +0x26:200 / +0x2c:200 puts the NUL at the last byte), so its first
 * 199 bytes, ending at any earlier NUL. The console's keyboard types at most 199 (research 119 §5, SEND_CLAN_MESSAGE),
 * one byte a character; ours counts UTF-8 bytes, as the store does, and never splits a character (an adaptation for a
 * text no console sends). Horizon's desktop copy clamps the same field to 199 characters (`MLS.cs:2193-2195`, marked
 * LOCAL; `ChatClamp.Fit`).
 */
export function clanMessageCut(text: string): string {
  const nul = text.indexOf('\0');
  let out = '';
  let bytes = 0;
  for (const ch of nul < 0 ? text : text.slice(0, nul)) {
    const n = Buffer.byteLength(ch, 'utf8');
    if (bytes + n > WIDTHS.clanMessage - 1) break;
    out += ch;
    bytes += n;
  }
  return out;
}

/** `MediusGetMyClanMessagesResponse` (the console reads +0x18 the status, +0x20 the text: `FUN_002e84e0`). */
export interface MyClanMessageReply { status: number; clanId: number; message: string; endOfList: boolean }
/** `MediusGetAllClanMessagesResponse` (`FUN_002e65b0` keeps +0x1c the id, +0x20 the text, +0xe8 the state, +0xec the list's end). */
export interface ClanMessageReply { status: number; clanMessageId: number; message: string; clanMessageStatus: number; endOfList: boolean }
/** GetMyClanMessages' fields (`FUN_002e8460` D:L187497-187500: the clan id +0x28, start +0x2c, page +0x30). */
export interface MyClanMessagesRequest { clanId: number; start: number; pageSize: number }
/** GetAllClanMessages' fields (`FUN_002e6310` D:L186314-186316: start +0x28, page +0x2c). */
export interface AllClanMessagesRequest { start: number; pageSize: number }
/** `MediusSendClanMessageRequest` (the text +0x26:200). */
export interface SendClanMessageRequest { message: string }
/** `MediusModifyClanMessageRequest` (the id +0x28, the text +0x2c:200). */
export interface ModifyClanMessageRequest { clanMessageId: number; newMessage: string }
/** `MediusDeleteClanMessageRequest` (the id +0x28). */
export interface DeleteClanMessageRequest { clanMessageId: number }

/**
 * The leader's list as the console draws it (`FUN_002e6400` D:L186363-186384, into ClanLeaderMessages `S:0x3f3f20`): a row
 * per message -- its id as "%d" (`S:0x3f3ef8`), its text, "Message %d:" (`S:0x3f3f00`) counting from 1 -- and, below
 * CLAN_MESSAGE_SLOTS, the row "-1", " ", "Message %d:" to write a new one.
 */
export function leaderMessageRows(messages: readonly { clanMessageId: number; message: string }[]): [string, string, string][] {
  const rows = messages.map((m, i): [string, string, string] => [String(m.clanMessageId), m.message, `Message ${i + 1}:`]);
  if (messages.length < CLAN_MESSAGE_SLOTS) rows.push([String(CLAN_MESSAGE_NEW_SLOT_ID), ' ', `Message ${messages.length + 1}:`]);
  return rows;
}

/**
 * The leader's write of a row (`UI` command `FUN_0027a0e0` D:L124282-124302 -> `FUN_002e60c0` D:L186223-186284): an empty
 * text raises CLAN_MESSAGE_EMPTY (D:L186239-186242); the "-1" row sends SendClanMessage (D:L186244-186256); an id the
 * listed messages do not hold raises CLAN_MESSAGE_ID_ERR (D:L186261-186270); else ModifyClanMessage (D:L186272-186280).
 * The send's own check of the lobby state (D:L186245) is the page's.
 */
export function leaderMessageCommand(
  listedIds: readonly number[], id: number, text: string,
): { event: string } | { request: 'send'; message: string } | { request: 'modify'; clanMessageId: number; newMessage: string } {
  if (text === '') return { event: CLAN_MESSAGE_EVENT.Empty };
  if (id === CLAN_MESSAGE_NEW_SLOT_ID) return { request: 'send', message: text };
  if (!listedIds.includes(id)) return { event: CLAN_MESSAGE_EVENT.IdErr };
  return { request: 'modify', clanMessageId: id, newMessage: text };
}

/** Whether the console sends DeleteClanMessage for a row (`FUN_0027a1c0` D:L124304-124321 -> `FUN_002e6010` D:L186196): any id but the "-1" row's. */
export function consoleDeleteSends(id: number): boolean {
  return id !== CLAN_MESSAGE_NEW_SLOT_ID;
}

/**
 * The member's pane, MEDIUS_CLAN_MESSAGES (`S:0x3f3900`), as `FUN_002e84e0` builds it from the replies: a reply that is not
 * Success sets it to "No clan messages." (D:L187521-187523); each Success keeps what is there and adds "\n" (`S:0x3f44a8`)
 * and its text (D:L187525-187556).
 */
export function memberMessagesView(replies: readonly MyClanMessageReply[]): string[] {
  let pane: string[] = [];
  for (const r of replies) pane = r.status === CLAN_STATUS.Success ? [...pane, '\n', r.message] : [NO_CLAN_MESSAGES];
  return pane;
}

/** What the roster needs of SVC-13's board (`LadderService.board`): the ranked accounts with their positions from 1. */
export interface RosterBoard { board(): readonly { accountId: number; position: number }[] }

export interface ClanServiceOptions {
  /** A member's online state for the roster, or null (offline): ROSTER_ONLINE_STATE_READING. */
  presence?: (accountId: number) => OnlineState | null;
  /**
   * CLAN-DOT: whether `asker` may see where `target` is (PROFILE-PRIVACY's `seesWhereabouts`, through
   * `PlayerInfoService.sees`); false blanks the row's place (`ROSTER_PLACE_WITHHELD_READING`). Absent, every asker may.
   */
  sees?: (asker: number, target: number) => boolean;
  /**
   * CLAN-ROSTER-LADDER: the players' board the roster's positions and total are read from (SVC-13's `LadderService`).
   * Absent, no member has a place: every position `ROSTER_UNRANKED_POSITION_READING` and the total 0 (LadderStat the
   * stored rating all the same).
   */
  ladder?: RosterBoard;
  /**
   * CLAN-RECORD-POST: where the store's refusal (StoreError) of a record's clan fields is told. Absent, one JSON line on
   * stderr, the form `main.ts` writes its own lines in.
   */
  log?: (entry: Record<string, unknown>) => void;
  /**
   * CLAN-INVITES (`CLAN_INVITE_LIVE_ADAPTATION`, `clanInviteLive.ts`; a browser adaptation): an account whose received
   * list changed -- an invitation to it, its revoke, its clan's disband -- told after the change is stored. Absent, none.
   */
  invitationsChanged?: (accountId: number) => void;
  /** The clock of `CLAN_INVITE_RATE_ADAPTATION`'s windows (the tests'). Absent, the machine's. */
  now?: () => number;
}

const ZERO_STATS = '00'.repeat(WIDTHS.clanStats);
const OFFLINE: OnlineState = { connectStatus: PLAYER_STATUS.Disconnected, lobbyWorldId: -1, gameWorldId: -1, lobbyName: '', gameName: '' };
const STATS_HEX = new RegExp(`^[0-9a-fA-F]{${WIDTHS.clanStats * 2}}$`);

/** A name the rules let through: the field's 31 bytes and no NUL (`fitsField`), at most CLAN_NAME_CHARS_PLACEHOLDER characters. */
export function clanNameAllowed(name: string): boolean {
  return fitsField(name, WIDTHS.clanName) && [...name].length <= CLAN_NAME_CHARS_PLACEHOLDER;
}

export class ClanService {
  /** The invitations sent by a leader and by a clan (`CLAN_INVITE_RATE_ADAPTATION`): to anyone, and to one account. */
  private readonly invited: { all: SentTimes; same: SentTimes };

  constructor(private readonly store: ServiceStore, private readonly opts: ClanServiceOptions = {}) {
    const now = opts.now ?? Date.now;
    this.invited = {
      all: new SentTimes(CLAN_INVITE_RATE_ADAPTATION.all.windowMs, now),
      same: new SentTimes(CLAN_INVITE_RATE_ADAPTATION.same.windowMs, now),
    };
  }

  /** The standing clan of that id, or null (a disbanded clan is gone, as Horizon's simulated store removes it, DbController.cs:1588). */
  private standing(id: number): ClanRecord | null {
    const c = this.store.clan(id);
    return c && !c.disbanded ? c : null;
  }

  private leaderName(c: ClanRecord): string {
    return this.store.account(c.leaderId)?.name ?? '';
  }

  private statsOf(c: ClanRecord): string {
    return Buffer.from(c.stats, 'base64').toString('hex');
  }

  /**
   * CLAN-RECORD-POST (`RECORD_CLAN_FIELDS_READING`): the account's record's clan fields set from the clan store, as its
   * console's post (`FUN_002faa80`) would carry them; nothing written when the record holds them already, or for no account.
   * False when the store refused the write (told, as below); LATER 2152's `operatorDelete` counts those.
   */
  private postRecordClan(accountId: number, op: 'my-clans' | 'quit' | 'create' | 'disband' | 'tag' | 'operator-delete', fields?: RecordClanFields): boolean {
    try {
      if (!this.store.account(accountId)) return true;
      const out = withRecordClan(this.store.accountStats(accountId), fields ?? recordClanOf(this.store, accountId));
      if (out) this.store.setAccountStats(accountId, out);
      return true;
    } catch (e) {
      // The console's post is a request of its own, answered apart (`FUN_002faa80`: AccountUpdateStats after the reply's
      // work is done): a write the store refuses (stale, busy) is told and the reply answered as ever -- a quit's
      // membership is already committed, and its page must still run the quit's reply. Only the store's refusals: any
      // other throw (a fault of the build, `recordClanOf` / `withRecordClan`) is a code fault and answers as one.
      if (!(e instanceof StoreError)) throw e;
      const entry = { level: 'error', msg: 'clan record', op, account: accountId, error: e.name, code: e.code };
      if (this.opts.log) this.opts.log(entry); else console.error(JSON.stringify(entry));
      return false;
    }
  }

  /** CreateClan (`MLS.cs:1471-1519`): the name's rules (Fail), a standing clan's name (ClanNameInUse), the creator in a clan (the placeholder). */
  create(player: LobbyPlayer, req: CreateClanRequest): CreateClanReply {
    const refused = (status: number): CreateClanReply => ({ status, clanId: 0 });
    if (!clanNameAllowed(req.clanName)) return refused(CLAN_STATUS.Fail);
    if (this.store.clanByName(req.clanName)) return refused(CLAN_STATUS.ClanNameInUse);
    const me = this.store.account(player.accountId);
    if (!me) return refused(CLAN_STATUS.Fail);
    if (me.clanId !== null) {
      const mine = this.standing(me.clanId);
      return refused(mine?.leaderId === me.id ? IN_A_CLAN_CREATE_STATUS_PLACEHOLDER.leader : IN_A_CLAN_CREATE_STATUS_PLACEHOLDER.member);
    }
    try {
      const clanId = this.store.createClan(me.id, req.clanName).id;
      this.postRecordClan(me.id, 'create');                                      // LATER 55: the create's own reply
      return { status: CLAN_STATUS.Success, clanId };
    } catch (e) {
      if (e instanceof StoreError && e.code === 'taken') return refused(CLAN_STATUS.ClanNameInUse);
      throw e;
    }
  }

  /** DisbandClan (`MLS.cs:2043-2081`; `DbController.cs:1566-1609`): the leader only; the members are freed, the roster need not be empty. */
  disband(player: LobbyPlayer, req: ClanIdRequest): StatusReply {
    const c = this.standing(req.clanId);
    if (!c) return { status: NO_SUCH_CLAN_STATUS_PLACEHOLDER };
    if (c.leaderId !== player.accountId) return { status: NOT_CLAN_LEADER_STATUS_PLACEHOLDER };
    const invitees = c.invitations.filter((i) => i.status === 0).map((i) => i.targetId);   // revoked with the clan
    this.store.disbandClan(c.id);
    for (const id of invitees) this.opts.invitationsChanged?.(id);              // CLAN_INVITE_LIVE_ADAPTATION
    this.postRecordClan(player.accountId, 'disband', DISBANDED_RECORD_CLAN);   // LATER 55: the leader's own disband
    return { status: CLAN_STATUS.Success };
  }

  /**
   * LATER 2152 (R793; an operator's adaptation, `OPERATOR_CLAN_DELETE_ADAPTATION`): the leader's disband above, run by an
   * operator for the clan of that id -- no leader check (the caller's to prove). The
   * members freed and the undecided invitations revoked (`store.disbandClan`: the record and its messages kept, the name
   * free at once), each invitee told (CLAN_INVITE_LIVE_ADAPTATION), then -- the adaptation -- each released member's
   * record cleared (`NO_RECORD_CLAN`), the leader's included; a record the store refuses is told (`postRecordClan`) and
   * counted, and the delete stands. What it took is read before the change. Null for no standing clan of that id (none,
   * or disbanded already): nothing changes.
   */
  operatorDelete(clanId: number): OperatorClanDelete | null {
    const c = this.standing(clanId);
    if (!c) return null;
    const memberIds = [...c.memberIds];
    const inviteeIds = c.invitations.filter((i) => i.status === 0).map((i) => i.targetId);   // revoked with the clan
    const taken = { id: c.id, name: c.name, tag: clanTagText(c), leaderId: c.leaderId, memberIds, inviteeIds };
    this.store.disbandClan(c.id);
    for (const id of inviteeIds) this.opts.invitationsChanged?.(id);           // CLAN_INVITE_LIVE_ADAPTATION
    let recordFaults = 0;
    if (OPERATOR_CLAN_DELETE_ADAPTATION) {
      for (const id of memberIds) {
        let cleared = false;
        try {
          cleared = this.postRecordClan(id, 'operator-delete', NO_RECORD_CLAN);
        } catch (e) {
          // The delete is committed above: a fault that is not the store's (`postRecordClan` rethrows those) while one
          // member's record is cleared is told and counted here, so the operator's answer and the audit row's snapshot
          // (members, invitees, the reason) are not lost to a 500.
          const entry = { level: 'error', msg: 'clan record', op: 'operator-delete', account: id, error: e instanceof Error ? e.name : 'unknown' };
          if (this.opts.log) this.opts.log(entry); else console.error(JSON.stringify(entry));
        }
        if (!cleared) recordFaults++;
      }
    }
    return { ...taken, recordFaults };
  }

  /** GetClanByID (`MLS.cs:1779-1815`). */
  byId(_player: LobbyPlayer, req: ClanIdRequest): ClanByIdReply {
    const c = this.standing(req.clanId);
    if (!c) {
      return { status: CLAN_STATUS.ClanNotFound, applicationId: 0, clanName: '', leaderAccountId: 0, leaderAccountName: '', stats: ZERO_STATS, clanStatus: 0 };
    }
    return {
      status: CLAN_STATUS.Success, applicationId: CLAN_APPLICATION_ID, clanName: c.name, leaderAccountId: c.leaderId, leaderAccountName: this.leaderName(c),
      stats: this.statsOf(c), clanStatus: CLAN_STATE.ClanActive,
    };
  }

  /** GetClanByName (`MLS.cs:1817-1852`): the name compared as the store keys it (`NAME_KEY_CASE_FOLD_PLACEHOLDER`; Horizon lower-cases, DbController.cs:1462). */
  byName(_player: LobbyPlayer, req: ClanNameRequest): ClanByNameReply {
    const c = typeof req.clanName === 'string' && req.clanName !== '' ? this.store.clanByName(req.clanName) : null;
    if (!c) return { status: CLAN_STATUS.ClanNotFound, clanId: 0, leaderAccountId: 0, leaderAccountName: '', stats: ZERO_STATS, clanStatus: 0 };
    return {
      status: CLAN_STATUS.Success, clanId: c.id, leaderAccountId: c.leaderId, leaderAccountName: this.leaderName(c), stats: this.statsOf(c),
      clanStatus: CLAN_STATE.ClanActive,
    };
  }

  /**
   * TransferClanLeadership (`MLS.cs:2287-2325`; `DbController.cs:1612-1660`): the caller's own clan; the leader only; the
   * new leader by id (the name the console also sends is not read, as Horizon reads none), a member of that clan, else Fail.
   */
  transferLeadership(player: LobbyPlayer, req: TransferLeadershipRequest): StatusReply {
    const me = this.store.account(player.accountId);
    const c = me?.clanId != null ? this.standing(me.clanId) : null;
    if (!c) return { status: NO_SUCH_CLAN_STATUS_PLACEHOLDER };
    if (c.leaderId !== player.accountId) return { status: NOT_CLAN_LEADER_STATUS_PLACEHOLDER };
    if (this.store.account(req.newLeaderAccountId)?.clanId !== c.id) return { status: CLAN_STATUS.Fail };
    this.store.setClanLeader(c.id, req.newLeaderAccountId);
    return { status: CLAN_STATUS.Success };
  }

  /**
   * GetMyClans (`MLS.cs:1614-1672`): the caller's clan, one reply ending the list; none, NoResult. The caller's record's
   * clan fields set from it first (CLAN-RECORD-POST, `RECORD_CLAN_FIELDS_READING`: the post after a no-clan reply,
   * D:L187799, and the lobby's after a Success).
   */
  myClans(player: LobbyPlayer): MyClansReply {
    const me = this.store.account(player.accountId);
    const c = me?.clanId != null ? this.standing(me.clanId) : null;
    this.postRecordClan(player.accountId, 'my-clans');
    if (!c) {
      return {
        status: CLAN_STATUS.NoResult, clanId: 0, applicationId: 0, clanName: '', leaderAccountId: 0, leaderAccountName: '', stats: ZERO_STATS,
        clanStatus: 0, endOfList: true,
      };
    }
    return {
      status: CLAN_STATUS.Success, clanId: c.id, applicationId: CLAN_APPLICATION_ID, clanName: c.name, leaderAccountId: c.leaderId,
      leaderAccountName: this.leaderName(c), stats: this.statsOf(c), clanStatus: CLAN_STATE.ClanActive, endOfList: true,
    };
  }

  /** UpdateClanStats (`MLS.cs:1891-1929`): the 256 bytes as sent; an unknown clan ClanNotFound; the leader only (CLAN_STATS_POSTER_PLACEHOLDER). */
  updateStats(player: LobbyPlayer, req: UpdateClanStatsRequest): StatusReply {
    const c = this.standing(req.clanId);
    if (!c) return { status: CLAN_STATUS.ClanNotFound };
    if (c.leaderId !== player.accountId) return { status: NOT_CLAN_LEADER_STATUS_PLACEHOLDER };
    this.store.setClanStats(c.id, new Uint8Array(Buffer.from(req.stats, 'hex')));
    this.postRecordClan(player.accountId, 'tag');                               // LATER 55: the leader's own tag post
    return { status: CLAN_STATUS.Success };
  }

  /**
   * GetClanMemberList_ExtraInfo (`MLS.cs:1674-1730`): one row per member, the last ending the list; none, one ClanNotFound
   * row. Each row's LadderStat the member's stored rating, its position his place on the players' board (off it
   * `ROSTER_UNRANKED_POSITION_READING`), its total the board's length (CLAN-ROSTER-LADDER, above). The console asks stat 0
   * in sort order 1 only (D:L186573-186576) and sorts the rows itself (`FUN_002e9b40`); the answer is the same for any.
   */
  roster(player: LobbyPlayer, req: RosterRequest): RosterEntry[] {
    const c = this.standing(req.clanId);
    if (!c) {
      return [{
        status: CLAN_STATUS.ClanNotFound, accountId: 0, accountName: '', stats: ZERO_STATS,
        onlineState: { connectStatus: 0, lobbyWorldId: 0, gameWorldId: 0, lobbyName: '', gameName: '' }, ladderStat: 0, ladderPosition: 0,
        totalRankings: 0, endOfList: true,
      }];
    }
    const board = this.opts.ladder?.board() ?? [];
    const places = new Map(board.map((e) => [e.accountId, e.position]));
    return c.memberIds.map((id, i) => ({
      status: CLAN_STATUS.Success, accountId: id, accountName: this.store.account(id)?.name ?? '',
      stats: Buffer.from(this.store.accountStats(id)).toString('hex'), onlineState: this.onlineStateFor(player, id),
      ladderStat: readAccountStats(this.store, id).rating, ladderPosition: places.get(id) ?? ROSTER_UNRANKED_POSITION_READING, totalRankings: board.length,
      endOfList: i === c.memberIds.length - 1,
    }));
  }

  /**
   * A member's row state as `player` is told it (ROSTER_ONLINE_STATE_READING): the presence hook's, else offline; its place
   * blanked when `sees` says the asker may not see where the member is (ROSTER_PLACE_WITHHELD_READING).
   */
  private onlineStateFor(player: LobbyPlayer, id: number): OnlineState {
    const state = this.opts.presence?.(id) ?? { ...OFFLINE };
    if (!this.opts.sees || this.opts.sees(player.accountId, id)) return state;
    return { ...OFFLINE, connectStatus: state.connectStatus };
  }

  // --- SVC-09: membership ---

  /** The caller's standing clan, or null. */
  private mine(player: LobbyPlayer): ClanRecord | null {
    const me = this.store.account(player.accountId);
    return me?.clanId != null ? this.standing(me.clanId) : null;
  }

  /**
   * InvitePlayerToClan (`MLS.cs:1930-1967`; `DbController.cs:1714-1771`): the caller's clan (none: MediusFail by the catch,
   * `:1940-1942` -> `:4086-4095` -- `NO_SUCH_CLAN_STATUS_PLACEHOLDER`); its leader only (Fail, `:1728-1729` -- `NOT_CLAN_LEADER_STATUS_PLACEHOLDER`);
   * the target an account (Fail, `:1732-1734`) with no undecided invitation from the clan (Fail, `:1736-1738`); the text
   * the field's, 1 to 199 bytes (Fail) -- an empty text is refused where Horizon stores one, the store's width rule for an
   * invitation (`fitsField`); the console always sends "Clan %s invites you to join." (D:L187074), so no console request
   * meets it (research 262 §4.3); the seats under `CLAN_CAP_PLACEHOLDER` (MaxExceeded, the console's MP_CLAN_FULL). The target's
   * own clan is not checked, as Horizon checks none: its accept is (`IN_A_CLAN_ACCEPT_STATUS_PLACEHOLDER`). Last, how many
   * went out in a while (`CLAN_INVITE_RATE_ADAPTATION`), the reply naming which count refused.
   */
  invite(player: LobbyPlayer, req: InviteRequest): InviteReply {
    const c = this.mine(player);
    if (!c) return { status: NO_SUCH_CLAN_STATUS_PLACEHOLDER };
    if (c.leaderId !== player.accountId) return { status: NOT_CLAN_LEADER_STATUS_PLACEHOLDER };
    if (!fitsField(req.message, WIDTHS.clanMessage)) return { status: CLAN_STATUS.Fail };
    if (!this.store.account(req.playerAccountId)) return { status: CLAN_STATUS.Fail };
    const undecided = c.invitations.filter((i) => i.status === 0);
    if (undecided.some((i) => i.targetId === req.playerAccountId)) return { status: CLAN_STATUS.Fail };
    if (c.memberIds.length + undecided.length >= CLAN_CAP_PLACEHOLDER) return { status: CLAN_MEMBERSHIP_STATUS.MaxExceeded };
    const { all, same, status } = CLAN_INVITE_RATE_ADAPTATION;
    const by = [`leader ${player.accountId}`, `clan ${c.id}`], to = by.map((k) => `${k} to ${req.playerAccountId}`);
    if (by.some((k) => this.invited.all.full(k, all.invitations))) return { status, limit: 'week' };
    if (to.some((k) => this.invited.same.full(k, same.invitations))) return { status, limit: 'player' };
    this.store.addClanInvitation(c.id, req.playerAccountId, req.message);
    this.invited.all.add(...by);
    this.invited.same.add(...to);
    this.opts.invitationsChanged?.(req.playerAccountId);                        // CLAN_INVITE_LIVE_ADAPTATION
    return { status: CLAN_STATUS.Success };
  }

  /** CheckMyClanInvitations (`MLS.cs:1521-1568`): the caller's undecided invitations (`clanInvitations.ts`). */
  myInvitations(player: LobbyPlayer, q: ClanInvitationsQuery): ClanInvitationReply[] {
    return myClanInvitations(this.store, player.accountId, q);
  }

  /**
   * RespondToClanInvitation (`MLS.cs:1969-2002`; `DbController.cs:1822-1887`): the caller's own undecided invitation
   * (else Fail, `:1831-1851`; a disbanded clan's was revoked with it); the answer, its text and its time recorded
   * (`:1854-1856`); an accept joins the clan (`:1858-1863`) -- refused for an account already in a clan
   * (`IN_A_CLAN_ACCEPT_STATUS_PLACEHOLDER`); a decline closes the invitation. The text the field's, else Fail.
   */
  respond(player: LobbyPlayer, req: RespondRequest): StatusReply {
    if (req.message !== '' && !fitsField(req.message, WIDTHS.clanMessage)) return { status: CLAN_STATUS.Fail };
    const mine = this.store.clanInvitationsTo(player.accountId).find((r) => r.invitation.id === req.clanInvitationId);
    if (!mine || mine.invitation.status !== 0 || !this.standing(mine.clanId)) return { status: CLAN_STATUS.Fail };
    if (req.response === 2) {
      this.store.respondToClanInvitation(mine.invitation.id, 2, req.message);
      return { status: CLAN_STATUS.Success };
    }
    const held = this.mine(player);
    if (held) return { status: held.leaderId === player.accountId ? IN_A_CLAN_ACCEPT_STATUS_PLACEHOLDER.leader : IN_A_CLAN_ACCEPT_STATUS_PLACEHOLDER.member };
    this.store.acceptClanInvitation(mine.invitation.id, req.message);
    return { status: CLAN_STATUS.Success };
  }

  /**
   * RevokeClanInvitation (`MLS.cs:2004-2041`; `DbController.cs:1896-1940`): the caller's clan (none: MediusFail by the
   * catch, `:2014-2016` -> `:4086-4095` -- `NO_SUCH_CLAN_STATUS_PLACEHOLDER`); its leader only (Fail, `:1910-1911` --
   * `NOT_CLAN_LEADER_STATUS_PLACEHOLDER`); the undecided invitation to that account set revoked (3, `:1923`), else Fail
   * (`:1913-1920`). Horizon takes the clan's first invitation to the account and fails when that one is decided; ours takes
   * the undecided one, so a second invitation after a decline can be revoked (`REVOKE_LIVE_INVITATION_READING`; research
   * 262 §4.3).
   */
  revoke(player: LobbyPlayer, req: RevokeRequest): StatusReply {
    const c = this.mine(player);
    if (!c) return { status: NO_SUCH_CLAN_STATUS_PLACEHOLDER };
    if (c.leaderId !== player.accountId) return { status: NOT_CLAN_LEADER_STATUS_PLACEHOLDER };
    const inv = c.invitations.find((i) => i.targetId === req.playerAccountId && i.status === 0);
    if (!inv) return { status: CLAN_STATUS.Fail };
    this.store.respondToClanInvitation(inv.id, 3, '');
    this.opts.invitationsChanged?.(req.playerAccountId);                        // CLAN_INVITE_LIVE_ADAPTATION
    return { status: CLAN_STATUS.Success };
  }

  /**
   * RemovePlayerFromClan (`MLS.cs:1570-1612`; `DbController.cs:1662-1704`): the caller in no clan, NotClanMember
   * (`:1580-1586`, Horizon's own code); the request's clan (none standing: Fail, `:1670-1672` --
   * `NO_SUCH_CLAN_STATUS_PLACEHOLDER`); another's removal by its leader only (Fail, `:1675-1676` --
   * `NOT_CLAN_LEADER_STATUS_PLACEHOLDER`); never the leader (Fail, `:1678-1680` -- `LEADER_LEAVE_STATUS_PLACEHOLDER`); an
   * account that is no member, Success and no change (`:1682-1689`); else the member leaves. An own quit's Success sets
   * the caller's record's clan fields from the clan store (CLAN-RECORD-POST: the post after QuitClan's Success,
   * `FUN_002e8f70` D:L187892; `RECORD_CLAN_FIELDS_READING`); a leader's removal of another posts nothing
   * (`FUN_002e7580` D:L186946-186967), the removed member's record cleared at his own next GetMyClans. A record
   * write the store refuses (StoreError) is logged and the Success answered (`postRecordClan`).
   */
  remove(player: LobbyPlayer, req: RemoveRequest): StatusReply {
    if (this.store.account(player.accountId)?.clanId == null) return { status: CLAN_MEMBERSHIP_STATUS.NotClanMember };
    const c = this.standing(req.clanId);
    if (!c) return { status: NO_SUCH_CLAN_STATUS_PLACEHOLDER };
    if (req.playerAccountId !== player.accountId && c.leaderId !== player.accountId) return { status: NOT_CLAN_LEADER_STATUS_PLACEHOLDER };
    if (c.leaderId === req.playerAccountId) return { status: LEADER_LEAVE_STATUS_PLACEHOLDER };
    if (c.memberIds.includes(req.playerAccountId)) this.store.removeClanMember(c.id, req.playerAccountId);
    if (req.playerAccountId === player.accountId) this.postRecordClan(player.accountId, 'quit');
    return { status: CLAN_STATUS.Success };
  }

  /** QuitClan (`UIQuitClan` -> `FUN_002e8ef0` D:L187861-187867): RemovePlayerFromClan with the caller's own account. */
  quit(player: LobbyPlayer, req: QuitRequest): StatusReply {
    return this.remove(player, { playerAccountId: player.accountId, clanId: req.clanId });
  }

  /**
   * GetClanInvitationsSent (`MLS.cs:1732-1777`): the caller's clan's undecided invitations (`:1748`), paged
   * (`:1749-1750`), the invitee's id and name, the response's text, status and time (`:1753-1758`), the last ending the
   * list (`:1773`); none, one NoResult reply (`:1763-1771`). The caller in no clan: Horizon reads the clan id of none, an
   * exception its catch answers with the request's default, NoResult (`:1742` -> `:4086-4095`) -- ours the same.
   */
  invitationsSent(player: LobbyPlayer, q: ClanInvitationsQuery): SentInvitationReply[] {
    const none = (status: number): SentInvitationReply[] => [{
      status, accountId: 0, accountName: '', responseMessage: '', responseStatus: 0, responseTime: 0, endOfList: true,
    }];
    const c = this.mine(player);
    if (!c) return none(CLAN_STATUS.NoResult);
    const rows = invitationPage(c.invitations.filter((i) => i.status === 0), q.start, q.pageSize).map((i): SentInvitationReply => ({
      status: CLAN_STATUS.Success, accountId: i.targetId, accountName: this.store.account(i.targetId)?.name ?? '', responseMessage: i.responseMessage,
      responseStatus: i.status, responseTime: i.responseTime ?? 0, endOfList: false,
    }));
    if (rows.length === 0) return none(CLAN_STATUS.NoResult);
    rows[rows.length - 1]!.endOfList = true;
    return rows;
  }

  // --- SVC-10: messages ---

  /** The caller's clan's messages in CLAN_MESSAGES_ORDER_PLACEHOLDER's order, paged as Horizon's store pages them. */
  private messagePage(c: ClanRecord, start: number, pageSize: number): { id: number; text: string }[] {
    return invitationPage([...c.messages].sort((a, b) => a.id - b.id), start, pageSize);
  }

  /**
   * The checks a post, an edit and a delete share, in Horizon's order: the caller's clan (none: Horizon's catch answers
   * the request's default MediusFail, `MLS.cs:2190-2191` / `:2244-2245` -> `:4086-4095` --
   * `NO_SUCH_CLAN_STATUS_PLACEHOLDER`), its leader only (Horizon: false -> MediusFail, `DbController.cs:2000-2001`,
   * `:2052-2053` -- `NOT_CLAN_LEADER_STATUS_PLACEHOLDER`). The clan, or the refusal.
   */
  private leaderClan(player: LobbyPlayer): ClanRecord | StatusReply {
    const c = this.mine(player);
    if (!c) return { status: NO_SUCH_CLAN_STATUS_PLACEHOLDER };
    if (c.leaderId !== player.accountId) return { status: NOT_CLAN_LEADER_STATUS_PLACEHOLDER };
    return c;
  }

  /**
   * GetMyClanMessages (`MLS.cs:2083-2129`): the caller's own clan's messages (the session's clan, not the request's id,
   * `:2097`), each Success with the clan id and the text (`:2101-2111`), the last ending the list (`:2124`); none, one
   * NoResult with the clan id (`:2113-2121`). The page the request asks (`MY_CLAN_MESSAGES_PAGE_READING`). An account in
   * no clan: the request's default failure, NoResult (`:2094-2095` -> `:4086-4095`).
   */
  myMessages(player: LobbyPlayer, req: MyClanMessagesRequest): MyClanMessageReply[] {
    const c = this.mine(player);
    if (!c) return [{ status: CLAN_STATUS.NoResult, clanId: 0, message: '', endOfList: true }];
    const rows = this.messagePage(c, req.start, req.pageSize).map((m): MyClanMessageReply => ({
      status: CLAN_STATUS.Success, clanId: c.id, message: m.text, endOfList: false,
    }));
    if (rows.length === 0) return [{ status: CLAN_STATUS.NoResult, clanId: c.id, message: '', endOfList: true }];
    rows[rows.length - 1]!.endOfList = true;
    return rows;
  }

  /**
   * GetAllClanMessages (`MLS.cs:2131-2177`): the caller's clan's messages paged as asked (`:2145`), each Success with its
   * id, its text and ClanMessageRead (`:2151-2158`), the last ending the list (`:2172`); none, one NoResult (`:2162-2170`);
   * an account in no clan, the request's default NoResult (`:2142-2143` -> `:4086-4095`). Any member, as Horizon; only the
   * leader's screen sends it (`UIGetLeaderMessages`, `FUN_0027a0b0` D:L124272-124280).
   */
  allMessages(player: LobbyPlayer, req: AllClanMessagesRequest): ClanMessageReply[] {
    const none: ClanMessageReply[] = [{ status: CLAN_STATUS.NoResult, clanMessageId: 0, message: '', clanMessageStatus: 0, endOfList: true }];
    const c = this.mine(player);
    if (!c) return none;
    const rows = this.messagePage(c, req.start, req.pageSize).map((m): ClanMessageReply => ({
      status: CLAN_STATUS.Success, clanMessageId: m.id, message: m.text, clanMessageStatus: CLAN_MESSAGE_STATE.ClanMessageRead, endOfList: false,
    }));
    if (rows.length === 0) return none;
    rows[rows.length - 1]!.endOfList = true;
    return rows;
  }

  /**
   * SendClanMessage (`MLS.cs:2179-2231`; `DbController.cs:1986-2030`): the leader's (`leaderClan`); the text cut to the
   * field (`clanMessageCut`), an empty one `CLAN_MESSAGE_EMPTY_STATUS_PLACEHOLDER`; a full list
   * `CLAN_MESSAGES_CAP_PLACEHOLDER`; else appended (`:2004-2008`) and Success (`MLS.cs:2212-2219`). No word filter here
   * (Horizon's `PassTextFilter`, `MLS.cs:2197-2205`, is SVC-23's).
   */
  send(player: LobbyPlayer, req: SendClanMessageRequest): StatusReply {
    const c = this.leaderClan(player);
    if ('status' in c) return c;
    const text = clanMessageCut(req.message);
    if (text === '') return { status: CLAN_MESSAGE_EMPTY_STATUS_PLACEHOLDER };
    if (c.messages.length >= CLAN_MESSAGES_CAP_PLACEHOLDER.messages) return { status: CLAN_MESSAGES_CAP_PLACEHOLDER.status };
    this.store.addClanMessage(c.id, text);
    return { status: CLAN_STATUS.Success };
  }

  /**
   * ModifyClanMessage (`MLS.cs:2233-2285`; `DbController.cs:2038-2083`): the leader's (`leaderClan`); the text cut, an
   * empty one `CLAN_MESSAGE_EMPTY_STATUS_PLACEHOLDER`; an id the caller's clan does not hold MediusFail, Horizon's own
   * (`:2056-2058` -> `MLS.cs:2274-2281`; the console raises CLAN_MESSAGE_ID_ERR before sending one); else the text
   * replaced in place (`:2061`) and Success.
   */
  modify(player: LobbyPlayer, req: ModifyClanMessageRequest): StatusReply {
    const c = this.leaderClan(player);
    if ('status' in c) return c;
    const text = clanMessageCut(req.newMessage);
    if (text === '') return { status: CLAN_MESSAGE_EMPTY_STATUS_PLACEHOLDER };
    if (!c.messages.some((m) => m.id === req.clanMessageId)) return { status: CLAN_STATUS.Fail };
    this.store.editClanMessage(c.id, req.clanMessageId, text);
    return { status: CLAN_STATUS.Success };
  }

  /** DeleteClanMessage (no handler in Horizon, V20): `DELETE_CLAN_MESSAGE_PLACEHOLDER` -- the leader's, by id, else MediusFail. */
  deleteMessage(player: LobbyPlayer, req: DeleteClanMessageRequest): StatusReply {
    const c = this.leaderClan(player);
    if ('status' in c) return c;
    if (!c.messages.some((m) => m.id === req.clanMessageId)) return { status: CLAN_STATUS.Fail };
    this.store.deleteClanMessage(c.id, req.clanMessageId);
    return { status: CLAN_STATUS.Success };
  }
}

// --- the endpoint (the lobby's seam: `lobbyHttp.ts`) ---

/**
 * The paths, `POST /clan/<op>` beside SVC-09a's `/clan/invitations` (its own handler), JSON in and out, a bearer ticket:
 *
 * | path | body | answer |
 * |---|---|---|
 * | `/clan/create` | `{ clanName }` | CreateClanReply |
 * | `/clan/disband` | `{ clanId }` | `{ status }` |
 * | `/clan/by-id` | `{ clanId }` | ClanByIdReply |
 * | `/clan/by-name` | `{ clanName }` | ClanByNameReply |
 * | `/clan/transfer-leadership` | `{ newLeaderAccountId, newLeaderAccountName? }` | `{ status }` |
 * | `/clan/my-clans` | `{ start, pageSize }` | MyClansReply |
 * | `/clan/update-stats` | `{ clanId, stats }` (512 hex digits) | `{ status }` |
 * | `/clan/roster` | `{ clanId, ladderStatIndex, sortOrder }` | `{ entries: RosterEntry[] }` |
 */
export const CLAN_PATHS = [
  '/clan/create', '/clan/disband', '/clan/by-id', '/clan/by-name', '/clan/transfer-leadership', '/clan/my-clans', '/clan/update-stats', '/clan/roster',
] as const;

/**
 * SVC-09's paths on the same handler (CheckMyClanInvitations stays SVC-09a's `/clan/invitations`, `clanInvitations.ts`):
 *
 * | path | body | answer |
 * |---|---|---|
 * | `/clan/invite` | `{ playerAccountId, message }` | `{ status }` |
 * | `/clan/respond` | `{ clanInvitationId, response: 1 \| 2, message }` | `{ status }` |
 * | `/clan/revoke` | `{ playerAccountId }` | `{ status }` |
 * | `/clan/remove` | `{ playerAccountId, clanId }` (the caller's own id: QuitClan) | `{ status }` |
 * | `/clan/invitations-sent` | `{ start, pageSize }` | `{ replies: SentInvitationReply[] }` |
 */
export const CLAN_MEMBERSHIP_PATHS = ['/clan/invite', '/clan/respond', '/clan/revoke', '/clan/remove', '/clan/invitations-sent'] as const;

/**
 * SVC-10's paths on the same handler:
 *
 * | path | body | answer |
 * |---|---|---|
 * | `/clan/messages` | `{ clanId, start, pageSize }` (GetMyClanMessages) | `{ replies: MyClanMessageReply[] }` |
 * | `/clan/send-message` | `{ message }` | `{ status }` |
 * | `/clan/modify-message` | `{ clanMessageId, newMessage }` | `{ status }` |
 * | `/clan/delete-message` | `{ clanMessageId }` | `{ status }` |
 * | `/clan/all-messages` | `{ start, pageSize }` (GetAllClanMessages) | `{ replies: ClanMessageReply[] }` |
 */
export const CLAN_MESSAGE_PATHS = ['/clan/messages', '/clan/send-message', '/clan/modify-message', '/clan/delete-message', '/clan/all-messages'] as const;
const ALL_PATHS: readonly string[] = [...CLAN_PATHS, ...CLAN_MEMBERSHIP_PATHS, ...CLAN_MESSAGE_PATHS];

export interface ClanHttpOptions {
  /** The page origins allowed to call the endpoint, as the lobby's. */
  allowedOrigins: readonly string[];
  log: (entry: Record<string, unknown>) => void;
  trustProxy?: boolean;
  /** The caller from its server-side session (`bearerIdentify`; the lobby's contract, `lobbyHttp.ts`): null 401, a throw 500. */
  identify: (req: IncomingMessage) => LobbyPlayer | null;
}

type Body = Record<string, unknown>;
const isInt = (v: unknown): v is number => Number.isSafeInteger(v);
const ints = (body: Body, ...keys: string[]): boolean => keys.every((k) => isInt(body[k]));

/** The operation of a path for the identified caller; null: a malformed body. */
function answer(clans: ClanService, op: string, who: LobbyPlayer, body: Body): unknown {
  switch (op) {
    case 'create':
      return typeof body['clanName'] === 'string' ? clans.create(who, { clanName: body['clanName'] }) : null;
    case 'disband':
      return ints(body, 'clanId') ? clans.disband(who, { clanId: body['clanId'] as number }) : null;
    case 'by-id':
      return ints(body, 'clanId') ? clans.byId(who, { clanId: body['clanId'] as number }) : null;
    case 'by-name':
      return typeof body['clanName'] === 'string' ? clans.byName(who, { clanName: body['clanName'] }) : null;
    case 'transfer-leadership': {
      const name = body['newLeaderAccountName'];
      if (!ints(body, 'newLeaderAccountId') || (name !== undefined && typeof name !== 'string')) return null;
      return clans.transferLeadership(who, { newLeaderAccountId: body['newLeaderAccountId'] as number });
    }
    case 'my-clans':
      return ints(body, 'start', 'pageSize') ? clans.myClans(who) : null;
    case 'update-stats':
      return ints(body, 'clanId') && typeof body['stats'] === 'string' && STATS_HEX.test(body['stats'])
        ? clans.updateStats(who, { clanId: body['clanId'] as number, stats: body['stats'] }) : null;
    case 'roster':
      return ints(body, 'clanId', 'ladderStatIndex', 'sortOrder')
        ? { entries: clans.roster(who, { clanId: body['clanId'] as number, ladderStatIndex: body['ladderStatIndex'] as number, sortOrder: body['sortOrder'] as number }) }
        : null;
    case 'invite':
      return ints(body, 'playerAccountId') && typeof body['message'] === 'string'
        ? clans.invite(who, { playerAccountId: body['playerAccountId'] as number, message: body['message'] }) : null;
    case 'respond': {
      const response = body['response'];
      if (!ints(body, 'clanInvitationId') || (response !== 1 && response !== 2) || typeof body['message'] !== 'string') return null;
      return clans.respond(who, { clanInvitationId: body['clanInvitationId'] as number, response, message: body['message'] });
    }
    case 'revoke':
      return ints(body, 'playerAccountId') ? clans.revoke(who, { playerAccountId: body['playerAccountId'] as number }) : null;
    case 'remove':
      return ints(body, 'playerAccountId', 'clanId')
        ? clans.remove(who, { playerAccountId: body['playerAccountId'] as number, clanId: body['clanId'] as number }) : null;
    case 'invitations-sent':
      return ints(body, 'start', 'pageSize')
        ? { replies: clans.invitationsSent(who, { start: body['start'] as number, pageSize: body['pageSize'] as number }) } : null;
    case 'messages':
      return ints(body, 'clanId', 'start', 'pageSize')
        ? { replies: clans.myMessages(who, { clanId: body['clanId'] as number, start: body['start'] as number, pageSize: body['pageSize'] as number }) }
        : null;
    case 'all-messages':
      return ints(body, 'start', 'pageSize')
        ? { replies: clans.allMessages(who, { start: body['start'] as number, pageSize: body['pageSize'] as number }) } : null;
    case 'send-message':
      return typeof body['message'] === 'string' ? clans.send(who, { message: body['message'] }) : null;
    case 'modify-message':
      return ints(body, 'clanMessageId') && typeof body['newMessage'] === 'string'
        ? clans.modify(who, { clanMessageId: body['clanMessageId'] as number, newMessage: body['newMessage'] }) : null;
    case 'delete-message':
      return ints(body, 'clanMessageId') ? clans.deleteMessage(who, { clanMessageId: body['clanMessageId'] as number }) : null;
    default:
      return null;
  }
}

/** The handler a `MatchServer`'s `http` list takes (as `lobbyHandler`): true when the path is its own. */
export function clanHandler(clans: ClanService, opts: ClanHttpOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const allowed = new Set(opts.allowedOrigins);
  return (req, res) => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (!ALL_PATHS.includes(path)) return false;
    const op = path.slice('/clan/'.length);
    const origin = req.headers.origin;
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, opts.trustProxy ?? false);
    const line = (http: number): void => { opts.log({ level: 'info', msg: 'clan', op, http, address }); };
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
    const failed = (e: unknown): void => {
      if (!res.headersSent) reply(500);
      opts.log({ level: 'error', msg: 'clan', op, error: e instanceof Error ? e.name : 'unknown' });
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
    let who: LobbyPlayer | null;
    try {
      who = opts.identify(req);
    } catch (e: unknown) {
      req.resume();
      failed(e);
      return true;
    }
    if (!who) { req.resume(); reply(401); return true; }
    const caller = who;
    void readBody(req).then((raw) => {
      const body = raw === null ? null : parseJson(raw);
      const out = body ? answer(clans, op, caller, body) : null;
      if (out === null) { reply(400); return; }
      reply(200, out);
    }).catch(failed);
    return true;
  };
}
