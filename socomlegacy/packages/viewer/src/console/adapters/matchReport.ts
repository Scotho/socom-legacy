import { isMapVariant } from '@s2u/archive/mapNames';
import type { ModernSession } from '../../modern/session';
import type { MatchReportAdapter, MatchReportData, MatchReportPlayer, MatchReportView } from '../render/report';

/**
 * LUI-19 (docs/plans/2026-12-09-launcher-submenus.md, "Match report"; scoped for tonight to its Summary): the launcher's
 * reader of a finished match as central already stores and serves it -- no change to central. A browser adaptation with
 * no original (OT.R28); it reads, and changes nothing the game does.
 *
 * - **The match**: `GET /api/stats/match/<id>` (central `statsApiHttp.ts`, the route the match page `/match/<id>` reads,
 *   `../../matchPage` `mountMatchPage`), same-origin as the map stills; 404 is a match no longer kept; any other failure,
 *   or an answer not of the shape (`reportDataOf`), is a failed read.
 * - **Which match a replay is** (`matchOf`): the account's own listing (`/replays?mine=1`) names no match, so the
 *   signed-in account's own finished matches (`GET /api/stats/player/<name>/matches`, its newest
 *   `MATCH_REPORT_MATCHES_LIMIT_ADAPTATION`) are read once and a replay row joined to the one on the same map whose start is
 *   within `MATCH_REPORT_JOIN_MS_ADAPTATION` of the recording's -- central's own join of a replay to its match
 *   (`REPLAY_JOIN_TOLERANCE_MS_ADAPTATION`, central `stats/matchRecords.ts`, its spec's B2), without the room key, which
 *   the player's list does not carry. None, or more than one, is no match: the Replays card then offers no Match report
 *   (never a guess). An older replay than the list reaches is not joined (said in the plan's Log as left). A replay newer
 *   than every match read asks the list again, at most once in `MATCH_REPORT_REREAD_MS_ADAPTATION`.
 */

/** Central's join tolerance of a replay and its match (`REPLAY_JOIN_TOLERANCE_MS_ADAPTATION`), held equal by `test/console/matchReport.test.ts`. */
export const MATCH_REPORT_JOIN_MS_ADAPTATION = 5_000;
/** The account's matches read for the join: one page at the stats route's most (`STATS_PAGE_LIMIT_MAX_ADAPTATION`). */
export const MATCH_REPORT_MATCHES_LIMIT_ADAPTATION = 50;
/** An adaptation: the account's matches are read again for a newer replay at most this often (ms). */
export const MATCH_REPORT_REREAD_MS_ADAPTATION = 60_000;

/** A fetch's answer, the parts the reader takes (as the match page's `PageResponse`). */
export interface ReportResponse { ok: boolean; status: number; json(): Promise<unknown> }
export type ReportFetch = (url: string) => Promise<ReportResponse>;

export interface MatchReportDeps {
  session: ModernSession;
  /** Absent, the page's own `fetch` (no cache, JSON). */
  fetch?: ReportFetch;
  /** Absent, `Date.now`. */
  now?: () => number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
/**
 * The review of 437b7f9e4d: a figure as central stores it. A seat's kills, deaths, head shots, hits, shots and score are
 * signed whole numbers there (central `stats/matchRecords.ts` `countsOf` and the round part's `addRoundCounts`: `int`, a
 * safe integer, so a score below zero after team kills is kept), assists a count (`assistsDamageOf`: `count`, never
 * below zero). Read the same way, so the report draws what the match page draws: absent, 0 (an older record); present
 * and not a safe integer, or an assists below zero, the answer is refused (not the shape), never clamped.
 */
const whole = (v: unknown, what: string): number => {
  if (v === undefined) return 0;
  if (!Number.isSafeInteger(v)) throw new Error(`match report: ${what} not a whole number`);
  return v as number;
};
const countOf = (v: unknown, what: string): number => {
  const n = whole(v, what);
  if (n < 0) throw new Error(`match report: ${what} not a count`);
  return n;
};
const sideOf = (v: unknown): 0 | 1 | null => (v === 0 || v === 1 ? v : null);

/** The match route's answer read for the report; throws when it is not a match (no id, no start, a player with no name). */
export function reportDataOf(raw: unknown): MatchReportData {
  if (!isObj(raw)) throw new Error('match report: not the shape');
  const m = raw['match'], list: unknown = raw['players'], played: unknown = raw['rounds'];
  if (!isObj(m) || !Array.isArray(list)) throw new Error('match report: not the shape');
  const id = m['id'], startedAt = m['startedAt'];
  if (typeof id !== 'string' || id === '' || typeof startedAt !== 'number' || !Number.isFinite(startedAt)) throw new Error('match report: not the shape');
  const settings = isObj(m['settings']) ? m['settings'] : null;
  const players: MatchReportPlayer[] = (list as unknown[]).map((p) => {
    if (!isObj(p) || typeof p['name'] !== 'string' || p['name'] === '') throw new Error('match report: not the shape');
    return {
      name: p['name'], bot: p['bot'] === true, side: sideOf(p['side']),
      kills: whole(p['kills'], 'kills'), deaths: whole(p['deaths'], 'deaths'), score: whole(p['score'], 'score'),
      headShots: whole(p['headShots'], 'headShots'), hits: whole(p['hits'], 'hits'), shots: whole(p['shots'], 'shots'),
      assists: countOf(p['assists'], 'assists'),
      roundsWon: countOf(p['roundsWon'], 'roundsWon'), roundsLost: countOf(p['roundsLost'], 'roundsLost'),
    };
  });
  const rounds = Array.isArray(played) ? (played as unknown[]).map((r) => ({ winner: sideOf(isObj(r) ? r['winner'] : null) })) : [];
  const variant = m['variant'];
  const endedAt = m['endedAt'];
  return {
    id, map: str(m['map']), mapName: str(m['mapName']),
    ...(isMapVariant(variant) ? { variant } : {}),
    mode: str(m['mode']), counted: m['counted'] === true, reason: str(m['reason']),
    startedAt, endedAt: typeof endedAt === 'number' && Number.isFinite(endedAt) ? endedAt : null,
    room: str(settings?.['lobbyName']),
    respawn: settings?.['respawn'] === true || m['reason'] === 'respawn',          // as the match page's `resultOf`
    assistsTracked: m['assistsTracked'] === true,
    live: m['live'] === true,                                          // the route serves a running match too (LCM.R3)
    open: m['ended'] === null,                                         // never closed (a stale one: live false), as the page reads it
    rounds, players,
  };
}

/** The player's matches page read for the join: each match's id, map and start; an entry not of the shape is left out. */
function matchesOf(raw: unknown): { id: string; map: string; startedAt: number }[] {
  const list = isObj(raw) && Array.isArray(raw['matches']) ? raw['matches'] : [];
  return list.flatMap((e) => {
    const m = isObj(e) && isObj(e['match']) ? e['match'] : null;
    const id = str(m?.['id']), map = str(m?.['map']), at = m?.['startedAt'];
    return id !== null && map !== null && typeof at === 'number' && Number.isFinite(at) ? [{ id, map, startedAt: at }] : [];
  });
}

const pageFetch: ReportFetch = (url) => globalThis.fetch(url, { cache: 'no-cache', headers: { accept: 'application/json' } });

export function liveMatchReport(notify: () => void, deps: MatchReportDeps): MatchReportAdapter & { dispose(): void } {
  const get = deps.fetch ?? pageFetch;
  const now = deps.now ?? Date.now;
  let index: { name: string; at: number; rows: { id: string; map: string; startedAt: number }[] } | null = null;
  let asking: string | null = null;
  let gone = false;
  const reports = new Map<string, MatchReportView>();
  /** The newest read of each id: an older answer arriving late is dropped. */
  const tokens = new Map<string, number>();
  let seq = 0;

  const readIndex = (name: string): void => {
    asking = name;
    const done = (rows: { id: string; map: string; startedAt: number }[]): void => {
      if (gone || asking !== name) return;
      asking = null;
      index = { name, at: now(), rows };
      notify();
    };
    get(`/api/stats/player/${encodeURIComponent(name)}/matches?limit=${MATCH_REPORT_MATCHES_LIMIT_ADAPTATION}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((raw) => { done(matchesOf(raw)); }, () => { done([]); });
  };
  // A sign-in change: the join is the account's own, so it is read again for the next account.
  const off = deps.session.onChange(() => { index = null; asking = null; notify(); });

  const open = (id: string): void => {
    const mine = ++seq;
    tokens.set(id, mine);
    reports.set(id, { kind: 'loading' });
    const set = (v: MatchReportView): void => {
      if (gone || tokens.get(id) !== mine) return;
      reports.set(id, v);
      notify();
    };
    get(`/api/stats/match/${encodeURIComponent(id)}`).then(async (res) => {
      if (res.status === 404) { set({ kind: 'missing' }); return; }
      if (!res.ok) { set({ kind: 'failed' }); return; }
      try { set({ kind: 'ok', data: reportDataOf(await res.json()) }); } catch { set({ kind: 'failed' }); }
    }, () => { set({ kind: 'failed' }); });
  };

  return {
    matchOf(row) {
      const name = deps.session.state() === 'signed-in' ? deps.session.account()?.name : undefined;
      if (!name || !row.stem || !row.started) return null;
      const t = Date.parse(row.started);
      if (!Number.isFinite(t)) return null;
      const held = index !== null && index.name === name ? index : null;
      const newer = held !== null && held.rows.every((m) => t > m.startedAt + MATCH_REPORT_JOIN_MS_ADAPTATION)
        && now() - held.at >= MATCH_REPORT_REREAD_MS_ADAPTATION;
      if (asking === null && (held === null || newer)) readIndex(name);
      if (held === null) return null;
      const hits = held.rows.filter((m) => m.map === row.stem && Math.abs(m.startedAt - t) <= MATCH_REPORT_JOIN_MS_ADAPTATION);
      return hits.length === 1 ? hits[0]!.id : null;
    },
    open,
    view(id) {
      if (!reports.has(id)) open(id);
      return reports.get(id)!;
    },
    dispose(): void { gone = true; off(); },
  };
}
