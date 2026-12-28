import type { IncomingMessage, ServerResponse } from 'node:http';
import { clientAddress } from '../../match/src/server';
import { parseJson, readBody, type AccountHttpOptions } from './accountHttp';
import { MEDIUS, type AccountService } from './accounts';

/**
 * PSYNC-2 (product track, an adaptation; accounts have no original): `POST /account/online-handoff`, the ONLINE handoff
 * of a profile signed in by its password or its saved sign-in. The launcher's session moves to the game page once, with
 * no second ticket (`AccountService.onlineHandoff`). It knows no sign-in provider, so it answers the same on a central
 * that has none.
 *
 * The request: the login's ticket as `Authorization: Bearer`, and exactly `{ name }`; any other key is a 400, never
 * ignored. The answers: 204 with no body; 400, 413 and 415 for the request; 401 for a ticket that hands off nothing;
 * 403 for the origin; 405; 503 with the login's LoginFailed while the server drains.
 *
 * Nothing is logged:
 * a request's ticket is never written anywhere.
 */
export const ONLINE_HANDOFF_PATH = '/account/online-handoff';

type Send = (status: number, body: object) => void;

/** An answer decided below the handler: `status` and its JSON body. */
export class AdmissionRefused extends Error {
  constructor(readonly status: number, readonly body: object) { super(); }
}

const sendJson = (res: ServerResponse): Send => (status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
export const BAD_PROFILE = { error: 'Check the profile and try again.' };
export const DENIED = { error: 'Request denied.' };

/** An account answer is never cached, never read as another type, and never names the page it came from. */
export function accountHeaders(res: ServerResponse): void {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-content-type-options', 'nosniff');
}

/**
 * Whether the request comes from an allowed page, its CORS headers set when it does. Browsers omit Origin on same-origin
 * GETs. Never trust missing metadata on writes.
 */
export function originAllowed(req: IncomingMessage, res: ServerResponse, allowed: ReadonlySet<string>): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return req.method === 'GET' && req.headers['sec-fetch-site'] === 'same-origin';
  if (!allowed.has(origin) || origin === 'null') return false;
  res.setHeader('access-control-allow-origin', origin);
  res.setHeader('access-control-allow-credentials', 'true');
  res.setHeader('vary', 'Origin');
  return true;
}

/** The preflight's answer. A handoff's request carries its ticket in `authorization`. */
export function preflight(res: ServerResponse, handoff: boolean): void {
  res.writeHead(204, { 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': handoff ? 'content-type, authorization' : 'content-type' });
  res.end();
}

/** The body as an object, or null once a refusal has been sent. */
export async function jsonBody(req: IncomingMessage, send: Send): Promise<Record<string, unknown> | null> {
  if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    send(415, { error: 'Expected JSON.' });
    return null;
  }
  const raw = await readBody(req);
  if (raw === null) {
    send(413, { error: 'Request too large.' });
    return null;
  }
  const body = parseJson(raw);
  if (!body) send(400, BAD_PROFILE);
  return body;
}

/**
 * The handoff once its body is read: `body` holds the name and nothing else. `handOff` is asked once the ticket is there:
 * the accounts' own, or that of a route that also takes profiles signed in through a provider.
 */
export function answerHandoff(
  handOff: (ticket: string, name: string, address: string) => boolean, req: IncomingMessage, res: ServerResponse, body: Record<string, unknown>, address: string,
): void {
  const send = sendJson(res);
  const { name, ...others } = body;
  if (typeof name !== 'string' || !name || Object.keys(others).length > 0) return send(400, BAD_PROFILE);
  const ticket = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
  if (!ticket || !handOff(ticket, name, address)) {
    return send(401, { error: 'Sign in again to play online.' });
  }
  res.writeHead(204);
  res.end();
}

/** The refusal's answer; a 503 says when to ask again. */
export function answerRefused(res: ServerResponse, refused: AdmissionRefused): void {
  if (refused.status === 503) res.setHeader('retry-after', '60');
  sendJson(res)(refused.status, refused.body);
}

/** The route's handler: true when the request was `ONLINE_HANDOFF_PATH`'s, answered here. */
export function onlineHandoffHandler(
  accounts: Pick<AccountService, 'onlineHandoff'>, options: Omit<AccountHttpOptions, 'registration'> & { draining?: () => boolean },
): (req: IncomingMessage, res: ServerResponse) => boolean {
  const allowed = new Set(options.allowedOrigins);
  async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = sendJson(res);
    if (!originAllowed(req, res, allowed)) return send(403, DENIED);
    if (req.method === 'OPTIONS') return preflight(res, true);
    if (req.method !== 'POST') return send(405, { error: 'Unsupported method.' });
    const body = await jsonBody(req, send);
    if (!body) return;
    // Refused here whether or not the server's own list (match `DRAIN_REFUSED_PATHS`) refused it first.
    if (options.draining?.()) return answerRefused(res, new AdmissionRefused(503, { status: MEDIUS.LoginFailed }));
    answerHandoff((ticket, name, from) => accounts.onlineHandoff(ticket, name, from), req, res, body, clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, options.trustProxy ?? false));
  }
  return (req, res) => {
    if ((req.url ?? '').split('?')[0] !== ONLINE_HANDOFF_PATH) return false;
    accountHeaders(res);
    void serve(req, res)
      .catch(() => { if (!res.headersSent) sendJson(res)(503, { error: 'Please try again later.' }); })   // nothing of the fault, not even its class
      .finally(() => { if (!req.complete) req.resume(); });
    return true;
  };
}
