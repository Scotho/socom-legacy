import type { IncomingMessage } from 'node:http';

/**
 * MU-S2: the one origin decision of the services' GET routes (`GET /lobby/loadout`, `GET /replays`,
 * `GET /replays/<id>`). A **browser adaptation** with no original (the console spoke Medius over its own TCP; the
 * transport and its Origin rule are ours, `accountHttp.ts`).
 *
 * The rule each route had inline -- an `Origin` in `ALLOWED_ORIGINS`, echoed with `Vary: Origin` and `no-store`, never
 * `*`, else 403 -- refused the page's own GET behind the one-origin deploy (OT.R22's proxy): a browser appends `Origin`
 * only to a CORS-mode request or to a method other than GET and HEAD (the Fetch standard), so a same-origin GET carries
 * none. The gate therefore also lets through a GET with **no** `Origin` whose `Sec-Fetch-Site` is exactly
 * `same-origin`: a forbidden header (page script cannot set it), sent by every current browser. Such an answer carries
 * no CORS header (none is needed on the page's own origin) and keeps `Vary: Origin` and `no-store`.
 *
 * Refused (null), as before: a disallowed `Origin` whatever `Sec-Fetch-Site` says; no `Origin` with any other or no
 * `Sec-Fetch-Site`;
 * no `Origin` on any method but GET (a PUT, a POST and a preflight always carry one from a browser); and every request
 * when `ALLOWED_ORIGINS` is empty (the services then answer no page, as `main.ts` documents the unset list).
 *
 * Returns the headers every answer of the route carries, or null for the route's 403.
 */
export function originGate(req: IncomingMessage, allowed: ReadonlySet<string>): Record<string, string> | null {
  const origin = req.headers.origin;
  if (typeof origin === 'string') {
    return allowed.has(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin', 'cache-control': 'no-store' } : null;
  }
  if (allowed.size > 0 && req.method === 'GET' && req.headers['sec-fetch-site'] === 'same-origin') return { vary: 'Origin', 'cache-control': 'no-store' };
  return null;
}
