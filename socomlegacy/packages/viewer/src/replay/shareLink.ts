import { formatReplayTime } from './linkTime';

/**
 * REPLAY-SHARE (a browser adaptation, product track, OT.R53: SOCOM II shares no replay, and nothing of the game is read
 * or changed here). The replay viewer's Share button (`../modern/replays/view`) copies the replay page's address --
 * `/replay/<id>[?match=<matchId>]`, the form the leaderboard's and the match page's Watch replay links use (central
 * `statsApiHttp.ts` `replayPagePath`) -- and `t=` the match clock where the viewer stands, in
 * the readable form `./linkTime` `parseReplayStart` reads back. A replay opened from the launcher's /watch list plays over
 * the launcher at `/watch`, so the address bar has no replay in it to share or add a time to; this is that link.
 */
export const REPLAY_SHARE_LINK_ADAPTATION = 'the replay viewer\'s Share copies the replay page\'s address /replay/<id>[?match=], with t= the current time and tick= the precise moment' as const;

/** The replay page's id: what `../console/routes` `replayPageOf` takes (16 lower-case hex); any other id has no page. */
const PAGE_ID = /^[0-9a-f]{16}$/;

export interface ReplayShareInput {
  /** The page's origin (`https://socomlegacy.com`). */
  origin: string;
  /** The site's base path (Vite's `BASE_URL`), with or without its trailing slash. */
  base: string;
  /** The replay's id. */
  id: string;
  /** The ended match the replay records, when known: the page then draws its scoreboard and Back to the match. */
  matchId?: string | null;
  /** Seconds of the match clock to open at; absent or null, no `t=`. */
  seconds?: number | null;
  /** Direct clip: precise ticks on this recording, plus the optional recorded seat at In. */
  tick?: number;
  clip?: { start: number; end: number };
  follow?: number | null;
}

/** The replay page's address for `o`, or null when the id is none the page opens. */
export function replayShareLink(o: ReplayShareInput): string | null {
  if (!PAGE_ID.test(o.id)) return null;
  const base = o.base.endsWith('/') ? o.base : `${o.base}/`;
  const query: string[] = [];
  if (o.matchId) query.push(`match=${encodeURIComponent(o.matchId)}`);
  if (o.seconds !== undefined && o.seconds !== null && Number.isFinite(o.seconds)) query.push(`t=${formatReplayTime(o.seconds)}`);
  if (o.clip) {
    const { start, end } = o.clip;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) return null;
    query.push(`tick=${start}`, `out=${end}`);
  } else if (o.tick !== undefined) {
    if (!Number.isSafeInteger(o.tick) || o.tick < 0) return null;
    query.push(`tick=${o.tick}`);
  }
  if (o.clip || o.tick !== undefined) {
    if (o.follow != null && Number.isSafeInteger(o.follow) && o.follow >= 0) query.push(`follow=${o.follow}`);
  }
  return `${o.origin}${base}replay/${o.id}${query.length > 0 ? `?${query.join('&')}` : ''}`;
}
