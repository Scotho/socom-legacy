/**
 * LINK-3 and LINK-4: the public lobby routes. Not under `/lobby` (that prefix is the logged-in Medius HTTP).
 * CORS is `*` (a crawler sends no allowed Origin). The summary is cached about 10s; the PNG is cached per id, state
 * and shape. A separate limiter sits beside the door's own. An unknown id and an ended game answer the same card.
 *
 * LIVE-1 (product track, OT.R53; a labelled browser/service adaptation that reads central and changes nothing the game
 * does): the exact path `/api/live` answers one public read-only JSON view for the Discord LIVE channels and later
 * consumers -- `at`, the players online (`count`, the lobby sessions `sessionCount` counts, and their `names`, at most
 * `LIVE_NAMES_MAX_ADAPTATION`) and the live lobbies in the lobby service's own order -- under the same limiter, CORS and
 * 10 s cache as the summary. The original shows every logged-in player's name to every logged-in player; publishing
 * them on a public read is the adaptation. A public lobby is its summary (`card`, so its stateHash is the summary's)
 * with its invite `url` and preview `image`; a private one carries no id, url, image or stateHash field -- nothing that
 * lets a stranger reach it -- its name ("Private match"), map, mode, counts and flags, and (MS-5, W43.R7) with a page
 * origin its `card`, the id-free picture's URL `/api/stats/card/<hash>.png`, whose path holds its card's hash (never its
 * id). LATER 1796 (`MATCH_PRIVATE_SHOWN_ADAPTATION`, the owner, 2026-11-29): a private lobby also carries LCM-4b's live
 * fields below, as a public one does, and its card names its seats. No entry carries `ended`, and none its password.
 *
 * LIVE-3 (product track, OT.R53; a labelled adaptation, the same limiter, CORS and 10 s cache): `/api/ladder` answers the
 * board's first page as the game's "TheBest" asks it (`LADDER_TOP_ROWS` from position 1, `FUN_002eb610`
 * D:L189229-189237, `LadderService.list`'s comment) -- each row's position, name (`capName`), SCORE (the record's
 * `rating`), kills, deaths, K/D (`ladderKd`, an adaptation), rounds won and lost and its medal (`medalOf`) -- with the
 * board's total and the picture's URL; `/api/ladder/top.png` is that picture (`ladderCard.ts`, no original screen). No
 * online state: a public read never says where a player is.
 *
 * LCM-9 (product track, OT.R53; a labelled adaptation, the same limiter and CORS): `/api/maps/<STEM>/still.png` is the
 * owner's still of a map (`shared/map-stills/<STEM>-*.png`, LCM.R6, bundled beside the build as the fonts are) and
 * `still.json` its `{ stem, name, width, height }` (`name` the display name, `mapDisplayName`, OT.R113, for alt text);
 * `/api/medals/<1..5>.png` the ladder's medal from `CARD_ASSETS_DIR/medals`. Anything else under
 * either prefix, an unknown stem or a missing file is 404 `{ "error": "not found" }`.
 *
 * LCM-4b (product track, OT.R53; a labelled adaptation, the same limiter, CORS and 10 s caches): `/api/live`'s public
 * lobby gains LCM-3's live view -- `members` (each `{ name, clan, medal, side, spectator }`), `rounds` (`{ seal,
 * terrorist, toWin, round }`, the ended rounds), `respawnScore`, `nextMap` (a display name) and `matchId` (its open match
 * row, `ServiceStore.openMatchOf`) and (LATER 854, LCM-LB) `bots`, its CPU seats (`RoomService.liveBots`: counted in
 * `players`, the owner's choice of 2026-11-11, named in no member) -- and its `image` is the live lobby card (`liveLobbyCardSvg`, 1200 x 675), its
 * `stateHash` the live card's (the summary's while the host has said nothing live); a private lobby gains `key`
 * (LCM.R8, `LIVE_PRIVATE_KEY_ADAPTATION`) and -- LATER 1796, withdrawing LCM.R8's "never a member, a name or its match"
 * -- the same live fields, its `card` the live card by its hash (`liveLobbyCardOf`); its game's own name stays out. `players.image` is the players card
 * (`/api/live/players.png`, `cards/playersCard.ts`), and the ladder's picture is LCM.R9's TOP 10 (`ladderCard.ts`), its
 * rows with each account's clan `tag`. Each picture is kept per its state hash.
 *
 * LCM-PL (product track, OT.R53; the owner, 2026-11-11 ~04:20Z; a labelled adaptation, the same limiter, CORS and caches):
 * the players card is paged (`cards/playersCard.ts`, 20 a page, at most `PLAYERS_CARD_PAGES_MAX_ADAPTATION`), page n at
 * `/api/live/players/<n>.png` (`LIVE_PLAYERS_PAGES_PATH`; page 1 also at the older `/api/live/players.png`), each kept
 * and rendered by its page and its own hash; `/api/live`'s `players.images` names one card a page, each `?v=` its page's
 * hash (moving only when what that page draws moves), and `players.image` stays page 1 for an older Worker. The card
 * reads every player online (`playerCells`, else `playerNames`), never `names`' cap of 100.
 *
 * C-2 (the mega release's level-3 review; a service adaptation): every picture drawn here and not held yet -- the lobby
 * previews, the players card, the ladder's TOP 10 -- takes a turn of the process's render-time budget (`cards/renderBudget.ts`,
 * `CARD_RENDER_BUSY_ADAPTATION`): past it, 503 with `Retry-After` and a JSON body; a held picture is always served, and
 * concurrent asks for one picture share one render.
 */
import { mapDisplayName, mapVariant, UNKNOWN_MAP, variantTitle, type MapVariant } from '@s2u/archive/mapNames';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clientAddress } from '../../match/src/server';
import { limitAddressKey } from './hostAddresses';
import {
  capName, describeLobby, injectLobbyHead, isLobbyId, liveLobbyCardSvg, lobbyPreviewSvg, lobbyStateHash, lobbyStateMaterial, variantMapName, withId,
  type LiveLobbyCard, type PreviewShape, type PublicLobby,
} from './lobbyCard';
import { gameStatsD, type RoomService } from './lobby';
import { medalOf, type BoardEntry } from './ladder';
import { ladderStateHash, ladderTopSvg, type LadderTopRow } from './ladderCard';
import { renderLobbyPng } from './lobbyPreview';
import { cardAssets, mapStillFile, mapStillsDir, medalsHdDir, pngSize } from './cards/assets';
import { budgetedRender, busyBody, sharedRenderBudget, SingleFlight, type CardRenderBudget } from './cards/renderBudget';
import type { NameCell } from './cards/kit';
import { playersCardPage, playersCardPages, playersPageSvg, type PlayersCardPage } from './cards/playersCard';

/** MS-5: the stats routes' prefix (`statsApiHttp.ts`'s `STATS_API_PATH`), where a private game's card is served. */
const STATS_API_PATH = '/api/stats/';

/** The public summary. A prefix, so `/api/lobby/<id>` and its previews are this route. */
export const LOBBY_LINK_API_PATH = '/api/lobby/';
/** The page whose head carries the card. A prefix. Never `/lobby`. */
export const LOBBY_LINK_PAGE_PATH = '/online/lobby/';

/** LIVE-1: the public live view. An exact path (not `/api/live/`, not a prefix). */
export const LIVE_API_PATH = '/api/live';
/** LCM-4b: the players card, under the `/api/live/` prefix (routes.json, both nginx files). An exact path. */
export const LIVE_PLAYERS_PNG_PATH = '/api/live/players.png';
/** LCM-PL: the players card's pages, `<n>.png` under it (n from 1, no leading zero; under the same `/api/live/` prefix). */
export const LIVE_PLAYERS_PAGES_PATH = '/api/live/players/';
/** LCM-PL: an adaptation -- a page's file under `LIVE_PLAYERS_PAGES_PATH`; past the pages there are, 404 JSON. */
const LIVE_PLAYERS_PAGE_ROUTE_ADAPTATION = /^([1-9][0-9]?)\.png$/;

/**
 * LCM-4b (LCM.R8): a private lobby's opaque key in `/api/live` -- stable for the game's life, never its id. An adaptation.
 * The game is named by its share id (the lobby's own id, what the summary routes take); the secret is the operator's
 * `CENTRAL_LIVE_KEY_SECRET`, else one drawn at the process's start (a restart then re-keys every private lobby once).
 */
export const LIVE_PRIVATE_KEY_ADAPTATION = 'HMAC-SHA256 of the share id under CENTRAL_LIVE_KEY_SECRET (else a per-process random secret), first 16 hex' as const;
/** LCM-4b: an adaptation -- the key's length in hex digits (64 bits). */
const LIVE_PRIVATE_KEY_HEX_ADAPTATION = 16;
/** LCM-4b: an adaptation -- the per-process secret's bytes when the operator sets none. */
const LIVE_KEY_SECRET_BYTES_ADAPTATION = 32;
let processLiveKeySecret: Buffer | null = null;

/** LCM-4b: a private lobby's key (`LIVE_PRIVATE_KEY_ADAPTATION`). */
export function livePrivateKey(id: string, secret: string | Buffer): string {
  return createHmac('sha256', secret).update(id).digest('hex').slice(0, LIVE_PRIVATE_KEY_HEX_ADAPTATION);
}

/**
 * LATER 1796, the review's F1 (an adaptation): how long a private card's hash `/api/live` handed out stays served by
 * `/api/stats/card/<hash>.png` once the game's roster has moved on -- past `/api/live`'s 10 s keep and its 10 s
 * `max-age`, with room for the Discord sweep's warm-up. Since its card names its seats (and a respawn game's score moves
 * with each kill), a hash goes stale within seconds; without this the URL a reader was just given would 404.
 */
export const PRIVATE_CARD_KEEP_MS_ADAPTATION = 60_000;
/** LATER 1796, F1: the most handed-out private cards kept (the lobby PNGs' order of bound); the oldest dropped past it. */
const PRIVATE_CARDS_MAX_ADAPTATION = 256;

/**
 * LATER 1796, F1: the private cards `/api/live` handed out, by hash, each with the card as drawn then (id-free: its `id`
 * is '', no share id held) -- what `/api/stats/card/<hash>.png` serves when the game's live hash has moved on, for
 * `PRIVATE_CARD_KEEP_MS_ADAPTATION`. The two handlers share one (`sharedPrivateCards`, as main.ts builds both in one
 * process); a test passes its own.
 */
export class IssuedPrivateCards {
  private readonly cards = new Map<string, { at: number; card: LiveLobbyCard }>();

  /** `/api/live` handed out `hash` at `at` for `card` (kept id-free). */
  note(hash: string, card: LiveLobbyCard, at: number): void {
    this.cards.delete(hash);
    this.cards.set(hash, { at, card: { ...card, id: '', stateHash: hash } });
    while (this.cards.size > PRIVATE_CARDS_MAX_ADAPTATION) this.cards.delete(this.cards.keys().next().value!);
  }

  /** The card handed out as `hash` within the keep before `at`, else null (and the stale ones dropped). */
  get(hash: string, at: number): LiveLobbyCard | null {
    for (const [k, v] of this.cards) if (at - v.at >= PRIVATE_CARD_KEEP_MS_ADAPTATION) this.cards.delete(k);
    return this.cards.get(hash)?.card ?? null;
  }
}
let processPrivateCards: IssuedPrivateCards | null = null;
/** LATER 1796, F1: the process's one ledger of handed-out private cards (both handlers' default). */
export function sharedPrivateCards(): IssuedPrivateCards {
  return (processPrivateCards ??= new IssuedPrivateCards());
}

/** LCM-4b: an adaptation -- how many pictures each route keeps by hash (the lobby PNGs' bound). */
const PNG_KEEP_ADAPTATION = 64;

/** LIVE-3: the ladder's first page, and its picture. Exact paths. */
export const LADDER_API_PATH = '/api/ladder';
export const LADDER_PNG_PATH = '/api/ladder/top.png';

/** LCM-9: a map's still and its facts (`<STEM>/still.png`, `<STEM>/still.json`), and a medal (`<n>.png`). Prefixes. */
export const MAP_STILLS_API_PATH = '/api/maps/';
export const MEDALS_API_PATH = '/api/medals/';

/** LCM-9: an adaptation -- the stills and medals change only with a release, so a day's public cache. */
export const MAP_ASSET_CACHE_ADAPTATION = 'public, max-age=86400' as const;
/**
 * LCM-9: an adaptation -- the path under `/api/maps/` (`MP<n>/still.png|json`) and under `/api/medals/` (`1..5.png`).
 * DAY-STILLS (a browser adaptation): `MP<n>/<variant>/still.png|json` asks a variant's still (`mapStillFile`), a word off
 * `MAP_VARIANTS` the night still.
 */
const MAP_STILL_ROUTE_ADAPTATION = /^(MP[0-9]{1,2})(?:\/([a-z]{1,16}))?\/still\.(png|json)$/;
const MEDAL_ROUTE_ADAPTATION = /^([1-5])\.png$/;
/** Whether `path` names a picture there is: one of the five medals, or the still of a map the table holds, at a time of day it holds for it. */
const namesPicture = (path: string): boolean => {
  if (path.startsWith(MEDALS_API_PATH)) return MEDAL_ROUTE_ADAPTATION.test(path.slice(MEDALS_API_PATH.length));
  const still = path.startsWith(MAP_STILLS_API_PATH) ? MAP_STILL_ROUTE_ADAPTATION.exec(path.slice(MAP_STILLS_API_PATH.length)) : null;
  if (still === null || mapDisplayName(still[1]!) === UNKNOWN_MAP) return false;
  return still[2] === undefined || mapVariant(still[1]!, still[2] as MapVariant) !== undefined;
};

/** LIVE-3: "TheBest"'s page, 10 rows from position 1 (`FUN_002eb610` D:L189229-189237). */
export const LADDER_TOP_ROWS = 10;

/**
 * LIVE-3: K/D as the public view shows it, kills over deaths to two decimals, the kills when deaths is 0. An adaptation:
 * the original's PLAYER INFO shows kills and deaths, no ratio.
 */
export const LADDER_KD_ADAPTATION = 'kills / deaths to two decimals; the kills when deaths is 0' as const;

export function ladderKd(kills: number, deaths: number): number {
  return deaths === 0 ? kills : Math.round((kills / deaths) * 100) / 100;
}

/** LIVE-1: at most this many names in the live view; `count` is always the full count. A browser adaptation's own bound. */
export const LIVE_NAMES_MAX_ADAPTATION = 100;

/** 30 requests per 10s per address, and the summary kept 10s. A browser adaptation's own bound. */
export const LOBBY_LINK_RATE_ADAPTATION = '30 requests per 10s per address; summary cached 10s' as const;

const WINDOW_MS = 10_000;
const LIMIT = 30;
const SUMMARY_MS = 10_000;
/** LATER 3126 (LATER 3112's rule): whether what was made at `madeAt` is still kept at `at`; with the clock set back, it is not. */
const stillKept = (madeAt: number, at: number): boolean => at >= madeAt && at - madeAt < SUMMARY_MS;
/**
 * LATER 3126: the Cache-Control of an answer sent at `at` and made at `madeAt`: what is left of its 10 s in whole seconds,
 * never more than the 10. A kept one sent with a new 10 s would let a cache show a deleted player's name for 20.
 */
const lifetimeOf = (madeAt: number, at: number): string => `public, max-age=${Math.floor(Math.min(SUMMARY_MS, Math.max(0, SUMMARY_MS - (at - madeAt))) / 1000)}`;

/** LCM-PL: the players online as the card draws them -- when read, and each page's model with its hash. */
interface Crowd { at: number; pages: { model: PlayersCardPage; hash: string }[] }

export interface LobbyLinkHttpOptions {
  trustProxy?: boolean;
  log?: (line: { level: string; msg: string; status?: number }) => void;
  now?: () => number;
  /** The page shell to inject into. Absent: discovered beside this process, else fetched (`pageOrigins`), else a standalone document. */
  pageHtml?: string | null;
  /**
   * The takeover (OT.R69; OT.R75; the merge controller's means): central's configured page origins (ALLOWED_ORIGINS). With
   * no page beside this process (a central release ships `server/` alone) the page's `index.html` is fetched from one of
   * them -- the request's Host picks among them and never names a URL (no SSRF, no cache poisoning) -- kept
   * `PAGE_FETCH_KEEP_MS`, and the card injected into it, as the nightly's own page. Empty: the standalone document.
   */
  pageOrigins?: readonly string[];
  /** The fetch (tests): the page's text, or null when it could not be read as a page. */
  fetchPage?: (url: string) => Promise<string | null>;
  /** LIVE-3: the ladder (`LadderService`); absent, `/api/ladder` answers the empty board. */
  ladder?: { board(): BoardEntry[] };
  /** LCM-9: the stills directory; absent, `mapStillsDir()` (found as the fonts are). */
  stillsDir?: string;
  /** LCM-9: the card assets directory the medals are under; absent, `CARD_ASSETS_DIR`; empty, none. */
  cardAssetsDir?: string;
  /** LCM-4b: the open match row of a game id (`ServiceStore.openMatchOf`); absent, every `matchId` is null. */
  matches?: { openMatchOf(room: string): string | null };
  /** LCM-4b: the private key's secret; absent, `CENTRAL_LIVE_KEY_SECRET`, else a per-process random one. */
  liveKeySecret?: string;
  /**
   * LCM-4b: the players card's cells (each online player's name, medal and clan tag); absent, the lobby's named sessions
   * (`playerNames`), each with its ladder medal by name (`medalOf`) and no tag.
   */
  playerCells?: () => readonly NameCell[];
  /** LCM-4b: an account's clan tag for the ladder's rows ('' with none); absent, every tag ''. */
  clanTagOf?: (accountId: number) => string;
  /** C-2: the render budget (tests); absent, the process's one (`sharedRenderBudget`). */
  renderBudget?: CardRenderBudget;
  /** C-2: the SVG-to-PNG renderer (tests); absent, `renderLobbyPng`. */
  render?: (svg: string) => Promise<Buffer>;
  /** LATER 1796, F1: where the private cards handed out are noted; absent, the process's (`sharedPrivateCards`). */
  privateCards?: IssuedPrivateCards;
}

/** How long a fetched page is kept, and a failed fetch remembered (a browser adaptation's own bounds). */
export const PAGE_FETCH_KEEP_MS = 60_000;
const PAGE_FETCH_FAILED_MS = 10_000;
const PAGE_FETCH_TIMEOUT_MS = 3_000;
const PAGE_MAX_BYTES = 512 * 1024;

/** `GET <url>` as a page: 200, HTML, a `</head>`, under `PAGE_MAX_BYTES`, within `PAGE_FETCH_TIMEOUT_MS`; else null. */
async function fetchPageText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(PAGE_FETCH_TIMEOUT_MS), headers: { accept: 'text/html' } });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('text/html')) return null;
    const text = await res.text();
    return text.length <= PAGE_MAX_BYTES && text.includes('</head>') ? text : null;
  } catch {
    return null;
  }
}

/**
 * The configured https origin for this request: the one whose host is the request's, else the first. Only https origins
 * are fetched (a public page); a process with none configured (local development) serves the standalone document.
 */
function pageOriginFor(origins: readonly string[], host: string | undefined): string | null {
  const parsed = origins.flatMap((o) => { try { const u = new URL(o); return u.protocol === 'https:' ? [{ origin: u.origin, host: u.host }] : []; } catch { return []; } });
  return parsed.find((o) => host !== undefined && o.host === host.toLowerCase())?.origin ?? parsed[0]?.origin ?? null;
}

/**
 * LINK-1: what the lobby service answers of a live game (`RoomService.lobbyLink`): `players` the people in player seats,
 * `watching` the watchers apart (the lobby-cap review, `LOBBY_LINK_SEATED_ADAPTATION`; absent, none).
 */
export interface LinkView {
  gameName: string; gameLevel: number; gameStats: string; securityLevel: number;
  worldStatus: number; players: number; maxPlayers: number; watching?: number;
  variants?: readonly number[];
  /** DGR A2 (OT.R137): the game's respawn bit (`RoomService.lobbyLink`); absent, off. */
  respawn?: boolean;
}

function playlistOf(hex: string): number[] {
  const d = gameStatsD(hex);
  const out: number[] = [];
  for (let i = 8; i < 8 + 32 && d[i] !== 0; i++) out.push(d[i]!);
  return out;
}

function discoverPage(): string | null {
  const env = process.env['PAGE_INDEX'];
  const here = dirname(fileURLToPath(import.meta.url));
  for (const p of [env, join(here, '../site/index.html'), join(here, '../../viewer/index.html')]) {
    if (!p) continue;
    try { if (existsSync(p)) return readFileSync(p, 'utf8'); } catch { /* the next candidate */ }
  }
  return null;
}

/**
 * A live game's public summary, its id and its public shape's state hash (`lobbyStateHash`): what the summary route
 * answers and the cards draw. MS-5: the private card (`/api/stats/card/<stateHash>.png`, `statsApiHttp.ts`) reads it too.
 */
export function lobbySummaryOf(view: LinkView, id: string): PublicLobby {
  const body = describeLobby({
    gameName: view.gameName, gameLevel: view.gameLevel, playlist: playlistOf(view.gameStats),
    ...(view.variants ? { variants: view.variants } : {}),
    securityLevel: view.securityLevel, worldStatus: view.worldStatus, players: view.players, maxPlayers: view.maxPlayers,
    watching: view.watching ?? 0, ...(view.respawn ? { respawn: true } : {}),   // DGR A2 (OT.R137): the card's mode word
  });
  return withId(body, id, lobbyStateHash(lobbyStateMaterial(body)));
}

/**
 * The origin the card's URLs (og:url, og:image, twitter:image) name: the configured page origin whose host is the
 * request's, else the first https one, else the first configured; none configured, '' (root-relative). Never the request's
 * Host or X-Forwarded-Proto: on the split the box's own hostname would otherwise reach a crawler's card, whose `og:url`
 * leads to a page without its assets (the takeover's review, F4).
 */
export function tagOriginFor(origins: readonly string[], host: string | undefined): string {
  const parsed = origins.flatMap((o) => { try { const u = new URL(o); return u.protocol === 'https:' || u.protocol === 'http:' ? [u] : []; } catch { return []; } });
  const match = host === undefined ? undefined : parsed.find((u) => u.host === host.toLowerCase());
  return (match ?? parsed.find((u) => u.protocol === 'https:') ?? parsed[0])?.origin ?? '';
}

/** LCM-3's live readers a live card is drawn from (`RoomService`'s); the variant's readers optional (a test's stand-in has none). */
export type LiveCardLobby = Pick<RoomService, 'liveRoster' | 'liveRounds' | 'liveRespawnScore' | 'liveNextMap' | 'liveBots'>
  & Partial<Pick<RoomService, 'gameVariant'>> & LiveGameIdReader;

/**
 * LCM-4b: a live game's lobby card (its summary and LCM-3's live view, read now) and its state hash -- the summary's
 * while the host has said nothing live (`liveRoster()` is null before its first report), else the summary's material and
 * the live fields the card draws, hashed together. LATER 1796 (the owner, 2026-11-29): a private game's too, its seats
 * named as a public game's (`MATCH_PRIVATE_SHOWN_ADAPTATION`); its id-free card (`statsApiHttp.ts`) is read through this,
 * so the card's hash -- and its URL in `/api/live` -- moves with its roster.
 */
export function liveLobbyCardOf(lobby: LiveCardLobby, id: string, pub: PublicLobby): { card: LiveLobbyCard; hash: string } {
  const roster = lobby.liveRoster(id);
  const members = roster ?? [];
  const rounds = lobby.liveRounds(id);
  const respawnScore = lobby.liveRespawnScore(id);
  const nextMap = lobby.liveNextMap(id);
  const bots = lobby.liveBots(id);   // LATER 854: the CPU seats, counted in X, the card's "Bot" seats (the owner's choice)
  const variant = liveVariantOf(lobby, id);   // DAY-STILLS-2: the room's variant, for its still
  const view: LiveLobbyCard = {
    ...pub, members, rounds, respawnScore, nextMap, lobbyName: pub.name, mode: pub.mode,
    // the lobby-cap review (F1): the roster's watchers; before its first report, the summary's (`lobbyLink`'s rule)
    watching: roster ? members.filter((m) => m.spectator).length : pub.watching ?? 0, bots, variant,
  };
  const said = members.length > 0 || rounds !== null || respawnScore !== null || nextMap !== null || bots > 0 || variant !== null;
  // DAY-STILLS-2: a variant in the material only when there is one, so a plain room's hash is as before and a Day room's
  // card is never the night room's cached picture
  const material = JSON.stringify([members.map((m) => [m.name, m.side, m.spectator, m.medal, m.tag]), rounds, respawnScore, nextMap, ...(bots > 0 ? [bots] : []), ...(variant !== null ? [variant] : [])]);
  return { card: view, hash: said ? lobbyStateHash(lobbyStateMaterial(pub) + material) : pub.stateHash };
}

/**
 * DAY-STILLS-2 (product track, a browser adaptation: the original has no Day maps): the variant a live game is played
 * as now: `RoomService.gameVariant`, the index's map's `MAP_VARIANTS` word where the rotation index is a kept variant
 * position, else null (a plain game or position, no game). Read-only.
 */
function liveVariantOf(lobby: LiveCardLobby, id: string): MapVariant | null {
  // a lobby stand-in without these readers (a test's) has no variant
  const world = lobby.liveGameId?.(id) ?? null;
  // LATER 1799 (b) L1: the one reader, `RoomService.gameVariant` (the variant at the rotation index, kept positions only)
  return world === null ? null : lobby.gameVariant?.(world) ?? null;
}

/** What the handler keeps (tests): the live games' summaries and the addresses inside their window. */
export interface LobbyLinkKept { summaries: number; addresses: number }

/**
 * LCM-4b: the reader from a share id to its game id (the match row's `room`, LCM-3's `openMatchOf`), when the lobby
 * service has one; without it every `matchId` is null.
 */
export interface LiveGameIdReader { liveGameId?(id: string): number | null }

export function lobbyLinkHandler(
  lobby: RoomService & { lobbyLink?(id: string): LinkView | null } & LiveGameIdReader, opts: LobbyLinkHttpOptions = {},
): ((req: IncomingMessage, res: ServerResponse) => boolean) & { kept(): LobbyLinkKept } {
  const now = opts.now ?? Date.now;
  const keySecret: string | Buffer = opts.liveKeySecret || process.env['CENTRAL_LIVE_KEY_SECRET']
    || (processLiveKeySecret ??= randomBytes(LIVE_KEY_SECRET_BYTES_ADAPTATION));
  const pageHtml = opts.pageHtml === undefined ? discoverPage() : opts.pageHtml;
  const fetchPage = opts.fetchPage ?? fetchPageText;
  const fetched = new Map<string, { at: number; html: string | null; pending?: Promise<string | null> }>();
  /** The page to inject into: the one beside this process, else a configured origin's (kept), else null. */
  const pageFor = async (req: IncomingMessage, at: number): Promise<string | null> => {
    if (pageHtml) return pageHtml;
    const origin = pageOriginFor(opts.pageOrigins ?? [], req.headers.host);
    if (!origin) return null;
    const kept = fetched.get(origin);
    if (kept?.pending) return kept.pending;
    if (kept && at - kept.at < (kept.html ? PAGE_FETCH_KEEP_MS : PAGE_FETCH_FAILED_MS)) return kept.html;
    const pending = fetchPage(`${origin}/index.html`).catch(() => null);
    fetched.set(origin, { at, html: kept?.html ?? null, pending });
    const html = await pending;
    if (html) fetched.set(origin, { at, html });
    // A failed refresh keeps the good page in hand and asks again after PAGE_FETCH_FAILED_MS (the takeover's review, F5).
    else if (kept?.html) fetched.set(origin, { at: at - PAGE_FETCH_KEEP_MS + PAGE_FETCH_FAILED_MS, html: kept.html });
    else fetched.set(origin, { at, html: null });
    return html ?? kept?.html ?? null;
  };
  const hits = new Map<string, number[]>();
  // Only live games' summaries are kept (an unknown id answers the same ended card, built each time), and both maps let
  // go of what has passed once a window (the takeover's review, F3): a public route's memory does not grow with the ids
  // or the addresses it is asked for.
  const summaries = new Map<string, { at: number; body: PublicLobby }>();
  const pngs = new Map<string, Buffer>();
  /** LIVE-1: the live view's body, kept `SUMMARY_MS` from the sweep that built it. */
  let live: { at: number; origin: string; body: string } | null = null;
  /** LIVE-3: the ladder's first page, kept `SUMMARY_MS`; its pictures by hash, bounded as the lobby PNGs. */
  let top: { at: number; rows: LadderTopRow[]; total: number; hash: string } | null = null;
  const ladderPngs = new Map<string, Buffer>();
  /**
   * LCM-4b: the players online as the card draws them, kept `SUMMARY_MS`; the cards by hash, bounded as the lobby PNGs.
   * LCM-PL: one page each (`playersCardPage`) with its own hash; the cards kept by page and hash.
   */
  let crowd: Crowd | null = null;
  const playersPngs = new Map<string, Buffer>();
  /** LCM-9: the stills and medals read, by file (at most the 22 stills and 5 medals: bounded by the directories). */
  const assetFiles = new Map<string, Buffer>();
  /** C-2: the renders pending, one per picture (each map's keys apart by their prefix). */
  const flights = new SingleFlight<Buffer>();
  const render = opts.render ?? renderLobbyPng;
  let swept = 0;
  const sweep = (at: number): void => {
    if (at - swept < WINDOW_MS) return;
    swept = at;
    for (const [k, ts] of hits) if (at - ts[ts.length - 1]! >= WINDOW_MS) hits.delete(k);
    for (const [k, s] of summaries) if (at - s.at >= SUMMARY_MS) summaries.delete(k);
  };

  const allow = (address: string, at: number): boolean => {
    const prev = (hits.get(address) ?? []).filter((t) => at - t < WINDOW_MS);
    if (prev.length >= LIMIT) { hits.set(address, prev); return false; }
    prev.push(at);
    hits.set(address, prev);
    return true;
  };

  const card = (id: string, at: number): PublicLobby => {
    const hit = summaries.get(id);
    if (hit && stillKept(hit.at, at)) return hit.body;
    const view = isLobbyId(id) ? lobby.lobbyLink?.(id) ?? null : null;
    if (!view) {
      summaries.delete(id);                                              // LATER 3126: the ended card is made now, whatever was kept of its game
      const ended = describeLobby(null);
      return withId(ended, id, lobbyStateHash(lobbyStateMaterial(ended)));
    }
    const pub = lobbySummaryOf(view, id);
    summaries.set(id, { at, body: pub });
    return pub;
  };
  /** LATER 3126: when the summary `card` just answered was made (an ended or unknown game's: now). */
  const cardMadeAt = (id: string, at: number): number => summaries.get(id)?.at ?? at;

  const send = (res: ServerResponse, status: number, body: string | Buffer, type: string, cache: string, headers: Record<string, string> = {}): void => {
    res.writeHead(status, {
      ...headers,
      'content-type': type,
      'access-control-allow-origin': '*',
      'cache-control': cache,
      'content-length': Buffer.byteLength(body),
    });
    res.end(body);
  };

  const handle = (req: IncomingMessage, res: ServerResponse): boolean => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    const api = path.startsWith(LOBBY_LINK_API_PATH);
    const page = path.startsWith(LOBBY_LINK_PAGE_PATH);
    const liveView = path === LIVE_API_PATH || path === LIVE_PLAYERS_PNG_PATH || path.startsWith(LIVE_PLAYERS_PAGES_PATH) || path === LADDER_API_PATH || path === LADDER_PNG_PATH;
    const assetView = path.startsWith(MAP_STILLS_API_PATH) || path.startsWith(MEDALS_API_PATH);
    if (!api && !page && !liveView && !assetView) return false;
    req.resume();
    const at = now();
    sweep(at);
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, opts.trustProxy === true);
    // the pictures there are by the address itself: fixed files, up to nine on one leaderboard, opened by several at home at once
    if (!allow(namesPicture(path) ? address : limitAddressKey(address), at)) {
      opts.log?.({ level: 'info', msg: 'lobby link', status: 429 });
      res.writeHead(429, { 'retry-after': '10', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
      res.end();
      return true;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD', 'access-control-max-age': '600',
      });
      res.end();
      return true;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, '', 'text/plain; charset=utf-8', 'no-store');
      return true;
    }
    void answer(req, res, path, api, at).catch((e: unknown) => {
      opts.log?.({ level: 'error', msg: 'lobby link', status: 500 });
      if (!res.headersSent) send(res, 500, '', 'text/plain; charset=utf-8', 'no-store');
      else res.end();
      void e;
    });
    return true;
  };
  return Object.assign(handle, { kept: (): LobbyLinkKept => ({ summaries: summaries.size, addresses: hits.size }) });

  /** LCM-4b: a live game's lobby card and its state hash (`liveLobbyCardOf`). */
  function liveCardOf(id: string, pub: PublicLobby): { card: LiveLobbyCard; hash: string } {
    return liveLobbyCardOf(lobby, id, pub);
  }

  /** LCM-4b: a public lobby's live fields as `/api/live` serves them. */
  function liveFieldsOf(id: string, view: LiveLobbyCard): Record<string, unknown> {
    const world = lobby.liveGameId?.(id) ?? null;
    return {
      members: view.members.map((m) => ({
        name: m.name, clan: m.tag === '' ? null : m.tag, medal: Number.isInteger(m.medal) && m.medal >= 1 && m.medal <= 5 ? m.medal : null,
        side: m.side, spectator: m.spectator,
      })),
      rounds: view.rounds ? { seal: view.rounds.seal, terrorist: view.rounds.terrorist, toWin: view.rounds.toWin, round: view.rounds.current } : null,
      respawnScore: view.respawnScore,
      nextMap: view.nextMap,
      bots: view.bots ?? 0,
      ...(view.variant ? { variant: view.variant } : {}),   // LATER 1799 (b): the room's variant, absent for a plain room (`map` stays the plain name)
      matchId: world !== null && opts.matches ? opts.matches.openMatchOf(String(world)) : null,
    };
  }

  /** LCM-4b: the players online as the players card draws them, kept `SUMMARY_MS`; LCM-PL: by page, each with its hash. */
  function playersNow(at: number): Crowd {
    if (crowd && stillKept(crowd.at, at)) return crowd;
    let cells: NameCell[];
    if (opts.playerCells) {
      cells = opts.playerCells().map((c) => ({ name: capName(c.name), medal: c.medal, tag: capName(c.tag), ...(c.guest ? { guest: true } : {}) }));
    } else {
      const board = opts.ladder?.board() ?? [];
      const medals = new Map(board.map((e) => [capName(e.name), medalOf(e.position, board.length)] as const));
      cells = lobby.playerList().map(({ name, guest }) => (guest ? { name, medal: 0, tag: '', guest: true } : { name, medal: medals.get(name) ?? 0, tag: '' }));   // LNS-G
    }
    const count = lobby.sessionCount();
    const pages = Array.from({ length: playersCardPages(cells, count) }, (_, i) => {
      const model = playersCardPage(cells, count, i + 1)!;
      const material = ['players', model.page, model.label, model.title, model.cells.map((c) => (c.guest ? [c.medal, c.tag, c.name, 1] : [c.medal, c.tag, c.name])), model.more];
      return { model, hash: lobbyStateHash(JSON.stringify(material)) };
    });
    crowd = { at, pages };
    return crowd;
  }

  /** LIVE-1: the live view's body at `at`, built from the lobby service, kept `SUMMARY_MS` per origin. */
  function liveBody(at: number, origin: string): { at: number; body: string } {
    if (live && live.origin === origin && stillKept(live.at, at)) return live;
    const names = lobby.playerNames();
    const lobbies = lobby.lobbyLinks().flatMap(({ id }): Record<string, unknown>[] => {
      if (!isLobbyId(id)) return [];
      const pub = card(id, at);
      if (pub.ended) return [];
      const { id: _id, ended: _ended, stateHash: _hash, ...shown } = pub;
      const { card: liveCard, hash } = liveCardOf(id, pub);
      const fields = liveFieldsOf(id, liveCard);
      // MS-5 (SL-05, W43.R7): a private game's card, id-free -- its live card's hash names it; with no page origin, none.
      // LCM-4b (LCM.R8): its opaque key. LATER 1796 (MATCH_PRIVATE_SHOWN_ADAPTATION): its members, rounds and open match
      // as a public game's; still no share id, invite url, preview image or state hash -- nothing that reaches or opens it
      // -- and never its password (the summary never holds it) or its game's own name ("Private match").
      const key = livePrivateKey(id, keySecret);
      if (pub.private) (opts.privateCards ?? sharedPrivateCards()).note(hash, liveCard, at);   // F1: its URL stays served
      if (pub.private) return origin ? [{ ...shown, key, card: `${origin}${STATS_API_PATH}card/${hash}.png`, ...fields }] : [{ ...shown, key, ...fields }];
      // No page origin configured (tagOriginFor gives ''): no url or image rather than a root-relative one a reader
      // off the box cannot follow.
      if (!origin) return [{ id, ...shown, stateHash: hash, ...fields }];
      return [{
        id, ...shown, stateHash: hash,
        url: `${origin}${LOBBY_LINK_PAGE_PATH}${id}`,
        image: `${origin}${LOBBY_LINK_API_PATH}${id}/preview.png?v=${hash}`,
        ...fields,
      }];
    });
    // LCM-PL: one card a page; page 1 at the older path, so `image` (an older Worker's) and `images[0]` are one URL
    const images = playersNow(at).pages.map((p) => `${origin}${p.model.page === 1 ? LIVE_PLAYERS_PNG_PATH : `${LIVE_PLAYERS_PAGES_PATH}${p.model.page}.png`}?v=${p.hash}`);
    const body = JSON.stringify({
      at,
      players: {
        count: lobby.sessionCount(), names: names.slice(0, LIVE_NAMES_MAX_ADAPTATION),
        ...(origin ? { image: images[0], images } : {}),
      },
      lobbies,
    });
    live = { at, origin, body };
    return live;
  }

  /** LIVE-3: the board's first page at `at`, kept `SUMMARY_MS`. */
  function ladderTop(at: number): { at: number; rows: LadderTopRow[]; total: number; hash: string } {
    if (top && stillKept(top.at, at)) return top;
    const board = opts.ladder?.board() ?? [];
    const total = board.length;
    const rows = board.slice(0, LADDER_TOP_ROWS).map((e): LadderTopRow => ({
      position: e.position, name: capName(e.name), tag: capName(opts.clanTagOf?.(e.accountId) ?? ''), score: e.record.rating, kills: e.record.kills,
      deaths: e.record.deaths, kd: ladderKd(e.record.kills, e.record.deaths), roundsWon: e.record.roundsWon,
      roundsLost: e.record.roundsLost, medal: medalOf(e.position, total),
    }));
    top = { at, rows, total, hash: ladderStateHash(rows, total) };
    return top;
  }

  /**
   * C-2: a picture held in `kept` under `key`, else drawn from `svg()` within the render budget (`budgetedRender`) and kept,
   * the oldest dropped past `PNG_KEEP_ADAPTATION`; sent 200 with what is left, when it is sent, of the 10 s of the state made at `madeAt` (LATER 3126), or 503 with `Retry-After` past the budget.
   */
  async function sendPng(res: ServerResponse, head: boolean, madeAt: number, kept: Map<string, Buffer>, kind: string, flight: string, key: string, svg: () => string): Promise<void> {
    const r = await budgetedRender(flight, {
      cached: kept.get(key), flights, kind, log: opts.log, budget: opts.renderBudget ?? sharedRenderBudget(), render: () => render(svg()),
      keep: (png) => {
        kept.set(key, png);
        if (kept.size > PNG_KEEP_ADAPTATION) kept.delete(kept.keys().next().value!);
      },
    });
    if (r.png === undefined) {
      opts.log?.({ level: 'info', msg: 'lobby link', status: 503 });
      send(res, 503, head ? '' : busyBody(r.busy), 'application/json; charset=utf-8', 'no-store', { 'retry-after': String(r.busy) });
      return;
    }
    opts.log?.({ level: 'info', msg: 'lobby link', status: 200 });
    send(res, 200, head ? '' : r.png, 'image/png', lifetimeOf(madeAt, now()));
  }

  /** LCM-9: a file's bytes, kept once read (a miss is asked again: a medal may be placed while central runs). */
  function assetBytes(file: string | null): Buffer | null {
    if (!file) return null;
    const hit = assetFiles.get(file);
    if (hit) return hit;
    try {
      const bytes = readFileSync(file);
      assetFiles.set(file, bytes);
      return bytes;
    } catch {
      return null;
    }
  }

  /** LCM-9: `/api/maps/<STEM>/still.png|json` and `/api/medals/<n>.png`; anything else under them 404 JSON. */
  function answerAsset(res: ServerResponse, path: string, head: boolean): void {
    const ok = (body: string | Buffer, type: string): void => {
      opts.log?.({ level: 'info', msg: 'lobby link', status: 200 });
      send(res, 200, head ? '' : body, type, MAP_ASSET_CACHE_ADAPTATION);
    };
    const still = path.startsWith(MAP_STILLS_API_PATH) ? MAP_STILL_ROUTE_ADAPTATION.exec(path.slice(MAP_STILLS_API_PATH.length)) : null;
    if (still) {
      const stem = still[1]!;
      const dir = opts.stillsDir ?? mapStillsDir();
      const file = mapStillFile(dir, stem, still[2]);
      // DAY-STILLS: the variant named in the answer only when its own still was served. LATER 1605: only a MAP_VARIANTS
      // pair's, and only when the file served is not the night one (`MP5/abandoned` answers the night still, no variant).
      const word = still[2] as MapVariant | undefined;
      const variant = word && mapVariant(stem, word) && file !== null && file !== mapStillFile(dir, stem) ? word : null;
      const png = assetBytes(file);
      const size = png ? pngSize(png) : null;
      if (png && size) {
        if (still[3] === 'png') ok(png, 'image/png');
        else {
          const facts = variant
            ? { stem, variant, name: variantTitle(stem, variant) ?? mapDisplayName(stem), width: size.width, height: size.height }
            : { stem, name: mapDisplayName(stem), width: size.width, height: size.height };
          ok(JSON.stringify(facts), 'application/json; charset=utf-8');
        }
        return;
      }
    }
    const medal = path.startsWith(MEDALS_API_PATH) ? MEDAL_ROUTE_ADAPTATION.exec(path.slice(MEDALS_API_PATH.length)) : null;
    const assetsDir = opts.cardAssetsDir ?? process.env['CARD_ASSETS_DIR'];
    // LATER 1798 2d (an adaptation, MISSION OT.R171): the HD pack's medal first (`medalsHdDir()`), then CARD_ASSETS_DIR's.
    const hd = medal ? assetBytes(join(medalsHdDir(), `medal-${medal[1]}.png`)) : null;
    if (hd) { ok(hd, 'image/png'); return; }
    if (medal && assetsDir) {
      const png = assetBytes(join(assetsDir, 'medals', `medal-${medal[1]}.png`));
      if (png) { ok(png, 'image/png'); return; }
    }
    opts.log?.({ level: 'info', msg: 'lobby link', status: 404 });
    send(res, 404, head ? '' : JSON.stringify({ error: 'not found' }), 'application/json; charset=utf-8', 'no-store');
  }

  async function answer(req: IncomingMessage, res: ServerResponse, path: string, api: boolean, at: number): Promise<void> {
    const head = req.method === 'HEAD';
    if (path.startsWith(MAP_STILLS_API_PATH) || path.startsWith(MEDALS_API_PATH)) {
      answerAsset(res, path, head);
      return;
    }
    if (path === LADDER_API_PATH) {
      const t = ladderTop(at);
      const origin = tagOriginFor(opts.pageOrigins ?? [], req.headers.host);
      const body = JSON.stringify({ at: t.at, total: t.total, rows: t.rows, image: `${origin}${LADDER_PNG_PATH}?v=${t.hash}` });
      opts.log?.({ level: 'info', msg: 'lobby link', status: 200 });
      send(res, 200, head ? '' : body, 'application/json; charset=utf-8', lifetimeOf(t.at, at));
      return;
    }
    if (path === LADDER_PNG_PATH) {
      const t = ladderTop(at);
      await sendPng(res, head, t.at, ladderPngs, 'ladder', `ladder:${t.hash}`, t.hash, () => ladderTopSvg(t.rows, t.total, new Date(t.at)));   // C-2
      return;
    }
    if (path === LIVE_PLAYERS_PNG_PATH || path.startsWith(LIVE_PLAYERS_PAGES_PATH)) {
      // LCM-PL: page 1 at the older path, page n at `<n>.png`; a page past the pages there are (or no page) is 404 JSON
      const n = path === LIVE_PLAYERS_PNG_PATH ? 1 : Number(LIVE_PLAYERS_PAGE_ROUTE_ADAPTATION.exec(path.slice(LIVE_PLAYERS_PAGES_PATH.length))?.[1] ?? 0);
      const crowdNow = playersNow(at);
      const p = crowdNow.pages[n - 1];
      if (!p) {
        opts.log?.({ level: 'info', msg: 'lobby link', status: 404 });
        send(res, 404, head ? '' : JSON.stringify({ error: 'not found' }), 'application/json; charset=utf-8', 'no-store');
        return;
      }
      const key = `${n}:${p.hash}`;
      await sendPng(res, head, crowdNow.at, playersPngs, 'players', `players:${key}`, key, () => playersPageSvg(p.model, new Date(crowdNow.at), cardAssets()));   // C-2
      return;
    }
    if (path === LIVE_API_PATH) {
      const l = liveBody(at, tagOriginFor(opts.pageOrigins ?? [], req.headers.host));
      opts.log?.({ level: 'info', msg: 'lobby link', status: 200 });
      send(res, 200, head ? '' : l.body, 'application/json; charset=utf-8', lifetimeOf(l.at, at));
      return;
    }
    if (!api) {
      const id = path.slice(LOBBY_LINK_PAGE_PATH.length).replace(/\/$/, '');
      const ended = describeLobby(null);
      const summary = isLobbyId(id) ? card(id, at) : withId(ended, id.slice(0, 64), lobbyStateHash(lobbyStateMaterial(ended)));
      // LCM-4b: a public live game's image query is its live card's hash, as `/api/live` names it
      // LATER 1799 (b): the head's title names a Day room's variant (the summary's `map` stays the plain name, the still's key)
      const lobbyCard = summary.ended || summary.private ? summary : (() => {
        const { card: live, hash } = liveCardOf(id, summary);
        return { ...summary, map: variantMapName(summary.map, live.variant), stateHash: hash };
      })();
      const madeAt = cardMadeAt(id, at);
      const html = injectLobbyHead(await pageFor(req, at), lobbyCard, tagOriginFor(opts.pageOrigins ?? [], req.headers.host));
      opts.log?.({ level: 'info', msg: 'lobby link', status: 200 });
      const cache = lifetimeOf(madeAt, now());                           // the page may have been fetched meanwhile
      if (head) { send(res, 200, '', 'text/html; charset=utf-8', cache); return; }
      send(res, 200, html, 'text/html; charset=utf-8', cache);
      return;
    }
    const rest = path.slice(LOBBY_LINK_API_PATH.length);
    const slash = rest.indexOf('/');
    const id = slash < 0 ? rest : rest.slice(0, slash);
    const file = slash < 0 ? '' : rest.slice(slash + 1);
    const safe = isLobbyId(id);
    const ended = describeLobby(null);
    const pub = safe ? card(id, at) : withId(ended, id.slice(0, 64), lobbyStateHash(lobbyStateMaterial(ended)));
    const madeAt = cardMadeAt(id, at);
    if (file === '') {
      opts.log?.({ level: 'info', msg: 'lobby link', status: 200 });
      send(res, 200, head ? '' : JSON.stringify(pub), 'application/json; charset=utf-8', lifetimeOf(madeAt, at));
      return;
    }
    const shape: PreviewShape | null = file === 'preview.png' ? 'wide' : file === 'preview-square.png' ? 'square' : null;
    if (!shape) {
      opts.log?.({ level: 'info', msg: 'lobby link', status: 404 });
      send(res, 404, '', 'text/plain; charset=utf-8', 'no-store');
      return;
    }
    // LCM-4b: a live game's wide image is the live lobby card, kept by its live hash; the square shape and an ended game's
    // card stay the summary's (`lobbyPreviewSvg`: no roster, no name). LATER 1796 (MATCH_PRIVATE_SHOWN_ADAPTATION): a
    // private game's too, its seats named -- the same picture as its id-free card (`/api/stats/card/<hash>.png`)
    const liveCard = shape === 'wide' && !pub.ended ? liveCardOf(id, pub) : null;
    const key = liveCard ? `live:${liveCard.hash}` : `${pub.stateHash}:${shape}`;
    // C-2: within the render budget
    await sendPng(res, head, madeAt, pngs, 'lobby', `lobby:${key}`, key, () => (liveCard ? liveLobbyCardSvg(liveCard.card, new Date(at), cardAssets()) : lobbyPreviewSvg(pub, shape, new Date(at))));
  }
}
