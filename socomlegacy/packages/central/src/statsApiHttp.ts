/**
 * MS-5 (the match stats plan, `docs/plans/2026-11-07-match-stats-tracking.md`; MS.R1, MS.R5; web sprint 43's SL-05 and
 * its section 4; the match stats design's B3): the public `/api/stats/` routes.
 *
 * Product track (OT.R53): every route here is a labelled adaptation -- the original has no web API, no match history, no
 * per-weapon numbers and no "today" board (research 155 §3). They read central's store and change nothing the game does;
 * the career record is served through `publicPlayer` (MS-1) and never written.
 *
 * - `GET /api/stats/player/<name>` -- the account `accountByName` names (`%20` decoded, `nameKey`), its record through
 *   `publicPlayer` with `respawnKills` by MS.R5 (`ServiceStore.accountRespawnKills`) and the board's standing, `name` first.
 * - `GET /api/stats/today` -- the UTC day's top ten by kills (`DayFold`, MS-2, built once at the handler's making over
 *   `resultsRowsAfter`, advanced when an answer is built), names resolved here.
 * - `GET /api/stats/card/<stateHash>.png` -- a live private game's "Private match" card by its card's hash (W43.R7), no
 *   id read from or put in the URL; LATER 1796 (`MATCH_PRIVATE_SHOWN_ADAPTATION`): its live card, its seats named as a
 *   public game's (`liveLobbyCardOf`), the hash `/api/live` names it by.
 * - `GET /api/stats/match/<id>`, `GET /api/stats/matches?limit&before`, `GET /api/stats/player/<name>/matches?limit&before`,
 *   `GET /api/stats/player/<name>/weapons` -- the match rows (MS-4's V9 tables). A match is history once it has ended
 *   (MS.R7); an open one is whereabouts and is never served: absent from the pages, 404 on `/match/<id>` as an unknown id.
 * - LCM-7 (the LCM plan, `docs/plans/2026-11-09-live-cards-and-match-pages.md`; the design's Parts 5 and 7):
 *   `GET /api/stats/match/<id>/card.png` -- the post-match card (`cards/postMatchCard.ts`) of an ended match (an open one
 *   404, MS.R7); `GET /api/stats/history?after=<cursor>&limit=<1..10>` -- the match history channel's feed, oldest first by
 *   the close (LCM-18a: central's close number), only a match that ended complete, not an FF lobby's, whose open came
 *   (LCM-18a), with an account seated -- LATER 1796: a password game's too
 *   (`ServiceStore.matchHistoryAfter`), each `{ id, card, url, line }` and `next` the cursor after the last one listed;
 *   `GET /api/stats/today.png` -- the today card (`cards/todayCard.ts`), which `/api/stats/today`'s `image` names by its
 *   state's hash (`TODAY_IMAGE_HASH_ADAPTATION`).
 * - LCM-8 (the LCM plan; the design's Part 8; LCM.R3, which amends MS.R7): `/api/stats/match/<id>` also answers a
 *   **public open match** -- its ended rounds, their events and the seats' counts so far (the intake adds a seat's counts
 *   at each round part), `live: true` -- never a round in progress; LATER 1796: a password game's too (`publicMatchOf`,
 *   `STATS_MATCH_LIVE_ADAPTATION`); every match its `region` (`STATS_MATCH_REGION_ADAPTATION`, never the host's name),
 *   each player its name cell (`STATS_CARD_CELLS_ADAPTATION`) and the match its `awards`
 *   (`STATS_MATCH_AWARDS_ADAPTATION`). The pages, the card and the history stay ended matches' (MS.R7). LCM.R17 (g):
 *   `GET /api/stats/history?latest=1` answers `{ matches: [], next }`, `next` the newest listed match's cursor (null with
 *   none), so the history channel's first run starts there (`STATS_HISTORY_LATEST_ADAPTATION`).
 * - LCM-12 (the LCM plan; LCM.R10, the player page `/player/<name>`): `GET /api/stats/player/<name>/maps` -- a count of the
 *   player's ended matches per map, most first (`STATS_PLAYER_MAPS_ADAPTATION`): never an open match (MS.R7), never an
 *   account id. LCM-17: the same rows the player's matches list serves.
 * - LCM-17 (LCM-15's review): `/api/stats/matches` and a player's `/matches` and `/maps` list what the match route serves,
 *   so no list links to a match it answers 404 -- LATER 1796: every ended match, a password game's and one of unknown
 *   privacy too (the privacy rule that kept them out is withdrawn, `MATCH_PRIVATE_SHOWN_ADAPTATION`).
 * - LCM-RP (the owner's replay link, 2026-11-10, overturning LCM.R20; the replay batch's RB-6): `GET /api/stats/replay/<id>
 *   [?match=<matchId>]` -- the replay's public entry, the launcher's `ReplayEntry` (`publicReplayEntry`, the public
 *   listing's fields) with `matchId`, served exactly where the public fetch's 302 is (`STATS_REPLAY_ENTRY_ADAPTATION`);
 *   a match's `replayPage` and a history entry's `replay` are the replay page `/replay/<id>?match=<matchId>`
 *   (`STATS_REPLAY_PAGE_ADAPTATION`), the page that plays it, where `replay` stays the recording's fetch; a history
 *   entry's `replayPending` marks a replay still closing on its host (`STATS_HISTORY_REPLAY_WAIT_MS_ADAPTATION`).
 *
 * Never served (sprint 43 section 3; the design's "What is excluded"): an account id (a seat is served as the name its row
 * holds, `STATS_SEATS_AS_NAMES_ADAPTATION`), a host's name, an address, ping, rtt or command rate, a password game's
 * lobby name. A bot's name is never a player route: a bot has no account, so `accountByName` names none. Assists left
 * this list by LCM.R4 (the owner's "can we do assists??" and his approval, 2026-11-09): a match's `assists` and `damage`
 * are served per player (LCM-6b, schema 10), never in the career record; KD stays KD.
 *
 * The door is `lobbyLinkHttp.ts`'s: GET and HEAD, OPTIONS 204, 405 otherwise, CORS `*`, its own limiter of 30 requests per
 * 10 s per address (`STATS_API_RATE_ADAPTATION`), every answer kept `STATS_API_CACHE_ADAPTATION` (10 s) by `cacheKeyOf`
 * and sent with what is left of them (LATER 3112), JSON `{ "error": "not found" }` for an unknown route or name. Every JSON
 * answer carries `adaptations`: the constant names whose rules its fields follow, in the fields' order.
 *
 * C-2 (the mega release's level-3 review; a service adaptation): every card this file draws and does not hold yet takes a
 * turn of the process's render-time budget (`cards/renderBudget.ts`, `CARD_RENDER_BUSY_ADAPTATION`): past it, 503 with
 * `Retry-After`; a held card is always served; concurrent asks for one card share one render. An ended match's card is
 * served `STATS_MATCH_CARD_CACHE_ADAPTATION` (immutable). `PNG_MAX_ADAPTATION` bounds the drawn cards kept.
 */
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { clientAddress } from '../../match/src/server';
import { limitAddressKey } from './hostAddresses';
import { capName, isLobbyId, liveLobbyCardSvg, lobbyPreviewSvg, mapName as levelName, withId, type LiveLobbyCard, type PublicLobby } from './lobbyCard';
import { liveLobbyCardOf, lobbySummaryOf, sharedPrivateCards, type IssuedPrivateCards, type LinkView, type LiveCardLobby } from './lobbyLinkHttp';
import { renderLobbyPng } from './lobbyPreview';
import { publicReplayEntry, publicReplayUrlFor, resolvePublicReplay, type PublicReplaySource } from './replay/http';
import { REPLAY_ID_PATTERN } from '../../match/src/replay/sidecar';
import { cardAssets, type CardAssets } from './cards/assets';
import { budgetedRender, busyBody, sharedRenderBudget, SingleFlight, type CardRenderBudget } from './cards/renderBudget';
import { awardsOf, historyLine, postMatchCardSvg, type PostMatchPlayer, type PostMatchView } from './cards/postMatchCard';
import { todayCardSvg, type TodayRow } from './cards/todayCard';
import { seatClanTagText } from './clans';   // LATER 1030 (a): a card's tag as UTF-8
import { medalOf, type BoardEntry } from './ladder';
import type { MatchPlayerRow, MatchRow, ServiceStore } from './serviceStore';
import { RESULTS_AUDIT_FILE, nameKey } from './serviceStore';
import { decodeAccountStats } from './stats/accountStatsCodec';
import { DayFold, STATS_API_CACHE_ADAPTATION, utcDayOf, utcDayStart } from './stats/dayFold';
import { publicPlayer } from './stats/publicStats';
import { matchVariantOf } from './stats/matchRecords';   // DAY-VARIANT-STATS
import { variantTitle, type MapVariant } from '@s2u/archive/mapNames';

/** The prefix: every route below it. A prefix row in `deploy/pages/routes.json` and both nginx regexes (W43.R12). */
export const STATS_API_PATH = '/api/stats/';

/** 30 requests per 10 s per address, as the lobby card's. A browser adaptation's own bound (sprint 43 section 4). */
export const STATS_API_RATE_ADAPTATION = '30 requests per 10s per address' as const;

/** A page's rows when the caller names no `limit` (an adaptation, no original). */
export const STATS_PAGE_LIMIT_DEFAULT_ADAPTATION = 20;
/** A page's most rows; a `limit` is clamped to 1..this (the design's B3, an adaptation). */
export const STATS_PAGE_LIMIT_MAX_ADAPTATION = 50;

/**
 * Adaptation: a page's `next` is an opaque cursor -- base64url of the page's last row's `started_at` and `id` -- and
 * `before=<cursor>` answers the rows strictly older, newest first (`started_at`, then `id`, descending).
 */
export const STATS_CURSOR_ADAPTATION = 'next: base64url of "<started_at>:<id>" of the page\'s last row; before= answers the rows after it, newest first' as const;

/**
 * Adaptation: a match's seats (an account id as text, `cpu:<n>` for a bot) are served as the names their `match_players`
 * rows hold at that match, `bot` true for a CPU; an event's actor and target and the match's host likewise (null when no
 * row names the seat). No account id is served (sprint 43 section 3).
 */
export const STATS_SEATS_AS_NAMES_ADAPTATION = 'seats served as the name of their match_players row at that match; no account id' as const;

/**
 * Adaptation: a password game's lobby name is left out of its `settings` (the public live view names a private game
 * "Private match", W43.R7). LCM-18a: a password game is one whose settings say `password: true` or whose ledger limit
 * says `password` (`reason`) -- a ledger-only password match served its name before. LATER 1796 keeps this: the match is
 * served, its players named, its game's own name still not; and (the review's F2) a match of unknown privacy, served
 * since then, carries no name either -- only a game central knew public (`password: false`) shows it.
 */
export const STATS_PRIVATE_LOBBY_NAME_ADAPTATION = 'a match\'s settings carry its lobbyName only when settings.password is false and its reason is not password; a password or unknown-privacy match none' as const;

/**
 * Adaptation: a player's weapons are its `kill` events in `match_events`, by weapon and by the match's `counted`: `kills`
 * the events on another seat that are not team kills, `headShots` those of them whose part is `head`, `teamKills` its
 * `teamkill` events. An uncounted match's events are pruned after `MATCH_EVENTS_UNCOUNTED_RETENTION_DAYS_ADAPTATION`.
 */
export const STATS_WEAPON_KILLS_ADAPTATION = 'weapons: kill events by weapon and counted; kills not team kills nor on itself; headShots part head of those; teamKills how teamkill' as const;

/**
 * LATER 1797 RESPAWN-KILLS-OFF-BOARDS (product track, an adaptation; the owner's ruling, 2026-11-29): `/api/stats/player/<name>/weapons` serves the counted matches' rows alone (`counted` true), so the
 * player page's kills by weapon -- which adds every row it is given -- holds no respawn match's kills, nor any other
 * uncounted match's (a bot game, one under the minimum, an abandoned or a voided one), as the leaderboard's weapon board
 * (`BOARD_WEAPON_KILLS_SQL`) and the career record already do. No stored row changes.
 */
export const STATS_WEAPON_KILLS_COUNTED_ADAPTATION = 'weapons route: the counted matches\' rows only; an uncounted match\'s (respawn, bots, under the minimum, abandoned, void) never served' as const;

/**
 * Adaptation (LCM-6b; LCM.R4): a match's `assistsTracked` is true once any part its host sent carried assists; false for
 * a match from before schema 10 or a host that sends none, whose players' `assists` and `damage` are served as 0.
 */
export const STATS_ASSISTS_TRACKED_ADAPTATION = 'match.assistsTracked: true once a part carried assists; false, each player\'s assists and damage 0 are not counts' as const;

/**
 * Adaptation (LCM-12; LCM-17): a player's maps are a count of its ended matches per map code, from the match rows it is
 * seated in (`accountMapCounts`, the newest) -- the rows its `/matches` list serves: a password game's ended match
 * counts, as it is listed (MS.R7, its lobby name hidden on the match route; LATER 1796: one of unknown privacy too). Most
 * first, a tie by map code. Read at most `STATS_PLAYER_MAPS_SCAN_MAX_ADAPTATION`
 * rows.
 */
export const STATS_PLAYER_MAPS_ADAPTATION = 'maps: ended matches per map from the rows the player\'s matches list serves; most first, ties by map code' as const;

/** An adaptation (LCM-12): the most of a player's newest match rows the maps count reads (a bound on one answer's work). */
export const STATS_PLAYER_MAPS_SCAN_MAX_ADAPTATION = 5000;

/** An adaptation (LCM-7): the history route's most matches a page, and its page when the caller names no `limit`. */
export const STATS_HISTORY_LIMIT_MAX_ADAPTATION = 10;

/**
 * Adaptation (LCM-7): the history route's cursor -- LCM-18a: base64url of the last listed match's close number
 * (`serviceStore.ts` `MATCH_CLOSE_SEQ_ADAPTATION`, central's own, never a host's `ended_at`) -- and `after=<cursor>`
 * answers the matches strictly after it, oldest first by the close; `next` is the cursor of the page's last match, null
 * for an empty page (the caller keeps its own). Opaque to the caller; LCM-7's `<ended_at>:<id>` form is a bad cursor.
 */
export const STATS_HISTORY_CURSOR_ADAPTATION = 'history next: base64url of the decimal closed_seq of the page\'s last match; after= answers the matches closed after it, oldest first; null for an empty page' as const;

/**
 * Adaptation (LCM-7): a history entry's `card` and `url` are paths on central's origin (`/api/stats/match/<id>/card.png`,
 * the match page `/match/<id>`); the caller (the Worker) puts its origin before them.
 */
export const STATS_HISTORY_PATHS_ADAPTATION = 'history card and url: paths on central\'s origin, the caller adds the origin' as const;

/**
 * Adaptation (LCM-7): `/api/stats/today`'s `image` is `/api/stats/today.png?v=<hash>`, the hash (sha256, base64url, its
 * first 16 characters) of the card's state -- the day, the totals and each row's name, medal, tag, kills and matches --
 * so the URL moves only when the card would; the drawn time is the state's first drawing.
 */
export const TODAY_IMAGE_HASH_ADAPTATION = 'today image: /api/stats/today.png?v=<first 16 of base64url sha256 of the card state>' as const;

/**
 * Adaptation (V21-W; the owner: the today channel's past days "roll over and become
 * static fixtures per day"; LATER 971): `GET /api/stats/today?day=YYYY-MM-DD` and `/api/stats/today.png?day=` answer that
 * UTC day's board and card, for a day the day fold keeps (`DayFold.keeps`: its oldest kept day through today, by the
 * fold's clock -- seven days on main.ts's fold). A past day's JSON adds `final: true` and names its card
 * `/api/stats/today.png?day=<day>&v=<hash>`, the hash's material marked final (never one of today's); its card reads FINAL
 * at the day's close (`TODAY_CARD_FINAL_ADAPTATION`). No `day`, or today's: today's answer, unchanged. A malformed,
 * future or no longer kept day: 404. The Discord Worker freezes each closed day's message with this card.
 */
export const TODAY_DAY_ROUTE_ADAPTATION = 'today?day=YYYY-MM-DD: the board of a kept past day, final: true, its card today.png?day=<day>&v=<hash> (FINAL); no day or today: unchanged; else 404' as const;
const DAY_MS = 86_400_000;

/** An adaptation (LCM-7): a card's player's medal is `medalOf` at its board position now, its tag `seatClanTagText` now (LATER 1030 (a)); a bot none. */
export const STATS_CARD_CELLS_ADAPTATION = 'card name cells: medal from the board now (medalOf), tag from the clan store now; a bot or an off-board seat 0 and none' as const;

/**
 * Adaptation (LCM-8; LCM.R3 amends MS.R7): an open match is served live: `live: true`, its rounds ended so far and only
 * their events. LATER 1796 (`MATCH_PRIVATE_SHOWN_ADAPTATION`): a password game's open match, and one whose password
 * central never recorded, too -- before, 404 as an unknown id. An ended match `live: false`.
 */
export const STATS_MATCH_LIVE_ADAPTATION = 'an open match is served live, a password game\'s too (LATER 1796): its ended rounds and their events only' as const;

/**
 * Adaptation (LCM-8; the design's Part 8): a match's `region` is the host directory's region of the host that wrote it
 * (`matches.host_id`), null without the directory or the host; the host's name is never served. WM-3 (the region move):
 * the region stored ON the match first (`matches.region`, schema 11: the host's region when the match was written, an
 * older match's backfilled at the migration), so moving a host to another region relabels no past match; only a row with
 * none falls back to the directory's region of its host now.
 */
export const STATS_MATCH_REGION_ADAPTATION = 'match.region: matches.region (the writing host\'s region when the match was written); a row with none, the host directory\'s region of matches.host_id now; null without either; never the host\'s name' as const;

/**
 * Adaptation (WM-DATA task 4, the MATCH-DATA lane's design item (d); schema `DATA_SCHEMA_VERSION`): a match's round serves `startTick` and
 * `damageDropped` when stored (absent otherwise, so an old host's round answers as before), and the round's damage events
 * (`match_damage`) are served AMONG `events`, as the page's EVENTS tab reads them (viewer `matchEvents.ts`: a Damage chip
 * for kind 'damage'): `{ round, seq, tick, kind: 'damage', actor: <the attacker's name or null>, target: <the victim's
 * name>, weapon, part: null, how: null, hitPart: <the hit part's number>, health: <the health taken> }` -- `seq` the
 * damage's own place in its round (the events' seq is theirs), the list ordered by round then tick, the recorded events
 * first on a tie, then seq -- the same order with no damage. Only the match route reads the damage rows: the awards, the
 * post-match card and the history feed read the recorded events only. A live match serves its ended rounds'
 * damage only. Not capped or paged here: the intake's cap bounds it, `MATCH_DAMAGE_EVENTS_PER_ROUND_MAX_ADAPTATION` a round.
 */
export const STATS_MATCH_DAMAGE_EVENTS_ADAPTATION = "match route: round.startTick and damageDropped when stored; damage served among events as kind 'damage' (actor attacker, target victim, part null, how null, hitPart, health), by round then tick; never in the awards; no cap beyond the intake's" as const;

/** Adaptation (LCM-8): a match's `awards` are the post-match card's (`cards/postMatchCard.ts` `awardsOf`), over the players and events served. */
export const STATS_MATCH_AWARDS_ADAPTATION = 'match awards: postMatchCard awardsOf over the served players and events' as const;

/**
 * Adaptation (LCM-8; LCM.R17 (g)): `history?latest=1` lists no match and its `next` is the newest listed match's cursor
 * (null with none). LCM-18a: one indexed read of the newest (`ServiceStore.matchHistoryLatest`), where it paged the whole
 * history.
 */
export const STATS_HISTORY_LATEST_ADAPTATION = 'history?latest=1: { matches: [], next: the newest listed match\'s cursor or null }' as const;

/**
 * LCM-15 (an adaptation): an open match with no close this long after its start is no longer served live (`live: false`,
 * its ended rounds still), so the match page stops polling and its head drops LIVE. Longer than any game a lobby hosts.
 * LCM-18a: the start is central's clock when it took the open (`LIVE_MATCH_STALE_FROM_ADAPTATION`).
 */
export const LIVE_MATCH_STALE_MS_ADAPTATION = 6 * 3_600_000;
/**
 * LCM-18a (an adaptation): the LIVE bound counts from `matches.opened_at` (central's clock at the open,
 * `serviceStore.ts` `MATCH_OPENED_AT_ADAPTATION`), and from the host's `startedAt` only on a row without one.
 */
export const LIVE_MATCH_STALE_FROM_ADAPTATION = 'the LIVE bound counts from opened_at (central\'s clock at the open); startedAt only for a row without it' as const;

/**
 * LCM-7: the match page's first path segment (`/match/<id>`, LCM-8's viewer page) a history entry's `url` names. A page
 * central links to and does not serve: its `deploy/pages/routes.json` row is LCM-8's, with the page.
 */
const MATCH_PAGE_SEGMENT = 'match';

/**
 * LCM-RP (RB-12): the replay page's first path segment (`/replay/<id>`, `replayLinkHttp.ts` its head; the site table's
 * `REPLAY_PAGE_SEGMENT`). Never `/replays/<id>`, the recording's fetch, which plays nothing in a page (LCM.R20, RPM-1).
 */
const REPLAY_PAGE_SEGMENT = 'replay';

/**
 * Adaptation (LCM-RP; the design's Part 8 "▶ Watch replay" and Part 7's "full stats and replay"): a match's
 * `replayPage` and a history entry's `replay` are `/replay/<replayId>?match=<matchId>` -- set exactly when the match's
 * `replay` is (MS-6's `publicReplayUrlFor`: a host holds it and said `publicReplays`), else null. A path on the site's
 * origin; the caller adds the origin.
 */
export const STATS_REPLAY_PAGE_ADAPTATION = 'replayPage (history: replay): /replay/<replayId>?match=<matchId> exactly when match.replay is set; else null' as const;

/**
 * Adaptation (LCM-RP, its review fold's finding 1): a history entry's `replayPending` is true while its replay is still
 * closing -- the match names a replay (`replayId`) no host holds yet (`resolvePublicReplay` finds no row: a host lists a
 * replay only once it is closed, gzipped and reported), central has a replays source, and its clock is within this wait
 * of the match's end either way. The Worker posts a history line once and never edits it, so it holds such a post
 * (the cursor kept) until `replay` is named or the mark clears, rather than post "· full stats" for good. Five minutes:
 * the host's close is seconds (the match server's own bound on its recordings, `REPLAYS_IDLE_LIMIT_MS`, 10 s), the
 * Worker sweeps once a minute, so a few sweeps with room; past it, a replay that never came posts without it.
 */
export const STATS_HISTORY_REPLAY_WAIT_MS_ADAPTATION = 300_000;

/**
 * Adaptation (LCM-RP; RB-6): `/api/stats/replay/<id>` answers the launcher's `ReplayEntry` -- `id, room, map, rules,
 * startedAt, seconds, players [{ name, team }], result?, host?` as the public listing writes it (`replay/http.ts`
 * `publicReplayEntry`, never an account id) -- then `mode` (the named match's, when it has one), `matchId` (the named
 * match, or null with none named), and (E17, B-83: the replay's GAME DETAILS) `region` and `lobbyName`, the named match's
 * as its match view serves them (`match.region`, `STATS_MATCH_REGION_ADAPTATION`; `match.settings.lobbyName`, none for a
 * password game, `STATS_PRIVATE_LOBBY_NAME_ADAPTATION`), each null with none named or none known. 404 exactly where the public fetch is (no split, no host holding it, a host not
 * updated), and for a `match` that is not an ended match naming this replay (MS.R7: a running match is never served, not
 * even by its replay's entry; LATER 1796: whatever its privacy).
 */
export const STATS_REPLAY_ENTRY_ADAPTATION = 'replay entry: the public listing\'s ReplayEntry fields, then mode (the named match\'s), matchId, and the named match\'s region and lobbyName as its match view serves them (each or null); 404 where the public fetch is, or for a match= not an ended match naming it' as const;

/** LCM-RP: the longest `match` the replay entry reads (as the public fetch's, `replay/http.ts` `MATCH_ID_MAX`). */
const REPLAY_MATCH_ID_MAX = 128;

/** `STATS_REPLAY_PAGE_ADAPTATION`'s path of a replay and its match. */
export function replayPagePath(replayId: string, matchId: string): string {
  return `/${REPLAY_PAGE_SEGMENT}/${replayId}?match=${encodeURIComponent(matchId)}`;
}

/**
 * LCM-RP (RB-6, RB-12): the replay `id` as the public may read it (`STATS_REPLAY_ENTRY_ADAPTATION`) -- its entry and the
 * ended match `match` names (null when none is named; an empty `match` is none) -- or null. The replay page's head
 * (`replayLinkHttp.ts`) reads the same rule.
 */
export function publicReplayOf(
  store: Pick<ServiceStore, 'matchHistoryRow'>, replays: PublicReplaySource | undefined, id: string, match: string | null,
): { entry: Record<string, unknown>; match: MatchRow | null } | null {
  if (replays === undefined || !REPLAY_ID_PATTERN.test(id)) return null;
  let m: MatchRow | null = null;
  if (match !== null && match !== '') {
    m = match.length > REPLAY_MATCH_ID_MAX ? null : store.matchHistoryRow(match);   // MS.R7: ended only
    if (!m || m.replayId !== id) return null;                            // LATER 1796: whatever its privacy
  }
  const entry = publicReplayEntry(replays, id, m?.id ?? null);
  return entry ? { entry, match: m } : null;
}

const WINDOW_MS = 10_000;
const LIMIT = 30;
const CACHE_MAX = 512;
/**
 * C-2 (an adaptation): the drawn cards kept, the oldest dropped. A 1200 x 675 card over a map still is ~0.5-1.5 MB of PNG,
 * so 64 x ~1 MB = ~64 MB (at most ~96 MB at 1.5 MB); kept at 64 -- raising it past ~128 MB is not worth the memory.
 */
export const PNG_MAX_ADAPTATION = 64;
const PNG_MAX = PNG_MAX_ADAPTATION;
/**
 * C-2 (an adaptation): an ended match's card is immutable once drawn -- the route serves only ended matches (MS.R7) and
 * keeps the first drawing -- so it is served for a day as immutable: Discord's and the edge's fetches reuse it. An answer
 * asked for again within its 10 s goes out with what is left of them (LATER 3112), then with the day again. Every other
 * answer keeps `STATS_API_CACHE_ADAPTATION`'s 10 s.
 */
export const STATS_MATCH_CARD_CACHE_ADAPTATION = 'public, max-age=86400, immutable' as const;

/**
 * Lane NAMES (an adaptation; the second reader's (2) on 1e6befe6f5): a post-match card's address carries `?v=`, the first
 * 12 characters of the base64url sha256 of its seats' names as stored (`match_players.name`, in the rows' order), so a
 * card whose names change -- a deleted player's seat relabelled -- has a NEW address: the match page's head, the replay
 * page's and the history feed link the new card at once. The route reads `v` only to
 * choose the Cache-Control (`STATS_MATCH_CARD_OTHER_VERSION_CACHE_ADAPTATION`); the drawing ignores it: any `v` answers the
 * card drawn now (central keeps its drawings by the same version, so it never serves the old one).
 */
export const MATCH_CARD_NAMES_VERSION_ADAPTATION = 'a match card\'s address ends ?v=<first 12 of base64url sha256 of its seats\' names in row order>; the route reads v only to choose the Cache-Control' as const;

/**
 * Lane NAMES (an adaptation; the second reader on 2f1009e1b3): only the CURRENT version of a card is kept a day
 * (`STATS_MATCH_CARD_CACHE_ADAPTATION`). A request whose `v` is not the card's version now, or that has none, is answered with the card drawn now under this short cache, never immutable, so no edge
 * keeps an old drawing, with an old name, under an address the pages will link later.
 */
export const STATS_MATCH_CARD_OTHER_VERSION_CACHE_ADAPTATION = 'public, max-age=10' as const;

/** `MATCH_CARD_NAMES_VERSION_ADAPTATION`'s version of a card drawing `names` (its seats' stored names, in row order). */
export function matchCardVersion(names: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(names)).digest('base64url').slice(0, 12);
}

/** `MATCH_CARD_NAMES_VERSION_ADAPTATION`: the post-match card's path of the match `id` whose seats are named `names`. */
export function matchCardPath(id: string, names: readonly string[]): string {
  return `${STATS_API_PATH}match/${encodeURIComponent(id)}/card.png?v=${matchCardVersion(names)}`;
}
const TODAY_TOP = 10;

/** The store's reads these routes take. */
export type StatsApiStore = Pick<ServiceStore,
  'accountByName' | 'account' | 'accountStats' | 'accountRespawnKills' | 'matchHistoryRow' | 'matchRow' | 'matchPlayers' | 'matchRounds' | 'matchEvents' | 'matchDamage'
  | 'matchesPage' | 'accountMatchesPage' | 'accountMapCounts' | 'countedWeaponKills' | 'resultsRowsAfter' | 'pendingRestores' | 'matchHistoryAfter' | 'matchHistoryLatest'>
  /** LCM-7: the clan store, for a card's clan tags (`seatClanTagText`); absent, no tag is drawn. Lane NAMES: the deleted seats (`STATS_DELETED_SEAT_ADAPTATION`); absent, none. */
  & Partial<Pick<ServiceStore, 'clan' | 'isDeletedAccount' | 'hasAccount'>>;

export interface StatsApiOptions {
  store: StatsApiStore;
  /** PSYNC-2: the accounts off every board at `now` (`edition.ts`, `EntryRules.offLadder`), for the day's board (OT.R33 call 11). */
  offLadder: (now: number) => ReadonlySet<number>;
  /**
   * The lobby service's live games (`RoomService.lobbyLinks`): the private card's source; absent, every card is 404.
   * LATER 1796: with LCM-3's live readers (`RoomService`'s, `LiveCardLobby`), the card is the game's live card, its seats
   * named (`liveLobbyCardOf`); a stand-in without them draws the summary's card.
   */
  lobby?: { lobbyLinks(): { id: string; view: LinkView }[] } & Partial<LiveCardLobby>;
  /** LATER 1796, the review's F1: the private cards `/api/live` handed out; absent, the process's (`sharedPrivateCards`). */
  privateCards?: IssuedPrivateCards;
  /** The ladder (`LadderService`); absent, every player is off the board. */
  ladder?: { board(): BoardEntry[] };
  /** The day fold; absent, built here over the store's audit rows (`resultsRowsAfter`) and owed markers. */
  dayFold?: DayFold;
  /**
   * MS-8: the public replays' source (MS-6's `publicReplayUrlFor`: central's split -- its hosted index and directory --
   * and the store); a match's `replay` is that path, null for a host whose hello lacks `publicReplays` or an unknown id.
   * Absent (no split), every `replay` is null.
   */
  replays?: PublicReplaySource;
  /** LCM-7: the card assets (medals, wordmark, map stills); absent, the process's (`cardAssets()`). */
  assets?: CardAssets;
  /** C-2: the render budget (tests); absent, the process's one (`sharedRenderBudget`). */
  renderBudget?: CardRenderBudget;
  /** C-2: the SVG-to-PNG renderer (tests); absent, `renderLobbyPng`. */
  render?: (svg: string) => Promise<Buffer>;
  trustProxy?: boolean;
  log?: (line: { level: string; msg: string; status?: number }) => void;
  now?: () => number;
}

/** An answer as made; C-2: its own `cacheControl` (absent: 10 s on a 200, else no-store) and extra `headers` (a 503's Retry-After). */
type Answer = { status: number; body: string | Buffer; type: string; cacheControl?: string; headers?: Record<string, string> };
const JSON_TYPE = 'application/json; charset=utf-8';
const notFound = (): Answer => ({ status: 404, body: JSON.stringify({ error: 'not found' }), type: JSON_TYPE });
const ok = (value: unknown): Answer => ({ status: 200, body: JSON.stringify(value), type: JSON_TYPE });

/** `decodeURIComponent`, or null for a bad escape. */
function decoded(segment: string): string | null {
  try { return decodeURIComponent(segment); } catch { return null; }
}

/** A map code's display name: `MP<n>`'s the lobby card's disc descriptions (`lobbyCard.ts` `mapName`); else null. */
function mapNameOf(map: string | null): string | null {
  const m = map === null ? null : /^MP(\d{1,3})$/.exec(map);
  return m ? levelName(Number(m[1])) : null;
}

/**
 * DAY-VARIANT-STATS (product track, an adaptation; the owner's ruling "the Day variants are first maps everywhere"): a
 * match's served map name and variant -- where its settings carry a `MAP_VARIANTS` pair with its stem (`matchVariantOf`,
 * the intake's `settings.variant`), the variant's title (`variantTitle`: "Abandoned (Day)") and `variant`; else the
 * stem's name and no `variant` key (a plain match's fields as before). The stem is served unchanged beside it.
 */
function mapFieldsOf(map: string | null, settings: Record<string, unknown> | null): { mapName: string | null; variant?: MapVariant } {
  const variant = matchVariantOf(map, settings?.['variant']);
  return variant === null || map === null ? { mapName: mapNameOf(map) } : { mapName: variantTitle(map, variant) ?? mapNameOf(map), variant };
}

/** DAY-VARIANT-STATS: a history feed row's `variant` (`mapFieldsOf`'s), no key for a plain match. */
function variantFieldOf(m: Pick<MatchRow, 'map' | 'settings'>): { variant?: MapVariant } {
  const { variant } = mapFieldsOf(m.map, m.settings);
  return variant === undefined ? {} : { variant };
}

/** `limit`: absent or not a number, the default; else clamped to 1..max. */
function limitOf(q: URLSearchParams): number {
  const raw = q.get('limit');
  const n = raw === null || raw.trim() === '' ? NaN : Number(raw);
  if (!Number.isFinite(n)) return STATS_PAGE_LIMIT_DEFAULT_ADAPTATION;
  return Math.min(STATS_PAGE_LIMIT_MAX_ADAPTATION, Math.max(1, Math.trunc(n)));
}

/** `limit` of the history route: absent or not a number, the most; else clamped to 1..the most. */
function historyLimitOf(q: URLSearchParams): number {
  const raw = q.get('limit');
  const n = raw === null || raw.trim() === '' ? NaN : Number(raw);
  if (!Number.isFinite(n)) return STATS_HISTORY_LIMIT_MAX_ADAPTATION;
  return Math.min(STATS_HISTORY_LIMIT_MAX_ADAPTATION, Math.max(1, Math.trunc(n)));
}

/** `STATS_HISTORY_CURSOR_ADAPTATION`'s cursor of a match (LCM-18a: its close number). */
function historyCursorOf(m: { closedSeq?: number | null }): string {
  return Buffer.from(String(m.closedSeq ?? 0), 'utf8').toString('base64url');
}
/** The cursor `after` names; null with none; 'bad' for one that is not a cursor. */
function afterOf(q: URLSearchParams): { seq: number } | null | 'bad' {
  const raw = q.get('after');
  if (raw === null || raw === '') return null;
  if (!/^[A-Za-z0-9_-]{1,512}$/.test(raw)) return 'bad';
  const m = /^(\d{1,15})$/.exec(Buffer.from(raw, 'base64url').toString('utf8'));
  return m ? { seq: Number(m[1]) } : 'bad';
}

/** `STATS_CURSOR_ADAPTATION`. */
function cursorOf(m: { startedAt: number; id: string }): string {
  return Buffer.from(`${m.startedAt}:${m.id}`, 'utf8').toString('base64url');
}
/** The cursor `before` names; null with none; 'bad' for one that is not a cursor. */
function beforeOf(q: URLSearchParams): { startedAt: number; id: string } | null | 'bad' {
  const raw = q.get('before');
  if (raw === null || raw === '') return null;
  if (!/^[A-Za-z0-9_-]{1,512}$/.test(raw)) return 'bad';
  const m = /^(-?\d{1,16}):([\x21-\x7e]{1,200})$/.exec(Buffer.from(raw, 'base64url').toString('utf8'));
  return m ? { startedAt: Number(m[1]), id: m[2]! } : 'bad';
}

/**
 * Lane NAMES (`deletedNames.ts`; an adaptation): a seat whose account was a passwordless profile's that its removal deleted
 * is served `deleted: true` -- its name the label its row holds (`DELETED_PLAYER_LABEL_ADAPTATION`), which the match page
 * draws as text, never a link to a player page; every other seat has no `deleted` key, so its answer is as before.
 */
export const STATS_DELETED_SEAT_ADAPTATION = 'a deleted profile\'s seat: deleted: true, its name the label its row holds; no deleted key otherwise' as const;

/** A seat's public row (`STATS_SEATS_AS_NAMES_ADAPTATION`); lane NAMES: `deleted` (`STATS_DELETED_SEAT_ADAPTATION`). */
function playerOf(p: MatchPlayerRow, deleted = false): Record<string, unknown> {
  return {
    name: capName(p.name), bot: p.seat.startsWith('cpu:'), ...(deleted ? { deleted: true } : {}), side: p.side, joinedInProgress: p.joinedInProgress, playedMs: p.playedMs,
    kills: p.kills, deaths: p.deaths, suicides: p.suicides, teamKills: p.teamKills, headShots: p.headShots, hits: p.hits, shots: p.shots,
    score: p.score, bombsPlanted: p.bombsPlanted, bombsDefused: p.bombsDefused, rescues: p.rescues, roundsWon: p.roundsWon, roundsLost: p.roundsLost,
    assists: p.assists, damage: p.damage,                                 // LCM-6b (LCM.R4): per match, never the career's
  };
}

/**
 * A match's settings as served (`STATS_PRIVATE_LOBBY_NAME_ADAPTATION`). LCM-18a: the row, so a password game known only
 * by the ledger (`reason 'password'`) hides its lobby name too. LATER 1796, the review's F2: a match of unknown privacy
 * (no `password` fact) is served now, so its name is shown only when central knew the game public (`password: false`).
 */
function settingsOf(m: Pick<MatchRow, 'settings' | 'reason'>): Record<string, unknown> | null {
  const s = m.settings;
  if (!s) return null;
  if (s['password'] === false && m.reason !== 'password') return s;
  const { lobbyName: _name, ...rest } = s;
  return rest;
}

const PAGE_ADAPTATIONS = ['STATS_PAGE_LIMIT_MAX_ADAPTATION', 'STATS_CURSOR_ADAPTATION'];

/** LATER 1796: whether a lobby stand-in carries LCM-3's live readers (the private card is then its live card). */
function isLiveCardLobby(l: Partial<LiveCardLobby>): l is LiveCardLobby {
  return typeof l.liveRoster === 'function' && typeof l.liveRounds === 'function' && typeof l.liveRespawnScore === 'function'
    && typeof l.liveNextMap === 'function' && typeof l.liveBots === 'function';
}

/**
 * LCM-8 (`STATS_MATCH_LIVE_ADAPTATION`; LCM.R3 amends MS.R7): the match a route segment's id names as the public may read
 * it -- an ended match (`live` false), or an open one (`live` true) -- else null: an unknown id or an empty one. The match
 * page's head (`matchPageHttp.ts`) reads the same rule. An open match started `LIVE_MATCH_STALE_MS_ADAPTATION` or more
 * before `now` is served `live` false (its ended rounds still: the row stays open). LCM-18a: started by central's clock --
 * the open's `openedAt` -- and by the host's `startedAt` only on a row without it (`LIVE_MATCH_STALE_FROM_ADAPTATION`).
 * LATER 1796 (`MATCH_PRIVATE_SHOWN_ADAPTATION`, the owner, 2026-11-29): a password game's match, and one whose privacy
 * central never recorded, is served as any other -- LCM-15's unknown-privacy rule existed only to keep private games out.
 */
export function publicMatchOf(store: Pick<ServiceStore, 'matchRow'>, id: string, now: number = Date.now()): { row: MatchRow; live: boolean } | null {
  if (id === '') return null;
  const m = store.matchRow(id);
  if (!m) return null;
  if (m.ended !== null) return { row: m, live: false };
  return { row: m, live: now - (m.openedAt ?? m.startedAt) < LIVE_MATCH_STALE_MS_ADAPTATION };
}

/**
 * The cache's key (the review's F3): the path, and on a page route (its last segment `matches`) the clamped `limit`
 * and the cursor `before` names -- no other query member, so a junk query string shares its route's entry and adds none.
 * A player's routes are kept by the player: the name as `accountByName` compares it (`nameKey`), not as the address writes it.
 */
function cacheKeyOf(asked: string, q: URLSearchParams, today: string): string {
  const of = /^player\/([^/]*)(\/.*)?$/.exec(asked.slice(STATS_API_PATH.length));
  const named = of ? decoded(of[1]!) : null;
  const path = named === null ? asked : `${STATS_API_PATH}player/${encodeURIComponent(nameKey(named))}${of![2] ?? ''}`;
  // V21-W: the today route and card by the day asked (TODAY_DAY_ROUTE_ADAPTATION). No day=, or today's, shares the plain
  // key (the same answer), so a past day's key is never written while that day was still today: a live card kept in
  // the last seconds before midnight is never served as the closed day's (the review's F2)
  if (path === `${STATS_API_PATH}today` || path === `${STATS_API_PATH}today.png`) return q.has('day') && q.get('day') !== today ? `${path}?day=${q.get('day')}` : path;
  if (path === `${STATS_API_PATH}history`) {
    if (q.get('latest') === '1') return `${path}?latest=1`;             // LCM-8: the latest cursor apart from the pages
    // LCM-7: the history route by its clamped limit and its cursor, as a page route
    const after = afterOf(q);
    return `${path}?limit=${historyLimitOf(q)}&after=${after === null ? '' : after === 'bad' ? 'bad' : after.seq}`;
  }
  if (path.startsWith(`${STATS_API_PATH}${REPLAY_PAGE_SEGMENT}/`)) return `${path}?match=${q.get('match') ?? ''}`;   // LCM-RP: by its match
  // lane NAMES (the delta reviewer's F1): a match card by its version too (MATCH_CARD_NAMES_VERSION_ADAPTATION), so a new
  // address is never answered from the old address's entry; the drawing itself is kept by the version now (`matchCard`)
  const last = path.slice(path.lastIndexOf('/') + 1);
  if (path.startsWith(`${STATS_API_PATH}match/`) && last === 'card.png') return `${path}?v=${q.get('v') ?? ''}`;
  if (last !== 'matches') return path;
  const before = beforeOf(q);
  return `${path}?limit=${limitOf(q)}&before=${before === null ? '' : before === 'bad' ? 'bad' : `${before.startedAt}:${before.id}`}`;
}

export function statsApiHandler(o: StatsApiOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const now = o.now ?? Date.now;
  const store = o.store;
  // MS-2's F5: built once here, after the results worker's open (the handler is made after `createServices`), so the
  // owed restores are settled; each answer built advances it over the rows appended since (`resultsRowsAfter`).
  const fold = o.dayFold ?? new DayFold({
    rows: (afterId) => store.resultsRowsAfter(RESULTS_AUDIT_FILE, afterId), pending: () => store.pendingRestores(), now,
  });
  const assets = (): CardAssets => o.assets ?? cardAssets();
  const hits = new Map<string, number[]>();
  const cache = new Map<string, { at: number; answer: Answer }>();
  const pngs = new Map<string, Buffer>();
  let swept = 0;
  /** A drawn card kept by its key, the oldest dropped past `PNG_MAX`. */
  const keepPng = (key: string, png: Buffer): void => {
    pngs.set(key, png);
    if (pngs.size > PNG_MAX) pngs.delete(pngs.keys().next().value!);
  };
  const render = o.render ?? renderLobbyPng;
  const flights = new SingleFlight<Buffer>();
  /**
   * C-2: the card held under `key`, else drawn from `svg()` within the render budget (`budgetedRender`), as an answer: a
   * 200 PNG (`cacheControl` its own, absent the 10 s), or 503 with `Retry-After` past the budget.
   */
  const pngAnswer = async (kind: string, key: string, svg: () => string, cacheControl?: string): Promise<Answer> => {
    const r = await budgetedRender(key, {
      cached: pngs.get(key), flights, kind, log: o.log, budget: o.renderBudget ?? sharedRenderBudget(), render: () => render(svg()), keep: (png) => keepPng(key, png),
    });
    if (r.png === undefined) {
      return { status: 503, body: busyBody(r.busy), type: JSON_TYPE, headers: { 'retry-after': String(r.busy) } };
    }
    return { status: 200, body: r.png, type: 'image/png', ...(cacheControl === undefined ? {} : { cacheControl }) };
  };

  const sweep = (at: number): void => {
    if (at - swept < WINDOW_MS) return;
    swept = at;
    for (const [k, ts] of hits) if (at - ts[ts.length - 1]! >= WINDOW_MS) hits.delete(k);
    for (const [k, c] of cache) if (at - c.at >= STATS_API_CACHE_ADAPTATION) cache.delete(k);
  };
  const allow = (address: string, at: number): boolean => {
    const prev = (hits.get(address) ?? []).filter((t) => at - t < WINDOW_MS);
    if (prev.length >= LIMIT) { hits.set(address, prev); return false; }
    prev.push(at);
    hits.set(address, prev);
    return true;
  };
  const send = (res: ServerResponse, status: number, body: string | Buffer, type: string, cacheControl: string, headers: Record<string, string> = {}): void => {
    res.writeHead(status, {
      ...headers, 'content-type': type, 'access-control-allow-origin': '*', 'cache-control': cacheControl, 'content-length': Buffer.byteLength(body),
    });
    res.end(body);
  };

  /** The account a player route names, or null (unknown, a bot's name, a bad escape). */
  const accountOf = (segment: string): { id: number; name: string } | null => {
    const name = decoded(segment);
    if (name === null || name === '') return null;
    const a = store.accountByName(name);
    return a ? { id: a.id, name: capName(a.name) } : null;
  };

  const player = (segment: string): Answer => {
    const a = accountOf(segment);
    if (!a) return notFound();
    const record = decodeAccountStats(store.accountStats(a.id));
    const entries = o.ladder?.board() ?? null;
    return ok({ name: a.name, ...publicPlayer(record, store.accountRespawnKills(a.id), entries ? { accountId: a.id, entries } : null) });
  };

  /** LCM-7: an account's name cell's medal and tag (`STATS_CARD_CELLS_ADAPTATION`), the board read once per answer. */
  const cellsOf = (): ((account: number | null) => { medal: number; tag: string }) => {
    const entries = o.ladder?.board() ?? [];
    const position = new Map(entries.map((e) => [e.accountId, e.position]));
    return (account) => {
      if (account === null) return { medal: 0, tag: '' };
      const at = position.get(account);
      const tag = store.clan ? seatClanTagText(store as Pick<ServiceStore, 'account' | 'clan'>, account) : '';
      return { medal: at === undefined ? 0 : medalOf(at, entries.length), tag };
    };
  };

  /**
   * The UTC day's board: the top ten (with each account's cell for the card), the totals. Neither holds an account banned now
   * (OT.R33 call 11, as every other board; a past day's too) or a deleted one: the next moves up, and the list and the totals
   * count the same accounts.
   */
  const todayState = (at: number): { day: string; since: number; top: (TodayRow & { account: number })[]; total: { matches: number; players: number } } => {
    fold.advance();
    const since = utcDayStart(at);
    const cell = cellsOf();
    const banned = o.offLadder(now());
    const asked = new Map<number, boolean>();                             // each account looked up once
    const out = (id: number): boolean => {
      let is = asked.get(id);
      if (is === undefined) asked.set(id, (is = banned.has(id) || !(store.hasAccount ? store.hasAccount(id) : store.account(id))));
      return is;
    };
    const top = fold.top(TODAY_TOP, at, out).flatMap((t) => {
      const a = store.account(t.account);
      return a ? [{ account: t.account, name: capName(a.name), kills: t.kills, matches: t.matches, ...cell(t.account) }] : [];
    });
    const entries = fold.since(since).filter((e) => utcDayOf(e.at) === utcDayOf(at) && !out(e.account));
    const matches = new Set(entries.map((e) => `${e.match.room}:${e.match.serial}:${e.match.startedAt}`));
    const players = new Set(entries.map((e) => e.account));
    return { day: utcDayOf(at), since, top, total: { matches: matches.size, players: players.size } };
  };
  /** `TODAY_IMAGE_HASH_ADAPTATION`; V21-W: a closed day's material marked final (`TODAY_DAY_ROUTE_ADAPTATION`). */
  const todayHash = (t: ReturnType<typeof todayState>, final = false): string => {
    const material: unknown[] = [t.day, t.total, t.top.map((r) => [r.name, r.medal, r.tag, r.kills, r.matches])];
    if (final) material.push('final');
    return createHash('sha256').update(JSON.stringify(material)).digest('base64url').slice(0, 16);
  };
  /**
   * V21-W (`TODAY_DAY_ROUTE_ADAPTATION`): the day `day=` asks -- undefined for none or today's (today's answer), null for
   * one not served (malformed, future, no longer kept: 404), else that past day's first ms.
   */
  const askedDay = (q: URLSearchParams, at: number): number | null | undefined => {
    if (!q.has('day')) return undefined;
    const day = q.get('day') ?? '';
    const today = utcDayOf(at);
    if (day === today) return undefined;
    if (day > today || !fold.keeps(day)) return null;
    return Date.parse(`${day}T00:00:00Z`);
  };

  const today = (at: number, q: URLSearchParams): Answer => {
    const past = askedDay(q, at);
    if (past === null) return notFound();
    if (past !== undefined) {
      const t = todayState(past);
      return ok({
        day: t.day, since: t.since, top: t.top.map((r) => ({ name: r.name, kills: r.kills, matches: r.matches })), total: t.total,
        image: `${STATS_API_PATH}today.png?day=${t.day}&v=${todayHash(t, true)}`,   // V21-W: TODAY_DAY_ROUTE_ADAPTATION
        final: true,
        adaptations: ['DAY_FOLD_UTC_ADAPTATION', 'TODAY_DAY_ROUTE_ADAPTATION'],
      });
    }
    const t = todayState(at);
    return ok({
      day: t.day, since: t.since, top: t.top.map((r) => ({ name: r.name, kills: r.kills, matches: r.matches })), total: t.total,
      image: `${STATS_API_PATH}today.png?v=${todayHash(t)}`,                // LCM-7: TODAY_IMAGE_HASH_ADAPTATION
      adaptations: ['DAY_FOLD_UTC_ADAPTATION'],
    });
  };

  const todayPng = async (at: number, q: URLSearchParams): Promise<Answer> => {
    const past = askedDay(q, at);
    if (past === null) return notFound();
    if (past !== undefined) {
      // V21-W: the closed day's card (TODAY_DAY_ROUTE_ADAPTATION), drawn at its close, kept apart from today's by its key
      const t = todayState(past);
      return pngAnswer('today', `today:${t.day}:final:${todayHash(t, true)}`,
        () => todayCardSvg({ day: t.day, at: past + DAY_MS, total: t.total, top: t.top, final: true }, assets()));
    }
    const t = todayState(at);
    // C-2: within the render budget
    return pngAnswer('today', `today:${todayHash(t)}`, () => todayCardSvg({ day: t.day, at, total: t.total, top: t.top }, assets()));
  };

  /** LCM-8: `STATS_MATCH_REGION_ADAPTATION` -- the directory's record carries its region beside the name it never serves. */
  const regionOf = (hostId: string): string | null => {
    const rec = o.replays?.directory.get(hostId) as { region?: unknown } | null | undefined;
    return typeof rec?.region === 'string' ? rec.region : null;
  };

  /**
   * A match's public view (the match route's JSON), and its seats' rows in the same order. LCM-8: an open match
   * (`live`) answers its ended rounds and only their events (`STATS_MATCH_LIVE_ADAPTATION`). LCM-15: `live` as
   * `publicMatchOf` said (an open match past `LIVE_MATCH_STALE_MS_ADAPTATION` is not), its events still its ended rounds'.
   * WM-DATA task 4: `withDamage` -- the match route's alone -- reads the damage rows into the served events
   * (`STATS_MATCH_DAMAGE_EVENTS_ADAPTATION`); the card and the history feed never read them.
   */
  const matchView = (m: MatchRow, live: boolean = m.ended === null, withDamage = false): { view: Record<string, unknown> & PostMatchView; rows: MatchPlayerRow[] } => {
    const players = store.matchPlayers(m.id);
    const names = new Map(players.map((p) => [p.seat, capName(p.name)]));
    const nameOf = (seat: string | null): string | null => (seat === null ? null : names.get(seat) ?? null);
    const open = m.ended === null;
    const rounds = store.matchRounds(m.id);
    const lastEnded = rounds.reduce((n, r) => Math.max(n, r.round), 0);
    const events = store.matchEvents(m.id).filter((e) => !open || e.round <= lastEnded).map((e) => ({ ...e, actor: nameOf(e.actor), target: nameOf(e.target) }));
    // WM-DATA task 4 (STATS_MATCH_DAMAGE_EVENTS_ADAPTATION): the damage among the served events, kind 'damage' -- the awards
    // below read the recorded events only
    const damage = !withDamage ? [] : store.matchDamage(m.id).filter((d) => !open || d.round <= lastEnded).map((d) => ({
      round: d.round, seq: d.seq, tick: d.tick, kind: 'damage', actor: nameOf(d.attacker), target: nameOf(d.victim), weapon: d.weapon, part: null, how: null,
      hitPart: d.part, health: d.health,
    }));
    // the review's fold: one order, with or without damage -- round, tick, the recorded events before the damage, then seq
    const servedEvents = [...events, ...damage].sort((x, y) => x.round - y.round || x.tick - y.tick
      || Number(x.kind === 'damage') - Number(y.kind === 'damage') || x.seq - y.seq);
    const cell = cellsOf();
    // lane NAMES: a deleted profile's seat marked (STATS_DELETED_SEAT_ADAPTATION)
    const deletedSeat = (p: MatchPlayerRow): boolean => p.account !== null && store.isDeletedAccount?.(p.account) === true;
    const served = players.map((p) => ({ ...playerOf(p, deletedSeat(p)), ...cell(p.account) }));   // LCM-8: STATS_CARD_CELLS_ADAPTATION
    // MS-8: MS-6's public path, `?match=` the row's own id (two hosts' equal ids resolve to this match's)
    const replay = m.replayId === null || o.replays === undefined ? null : publicReplayUrlFor(o.replays, m.replayId, m.id);
    const view = {
      match: {
        id: m.id, map: m.map, ...mapFieldsOf(m.map, m.settings), mode: m.mode, settings: settingsOf(m), startedAt: m.startedAt, endedAt: m.endedAt,
        ended: m.ended, host: nameOf(m.host === '' ? null : m.host), counted: m.counted, reason: m.reason,
        replay,
        replayPage: replay === null || m.replayId === null ? null : replayPagePath(m.replayId, m.id),   // LCM-RP: STATS_REPLAY_PAGE_ADAPTATION
        assistsTracked: m.assistsTracked,                                 // LCM-6b: STATS_ASSISTS_TRACKED_ADAPTATION
        live,                                                             // LCM-8: STATS_MATCH_LIVE_ADAPTATION
        region: m.region ?? regionOf(m.hostId),                           // LCM-8, WM-3: STATS_MATCH_REGION_ADAPTATION -- the stored region first
      },
      players: served,
      // an emptied round with no hand-over records `winner: null` (MS-3's accepted reading): served as null, unknown
      rounds,
      events: servedEvents,
      awards: awardsOf(served as unknown as PostMatchPlayer[], events),                                // LCM-8: STATS_MATCH_AWARDS_ADAPTATION
      adaptations: [
        'STATS_PRIVATE_LOBBY_NAME_ADAPTATION', 'MATCH_MODE_NAMES_ADAPTATION', 'REPLAY_JOIN_TOLERANCE_MS_ADAPTATION', 'STATS_SEATS_AS_NAMES_ADAPTATION',
        'MATCH_ROUND_REASONS_ADAPTATION', 'MATCH_KILL_PART_OF_CAUSE_ADAPTATION', 'MATCH_EVENTS_PER_ROUND_MAX_ADAPTATION', 'MATCH_EVENTS_UNCOUNTED_RETENTION_DAYS_ADAPTATION',
        'STATS_ASSISTS_TRACKED_ADAPTATION', 'MATCH_DAMAGE_ROUNDING_ADAPTATION', 'MATCH_ASSISTS_TRACKED_ADAPTATION',
        'STATS_MATCH_LIVE_ADAPTATION', 'STATS_MATCH_REGION_ADAPTATION', 'STATS_CARD_CELLS_ADAPTATION', 'STATS_MATCH_AWARDS_ADAPTATION',
        'LIVE_MATCH_STALE_MS_ADAPTATION', 'LIVE_MATCH_STALE_FROM_ADAPTATION', 'STATS_REPLAY_PAGE_ADAPTATION',
        'STATS_MATCH_DAMAGE_EVENTS_ADAPTATION', 'MATCH_DAMAGE_EVENTS_PER_ROUND_MAX_ADAPTATION', 'MATCH_ROUND_DAMAGE_SHAPE_ADAPTATION',
        'STATS_DELETED_SEAT_ADAPTATION',                                  // lane NAMES
      ],
    };
    return { view: view as unknown as Record<string, unknown> & PostMatchView, rows: players };
  };

  /**
   * An ended match's row by its route segment; null for an unknown id, a bad escape or an open match (MS.R7). LATER 1796:
   * whatever its privacy (`MATCH_PRIVATE_SHOWN_ADAPTATION`).
   */
  const endedMatch = (segment: string): MatchRow | null => {
    const id = decoded(segment);
    // MS.R7: an open match is whereabouts -- answered exactly as an unknown id
    return id === null || id === '' ? null : store.matchHistoryRow(id);
  };

  /** LCM-8 (LCM.R3): an ended match, or an open one served live (`publicMatchOf`); else 404 as an unknown id. */
  const match = (segment: string): Answer => {
    const id = decoded(segment);
    const m = id === null ? null : publicMatchOf(store, id, now());
    return m ? ok(matchView(m.row, m.live, true).view) : notFound();   // WM-DATA task 4: the one reader of the damage rows
  };

  /** LCM-7: the post-match card's view -- the match route's JSON (each player's name cell and the awards, LCM-8). */
  const postMatchView = (m: MatchRow): PostMatchView => matchView(m).view;

  const matchCard = async (segment: string, q: URLSearchParams): Promise<Answer> => {
    const m = endedMatch(segment);
    if (!m) return notFound();
    // C-2: within the render budget; an ended match's card is immutable (STATS_MATCH_CARD_CACHE_ADAPTATION). Lane NAMES:
    // kept under the names it draws, so a seat relabelled at a deletion is drawn again -- never the old card from here;
    // and only the current version is answered immutable (STATS_MATCH_CARD_OTHER_VERSION_CACHE_ADAPTATION)
    const version = matchCardVersion(store.matchPlayers(m.id).map((p) => p.name));   // MATCH_CARD_NAMES_VERSION_ADAPTATION
    const cache = q.get('v') === version ? STATS_MATCH_CARD_CACHE_ADAPTATION : STATS_MATCH_CARD_OTHER_VERSION_CACHE_ADAPTATION;
    return pngAnswer('match', `match:${m.id}:${version}`, () => postMatchCardSvg(postMatchView(m), assets()), cache);
  };

  /** LCM-8 (LCM.R17 (g)): the newest listed match's cursor, or null (`STATS_HISTORY_LATEST_ADAPTATION`; LCM-18a: one read). */
  const latestCursor = (): string | null => {
    const last = store.matchHistoryLatest();
    return last ? historyCursorOf(last) : null;
  };

  /** LCM-RP: `STATS_HISTORY_REPLAY_WAIT_MS_ADAPTATION` -- the match's replay named, not held by any host yet, within the wait. */
  const replayPending = (m: MatchRow, replay: string | null, at: number): boolean =>
    replay === null && m.replayId !== null && m.endedAt !== null && o.replays !== undefined
      && Math.abs(at - m.endedAt) < STATS_HISTORY_REPLAY_WAIT_MS_ADAPTATION && resolvePublicReplay(o.replays, m.replayId, m.id) === null;

  /** LCM-7: the match history channel's feed (`STATS_HISTORY_CURSOR_ADAPTATION`, `STATS_HISTORY_PATHS_ADAPTATION`). */
  const history = (q: URLSearchParams): Answer => {
    if (q.get('latest') === '1') return ok({ matches: [], next: latestCursor() });   // LCM-8: LCM.R17 (g)
    const after = afterOf(q);
    if (after === 'bad') return { status: 400, body: JSON.stringify({ error: 'bad cursor' }), type: JSON_TYPE };
    const rows = store.matchHistoryAfter(after, historyLimitOf(q));
    const at = now();
    return ok({
      matches: rows.map((m) => {
        const id = encodeURIComponent(m.id);
        const { view, rows: seats } = matchView(m);
        const replay = (view.match as unknown as { replayPage: string | null }).replayPage;
        return {
          // lane NAMES: the card's address by the names it draws (MATCH_CARD_NAMES_VERSION_ADAPTATION)
          id: m.id, card: matchCardPath(m.id, seats.map((p) => p.name)), url: `/${MATCH_PAGE_SEGMENT}/${id}`, line: historyLine(view),
          ...variantFieldOf(m),                                         // DAY-VARIANT-STATS: as the match header's (`mapFieldsOf`)
          replay,                                                       // LCM-RP: STATS_REPLAY_PAGE_ADAPTATION (the Worker words the line)
          replayPending: replayPending(m, replay, at),                  // LCM-RP: STATS_HISTORY_REPLAY_WAIT_MS_ADAPTATION (the Worker holds it)
        };
      }),
      next: rows.length > 0 ? historyCursorOf(rows[rows.length - 1]!) : null,
    });
  };

  const header = (m: MatchRow): Record<string, unknown> => ({
    id: m.id, map: m.map, ...mapFieldsOf(m.map, m.settings), mode: m.mode, startedAt: m.startedAt, endedAt: m.endedAt, ended: m.ended, counted: m.counted, reason: m.reason,
    assistsTracked: m.assistsTracked,                                   // assists everywhere (gap D): STATS_ASSISTS_TRACKED_ADAPTATION
  });

  const matches = (q: URLSearchParams): Answer => {
    const before = beforeOf(q);
    if (before === 'bad') return { status: 400, body: JSON.stringify({ error: 'bad cursor' }), type: JSON_TYPE };
    const limit = limitOf(q);
    const rows = store.matchesPage(limit + 1, before, { listed: true });   // LCM-17; LATER 1796: every ended match, whatever its privacy
    const page = rows.slice(0, limit);
    return ok({
      matches: page.map((m) => ({ id: m.id, map: m.map, ...mapFieldsOf(m.map, m.settings), mode: m.mode, startedAt: m.startedAt, players: m.players, counted: m.counted })),
      ...(rows.length > limit ? { next: cursorOf(page[page.length - 1]!) } : {}),
      adaptations: ['MATCH_MODE_NAMES_ADAPTATION', ...PAGE_ADAPTATIONS],
    });
  };

  const playerMatches = (segment: string, q: URLSearchParams): Answer => {
    const a = accountOf(segment);
    if (!a) return notFound();
    const before = beforeOf(q);
    if (before === 'bad') return { status: 400, body: JSON.stringify({ error: 'bad cursor' }), type: JSON_TYPE };
    const limit = limitOf(q);
    const rows = store.accountMatchesPage(a.id, limit + 1, before);
    const page = rows.slice(0, limit);
    return ok({
      name: a.name,
      matches: page.map((r) => ({ match: header(r.match), player: playerOf(r.player) })),
      ...(rows.length > limit ? { next: cursorOf(page[page.length - 1]!.match) } : {}),
      adaptations: ['MATCH_MODE_NAMES_ADAPTATION', 'STATS_SEATS_AS_NAMES_ADAPTATION', 'STATS_ASSISTS_TRACKED_ADAPTATION', ...PAGE_ADAPTATIONS],
    });
  };

  /** LCM-12: `STATS_PLAYER_MAPS_ADAPTATION` -- the matches the player's list serves (LCM-17), counted per map. */
  const playerMaps = (segment: string): Answer => {
    const a = accountOf(segment);
    if (!a) return notFound();
    // DAY-VARIANT-STATS: keyed by the stem and its variant (`mapFieldsOf`), so a stem's Day is its own entry
    const counts = new Map<string, { map: string; fields: ReturnType<typeof mapFieldsOf>; matches: number }>();
    // LCM-17: the list's rows -- a password game's counts (MS.R7; LATER 1796)
    for (const { map, variant, matches } of store.accountMapCounts(a.id, STATS_PLAYER_MAPS_SCAN_MAX_ADAPTATION)) {
      const fields = mapFieldsOf(map, { variant });
      const key = fields.variant === undefined ? map : `${map} ${fields.variant}`;
      const had = counts.get(key);
      if (had) had.matches += matches; else counts.set(key, { map, fields, matches });
    }
    // a tie by map code, a stem's plain entry before its variant's (the key: the stem, then ' day')
    const maps = [...counts].sort((x, y) => y[1].matches - x[1].matches || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))
      .map(([, e]) => ({ map: e.map, ...(e.fields.variant !== undefined ? { variant: e.fields.variant } : {}), mapName: e.fields.mapName, matches: e.matches }));
    return ok({ name: a.name, maps, adaptations: ['STATS_PLAYER_MAPS_ADAPTATION'] });
  };

  /** LCM-RP (RB-6): `STATS_REPLAY_ENTRY_ADAPTATION`. */
  const replayEntry = (segment: string, q: URLSearchParams): Answer => {
    const id = decoded(segment);
    const hit = id === null ? null : publicReplayOf(store, o.replays, id, q.get('match'));
    if (!hit) return notFound();
    const mode = hit.match?.mode ?? '';
    // E17 (B-83): the named match's region and lobby name as its match view serves them -- `match.region` and
    // `match.settings.lobbyName` (`settingsOf`: none for a password game) -- so the replay's GAME DETAILS name them
    const m = hit.match;
    const lobbyName = m === null ? null : settingsOf(m)?.['lobbyName'];
    return ok({
      ...hit.entry, ...(mode !== '' ? { mode } : {}), matchId: m?.id ?? null,
      region: m === null ? null : m.region ?? regionOf(m.hostId),          // STATS_MATCH_REGION_ADAPTATION, as the match view's
      lobbyName: typeof lobbyName === 'string' && lobbyName !== '' ? lobbyName : null,
      adaptations: ['STATS_REPLAY_ENTRY_ADAPTATION'],
    });
  };

  const weapons = (segment: string): Answer => {
    const a = accountOf(segment);
    if (!a) return notFound();
    // LATER 1797 (STATS_WEAPON_KILLS_COUNTED_ADAPTATION): the counted matches' rows alone -- a respawn match's kills (and any
    // other uncounted match's) never reach the player's kills by weapon, which the player page sums row by row
    const weapons = store.countedWeaponKills(a.id);
    return ok({ name: a.name, weapons, adaptations: ['STATS_WEAPON_KILLS_ADAPTATION', 'STATS_WEAPON_KILLS_COUNTED_ADAPTATION', 'MATCH_KILL_PART_OF_CAUSE_ADAPTATION'] });
  };

  /**
   * W43.R7: the live private game whose card's hash is `hash`, as an id-free card; null for any other. LATER 1796
   * (`MATCH_PRIVATE_SHOWN_ADAPTATION`): the hash is its live card's (`liveLobbyCardOf`, as `/api/live` names it), and the
   * card draws its seats' names; a lobby without the live readers keys and draws the summary alone, as before.
   */
  const privateCard = (hash: string, at: number): { pub: PublicLobby; live: LiveLobbyCard | null } | null => {
    const lobby = o.lobby;
    if (!lobby) return null;                                              // no lobby service: every card is 404
    for (const { id, view } of lobby.lobbyLinks()) {
      if (!isLobbyId(id)) continue;
      const pub = lobbySummaryOf(view, id);
      if (pub.ended || !pub.private) continue;
      const live = isLiveCardLobby(lobby) ? liveLobbyCardOf(lobby, id, pub) : null;
      if ((live?.hash ?? pub.stateHash) !== hash) continue;
      const bare = withId({ ...pub, id: '' }, '', hash);
      return { pub: bare, live: live ? { ...live.card, id: '', stateHash: hash } : null };
    }
    // the review's F1 (PRIVATE_CARD_KEEP_MS_ADAPTATION): a hash /api/live handed out lately, its game's roster moved on
    // since -- the card as it was handed out
    const issued = (o.privateCards ?? sharedPrivateCards()).get(hash, at);
    return issued ? { pub: issued, live: issued } : null;
  };

  const answerFor = async (path: string, q: URLSearchParams, at: number): Promise<Answer> => {
    const segs = path.slice(STATS_API_PATH.length).split('/');
    const [head, a, b] = segs;
    if (head === 'today' && segs.length === 1) return today(at, q);       // V21-W: ?day= (TODAY_DAY_ROUTE_ADAPTATION)
    if (head === 'today.png' && segs.length === 1) return todayPng(at, q);   // LCM-7
    if (head === 'history' && segs.length === 1) return history(q);       // LCM-7
    if (head === 'match' && segs.length === 3 && b === 'card.png') return matchCard(a!, q);   // LCM-7; lane NAMES: by its v
    if (head === 'matches' && segs.length === 1) return matches(q);
    if (head === 'match' && segs.length === 2) return match(a!);
    if (head === REPLAY_PAGE_SEGMENT && segs.length === 2) return replayEntry(a!, q);   // LCM-RP: RB-6
    if (head === 'player' && segs.length === 2) return player(a!);
    if (head === 'player' && segs.length === 3 && b === 'matches') return playerMatches(a!, q);
    if (head === 'player' && segs.length === 3 && b === 'weapons') return weapons(a!);
    if (head === 'player' && segs.length === 3 && b === 'maps') return playerMaps(a!);   // LCM-12
    const card = head === 'card' && segs.length === 2 ? /^([A-Za-z0-9_-]{1,64})\.png$/.exec(a!) : null;
    if (card) {
      const hit = privateCard(card[1]!, at);
      if (!hit) return notFound();
      // C-2: within the render budget; LATER 1796: the live card, its seats named, where the lobby has the live readers
      return pngAnswer('private lobby', hit.pub.stateHash, () => (hit.live ? liveLobbyCardSvg(hit.live, new Date(at), assets()) : lobbyPreviewSvg(hit.pub, 'wide', new Date(at), assets())));
    }
    return notFound();
  };

  return (req: IncomingMessage, res: ServerResponse): boolean => {
    const url = req.url ?? '';
    const path = url.split('?')[0] ?? '';
    if (!path.startsWith(STATS_API_PATH)) return false;
    req.resume();
    const at = now();
    sweep(at);
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, o.trustProxy === true);
    if (!allow(limitAddressKey(address), at)) {
      o.log?.({ level: 'info', msg: 'stats api', status: 429 });
      res.writeHead(429, { 'retry-after': '10', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
      res.end();
      return true;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD', 'access-control-max-age': '600' });
      res.end();
      return true;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, '', 'text/plain; charset=utf-8', 'no-store');
      return true;
    }
    const head = req.method === 'HEAD';
    // LATER 3112: only an answer just made carries its own lifetime. A kept one (`leftMs`, what is left of its 10 s) carries
    // that and no more: its names were not read again, and a new 10 s, or a card's day, would show a deleted player's on.
    const reply = (a: Answer, leftMs: number | null = null): void => {
      o.log?.({ level: 'info', msg: 'stats api', status: a.status });
      const made = a.cacheControl ?? (a.status === 200 ? `public, max-age=${STATS_API_CACHE_ADAPTATION / 1000}` : 'no-store');
      send(res, a.status, head ? '' : a.body, a.type, leftMs === null ? made : `public, max-age=${Math.floor(leftMs / 1000)}`, a.headers);
    };
    const q = new URLSearchParams(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '');
    const key = cacheKeyOf(path, q, utcDayOf(at));
    const kept = cache.get(key);
    // an entry from a time still to come (the clock set back) is not kept: the answer is made again
    if (kept && at >= kept.at && at - kept.at < STATS_API_CACHE_ADAPTATION) {
      reply(kept.answer, STATS_API_CACHE_ADAPTATION - (at - kept.at));
      return true;
    }
    void answerFor(path, q, at).then((a) => {
      if (a.status === 200) {
        cache.set(key, { at, answer: a });
        if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
      }
      reply(a);
    }).catch(() => {
      o.log?.({ level: 'error', msg: 'stats api', status: 500 });
      if (!res.headersSent) send(res, 500, '', 'text/plain; charset=utf-8', 'no-store');
      else res.end();
    });
    return true;
  };
}
