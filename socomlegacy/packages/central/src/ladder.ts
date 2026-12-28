/**
 * SVC-13 (web sprint 10, wave 3; W10.R2, W10.R3; research 261 §9, research 155 §2.2-§2.3): the player ladder -- the
 * medal of merit and the restriction tier as the client computes them, the board from the stored records, and the three
 * answers the client asks of the server: its position and the total (Lobby 0xf1 `LadderPosition_ExtraInfo`), a total
 * (0xd8 `GetTotalRankings`), and a page of the list (0xef `LadderList_ExtraInfo0`). Rank, medal and gate are the page's
 * own computation from position and total (R155.8); the server answers position, total and rows only.
 *
 * Sources: the retail decompilation `socom2_game.elf.decomp.c` (`D:L<n>`, `FUN_<addr>`), cited, never pasted; the ELF's
 * instructions by address where the decompiled text leaves a width open; our Horizon at the `ref/desktop` pin
 * (`desktop@be557831 Server.Medius/Medius/MLS.cs:<n>`), evidence of the message shapes, not of Sony's server.
 *
 * - **The rating** is the stored record's +0x04 (SVC-12c's store; SVC-13a's arithmetic moves it, SVC-07 applies it):
 *   the ladder's stat 0, which the client posts as the first int of `UpdateLadderStats` (0xce) from the same field
 *   (`FUN_002faa80` D:L198436-198440). The store's `ladder` (the last 0xce post) has no writer on our server -- no page
 *   posts a rating (OT.R18) -- so the board reads the record, not that field.
 * - **The order** is the rating descending (the client asks stat 0 in sort order 1, `MediusSortOrder` descending,
 *   D:L188985-188987, D:L189205-189206), ties by `LADDER_TIE_ORDER_OWNER`; a position is an index from 1, the total
 *   the board's length (research 155 §4.4: an order in memory, never stored -- kept against the store's revision and rebuilt when stale, SVC-07).
 *
 * CLAN-BOARD-SERVER (web sprint 19; research 310 §3-§6 item 2; the owner's W19.R7 on H219-H221): the clans' board beside
 * it and its three answers -- 0xd8's clan total (type 1, "ClanTotal"), the clan position (Lobby 0xd4
 * `ClanLadderPosition`) and the clan list (0xd2 `ClanLadderList`, tagged "ClanLadderList" or "ClanLadderLeaders"). The
 * rows carry no value (R310.5): the clan medal is the page's own computation from position and total (`FUN_002ead80`,
 * ONL-30). Reading, pending review; the three rules the client does not carry are the owner's (W19.R7).
 */
import type { OnlineState } from './clans';
import { CLAN_STATUS, PLAYER_STATUS } from './clanStatus';
import { LOBBY_STATUS, PAGE_SIZE_MAX_READING, RANK_TIER_UNRANKED_READING, type RoomService } from './lobby';
import type { ServiceStore } from './serviceStore';
import { decodeAccountStats, encodeAccountStats } from './stats/accountStatsCodec';
import { serveAccountStats } from './stats/accountStatsStore';
import type { AccountStatsRecord } from '../../match/src/stats/accountStats';

// ---- the client's two functions (V8) ----

/** The per-mille rank `p = position x 1000 / (total - 10)`: the product in 32 bits, a signed division truncated (ELF 0x2eae50-0x2eae70). */
function perMille(position: number, total: number): number {
  return Math.trunc(Math.imul(position, 1000) / ((total - 10) | 0));
}

/**
 * The medal of merit 0-5 (`LadderMedalOfMerit`; `FUN_002eaee0` D:L188934-188970, V8): 0 while the total is 0 or below;
 * 5 for any position while the total is 1 to 11 (D:L188946-188948); from 12, 5 for a position under 11 (D:L188953),
 * else by `p` -- under 51 4, under 301 3, under 851 2, else 1 (D:L188956-188966). The index is the medal column's
 * texture: null, `Medal_Blue` (ENSIGN) .. `Medal_Black` (ADMIRAL) (R155.9). The original's `-1` position (its own
 * cached one, D:L188943-188944) is the caller's here: the position is always given. LATER 1782 (r0004; reading, pending
 * review; atlas-s2d's L359): from 12, r0004 scores a position of 0 -- an unranked member -- ENSIGN (1) before the
 * top-ten rung (r4 0x00307e80, D4:L209615-209617), where r0001 gives it 5 (it is under 11).
 */
export function medalOf(position: number, total: number): number {
  if (total < 12) return total > 0 ? 5 : 0;
  if (position === 0) return 1;                                  // LATER 1782: r0004's unranked member, ENSIGN
  const p = perMille(position, total);
  if (position < 11) return 5;
  return p < 51 ? 4 : p < 301 ? 3 : p < 851 ? 2 : 1;
}

/**
 * SA-7a (the server split; the seat's ruling 2): the published medal's rule (`oop9`, `FUN_002c5360` D:L166202-166205)
 * lives in `packages/match/src/medal.ts`, the one source the match process and this service read; re-exported here
 * unchanged.
 */
export { OOP9_MEDAL, OOP9_MEDAL_NAME, OOP9_MEDAL_NAME_READING, publishedMedal } from '../../match/src/medal';

/**
 * The restriction tier 0-4 (`LadderRankRestriction`; `FUN_002eae20` D:L188898-188931, V8): the medal's rule without the
 * top-ten rung -- 0 while the total is 0 or below, 4 while it is 1 to 11 (D:L188910-188912), else by `p` (D:L188916-188927).
 * SVC-14 judges a restricted game's join by it from the stored position (W10.R3).
 */
export function tierOf(position: number, total: number): number {
  if (total < 12) return total > 0 ? 4 : 0;
  const p = perMille(position, total);
  return p < 51 ? 4 : p < 301 ? 3 : p < 851 ? 2 : 1;
}

// ---- OT.R33's rule and the named stand-ins ----

/**
 * OT.R33 (the owner, 2026-10-04; W10.R2): "All games count that are > 4 people when the match started" -- first read
 * literally as five or more (H-next a asked whether he meant four). The owner ruled FOUR humans on 2026-11-21 (OWNER-
 * DECISIONS B4, Discord Q-07), amending OT.R33's and OT.R85's count. An owner's rule, not the original's (which has no
 * minimum: it counts every online game with respawn off, research 155 §6 call 3); not retroactive -- no old match is
 * re-counted. It is the result's gate, applied where a round's or a match's result is
 * applied to the ladder (SVC-07, SVC-12d) -- the board itself holds every ranked account whatever its size.
 */
export { LADDER_MIN_PLAYERS_AT_START } from './ladderMinimum';
import { LADDER_MIN_PLAYERS_AT_START, ladderMinimumAt } from './ladderMinimum';

/**
 * Today's minimum alone (`LADDER_MIN_PLAYERS_AT_START`), with no match start: NOT for a stored or settled match, whose
 * minimum depends on when it started (`countsForLadderAt`; not retroactive). No caller in `src` decides by it.
 */
export function countsForLadder(playersAtStart: number): boolean {
  return playersAtStart >= LADDER_MIN_PLAYERS_AT_START;
}

/**
 * Whether a STORED match's rows count, read at query time (`ladderMinimum.ts`: four from the store's recorded cutoff
 * `fourFromMs` -- `ServiceStore.ladderFourFromMs`, the first start of the release carrying it, OWNER-QUEUE 25 -- five
 * before; not retroactive). Every path reads it: the settle (`stats/results.ts` `excludedBy`), the match reason
 * (`stats/matchRecords.ts` `matchReasonOf`), the boards' respawn scan; the respawn-kills SQL binds the same cutoff and
 * constants (`serviceStore.ts`).
 */
export function countsForLadderAt(playersAtStart: number, startedAtMs: number, fourFromMs: number): boolean {
  return playersAtStart >= ladderMinimumAt(startedAtMs, fourFromMs);
}

/**
 * LADDER_TIE_ORDER_OWNER (research 261 §9.4): the order of equal ratings -- the lower account id first. The owner's rule:
 * OT.R33 settles research 155 §6 call 5 on the note's recommendation, "(b), the lower id first"
 * (`plans/2026-10-02-online-path-target.md`, OT.R33). Sony's server's order is unobservable (the client draws what it is
 * sent, by position, `FUN_002ec260`); it is also the order of Horizon's database middleware (research 155 §1.4).
 */
export const LADDER_TIE_ORDER_OWNER = 'account id ascending' as const;

/**
 * LADDER_ENTRY_OWNER (research 261 §9.3; research 264 §3; SVC-23a): who is on the board -- the owner's rule (OT.R33,
 * research 155 §6 call 5 (b)): an account is on the ladder **from its first counted round**, not from its registration at
 * 1000, which would make the first ten to register the first Admirals. Built exactly since SVC-23a: the account's one-way
 * rated-once flag (`AccountRecord.ratedOnce`), which only the results queue's change sets, when the calculator rates the
 * seat above 0 -- a round that counted (W22.R3's limits passed), the seat on a side and not a ghost (D:L76717; only such a
 * result is written, D:L75801). A ghost of every round it sat, a seat with a fold only, and a never-played account whose
 * description OPT-15 wrote (an `'E'` record, research 264 §2.7's finding) are off the board and out of the total. Named
 * a placeholder ("a written record") until SVC-23a. (The client's own behaviour, unlike the rule, ranks every
 * account from its first login at 1000: the login's own-stats read of a record that is not `'E'` posts it, `FUN_002faa80`
 * from D:L198403-198405.)
 */
export const LADDER_ENTRY_OWNER = 'from the first counted round' as const;

/** Whether an account is on the board (`LADDER_ENTRY_OWNER`): rated once as a non-ghost. */
export function onLadder(account: { ratedOnce: boolean }): boolean {
  return account.ratedOnce === true;
}

/**
 * OPS-A2: how long the board keeps the store's banned accounts before it reads them again, in ms. Each read is a
 * transaction on a connection of its own (the edition's, `EntryRules.offLadder`), and the board is asked
 * at every join's rank gate, every seat's told pair and every ladder page, on the rooms' thread -- so it reads at most this
 * often. `markStale` (a ban or a lift by the operator's surface in this process) makes the next ask read again; a ban
 * written by another process, and a timed ban's end, reach the board within this long. A server policy with no original
 * (an adaptation, product track).
 */
export const LADDER_BANS_READ_EVERY_MS_ADAPTATION = 5_000;

// ---- the clans' board (CLAN-BOARD-SERVER; research 310 §4-§6; W19.R7) ----

/**
 * The rows the console's clan rating sums (`FUN_002e6af0`: the count 8 at D:L186626, the sum gated by `7 < count` at
 * D:L186634; the same in the ladder post `FUN_002e7f50` D:L187302).
 */
export const CLAN_LADDER_MEAN_ROWS = 8;

/**
 * The console's clan rating (`DAT_0044f770`; `FUN_002e6af0` D:L186623-186690, research 310 §2.3, R310.4): 0 at entry
 * (D:L186623); the roster sorted largest LadderStat first (`FUN_002e9b40`, D:L186627; research 272 §4); with
 * eight rows or more the first eight's LadderStat summed into a 32-bit int (D:L186682), a negative sum biased by 7
 * (D:L186687-186689) and shifted right 3 (D:L186690) -- a division by 8 toward zero; under eight rows 0. The page's own
 * copy is `clanRosterRating` (`packages/ui`, `manageRosterCommands.ts`).
 */
export function clanLadderValue(ratings: readonly number[]): number {
  if (ratings.length < CLAN_LADDER_MEAN_ROWS) return 0;
  let sum = 0;
  for (const r of [...ratings].sort((a, b) => b - a).slice(0, CLAN_LADDER_MEAN_ROWS)) sum = (sum + r) | 0;
  if (sum < 0) sum = (sum + 7) | 0;
  return sum >> 3;
}

/**
 * CLAN_LADDER_VALUE_SOURCE_OWNER (research 310 §4 item 1, §5; H219, the plan's W19.R7): where a clan's ladder value comes
 * from -- the owner's value ("approved", 2026-10-14). The original's console posts the eight-best mean only at a create
 * and at the leader's tag set (`FUN_002e7f50` D:L187285-187328, from D:L187217 and D:L187250) and nothing after a game
 * (R310.1), so whether Sony's server ranked that stale post or computed its own is not in the client. Ruled: the server
 * computes each clan's value at each ask as `clanLadderValue` of its members' stored ratings -- the roster's LadderStat
 * (`readAccountStats` +0x04, on the players' board or off it, as `ClanService.roster` serves it), so the board's value is
 * the ClanRating the roster page draws; a page's type-1 post is not taken (the store's `setLadder` type 1 keeps no
 * writer). Named a placeholder in research 310 §5 (note only) until CLAN-BOARD-SERVER.
 */
export const CLAN_LADDER_VALUE_SOURCE_OWNER = 'computed by the server at each ask from the members\' stored ratings: the eight best\'s mean' as const;

/**
 * CLAN_LADDER_ALL_CLANS_OWNER (H220, answered 2026-11-10; research 310 §5, research 311 §6, §10): **the owner's value**,
 * a server choice where the original server's rule is unread (as H219's and H221's): every standing clan is on the board
 * and in `TotalClans`; one of eight members or more at the console's eight-best mean (`clanLadderValue`), one under eight
 * at the mean of the members it has (`clanBoardValue`). The owner's answer: "Clans under 8 members appear, ranked at the mean of the members they have. The page fills at once; labelled as a
 * server choice, since the original's rule is unread." It replaces H220's conditional default of 2026-10-14
 * (an under-eight clan off the board, a placeholder), whose empty board left CLAN RANKING blank on a server with no
 * clan of eight (a player's report, 2026-11-10). The console's own rating of an under-eight clan stays 0 (its roster's
 * ClanRating, D:L186634); the ranking's rows carry no value (research 310 R310.5), so no page shows the difference. A
 * read or a transcript of the original server's clan ladder with a clan under eight would show which rule Sony's had.
 */
export const CLAN_LADDER_ALL_CLANS_OWNER = 'every clan on the board: eight or more at the eight-best mean, under eight at the mean of its members' as const;

/**
 * The board's value of a clan (`CLAN_LADDER_ALL_CLANS_OWNER`): eight members or more, the console's `clanLadderValue`;
 * under eight, the 32-bit sum of the members' ratings divided by their count toward zero (the console's own division
 * rounds toward zero, D:L186687-186690); none, 0.
 */
export function clanBoardValue(ratings: readonly number[]): number {
  if (ratings.length >= CLAN_LADDER_MEAN_ROWS) return clanLadderValue(ratings);
  if (ratings.length === 0) return 0;
  let sum = 0;
  for (const r of ratings) sum = (sum + r) | 0;
  return Math.trunc(sum / ratings.length);
}

/**
 * CLAN_LADDER_TIE_ORDER_OWNER (research 310 §4 item 3, §5; H221, W19.R7): the order of equal clan values -- the lower clan
 * id first, the owner's value ("default is fine", 2026-10-14), the players' `LADDER_TIE_ORDER_OWNER` applied to clans.
 * The client draws what it is sent, one row a position (`FUN_002ebcf0`); Sony's order is unobservable. Named
 * a placeholder in research 310 §5 (note only) until CLAN-BOARD-SERVER.
 */
export const CLAN_LADDER_TIE_ORDER_OWNER = 'clan id ascending' as const;

/**
 * The tags the console writes into the clans' requests' MessageID (+0, 0x15 bytes, `FUN_0064f3d8`) and reads back from
 * the reply's: "ClanLadderList" (S:0x3f4578, `FUN_002ea5c0` D:L188621) and "ClanLadderLeaders" (S:0x3f4590, `FUN_002ea6b0`
 * D:L188650) by which `FUN_002ea730` (D:L188676-188686) files the rows; "GetSurrounding" (S:0x3f45f8), the position
 * request's optional tag (`FUN_002eab80` D:L188811-188813), on which the reply opens the list around the position
 * (`FUN_002eac70` D:L188853-188860).
 */
export const CLAN_LADDER_TAGS = { list: 'ClanLadderList', leaders: 'ClanLadderLeaders', surrounding: 'GetSurrounding' } as const;

/**
 * The clans' two pairs (Lobby ids, `desktop@be557831 RT.Common/Types.cs:784-787`) and the request lengths the console
 * posts: 0xd4 by `FUN_00646838` (0x24 bytes, D:L559281), 0xd2 by `FUN_006467a8` (0x28 bytes, D:L559259). The clan total
 * is `LADDER_PAIRS`' 0xd8 with type 1.
 */
export const CLAN_LADDER_PAIRS = [
  { op: 'clan position', request: 'Lobby 0xd4', length: 0x24, reply: 'Lobby 0xd5' },
  { op: 'clan list', request: 'Lobby 0xd2', length: 0x28, reply: 'Lobby 0xd3' },
] as const;

/**
 * LADDER_ONLINE_STATE_READING (research 261 §9): a row's online state (+0x144, `MediusPlayerOnlineState`, copied whole
 * by `FUN_002ebfe0` D:L189620-189645): the presence hook's -- in createServices the room service's seat (`roomPresence`):
 * in a game InGameWorld, in a room InChatWorld, with the world ids and names -- else the empty state our Horizon's ladder
 * list sends in every row (`MediusPlayerOnlineState` unfilled, `desktop@be557831 MLS.cs:1120-1123`: Disconnected, world
 * ids 0, names empty). A logged-in player in no room is the menus' lobby (`roomPresence`'s `loggedIn`, CLAN-DOT:
 * `MAIN_MENU_PRESENCE_PLACEHOLDER`, `MAIN_MENU_LOBBY_NAME_PLACEHOLDER`, `MAIN_MENU_LOBBY_WORLD_ID_PLACEHOLDER`; research 272
 * §12); a player logged off, the empty state. Shown under PROFILE-PRIVACY (`sees`). [reading]
 */
export const LADDER_ONLINE_STATE_READING = 'the room service\'s seat; logged in in no room the menus\' lobby; logged off Disconnected' as const;

/** `MediusLadderType` (desktop@be557831 `RT.Common/Types.cs:149-153`): the player ladder and the clan ladder. */
export const LADDER_TYPE = { Player: 0, Clan: 1 } as const;
/** The stat the client asks (`LadderStatIndex` 0, the rating) and the order (`MediusSortOrder` 1, descending). */
const STAT_RATING = 0;
const SORT_DESCENDING = 1;

/** The three pairs (Lobby ids, `RT.Common/Types.cs:790-816` at the pin) and the request lengths the console posts (D:L562059, D:L561949, D:L562037). */
export const LADDER_PAIRS = [
  { op: 'position', request: 'Lobby 0xf1', length: 0x24, reply: 'Lobby 0xf2' },
  { op: 'total', request: 'Lobby 0xd8', length: 0x1c, reply: 'Lobby 0xd9' },
  { op: 'list', request: 'Lobby 0xef', length: 0x28, reply: 'Lobby 0xf0' },
] as const;

// ---- the board ----

export interface LadderCandidate { accountId: number; name: string; rating: number }
export interface RankedEntry extends LadderCandidate { position: number }

/** The board: the banned out, the rest by rating descending, ties by `LADDER_TIE_ORDER_OWNER`; positions from 1. */
export function rankLadder(entries: readonly LadderCandidate[], banned: (accountId: number) => boolean = () => false): RankedEntry[] {
  return entries
    .filter((e) => !banned(e.accountId))
    .sort((a, b) => b.rating - a.rating || a.accountId - b.accountId)
    .map((e, i) => ({ ...e, position: i + 1 }));
}

/**
 * What the ladder needs of the store: every account's id, name, stats blob and rated-once flag (SVC-23a); and, when the
 * store has one, its revision (`ServiceStore.revision`), against which the order is kept (SVC-07).
 */
export type LadderStore = Pick<ServiceStore, 'accountsStats' | 'clansList'> & { readonly revision?: number };

export interface LadderOptions {
  /** PSYNC-2: the accounts off the board and out of its total at `now` (`edition.ts`, `EntryRules.offLadder`); a throw keeps the last set read. */
  offLadder: (now: number) => ReadonlySet<number>;
  /** OT.R33's banned accounts, off the board and out of the total; absent, `offLadder` at `now` (OPS-A2). */
  banned?: (accountId: number) => boolean;
  /** OPS-A2: the clock a timed ban is judged by (the default `banned`'s `now`); absent, the process's clock. */
  now?: () => number;
  /** A ranked account's online state, or null (offline): `LADDER_ONLINE_STATE_READING`. */
  presence?: (accountId: number) => OnlineState | null;
  /**
   * SVC-15a, PROFILE-PRIVACY (W18.R4; research 268 §1.5): whether the asker may see where a ranked account is -- the
   * lookup's `seesWhereabouts`; absent, every reader sees every row's state, as the original's list showed it.
   */
  sees?: (asker: number, target: number) => boolean;
}

export interface LadderPositionRequest { accountId: number; ladderStatIndex: number; sortOrder: number }
export interface LadderPositionReply { status: number; ladderPosition: number; totalRankings: number }
export interface TotalRankingsRequest { ladderType: number }
export interface TotalRankingsReply { status: number; totalRankings: number }
export interface LadderListRequest { ladderStatIndex: number; sortOrder: number; startPosition: number; pageSize: number }
/**
 * A row of the list (`FUN_002ebe50` D:L189547-189607): +0x1c position, +0x20 **the account id**, +0x24 the name, +0x44 the
 * record (hex), +0x144 the online state, +0x1d0 the end. SVC-15 (research 269 §2.4 item 2; the finding against research
 * 155 §2.2, which read +0x20 as the ladder stat): the console keeps +0x20 in the row's +0xa4 (D:L189584), prints `%d` of
 * it in the page's first cell, drawn nowhere (`FUN_002eb900` D:L189390), and its CROSS asks PlayerInfo by that number as
 * an account id (`FUN_002efe50` D:L191699, `strtol`) -- no column draws a rating. Horizon's newer form carries both a
 * LadderStat at +0x20 and an AccountID after it
 * (desktop@be557831:server/horizon-server/RT.Models/Lobby/MediusLadderList_ExtraInfoResponse.cs:19-26), where the
 * console's, its name at +0x24, has room for one.
 */
export interface LadderRow {
  status: number; ladderPosition: number; accountId: number; accountName: string; stats: string; onlineState: OnlineState; endOfList: boolean;
}
export interface BoardEntry extends RankedEntry { record: AccountStatsRecord }

/** A clan on the clans' board: its id, name, value (`CLAN_LADDER_VALUE_SOURCE_OWNER`) and position from 1. */
export interface ClanBoardEntry { clanId: number; name: string; value: number; position: number }
/**
 * `ClanLadderPosition` (Lobby 0xd4, 0x24 bytes; `FUN_002eab80` D:L188810-188817): the optional tag at +0 ("GetSurrounding"
 * or none), the client's clan id `DAT_0044f59c` at +0x18, stat index 0 at +0x1c, sort order 1 at +0x20.
 */
export interface ClanLadderPositionRequest { clanId: number; ladderStatIndex: number; sortOrder: number; tag?: string }
/**
 * Its reply (Lobby 0xd5; `desktop@be557831 RT.Models/Lobby/MediusClanLadderPositionResponse.cs:17-20`): the tag echoed,
 * the position +0x18 and the status +0x20 the console reads (`FUN_002eac70` D:L188840-188852), the total +0x1c between
 * them, which it does not.
 */
export interface ClanLadderPositionReply { tag: string; status: number; ladderPosition: number; totalRankings: number }
/**
 * `ClanLadderList` (Lobby 0xd2, 0x28 bytes): the tag at +0, stat index 0 at +0x18, sort order 1 at +0x1c, the start at
 * +0x20 and the page size at +0x24 -- "ClanLadderList" from a start, `7 << 1` rows (`FUN_002ea5c0` D:L188620-188629),
 * "ClanLadderLeaders" from 1, the count given, 10 from CLAN RANKING (`FUN_002ea6b0` D:L188649-188655).
 */
export interface ClanLadderListRequest extends LadderListRequest { tag: string }
/**
 * A row of its reply (Lobby 0xd3; `FUN_002ea730` D:L188671-188686, `FUN_002ebcf0`; research 310 §3.2): the tag echoed,
 * the clan id +0x18, the clan name +0x1c (32 bytes), the position +0x3c, a status +0x40, the end of the list +0x44 --
 * no value and no stats (R310.5; `desktop@be557831 RT.Models/Lobby/MediusClanLadderListResponse.cs:18-24`).
 */
export interface ClanLadderRow { tag: string; status: number; clanId: number; clanName: string; ladderPosition: number; endOfList: boolean }

/** A clan position request the console could send: stat 0 in order 1, a clan id, the tag "GetSurrounding" or none. */
export function clanPositionRequestValid(req: ClanLadderPositionRequest): boolean {
  return asksTheRating(req) && Number.isSafeInteger(req.clanId) && (req.tag === undefined || req.tag === '' || req.tag === CLAN_LADDER_TAGS.surrounding);
}

/** A clan list request the console could send: a list request's bounds (`listRequestValid`), tagged "ClanLadderList" or "ClanLadderLeaders". */
export function clanListRequestValid(req: ClanLadderListRequest): boolean {
  return listRequestValid(req) && (req.tag === CLAN_LADDER_TAGS.list || req.tag === CLAN_LADDER_TAGS.leaders);
}

const OFFLINE: OnlineState = { connectStatus: PLAYER_STATUS.Disconnected, lobbyWorldId: 0, gameWorldId: 0, lobbyName: '', gameName: '' };

/** Whether a request names the one ladder the client asks: stat 0 in sort order 1. */
export function asksTheRating(req: { ladderStatIndex: number; sortOrder: number }): boolean {
  return req.ladderStatIndex === STAT_RATING && req.sortOrder === SORT_DESCENDING;
}

/** The largest start a list request may carry: its field is a 32-bit int (`FUN_002eb510` D:L189207). */
export const LADDER_START_MAX = 0x7fffffff;

/** A list request the console could send: the rating's ladder, a start from 1, a page of 1 to `PAGE_SIZE_MAX_READING`. */
export function listRequestValid(req: LadderListRequest): boolean {
  return asksTheRating(req) && req.startPosition >= 1 && req.startPosition <= LADDER_START_MAX && req.pageSize >= 1 && req.pageSize <= PAGE_SIZE_MAX_READING;
}

export class LadderService {
  /**
   * SVC-07 (research 155 §4.4): the order in memory, with the store's revision it was built at; null when stale. OPS-A2:
   * and the banned accounts it left out (`bans`, their ids joined; '' with a `banned` hook) -- a ban, a lift or a timed
   * ban's end moves no revision, so the order is kept only while the same accounts are banned.
   */
  private order: { revision: number; bans: string; board: BoardEntry[] } | null = null;
  /** OPS-A2: the store's banned accounts as last read and when (`LADDER_BANS_READ_EVERY_MS_ADAPTATION`); null: read at the next ask. */
  private bans: { at: number; ids: ReadonlySet<number> } | null = null;
  /** CLAN-BOARD-SERVER: the clans' order, kept as the players' is; null when stale. */
  private clanOrder: { revision: number; board: ClanBoardEntry[] } | null = null;

  constructor(private readonly store: LadderStore, private readonly opts: LadderOptions) {}

  /**
   * SVC-07 (research 155 §4.4: "an array in memory ... rebuilt when a result made it stale"): the order marked stale -- by
   * the results queue after each result it applies, and by any caller whose change the store's revision does not show
   * (a ban's source, SVC-23a/b). The next ask rebuilds it.
   */
  markStale(): void {
    this.order = null;
    this.clanOrder = null;
    this.bans = null;                                                    // OPS-A2: the bans read again at the next ask
  }

  /**
   * OPS-A2: the accounts off the board now (`LadderOptions.offLadder` on the given clock), read again once
   * LADDER_BANS_READ_EVERY_MS_ADAPTATION has passed since the last read (or the clock went back), or after `markStale`. A
   * read that throws (the store busy behind a live backup, say) keeps the last set read; with none read yet it answers none
   * for this ask and reads again at the next, so the board never throws for one. The clock is read once an ask -- the read-again window is judged on it, so a cache hit needs that one read.
   */
  private bannedNow(): ReadonlySet<number> {
    const now = (this.opts.now ?? Date.now)();
    const last = this.bans;
    if (last !== null && now >= last.at && now - last.at < LADDER_BANS_READ_EVERY_MS_ADAPTATION) return last.ids;
    try {
      this.bans = { at: now, ids: this.opts.offLadder(now) };
    } catch {
      if (last === null) return new Set<number>();
      this.bans = { at: now, ids: last.ids };
    }
    return this.bans.ids;
  }

  /**
   * The board as it stands: every account rated once decoded (`LADDER_ENTRY_OWNER`), ranked (`rankLadder`) -- kept in
   * memory while neither the store's revision moved nor `markStale` was called (a store without a revision: built at
   * each ask, as before SVC-07).
   */
  board(): BoardEntry[] {
    const revision = this.store.revision;
    // OPS-A2: the store's banned accounts now (`bannedNow`, LADDER_BANS_READ_EVERY_MS_ADAPTATION), unless a `banned` hook is given
    const bannedNow = this.opts.banned ? null : this.bannedNow();
    const bans = bannedNow === null ? '' : [...bannedNow].sort((a, b) => a - b).join(',');
    if (revision !== undefined && this.order?.revision === revision && this.order.bans === bans) return this.order.board;
    const board = this.build(bannedNow);
    if (revision !== undefined) this.order = { revision, bans, board };
    return board;
  }

  private build(bannedNow: ReadonlySet<number> | null): BoardEntry[] {
    const records = new Map<number, AccountStatsRecord>();
    const candidates = this.store.accountsStats().filter((a) => onLadder(a)).map((a) => {
      const record = decodeAccountStats(a.stats);
      records.set(a.id, record);
      return { accountId: a.id, name: a.name, rating: record.rating };
    });
    const banned = this.opts.banned ?? ((id: number): boolean => bannedNow?.has(id) ?? false);
    return rankLadder(candidates, banned).map((e) => ({ ...e, record: records.get(e.accountId)! }));
  }

  /**
   * LCM-11a (product track, an adaptation; the leaderboard's `/api/ladder/page`): the board's entries from position `from`
   * (from 1), at most `count`, with the board's total -- a reader of `board()`, as `list` slices it, without the wire's row.
   */
  page(from: number, count: number): { total: number; rows: BoardEntry[] } {
    const board = this.board();
    return { total: board.length, rows: board.slice(Math.max(0, from - 1), Math.max(0, from - 1) + Math.max(0, count)) };
  }

  /** The account's position and the total, or null off the board: what SVC-14's `tierOf` takes (W10.R3). */
  standing(accountId: number): { position: number; total: number } | null {
    const board = this.board();
    const mine = board.find((e) => e.accountId === accountId);
    return mine ? { position: mine.position, total: board.length } : null;
  }

  /**
   * SVC-14's tier (W10.R3; research 261 §10): `tierOf` at the account's standing; off the board
   * `RANK_TIER_UNRANKED_READING` (0: the console never answered holds no position and total, `FUN_002eae20` D:L188906).
   */
  tier(accountId: number): number {
    const s = this.standing(accountId);
    return s ? tierOf(s.position, s.total) : RANK_TIER_UNRANKED_READING;
  }

  /**
   * `LadderPosition_ExtraInfo` (Lobby 0xf1; `FUN_002eafb0` D:L188984-188989, `FUN_002eb2c0` D:L189105-189111): Success
   * with the position and the total (`MLS.cs:1256-1262` at the pin: `Index + 1`, `TotalRankedAccounts`), read by
   * `FUN_002eb010` D:L189008-189011 and `FUN_002eb340` D:L189134-189137; off the board NoResult (`MLS.cs:1264-1271`),
   * on which the client keeps what it had (D:L189007) or opens the page from 1 (D:L189130-189131).
   */
  position(req: LadderPositionRequest): LadderPositionReply {
    const s = this.standing(req.accountId);
    return s ? { status: LOBBY_STATUS.Success, ladderPosition: s.position, totalRankings: s.total } : { status: LOBBY_STATUS.NoResult, ladderPosition: 0, totalRankings: 0 };
  }

  /**
   * `GetTotalRankings` (Lobby 0xd8; `MLS.cs:1160-1236` at the pin, by ladder type): the player ladder's total -- the
   * board's length, as 0xf1 answers it -- or the clan ladder's, the clans' board's length (CLAN-BOARD-SERVER; R310.6:
   * the clans the server ranks, `LADDER_CLAN_TOTAL_PLACEHOLDER`'s 0 retired). The client reads either by its tag
   * (`FUN_002eb1b0` D:L189068-189086: `PlayerTotal` into the total the tier functions read, `ClanTotal` into `TotalClans`,
   * `DAT_0044f870` and the list's bound `DAT_0044f85c`); this client's one request is the clan's (`FUN_002eab80`
   * D:L188820-188823, type 1).
   */
  totalRankings(req: TotalRankingsRequest): TotalRankingsReply {
    const total = req.ladderType === LADDER_TYPE.Clan ? this.clanBoard().length : this.board().length;
    return { status: LOBBY_STATUS.Success, totalRankings: total };
  }

  // ---- the clans' board (CLAN-BOARD-SERVER) ----

  /**
   * The clans' board as it stands (research 310 §4, §6 item 2; W19.R7): every clan not disbanded (310 §4 item 4), of any
   * size (`CLAN_LADDER_ALL_CLANS_OWNER`, H220), at `clanBoardValue` of its members' stored ratings
   * (`CLAN_LADDER_VALUE_SOURCE_OWNER`), largest first (the requests' sort order 1, `FUN_002eab80`
   * D:L188814, `FUN_002ea5c0` D:L188622), ties by the lower clan id (`CLAN_LADDER_TIE_ORDER_OWNER`); positions from 1. Kept
   * against the store's revision as the players' board is -- every member's rating, join, leave and disband moves it --
   * so each ask answers what a fresh computation would.
   */
  clanBoard(): ClanBoardEntry[] {
    const revision = this.store.revision;
    if (revision !== undefined && this.clanOrder?.revision === revision) return this.clanOrder.board;
    const board = this.buildClans();
    if (revision !== undefined) this.clanOrder = { revision, board };
    return board;
  }

  private buildClans(): ClanBoardEntry[] {
    const ratings = new Map<number, number>();
    for (const a of this.store.accountsStats()) ratings.set(a.id, decodeAccountStats(a.stats).rating);
    return this.store.clansList()
      .filter((c) => !c.disbanded && c.memberIds.length > 0)
      .map((c) => ({ clanId: c.id, name: c.name, value: clanBoardValue(c.memberIds.map((id) => ratings.get(id)!)) }))
      .sort((a, b) => b.value - a.value || a.clanId - b.clanId)
      .map((c, i) => ({ ...c, position: i + 1 }));
  }

  /**
   * `ClanLadderPosition` (Lobby 0xd4; `FUN_002eab80` D:L188810-188817): Success with the clan's position and the clans'
   * total (`MLS.cs:1871-1878` at the pin: `Index + 1`, `TotalRankedClans`), read by `FUN_002eac70` D:L188840-188852 (the
   * position into `ClanLadderRanking`, `DAT_0044f868` and the list's bound); a clan off the board -- disbanded or
   * none such -- ClanNotFound with position and total 0 (`MLS.cs:1881-1885`), on which the console changes nothing (its
   * status test, `FUN_002f42d0` D:L194340-194344, true only for 0). The tag echoed: on "GetSurrounding" the console asks
   * the list from the position itself, from 1 at a position of 2 or less (D:L188853-188860; research 311 §11 item 6). Any
   * clan may be asked, as the list shows every clan's place.
   */
  clanPosition(req: ClanLadderPositionRequest): ClanLadderPositionReply {
    const board = this.clanBoard();
    const mine = board.find((e) => e.clanId === req.clanId);
    const tag = req.tag ?? '';
    return mine
      ? { tag, status: CLAN_STATUS.Success, ladderPosition: mine.position, totalRankings: board.length }
      : { tag, status: CLAN_STATUS.ClanNotFound, ladderPosition: 0, totalRankings: 0 };
  }

  /**
   * `ClanLadderList` (Lobby 0xd2; "ClanLadderLeaders" 10 from 1, `FUN_002ea6b0` D:L188648-188655; "ClanLadderList" 14 from
   * a start, `FUN_002ea5c0` D:L188617-188629): the clans' board's rows from `startPosition`, at most `pageSize`, the last
   * ending the list, each with the request's tag (`FUN_002ea730` files them by it, D:L188676-188686). No row: one NoResult
   * row ending the list (Horizon's empty answer, `MLS.cs:1320-1328` at the pin), which the console keeps nothing of (a
   * non-Success status clears its request flag only, D:L188671-188673).
   */
  clanList(req: ClanLadderListRequest): ClanLadderRow[] {
    const rows = this.clanBoard().slice(req.startPosition - 1, req.startPosition - 1 + req.pageSize);
    if (rows.length === 0) return [{ tag: req.tag, status: CLAN_STATUS.NoResult, clanId: 0, clanName: '', ladderPosition: 0, endOfList: true }];
    return rows.map((e, i) => ({
      tag: req.tag, status: CLAN_STATUS.Success, clanId: e.clanId, clanName: e.name, ladderPosition: e.position, endOfList: i === rows.length - 1,
    }));
  }

  /**
   * `LadderList_ExtraInfo0` (Lobby 0xef; "TheBest" 10 from 1, `FUN_002eb610` D:L189229-189237; "TheRest" 14 from a start,
   * `FUN_002eb510` D:L189195-189211): the board's rows from `startPosition`, at most `pageSize`, the last ending the list;
   * a row's record is the stored one served with its position filled (`serveAccountStats`; the minutes as stored,
   * `STATS_SERVED_FIELDS_PLACEHOLDER`). No row: one NoResult row ending the list, Horizon's empty list (`MLS.cs:1137-1145`
   * at the pin) -- the client keeps no row of a non-Success answer (D:L189253-189256).
   *
   * `asker` (SVC-15a, PROFILE-PRIVACY): a row whose account the asker may not see the whereabouts of (`sees`) carries
   * the empty state, Horizon's every row's (`MLS.cs:1120-1123`), which the page opened from the ladder draws as NOT
   * CURRENTLY LOGGED IN (`FUN_002f0020` D:L191791-191822, D:L192014-192017) -- a deviation from the original, which
   * showed every reader the row's state (research 268 §1.5). No asker: every row's state.
   */
  list(req: LadderListRequest, asker?: number): LadderRow[] {
    const rows = this.board().slice(req.startPosition - 1, req.startPosition - 1 + req.pageSize);
    if (rows.length === 0) {
      return [{ status: LOBBY_STATUS.NoResult, ladderPosition: 0, accountId: 0, accountName: '', stats: '', onlineState: { ...OFFLINE }, endOfList: true }];
    }
    return rows.map((e, i) => ({
      status: LOBBY_STATUS.Success, ladderPosition: e.position, accountId: e.accountId, accountName: e.name,
      stats: Buffer.from(encodeAccountStats(serveAccountStats(e.record, { ladderPosition: e.position }))).toString('hex'),
      onlineState: (asker === undefined || !this.opts.sees || this.opts.sees(asker, e.accountId) ? this.opts.presence?.(e.accountId) : null) ?? { ...OFFLINE },
      endOfList: i === rows.length - 1,
    }));
  }
}

/**
 * MAIN_MENU_PRESENCE_PLACEHOLDER (CLAN-DOT, research 272 §12): the status a logged-in account in no room and no game
 * answers -- InChatWorld (2). The console on the menus sits in a lobby world: the roster's builder draws a lobby named
 * "Medius..." as MAIN MENU (`FUN_002e6af0` D:L186670, `strncmp` 6 with S:0x3f4020) and so does the friend list's
 * (D:L202759-202762, S:0x3f6090 / S:0x3f6098); the value is a reimplementation's -- Horizon's session status, logged in
 * and not in a game InChatWorld (`desktop@be557831 Server.Medius/Medius/Models/ClientObject.cs:300-309`, read by its
 * roster at `MLS.cs:1702`). Settles: ONL-32's transcript of a roster or friend row for a member on the menus.
 * [placeholder: a reimplementation's figure]
 */
export const MAIN_MENU_PRESENCE_PLACEHOLDER = PLAYER_STATUS.InChatWorld;
/**
 * MAIN_MENU_LOBBY_NAME_PLACEHOLDER (CLAN-DOT, research 272 §12): the lobby world's name that account reports. Both builders
 * test its first six characters against "Medius" (S:0x3f4020, S:0x3f6090) and draw MAIN MENU; the name Sony's server gave
 * the world is not on the disc (Horizon's default channel is "Default", `Models/Channel.cs:27` at be557831, which would
 * not draw MAIN MENU). 'Medius': the six characters tested. Settles: ONL-32's transcript. [placeholder]
 */
export const MAIN_MENU_LOBBY_NAME_PLACEHOLDER = 'Medius';
/**
 * MAIN_MENU_LOBBY_WORLD_ID_PLACEHOLDER (CLAN-DOT, research 272 §12): that world's id (+0x144): -1, Horizon's for a client in
 * no channel (`MLS.cs:1706` at be557831, a reimplementation); no list draws it (PLAYER INFO copies it, D:L191830-191854).
 * Settles: ONL-32's transcript. [placeholder]
 */
export const MAIN_MENU_LOBBY_WORLD_ID_PLACEHOLDER = -1;

/**
 * The presence createServices gives the ladder, the friends and the clan roster (`LADDER_ONLINE_STATE_READING`): an
 * account seated in a game InGameWorld, in a room InChatWorld, each with its world's id and name; in neither, with
 * `loggedIn` answering true (the accounts' live session, `AccountService.loginAt`), the menus' lobby (the three
 * `MAIN_MENU_*_PLACEHOLDER`s, CLAN-DOT); else null (offline).
 */
export function roomPresence(rooms: Pick<RoomService, 'gameOf' | 'roomOf' | 'game' | 'channelList'>, loggedIn?: (accountId: number) => boolean): (accountId: number) => OnlineState | null {
  return (accountId) => {
    const game = rooms.gameOf(accountId);
    const room = rooms.roomOf(accountId);
    if (game === null && room === null) {
      return loggedIn?.(accountId)
        ? { connectStatus: MAIN_MENU_PRESENCE_PLACEHOLDER, lobbyWorldId: MAIN_MENU_LOBBY_WORLD_ID_PLACEHOLDER, gameWorldId: -1, lobbyName: MAIN_MENU_LOBBY_NAME_PLACEHOLDER, gameName: '' }
        : null;
    }
    const lobbyName = room === null ? '' : rooms.channelList(1, PAGE_SIZE_MAX_READING).find((r) => r.mediusWorldId === room)?.lobbyName ?? '';
    return {
      connectStatus: game !== null ? PLAYER_STATUS.InGameWorld : PLAYER_STATUS.InChatWorld, lobbyWorldId: room ?? -1, gameWorldId: game ?? -1,
      lobbyName, gameName: game === null ? '' : rooms.game(game)?.gameName ?? '',
    };
  };
}
