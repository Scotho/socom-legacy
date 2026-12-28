/**
 * LATER 1798 stage 1 (the leaderboards refactor; product track, OT.R53, a browser adaptation throughout): the one typed
 * client of central's public `/api/ladder/*` routes (`central/src/leaderboardHttp.ts`, `central/src/stats/boards.ts`).
 * The wire types are the page's earlier hand copy (`leaderboardPage.ts` before 1798), with the drift its Understand
 * found put right (`at` on `/leaders` and `/weapons`; `/find`'s answer typed). It changes nothing central serves.
 *
 * A leaf module (no imports), so the stats pages' allowed-imports pin (`test/statsPages.test.ts`) still holds them away
 * from every game module.
 */

/** The boards central serves (`central/src/stats/boards.ts` `BOARD_BYS`; LATER 1798 stage 6: + `wins`, `wl`). */
export type BoardBy = 'score' | 'kills' | 'kd' | 'hs' | 'hit' | 'objectives' | 'plants' | 'defuses' | 'rescues' | 'assists' | 'time' | 'games' | 'respawnKills' | 'wins' | 'wl';
/** The periods central serves (`BOARD_PERIODS`). */
export type BoardPeriod = 'all' | 'week' | 'day';
/** LCM.R13: the five boards of the control bar, whose No. 1 `/leaders` answers. */
export type BoardTab = 'score' | 'kills' | 'kd' | 'hs' | 'objectives';

/** One row of a board, as central serves it (`BoardRow`). */
export interface BoardRow {
  pos: number; name: string; clan: string | null; medal: number | null;
  score: number; kills: number; deaths: number; kd: number; hsPct: number; hitPct: number; plants: number; defuses: number; rescues: number;
  objectives: number; assists: number; timeSec: number; games: number; respawnKills: number;
  /**
   * LCM-LB: the counted games `assists` is over (central's `BOARD_ASSISTS_COUNTED_ADAPTATION`). This and the rounds are
   * absent from a central older than the page (the two deploy apart): the count then said plainly, the rounds a dash.
   */
  assistGames?: number;
  /** LCM-LB: the record's rounds won and lost, all time only (null a week or a day). */
  roundsWon?: number | null; roundsLost?: number | null;
  /** LCM-LB: a first page of 3 or fewer only -- the most played map's stem and its display name. */
  topMap?: string | null; topMapName?: string | null;
  /** DAY-STILLS (a browser adaptation): the top map's variant where it is one (central's `topMapVariant`); its still asked. */
  topMapVariant?: import('@s2u/archive/mapNames').MapVariant;
  /** LCM-LB: a weapon board's rows only -- the kills and head shots with that weapon. */
  weaponKills?: number; weaponHeadShots?: number;
  /**
   * LATER 1798 stage 6: the period's counted complete matches won and lost, and W/L (central's `BOARD_WIN_LOSS_ADAPTATION`,
   * `BOARD_WL_RATIO_ADAPTATION`). Absent from a central older than the page (the two deploy apart): each then a dash.
   */
  wins?: number; losses?: number; wl?: number;
  /** LATER 1798 stage 2b: NOT SERVED YET -- the player's most used weapon, read when present, else a dash. */
  topWeapon?: string | null;
}

/** `/api/ladder/board`'s answer. */
export interface BoardAnswer {
  by: BoardBy; period: BoardPeriod; total: number; from: number; qualifier: number | null; assistsSince: number | null; rows: BoardRow[];
  /** LCM-LB: when the oldest data the answer read was read (central's `at`). */
  at?: number;
  /** LCM-LB: a weapon board's only -- the weapon as recorded, and the first recorded match's start. */
  weapon?: string; weaponSince?: number | null;
  /** LATER 1798 stage 6: the first counted complete match's start (all time's W/L is counted from it); absent from an older central. */
  winsSince?: number | null;
}

/** LATER 1798 stage 6: one row of `/api/ladder/clans` -- the clans' board as the ladder ranks it (central's `LEADERBOARD_CLANS_ADAPTATION`). */
export interface ClanRow {
  pos: number; tag: string | null; name: string; members: number; score: number;
  /** LATER 1894: the clan's wins, losses, W/L and clan matches over the period (central's `BOARD_CLAN_WIN_LOSS_ADAPTATION`); absent from an older central. */
  wins?: number; losses?: number; wl?: number; games?: number;
}
/** LATER 1894: the Clans tab's sorts (central's `CLAN_BYS`): `score` the board's own order. */
export type ClanBy = 'score' | 'wins' | 'wl';
/** LATER 1798 stage 6: `/api/ladder/clans`' answer, paged as `/page` (LATER 1894: all time the ladder's, a week or a day central's fold). */
export interface ClansAnswer {
  total: number; from: number; count: number; rows: ClanRow[];
  /** LATER 1894: the sort it answers, W/L's clan-match minimum (null otherwise) and the first counted complete match's start; absent from an older central. */
  by?: ClanBy; qualifier?: number | null; winsSince?: number | null;
}

/** `/api/ladder/leaders`' answer: each tab's No. 1 for the period, and the ladder's top 3 with their maps. */
export interface LeadersAnswer {
  period: BoardPeriod; qualifier: number; at?: number;
  boards: Record<BoardTab, BoardRow | null>;
  top3: (BoardRow & { topMap: string | null; topMapName?: string | null })[];
}

/** LCM-LB: `/weapons`' answer -- the period's weapons with kills, kills descending (central's `WeaponsAnswer`). */
export interface WeaponsAnswer { period: BoardPeriod; at?: number; weaponSince: number | null; weapons: { weapon: string; kills: number }[] }

/** `/api/ladder/find`'s answer: the ladder position (Score, all time) and the first position of central's page of 25 holding it. */
export interface FindAnswer { pos: number; from: number }

/** What the page asks central: a route's status and its parsed body. A thrown error is a failed ask. */
export type LadderFetch = (url: string) => Promise<{ status: number; body: unknown }>;

/** LCM-11b: central's public routes, at the site's origin (nginx proxies `/api/ladder/`, `/api/maps/`, `/api/medals/`). */
export const LADDER_API_BASE_ADAPTATION = '/api/';
/** LCM.R11: a board page's rows, the owner's choice over the original's 14 (central's `LEADERBOARD_PAGE_SIZE_ADAPTATION`). */
const DEFAULT_COUNT = 25;

/** `/api/ladder/board`'s URL for a page of a board; LCM-LB: with `weapon`, the kills board by that weapon. */
export function boardUrl(by: BoardBy, period: BoardPeriod, from: number, count: number = DEFAULT_COUNT, weapon: string | null = null, api: string = LADDER_API_BASE_ADAPTATION): string {
  return `${api}ladder/board?by=${by}&period=${period}&from=${from}&count=${count}${weapon === null ? '' : `&weapon=${encodeURIComponent(weapon)}`}`;
}
/** `/api/ladder/leaders`' URL for a period. */
export function leadersUrl(period: BoardPeriod, api: string = LADDER_API_BASE_ADAPTATION): string {
  return `${api}ladder/leaders?period=${period}`;
}
/** LCM-LB: `/api/ladder/weapons`' URL for a period. */
export function weaponsUrl(period: BoardPeriod, api: string = LADDER_API_BASE_ADAPTATION): string {
  return `${api}ladder/weapons?period=${period}`;
}
/**
 * LATER 1798 stage 6: `/api/ladder/clans`' URL for a page of the clans' board. LATER 1894: a week or a day adds its
 * `period=`; all time names none (central's default), so its URL is as before. LATER 1894: a sort but Score adds `by=`.
 */
export function clansUrl(from: number, count: number = DEFAULT_COUNT, api: string = LADDER_API_BASE_ADAPTATION, period: BoardPeriod = 'all', by: ClanBy = 'score'): string {
  return `${api}ladder/clans?from=${from}&count=${count}${period === 'all' ? '' : `&period=${period}`}${by === 'score' ? '' : `&by=${by}`}`;
}
/** `/api/ladder/find`'s URL for a name. */
export function findUrl(name: string, api: string = LADDER_API_BASE_ADAPTATION): string {
  return `${api}ladder/find?name=${encodeURIComponent(name)}`;
}

/** An answer the page cannot use: not a 200, or a body that is not a JSON object. `status` is what central said. */
export class LadderAnswerError extends Error {
  override readonly name = 'LadderAnswerError';
  constructor(readonly status: number, message = `ladder answer ${status}`) { super(message); }
}

/** The browser's fetch, JSON accepted; a body that is not JSON is read as none. */
export async function defaultLadderFetch(url: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  let body: unknown = null;
  try { body = await res.json(); } catch { /* a body that is not JSON: none */ }
  return { status: res.status, body };
}

function ok<T>(r: { status: number; body: unknown }): T {
  if (r.status !== 200 || typeof r.body !== 'object' || r.body === null) throw new LadderAnswerError(r.status);
  return r.body as T;
}

export interface BoardAsk { by: BoardBy; period: BoardPeriod; from: number; count?: number; weapon?: string | null }
/** LATER 1798 stage 6: a page of the clans' board. */
export interface ClansAsk { from: number; count?: number; /** LATER 1894: default all time. */ period?: BoardPeriod; /** LATER 1894: default Score. */ by?: ClanBy }

export interface LadderClient {
  board(ask: BoardAsk): Promise<BoardAnswer>;
  leaders(period: BoardPeriod): Promise<LeadersAnswer>;
  weapons(period: BoardPeriod): Promise<WeaponsAnswer>;
  /** The ladder position of `name` (Score, all time); null when no ranked player has that name (central's 404). */
  find(name: string): Promise<FindAnswer | null>;
  /** LATER 1798 stage 6: a page of the clans' board. */
  clans(ask: ClansAsk): Promise<ClansAnswer>;
}

/** The typed client over `fetchJson` (default the browser's), at the API base `api` (ending in `/`). */
export function ladderClient(fetchJson: LadderFetch = defaultLadderFetch, api: string = LADDER_API_BASE_ADAPTATION): LadderClient {
  return {
    board: async (a) => ok<BoardAnswer>(await fetchJson(boardUrl(a.by, a.period, a.from, a.count ?? DEFAULT_COUNT, a.weapon ?? null, api))),
    leaders: async (p) => ok<LeadersAnswer>(await fetchJson(leadersUrl(p, api))),
    weapons: async (p) => ok<WeaponsAnswer>(await fetchJson(weaponsUrl(p, api))),
    find: async (name) => {
      const r = await fetchJson(findUrl(name, api));
      if (r.status === 404) return null;
      const found = ok<FindAnswer>(r);
      if (!Number.isInteger(found.pos) || found.pos < 1) throw new LadderAnswerError(r.status, 'bad find answer');
      return found;
    },
    clans: async (a) => ok<ClansAnswer>(await fetchJson(clansUrl(a.from, a.count ?? DEFAULT_COUNT, api, a.period ?? 'all', a.by ?? 'score'))),
  };
}
