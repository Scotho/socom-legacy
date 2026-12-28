/**
 * LCM-11a (the LIVE cards plan; LCM.R10-R14; product track, OT.R53: a labelled adaptation that reads central and changes
 * nothing the game does): the leaderboard's public read-only routes, under `/api/ladder/` beside `/api/ladder` and
 * `/api/ladder/top.png` (which stay `lobbyLinkHttp.ts`'s, mounted before this handler). CORS `*` and a limiter of
 * `/api/ladder`'s bound (`LOBBY_LINK_RATE_ADAPTATION`: 30 requests per 10 s per address, its own window); each answer
 * kept `LEADERBOARD_CACHE_MS_ADAPTATION` from the oldest data it read (LCM-13, `LEADERBOARD_ONE_WINDOW_ADAPTATION`) and
 * served `LEADERBOARD_CACHE_CONTROL_ADAPTATION`. LATER 3126: a deletion drops what is kept here with players' names, so a
 * deleted player's is never sent after it, and a copy already sent lives out its 60 s at most.
 *
 * - `GET /api/ladder/board?by=&period=&from=&count=&weapon=` -- a board's page (`Boards.board`, `stats/boards.ts`): `by`
 *   one of `BOARD_BYS` (default `score`), `period` one of `BOARD_PERIODS` (default `all`), `from` a position from 1
 *   (default 1), `count` 1..`LEADERBOARD_COUNT_MAX_ADAPTATION` (default `LEADERBOARD_PAGE_SIZE_ADAPTATION`). LCM-LB:
 *   `weapon` (optional) -- the kills board by that weapon's kills (`BOARD_WEAPON_ADAPTATION`), only with `by=kills` and
 *   only a weapon in the period's `weapons` list, exactly as listed (`LEADERBOARD_WEAPON_PARAM_ADAPTATION`); its answer adds
 *   `weapon` and `weaponSince`, each row `weaponKills` and `weaponHeadShots`.
 * - `GET /api/ladder/weapons?period=` (LCM-LB) -- the period's weapons for that filter, `{ period, at, weaponSince,
 *   weapons: [{ weapon, kills }] }`, kills descending, a tie by the name (`Boards.weapons`); each name the one the kill
 *   events recorded, the disc's display name (`stats/boards.ts`'s header).
 * - `GET /api/ladder/page?from=&count=` -- the ladder's rows from a position (`LadderService.page`), each as
 *   `/api/ladder`'s row (position, name, SCORE, kills, deaths, K/D, rounds won and lost, medal) with its clan tag.
 * - `GET /api/ladder/find?name=` -- the ladder position of the account whose name matches as the store keys names
 *   (`nameKey`), and the start of its page of `LEADERBOARD_PAGE_SIZE_ADAPTATION` (`LEADERBOARD_FIND_PAGES_ADAPTATION`);
 *   none, 404 `{ "error": "not found" }`.
 * - `GET /api/ladder/leaders?period=` -- each of the five tabs' No. 1 and the Score board's top 3 with their map's stem
 *   (`Boards.leaders`). A route of its own, not the plan's `board?leaders=1`, so `lobbyLinkHttp.ts` stays as it is.
 * - `GET /api/ladder/clans?period=&from=&count=` (LATER 1798 stage 6; the owner's "Clans: Yes, in v0.4.35", R79(b)) -- the
 *   clans' board as the ladder ranks it (`LadderService.clanBoard`, the console's clan ladder) over all time, paged as
 *   `page`: `{ total, from, count, rows: [{ pos, tag, name, members, score }] }` (`LEADERBOARD_CLANS_ADAPTATION`); a
 *   central without the clans' source an empty board. LATER 1894: `period` one of `BOARD_PERIODS` (default `all`); a week
 *   or a day ours (`BOARD_CLAN_PERIOD_ADAPTATION`): those clans by the sum of their members' period Score, `members` the
 *   members with a row in the period. The answer cache is keyed by the query, `period` with it. LATER 1894 (R400 (4)):
 *   each row also `wins`, `losses`, `wl` and `games`, the clan's over the period (`BOARD_CLAN_WIN_LOSS_ADAPTATION`); the
 *   answer `by`, `qualifier` (`CLAN_MIN_WL_GAMES_ADAPTATION` under `wl`, else null) and `winsSince` (as `board`'s);
 *   `by` one of `CLAN_BYS` (default `score`: the board's own order and positions; `wins` / `wl` re-rank, `pos` from 1).
 *
 * - LUI-13 (the launcher submenus plan, `docs/plans/2026-12-09-launcher-submenus.md`): `GET /api/ladder/mine` -- the
 *   SIGNED-IN account's own place on every board and period, `{ at, boards: { <by>: { <period>: { pos, total } | null } } }`
 *   (`Boards.positions`, `BOARD_POSITIONS_ADAPTATION`), null where it has no row. Not public, and so not this file's
 *   public door: the account is the session's (`identify`, `bearerIdentify`), never a query (the query is never read);
 *   unsigned, 401 with no body; the page origins only (`originGate`, as `GET /lobby/loadout`), never CORS `*`; the same
 *   limiter as the public routes; `no-store`, and no answer kept (`LEADERBOARD_MINE_ROUTE_ADAPTATION`). A handler made
 *   without `identify` leaves the path alone.
 *
 * A bad query answers 400 `{ "error": "bad request" }`; any other path under the prefix is not this handler's (it
 * answers false). Served: account names and clan tags only -- never an account id, an e-mail, an address or a host.
 *
 * The routes' names for the same things differ, and stay as served (public fields are not renamed; LCM-LB, the design
 * review's item 22) -- a page or a card reading two routes maps them: a row's position is `pos` on `board` and `find`,
 * `position` on `page` and `/api/ladder`'s rows; a clan tag is `clan` on `board` and `page`, null with none, and `tag`
 * on `/api/ladder`'s rows and the ladder card's (`ladderCard.ts`), '' with none.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { clientAddress } from '../../match/src/server';
import { limitAddressKey } from './hostAddresses';
import { capName } from './lobbyCard';
import { clanTagText } from './clans';   // LATER 1030: a clan's tag as UTF-8
import { LADDER_START_MAX, medalOf, type BoardEntry, type ClanBoardEntry } from './ladder';
import { ladderKd } from './lobbyLinkHttp';
import { nameKey } from './serviceStore';
import { originGate } from './originGate';
import { utcDayStart } from './stats/dayFold';
import {
  BOARD_BYS, BOARD_PERIODS, Boards, BoardScanPending, CLAN_BYS, CLAN_MIN_WL_GAMES_ADAPTATION, LEADERBOARD_CACHE_MS_ADAPTATION, LEADERBOARD_COUNT_MAX_ADAPTATION,
  LEADERBOARD_PAGE_SIZE_ADAPTATION, rankClans, type BoardBy, type BoardPeriod, type BoardSources, type ClanBy, type ClanWinLoss,
} from './stats/boards';

/** LCM-11a: the leaderboard's routes. A prefix: `/api/ladder` alone and `top.png` are `lobbyLinkHttp.ts`'s. */
export const LEADERBOARD_API_PATH = '/api/ladder/';

/** LCM-11a: the answers' Cache-Control, the 60 s the handler keeps them. */
export const LEADERBOARD_CACHE_CONTROL_ADAPTATION = 'public, max-age=60' as const;
/** LCM-11a: `find`'s page starts are 1, 26, 51, ... -- pages of `LEADERBOARD_PAGE_SIZE_ADAPTATION` from position 1. */
export const LEADERBOARD_FIND_PAGES_ADAPTATION = 'find: from = 1 + 25 x floor((pos - 1) / 25)' as const;

/** The six routes, by the path's last segment (LATER 1798 stage 6: + `clans`). */
const ROUTES = new Set(['board', 'page', 'find', 'leaders', 'weapons', 'clans']);

/**
 * LATER 1798 stage 6 (an adaptation: the console's clan ladder has no web page): a `clans` row is the clans' board's
 * position (`pos`), its value (`score`, `clanBoardValue` of the members' ratings), its name, its tag (the clan's stats at
 * +15, `clanTagText`, as a seat's is shown -- printable characters, trimmed, null with none) and its members' count; never
 * the clan's id or a member.
 */
export const LEADERBOARD_CLANS_ADAPTATION = 'clans: the ladder\'s clan board, all time; pos, tag (the clan\'s stats +15), name, members, score' as const;

/** LATER 1798 stage 6: the clans' board and each clan's record (`ServiceStore.clan`), the `clans` route's source. */
export interface LeaderboardClanSource {
  board(): ClanBoardEntry[];
  clan(id: number): { stats: string; memberIds: number[]; disbanded: boolean } | null;
}

/**
 * LCM-LB: `board`'s `weapon` is checked against the period's `weapons` list, exactly (no case folding); any other value,
 * or a `weapon` with a board other than kills, is 400 -- so an answer is kept only for a weapon the data holds and the
 * answer cache (`LEADERBOARD_ANSWERS_KEPT_ADAPTATION`) is not filled by arbitrary names.
 */
export const LEADERBOARD_WEAPON_PARAM_ADAPTATION = 'weapon: by=kills only, one of the period\'s listed weapons exactly; else 400' as const;

/** LCM-11a: `/api/ladder`'s limiter window (`LOBBY_LINK_RATE_ADAPTATION`), ms -- 10 s, its own map beside the lobby link's. */
export const LEADERBOARD_RATE_WINDOW_MS_ADAPTATION = 10_000;
/** LCM-11a: `/api/ladder`'s limiter bound (`LOBBY_LINK_RATE_ADAPTATION`): 30 requests a window per address. */
export const LEADERBOARD_RATE_LIMIT_ADAPTATION = 30;
/** LCM-11a: at most this many answers kept, the oldest dropped past it (a public route's memory does not grow with its queries). */
export const LEADERBOARD_ANSWERS_KEPT_ADAPTATION = 512;

/**
 * HS-041: how many match scans one request waits for (`BoardScanPending`) before its 500 -- two: one begun just before
 * midnight UTC, then today's. All who wait share one scan; one that fails ends them all with a 500, none tried again.
 */
export const LEADERBOARD_SCAN_WAITS_ADAPTATION = 2;

export type LeaderboardSources = BoardSources & {
  ladder: { board(): BoardEntry[]; page(from: number, count: number): { total: number; rows: BoardEntry[] } };
  /** LATER 1798 stage 6: the `clans` route's; absent, an empty board. */
  clans?: LeaderboardClanSource;
  /** LATER 3126: how many profiles have been deleted (`ServiceStore.deletions`); a move drops every name kept here. Absent: never. */
  deletions?: () => number;
};

/** LUI-13: the signed-in route, by the path's last segment -- not in `ROUTES`, the public ones. */
const MINE_ROUTE = 'mine';

/**
 * LUI-13 (a product-track adaptation; `BOARD_POSITIONS_ADAPTATION`): `GET /api/ladder/mine` answers only the session's
 * own account -- the bearer's, read by `identify` -- and reads no query; 401 unsigned; the page origins only; the public
 * routes' limiter; never kept, `no-store`.
 */
export const LEADERBOARD_MINE_ROUTE_ADAPTATION = 'mine: the session account own places only, never a query; 401 unsigned; page origins; the shared limiter; no-store' as const;

export interface LeaderboardHttpOptions {
  trustProxy?: boolean;
  log?: (line: { level: string; msg: string; status?: number }) => void;
  now?: () => number;
  /** LUI-13: the account a request is made for (`bearerIdentify`); null: 401; a throw: 500. Absent, `mine` is not this handler's. */
  identify?: (req: IncomingMessage) => { accountId: number } | null;
  /** LUI-13: the page origins `mine` answers (`originGate`), as the signed-in routes'. */
  allowedOrigins?: readonly string[];
}

class BadRequest extends Error {}
class NotFound extends Error {}

/** A positive whole number from the query, or the default when absent; anything else a bad request. */
function intParam(q: URLSearchParams, key: string, dflt: number, min: number, max: number): number {
  const raw = q.get(key);
  if (raw === null) return dflt;
  if (!/^[0-9]{1,9}$/.test(raw)) throw new BadRequest();
  const n = Number(raw);
  if (n < min || n > max) throw new BadRequest();
  return n;
}

function oneOf<T extends string>(q: URLSearchParams, key: string, values: readonly T[], dflt: T): T {
  const raw = q.get(key);
  if (raw === null) return dflt;
  if (!(values as readonly string[]).includes(raw)) throw new BadRequest();
  return raw as T;
}

/** The clans route's query, checked and defaulted (a bad value a bad request); any other parameter is not read. */
function clansQuery(q: URLSearchParams): { period: BoardPeriod; from: number; count: number; by: ClanBy } {
  return {
    period: oneOf<BoardPeriod>(q, 'period', BOARD_PERIODS, 'all'),
    from: intParam(q, 'from', 1, 1, LADDER_START_MAX),
    count: intParam(q, 'count', LEADERBOARD_PAGE_SIZE_ADAPTATION, 1, LEADERBOARD_COUNT_MAX_ADAPTATION),
    by: oneOf<ClanBy>(q, 'by', CLAN_BYS, 'score'),
  };
}

/** LATER 1894 (cx-clans 1): the clans answer's cache key -- the four it reads, in a fixed order; no other parameter. */
const clansKey = (c: ReturnType<typeof clansQuery>): string => `clans?period=${c.period}&by=${c.by}&from=${c.from}&count=${c.count}`;

export function leaderboardHandler(src: LeaderboardSources, opts: LeaderboardHttpOptions = {}): (req: IncomingMessage, res: ServerResponse) => boolean {
  const now = opts.now ?? Date.now;
  const boards = new Boards(src);
  boards.warm(now());                                                  // LATER 1990 (3): the first scan in slices
  const hits = new Map<string, number[]>();
  const answers = new Map<string, { at: number; body: string }>();
  let swept = 0;
  let deletions = src.deletions?.() ?? 0;
  /** LATER 3126: after a deletion nothing kept from before it is answered -- the answers and the tables with the names. */
  const dropDeleted = (): void => {
    const told = src.deletions?.() ?? 0;
    if (told === deletions) return;
    deletions = told;
    answers.clear();
    boards.dropNames();
  };

  const sweep = (at: number): void => {
    if (at - swept < LEADERBOARD_RATE_WINDOW_MS_ADAPTATION) return;
    swept = at;
    for (const [k, ts] of hits) if (at - ts[ts.length - 1]! >= LEADERBOARD_RATE_WINDOW_MS_ADAPTATION) hits.delete(k);
    for (const [k, a] of answers) if (at - a.at >= LEADERBOARD_CACHE_MS_ADAPTATION) answers.delete(k);
  };

  const allow = (address: string, at: number): boolean => {
    const prev = (hits.get(address) ?? []).filter((t) => at - t < LEADERBOARD_RATE_WINDOW_MS_ADAPTATION);
    if (prev.length >= LEADERBOARD_RATE_LIMIT_ADAPTATION) { hits.set(address, prev); return false; }
    prev.push(at);
    hits.set(address, prev);
    return true;
  };

  const send = (res: ServerResponse, status: number, body: string, cache: string, head: boolean): void => {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': cache,
      'content-length': head ? 0 : Buffer.byteLength(body),
    });
    res.end(head ? '' : body);
  };

  /** HS-041: `answer`, and again once the match scan it needs is kept; `failed` for any throw, a failed scan's too. */
  const whenScanned = (at: number, answer: (at: number) => void, failed: (e: unknown) => void, waits = 0): void => {
    try {
      answer(at);
    } catch (e) {
      if (e instanceof BoardScanPending && waits < LEADERBOARD_SCAN_WAITS_ADAPTATION) void e.done.then(() => { whenScanned(now(), answer, failed, waits + 1); }, failed);
      else failed(e);
    }
  };

  /** The answer's body for a route and its query, built at `at`. */
  const build = (route: string, q: URLSearchParams, at: number): string => {
    if (route === 'board') {
      const by = oneOf<BoardBy>(q, 'by', BOARD_BYS, 'score');
      const period = oneOf<BoardPeriod>(q, 'period', BOARD_PERIODS, 'all');
      const from = intParam(q, 'from', 1, 1, LADDER_START_MAX);
      const count = intParam(q, 'count', LEADERBOARD_PAGE_SIZE_ADAPTATION, 1, LEADERBOARD_COUNT_MAX_ADAPTATION);
      const weapon = q.get('weapon');
      // LEADERBOARD_WEAPON_PARAM_ADAPTATION
      if (weapon !== null && (by !== 'kills' || !boards.weapons(period, at).weapons.some((w) => w.weapon === weapon))) throw new BadRequest();
      return JSON.stringify(boards.board(by, period, from, count, at, weapon));
    }
    if (route === 'weapons') {
      const period = oneOf<BoardPeriod>(q, 'period', BOARD_PERIODS, 'all');
      return JSON.stringify(boards.weapons(period, at));
    }
    if (route === 'leaders') {
      const period = oneOf<BoardPeriod>(q, 'period', BOARD_PERIODS, 'all');
      return JSON.stringify(boards.leaders(period, at));
    }
    if (route === 'clans') {
      const { period, from, count, by } = clansQuery(q);
      const board = src.clans?.board() ?? [];
      const tagOf = (c: { stats: string } | null): string | null => (c === null ? '' : capName(clanTagText(c)).trim()) || null;
      const records = new Map(board.map((e) => [e.clanId, src.clans!.clan(e.clanId)] as const));
      const clans = board.map((e) => ({ clanId: e.clanId, memberIds: records.get(e.clanId)?.memberIds ?? [] }));
      // LATER 1894 (BOARD_CLAN_WIN_LOSS_ADAPTATION): each clan's W/L over the period, from the boards' one match scan --
      // with winsSince, computed once per roster, period and scan and shared by every sort and page (cx-clans 1)
      const computed = clans.length === 0 ? null : boards.clanResults(period, at, clans);
      const results = computed?.results ?? new Map<number, ClanWinLoss>();
      const resultOf = (clanId: number) => results.get(clanId) ?? { wins: 0, losses: 0, wl: 0, games: 0 };
      const names = new Map(board.map((e) => [e.clanId, e.name] as const));
      // the board in its own order: all time the ladder's (LEADERBOARD_CLANS_ADAPTATION), a week or a day by the members'
      // period Score (LATER 1894, BOARD_CLAN_PERIOD_ADAPTATION; no clan the ladder's board leaves off)
      const own = period === 'all'
        ? board.map((e) => ({ clanId: e.clanId, pos: e.position, members: records.get(e.clanId)?.memberIds.length ?? 0, score: e.value }))
        : boards.clans(period, at, clans).map((r, i) => ({ clanId: r.clanId, pos: i + 1, members: r.members, score: r.score }));
      const ranked = rankClans(own.map((r) => ({ ...r, ...resultOf(r.clanId) })), by);
      const rows = ranked.slice(from - 1, from - 1 + count).map((r, i) => ({
        pos: by === 'score' ? r.pos : from + i, tag: tagOf(records.get(r.clanId) ?? null), name: capName(names.get(r.clanId) ?? ''),
        members: r.members, score: r.score, wins: r.wins, losses: r.losses, wl: r.wl, games: r.games,
      }));
      return JSON.stringify({
        by, total: ranked.length, from, count, qualifier: by === 'wl' ? CLAN_MIN_WL_GAMES_ADAPTATION : null,
        winsSince: computed?.winsSince ?? null, rows,
      });
    }
    if (route === 'page') {
      const from = intParam(q, 'from', 1, 1, LADDER_START_MAX);
      const count = intParam(q, 'count', LEADERBOARD_PAGE_SIZE_ADAPTATION, 1, LEADERBOARD_COUNT_MAX_ADAPTATION);
      const { total, rows } = src.ladder.page(from, count);
      return JSON.stringify({
        total, from, count,
        rows: rows.map((e) => ({
          position: e.position, name: capName(e.name), clan: capName(e.record.clanTag).trim() || null, score: e.record.rating,
          kills: e.record.kills, deaths: e.record.deaths, kd: ladderKd(e.record.kills, e.record.deaths), roundsWon: e.record.roundsWon,
          roundsLost: e.record.roundsLost, medal: medalOf(e.position, total),
        })),
      });
    }
    const name = q.get('name');
    const key = name === null ? null : nameKey(name);
    const mine = key === null ? undefined : src.ladder.board().find((e) => nameKey(e.name) === key);
    if (!mine) throw new NotFound();
    return JSON.stringify({ pos: mine.position, from: 1 + LEADERBOARD_PAGE_SIZE_ADAPTATION * Math.floor((mine.position - 1) / LEADERBOARD_PAGE_SIZE_ADAPTATION) });
  };

  /**
   * LUI-13 (`LEADERBOARD_MINE_ROUTE_ADAPTATION`): the session's own places. The page origin first (`originGate`, before
   * anything is read), then the shared limiter, then the session; the account is `identify`'s alone.
   */
  const allowedOrigins = new Set(opts.allowedOrigins ?? []);
  const mine = (req: IncomingMessage, res: ServerResponse, identify: NonNullable<LeaderboardHttpOptions['identify']>): void => {
    req.resume();
    const cors = originGate(req, allowedOrigins);
    const reply = (status: number, body: string | null = null, extra: Record<string, string> = {}): void => {
      res.writeHead(status, { 'cache-control': 'no-store', ...(cors ?? {}), ...extra, ...(body === null ? {} : { 'content-type': 'application/json; charset=utf-8' }) });
      res.end(body ?? undefined);
      opts.log?.({ level: 'info', msg: 'leaderboard mine', status });
    };
    if (cors === null) { reply(403); return; }
    const at = now();
    sweep(at);
    if (!allow(limitAddressKey(clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, opts.trustProxy === true)), at)) { reply(429, null, { 'retry-after': '10' }); return; }
    if (req.method === 'OPTIONS') {
      reply(204, null, { 'access-control-allow-methods': 'GET', 'access-control-allow-headers': 'authorization', 'access-control-max-age': '600' });
      return;
    }
    if (req.method !== 'GET') { reply(405); return; }
    const failed = (): void => {
      opts.log?.({ level: 'error', msg: 'leaderboard mine', status: 500 });
      if (!res.headersSent) reply(500);
    };
    let who: { accountId: number } | null;
    try { who = identify(req); } catch { failed(); return; }
    if (who === null) { reply(401); return; }
    const { accountId } = who;
    whenScanned(at, (t) => { reply(200, JSON.stringify(boards.positions(accountId, t))); }, failed);
  };

  return (req, res) => {
    const url = req.url ?? '';
    const path = url.split('?')[0] ?? '';
    if (!path.startsWith(LEADERBOARD_API_PATH)) return false;
    const route = path.slice(LEADERBOARD_API_PATH.length);
    if (route === MINE_ROUTE && opts.identify) { mine(req, res, opts.identify); return true; }
    if (!ROUTES.has(route)) return false;
    req.resume();
    const at = now();
    sweep(at);
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, opts.trustProxy === true);
    if (!allow(limitAddressKey(address), at)) {
      opts.log?.({ level: 'info', msg: 'leaderboard', status: 429 });
      res.writeHead(429, { 'retry-after': '10', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
      res.end();
      return true;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD', 'access-control-max-age': '600' });
      res.end();
      return true;
    }
    const head = req.method === 'HEAD';
    if (req.method !== 'GET' && !head) {
      send(res, 405, '', 'no-store', true);
      return true;
    }
    const q = new URLSearchParams(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '');
    // The answer's key: the route and its query's pairs sorted, so the same ask in another order is the same answer.
    // LATER 1894 (Codex cx-1798-later): the pairs ENCODED, so a value holding '&' or '=' cannot pass for two pairs; and a
    // repeated parameter is refused before the cache, since the handlers read only its first value.
    const names = [...q.keys()];
    whenScanned(at, (at) => {
      dropDeleted();
      if (new Set(names).size !== names.length) throw new BadRequest();
      // LATER 1894, the Codex review cx-clans item 1: the clans route's key is its
      // known parameters only, checked and defaulted, in a fixed order -- an unknown one is no new key (normalised, not
      // refused: a 400 would change the route's answer to asks it serves today)
      const key = route === 'clans' ? clansKey(clansQuery(q))
        : `${route}?${[...q.entries()].map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).sort().join('&')}`;
      const kept = answers.get(key);
      let body: string;
      // HS-041: never one from before today's UTC midnight
      if (kept && at - kept.at < LEADERBOARD_CACHE_MS_ADAPTATION && kept.at >= utcDayStart(at)) body = kept.body;
      else {
        body = build(route, q, at);
        // LCM-13 (LEADERBOARD_ONE_WINDOW_ADAPTATION): a board's answer dated by the data it read, not by its own build
        const period = q.get('period') ?? 'all';
        // LATER 1894, the Codex review cx-clans item 2: a clans answer dated by what it reads -- all time the match scan
        // only, a week or a day its period's table too (`clansSince`); never the all-time player table it does not read
        const since = route === 'clans' ? boards.clansSince(period as BoardPeriod)
          : route === 'board' || route === 'leaders' || route === 'weapons'
            ? boards.since(period as BoardPeriod, { weapons: route === 'weapons' || q.has('weapon') }) : null;
        answers.set(key, { at: Math.min(at, since ?? at), body });
        if (answers.size > LEADERBOARD_ANSWERS_KEPT_ADAPTATION) answers.delete(answers.keys().next().value!);
      }
      opts.log?.({ level: 'info', msg: 'leaderboard', status: 200 });
      send(res, 200, body, LEADERBOARD_CACHE_CONTROL_ADAPTATION, head);
    }, (e) => {
      if (e instanceof BadRequest || e instanceof NotFound) {
        const status = e instanceof BadRequest ? 400 : 404;
        opts.log?.({ level: 'info', msg: 'leaderboard', status });
        send(res, status, JSON.stringify({ error: status === 400 ? 'bad request' : 'not found' }), 'no-store', head);
        return;
      }
      opts.log?.({ level: 'error', msg: 'leaderboard', status: 500 });
      if (!res.headersSent) send(res, 500, JSON.stringify({ error: 'internal' }), 'no-store', head);
      else res.end();
    });
    return true;
  };
}
