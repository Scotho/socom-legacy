import type { IncomingMessage, ServerResponse } from 'node:http';
import { MEDIUS, presentsRememberCookie, REMEMBER_TOKEN_IDLE_MS_OWNER, type AccountService, type CookieChange } from './accounts';
import type { RegistrationRule } from './edition';
import { clientAddress } from '../../match/src/server';

/**
 * SVC-03's login endpoint beside the WebSocket (research 132 section 4; R7 section 7 item 5): `POST /account/create`,
 * `/account/login` and `/account/logout`, JSON in and out, the body's `status` the Medius status the console's
 * callback reads. A browser adaptation with no original (the console spoke Medius over its own TCP): the transport,
 * the Origin check and the cookie are ours; the statuses are the original's.
 *
 * - **Origin**: a request whose `Origin` is not one of `allowedOrigins` (or has none) is refused 403 before its body
 *   is read; an allowed one gets CORS with credentials, so the page's fetch, sent with its credentials included, carries
 *   the cookie.
 * - **The cookie**: SAVE PASSWORD: YES sets the token as `__Host-s2u_remember_<id>`, `HttpOnly; Secure; SameSite=Strict`,
 *   `Path=/` and no Domain, so page script never reads it and no other host of the site can plant or shadow it (the
 *   `__Host-` prefix, R3216: it was `s2u_remember_<id>` on `Path=/account`, no longer read);
 *   the body never repeats it. It goes with every request to this host. Where the page is on another site than
 *   this host, the browser keeps no SameSite cookie and YES behaves as NO (R7's default).
 * - **TLS** is the proxy's (Caddy, `deploy/Caddyfile`): the cookie's `Secure` keeps it off plain HTTP.
 * - **Logs**: one line per request -- the operation, the name, the status, the address; never the body, a password,
 *   a token or a cookie.
 *
 * **The remember cookie's contract for a client (SVC-03a, W18.R9; research 132 §8 -- the launcher's, relayed by the
 * merge controller).** A server policy with no original (a labelled adaptation under OT.R27). The figures are
 * `accounts.ts`'s `*_OWNER` constants: a 90-day rolling idle window, a rotation 24 h after a token's issue with a 60 s
 * grace, a one-year cap from the password login that began the chain.
 *
 * 1. **Sign-in with "remember me"**: `POST /account/login` `{ name, password, savePassword: true }`, sent with fetch's
 *    credentials mode set to include. A success sets `__Host-s2u_remember_<account id>` (HttpOnly, Secure, SameSite=Strict,
 *    `Path=/`, no Domain, `Max-Age` the idle window); the body never carries the token. A browser that holds only the old
 *    `s2u_remember_<id>` (before R3216) presents no current remember cookie: its quick sign-in is -978 (4), once. A live
 *    current cookie of the account's signs in (2). The old cookie is cleared (`Max-Age=0` at its old `Path=/account`, `oldRememberClear`) only when
 *    its value is a token of the account's own chains, and that chain is then dropped (R3278); any other old cookie is
 *    left to its `Max-Age`, never read.
 * 2. **The quick sign-in**: the same route, `{ name, savePassword: true }` and no password, with the credentials mode
 *    set as in 1: the browser presents the cookie, the status is Success with a ticket, and the cookie is re-sent with a
 *    fresh `Max-Age` (the window rolls with each use).
 * 3. **The rotated cookie**: at a quick sign-in 24 h or more after the token's issue, the response sets a new value in
 *    the same cookie; the browser replaces it, nothing for the client to do. The old value is honoured for 60 s
 *    (parallel tabs, or a retry after a lost reply: answered with the newest, a retry that meets the lost reply's
 *    session as AccountLoggedIn (-997) with the newest as its cookie), then refused. A browser that never received the
 *    rotated cookie and did not retry within the 60 s is then treated as a reuse: see 4. After a server restart inside
 *    the grace the retry is answered with no cookie (the newest was held in memory only: -997 while the lost reply's
 *    session lives, else Success), and the browser's next try after the grace is a reuse: -978, the chain dropped, the
 *    password asked once.
 * 4. **The refusal**: an idle, capped or rotated-out token (after its grace: the whole chain is dropped, the reuse
 *    fail-safe) answers InvalidPassword (-978) with the cookie cleared (`Max-Age=0`): its chain was the account's. A
 *    revoked token -- forgotten, dropped with its chain, after a password change, swept -- and any value that is no token
 *    of the account's chains answer -978 with no clear (R3278), as a sign-in with no cookie does: the cookie is left to
 *    its `Max-Age`, never accepted again. Either way the client asks for the password, once.
 * 5. **The plain logout**: `POST /account/logout` `{ ticket }` ends the session and keeps the token (the original's
 *    logoff kept SAVE PASSWORD, research 132 §5): the next visit signs in quickly. It needs a live ticket (else -995)
 *    and never sets or clears the cookie.
 * 6. **Forget this device**: `POST /account/logout` `{ ticket, forget: true }`, with the credentials mode set as in 1,
 *    clears the remember cookie (`Max-Age=0`) and drops the chain the presented cookie names, whether the ticket is
 *    live or not (holding the token is the authority to revoke it). With a live ticket: that session's account's
 *    cookie, status Success; sent without the cookie there is nothing to drop, and the clear is still sent. With a
 *    dead ticket: every remember cookie the request carries, status -995 (the logoff itself failed); with a dead ticket
 *    and no remember cookie, nothing is set.
 * 7. **"Remember me" on by default** is the client's choice (the launcher's; the modern UI's `MU_REMEMBER_ME_ENABLED`):
 *    the routes take `savePassword` as they always have. **Same site only**: the client and this server on one host
 *    over HTTPS, or 127.0.0.1 / localhost locally; on another site SameSite=Strict keeps the cookie off and YES behaves
 *    as NO (research 132 §8 on plain-HTTP loopback).
 * 8. **The profiles saved in this browser** (LANE-D D4, v0.4.41; the owner's ruling "Profiles saved in this browser"):
 *    `GET /account/replays` with the signed-in profile's bearer, sent with the credentials mode set as in 1, lists the
 *    replays of that profile and of every other profile whose cookie the browser presents with a live token of its own
 *    account (`replay/http.ts`, `AccountService.rememberedProfiles`). It only reads the cookies: it never sets, clears,
 *    rotates or rolls one. A cookie adds its profile only when it carries its account's LIVE token, neither idle nor past
 *    its chain's cap, and that account is not banned now. This is NOT the quick sign-in's test (2-4), and is kept apart on
 *    purpose. At most
 *    16 valid profiles are added, from at most 64 cookies examined in id order (`REMEMBERED_PROFILES_MAX_ADAPTATION`,
 *    `REMEMBERED_COOKIES_EXAMINED_MAX_ADAPTATION`).
 * 9. With `deferMessages: true` on a login, acknowledge displayed notices with
 *    `POST /account/ack-messages` and only `{ ticket }`. Repeating the acknowledgement is harmless.
 * 10. **A profile deleted from the launcher's card** (LATER 2355, the main controller's R3266): `POST /account/forget`
 *    with exactly `{ name }`, sent with the credentials mode set as in 1, forgets THAT profile's remembered sign-in on
 *    this browser: the chain the presented cookie of that account's name belongs to is dropped and that one cookie
 *    cleared (`Max-Age=0`) -- the clear only when the token was that account's (F4 of R3275: a clear names the account's
 *    id). Every other request, a name known or not, gets the same 204 with no body and no Set-Cookie. It reads no ticket
 *    and ends no session, and no other cookie is read or set (`AccountService.forgetRemembered`). Any other body 400.
 */

export const ACCOUNT_PATHS = ['/account/create', '/account/login', '/account/logout', '/account/ack-messages', '/account/forget', '/account/renew'] as const;
/** A request body larger than this is refused (a name and a password of 31 bytes each fit many times over). */
const MAX_BODY = 4096;

export interface AccountHttpOptions {
  /** Who may make an account by name and password: the edition's one rule. Required: without one, nobody could say who may. */
  registration: RegistrationRule;
  /** The page origins allowed to call the endpoint (`https://host[:port]`), exactly as the browser sends `Origin`. */
  allowedOrigins: readonly string[];
  log: (entry: Record<string, unknown>) => void;
  /** As the match server's `TRUST_PROXY`: the client's address from `X-Forwarded-For`'s last entry. */
  trustProxy?: boolean;
}

/**
 * The request's cookies by name (RFC 6265 section 5.4's `name=value; name=value`). **A name sent more than once is read as
 * neither** (R3216): every cookie central reads is a `__Host-` name (`__Host-s2u_remember_<id>`,
 * and any the edition's own routes set), which a browser that enforces the prefix holds once per host and so
 * never sends twice; two copies mean one was planted past that rule, and the browser's order (the longer Path first) is
 * the planter's to choose. Fail closed: neither is read, so a plant can at worst sign the browser out, never in as
 * another. Before R3216 the first of a name was read. Every other name is read as before; own names only. **A name and a
 * value are trimmed of space and tab only** (R3226), as a browser trims them (RFC 6265bis: WSP) before it applies the
 * prefix rule; JavaScript's `trim()` also took U+00A0 (a raw 0xA0 header byte, as node:http reads it) and other spaces,
 * so a name a browser holds as another name would have been read as a `__Host-` one. The whole parse is linear in the
 * header (`trimWsp`, R3245). `steps`, for the tests only: the trim's work is added to it.
 */
export function parseCookies(header: string | undefined, steps?: { n: number }): Record<string, string> {
  const seen = new Map<string, string | null>();          // null: the name came more than once
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at <= 0) continue;
    const name = trimWsp(part.slice(0, at), steps);
    if (name) seen.set(name, seen.has(name) ? null : trimWsp(part.slice(at + 1), steps));
  }
  return Object.fromEntries([...seen].filter((e): e is [string, string] => e[1] !== null));
}

/**
 * R3226: a cookie name's or value's leading and trailing space and tab, and nothing else, removed (RFC 6265bis WSP).
 * R3245: by an index scan, never a regex -- each character is read at most once, from one end or the other. A regex of the
 * shape /^[ \t]+|[ \t]+$/ (or /[ \t]+$/ alone) is quadratic on a long inner run of spaces (CVE-2020-7753's shape), and
 * every cookie of every request to the account routes and the edition's own passes through here. `steps`, for the tests only: the
 * characters read are added to it.
 */
export function trimWsp(text: string, steps?: { n: number }): string {
  let start = 0;
  let end = text.length;
  let read = 0;
  while (start < end) {
    read++;
    const c = text.charCodeAt(start);
    if (c !== 0x20 && c !== 0x09) break;
    start++;
  }
  while (end > start) {
    read++;
    const c = text.charCodeAt(end - 1);
    if (c !== 0x20 && c !== 0x09) break;
    end--;
  }
  if (steps) steps.n += read;
  return start === 0 && end === text.length ? text : text.slice(start, end);
}

/**
 * The `Set-Cookie` line for a remember cookie change: a token for the idle window (re-sent at each use, so the browser's
 * copy rolls, SVC-03a), or a clear (`Max-Age=0`).
 */
export function rememberCookie(change: CookieChange): string {
  const age = change.value === null ? 0 : REMEMBER_TOKEN_IDLE_MS_OWNER / 1000;
  return `${change.name}=${change.value ?? ''}; Max-Age=${age}; Path=/; HttpOnly; Secure; SameSite=Strict`;
}

/** ROLLING-SIGN-IN: the `Set-Cookie` line for the renewal cookie: no Max-Age, so it ends with the browser; or its clear. */
export function renewCookie(change: CookieChange): string {
  return `${change.name}=${change.value ?? ''};${change.value === null ? ' Max-Age=0;' : ''} Path=/; HttpOnly; Secure; SameSite=Strict`;
}

/** R3224: the `Set-Cookie` line that clears a remember cookie of the name before R3216 (`LoginResult.oldCookie`) at its old Path. */
export function oldRememberClear(name: string): string {
  return `${name}=; Max-Age=0; Path=/account; HttpOnly; Secure; SameSite=Strict`;
}

/**
 * The endpoint's handler: true when the request was one of ACCOUNT_PATHS (answered here), false to let the caller
 * answer it.
 */
export function accountHandler(service: AccountService, opts: AccountHttpOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const { registration } = opts;
  const allowed = new Set(opts.allowedOrigins);
  return (req, res) => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (!(ACCOUNT_PATHS as readonly string[]).includes(path)) return false;
    const op = path.slice('/account/'.length);
    const origin = req.headers.origin;
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, opts.trustProxy ?? false);
    const line = (status: number, extra: Record<string, unknown> = {}): void => {
      opts.log({ level: 'info', msg: 'account', op, status, address, ...extra });
    };
    if (typeof origin !== 'string' || !allowed.has(origin)) {
      res.writeHead(403, { 'cache-control': 'no-store' });
      res.end();
      req.resume();
      line(403, { refused: 'origin' });
      return true;
    }
    const cors = {
      'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', vary: 'Origin', 'cache-control': 'no-store',
    };
    const answer = (http: number, body: Record<string, unknown> | null, cookie?: CookieChange | CookieChange[] | null, extra: string[] = [], retryAfterS?: number): void => {
      const headers: Record<string, string | string[]> = { ...cors };
      if (retryAfterS !== undefined) headers['retry-after'] = String(retryAfterS);   // RETRY_AFTER_ADAPTATION: with a 429, the wait
      if (body) headers['content-type'] = 'application/json';
      const set: CookieChange[] = cookie ? (Array.isArray(cookie) ? cookie : [cookie]) : [];
      if (set.length + extra.length > 0) headers['set-cookie'] = [...set.map(rememberCookie), ...extra];
      res.writeHead(http, headers);
      res.end(body ? JSON.stringify(body) : undefined);
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...cors, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' });
      res.end();
      return true;
    }
    if (req.method !== 'POST') { req.resume(); answer(405, null); line(405); return true; }
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) { req.resume(); answer(415, null); line(415); return true; }

    void readBody(req).then(async (raw) => {
      const body = raw === null ? null : parseJson(raw);
      const str = (k: string): string | undefined => (body && typeof body[k] === 'string' ? body[k] as string : undefined);
      const name = str('name');
      if (op === 'ack-messages') {
        const ticket = str('ticket');
        if (!body || !ticket || Object.keys(body).length !== 1) { answer(400, null); line(400); return; }
        const status = service.ackMessages(ticket) ? 204 : 401;
        answer(status, null);
        line(status);
        return;
      }
      if (op === 'renew') {
        // ROLLING-SIGN-IN: exactly `{ ticket }`, with this browser's cookies. 401: that ticket names no live session. 403 and
        // 429 leave the session as it was.
        const ticket = str('ticket');
        if (!body || !ticket || Object.keys(body).length !== 1) { answer(400, null); line(400); return; }
        const r = service.renew(ticket, parseCookies(req.headers.cookie), address);
        const status = { renewed: 204, 'no-session': 401, refused: 403, limited: 429 }[r.outcome];
        answer(status, null, r.remember ?? null, r.cookies.map(renewCookie));
        line(status, { renew: r.outcome });
        return;
      }
      if (op === 'forget') {
        // LATER 2355 (contract step 10): exactly `{ name }`; the request's cookies are read for that account's name only.
        if (!body || name === undefined || Object.keys(body).length !== 1) { answer(400, null); line(400); return; }
        const r = service.forgetRemembered(name, parseCookies(req.headers.cookie));
        answer(204, null, r.cookie);
        // One line: what was done, never the name, a token or a cookie.
        line(204, { ...(r.cookie ? { cookie: 'cleared' } : {}), ...(r.dropped ? { dropped: true } : {}) });
        return;
      }
      if (op === 'logout') {
        const ticket = str('ticket');
        if (ticket === undefined) { answer(400, null); line(400); return; }
        // SVC-03a: `forget: true` drops this browser's remember token and clears its cookie, the ticket live or not (the
        // request's cookies are read only for it); without it, the logoff keeps the token and needs a live ticket.
        const forget = body?.['forget'] === true;
        const r = service.signOut(ticket, forget, forget ? parseCookies(req.headers.cookie) : {});
        const status = r.ok ? MEDIUS.Success : MEDIUS.LoginFailed;
        answer(200, { status }, r.cookies);
        line(status, r.cookies.length > 0 ? { cookie: 'cleared' } : {});
        return;
      }
      if (!body || name === undefined || (body['password'] !== undefined && str('password') === undefined)) {
        answer(400, null);
        line(400);
        return;
      }
      if (op === 'create') {
        // The original registration screen must not bypass the rule. Keep its original failure status. What the rule lets
        // through still meets the service's own: the origin check above, the names', the create limits, the edition's rules.
        if (!registration.allows(req, 'create')) {
          answer(200, { status: MEDIUS.RegistrationFailed, ...registration.refusal });
          line(MEDIUS.RegistrationFailed, { refused: registration.why });
          return;
        }
        const password = str('password');
        if (password === undefined) { answer(400, null); line(400); return; }
        const r = await service.create(name, password, address);
        answer(r.limited ? 429 : 200, { status: r.status }, null, [], r.limited ? service.createWaitS(address) : undefined);
        line(r.status, { name, ...(r.limited ? { limited: true } : {}), ...(r.refused ? { refused: r.refused } : {}), ...(r.addressBanned ? { addressBanned: true } : {}) });   // NAMES-MIDDLE: why, for the log only
        return;
      }
      const cookies = parseCookies(req.headers.cookie), savePassword = body['savePassword'] === true;
      const r = await service.login({ name, password: str('password'), cookies, savePassword, address, deferMessages: body['deferMessages'] === true, rolling: body['rolling'] === true });
      // OPS-A2: a banned sign-in (its secret right) carries what it shows of the ban (`BanShown`: its end, its reason only
      // when public); every other answer is unchanged, a wrong password's on a banned account included.
      // LATER 1682: a success carries the messages told at this sign-in (`messages`), once.
      // R3224: a remember sign-in that presented only the old name gets that cookie's clear beside the answer, and nothing else.
      answer(r.limited ? 429 : 200, { status: r.status, ...(r.ticket ? { ticket: r.ticket } : {}), ...(r.ban ? { ban: r.ban } : {}), ...(r.messages ? { messages: r.messages } : {}) }, r.cookie,
        [...(r.oldCookie ? [oldRememberClear(r.oldCookie)] : []), ...(r.renewal ? [renewCookie(r.renewal)] : [])], r.limited ? r.waitS ?? service.loginWaitS(name, address) : undefined);
      // SESSION_TAKEOVER_ADAPTATION: the answer is any login's; the log line says a stale session was ended for it.
      // LATER 400 (research 365 §0.4): every login line, whatever its status, says how the login came -- asked to be
      // remembered, and with a remember cookie or not (its name only: never its value, nor the password).
      // LOGIN-CRASH (k3r8P8nY, bug 2): and whether a password came with it -- a flag only, never the password.
      line(r.status, {
        name, password: str('password') !== undefined, remember: savePassword, rememberCookie: presentsRememberCookie(cookies),
        ...(r.limited ? { limited: true } : {}), ...(r.cookie ? { cookie: r.cookie.value === null ? 'cleared' : 'set' } : {}),
        ...(r.tookOver ? { tookOver: true } : {}),
        ...(r.ban ? { banned: true } : {}),                              // OPS-A2: a flag only, never the ban's reason
        ...(r.messages ? { modMessages: r.messages.length } : {}),       // a count only, never a reason
      });
    }).catch((e: unknown) => {
      if (!res.headersSent) answer(500, null);
      opts.log({ level: 'error', msg: 'account', op, error: e instanceof Error ? e.name : 'unknown' });
    });
    return true;
  };
}

export function parseJson(raw: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(raw);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** The body as text, or null past MAX_BODY bytes (the texts endpoint reads its bodies with it too). */
export function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
    });
    req.on('end', () => ok(size > MAX_BODY ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });
}
