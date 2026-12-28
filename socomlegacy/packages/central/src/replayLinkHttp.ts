/**
 * LCM-RP (the owner's replay link, 2026-11-10, overturning the LCM plan's LCM.R20; the replay batch's RB-12, central's
 * half; the design's Parts 7 and 8): the replay page `/replay/<id>[?match=<matchId>]` -- the launcher's own `index.html`
 * (the launcher boots its viewer on the path) with the replay's Open Graph and Twitter tags in its head, as the lobby
 * link's page carries the lobby's (`lobbyData.ts` `injectLobbyHead`, `lobbyLinkHttp.ts`) and the match page the match's
 * (`matchPageHttp.ts`).
 *
 * Product track (OT.R53): a labelled adaptation -- the original keeps no match and has no web page and no link preview.
 * It reads central's store and the public replays' index and changes nothing the game does.
 *
 * - A replay the public may read (`statsApiHttp.ts` `publicReplayOf`, the rule `/api/stats/replay/<id>` answers by) with
 *   `?match=` naming its ended match: the title "Replay · " and the match page's (`matchHeadOf`), the description its
 *   mode and players, and the preview image the match's post-match card (`/api/stats/match/<id>/card.png`).
 * - One with no match named: "Replay · <Map>" (`mapDisplayName`, OT.R113), its players, and the image the map's still
 *   (`/api/maps/<STEM>/still.png`, LCM-9) when it has one, else none.
 * - Anything else -- an unknown or malformed id, no split (no public replays), a host not updated, a `match` that is not
 *   the replay's ended match (MS.R7) -- the plain head (`REPLAY_PAGE_PLAIN_TITLE_ADAPTATION`): no map, no image, 200.
 *
 * Never in the head: a lobby name (a player's text), a host's name or id, an account id, the host's door. The page shell
 * is found beside this process (`PAGE_INDEX`, `../site/index.html`, the viewer's in development), else fetched from a
 * configured page origin the request's Host picks (never a URL from the request), else a standalone document whose script
 * loads `index.html` under the link's base. GET and HEAD; 405 otherwise; a limiter of its own (`REPLAY_PAGE_RATE_ADAPTATION`);
 * every answer `public, max-age=10`.
 */
import { mapVariant, mapVariantLabel } from '@s2u/archive/mapNames';
import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clientAddress } from '../../match/src/server';
import { limitAddressKey } from './hostAddresses';
import { escapeXml } from './lobbyCard';
import { tagOriginFor } from './lobbyLinkHttp';
import { matchHeadOf } from './matchPageHttp';
import { mapStillFile, mapStillsDir } from './cards/assets';
import type { PublicReplaySource } from './replay/http';
import type { ServiceStore } from './serviceStore';
import { publicReplayOf } from './statsApiHttp';

/** The page whose head carries the replay. A prefix: `/replay/<id>`. A `routes.json` row and both nginx regexes. */
export const REPLAY_PAGE_PATH = '/replay/';

/** An adaptation: the limiter, as the lobby link's and the match page's (30 requests per 10 s per address). */
export const REPLAY_PAGE_RATE_ADAPTATION = '30 requests per 10s per address' as const;

/**
 * An adaptation: the title -- with its match "Replay · <the match page's title>" ("Replay · <Map>: <Side> win <a>–<b> ·
 * SOCOM II Legacy"); without "Replay · <Map> · SOCOM II Legacy", the map by `mapDisplayName`.
 */
export const REPLAY_PAGE_TITLE_ADAPTATION = 'with its match: "Replay · " + the match page\'s title; without: "Replay · <Map> · SOCOM II Legacy" (mapDisplayName)' as const;

/** An adaptation: the head of a replay the public may not read (`publicReplayOf` null). */
export const REPLAY_PAGE_PLAIN_TITLE_ADAPTATION = 'Replay · SOCOM II Legacy' as const;

/**
 * An adaptation (the design's Part 9: the replay page uses the map shots): the preview image -- the match's post-match
 * card with its match, else the map's still when the still route has one (`MP<n>`, a file under the stills), else none.
 */
export const REPLAY_PAGE_IMAGE_ADAPTATION = 'the match\'s post-match card with its match; else the map\'s still when it has one; else no image' as const;

/** LCM-9's still route's stem form (`lobbyLinkHttp.ts` `MAP_STILL_ROUTE_ADAPTATION`). */
const STILL_STEM = /^MP[0-9]{1,2}$/;

const WINDOW_MS = 10_000;
const LIMIT = 30;
const PAGE_FETCH_KEEP_MS = 60_000;
const PAGE_FETCH_FAILED_MS = 10_000;
const PAGE_FETCH_TIMEOUT_MS = 3_000;
const PAGE_MAX_BYTES = 512 * 1024;
const SITE_NAME = 'SOCOM II Legacy';

/** The store's reads the head takes. */
export type ReplayPageStore = Pick<ServiceStore, 'matchRow' | 'matchHistoryRow' | 'matchPlayers' | 'matchRounds'>;

export interface ReplayLinkHttpOptions {
  store: ReplayPageStore;
  /** The public replays' source (central's split, as `statsApiHandler`'s `replays`); absent, every replay is the plain head. */
  replays?: PublicReplaySource;
  /** Whether a map has a still (tests); absent, a still file under `mapStillsDir()` (`mapStillFile`). */
  hasStill?: (stem: string) => boolean;
  /** The page shell to inject into. Absent: discovered beside this process, else fetched (`pageOrigins`), else standalone. */
  pageHtml?: string | null;
  /** Central's configured page origins (ALLOWED_ORIGINS): the tags' origin (`tagOriginFor`) and the shell's fetch. */
  pageOrigins?: readonly string[];
  /** The fetch (tests): the page's text, or null. */
  fetchPage?: (url: string) => Promise<string | null>;
  trustProxy?: boolean;
  log?: (line: { level: string; msg: string; status?: number }) => void;
  now?: () => number;
}

/** What the head says of a replay: its path (with `?match=`), title, description and image. */
export interface ReplayHead { path: string; title: string; description: string; image: string | null; imageWidth: number | null }

function discoverPage(): string | null {
  const env = process.env['PAGE_INDEX'];
  const here = dirname(fileURLToPath(import.meta.url));
  for (const p of [env, join(here, '../site/index.html'), join(here, '../../viewer/index.html')]) {
    if (!p) continue;
    try { if (existsSync(p)) return readFileSync(p, 'utf8'); } catch { /* the next candidate */ }
  }
  return null;
}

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

/** The configured https origin the request's Host names, else the first; null with none. */
function pageOriginFor(origins: readonly string[], host: string | undefined): string | null {
  const parsed = origins.flatMap((o) => { try { const u = new URL(o); return u.protocol === 'https:' ? [{ origin: u.origin, host: u.host }] : []; } catch { return []; } });
  return parsed.find((o) => host !== undefined && o.host === host.toLowerCase())?.origin ?? parsed[0]?.origin ?? null;
}

/**
 * The head of the replay `id` names with the match `match` names (null: none), as the public may read it
 * (`publicReplayOf`); the plain head otherwise (`REPLAY_PAGE_TITLE_ADAPTATION`, `REPLAY_PAGE_IMAGE_ADAPTATION`).
 */
export function replayHeadOf(
  store: ReplayPageStore, replays: PublicReplaySource | undefined, id: string | null, match: string | null,
  hasStill: (stem: string) => boolean, now: number = Date.now(),
): ReplayHead {
  const plain: ReplayHead = { path: REPLAY_PAGE_PATH, title: REPLAY_PAGE_PLAIN_TITLE_ADAPTATION, description: SITE_NAME, image: null, imageWidth: null };
  const hit = id === null ? null : publicReplayOf(store, replays, id, match);
  if (!hit || id === null) return plain;
  if (hit.match !== null) {
    const m = matchHeadOf(store, hit.match.id, now);
    return { path: `${REPLAY_PAGE_PATH}${id}?match=${encodeURIComponent(hit.match.id)}`, title: `Replay · ${m.title}`, description: m.description, image: m.image, imageWidth: m.imageWidth };
  }
  const stem = typeof hit.entry['map'] === 'string' ? hit.entry['map'] : '';
  const players = Array.isArray(hit.entry['players']) ? hit.entry['players'].length : 0;
  // REPLAY-MAP-VARIANT (LATER 1799; an adaptation): a Day record names itself ("Rat's Nest (Day)") and asks its Day still
  // (central falls back to the night one where a map has none); a night record or none is the plain map's name and still.
  const mapVariantWord = 'day';
  const day = hit.entry['variant'] === 'day' && mapVariant(stem, 'day') !== undefined;
  const variant = typeof hit.entry['variant'] === 'string' ? hit.entry['variant'] : undefined;
  const still = STILL_STEM.test(stem) && hasStill(stem) ? `/api/maps/${stem}${day ? `/${mapVariantWord}` : ''}/still.png` : null;
  return {
    path: `${REPLAY_PAGE_PATH}${id}`, title: `Replay · ${mapVariantLabel(stem, variant)} · ${SITE_NAME}`, description: `${players} players · ${SITE_NAME}`,
    image: still, imageWidth: null,
  };
}

/** Open Graph and Twitter tags, escaped; `origin` empty: root-relative. */
export function replayHeadTags(head: ReplayHead, origin: string): string {
  const root = origin.replace(/\/$/, '');
  const title = escapeXml(head.title);
  const description = escapeXml(head.description);
  const image = head.image === null ? null : escapeXml(`${root}${head.image}`);
  return [
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    ...(image === null ? [] : [
      `<meta property="og:image" content="${image}" />`,
      ...(head.imageWidth === null ? [] : [`<meta property="og:image:width" content="${head.imageWidth}" />`]),
      `<meta property="og:image:alt" content="${title}" />`,
    ]),
    `<meta property="og:url" content="${escapeXml(`${root}${head.path}`)}" />`,
    `<meta name="twitter:card" content="${image === null ? 'summary' : 'summary_large_image'}" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    ...(image === null ? [] : [`<meta name="twitter:image" content="${image}" />`]),
  ].join('\n');
}

/** `index.html` with the replay's tags before `</head>` (its title replaced), or a standalone document when there is no shell. */
export function injectReplayHead(html: string | null, head: ReplayHead, origin: string): string {
  const tags = replayHeadTags(head, origin);
  const title = escapeXml(head.title);
  const theme = html && html.includes('name="theme-color"') ? '' : `<meta name="theme-color" content="#000e11" />\n`;
  const block = `<!-- replay-page -->\n${theme}${tags}\n`;
  if (!html || !html.includes('</head>')) {
    // As the lobby link's (`injectLobbyHead`): no page beside this process, so the launcher's own `index.html` (same
    // origin, under the link's base) is loaded and written in; a failed fetch goes to the base. Nothing of the replay is
    // in the script.
    const boot = `<script>(function(){var p=location.pathname,i=p.indexOf('/replay/'),b=i<0?'/':p.slice(0,i+1);`
      + `fetch(b+'index.html',{cache:'no-cache'}).then(function(r){if(!r.ok)throw r.status;return r.text();})`
      + `.then(function(h){document.open();document.write(h);document.close();})`
      + `.catch(function(){location.replace(b);});})();</script>`;
    return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8" />\n<title>${title}</title>\n${block}</head>\n`
      + `<body>${boot}<noscript><a href="/">Open ${SITE_NAME}</a></noscript></body>\n</html>\n`;
  }
  // Replacer functions, never replacement strings (the takeover's review, F1, as `injectLobbyHead`).
  const titled = /<title>[^<]*<\/title>/.test(html) ? html.replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`) : html;
  return titled.replace('</head>', () => `${block}</head>`);
}

/** The id a path under `REPLAY_PAGE_PATH` names (one segment, as sent: an id is lower-case hex), or null. */
function idOf(path: string): string | null {
  const rest = path.slice(REPLAY_PAGE_PATH.length).replace(/\/$/, '');
  return rest === '' || rest.includes('/') ? null : rest;
}

export function replayLinkHandler(o: ReplayLinkHttpOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const now = o.now ?? Date.now;
  const pageHtml = o.pageHtml === undefined ? discoverPage() : o.pageHtml;
  const fetchPage = o.fetchPage ?? fetchPageText;
  const hasStill = o.hasStill ?? ((stem: string): boolean => mapStillFile(mapStillsDir(), stem) !== null);
  const fetched = new Map<string, { at: number; html: string | null; pending?: Promise<string | null> }>();
  const pageFor = async (req: IncomingMessage, at: number): Promise<string | null> => {
    if (pageHtml) return pageHtml;
    const origin = pageOriginFor(o.pageOrigins ?? [], req.headers.host);
    if (!origin) return null;
    const kept = fetched.get(origin);
    if (kept?.pending) return kept.pending;
    if (kept && at - kept.at < (kept.html ? PAGE_FETCH_KEEP_MS : PAGE_FETCH_FAILED_MS)) return kept.html;
    const pending = fetchPage(`${origin}/index.html`).catch(() => null);
    fetched.set(origin, { at, html: kept?.html ?? null, pending });
    const html = await pending;
    if (html) fetched.set(origin, { at, html });
    else if (kept?.html) fetched.set(origin, { at: at - PAGE_FETCH_KEEP_MS + PAGE_FETCH_FAILED_MS, html: kept.html });
    else fetched.set(origin, { at, html: null });
    return html ?? kept?.html ?? null;
  };
  const hits = new Map<string, number[]>();
  let swept = 0;
  const allow = (address: string, at: number): boolean => {
    if (at - swept >= WINDOW_MS) {
      swept = at;
      for (const [k, ts] of hits) if (at - ts[ts.length - 1]! >= WINDOW_MS) hits.delete(k);
    }
    const prev = (hits.get(address) ?? []).filter((t) => at - t < WINDOW_MS);
    if (prev.length >= LIMIT) { hits.set(address, prev); return false; }
    prev.push(at);
    hits.set(address, prev);
    return true;
  };
  const send = (res: ServerResponse, status: number, body: string, type: string, cache: string): void => {
    res.writeHead(status, { 'content-type': type, 'cache-control': cache, 'content-length': Buffer.byteLength(body) });
    res.end(body);
  };

  return (req: IncomingMessage, res: ServerResponse): boolean => {
    const url = req.url ?? '';
    const path = url.split('?')[0] ?? '';
    if (!path.startsWith(REPLAY_PAGE_PATH)) return false;
    req.resume();
    const at = now();
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, o.trustProxy === true);
    if (!allow(limitAddressKey(address), at)) {
      o.log?.({ level: 'info', msg: 'replay page', status: 429 });
      res.writeHead(429, { 'retry-after': '10', 'cache-control': 'no-store' });
      res.end();
      return true;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, '', 'text/plain; charset=utf-8', 'no-store'); return true; }
    const head = req.method === 'HEAD';
    const match = new URLSearchParams(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '').get('match');
    void (async () => {
      const html = injectReplayHead(await pageFor(req, at), replayHeadOf(o.store, o.replays, idOf(path), match, hasStill, at), tagOriginFor(o.pageOrigins ?? [], req.headers.host));
      o.log?.({ level: 'info', msg: 'replay page', status: 200 });
      if (head) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=10' });
        res.end();
        return;
      }
      send(res, 200, html, 'text/html; charset=utf-8', 'public, max-age=10');
    })().catch(() => {
      o.log?.({ level: 'error', msg: 'replay page', status: 500 });
      if (!res.headersSent) send(res, 500, '', 'text/plain; charset=utf-8', 'no-store');
      else res.end();
    });
    return true;
  };
}
