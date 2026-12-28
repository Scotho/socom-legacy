/**
 * LCM-8 (the LCM plan, `docs/plans/2026-11-09-live-cards-and-match-pages.md`; the design's Part 8; LCM.R3): the match
 * page `/match/<id>` -- the site's own page (LCM-16: the match page's own document, `MATCH_PAGE_DOCUMENT`, whose entry
 * boots the viewer's `src/matchPage.ts`) with the match's Open Graph and Twitter tags in its head, as the lobby link's page carries the lobby's
 * (`lobbyCard.ts` `injectLobbyHead`, `lobbyLinkHttp.ts`).
 *
 * Product track (OT.R53): a labelled adaptation -- the original has no web page and no link preview. It reads central's
 * store and changes nothing the game does.
 *
 * - An **ended match**: the title its map and result (`MATCH_PAGE_TITLE_ADAPTATION`), the description its mode and
 *   players, and the preview image its post-match card (`/api/stats/match/<id>/card.png`, `statsApiHttp.ts`).
 * - An **open match** (LCM.R3, `publicMatchOf`; LATER 1796: a password game's too): LIVE, the ended rounds' score (a
 *   respawn match's side totals, LCM.R15 (c)), and the image its map's still (`/api/maps/<STEM>/still.png`): the card is
 *   an ended match's alone.
 * - Anything the stats route does not serve -- an unknown id, a bad escape -- the plain head
 *   (`MATCH_PAGE_PLAIN_TITLE_ADAPTATION`): no map, no result, no image.
 *
 * Never in the head: a lobby name (a player's text), a host's name, an account id. The page shell -- LCM-16: the match
 * page's own document, `MATCH_PAGE_DOCUMENT`, never the launcher's `index.html` -- is found beside this process (beside
 * `PAGE_INDEX`, under `../site/`, the viewer's in development), else fetched from a configured page origin the request's
 * Host picks (never a URL from the request; the document sits outside `/match/`, which the box answers, so the fetch never
 * comes back here), else a standalone document whose script loads that document under the link's base. GET and HEAD; 405 otherwise; a limiter of its own
 * (`MATCH_PAGE_RATE_ADAPTATION`); every answer `public, max-age=10`.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clientAddress } from '../../match/src/server';
import { limitAddressKey } from './hostAddresses';
import { variantTitle } from '@s2u/archive/mapNames';
import { escapeXml, mapName as levelName } from './lobbyCard';
import { matchVariantOf } from './stats/matchRecords';
import { tagOriginFor } from './lobbyLinkHttp';
import { MATCH_SIDE_NAMES_ADAPTATION, resultOf } from './cards/postMatchCard';
import type { ServiceStore } from './serviceStore';
import { matchCardPath, publicMatchOf } from './statsApiHttp';

/** The page whose head carries the match. A prefix: `/match/<id>`. A `routes.json` row and both nginx regexes. */
export const MATCH_PAGE_PATH = '/match/';

/**
 * LCM-16 (LCM.R18 (e)): the match page's own document under the site's root (the viewer's Vite input of that path, its
 * entry `src/match/main.ts`) -- outside `MATCH_PAGE_PATH`, so the page origin serves it as a file.
 */
export const MATCH_PAGE_DOCUMENT = 'leaderboard/match/index.html';

/** An adaptation: the limiter, as the lobby link's (30 requests per 10 s per address). */
export const MATCH_PAGE_RATE_ADAPTATION = '30 requests per 10s per address' as const;

/**
 * An adaptation: the title -- an ended match "<Map>: <Side> win <a>–<b> · SOCOM II Legacy" ("Draw <a>–<b>"), the result as
 * the history line words it (`HISTORY_LINE_ADAPTATION`); a live one "LIVE · <Map>: SEALs <seal>–<terrorist> Terrorists ·
 * SOCOM II Legacy". LCM-16: the house form "<page> · SOCOM II Legacy", the same words as the page's own title
 * (viewer `src/matchPage.ts` `matchTitle`).
 */
export const MATCH_PAGE_TITLE_ADAPTATION = 'ended: "<Map>: <Side> win <a>–<b> · SOCOM II Legacy" or "<Map>: Draw <a>–<b> · ..."; live: "LIVE · <Map>: SEALs <s>–<t> Terrorists · SOCOM II Legacy"; open past LIVE_MATCH_STALE_MS_ADAPTATION: the same without "LIVE · "' as const;

/** An adaptation: the head of a match the stats route does not serve. */
export const MATCH_PAGE_PLAIN_TITLE_ADAPTATION = 'Match · SOCOM II Legacy' as const;

/** An adaptation: the post-match card is 1200 wide, its height by its rows (the plan's Global constraints). */
const MATCH_CARD_WIDTH_ADAPTATION = 1200;

const WINDOW_MS = 10_000;
const LIMIT = 30;
const PAGE_FETCH_KEEP_MS = 60_000;
const PAGE_FETCH_FAILED_MS = 10_000;
const PAGE_FETCH_TIMEOUT_MS = 3_000;
const PAGE_MAX_BYTES = 512 * 1024;
const SITE_NAME = 'SOCOM II Legacy';

/** The store's reads the head takes. */
export type MatchPageStore = Pick<ServiceStore, 'matchRow' | 'matchPlayers' | 'matchRounds'>;

export interface MatchPageHttpOptions {
  store: MatchPageStore;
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

/** What the head says of a match. */
export interface MatchHead { id: string; title: string; description: string; image: string | null; imageWidth: number | null }

function discoverPage(): string | null {
  const env = process.env['PAGE_INDEX'];
  const here = dirname(fileURLToPath(import.meta.url));
  for (const p of [env ? join(dirname(env), MATCH_PAGE_DOCUMENT) : undefined, join(here, '../site', MATCH_PAGE_DOCUMENT), join(here, '../../viewer', MATCH_PAGE_DOCUMENT)]) {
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

/** A map code's display name (`lobbyCard.ts` `mapName`, as the stats route's `mapName`), else the code, else null. */
function mapNameOf(map: string | null): string | null {
  const m = map === null ? null : /^MP(\d{1,3})$/.exec(map);
  return m ? levelName(Number(m[1])) : map;
}

/**
 * The head of the match `id` names, as the public may read it (`publicMatchOf`); the plain head otherwise. LCM-15: an
 * open match past `LIVE_MATCH_STALE_MS_ADAPTATION` keeps the live head's score and still, without "LIVE · " (it has no card).
 */
export function matchHeadOf(store: MatchPageStore, id: string | null, now: number = Date.now()): MatchHead {
  const plain: MatchHead = { id: id ?? '', title: MATCH_PAGE_PLAIN_TITLE_ADAPTATION, description: SITE_NAME, image: null, imageWidth: null };
  const hit = id === null ? null : publicMatchOf(store, id, now);
  if (!hit) return plain;
  const m = hit.row;
  const players = store.matchPlayers(m.id);
  const rounds = store.matchRounds(m.id);
  // REPLAY-MAP-VARIANT (LATER 1799; an adaptation: the original has no Day maps): a Day match is named by its variant's title
  // and an open one asks its Day still, as the stats routes name it (`statsApiHttp.ts` `mapFieldsOf`); night and plain are the map's.
  const variant = m.map === null ? null : matchVariantOf(m.map, m.settings?.['variant']);
  const map = (m.map !== null && variant !== null ? variantTitle(m.map, variant) : undefined) ?? mapNameOf(m.map) ?? 'Unknown map';
  const header = { settings: m.settings, reason: m.reason, ended: m.ended } as Parameters<typeof resultOf>[0]['match'];
  const r = resultOf({ match: header, players: players as unknown as Parameters<typeof resultOf>[0]['players'], rounds });
  const description = [m.mode ?? '', `${players.length} players`, SITE_NAME].filter((x) => x !== '').join(' · ');
  if (m.ended === null) {
    const still = m.map !== null && /^MP\d{1,2}$/.test(m.map) ? `/api/maps/${m.map}${variant === 'day' ? `/${variant}` : ''}/still.png` : null;
    return {
      id: m.id, title: `${hit.live ? 'LIVE · ' : ''}${map}: ${MATCH_SIDE_NAMES_ADAPTATION[0]} ${r.seal}–${r.terrorist} ${MATCH_SIDE_NAMES_ADAPTATION[1]} · ${SITE_NAME}`,
      description, image: still, imageWidth: null,
    };
  }
  const result = r.winner === null ? 'Draw' : `${MATCH_SIDE_NAMES_ADAPTATION[r.winner]} win`;
  // lane NAMES: the card's address by the names it draws (statsApiHttp.ts MATCH_CARD_NAMES_VERSION_ADAPTATION)
  return { id: m.id, title: `${map}: ${result} ${r.a}–${r.b} · ${SITE_NAME}`, description, image: matchCardPath(m.id, players.map((p) => p.name)), imageWidth: MATCH_CARD_WIDTH_ADAPTATION };
}

/** Open Graph and Twitter tags, escaped; `origin` empty: root-relative. */
export function matchHeadTags(head: MatchHead, origin: string): string {
  const root = origin.replace(/\/$/, '');
  const title = escapeXml(head.title);
  const description = escapeXml(head.description);
  const url = `${root}${MATCH_PAGE_PATH}${encodeURIComponent(head.id)}`;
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
    `<meta property="og:url" content="${escapeXml(url)}" />`,
    `<meta name="twitter:card" content="${image === null ? 'summary' : 'summary_large_image'}" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    ...(image === null ? [] : [`<meta name="twitter:image" content="${image}" />`]),
  ].join('\n');
}

/** The match page's document with the match's tags before `</head>` (its title replaced), or a standalone document. */
export function injectMatchHead(html: string | null, head: MatchHead, origin: string): string {
  const tags = matchHeadTags(head, origin);
  const title = escapeXml(head.title);
  const theme = html && html.includes('name="theme-color"') ? '' : `<meta name="theme-color" content="#000e11" />\n`;
  const block = `<!-- match-page -->\n${theme}${tags}\n`;
  if (!html || !html.includes('</head>')) {
    // As the lobby link's (`injectLobbyHead`): no page beside this process, so the match page's own document
    // (`MATCH_PAGE_DOCUMENT`, same origin, under the link's base) is loaded and written in; a failed fetch goes to the
    // base. Nothing of the match is in the script.
    const boot = `<script>(function(){var p=location.pathname,i=p.indexOf('/match/'),b=i<0?'/':p.slice(0,i+1);`
      + `fetch(b+'${MATCH_PAGE_DOCUMENT}',{cache:'no-cache'}).then(function(r){if(!r.ok)throw r.status;return r.text();})`
      + `.then(function(h){document.open();document.write(h);document.close();})`
      + `.catch(function(){location.replace(b);});})();</script>`;
    return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8" />\n<title>${title}</title>\n${block}</head>\n`
      + `<body>${boot}<noscript><a href="/">Open ${SITE_NAME}</a></noscript></body>\n</html>\n`;
  }
  // Replacer functions, never replacement strings (the takeover's review, F1, as `injectLobbyHead`).
  const titled = /<title>[^<]*<\/title>/.test(html) ? html.replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`) : html;
  return titled.replace('</head>', () => `${block}</head>`);
}

/** The id a path under `MATCH_PAGE_PATH` names (one segment, decoded), or null. */
function idOf(path: string): string | null {
  const rest = path.slice(MATCH_PAGE_PATH.length).replace(/\/$/, '');
  if (rest === '' || rest.includes('/')) return null;
  try { return decodeURIComponent(rest); } catch { return null; }
}

export function matchPageHandler(o: MatchPageHttpOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const now = o.now ?? Date.now;
  const pageHtml = o.pageHtml === undefined ? discoverPage() : o.pageHtml;
  const fetchPage = o.fetchPage ?? fetchPageText;
  const fetched = new Map<string, { at: number; html: string | null; pending?: Promise<string | null> }>();
  const pageFor = async (req: IncomingMessage, at: number): Promise<string | null> => {
    if (pageHtml) return pageHtml;
    const origin = pageOriginFor(o.pageOrigins ?? [], req.headers.host);
    if (!origin) return null;
    const kept = fetched.get(origin);
    if (kept?.pending) return kept.pending;
    if (kept && at - kept.at < (kept.html ? PAGE_FETCH_KEEP_MS : PAGE_FETCH_FAILED_MS)) return kept.html;
    const pending = fetchPage(`${origin}/${MATCH_PAGE_DOCUMENT}`).catch(() => null);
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
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (!path.startsWith(MATCH_PAGE_PATH)) return false;
    req.resume();
    const at = now();
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, o.trustProxy === true);
    if (!allow(limitAddressKey(address), at)) {
      o.log?.({ level: 'info', msg: 'match page', status: 429 });
      res.writeHead(429, { 'retry-after': '10', 'cache-control': 'no-store' });
      res.end();
      return true;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, '', 'text/plain; charset=utf-8', 'no-store'); return true; }
    const head = req.method === 'HEAD';
    void (async () => {
      const html = injectMatchHead(await pageFor(req, at), matchHeadOf(o.store, idOf(path), at), tagOriginFor(o.pageOrigins ?? [], req.headers.host));
      o.log?.({ level: 'info', msg: 'match page', status: 200 });
      if (head) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=10' });
        res.end();
        return;
      }
      send(res, 200, html, 'text/html; charset=utf-8', 'public, max-age=10');
    })().catch(() => {
      o.log?.({ level: 'error', msg: 'match page', status: 500 });
      if (!res.headersSent) send(res, 500, '', 'text/plain; charset=utf-8', 'no-store');
      else res.end();
    });
    return true;
  };
}
