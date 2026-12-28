/**
 * LCM-12 (the LCM plan, `docs/plans/2026-11-09-live-cards-and-match-pages.md`; LCM.R10): the player page
 * `/player/<name>` -- the site's own page (LCM-16: the player page's own document, `PLAYER_PAGE_DOCUMENT`, whose entry
 * boots the viewer's `src/playerPage.ts`) with the player's Open Graph and Twitter tags in its head, as the match page's carries the match's
 * (`matchPageHttp.ts`, whose structure this follows).
 *
 * Product track (OT.R53): a labelled adaptation -- the original has no web page and no link preview. It reads central's
 * store and changes nothing the game does.
 *
 * - A **known player** (`accountByName`, as `/api/stats/player/<name>`): the title its name
 *   (`PLAYER_PAGE_TITLE_ADAPTATION`), the description its score, ladder position, K/D and games
 *   (`PLAYER_PAGE_DESCRIPTION_ADAPTATION`, the record through `publicPlayer`); no preview image (a medal is 16 x 16).
 * - Anything else -- an unknown name, a bot's (no account), a bad escape, a nested path, the bare prefix -- **404** with the
 *   plain head (`PLAYER_PAGE_PLAIN_TITLE_ADAPTATION`): the page still loads and says "No player by that name".
 *
 * Never in the head: an account id, a hometown, a description (`publicPlayer`'s never-list). Every text is escaped. The
 * page shell -- LCM-16: the player page's own document, `PLAYER_PAGE_DOCUMENT`, never the launcher's -- is found as the
 * match page's: beside this process (beside `PAGE_INDEX`, under `../site/`, the viewer's in development), else fetched
 * from a configured page origin the request's Host picks (never a URL from the request; outside `/player/`), else a
 * standalone document whose script loads that document under the link's base. GET and HEAD; 405
 * otherwise; a limiter of its own (`PLAYER_PAGE_RATE_ADAPTATION`); every answer `public, max-age=10`.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clientAddress } from '../../match/src/server';
import { limitAddressKey } from './hostAddresses';
import { capName, escapeXml } from './lobbyCard';
import { tagOriginFor } from './lobbyLinkHttp';
import type { BoardEntry } from './ladder';
import type { ServiceStore } from './serviceStore';
import { decodeAccountStats } from './stats/accountStatsCodec';
import { publicPlayer } from './stats/publicStats';

/** The page whose head carries the player. A prefix: `/player/<name>`. A `routes.json` row and both nginx regexes. */
export const PLAYER_PAGE_PATH = '/player/';

/**
 * LCM-16 (LCM.R18 (e)): the player page's own document under the site's root (the viewer's Vite input of that path, its
 * entry `src/player/main.ts`) -- outside `PLAYER_PAGE_PATH`, so the page origin serves it as a file.
 */
export const PLAYER_PAGE_DOCUMENT = 'leaderboard/player/index.html';

/** An adaptation: the limiter, as the match page's (30 requests per 10 s per address). */
export const PLAYER_PAGE_RATE_ADAPTATION = '30 requests per 10s per address' as const;

/** An adaptation: the title -- "<name> · SOCOM II Legacy", the house form (LCM-16: the page's own title's; LCM-12's leftover folded). */
export const PLAYER_PAGE_TITLE_ADAPTATION = '"<name> · SOCOM II Legacy"' as const;

/**
 * An adaptation: the description -- "Score <rating> · No. <position> of <total> · K/D <kd> · <games> games" ("not on the
 * ladder" in place of the position off the board), the record's numbers as `/api/stats/player/<name>` serves them.
 */
export const PLAYER_PAGE_DESCRIPTION_ADAPTATION = '"Score <rating> · No. <pos> of <total> | not on the ladder · K/D <kd> · <games> games"' as const;

/** An adaptation: the head of a name no account holds. */
export const PLAYER_PAGE_PLAIN_TITLE_ADAPTATION = 'Player not found · SOCOM II Legacy' as const;

const WINDOW_MS = 10_000;
const LIMIT = 30;
const PAGE_FETCH_KEEP_MS = 60_000;
const PAGE_FETCH_FAILED_MS = 10_000;
const PAGE_FETCH_TIMEOUT_MS = 3_000;
const PAGE_MAX_BYTES = 512 * 1024;
const SITE_NAME = 'SOCOM II Legacy';

/** The store's reads the head takes. */
export type PlayerPageStore = Pick<ServiceStore, 'accountByName' | 'accountStats'>;
/** The ladder (`LadderService`); absent, every player is off the board. */
export type PlayerPageLadder = { board(): BoardEntry[] };

export interface PlayerPageHttpOptions {
  store: PlayerPageStore;
  ladder?: PlayerPageLadder;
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

/** What the head says of a player; `found` false is the plain head, answered 404. */
export interface PlayerHead { name: string; found: boolean; title: string; description: string }

function discoverPage(): string | null {
  const env = process.env['PAGE_INDEX'];
  const here = dirname(fileURLToPath(import.meta.url));
  for (const p of [env ? join(dirname(env), PLAYER_PAGE_DOCUMENT) : undefined, join(here, '../site', PLAYER_PAGE_DOCUMENT), join(here, '../../viewer', PLAYER_PAGE_DOCUMENT)]) {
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

/** The head of the player `name` names (`accountByName`, as the stats route's); the plain head otherwise. */
export function playerHeadOf(store: PlayerPageStore, ladder: PlayerPageLadder | null, name: string | null): PlayerHead {
  const plain: PlayerHead = { name: name ?? '', found: false, title: PLAYER_PAGE_PLAIN_TITLE_ADAPTATION, description: SITE_NAME };
  if (name === null || name === '') return plain;
  const a = store.accountByName(name);
  if (!a) return plain;
  const shown = capName(a.name);
  const entries = ladder?.board() ?? null;
  const p = publicPlayer(decodeAccountStats(store.accountStats(a.id)), 0, entries ? { accountId: a.id, entries } : null);
  const standing = p.ladder ? `No. ${p.ladder.position} of ${p.ladder.total}` : 'not on the ladder';
  return {
    name: shown, found: true, title: `${shown} · ${SITE_NAME}`,
    description: `Score ${p.rating} · ${standing} · K/D ${p.kd.toFixed(2)} · ${p.games} games`,
  };
}

/** Open Graph and Twitter tags, escaped; `origin` empty: root-relative. */
export function playerHeadTags(head: PlayerHead, origin: string): string {
  const root = origin.replace(/\/$/, '');
  const title = escapeXml(head.title);
  const description = escapeXml(head.description);
  const url = `${root}${PLAYER_PAGE_PATH}${encodeURIComponent(head.name)}`;
  return [
    `<meta property="og:type" content="profile" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:url" content="${escapeXml(url)}" />`,
    `<meta name="twitter:card" content="summary" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
  ].join('\n');
}

/** The player page's document with the player's tags before `</head>` (its title replaced), or a standalone document. */
export function injectPlayerHead(html: string | null, head: PlayerHead, origin: string): string {
  const tags = playerHeadTags(head, origin);
  const title = escapeXml(head.title);
  const theme = html && html.includes('name="theme-color"') ? '' : `<meta name="theme-color" content="#000e11" />\n`;
  const block = `<!-- player-page -->\n${theme}${tags}\n`;
  if (!html || !html.includes('</head>')) {
    // As the match page's: no page beside this process, so the player page's own document (`PLAYER_PAGE_DOCUMENT`, same
    // origin, under the link's base) is loaded and written in; a failed fetch goes to the base. Nothing of the player is
    // in the script.
    const boot = `<script>(function(){var p=location.pathname,i=p.indexOf('/player/'),b=i<0?'/':p.slice(0,i+1);`
      + `fetch(b+'${PLAYER_PAGE_DOCUMENT}',{cache:'no-cache'}).then(function(r){if(!r.ok)throw r.status;return r.text();})`
      + `.then(function(h){document.open();document.write(h);document.close();})`
      + `.catch(function(){location.replace(b);});})();</script>`;
    return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8" />\n<title>${title}</title>\n${block}</head>\n`
      + `<body>${boot}<noscript><a href="/">Open ${SITE_NAME}</a></noscript></body>\n</html>\n`;
  }
  // Replacer functions, never replacement strings: a name is a player's text (`injectLobbyHead`'s F1).
  const titled = /<title>[^<]*<\/title>/.test(html) ? html.replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`) : html;
  return titled.replace('</head>', () => `${block}</head>`);
}

/** The name a path under `PLAYER_PAGE_PATH` names (one segment, decoded), or null. */
function nameOf(path: string): string | null {
  const rest = path.slice(PLAYER_PAGE_PATH.length).replace(/\/$/, '');
  if (rest === '' || rest.includes('/')) return null;
  try { return decodeURIComponent(rest); } catch { return null; }
}

export function playerPageHandler(o: PlayerPageHttpOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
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
    const pending = fetchPage(`${origin}/${PLAYER_PAGE_DOCUMENT}`).catch(() => null);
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
    if (!path.startsWith(PLAYER_PAGE_PATH)) return false;
    req.resume();
    const at = now();
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, o.trustProxy === true);
    if (!allow(limitAddressKey(address), at)) {
      o.log?.({ level: 'info', msg: 'player page', status: 429 });
      res.writeHead(429, { 'retry-after': '10', 'cache-control': 'no-store' });
      res.end();
      return true;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, '', 'text/plain; charset=utf-8', 'no-store'); return true; }
    const head = req.method === 'HEAD';
    void (async () => {
      const player = playerHeadOf(o.store, o.ladder ?? null, nameOf(path));
      const status = player.found ? 200 : 404;
      const html = injectPlayerHead(await pageFor(req, at), player, tagOriginFor(o.pageOrigins ?? [], req.headers.host));
      o.log?.({ level: 'info', msg: 'player page', status });
      if (head) {
        res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=10' });
        res.end();
        return;
      }
      send(res, status, html, 'text/html; charset=utf-8', 'public, max-age=10');
    })().catch(() => {
      o.log?.({ level: 'error', msg: 'player page', status: 500 });
      if (!res.headersSent) send(res, 500, '', 'text/plain; charset=utf-8', 'no-store');
      else res.end();
    });
    return true;
  };
}
