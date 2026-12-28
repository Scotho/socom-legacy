/**
 * LATER 1798 stage 2b (product track, OT.R53; a browser adaptation throughout): the leaderboard's words and figures,
 * pure -- the boards in the rail's order and their labels (LCM.R13), the periods, each board's value as the page writes
 * it, the W / L / W/L figures (LATER 1798 stage 6: as central serves them, a dash only for a row without them), the Clans
 * tab, and whose ranking a board is (LCM.R12). Nothing here is the game's: these are how our site names and writes a board.
 */
import type { BoardBy, BoardPeriod, BoardRow, BoardTab, ClanBy } from './api';
import { accText, hsText, int, kdText } from '../site/statFormat';

/** LCM.R11: the rows of a page, the owner's choice over the original's 14 (central's `LEADERBOARD_PAGE_SIZE_ADAPTATION`). */
export const LEADERBOARD_PAGE_SIZE_ADAPTATION = 25;
/** LCM.R11: the list starts at No. 4 -- Nos. 1 to 3 are the cards. */
export const LEADERBOARD_FIRST_ROW_ADAPTATION = 4;
/** LCM.R11: how many cards head the page. */
export const LEADERBOARD_TOP_CARDS_ADAPTATION = 3;
/** LCM.R12: the ratio boards' kill qualifier until `/leaders` answers its own (central's `BOARD_MIN_KILLS_ADAPTATION`). */
export const LEADERBOARD_MIN_KILLS_ADAPTATION = 100;
/** LATER 1798 stage 6: the W/L board's games qualifier until its answer says its own (central's `BOARD_MIN_WL_GAMES_ADAPTATION`). */
export const LEADERBOARD_MIN_WL_GAMES_ADAPTATION = 25;
/** LATER 1798 stage 6: the Clans tab's first row -- the clans' list has no cards, so its pages run 1, 26, 51 ... */
export const LEADERBOARD_CLANS_FIRST_ROW_ADAPTATION = 1;
/** LATER 1894: the Clans tab's W/L sort's clan-match minimum until its answer says its own (central's `CLAN_MIN_WL_GAMES_ADAPTATION`). */
export const LEADERBOARD_CLAN_MIN_WL_GAMES_ADAPTATION = 10;
/** LATER 1894: the fewest current members on one side that make a match the clan's, for the Clans tab's note (central's
 * `CLAN_MATCH_MIN_MEMBERS_ADAPTATION`; a label only -- central counts). */
export const LEADERBOARD_CLAN_MATCH_MIN_MEMBERS_ADAPTATION = 2;
/** LATER 1894: the Clans tab's sorts in the order Square walks them (the column heads ask any one). */
export const CLAN_SORTS: readonly ClanBy[] = ['score', 'wins', 'wl'];
/** LATER 1894: the sort after `by` as Square walks them, round again. */
export const nextClanSort = (by: ClanBy): ClanBy => CLAN_SORTS[(CLAN_SORTS.indexOf(by) + 1) % CLAN_SORTS.length]!;

/** A board column of the old table: a `BoardRow` field; kept as the column-to-board map's keys. */
export type Column = 'score' | 'kills' | 'deaths' | 'kd' | 'hsPct' | 'hitPct' | 'objectives' | 'plants' | 'defuses' | 'rescues' | 'assists' | 'timeSec' | 'games' | 'respawnKills' | 'wins' | 'wl';

/** LCM.R13: each sortable figure and the board its column head asks; deaths is no board, so it sorts nothing. */
export const COLUMN_BOARDS_ADAPTATION: Readonly<Partial<Record<Column, BoardBy>>> = {
  score: 'score', kills: 'kills', kd: 'kd', hsPct: 'hs', hitPct: 'hit', objectives: 'objectives', plants: 'plants', defuses: 'defuses',
  rescues: 'rescues', assists: 'assists', timeSec: 'time', games: 'games', respawnKills: 'respawnKills', wins: 'wins', wl: 'wl',
};

/** LATER 1798 stage 6: what a rail row shows -- a players' board, or the Clans tab (`/api/ladder/clans`; LATER 1894: each period). */
export type RailBy = BoardBy | 'clans';
/** One row of the rail: a board, its label, its short column head, and whether it is one of the five tabs (`/leaders`). */
export interface RailBoard { by: RailBy; label: string; head: string; tab: boolean }

/** LCM.R13: the five tab boards, whose No. 1 `/leaders` answers. */
export const TABS: readonly RailBoard[] = [
  { by: 'score', label: 'Score', head: 'Score', tab: true }, { by: 'kills', label: 'Kills', head: 'Kills', tab: true },
  { by: 'kd', label: 'K/D', head: 'K/D', tab: true }, { by: 'hs', label: 'HS %', head: 'HS %', tab: true },
  { by: 'objectives', label: 'Objectives', head: 'Obj.', tab: true },
];
/** LCM.R13: the other boards central serves, the rail's "More" group (LATER 1798 stage 6: + Wins and W/L). */
export const MORE: readonly RailBoard[] = [
  { by: 'hit', label: 'Accuracy', head: 'Acc. %', tab: false }, { by: 'plants', label: 'Plants', head: 'Plants', tab: false },
  { by: 'defuses', label: 'Defuses', head: 'Defuses', tab: false }, { by: 'rescues', label: 'Rescues', head: 'Rescues', tab: false },
  { by: 'assists', label: 'Assists', head: 'Assists', tab: false }, { by: 'time', label: 'Time played', head: 'Time', tab: false },
  { by: 'games', label: 'Games', head: 'Games', tab: false }, { by: 'respawnKills', label: 'Respawn kills', head: 'Resp. kills', tab: false },
  { by: 'wins', label: 'Wins', head: 'Wins', tab: false }, { by: 'wl', label: 'W/L', head: 'W/L', tab: false },
];
/** LATER 1798 stage 6 (the owner's "Clans: Yes, in v0.4.35"): the Clans tab, the rail's last group. */
export const CLANS: readonly RailBoard[] = [{ by: 'clans', label: 'Clans', head: 'Score', tab: false }];
/** The rail in its order: the tabs, then More, then Clans (L1 / R1 walk it, wrapping). */
export const RAIL: readonly RailBoard[] = [...TABS, ...MORE, ...CLANS];
export const BOARD_BYS: readonly RailBy[] = RAIL.map((b) => b.by);

export const PERIODS: readonly { period: BoardPeriod; label: string }[] = [
  { period: 'all', label: 'All time' }, { period: 'week', label: 'This week' }, { period: 'day', label: 'Today' },
];

export const railOf = (by: RailBy): RailBoard => RAIL.find((b) => b.by === by) ?? RAIL[0]!;
export const periodLabel = (p: BoardPeriod): string => PERIODS.find((x) => x.period === p)?.label ?? 'All time';
export const isRatio = (by: RailBy): boolean => by === 'kd' || by === 'hs' || by === 'hit';
/**
 * LCM.R12: Score over all time (all weapons) is the game's own Player Ranking, and (LATER 1798 2c) the Clans tab is the
 * game's own CLAN RANKING (central `ladder.ts` `clanBoard`) over all time; every other board and period is ours (LATER 1894: the Clans tab's week and day).
 * LATER 1894, the Codex review cx-clans item 3: on the Clans tab, by the sort central ANSWERED (`clanSort`; an older
 * central's answer without `by` is Score) -- Score keeps the game's ranking, W and W/L are ours (BOARD_CLAN_WIN_LOSS_ADAPTATION).
 */
export const isGameRanking = (by: RailBy, period: BoardPeriod, weapon: string | null, clanSort: ClanBy = 'score'): boolean =>
  (by === 'score' || (by === 'clans' && clanSort === 'score')) && period === 'all' && weapon === null;

/** Time played, "2h 03m". */
export const timeText = (sec: number): string => {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${h.toLocaleString('en-US')}h ${String(m).padStart(2, '0')}m`;
};

/** A board's figure for a row; with a weapon, the kills with it. An assist board's player with no counted game, a dash. */
export function boardValue(by: BoardBy, r: BoardRow, weapon: string | null = null): string {
  if (weapon !== null) return int(r.weaponKills ?? 0);
  switch (by) {
    case 'score': return int(r.score);
    case 'kills': return int(r.kills);
    case 'kd': return kdText(r.kd);
    case 'hs': return hsText(r.hsPct);
    case 'hit': return accText(r.hitPct);
    case 'objectives': return int(r.objectives);
    case 'plants': return int(r.plants);
    case 'defuses': return int(r.defuses);
    case 'rescues': return int(r.rescues);
    case 'assists': return r.assistGames === 0 ? '–' : int(r.assists);
    case 'time': return timeText(r.timeSec);
    case 'games': return int(r.games);
    case 'respawnKills': return int(r.respawnKills);
    case 'wins': return wlOf(r).w;
    case 'wl': return wlOf(r).ratio;
  }
}

/** The board's column head ("Score", "M4A1 kills"). */
export const boardHead = (by: RailBy, weapon: string | null): string => (weapon !== null ? `${weapon} kills` : railOf(by).head);

/** The dash a figure a row does not carry shows. */
export const DASH = '–';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * W, L and W/L as central serves them (LATER 1798 stage 6: `wins`, `losses`, `wl`); a row without them -- an older
 * central -- a dash each. `pct` the share won, for the bar (none with no win or loss). LATER 1894: a clan's row too.
 */
export function wlOf(r: { wins?: number; losses?: number; wl?: number }): { w: string; l: string; ratio: string; pct: number | null } {
  if (!isNum(r.wins) || !isNum(r.losses)) return { w: DASH, l: DASH, ratio: DASH, pct: null };
  const games = r.wins + r.losses;
  return { w: int(r.wins), l: int(r.losses), ratio: isNum(r.wl) ? r.wl.toFixed(2) : DASH, pct: games > 0 ? (100 * r.wins) / games : null };
}

/** LATER 1798 stage 6: "since 2026-11-03" -- the first counted match all time's W/L is from (`winsSince`, UTC); none, null. */
export const sinceText = (ms: number | null | undefined): string | null => (isNum(ms) ? `since ${new Date(ms).toISOString().slice(0, 10)}` : null);

/** The two figures beside W / L / W/L: K/D and Games, each swapped for its partner on its own board. */
export function partners(by: RailBy): { kd: { head: string; by: BoardBy; fmt: (r: BoardRow) => string }; g: { head: string; by: BoardBy; fmt: (r: BoardRow) => string } } {
  return {
    kd: by === 'kd' ? { head: 'Kills', by: 'kills', fmt: (r) => int(r.kills) } : { head: 'K/D', by: 'kd', fmt: (r) => kdText(r.kd) },
    g: by === 'games' ? { head: 'Score', by: 'score', fmt: (r) => int(r.score) } : { head: 'Games', by: 'games', fmt: (r) => int(r.games) },
  };
}

/** A tab's No. 1 value as the rail says it. */
export const tabValue = (tab: BoardTab, r: BoardRow): string => boardValue(tab, r);

/** "just now", "12 min ago", "3 h ago": the age of an answer. */
export function ago(ms: number): string {
  const m = Math.round(Math.max(0, ms) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

/** The first position of the list's page that holds `pos` (a card's position: the first page). */
export function pageFromForPos(pos: number): number {
  if (pos < LEADERBOARD_FIRST_ROW_ADAPTATION) return LEADERBOARD_FIRST_ROW_ADAPTATION;
  return LEADERBOARD_FIRST_ROW_ADAPTATION + LEADERBOARD_PAGE_SIZE_ADAPTATION * Math.floor((pos - LEADERBOARD_FIRST_ROW_ADAPTATION) / LEADERBOARD_PAGE_SIZE_ADAPTATION);
}

/**
 * Every page's first position for a board of `total` rows: 4, 29, 54 ... (none when the cards hold them all); LATER 1798
 * stage 6: from `first` -- the Clans tab's 1, 26, 51 ...
 */
export function pageStarts(total: number, first: number = LEADERBOARD_FIRST_ROW_ADAPTATION): number[] {
  const out: number[] = [];
  for (let at = first; at <= total; at += LEADERBOARD_PAGE_SIZE_ADAPTATION) out.push(at);
  return out;
}
