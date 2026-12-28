import type { IncomingMessage, ServerResponse } from 'node:http';
import type { LobbyPlayer } from './lobby';
import { clientAddress } from '../../match/src/server';
import { originGate } from './originGate';
import { isForgePassword, type ForgeCreateRefusal, type ForgeEnterAnswer, type ForgeGuestRefusal, type ForgeHost, type ForgeLobbies, type ForgeTokenRefusal } from './forgeLobby';

/**
 * FG-25 (FG.R19, FG.R20): THE FORGE LOBBIES' HTTP, a browser/server adaptation with no original, beside the lobby
 * endpoint (`lobbyHttp.ts`) and in its shape: JSON in and out, the Origin checked before the body is read
 * (`originGate`: an allowed Origin, or the page's own same-origin GET), one log line per request (the operation, the
 * HTTP status, the address; never a field of the body). The bearer is optional: a request with one is its session's
 * account's (`identify`, `lobbyHttp.ts`'s contract: a bearer naming no live session is 401, never a guest; FG-38: main.ts
 * mounts FG-28's `forgeBearerIdentify`, to which a guest's ticket is a session too); one without is a guest's, keyed by
 * its address -- with the accounts (`ForgeLobbies`' `guests`) FG-28's guest, whose ticket and name the create or the
 * guest route answers (FG-38, OT.R55); without them FG.R21's lobby seat, and no ticket.
 *
 * | method and path | body | answer |
 * |---|---|---|
 * | `POST /lobby/forge/lobby` | `{ name, layout, listed?, password? }` (the page's layout JSON object; FG-45 `listed` a boolean, absent false; FG-48a `password` 1..32 printable ASCII, absent an open lobby) | 201 `{ id, hostTicket, lobby, guest?, door?, token? }` (`guest`: `{ ticket, name }`, a guest host's with the accounts; SA-7i P3 `door` and `token`: placed on a host, its door and the host seat's forge token); 400 a name or a layout refused (FN-1a fix 1: `{ refused: 'layout', words }` when central refused it in words of its own, `arsenalNameRefusal`'s; else no body), or a base this server's disc lacks (`{ refused: 'base', map }`, the stem it could not compose), or an archive not of the disc's (CMV-0: `{ refused: 'archive', map }`, its stem or `?`), 401, 403, 409 the host has one, 413 past the bound, 429 past the address's creates or `{ refused: 'limited' }` its guests, 503 the server's lobbies full or `{ refused: 'full' \| 'names' \| 'address' }` no guest given |
 * | `POST /lobby/forge/lobby/<id>/guest` | none | 200 `{ guest: { ticket, name } }` (FG-38: a joiner's guest), or `{ guest: null }` without the accounts; 401 a stale bearer, 403, 404, 409 a signed-in bearer (its seat is its account's), 429 `{ refused: 'limited' }`, 503 `{ refused: 'full' \| 'names' \| 'address' }` |
 * | `GET /lobby/forge/lobbies` | none | `{ lobbies: ForgeLobbySummary[] }`: FG-45, the listed lobbies only (`listed`, `inMatch` in each) |
 * | `GET /lobby/forge/lobby/<id>` | none | the lobby, listed or not (its link): its summary, `layout` (the JSON object), `missing`, `state` (the pre-match); 404 |
 * | `PATCH /lobby/forge/lobby/<id>` | `{ listed?, password? }`, one or both, nothing else (`listed` a boolean; FG-48a `password` a lobby password or null) | FG-45: 200 the summary; 400 any other body, 401 a stale bearer, 403 not the host (as the DELETE proves it), 404, 413 past `FORGE_VISIBILITY_BODY_BYTES` |
 * | `POST /lobby/forge/lobby/<id>/enter` | `{ password }` exactly, with the seat's bearer | FG-48a: 204 admitted (or an open lobby); 400, 401 no bearer or a stale one, 403 `{ refused: 'password' \| 'elsewhere' \| 'barred' \| 'timeout' }` (FG-48b `barred`: kicked; LATER 1684 `timeout`: in one), 404, 413, 429 past `FORGE_PASSWORD_TRIES_PER_ADDRESS` wrong ones |
 * | `POST /lobby/forge/lobby/<id>/kick` | `{ seat }` exactly (the room's seat id) | FG-48b: 204 the seat's socket closed (`FORGE_LOBBY_KICKED`) and its account barred; 400 the host's own seat or any other body, 401 a stale bearer, 403 not the host (as the PATCH proves it), 404 no lobby or `{ refused: 'seat' }`, 413, 503 a placed lobby's host not reachable (SA-7i's review F3: the bar kept, the kick told at its host's welcome) |
 * | `POST /lobby/forge/lobby/<id>/leave` | none | FG-48c: 200 `{ handedOn }` -- the host's LEAVE: `true` the lobby handed to its successor (`ForgeLobbies.leaveHost`), `false` closed with none to take it; 401 a stale bearer, 403 not the host (as the PATCH proves it), 404, 503 a placed lobby's host not reachable (SA-7i's row review B1: nothing done, try again) |
 * | `POST /lobby/forge/lobby/<id>/token` | `{ watch? }` exactly (a boolean, absent false), with the seat's bearer; the host's `X-Forge-Host: <hostTicket>` too | SA-7i P5: 200 `{ door, token }` -- a placed lobby's forge token for its host's door (`ForgeLobbies.token`: the joiner's, or the host's re-token), signed past central's join gates; 400 any other body, 401 no bearer or a stale one, 403 `{ refused: 'barred' \| 'elsewhere' \| 'password' \| 'not the host' }`, 404, 409 a lobby run here (its hello needs none), 413, 503 `{ refused: 'not yet' }` (its host has not answered the current lock: ask again) |
 * | `DELETE /lobby/forge/lobby/<id>` | none | 204 the lobby closed for everyone (FG-48c: the host's "Close the lobby"); 403 not the host (its bearer's account, or `X-Forge-Host: <hostTicket>`), 404 |
 *
 * FG-45 (FG.R24; a product-track adaptation, no original): a lobby's visibility, `listed`, is off unless its create asks
 * and is its host's to change (the PATCH); the list names the listed lobbies alone, for the modern UI's Custom matches.
 * FG-48a (FG.R24; the same track): a lobby's password, at the create or by the PATCH; the summary says `locked`. A seat
 * enters a locked lobby by `.../enter` with its bearer before its hello; the password is never logged or answered.
 * FG-48b (the same track): the host's kick of a seat by `.../kick`, the account barred from the lobby for its life.
 * FG-48c (the same track): the host's LEAVE by `.../leave` hands the lobby on (or closes it with none to take it); the
 * DELETE stays its close for everyone. After a hand-on the host is the successor's account, proved by its bearer (an
 * account's ticket, or FG-28's guest pass through `forgeBearerIdentify`), and the old host ticket proves nothing.
 *
 * The host ticket is answered to the create alone and never listed: it is how a guest host proves itself (the hello's
 * `forge.ticket`, the DELETE's header). A guest's ticket (FG-38) is answered to its own ask alone, never listed or logged:
 * the page carries it in the hello's own `ticket`. The match server's door (`MatchServer.request`) lets a `/lobby/forge/`
 * body past the services' bound up to `ForgeLobbies.bodyBytes`, and this handler holds that bound itself.
 */

/** The paths. */
export const FORGE_LOBBY_PATH = '/lobby/forge/lobby';
export const FORGE_LOBBIES_PATH = '/lobby/forge/lobbies';
/** The header a guest host's DELETE carries its host ticket in. */
export const FORGE_HOST_HEADER = 'x-forge-host';
/** The creates one client address may ask in `FORGE_CREATE_WINDOW_MS` (each composes a map: a server policy). */
export const FORGE_CREATES_PER_ADDRESS = 4;
export const FORGE_CREATE_WINDOW_MS = 60_000;
/**
 * FG-45: the bound of a visibility change's body (`{ "listed": false }` is 18 bytes), a server policy; FG-48 the bound of
 * the host's other small bodies too (the PATCH's password, the entry's, the kick's seat).
 */
export const FORGE_VISIBILITY_BODY_BYTES = 256;
/**
 * FG-48a: the wrong passwords one client address may try in `FORGE_PASSWORD_WINDOW_MS`, over every lobby; past them each
 * entry is 429 -- a right password too -- until the window has passed the oldest. A server policy, no original.
 */
export const FORGE_PASSWORD_TRIES_PER_ADDRESS = 5;
export const FORGE_PASSWORD_WINDOW_MS = 60_000;

export interface ForgeLobbyHttpOptions {
  /** The page origins allowed (`ALLOWED_ORIGINS`); empty, every request is refused, as the services' are. */
  allowedOrigins: readonly string[];
  log: (entry: Record<string, unknown>) => void;
  trustProxy?: boolean;
  /**
   * The account a bearer names (FG-38: `forgeBearerIdentify`, a guest's ticket a session here); null for none or a stale
   * one. Absent: no accounts (guest hosts only).
   */
  identify?: (req: IncomingMessage) => (LobbyPlayer & { guest?: true }) | null;
  /** The create rate's clock, ms (tests set it). */
  now?: () => number;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * FG-38 (R5 of FG-28's review): a guest not given -- the address's guests past FG-28's limit 429; the server's guests
 * full, no name drawn, or no address to key the limit on 503; a server that takes no guests 403 -- each said in the reply's `refused` (FG-28's word).
 */
const GUEST_STATUS: Record<Exclude<ForgeGuestRefusal, 'lobby'>, number> = { limited: 429, full: 503, names: 503, address: 503, closed: 403 };
const STATUS: Record<ForgeCreateRefusal, number> = {
  name: 400, layout: 400, base: 400, archive: 400, password: 400, size: 413, host: 409, full: 503, draining: 503, timeout: 403,
  'guest:limited': GUEST_STATUS.limited, 'guest:full': GUEST_STATUS.full, 'guest:names': GUEST_STATUS.names, 'guest:address': GUEST_STATUS.address,
  'guest:closed': GUEST_STATUS.closed,
};
/**
 * The guest pass's tail under a lobby's path (`/lobby/forge/lobby/<id>/guest`), named as a segment and joined in code: a
 * quoted path in the server's sources (a slash and a word in single quotes) is read as a route family of its own by the
 * nightly's proxy test (NB-1), and this is no family -- it lives under /lobby/, which the proxy already forwards.
 */
const GUEST_SEGMENT = 'guest';
/** FG-48a: a seat's entry to a locked lobby (`<id>/enter`), a segment as the guest pass's is (NB-1). */
const ENTER_SEGMENT = 'enter';
/** FG-48b: the host's kick of a seat (`<id>/kick`), a segment as the others are (NB-1). */
const KICK_SEGMENT = 'kick';
/** FG-48c: the host's LEAVE, the lobby handed on (`<id>/leave`), a segment as the others are (NB-1). */
const LEAVE_SEGMENT = 'leave';
/** SA-7i P5: a placed lobby's forge token (`<id>/token`), a segment as the others are (NB-1). */
const TOKEN_SEGMENT = 'token';
/** The actions under a lobby's path, by their segment. */
const ACTIONS = new Set([GUEST_SEGMENT, ENTER_SEGMENT, KICK_SEGMENT, LEAVE_SEGMENT, TOKEN_SEGMENT]);
type LobbyAction = 'guest' | 'enter' | 'kick' | 'leave' | 'token';
/** SA-7i P5: a forge token's refusal as the route answers it. */
// SA-7i's last re-check: 'not yet' -- its host has not answered the current lock; the page asks again (503, as SA-21's)
// LATER 1684 F7: 'timeout' -- the account in a timeout (MODERATION-CORE's `playRefused`) joins no lobby (403, as the create's)
const TOKEN_STATUS: Record<ForgeTokenRefusal, number> = { lobby: 404, local: 409, barred: 403, elsewhere: 403, password: 403, 'not the host': 403, 'not yet': 503, timeout: 403 };

/** The handler a `MatchServer`'s `http` list takes: true when the path is its own. */
export function forgeLobbyHandler(lobbies: ForgeLobbies, opts: ForgeLobbyHttpOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const allowed = new Set(opts.allowedOrigins);
  const now = opts.now ?? Date.now;
  const creates = new Map<string, number[]>();
  /** One create of the address counted; false past `FORGE_CREATES_PER_ADDRESS` in the window. */
  const takeCreate = (address: string): boolean => {
    const t = now();
    const recent = (creates.get(address) ?? []).filter((at) => t - at < FORGE_CREATE_WINDOW_MS);
    if (recent.length >= FORGE_CREATES_PER_ADDRESS) { creates.set(address, recent); return false; }
    recent.push(t);
    creates.set(address, recent);
    if (creates.size > 1024) for (const [k, v] of creates) if (v.every((at) => t - at >= FORGE_CREATE_WINDOW_MS)) creates.delete(k);
    return true;
  };
  /** FG-48a: the wrong passwords an address tried in the window (the times), kept as the creates' are. */
  const wrongs = new Map<string, number[]>();
  const recentWrongs = (address: string): number[] => {
    const t = now();
    const recent = (wrongs.get(address) ?? []).filter((at) => t - at < FORGE_PASSWORD_WINDOW_MS);
    if (recent.length) wrongs.set(address, recent); else wrongs.delete(address);
    return recent;
  };
  /**
   * FG-48a's review F1: one try of the address counted before its hash runs, as a pending wrong -- its time, to refund
   * once the answer is anything but a wrong password -- or null past `FORGE_PASSWORD_TRIES_PER_ADDRESS` in the window.
   * The check and the count are one synchronous step, so however many entries are in flight at most that many hashes
   * (each some 16 MiB of scrypt on libuv's pool) run for an address in a window.
   */
  const takeTry = (address: string): number | null => {
    const recent = recentWrongs(address);
    if (recent.length >= FORGE_PASSWORD_TRIES_PER_ADDRESS) return null;
    const t = now();
    wrongs.set(address, [...recent, t]);
    if (wrongs.size > 1024) for (const [k, v] of wrongs) if (v.every((at) => t - at >= FORGE_PASSWORD_WINDOW_MS)) wrongs.delete(k);
    return t;
  };
  /** A try taken by `takeTry` given back (it was no wrong password); one already past the window is gone on its own. */
  const refundTry = (address: string, at: number): void => {
    const list = wrongs.get(address);
    const i = list ? list.lastIndexOf(at) : -1;
    if (!list || i < 0) return;
    list.splice(i, 1);
    if (!list.length) wrongs.delete(address);
  };
  return (req, res) => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    const tail = path.startsWith(`${FORGE_LOBBY_PATH}/`) ? path.slice(FORGE_LOBBY_PATH.length + 1) : null;
    // `<id>/<action>` (FG-38 `guest`, a joiner's guest; FG-48a `enter`; FG-48b `kick`; FG-48c `leave`); else `<id>`, the lobby.
    const slash = tail === null ? -1 : tail.lastIndexOf('/');
    const actionSegment = tail !== null && slash >= 0 ? tail.slice(slash + 1) : null;
    const action: LobbyAction | null = actionSegment !== null && ACTIONS.has(actionSegment) ? actionSegment as LobbyAction : null;
    const lobbyId = tail !== null && action !== null ? tail.slice(0, slash) : tail;
    const guestAsk = action === 'guest';
    if (path !== FORGE_LOBBY_PATH && path !== FORGE_LOBBIES_PATH && lobbyId === null) return false;
    const method = req.method ?? '';
    // R2 (FG-28's review): the guests' limit is keyed on this address -- proxy-aware under `trustProxy`, as the creates'.
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, opts.trustProxy ?? false);
    const op = path === FORGE_LOBBIES_PATH ? 'list' : lobbyId === null ? 'create' : action !== null ? action : method === 'DELETE' ? 'close' : method === 'PATCH' ? 'visibility' : 'get';
    const line = (http: number): void => { opts.log({ level: 'info', msg: 'forge', op, http, address }); };
    const cors = originGate(req, allowed);
    if (cors === null) {
      req.resume();
      res.writeHead(403, { 'cache-control': 'no-store' });
      res.end();
      line(403);
      return true;
    }
    const reply = (http: number, body: unknown = null): void => {
      res.writeHead(http, body === null ? cors : { ...cors, 'content-type': 'application/json' });
      res.end(body === null ? undefined : JSON.stringify(body));
      line(http);
    };
    if (method === 'OPTIONS') {
      res.writeHead(204, {
        ...cors, 'access-control-allow-methods': 'GET, POST, PATCH, DELETE', 'access-control-allow-headers': `content-type, authorization, ${FORGE_HOST_HEADER}`,
        'access-control-max-age': '600',
      });
      res.end();
      return true;
    }
    // The account the bearer names; a bearer that names none is 401 (never a guest), a throw 500.
    const who = (): { ok: true; player: LobbyPlayer | null } | { ok: false; status: number } => {
      if (!/^Bearer\s+\S+$/i.test(req.headers.authorization ?? '')) return { ok: true, player: null };
      try {
        const player = opts.identify?.(req) ?? null;
        return player ? { ok: true, player } : { ok: false, status: 401 };
      } catch (e) {
        opts.log({ level: 'error', msg: 'forge', op, error: e instanceof Error ? e.name : 'unknown' });
        return { ok: false, status: 500 };
      }
    };
    /** The DELETE's and the PATCH's proof of the host: its bearer's account, or the host ticket in `X-Forge-Host`. */
    const provedHost = (id: string, player: LobbyPlayer | null): boolean => {
      const ticket = req.headers[FORGE_HOST_HEADER];
      return lobbies.isHost(id, { ...(player ? { accountId: player.accountId } : {}), ...(typeof ticket === 'string' ? { hostTicket: ticket } : {}) });
    };
    /**
     * A small JSON object body (`FORGE_VISIBILITY_BODY_BYTES`): handed to `then`, or answered 413 past the bound and 400
     * when it is no object; a throw in `then` is 500 and logged by its class (never a field of the body).
     */
    const smallBody = (then: (body: Record<string, unknown>) => Promise<void> | void): void => {
      if (Number(req.headers['content-length'] ?? 0) > FORGE_VISIBILITY_BODY_BYTES) { req.resume(); reply(413); return; }
      void readBounded(req, FORGE_VISIBILITY_BODY_BYTES).then(async (raw) => {
        if (raw === null) { reply(413); return; }
        let body: unknown;
        try { body = JSON.parse(raw); } catch { reply(400); return; }
        if (typeof body !== 'object' || body === null || Array.isArray(body)) { reply(400); return; }
        await then(body as Record<string, unknown>);
      }).catch((e: unknown) => {
        if (!res.headersSent) reply(500);
        opts.log({ level: 'error', msg: 'forge', op, error: e instanceof Error ? e.name : 'unknown' });
      });
    };
    /**
     * FG-45: `PATCH /lobby/forge/lobby/<id>` `{ listed }` -- the host's change of its lobby's visibility. FG-48a: and/or
     * `{ password }` (a lobby password, or null to clear it); no other key, at least one of the two. The FG-48 batch
     * review's F5: the host proved again once the body is read, before anything changes -- a request proved on its
     * headers before a hand-on (FG-48c) and finished after it is refused 403, as one sent after it would be.
     */
    const visibility = (id: string): void => {
      if (!lobbies.get(id)) { req.resume(); reply(404); return; }
      const w = who();
      if (!w.ok) { req.resume(); reply(w.status); return; }
      if (!provedHost(id, w.player)) { req.resume(); reply(403); return; }
      smallBody(async (body) => {
        if (!provedHost(id, w.player)) { reply(lobbies.get(id) ? 403 : 404); return; }   // F5: a hand-on while the body was read
        const keys = Object.keys(body);
        const { listed, password } = body;
        if (keys.length === 0 || keys.some((k) => k !== 'listed' && k !== 'password')) { reply(400); return; }
        if ('listed' in body && typeof listed !== 'boolean') { reply(400); return; }
        if ('password' in body && password !== null && !isForgePassword(password)) { reply(400); return; }
        if ('password' in body && !(await lobbies.setPassword(id, password as string | null))) { reply(404); return; }
        const summary = typeof listed === 'boolean' ? lobbies.setListed(id, listed) : lobbies.summaryOf(id);
        if (!summary) { reply(404); return; }                      // closed while the body was read
        reply(200, summary);
      });
    };
    /**
     * FG-48a: `POST /lobby/forge/lobby/<id>/enter` `{ password }` -- the seat's bearer (an account's ticket, or FG-28's
     * guest pass through `forgeBearerIdentify`) admitted to a locked lobby for its life. A request with no bearer is 401:
     * a ticketless seat (FG.R21) has no account to admit. Wrong passwords are counted per address and, past
     * `FORGE_PASSWORD_TRIES_PER_ADDRESS` in the window, every entry of the address is 429. Review F1: each try is
     * counted before its hash (`takeTry`) and given back when it was no wrong password (`refundTry`), so entries in
     * flight together cannot pass the count between them.
     */
    const enter = (id: string): void => {
      if (method !== 'POST') { req.resume(); reply(405); return; }
      if (!lobbies.get(id)) { req.resume(); reply(404); return; }
      const w = who();
      if (!w.ok) { req.resume(); reply(w.status); return; }
      if (!w.player) { req.resume(); reply(401); return; }
      if (recentWrongs(address).length >= FORGE_PASSWORD_TRIES_PER_ADDRESS) { req.resume(); reply(429); return; }
      const accountId = w.player.accountId;
      smallBody(async (body) => {
        const keys = Object.keys(body);
        const password = body['password'];
        if (keys.length !== 1 || keys[0] !== 'password' || typeof password !== 'string') { reply(400); return; }
        // Review F1: the try counted before the hash, refunded unless it was a wrong password (a throw refunds it too).
        const tried = takeTry(address);
        if (tried === null) { reply(429); return; }
        let answer: ForgeEnterAnswer | null = null;
        try {
          answer = await lobbies.enter(id, accountId, password);
        } finally {
          if (answer !== 'wrong') refundTry(address, tried);
        }
        if (answer === 'ok') { reply(204); return; }
        if (answer === 'lobby') { reply(404); return; }
        reply(403, { refused: answer === 'wrong' ? 'password' : answer });
      });
    };
    /**
     * FG-48b: `POST /lobby/forge/lobby/<id>/kick` `{ seat }` exactly (the room's seat id, a whole number) -- the host's
     * kick, proved as the PATCH proves it (its bearer's account, or its host ticket). 204 kicked; 400 the host's own seat
     * or any other body; 404 no such lobby, or `{ refused: 'seat' }` no such seat in it. The seat is never logged. The
     * batch review's F5: the host proved again once the body is read, as the PATCH's is.
     */
    const kick = (id: string): void => {
      if (method !== 'POST') { req.resume(); reply(405); return; }
      if (!lobbies.get(id)) { req.resume(); reply(404); return; }
      const w = who();
      if (!w.ok) { req.resume(); reply(w.status); return; }
      if (!provedHost(id, w.player)) { req.resume(); reply(403); return; }
      const accountId = w.player?.accountId;
      smallBody(async (body) => {
        if (!provedHost(id, w.player)) { reply(lobbies.get(id) ? 403 : 404); return; }   // F5: a hand-on while the body was read
        const keys = Object.keys(body);
        const seat = body['seat'];
        if (keys.length !== 1 || keys[0] !== 'seat' || typeof seat !== 'number' || !Number.isSafeInteger(seat) || seat < 0) { reply(400); return; }
        // the last review F2: a placed lobby's kick is its host's to judge, answered from its judgment
        const answer = await lobbies.kick(id, seat, accountId !== undefined ? { accountId } : {});
        if (answer === 'ok') reply(204);
        else if (answer === 'self') reply(400);
        else if (answer === 'seat') reply(404, { refused: 'seat' });
        else if (answer === 'unsent') reply(503);                  // its host not told, or no answer: nothing done, try again
        else reply(404);                                           // closed while the body was read
      });
    };
    /**
     * FG-48c: `POST /lobby/forge/lobby/<id>/leave` (no body) -- the host's LEAVE, proved as the PATCH proves it (its
     * bearer's account -- the creator's or a successor's -- or its host ticket, until a hand-on). 200 `{ handedOn }`:
     * handed to the successor, or closed with none to take it. SA-7i P5: a placed lobby's answer awaits its host's.
     */
    const leave = (id: string): void => {
      if (method !== 'POST') { reply(405); return; }
      if (!lobbies.get(id)) { reply(404); return; }
      const w = who();
      if (!w.ok) { reply(w.status); return; }
      if (!provedHost(id, w.player)) { reply(403); return; }
      void Promise.resolve(lobbies.leaveHost(id)).then((answer) => {
        if (answer === 'lobby') { reply(404); return; }
        if (answer === 'unsent') { reply(503); return; }           // SA-7i's row review B1: its host not told; nothing done, try again
        if (answer === 'not the host') { reply(403); return; }     // the row's N3: its socket had gone first; handed on already
        reply(200, { handedOn: answer === 'handed' });
      }).catch((e: unknown) => {
        if (!res.headersSent) reply(500);
        opts.log({ level: 'error', msg: 'forge', op, error: e instanceof Error ? e.name : 'unknown' });
      });
    };
    /**
     * SA-7i P5: `POST /lobby/forge/lobby/<id>/token` `{ watch? }` -- a placed lobby's forge token for its host's door, for
     * the seat's bearer (an account's ticket, or FG-28's guest pass through `forgeBearerIdentify`); the host's re-token
     * proves its host ticket in `X-Forge-Host`. A request with no bearer is 401: every seat on a host is an account's.
     */
    const token = (id: string): void => {
      if (method !== 'POST') { req.resume(); reply(405); return; }
      if (!lobbies.get(id)) { req.resume(); reply(404); return; }
      const w = who();
      if (!w.ok) { req.resume(); reply(w.status); return; }
      if (!w.player) { req.resume(); reply(401); return; }
      const player = w.player;
      const ticket = req.headers[FORGE_HOST_HEADER];
      smallBody((body) => {
        const keys = Object.keys(body);
        const watch = body['watch'];
        if (keys.some((k) => k !== 'watch') || (watch !== undefined && typeof watch !== 'boolean')) { reply(400); return; }
        const out = lobbies.token(id, { accountId: player.accountId, name: player.name }, { watch: watch === true, ...(typeof ticket === 'string' ? { hostTicket: ticket } : {}) });
        if ('refused' in out) { reply(TOKEN_STATUS[out.refused], out.refused === 'lobby' || out.refused === 'local' ? null : { refused: out.refused }); return; }
        reply(200, out);
      });
    };

    if (path === FORGE_LOBBIES_PATH) {
      req.resume();
      if (method !== 'GET') { reply(405); return true; }
      reply(200, { lobbies: lobbies.list() });
      return true;
    }
    if (lobbyId !== null) {
      // FG-45: a PATCH's body is read (`visibility`); FG-48a an entry's (`enter`), FG-48b a kick's; no other request here has one.
      const bodied = action === 'enter' || action === 'kick' || action === 'token' || (action === null && method === 'PATCH');
      if (!bodied) req.resume();
      if (!ID.test(lobbyId)) { req.resume(); reply(404); return true; }
      if (action === 'enter') { enter(lobbyId); return true; }
      if (action === 'kick') { kick(lobbyId); return true; }
      if (action === 'leave') { leave(lobbyId); return true; }      // FG-48c: no body (resumed above)
      if (action === 'token') { token(lobbyId); return true; }      // SA-7i P5
      if (guestAsk) {
        // FG-38: a joiner's guest -- none for a signed-in bearer (its seat is its account's), none for a stale one (401).
        if (method !== 'POST') { reply(405); return true; }
        const w = who();
        if (!w.ok) { reply(w.status); return true; }
        if (w.player) { reply(409); return true; }
        const given = lobbies.guest(lobbyId, address);
        if (given === null) { reply(200, { guest: null }); return true; }
        if ('refused' in given) {
          if (given.refused === 'lobby') reply(404);
          else reply(GUEST_STATUS[given.refused], { refused: given.refused });
          return true;
        }
        reply(200, { guest: { ticket: given.ticket, name: given.name } });
        return true;
      }
      if (method === 'GET') {
        const l = lobbies.get(lobbyId);
        if (!l) { reply(404); return true; }
        reply(200, l);
        return true;
      }
      if (method === 'PATCH') { visibility(lobbyId); return true; }
      if (method !== 'DELETE') { reply(405); return true; }
      if (!lobbies.get(lobbyId)) { reply(404); return true; }
      const w = who();
      if (!w.ok) { reply(w.status); return true; }
      if (!provedHost(lobbyId, w.player)) { reply(403); return true; }
      lobbies.close(lobbyId, 'host');
      reply(204);
      return true;
    }

    // POST /lobby/forge/lobby
    if (method !== 'POST') { req.resume(); reply(405); return true; }
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) { req.resume(); reply(415); return true; }
    if (Number(req.headers['content-length'] ?? 0) > lobbies.bodyBytes) { req.resume(); reply(413); return true; }
    const w = who();
    if (!w.ok) { req.resume(); reply(w.status); return true; }
    // The checkpoint 3 review's M1 (OT.R26): a guest's pass (FG-28, `forgeBearerIdentify`'s `guest`) seats its holder in
    // the lobby that issued it and is no host's credential; taken as a host it would key the lobby on the guest's
    // account, past the one lobby an address (`forgeLobby.ts`). The page never sends one as a bearer.
    if (w.player && (w.player as { guest?: true }).guest) { req.resume(); reply(409); return true; }
    const host: ForgeHost = w.player ? { kind: 'account', accountId: w.player.accountId, name: w.player.name } : { kind: 'guest', address };
    void readBounded(req, lobbies.bodyBytes).then(async (raw) => {
      if (raw === null) { reply(413); return; }
      let body: unknown;
      try { body = JSON.parse(raw); } catch { reply(400); return; }
      if (typeof body !== 'object' || body === null || Array.isArray(body)) { reply(400); return; }
      const { name, layout, listed, password } = body as Record<string, unknown>;
      if (typeof layout !== 'object' || layout === null || Array.isArray(layout)) { reply(400); return; }
      // FG-45: `listed`, absent (false) or a boolean; any other type refused before the create counts.
      if (listed !== undefined && typeof listed !== 'boolean') { reply(400); return; }
      // FG-48a: `password`, absent (an open lobby) or a lobby password; anything else refused before the create counts.
      if ('password' in body && !isForgePassword(password)) { reply(400); return; }
      // Every create asked of the address counts, refused or made (a layout's composition is the cost bounded).
      if (!takeCreate(address)) { reply(429); return; }
      if (lobbies.hosts(host)) { reply(409); return; }
      const out = await lobbies.create(host, name, JSON.stringify(layout), listed === true, typeof password === 'string' ? password : undefined);
      if ('refused' in out) {
        // FG-38 (R5): a guest refused is said in the reply (`refused`, FG-28's word); a base the disc lacks names its map
        // (the owner's refusal of 2026-10-15); CMV-0: an archive not of the disc's names it (`'?'` for one not of a stem's
        // shape, `layoutArchiveRefusal`); the lobby's other refusals have no body.
        // FN-1a, fix round 1 (product track; a service's reply, an adaptation with no original): a `layout` refusal with
        // central's own words (`forgeLobby.ts` `arsenalNameRefusal`: its sentence naming a valve `parseLayout` has already
        // held to its pattern, or an item id) answers them, so the player reads why -- nothing else of the layout is
        // echoed, and no other field is added; a `layout` refusal without words answers no body, as before. A page from
        // before this reads no `layout` body and says its 400 words, as it did.
        const guest = out.refused.startsWith('guest:') ? out.refused.slice('guest:'.length) : null;
        reply(STATUS[out.refused], guest !== null ? { refused: guest }
          : out.refused === 'archive' ? { refused: 'archive', map: out.map ?? '?' }
            : out.refused === 'base' && out.map ? { refused: 'base', map: out.map }
              : out.refused === 'layout' && typeof out.words === 'string' ? { refused: 'layout', words: out.words }
                : out.refused === 'timeout' ? { refused: 'timeout' } : null);   // LATER 1684 F7
        return;
      }
      // SA-7i P3: a lobby placed on a host answers its door and the host seat's forge token too
      reply(201, { id: out.lobby.id, hostTicket: out.hostTicket, lobby: out.lobby, ...(out.guest ? { guest: out.guest } : {}), ...(out.door && out.token ? { door: out.door, token: out.token } : {}) });
    }).catch((e: unknown) => {
      if (!res.headersSent) reply(500);
      opts.log({ level: 'error', msg: 'forge', op, error: e instanceof Error ? e.name : 'unknown' });
    });
    return true;
  };
}

/** The body as text, or null past `max` bytes (read to its end either way, so the answer can go). */
function readBounded(req: IncomingMessage, max: number): Promise<string | null> {
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size <= max) chunks.push(c); });
    req.on('end', () => ok(size > max ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });
}
