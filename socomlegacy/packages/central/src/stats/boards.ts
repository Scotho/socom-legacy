/**
 * LCM-11a (the LIVE cards plan, `docs/plans/2026-11-09-live-cards-and-match-pages.md`; LCM.R10-R14; product track,
 * OT.R53): the leaderboard's boards -- the public `/leaderboard`'s data, served by `leaderboardHttp.ts`. **An adaptation
 * throughout**: the console's PLAYER RANKING has one board, the ladder; only **Score over all time** is that board (the
 * game's order, `LadderService.board`: the rating descending, a tie by `LADDER_TIE_ORDER_OWNER`); every other board and
 * period is ours (LCM.R12: "every other board is labelled ours"), and nothing here writes or changes what the game does.
 *
 * - **Who is on a board** (`BOARD_POPULATION_ADAPTATION`): the ladder's accounts (rated once, not banned); a week or a
 *   day those of them with a counted match, a rated round or a recorded match in it. A row's medal is the ladder's
 *   (`medalOf` at its ladder position and total, as `/api/ladder`'s), whatever the board.
 * - **All time** reads each account's career record as the ladder decoded it (`BoardEntry.record`), the fields as
 *   `publicStats.ts` serves them (`KD_RATIO_ADAPTATION`, `HS_PCT_ADAPTATION`, `RESCUES_SUM_ADAPTATION`).
 * - **Week and day** (`BOARD_WEEK_ADAPTATION`, `DAY_FOLD_UTC_ADAPTATION`) fold the results ledger as the today route
 *   does (`DayFold.window`): the counted matches' record changes and the rated rounds' rating moves, applied by central
 *   in the period (`BOARD_PERIOD_SCORE_ADAPTATION`, `BOARD_PERIOD_HIT_ADAPTATION`).
 * - **Assists** (LCM.R4, LCM-6b's `match_players.assists`) over counted matches with `assists_tracked` only
 *   (`BOARD_ASSISTS_COUNTED_ADAPTATION`, LCM-LB), so the answer carries `assistsSince`, the first counted tracked
 *   match's start, and each row `assistGames`, its counted tracked games; the Assists board holds only accounts with one
 *   (`BOARD_ASSISTS_POPULATION_ADAPTATION`); **respawn kills** by MS.R5's rule (`RESPAWN_KILLS_ADAPTATION`,
 *   `ServiceStore.accountRespawnKills`'s): both from the ended matches' rows (`boardMatchesOf`), a period's by the match's
 *   end (`BOARD_MATCH_PERIOD_ADAPTATION`).
 * - **The kills board by weapon** (LCM-LB, the owner's "include a weapon filter in the leaderboard on the kills table",
 *   2026-11-10; `BOARD_WEAPON_ADAPTATION`): each account's kills with one weapon over the counted matches' kill events
 *   (`ServiceStore.boardWeaponKills`, `BOARD_WEAPON_KILLS_SQL`), a period's by the match's end; the weapons a page may
 *   offer are the period's (`Boards.weapons`), each by its recorded name -- the disc's `DisplayName` the room's kill line
 *   gives it (`room.ts` `weaponName`, research 91 §10: `FUN_003d19a0` L324284; the arsenal's reader `scene/src/arsenal.ts`
 *   reads `zweapon.rdr`'s `DisplayName`), never an item id. Its answers carry `weaponSince`, the first such match's start.
 * - **The top rows' maps** (LCM-LB): a board's page from position 1 of 3 or fewer rows, and the leaders' top 3, carry
 *   `topMap` (`BOARD_TOP_MAP_ADAPTATION`) and `topMapName`, its display name (`mapDisplayName`, MN-1, OT.R113).
 * - **All time** rows carry the record's rounds won and lost (`roundsWon`, `roundsLost`, as `/api/ladder/page` serves
 *   them); a week's or a day's null (the fold holds no rounds). Each answer carries `at`, when the oldest data it read was
 *   built (`LEADERBOARD_ONE_WINDOW_ADAPTATION`).
 * - **Ratio boards** (K/D, Headshot %, Accuracy) hold only accounts with `BOARD_MIN_KILLS_ADAPTATION` kills in the
 *   period; the answer's `qualifier` says so (null on the other boards).
 * - **Wins, losses and W/L** (LATER 1798 stage 6; the owner's "Yes, min 25 games for W/L", R79(b), 2026-11-29): every
 *   row's, every period's, all time's too, over the counted complete matches' seats (`BOARD_WIN_LOSS_ADAPTATION`), so
 *   the answer carries `winsSince`, the first such match's start; the Wins board (`wins`) and the W/L board (`wl`,
 *   `BOARD_WL_RATIO_ADAPTATION`), which holds only accounts with `BOARD_MIN_WL_GAMES_ADAPTATION` counted complete
 *   matches in the period (`qualifier`).
 * - **Order**: the board's value descending, a tie by the account id ascending, as the ladder's (`LADDER_TIE_ORDER_OWNER`).
 *   Served: names and clan tags only, never an account id.
 */
import { mapDisplayName, variantTitle, type MapVariant } from '@s2u/archive/mapNames';
import { matchVariantOf } from './matchRecords';   // DAY-VARIANT-STATS
import { capName } from '../lobbyCard';
import { countsForLadderAt, medalOf, type BoardEntry } from '../ladder';
import type { MatchPlayerRow, MatchRoundRow, MatchRow } from '../serviceStore';
import { DAY_FOLD_WEEK_DAYS_KEPT_ADAPTATION, utcDayStart, type FoldedEntry } from './dayFold';
import { sideRounds } from '../../../match/src/stats/sideRounds';

/** The boards, by the query's `by`. */
export const BOARD_BYS = ['score', 'kills', 'kd', 'hs', 'hit', 'objectives', 'plants', 'defuses', 'rescues', 'assists', 'time', 'games', 'respawnKills', 'wins', 'wl'] as const;
export type BoardBy = (typeof BOARD_BYS)[number];
/** The periods, by the query's `period`. */
export const BOARD_PERIODS = ['all', 'week', 'day'] as const;
export type BoardPeriod = (typeof BOARD_PERIODS)[number];
/** LCM.R13: the page's five tabs, whose leaders `/api/ladder/leaders` answers (the other boards are column sorts). */
export const BOARD_TABS = ['score', 'kills', 'kd', 'hs', 'objectives'] as const satisfies readonly BoardBy[];
export type BoardTab = (typeof BOARD_TABS)[number];

/** LCM.R12: a ratio board (K/D, Headshot %, Accuracy) holds only accounts with this many kills in the period (the controller's call). */
export const BOARD_MIN_KILLS_ADAPTATION = 100;
/** LATER 1798 stage 6 (the owner's "Yes, min 25 games for W/L", R79(b)): the W/L board holds only accounts with this many counted complete matches in the period, draws among them. */
export const BOARD_MIN_WL_GAMES_ADAPTATION = 25;
/**
 * LATER 1798 stage 6: a seat's result is its SIDE's final result -- the match's rounds (`match_rounds.winner`, NULL a
 * drawn round) won by the seat's side against those another side won: more a win, fewer a loss, equal a draw (neither).
 * Every seat of a side takes it, a seat that left early too (the binding review cx-1798-stage6 and the seat controller's
 * decision (ii), logged for the owner: a current host stores a leaver's own `rounds_won/rounds_lost` at departure, and
 * `countRounds` leaves a `rounds_by_host` match alone, so the seat's totals would credit a leaver who left ahead with a
 * win its side then lost). A match with rounds missing (HS-041), or with none stored (an older host's, cx-1798-stage6-fix),
 * takes one tally for the match from its seats' own rounds (`match/src/stats/sideRounds.ts`, `SIDE_ROUNDS_ADAPTATION`), one
 * side's the other's mirror, so a match never gives both sides a win; a seat with no side takes no result in either case. Only a counted
 * (`matches.counted`) and complete (`ended = 'complete'`; an abandoned match may be counted by `markMatchCounted`, which
 * reads no `ended`) match is a game here; an account with two seats in one match counts it once, by its first seat. All time is these rows too (from schema 9), so
 * `winsSince`; a period's by the match's end (`BOARD_MATCH_PERIOD_ADAPTATION`).
 */
export const BOARD_WIN_LOSS_ADAPTATION = 'wins/losses: counted complete matches, the seat\'s side\'s rounds won vs lost (a draw neither; rounds missing or none stored, the most-rounds seats\' tally for their side, the mirror for the other; no side, neither), once an account a match' as const;
/** LATER 1798 stage 6: W/L as `KD_RATIO_ADAPTATION` reads K/D -- the wins with no loss, else wins / losses to two places. */
export const BOARD_WL_RATIO_ADAPTATION = 'W/L: wins when losses are 0, else wins / losses rounded to two places' as const;
/** LCM.R11: the page's rows per page, the owner's choice over the original's 14 -- `count`'s default. */
export const LEADERBOARD_PAGE_SIZE_ADAPTATION = 25;
/** LCM.R11: the most rows one answer carries (`count` is 1..this). */
export const LEADERBOARD_COUNT_MAX_ADAPTATION = 50;
/** LCM-11a: how long a period's table (and the match rows' scan) and each answer are kept, ms -- a minute. */
export const LEADERBOARD_CACHE_MS_ADAPTATION = 60_000;
/**
 * HS-041: how old a kept match scan may be and still be answered while it is read again, ms -- five minutes. An older one,
 * or one begun before today's UTC midnight, is never answered: the ask waits for the scan (`BoardScanPending`).
 */
export const BOARD_SCAN_STALE_MS_ADAPTATION = 300_000;
/**
 * LCM-13 (LCM.R17 (d)): one effective window -- an answer, a period's table and the match scan are each dated by the
 * oldest data they read, so no answer outlives the build of what it read by more than `LEADERBOARD_CACHE_MS_ADAPTATION`.
 */
export const LEADERBOARD_ONE_WINDOW_ADAPTATION = 'an answer is kept until the oldest data it read is 60 s old, never 60 s from its own build' as const;
/** LCM-11a: "This week" is the last seven UTC days, today included -- from the UTC midnight six days before today's. */
export const BOARD_WEEK_ADAPTATION = 'week: the seven UTC days ending today, from the UTC midnight six days before today\'s' as const;
/** LCM-11a: the UTC days of "This week" (`BOARD_WEEK_ADAPTATION`), today included -- the fold's `DAY_FOLD_WEEK_DAYS_KEPT_ADAPTATION`. */
export const BOARD_WEEK_DAYS_ADAPTATION = DAY_FOLD_WEEK_DAYS_KEPT_ADAPTATION;
/** LCM-11a: who is on a board. */
export const BOARD_POPULATION_ADAPTATION = 'the ladder\'s accounts; a week or a day those of them with a counted match, a rated round or a counted respawn match (MS.R5) in it' as const;
/** LCM-LB (gap B of the assists review): assists are summed over counted matches only, as every other count of a board. */
export const BOARD_ASSISTS_COUNTED_ADAPTATION = 'assists: the counted matches with assists_tracked only; assistGames counts them' as const;
/** LCM-LB: the Assists board holds only accounts with a counted tracked game in the period (`assistGames` > 0), never rows of zeros. */
export const BOARD_ASSISTS_POPULATION_ADAPTATION = 'the Assists board: the population\'s accounts with assistGames > 0' as const;
/**
 * LCM-LB: the kills board by weapon -- the population's accounts with a kill with it in the period's counted matches,
 * by those kills descending, a tie by the account id; no qualifier (a count board). A weapon not in the period's list
 * is an empty board here and a 400 at the route.
 */
export const BOARD_WEAPON_ADAPTATION = 'kills by weapon: counted ended matches\' kill events, not team kills nor on itself; a period\'s by the match end' as const;
/** LCM-11a: a period's Score is the sum of the rating moves of the rounds rated in it (the record's own moves). */
export const BOARD_PERIOD_SCORE_ADAPTATION = 'period score: the sum of the rated rounds\' rating moves applied in the period' as const;
/** LCM-11a: a period's Accuracy is the mean of its counted matches' own hit percentages, rounded (the record's is a running mean over games). */
export const BOARD_PERIOD_HIT_ADAPTATION = 'period hit %: the rounded mean of the counted matches\' own hit percentages; 0 with none' as const;
/** LCM-11a: a recorded match falls in a period by its end (`ended_at`), else its start. */
export const BOARD_MATCH_PERIOD_ADAPTATION = 'a match row is in a period by its ended_at (else started_at)' as const;
/** LCM-11a: a top-3 player's map is the stem they have the most match rows on, a tie the lower stem by text; only `MP<n>` stems. */
export const BOARD_TOP_MAP_ADAPTATION = 'topMap: the MP<n> stem with the most match_players rows of the account, a tie by the stem ascending' as const;
/**
 * LATER 1894 (product track, OT.R53): the Clans board over a week or a day -- ours, not the game's (its CLAN RANKING,
 * `LadderService.clanBoard`, is all time and stays all time's): a clan's value is the SUM of its members' Score board
 * rows in the period (`BOARD_PERIOD_SCORE_ADAPTATION`), its members those with a row there; a clan with none is off the
 * board; descending, a tie by the clan id ascending (`CLAN_LADDER_TIE_ORDER_OWNER`'s order). A clan's W/L is
 * `BOARD_CLAN_WIN_LOSS_ADAPTATION`'s.
 */
export const BOARD_CLAN_PERIOD_ADAPTATION = 'clans, week or day: the sum of the members\' period Score rows (members with a row), descending, a tie by the clan id' as const;
/** LATER 1894: a clan as `Boards.clans` reads it -- its id and its members' account ids. */
export interface BoardClan { clanId: number; memberIds: readonly number[] }
/** LATER 1894: a clan's row over a week or a day (`BOARD_CLAN_PERIOD_ADAPTATION`). */
export interface BoardClanRow { clanId: number; score: number; members: number }
/**
 * LATER 1894 (product track, OT.R53; the controller's R400 (4) on seat-boards' design, 2026-12-02): a clan's wins, losses
 * and W/L -- ours: the original's clan record is its icon digits and tag only (`consoleClanStats`), no result. A CLAN'S
 * MATCH is a counted complete match (`BOARD_WIN_LOSS_ADAPTATION`'s) in which one side holds
 * `CLAN_MATCH_MIN_MEMBERS_ADAPTATION` or more distinct accounts of the clan's CURRENT members and no other side holds one
 * (members on both sides, a scrim: none; a seat with no side is on none); the clan takes that side's result, once a
 * match (a draw a game and neither). Membership is the current roster -- a member's matches before joining count, a
 * leaver's leave with them. A period's by the match's end.
 */
export const BOARD_CLAN_WIN_LOSS_ADAPTATION = 'clan W/L: counted complete matches with 2+ of the clan\'s current members on one side and none on another; that side\'s result, once a match' as const;
/** LATER 1894: the fewest distinct current members on one side that make a match the clan's (`BOARD_CLAN_WIN_LOSS_ADAPTATION`). */
export const CLAN_MATCH_MIN_MEMBERS_ADAPTATION = 2;
/** LATER 1894: the Clans board sorted by W/L holds only clans with this many clan matches in the period (players: 25). */
export const CLAN_MIN_WL_GAMES_ADAPTATION = 10;
/** LATER 1894: the Clans board's sorts -- `score` the board's own order (the ladder's all time, the period's Score else). */
export const CLAN_BYS = ['score', 'wins', 'wl'] as const;
export type ClanBy = (typeof CLAN_BYS)[number];
/** LATER 1894: a clan's result over a period (`BOARD_CLAN_WIN_LOSS_ADAPTATION`); `games` its clan matches, draws among them. */
export interface ClanWinLoss { wins: number; losses: number; wl: number; games: number }
/**
 * LATER 1894: the Clans board's rows in `by`'s order -- `score` as given (already the ladder's or the period's order);
 * `wins` and `wl` descending, a tie by the clan id ascending (`CLAN_LADDER_TIE_ORDER_OWNER`'s), `wl` only clans with
 * `CLAN_MIN_WL_GAMES_ADAPTATION` clan matches.
 */
export function rankClans<T extends { clanId: number } & ClanWinLoss>(rows: readonly T[], by: ClanBy): T[] {
  if (by === 'score') return [...rows];
  const eligible = by === 'wl' ? rows.filter((r) => r.games >= CLAN_MIN_WL_GAMES_ADAPTATION) : rows;
  return [...eligible].sort((a, b) => b[by] - a[by] || a.clanId - b.clanId);
}
/** LCM-11a: the match rows read a page at a time (`matchesPage`'s limit). */
export const BOARD_MATCH_SCAN_PAGE_ADAPTATION = 500;

const DAY_MS = 86_400_000;
const MAP_STEM = /^MP[0-9]{1,2}$/;

/** One row of a board: its position on the board and every board's value, so the page can show columns. */
export interface BoardRow {
  pos: number; name: string; clan: string | null; medal: number | null;
  score: number; kills: number; deaths: number; kd: number; hsPct: number; hitPct: number; plants: number; defuses: number; rescues: number;
  objectives: number; assists: number;
  /** LCM-LB: the counted, assists-tracked games `assists` is over (`BOARD_ASSISTS_COUNTED_ADAPTATION`). */
  assistGames: number;
  timeSec: number; games: number; respawnKills: number;
  /** LCM-LB: the record's rounds won and lost, all time only; null on a week or a day. */
  roundsWon: number | null; roundsLost: number | null;
  /** LATER 1798 stage 6: the period's counted complete matches won and lost (`BOARD_WIN_LOSS_ADAPTATION`), and W/L (`BOARD_WL_RATIO_ADAPTATION`). */
  wins: number; losses: number; wl: number;
  /** LCM-LB: a page's first rows from position 1 of 3 or fewer only (`BOARD_TOP_MAP_ADAPTATION`; its display name). */
  topMap?: string | null; topMapName?: string | null;
  /** DAY-VARIANT-STATS: the top map's variant where it is one (`topMapName` then its title, "Abandoned (Day)"); else no key. */
  topMapVariant?: MapVariant;
  /** LCM-LB: a weapon board's rows only -- the kills and head shots with that weapon (`BOARD_WEAPON_ADAPTATION`). */
  weaponKills?: number; weaponHeadShots?: number;
}

/** LCM-LB: one account's kills with one weapon over a period (`ServiceStore.boardWeaponKills`); `firstAt` its first match's start. */
export interface BoardWeaponKill { account: number; weapon: string; kills: number; headShots: number; firstAt: number }

/** One ended match as the boards read it (`boardMatchesOf`). */
export interface BoardMatch {
  id: string; startedAt: number; endedAt: number | null; map: string | null; assistsTracked: boolean;
  /**
   * DAY-VARIANT-STATS (product track; the owner's ruling "the Day variants are first maps everywhere"): the row's
   * `settings.variant` where it names a `MAP_VARIANTS` pair with the stem (`matchVariantOf`); absent for a plain match.
   */
  variant?: MapVariant;
  /** LCM-LB: the ledger counted it (`matches.counted`). */
  counted: boolean;
  /** LATER 1798 stage 6: how it ended (`matches.ended`); only a complete one is a win or a loss (`BOARD_WIN_LOSS_ADAPTATION`). */
  ended: 'complete' | 'abandoned' | null;
  /** MS.R5's counted respawn match: reason `respawn`, four or more humans at the start, no `cpu:` seat. */
  respawnCounted: boolean;
  /**
   * LATER 1798 stage 6: `roundsWon` and `roundsLost`, the seat's `match_players` counts, and `side` its side (absent or
   * null: none, `match_players.side`) -- the side and the fallback of `BOARD_WIN_LOSS_ADAPTATION`.
   */
  players: { account: number | null; assists: number; kills: number; roundsWon: number; roundsLost: number; side?: number | null }[];
  /**
   * LATER 1798 stage 6 (cx-1798-stage6): each round's winner in order (`match_rounds.winner`, null a drawn round), read
   * only for a win/loss match (`winLossCounts`) with stored rounds; absent otherwise (`BOARD_WIN_LOSS_ADAPTATION`).
   */
  roundWinners?: (number | null)[];
}

/** What the boards read: the ladder, the week's fold, the ended matches' rows and (LCM-LB) the weapon kills from a time. */
export interface BoardSources {
  ladder: { board(): BoardEntry[] };
  fold: { advance(): number; window(fromMs: number): FoldedEntry[] };
  matches: () => BoardMatch[];
  /**
   * LATER 1990 (3): the scan in slices (`BoardScanRun`), with `defer` to run each slice at a later turn of the loop. Both
   * given: once a scan is kept, a lapsed keep answers with the kept rows and refreshes them in slices (HS-041: up to
   * `BOARD_SCAN_STALE_MS_ADAPTATION` old and of today; else `BoardScanPending`). Absent: whole.
   */
  matchesSliced?: () => { step(): BoardMatch[] | null };
  defer?: (fn: () => void) => void;
  /** LATER 1990 (3), the review's F2: where a refresh that throws is said (one warn line); absent, unsaid. */
  log?: (entry: { level: string; msg: string; error: string }) => void;
  weaponKills: (fromMs: number) => BoardWeaponKill[];
  /** LATER 879: all time's weapon kills in slices (`WeaponScanRun`), used with `defer` as `matchesSliced` is. Absent: whole. */
  weaponKillsSliced?: () => { step(): BoardWeaponKill[] | null };
  /** CRT: the first counted match with a counted weapon kill's start (the store's `boardWeaponSince`); absent, all time's weapon table's least. */
  weaponSince?: () => number | null;
}

export interface BoardAnswer {
  by: BoardBy; period: BoardPeriod; total: number; from: number; qualifier: number | null; assistsSince: number | null;
  /** LATER 1798 stage 6: the first counted complete match's start (`BOARD_WIN_LOSS_ADAPTATION`), or null. */
  winsSince: number | null;
  /** LCM-LB: when the oldest data the answer read was built (`LEADERBOARD_ONE_WINDOW_ADAPTATION`). */
  at: number;
  /** LCM-LB: a weapon board's only -- its weapon as recorded, and the first counted match with a recorded kill's start. */
  weapon?: string; weaponSince?: number | null;
  rows: BoardRow[];
}

/**
 * LUI-13 (the launcher submenus plan, `docs/plans/2026-12-09-launcher-submenus.md`; product track, an adaptation): one
 * account's own place on every board and period, read off the period tables the boards keep (`Boards.positions`) --
 * the place and the total a board page gives that account, nothing else; null where it has no row.
 */
export const BOARD_POSITIONS_ADAPTATION = 'positions: an account own place and the board total on every board and period, counted off the kept period tables; null off a board' as const;
/** LUI-13: an account's place on one board in one period, as `board` would answer it (`pos`, and the answer's `total`). */
export interface BoardPosition { pos: number; total: number }
/** LUI-13: `Boards.positions`' answer -- `at` as a board's (`LEADERBOARD_ONE_WINDOW_ADAPTATION`), each board's three periods. */
export interface BoardPositionsAnswer { at: number; boards: Record<BoardBy, Record<BoardPeriod, BoardPosition | null>> }

export interface LeadersAnswer {
  period: BoardPeriod; qualifier: number; at: number;
  boards: Record<BoardTab, BoardRow | null>;
  top3: (BoardRow & { topMap: string | null; topMapName: string | null })[];
}

/** LCM-LB: the weapons the kills board may be filtered by in a period, kills descending, a tie by the name. */
export interface WeaponsAnswer {
  period: BoardPeriod; at: number; weaponSince: number | null;
  weapons: { weapon: string; kills: number }[];
}

/** The first ms of a period at `nowMs` (`BOARD_WEEK_ADAPTATION`; the UTC day, `DAY_FOLD_UTC_ADAPTATION`). */
export function periodStart(period: BoardPeriod, nowMs: number): number {
  if (period === 'all') return -Infinity;
  const today = utcDayStart(nowMs);
  return period === 'day' ? today : today - (BOARD_WEEK_DAYS_ADAPTATION - 1) * DAY_MS;
}

/** `KD_RATIO_ADAPTATION` (`publicStats.ts`). */
const kdOf = (kills: number, deaths: number): number => (deaths === 0 ? kills : Math.round((kills * 100) / deaths) / 100);
/** `HS_PCT_ADAPTATION` (`publicStats.ts`). */
const hsPctOf = (headShots: number, kills: number): number => (kills <= 0 ? 0 : Math.round((headShots * 1000) / kills) / 10);
/** `BOARD_WL_RATIO_ADAPTATION`. */
const wlOf = (wins: number, losses: number): number => (losses === 0 ? wins : Math.round((wins * 100) / losses) / 100);
/** `BOARD_WIN_LOSS_ADAPTATION`: a match a game of the W/L boards. */
const winLossCounts = (m: Pick<BoardMatch, 'counted' | 'ended'>): boolean => m.counted && m.ended === 'complete';
/**
 * `BOARD_WIN_LOSS_ADAPTATION`: a seat's result, 1 a win, -1 a loss, 0 a draw -- its side's over the match's rounds
 * (`sideRounds`: the stored ones, or the seats' tally where some are missing); a seat with no side, 0.
 */
function resultOf(m: BoardMatch, p: BoardMatch['players'][number]): number {
  if (p.side === undefined || p.side === null) return 0;
  const r = sideRounds(p.side, m.roundWinners ?? [], m.players);
  return Math.sign(r.won - r.lost);
}

/** An account's line before it is placed on a board. */
interface Line {
  account: number; name: string; clan: string | null; medal: number | null;
  score: number; kills: number; deaths: number; headShots: number; hitPct: number; plants: number; defuses: number; rescues: number;
  assists: number; assistGames: number; timeSec: number; games: number; respawnKills: number;
  rounds: { won: number; lost: number } | null;
  /** LATER 1798 stage 6: `BOARD_WIN_LOSS_ADAPTATION`; `wlGames` the counted complete matches, draws among them. */
  wins: number; losses: number; wlGames: number;
}

const valueOf = (l: Line, by: BoardBy): number => {
  switch (by) {
    case 'score': return l.score;
    case 'kills': return l.kills;
    case 'kd': return kdOf(l.kills, l.deaths);
    case 'hs': return hsPctOf(l.headShots, l.kills);
    case 'hit': return l.hitPct;
    case 'objectives': return l.plants + l.defuses + l.rescues;
    case 'plants': return l.plants;
    case 'defuses': return l.defuses;
    case 'rescues': return l.rescues;
    case 'assists': return l.assists;
    case 'time': return l.timeSec;
    case 'games': return l.games;
    case 'respawnKills': return l.respawnKills;
    case 'wins': return l.wins;
    case 'wl': return wlOf(l.wins, l.losses);
  }
};

const isRatio = (by: BoardBy): boolean => by === 'kd' || by === 'hs' || by === 'hit';

/**
 * Whether a period's line is on a board (`sorted`, `Boards.positions`): BOARD_MIN_KILLS_ADAPTATION;
 * BOARD_ASSISTS_POPULATION_ADAPTATION; BOARD_MIN_WL_GAMES_ADAPTATION.
 */
const onBoard = (l: Line, by: BoardBy): boolean =>
  isRatio(by) ? l.kills >= BOARD_MIN_KILLS_ADAPTATION : by === 'assists' ? l.assistGames > 0 : by === 'wl' ? l.wlGames >= BOARD_MIN_WL_GAMES_ADAPTATION : true;

function rowOf(l: Line, pos: number): BoardRow {
  return {
    pos, name: l.name, clan: l.clan, medal: l.medal, score: l.score, kills: l.kills, deaths: l.deaths, kd: kdOf(l.kills, l.deaths),
    hsPct: hsPctOf(l.headShots, l.kills), hitPct: l.hitPct, plants: l.plants, defuses: l.defuses, rescues: l.rescues,
    objectives: l.plants + l.defuses + l.rescues, assists: l.assists, assistGames: l.assistGames, timeSec: l.timeSec, games: l.games,
    respawnKills: l.respawnKills, roundsWon: l.rounds?.won ?? null, roundsLost: l.rounds?.lost ?? null,
    wins: l.wins, losses: l.losses, wl: wlOf(l.wins, l.losses),
  };
}

/**
 * `topMap` and its display name (`mapDisplayName`), or both null. DAY-VARIANT-STATS: a variant's top map keeps its stem in
 * `topMap`, is named by its title (`variantTitle`) and adds `topMapVariant`.
 */
const mapOf = (top: TopMap | null): { topMap: string | null; topMapName: string | null; topMapVariant?: MapVariant } =>
  top === null ? { topMap: null, topMapName: null }
    : top.variant === undefined ? { topMap: top.stem, topMapName: mapDisplayName(top.stem) }
      : { topMap: top.stem, topMapName: variantTitle(top.stem, top.variant) ?? mapDisplayName(top.stem), topMapVariant: top.variant };

/** LCM-LB: a page's rows carry their maps when it is the board's first 3 or fewer (`BOARD_TOP_MAP_ADAPTATION`). */
const TOP_ROWS_WITH_MAP = 3;

/** A clan tag as served: its printable characters (`capName`), trimmed; none, null. */
const clanOf = (tag: string): string | null => capName(tag).trim() || null;

/**
 * CRT (an adaptation): a
 * board read from the store (the match scan; the release re-review: the weapon kills and `weaponSince` too) that takes this
 * many ms or more logs one warn line, `{ msg: 'board scan', what, ms, rows }` (`timedBoardRead`), beside the card renders'
 * and the store's waits, so a deploy shows which holds central's thread. A quicker read logs nothing. The sliced scan
 * (`BoardScanRun`) warns only when one slice takes this long; its slices' sum alone logs the line at level info (LATER 2317).
 */
export const BOARD_SCAN_LINE_MS_ADAPTATION = 50;

type BoardReadLog = (entry: { level: string; msg: string; what: string; ms: number; rows: number }) => void;

/**
 * CRT: one of the boards' reads from the store (`what`: `matches`, `weapon kills`, `weapon since`), timed: at
 * BOARD_SCAN_LINE_MS_ADAPTATION ms or more one warn line `{ msg: 'board scan', what, ms, rows }` (`rows`: an array's
 * length, else 1). `now` is the clock (tests).
 */
export function timedBoardRead<T>(what: string, read: () => T, o: { log?: BoardReadLog; now?: () => number } = {}): T {
  const now = o.now ?? (() => performance.now());
  const started = now();
  const out = read();
  const ms = Math.round(now() - started);
  if (ms >= BOARD_SCAN_LINE_MS_ADAPTATION) o.log?.({ level: 'warn', msg: 'board scan', what, ms, rows: Array.isArray(out) ? out.length : 1 });
  return out;
}

/** LATER 1990 (3): the store's readers the match scan uses (`boardMatchesOf`, `BoardScanRun`). */
export type BoardScanStore = {
  matchesPage(limit: number, before: { startedAt: number; id: string } | null): MatchRow[];
  matchPlayers(id: string): MatchPlayerRow[];
  /** LATER 1798 stage 6 (cx-1798-stage6): a match's rounds (`ServiceStore.matchRounds`); a store without it, the seats' totals. */
  matchRounds?(id: string): Pick<MatchRoundRow, 'winner'>[];
  /** LATER 1893: a page's counted complete matches' rounds in one read (`ServiceStore.matchRoundsOf`); a store without it, `matchRounds`. */
  matchRoundsOf?(ids: readonly string[]): ReadonlyMap<string, Pick<MatchRoundRow, 'winner'>[]>;
  /** LATER 1893, widened: a page's seats in one read (`ServiceStore.matchPlayersOf`); a store without it, `matchPlayers` a match. */
  matchPlayersOf?(ids: readonly string[]): ReadonlyMap<string, MatchPlayerRow[]>;
  batch?<T>(fn: () => T): T;
  /** OWNER-QUEUE 25: the recorded four-human cutoff the respawn scan reads (`ServiceStore.ladderFourFromMs`). */
  ladderFourFromMs(): number;
};

/**
 * One page of the match scan: up to `limit` ended matches older than `before`, newest first, as board rows, and the cursor
 * after them (null at the last page). `fourFrom` is the store's four-human cutoff, read once a scan.
 */
function boardScanPage(store: BoardScanStore, limit: number, before: { startedAt: number; id: string } | null, fourFrom: number):
  { rows: BoardMatch[]; next: { startedAt: number; id: string } | null } {
  const page = store.matchesPage(limit, before);
  // LATER 1893: the page's counted complete matches' rounds in one read, not one a match (BOARD_WIN_LOSS_ADAPTATION)
  const wlIds = store.matchRoundsOf ? page.filter(winLossCounts).map((m) => m.id) : [];
  const pageRounds = wlIds.length > 0 ? store.matchRoundsOf!(wlIds) : null;
  // LATER 1893, widened: the page's seats in one read, not one a match
  const pageSeats = store.matchPlayersOf && page.length > 0 ? store.matchPlayersOf(page.map((m) => m.id)) : null;
  const rows: BoardMatch[] = [];
  for (const m of page) {
    const seats = pageSeats !== null ? pageSeats.get(m.id) ?? [] : store.matchPlayers(m.id);
    const rounds = !winLossCounts(m) ? [] : pageRounds !== null ? pageRounds.get(m.id) ?? []
      : !store.matchRoundsOf && store.matchRounds ? store.matchRounds(m.id) : [];   // BOARD_WIN_LOSS_ADAPTATION
    rows.push({
      id: m.id, startedAt: m.startedAt, endedAt: m.endedAt, map: m.map === null ? null : m.map.toUpperCase(), assistsTracked: m.assistsTracked,
      ...variantOf(m),                                                 // DAY-VARIANT-STATS: only when the row's settings name one
      counted: m.counted, respawnCounted: m.reason === 'respawn' && countsForLadderAt(m.playersAtStart ?? 0, m.startedAt, fourFrom) && !seats.some((s) => s.seat.startsWith('cpu:')),
      ended: m.ended, players: seats.map((s) => ({ account: s.account, assists: s.assists, kills: s.kills, roundsWon: s.roundsWon, roundsLost: s.roundsLost, side: s.side })),
      ...(rounds.length > 0 ? { roundWinners: rounds.map((r) => r.winner) } : {}),
    });
  }
  if (page.length < limit) return { rows, next: null };
  const last = page[page.length - 1]!;
  return { rows, next: { startedAt: last.startedAt, id: last.id } };
}

/**
 * Every ended match's row and seats, newest first, read `BOARD_MATCH_SCAN_PAGE_ADAPTATION` at a time by `matchesPage`'s
 * cursor -- the store's existing readers (an ended match only, MS.R7). A map stem upper-cased.
 *
 * CRT: inside one `store.batch` when the store has one (the service store: one connection and one transaction for the
 * whole scan, each read a savepoint). `log` takes the scan's line (`BOARD_SCAN_LINE_MS_ADAPTATION`);
 * `now` is the clock (tests). Since LATER 1990
 * (3) only the boards' first scan after a start runs whole; later ones run in slices (`BoardScanRun`).
 */
export function boardMatchesOf(store: BoardScanStore, o: { log?: BoardReadLog; now?: () => number } = {}): BoardMatch[] {
  const scan = (): BoardMatch[] => {
    const fourFrom = store.ladderFourFromMs();
    const out: BoardMatch[] = [];
    let before: { startedAt: number; id: string } | null = null;
    for (;;) {
      const page = boardScanPage(store, BOARD_MATCH_SCAN_PAGE_ADAPTATION, before, fourFrom);
      out.push(...page.rows);
      if (page.next === null) return out;
      before = page.next;
    }
  };
  return timedBoardRead('matches', () => (store.batch ? store.batch(scan) : scan()), o);
}

/**
 * LATER 1990 (3) (product track, an adaptation): the matches a slice of the scan reads, one turn of central's loop each -- tens of ms at 2026-12's rates.
 */
export const BOARD_MATCH_SCAN_SLICE_ADAPTATION = 100;

/**
 * LATER 1990 (3): the match scan in slices -- each `step` reads one page of `BOARD_MATCH_SCAN_SLICE_ADAPTATION` matches in
 * its own `store.batch` and answers null until the last, then every row (the same rows as `boardMatchesOf`, read over
 * several turns, so an eventual view, not one transaction's snapshot: a match ended meanwhile is read if its start sorts
 * below the cursor, else at the next scan; a row changed meanwhile may be read either side of the change -- Codex). Its line: one 'board scan'
 * of what 'matches (sliced)' once done, if its slices together took `BOARD_SCAN_LINE_MS_ADAPTATION` ms or more, the
 * longest slice named. LATER 2317: the line is a warn only when one slice took that long (`longestMs`, a pause of central's
 * thread); when only the slices' sum reaches it, the same line at level info.
 */
export class BoardScanRun {
  private before: { startedAt: number; id: string } | null = null;
  private fourFrom: number | null = null;
  private rows: BoardMatch[] = [];
  private busyMs = 0;
  private longestMs = 0;
  private slices = 0;
  constructor(private readonly store: BoardScanStore, private readonly o: { log?: (entry: { level: string; msg: string; what: string; ms: number; rows: number; slices: number; longestMs: number }) => void; now?: () => number } = {}) {}
  step(): BoardMatch[] | null {
    const now = this.o.now ?? (() => performance.now());
    const started = now();
    const read = () => {
      if (this.fourFrom === null) this.fourFrom = this.store.ladderFourFromMs();
      return boardScanPage(this.store, BOARD_MATCH_SCAN_SLICE_ADAPTATION, this.before, this.fourFrom);
    };
    const page = this.store.batch ? this.store.batch(read) : read();
    const ms = now() - started;
    this.busyMs += ms;
    this.longestMs = Math.max(this.longestMs, ms);
    this.slices++;
    this.rows.push(...page.rows);
    if (page.next !== null) { this.before = page.next; return null; }
    // LATER 2317: warn only when one slice held the thread that long; a sum over several turns is no pause of central's.
    const held = this.longestMs >= BOARD_SCAN_LINE_MS_ADAPTATION;
    if (held || this.busyMs >= BOARD_SCAN_LINE_MS_ADAPTATION) {
      this.o.log?.({ level: held ? 'warn' : 'info', msg: 'board scan', what: 'matches (sliced)', ms: Math.round(this.busyMs), rows: this.rows.length, slices: this.slices, longestMs: Math.round(this.longestMs) });
    }
    return this.rows;
  }
}

/**
 * LATER 879 (product track, an adaptation): all time's weapon kills in slices -- each `step` reads the next
 * `BOARD_MATCH_SCAN_SLICE_ADAPTATION` closed matches' and answers null until the last, then the rows merged by account and
 * weapon (the kills and head shots summed, the earliest `firstAt`; a group with no counted kill dropped): the whole
 * read's rows, over several turns, so a match voided meanwhile may be read either side of the change, as `BoardScanRun`'s.
 * Its line is `BoardScanRun`'s, of what 'weapon kills (sliced)'.
 */
export class WeaponScanRun {
  private after = 0;
  private readonly sums = new Map<string, BoardWeaponKill>();
  private busyMs = 0;
  private longestMs = 0;
  private slices = 0;
  constructor(
    private readonly store: { boardWeaponKillsSlice(after: number, limit: number): { rows: BoardWeaponKill[]; next: number | null } },
    private readonly o: { log?: (entry: { level: string; msg: string; what: string; ms: number; rows: number; slices: number; longestMs: number }) => void; now?: () => number } = {},
  ) {}
  step(): BoardWeaponKill[] | null {
    const now = this.o.now ?? (() => performance.now());
    const started = now();
    const { rows, next } = this.store.boardWeaponKillsSlice(this.after, BOARD_MATCH_SCAN_SLICE_ADAPTATION);
    for (const r of rows) {
      const key = `${r.account}:${r.weapon}`;
      const s = this.sums.get(key);
      if (!s) { this.sums.set(key, { ...r }); continue; }
      s.kills += r.kills;
      s.headShots += r.headShots;
      s.firstAt = Math.min(s.firstAt, r.firstAt);
    }
    const ms = now() - started;
    this.busyMs += ms;
    this.longestMs = Math.max(this.longestMs, ms);
    this.slices++;
    if (next !== null) { this.after = next; return null; }
    const out = [...this.sums.values()].filter((s) => s.kills > 0);
    const held = this.longestMs >= BOARD_SCAN_LINE_MS_ADAPTATION;      // LATER 2317's rule
    if (held || this.busyMs >= BOARD_SCAN_LINE_MS_ADAPTATION) {
      this.o.log?.({ level: held ? 'warn' : 'info', msg: 'board scan', what: 'weapon kills (sliced)', ms: Math.round(this.busyMs), rows: out.length, slices: this.slices, longestMs: Math.round(this.longestMs) });
    }
    return out;
  }
}

/**
 * HS-041: thrown by a read of the boards that needs a match scan when none kept may be answered: the scan is being read in
 * its slices, one for everyone waiting. `done` resolves when it is kept (ask again) and rejects when it failed.
 */
export class BoardScanPending extends Error {
  constructor(readonly done: Promise<void>) { super('the match scan is being read'); }
}

/** The boards over their sources, each period's table and the match rows kept `LEADERBOARD_CACHE_MS_ADAPTATION`. */
export class Boards {
  private scan: { at: number; matches: BoardMatch[] } | null = null;
  /** `scanAt`: the match scan's `at` the table was built from (LATER 1990 (3), the review's F1); `day`: the UTC day it was built for (HS-041). */
  private tables = new Map<BoardPeriod, { at: number; lines: Line[]; scanAt: number | null; day: number }>();
  private weaponTables = new Map<BoardPeriod, { at: number; kills: BoardWeaponKill[] }>();
  /** CRT: `weaponSince`'s own read (`BoardSources.weaponSince`), kept LEADERBOARD_CACHE_MS_ADAPTATION. */
  private sinceRead: { at: number; value: number | null } | null = null;
  /** LATER 1894 (cx-clans 1): `clanResults`'s, per period -- the results and what they were computed from. */
  private clanKept = new Map<BoardPeriod, {
    results: Map<number, ClanWinLoss>; winsSince: number | null; matches: BoardMatch[]; scanAt: number | null; start: number; roster: string;
  }>();

  constructor(private readonly src: BoardSources) {}

  /** LATER 3126: the tables dropped, the one thing kept here that holds players' names (the scan and the weapon tables name accounts by number). */
  dropNames(): void {
    this.tables.clear();
  }

  /**
   * A board's page: `count` rows from position `from` (from 1). LCM-LB: with `weapon`, the kills board by that weapon
   * (`BOARD_WEAPON_ADAPTATION`; any other `by` is the route's 400) -- each row with `weaponKills` and `weaponHeadShots`.
   */
  board(by: BoardBy, period: BoardPeriod, from: number, count: number, nowMs: number, weapon: string | null = null): BoardAnswer {
    const byWeapon = weapon === null ? null : this.byWeapon(weapon, period, nowMs);
    const sorted = byWeapon === null ? this.sorted(by, period, nowMs) : byWeapon.map((w) => w.line);
    const top = from === 1 && count <= TOP_ROWS_WITH_MAP;
    const matches = top ? this.matches(nowMs) : [];
    const rows = sorted.slice(from - 1, from - 1 + count).map((l, i): BoardRow => {
      const w = byWeapon?.[from - 1 + i];
      return {
        ...rowOf(l, from + i), ...(top ? mapOf(topMapOf(matches, l.account)) : {}),
        ...(w ? { weaponKills: w.kills, weaponHeadShots: w.headShots } : {}),
      };
    });
    return {
      by, period, total: sorted.length, from, qualifier: byWeapon !== null ? null : isRatio(by) ? BOARD_MIN_KILLS_ADAPTATION : by === 'wl' ? BOARD_MIN_WL_GAMES_ADAPTATION : null,
      assistsSince: this.assistsSince(nowMs), winsSince: this.winsSince(nowMs), at: this.since(period, { weapons: weapon !== null }) ?? nowMs,
      ...(weapon === null ? {} : { weapon, weaponSince: this.weaponSince(nowMs) }), rows,
    };
  }

  /** LCM-LB: the weapons the kills board may be filtered by in the period (`BOARD_WEAPON_ADAPTATION`), the population's kills. */
  weapons(period: BoardPeriod, nowMs: number): WeaponsAnswer {
    const lines = new Set(this.table(period, nowMs).map((l) => l.account));
    const sums = new Map<string, number>();
    for (const w of this.weaponTable(period, nowMs)) if (lines.has(w.account)) sums.set(w.weapon, (sums.get(w.weapon) ?? 0) + w.kills);
    const weapons = [...sums].map(([weapon, kills]) => ({ weapon, kills })).sort((a, b) => b.kills - a.kills || (a.weapon < b.weapon ? -1 : a.weapon > b.weapon ? 1 : 0));
    return { period, at: this.since(period, { weapons: true }) ?? nowMs, weaponSince: this.weaponSince(nowMs), weapons };
  }

  /** The period's population with a kill with `weapon`, each with its sums, by `BOARD_WEAPON_ADAPTATION`'s order. */
  private byWeapon(weapon: string, period: BoardPeriod, nowMs: number): { line: Line; kills: number; headShots: number }[] {
    const lines = new Map(this.table(period, nowMs).map((l) => [l.account, l] as const));
    const sums = new Map<number, { line: Line; kills: number; headShots: number }>();
    for (const w of this.weaponTable(period, nowMs)) {
      const line = w.weapon === weapon ? lines.get(w.account) : undefined;
      if (!line) continue;
      const s = sums.get(w.account) ?? { line, kills: 0, headShots: 0 };
      s.kills += w.kills;
      s.headShots += w.headShots;
      sums.set(w.account, s);
    }
    return [...sums.values()].filter((s) => s.kills > 0).sort((a, b) => b.kills - a.kills || a.line.account - b.line.account);
  }

  /**
   * LCM-LB: the first counted match with a recorded weapon kill's start, or null. CRT (the release re-review): read by the
   * source's own `weaponSince` (the store's one `min()`, `BOARD_WEAPON_SINCE_SQL`) and kept as the tables are; a source
   * without it (the tests' fakes) takes all time's weapon table's least `firstAt`, as before.
   */
  private weaponSince(nowMs: number): number | null {
    const read = this.src.weaponSince;
    if (read) {
      if (this.sinceRead && nowMs - this.sinceRead.at < LEADERBOARD_CACHE_MS_ADAPTATION) return this.sinceRead.value;
      this.sinceRead = { at: nowMs, value: read() };
      return this.sinceRead.value;
    }
    let first: number | null = null;
    for (const w of this.weaponTable('all', nowMs)) if (first === null || w.firstAt < first) first = w.firstAt;
    return first;
  }

  /** A period's weapon kills, read from the period's start (`Number.MIN_SAFE_INTEGER` for all time) and kept as the tables are. */
  private weaponTable(period: BoardPeriod, nowMs: number): BoardWeaponKill[] {
    const kept = this.weaponTables.get(period);
    // HS-041: a week's or a day's from before midnight is another day's
    if (kept && nowMs - kept.at < LEADERBOARD_CACHE_MS_ADAPTATION && (period === 'all' || kept.at >= utcDayStart(nowMs))) return kept.kills;
    // LATER 879: all time's kept table is answered while its refresh runs in slices, dated by its own `at` (as `matches`)
    if (kept && period === 'all' && this.src.weaponKillsSliced && this.src.defer) { this.refreshWeapons(nowMs); return kept.kills; }
    const start = periodStart(period, nowMs);
    const kills = this.src.weaponKills(Number.isFinite(start) ? start : Number.MIN_SAFE_INTEGER);
    this.weaponTables.set(period, { at: nowMs, kills });
    return kills;
  }

  /** Each tab board's No. 1 for the period (null on an empty board), and the Score board's top 3 with their maps. */
  leaders(period: BoardPeriod, nowMs: number): LeadersAnswer {
    const boards = {} as Record<BoardTab, BoardRow | null>;
    for (const tab of BOARD_TABS) {
      const first = this.sorted(tab, period, nowMs)[0];
      boards[tab] = first ? rowOf(first, 1) : null;
    }
    const matches = this.matches(nowMs);
    const top3 = this.sorted('score', period, nowMs).slice(0, 3).map((l, i) => ({ ...rowOf(l, i + 1), ...mapOf(topMapOf(matches, l.account)) }));
    return { period, qualifier: BOARD_MIN_KILLS_ADAPTATION, at: this.since(period) ?? nowMs, boards, top3 };
  }

  /** LATER 1894 (`BOARD_CLAN_PERIOD_ADAPTATION`): the clans ranked by their members' Score over a week or a day. */
  clans(period: Exclude<BoardPeriod, 'all'>, nowMs: number, clans: readonly BoardClan[]): BoardClanRow[] {
    const score = new Map(this.table(period, nowMs).map((l) => [l.account, l.score] as const));
    const rows: BoardClanRow[] = [];
    for (const c of clans) {
      let sum = 0;
      let members = 0;
      for (const id of c.memberIds) {
        const s = score.get(id);
        if (s === undefined) continue;
        sum += s;
        members += 1;
      }
      if (members > 0) rows.push({ clanId: c.clanId, score: sum, members });
    }
    return rows.sort((a, b) => b.score - a.score || a.clanId - b.clanId);
  }

  /**
   * LATER 1894 (`BOARD_CLAN_WIN_LOSS_ADAPTATION`): each clan's wins, losses and W/L over the period's counted complete
   * matches, by clan id; a clan with no clan match has no entry. Reads the boards' one match scan (no query of its own).
   * The Codex review cx-clans item 1: `clanResults`'s, computed once per roster, period and scan (not to be mutated).
   */
  clanWinLoss(period: BoardPeriod, nowMs: number, clans: readonly BoardClan[]): Map<number, ClanWinLoss> {
    return this.clanResults(period, nowMs, clans).results;
  }

  /**
   * LATER 1894, the Codex review cx-clans item 1 (R2061 (2) (a)): the clans' W/L results (`clanWinLoss`) and all time's
   * `winsSince` from ONE pass over the match scan, kept per period and computed again only when the roster (each clan's
   * id and current members), the period's start or the scan it read changes -- so every sort and page of the Clans
   * answers shares one computation within the scan's window (before: two whole passes per uncached answer, again for
   * each page, sort or unused parameter). No store query of its own; `winsSince` is the same value `winsSince` reads.
   */
  clanResults(period: BoardPeriod, nowMs: number, clans: readonly BoardClan[]): { results: Map<number, ClanWinLoss>; winsSince: number | null } {
    const matches = this.matches(nowMs);
    const scanAt = this.scan?.at ?? null;
    const start = periodStart(period, nowMs);
    const roster = clans.map((c) => `${c.clanId}:${c.memberIds.join(',')}`).join(';');
    const kept = this.clanKept.get(period);
    if (kept && kept.matches === matches && kept.scanAt === scanAt && kept.start === start && kept.roster === roster) return kept;
    const clanOfAccount = new Map<number, number>();
    for (const c of clans) for (const id of c.memberIds) clanOfAccount.set(id, c.clanId);
    const out = new Map<number, ClanWinLoss>();
    let winsSince: number | null = null;
    for (const m of matches) {
      if (!winLossCounts(m)) continue;
      // `winsSince` (BOARD_WIN_LOSS_ADAPTATION): the first counted complete match's start, over all time
      if (winsSince === null || m.startedAt < winsSince) winsSince = m.startedAt;
      if ((m.endedAt ?? m.startedAt) < start) continue;
      // per clan: its members' distinct accounts by side, and one seat of the side to read the side's result by
      const bySide = new Map<number, Map<number, { accounts: Set<number>; seat: BoardMatch['players'][number] }>>();
      for (const p of m.players) {
        if (p.account === null || p.side === undefined || p.side === null) continue;
        const clanId = clanOfAccount.get(p.account);
        if (clanId === undefined) continue;
        const sides = bySide.get(clanId) ?? new Map();
        bySide.set(clanId, sides);
        const s = sides.get(p.side) ?? { accounts: new Set<number>(), seat: p };
        s.accounts.add(p.account);
        sides.set(p.side, s);
      }
      for (const [clanId, sides] of bySide) {
        if (sides.size !== 1) continue;   // members on two sides: a scrim, none
        const [s] = sides.values();
        if (s!.accounts.size < CLAN_MATCH_MIN_MEMBERS_ADAPTATION) continue;
        const r = resultOf(m, s!.seat);
        const e = out.get(clanId) ?? { wins: 0, losses: 0, wl: 0, games: 0 };
        e.games += 1;
        if (r > 0) e.wins += 1;
        else if (r < 0) e.losses += 1;
        e.wl = wlOf(e.wins, e.losses);
        out.set(clanId, e);
      }
    }
    const made = { results: out, winsSince, matches, scanAt, start, roster };
    this.clanKept.set(period, made);
    return made;
  }

  /**
   * LATER 1894, the Codex review cx-clans item 2 (R2061 (2) (b)): when the oldest data a clans answer reads was built --
   * all time reads the match scan only (the clans' board and records are read live at the build; not the all-time player
   * table, which the clans route never refreshes); a week or a day its period's table too (`clans`), as `since`.
   */
  clansSince(period: BoardPeriod): number | null {
    return period === 'all' ? this.scan?.at ?? null : this.since(period);
  }

  private sorted(by: BoardBy, period: BoardPeriod, nowMs: number): Line[] {
    const lines = this.table(period, nowMs);
    // BOARD_MIN_KILLS_ADAPTATION; BOARD_ASSISTS_POPULATION_ADAPTATION; BOARD_MIN_WL_GAMES_ADAPTATION (`onBoard`)
    return lines.filter((l) => onBoard(l, by)).sort((a, b) => valueOf(b, by) - valueOf(a, by) || a.account - b.account);
  }

  /**
   * LUI-13 (`BOARD_POSITIONS_ADAPTATION`): `accountId`'s place and each board's total, every board and period -- what
   * `board` would answer that account, by `sorted`'s order (the value descending, a tie by the account id ascending).
   * Counted off the period tables the boards keep (`table`: built only where a board page would build it, at most once
   * a `LEADERBOARD_CACHE_MS_ADAPTATION`), never sorted, copied or kept: one pass a board over the period's lines. The
   * account is the caller's to name (the route's session, never a query); a board it has no row on, null. The set is the
   * public board's own, in its order: the table's lines are `ladder.board()`'s (rated once, the banned out, OT.R33's
   * `rankLadder`), a period's those active in it, then `onBoard`; the route pages it from any position, so no row is cut
   * off and `pos` is the row a visitor reaches by paging, `total` the board's `total`.
   */
  positions(accountId: number, nowMs: number): BoardPositionsAnswer {
    const boards = Object.fromEntries(BOARD_BYS.map((by) => [by, {}])) as BoardPositionsAnswer['boards'];
    for (const period of BOARD_PERIODS) {
      const lines = this.table(period, nowMs);
      const mine = lines.find((l) => l.account === accountId);
      for (const by of BOARD_BYS) {
        if (mine === undefined || !onBoard(mine, by)) { boards[by][period] = null; continue; }
        const value = valueOf(mine, by);
        let ahead = 0;
        let total = 0;
        for (const l of lines) {
          if (!onBoard(l, by)) continue;
          total += 1;
          const v = valueOf(l, by);
          if (v > value || (v === value && l.account < accountId)) ahead += 1;
        }
        boards[by][period] = { pos: ahead + 1, total };
      }
    }
    const at = BOARD_PERIODS.map((p) => this.since(p)).filter((t): t is number => t !== null);
    return { at: at.length > 0 ? Math.min(...at) : nowMs, boards };
  }

  private assistsSince(nowMs: number): number | null {
    let first: number | null = null;
    // BOARD_ASSISTS_COUNTED_ADAPTATION: the first match whose assists a board sums, so no "since" before any counted assist
    for (const m of this.matches(nowMs)) if (m.assistsTracked && m.counted && (first === null || m.startedAt < first)) first = m.startedAt;
    return first;
  }

  /** LATER 1798 stage 6 (`BOARD_WIN_LOSS_ADAPTATION`): the first counted complete match's start, so no "since" before any counted result. */
  winsSince(nowMs: number): number | null {
    let first: number | null = null;
    for (const m of this.matches(nowMs)) if (winLossCounts(m) && (first === null || m.startedAt < first)) first = m.startedAt;
    return first;
  }

  /** HS-041: `warm` was called: every scan is read in slices from then on. */
  private warmed = false;
  /** HS-041: everyone waiting for the scan being read (`BoardScanPending`), one promise; null with nobody. */
  private waiting: { done: Promise<void>; kept: () => void; failed: (error: unknown) => void } | null = null;

  /** HS-041: whether the kept scan may still be answered while it is read again: of today (UTC), under BOARD_SCAN_STALE_MS_ADAPTATION old. */
  private servable(nowMs: number): boolean {
    return this.scan !== null && this.scan.at >= utcDayStart(nowMs) && nowMs - this.scan.at < BOARD_SCAN_STALE_MS_ADAPTATION;
  }

  /** The match scan's rows; HS-041: throws `BoardScanPending` when none kept may be answered and one is read in slices. */
  private matches(nowMs: number): BoardMatch[] {
    const servable = this.servable(nowMs);
    if (this.scan && servable && nowMs - this.scan.at < LEADERBOARD_CACHE_MS_ADAPTATION) return this.scan.matches;
    // LATER 1990 (3): a kept scan is answered while its refresh runs in slices -- dated by its own `at`, so no answer
    // says it is newer than it is; only the first match scan of boards never warmed runs whole
    if ((this.scan || this.warmed) && this.src.matchesSliced && this.src.defer) {
      this.refresh(nowMs);
      if (this.scan && servable) return this.scan.matches;
      throw this.pending();
    }
    this.scan = { at: nowMs, matches: this.src.matches() };
    return this.scan.matches;
  }

  /** HS-041: the wait for the scan under way, shared by all who ask before it ends. */
  private pending(): BoardScanPending {
    if (this.waiting === null) {
      let kept = (): void => {};
      let failed = (_error: unknown): void => {};
      const done = new Promise<void>((ok, no) => { kept = ok; failed = no; });
      done.catch(() => {});                                            // a caller that does not wait is no unhandled rejection
      this.waiting = { done, kept, failed };
    }
    return new BoardScanPending(this.waiting.done);
  }

  /**
   * LATER 1990 (3), the review's F3: the first scan begun in slices at the boards' start, so the first ask after central's
   * restart need not run it whole. HS-041: an ask before it ends waits for it, and boards once warmed never read the
   * matches whole (a match scan that failed is begun again in slices by
   * the next ask). Nothing without the sliced source.
   */
  warm(nowMs: number): void {
    this.warmed = true;
    if (!this.scan && this.src.matchesSliced && this.src.defer) this.refresh(nowMs);
    if (!this.weaponTables.has('all') && this.src.weaponKillsSliced && this.src.defer) this.refreshWeapons(nowMs);   // LATER 879
  }

  /** LATER 879: all time's weapon table under refresh. */
  private refreshingWeapons = false;

  /** LATER 879: `refresh`'s rules over `WeaponScanRun`: one at a time, a slice a turn, never over a newer whole read. */
  private refreshWeapons(startedAt: number): void {
    if (this.refreshingWeapons) return;
    this.refreshingWeapons = true;
    const run = this.src.weaponKillsSliced!();
    const turn = (): void => {
      let done: BoardWeaponKill[] | null;
      try { done = run.step(); } catch (e) {
        this.refreshingWeapons = false;
        this.src.log?.({ level: 'warn', msg: 'board scan refresh failed', error: e instanceof Error ? e.message : String(e) });
        return;
      }
      if (done === null) { this.src.defer!(turn); return; }
      const kept = this.weaponTables.get('all');
      if (!kept || kept.at <= startedAt) this.weaponTables.set('all', { at: startedAt, kills: done });
      this.refreshingWeapons = false;
    };
    this.src.defer!(turn);
  }

  /** LATER 1990 (3): the slices' refresh under way, if any. */
  private refreshing = false;

  /** LATER 1990 (3): one refresh at a time, a slice a turn; a throw ends it with the kept rows (the next lapsed ask retries). */
  private refresh(startedAt: number): void {
    if (this.refreshing) return;
    this.refreshing = true;
    const run = this.src.matchesSliced!();
    const ended = (error?: unknown): void => {                         // HS-041: everyone waiting for it told, once
      const w = this.waiting;
      this.refreshing = false;
      this.waiting = null;
      if (error === undefined) w?.kept(); else w?.failed(error);
    };
    const turn = (): void => {
      let done: BoardMatch[] | null;
      try { done = run.step(); } catch (e) {
        ended(e ?? new Error('the match scan failed'));
        this.src.log?.({ level: 'warn', msg: 'board scan refresh failed', error: e instanceof Error ? e.message : String(e) });   // the review's F2
        return;
      }
      if (done === null) { this.src.defer!(turn); return; }
      // the review's F3: a warm that ends after a newer whole scan does not replace it
      if (!this.scan || this.scan.at <= startedAt) this.scan = { at: startedAt, matches: done };
      ended();
    };
    this.src.defer!(turn);
  }

  /**
   * LCM-13 (`LEADERBOARD_ONE_WINDOW_ADAPTATION`): when the oldest data a period's answers read was built -- its table's
   * (itself no newer than the match scan it was built from) and the match scan's; null before either was built. LCM-LB:
   * a weapon answer's (`weapons`) also its period's weapon table and all time's (`weaponSince`).
   */
  since(period: BoardPeriod, o: { weapons?: boolean } = {}): number | null {
    const sinceAt = this.src.weaponSince ? this.sinceRead?.at : this.weaponTables.get('all')?.at;   // CRT: weaponSince's own read
    const weapons = o.weapons === true ? [this.weaponTables.get(period)?.at, sinceAt] : [];
    const at = [this.tables.get(period)?.at, this.scan?.at, ...weapons].filter((t): t is number => t !== undefined);
    return at.length > 0 ? Math.min(...at) : null;
  }

  private table(period: BoardPeriod, nowMs: number): Line[] {
    const kept = this.tables.get(period);
    const today = utcDayStart(nowMs);
    const own = kept !== undefined && kept.day === today;              // HS-041: never served as another day's
    if (own && nowMs - kept.at < LEADERBOARD_CACHE_MS_ADAPTATION) return kept.lines;
    // LATER 1990 (3), the review's F1: while a refresh runs, a table built from the kept scan is kept -- rebuilding it
    // would read the same rows again at every ask (its date stays the scan's, so it says no more than before)
    if (own && this.servable(nowMs) && this.refreshing && kept.scanAt !== null && kept.scanAt === (this.scan?.at ?? null)) return kept.lines;
    const lines = this.build(period, nowMs);
    // LCM-13: the table dated by the match scan it read when that is older, so it never outlives the scan's window
    this.tables.set(period, { at: Math.min(nowMs, this.scan?.at ?? nowMs), lines, scanAt: this.scan?.at ?? null, day: today });
    return lines;
  }

  private build(period: BoardPeriod, nowMs: number): Line[] {
    const matches = this.matches(nowMs);                               // first: nothing else is read for an ask that must wait (HS-041)
    const ladder = this.src.ladder.board();
    const total = ladder.length;
    const start = periodStart(period, nowMs);
    const lines = new Map<number, Line>();
    const active = new Set<number>();
    for (const e of ladder) {
      const r = e.record;
      const all = period === 'all';
      lines.set(e.accountId, {
        account: e.accountId, name: capName(e.name), clan: clanOf(r.clanTag), medal: medalOf(e.position, total),
        score: all ? r.rating : 0, kills: all ? r.kills : 0, deaths: all ? r.deaths : 0, headShots: all ? r.headShots : 0,
        hitPct: all ? r.hitPercent & 0x7f : 0, plants: all ? r.bombsPlanted : 0, defuses: all ? r.bombsDefused : 0,
        rescues: all ? r.hostagesRescued + r.vipsRescued : 0, assists: 0, assistGames: 0, timeSec: all ? r.secondsPlayed : 0,
        games: all ? r.games & 0x3fffff : 0, respawnKills: 0, rounds: all ? { won: r.roundsWon, lost: r.roundsLost } : null,
        wins: 0, losses: 0, wlGames: 0,
      });
    }
    if (period !== 'all') {
      this.src.fold.advance();
      const hits = new Map<number, { sum: number; n: number }>();
      for (const f of this.src.fold.window(start)) {
        const l = lines.get(f.account);
        if (!l) continue;
        active.add(f.account);
        if (f.kind === 'round') { l.score += f.rating; continue; }
        l.kills += f.kills; l.deaths += f.deaths; l.headShots += f.headShots; l.plants += f.bombsPlanted; l.defuses += f.bombsDefused;
        l.rescues += f.hostagesRescued + f.vipsRescued; l.timeSec += f.secondsPlayed; l.games += 1;
        if (f.hitPercent !== null) {
          const h = hits.get(f.account) ?? { sum: 0, n: 0 };
          h.sum += f.hitPercent;
          h.n += 1;
          hits.set(f.account, h);
        }
      }
      for (const [account, h] of hits) lines.get(account)!.hitPct = Math.round(h.sum / h.n);
    }
    for (const m of matches) {
      if ((m.endedAt ?? m.startedAt) < start) continue;
      const resulted = new Set<number>();   // BOARD_WIN_LOSS_ADAPTATION: once an account a match, by its first seat
      for (const p of m.players) {
        const l = p.account === null ? undefined : lines.get(p.account);
        if (!l) continue;
        // LCM-LB (gap B): a match puts an account on a period only when it counts towards a board -- counted (the fold's
        // own entries put it there too), or MS.R5's respawn match for Respawn kills (BOARD_POPULATION_ADAPTATION)
        if (m.counted || m.respawnCounted) active.add(l.account);
        if (m.assistsTracked && m.counted) { l.assists += p.assists; l.assistGames += 1; }   // BOARD_ASSISTS_COUNTED_ADAPTATION
        if (m.respawnCounted) l.respawnKills += p.kills;
        if (winLossCounts(m) && !resulted.has(l.account)) {
          resulted.add(l.account);
          l.wlGames += 1;
          const r = resultOf(m, p);
          if (r > 0) l.wins += 1;
          else if (r < 0) l.losses += 1;
        }
      }
    }
    return period === 'all' ? [...lines.values()] : [...lines.values()].filter((l) => active.has(l.account));
  }
}

/** DAY-VARIANT-STATS: a top map -- its stem and, for a variant's, the variant. */
interface TopMap { stem: string; variant?: MapVariant }

/** DAY-VARIANT-STATS: a board match's `variant` from its row (`matchVariantOf`), no key for a plain match. */
function variantOf(m: Pick<MatchRow, 'map' | 'settings'>): { variant?: MapVariant } {
  const v = matchVariantOf(m.map, m.settings?.['variant']);
  return v === null ? {} : { variant: v };
}

/**
 * `BOARD_TOP_MAP_ADAPTATION`: the account's most-played `MP<n>` stem over the match rows, or null. DAY-VARIANT-STATS: a
 * stem's variant counted as its own map (the key the stem, then ' day'), a tie by that key ascending (the plain stem first).
 */
function topMapOf(matches: readonly BoardMatch[], account: number): TopMap | null {
  const counts = new Map<string, { top: TopMap; n: number }>();
  for (const m of matches) {
    if (m.map === null || !MAP_STEM.test(m.map)) continue;
    const n = m.players.filter((p) => p.account === account).length;
    if (n === 0) continue;
    const key = m.variant === undefined ? m.map : `${m.map} ${m.variant}`;
    const had = counts.get(key);
    if (had) had.n += n; else counts.set(key, { top: m.variant === undefined ? { stem: m.map } : { stem: m.map, variant: m.variant }, n });
  }
  let best: string | null = null;
  for (const [key, { n }] of counts) if (best === null || n > counts.get(best)!.n || (n === counts.get(best)!.n && key < best)) best = key;
  return best === null ? null : counts.get(best)!.top;
}
