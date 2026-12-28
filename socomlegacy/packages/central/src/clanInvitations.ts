import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseJson, readBody } from './accountHttp';
import type { LobbyPlayer } from './lobby';
import { clientAddress } from '../../match/src/server';
import type { ServiceStore } from './serviceStore';

/**
 * SVC-09a, then SVC-09: the SOCOM II ONLINE menu's INVITATIONS row, answered (web research 156 §2, 262 §4). The menu's
 * ONSTART `init_screen` runs `CheckMyInvites` (`FUN_0027a3c0` D:L124390-124397 -> `FUN_002e8650` D:L187564-187581),
 * which sends CheckMyClanInvitations -- Lobby 0x64 by SVC-02's map (research 97 §2) -- with +0x28 zeroed and a page size
 * of 999 at +0x2c; the client reads each 0x65 reply in `FUN_002e86c0` (D:L187584-187610), and its row asks
 * `HasClanInvitations` (the received count, not 0).
 *
 * The answer is our Horizon's (`desktop@be557831` `server/horizon-server/Server.Medius/Medius/MLS.cs:1521-1568`): the
 * caller's undecided invitations (`:1537`), paged as `:1538-1539` page them, one 0x65 reply each with MediusSuccess, the
 * clan, the invitation, the message and the leader's id and name (`:1540-1550`), the last ending the list (`:1563`);
 * **none, one reply with MediusNoResult and EndOfList, every other field zero** (`:1553-1560`), which the client takes
 * as a failure (`FUN_002f42d0`: status == 0) and so rebuilds MY_CLAN_INVITES as `[" ", "No Invitations", " "]` with
 * the count 0: the row reads "NO INVITATIONS" and is disabled. SVC-09a answered every account's none while no clan could
 * exist; SVC-09's invitations (`clans.ts`'s `invite`) make the list real. Which invitations the original's server
 * listed -- the undecided only, as Horizon, or the decided too, as the client's rows can draw -- is
 * `INVITATION_LISTS_UNDECIDED_PLACEHOLDER` (`clans.ts`; research 262 §4).
 *
 * The caller is the session's account (Horizon refuses the request without a logged-in session, `:1523-1529`): the
 * login ticket as the bearer (`bearerIdentify`, mounted by `createServices`), never a field of the body; a request with
 * no ticket, or a ticket that names no session, is 401 before the body is read, as the other clan paths
 * (`clans.ts`'s `clanHandler`). (SVC-09 had kept SVC-09a's none for a request with no ticket at all, a port seam while
 * the page sent none; since ONL-28's `connectClanInvitations` the page asks only with the ticket, and INVITE-TICKETLESS,
 * 2026-10-15, retired the seam -- research 273 §9, 262 §4.5.) The transport
 * is ours, as SVC-05's texts endpoint is: `POST /clan/invitations` with `{ start, pageSize }`, JSON in and out, the
 * Origin checked before the body is read. A browser adaptation of the console's Medius request; the replies' fields are
 * the original's. This module never logs but its one line per request.
 */

export const CLAN_INVITATIONS_PATHS = ['/clan/invitations'] as const;

/** The statuses the reply carries, as `MediusCallbackStatus` numbers them (`RT.Common/Types.cs:136-137`). */
export const MEDIUS_CLAN_STATUS = { Success: 0, NoResult: 1 } as const;

/**
 * INVITATIONS_RECEIVED_LIVE_PLACEHOLDER: which invitations of one clan the received list holds. Horizon takes each clan's
 * first invitation to the account and then keeps it only if undecided (`DbController.cs:1796` ->
 * `MLS.cs:1537`), so after a declined invitation a second one from the same clan is never listed; ours lists every
 * undecided invitation -- the store keeps one per clan and account, so at most one per clan, the live one. The client
 * draws whatever rows it is sent (`FUN_002e86c0`), so it shows neither rule; a departure from Horizon where Horizon
 * hides a live invitation. [placeholder]
 */
export const INVITATIONS_RECEIVED_LIVE_PLACEHOLDER = 'every undecided invitation, at most one a clan (the live one)' as const;

/** The client's request (`FUN_002e8650`): Start at +0x28, PageSize at +0x2c (`MediusCheckMyClanInvitationsRequest`). */
export interface ClanInvitationsQuery { start: number; pageSize: number }

/** One Lobby 0x65 reply (`MediusCheckMyClanInvitationsResponse`), the fields `FUN_002e86c0` and `FUN_002e9240` read. */
export interface ClanInvitationReply {
  status: number;
  clanInvitationId: number;
  clanId: number;
  responseStatus: number;
  message: string;
  leaderAccountId: number;
  leaderAccountName: string;
  endOfList: boolean;
}

/**
 * Horizon's page of a list (`MLS.cs:1538-1539`, `:1749-1750`): `Skip((Start - 1) * PageSize).Take(PageSize)`, where a
 * negative skip skips none (LINQ's) -- so the console's start 0 lists from the first -- and a size of 0 or less takes none.
 */
export function invitationPage<T>(items: readonly T[], start: number, pageSize: number): T[] {
  const skip = Math.max(0, (start - 1) * pageSize);
  return pageSize > 0 ? items.slice(skip, skip + pageSize) : [];
}

const NONE: ClanInvitationReply = {
  status: MEDIUS_CLAN_STATUS.NoResult, clanInvitationId: 0, clanId: 0, responseStatus: 0, message: '', leaderAccountId: 0,
  leaderAccountName: '', endOfList: true,
};

/**
 * The replies for one request of the account: its undecided invitations of standing clans
 * (`INVITATIONS_RECEIVED_LIVE_PLACEHOLDER`), in the store's order (a
 * disbanded clan's were revoked with it, `DbController.cs:1584-1585`), paged; none, the NoResult reply that ends the
 * list (`MLS.cs:1553-1560`).
 */
export function myClanInvitations(store: ServiceStore, accountId: number, q: ClanInvitationsQuery): ClanInvitationReply[] {
  const undecided = store.clanInvitationsTo(accountId).filter((r) => r.invitation.status === 0 && store.clan(r.clanId)?.disbanded === false);
  const replies = invitationPage(undecided, q.start, q.pageSize).map(({ clanId, invitation }): ClanInvitationReply => {
    const leaderAccountId = store.clan(clanId)!.leaderId;
    return {
      status: MEDIUS_CLAN_STATUS.Success, clanInvitationId: invitation.id, clanId, responseStatus: invitation.status, message: invitation.message,
      leaderAccountId, leaderAccountName: store.account(leaderAccountId)?.name ?? '', endOfList: false,
    };
  });
  if (replies.length === 0) return [{ ...NONE }];
  replies[replies.length - 1]!.endOfList = true;
  return replies;
}

export interface ClanInvitationsHttpOptions {
  /** The service store the invitations live in (SVC-04's). */
  store: ServiceStore;
  /** The caller from its server-side session (`bearerIdentify`; the lobby's contract, `lobbyHttp.ts`): null 401 (no ticket, or one of no session), a throw 500. */
  identify: (req: IncomingMessage) => LobbyPlayer | null;
  /** The page origins allowed to call the endpoint, as `textsHandler`'s. */
  allowedOrigins: readonly string[];
  log: (entry: Record<string, unknown>) => void;
  trustProxy?: boolean;
}

/** The endpoint's handler: true when the request was `/clan/invitations` (answered here), false to let the caller answer it. */
export function clanInvitationsHandler(opts: ClanInvitationsHttpOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const allowed = new Set(opts.allowedOrigins);
  return (req, res) => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (!(CLAN_INVITATIONS_PATHS as readonly string[]).includes(path)) return false;
    const op = 'invitations';
    const origin = req.headers.origin;
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, opts.trustProxy ?? false);
    const line = (http: number): void => { opts.log({ level: 'info', msg: 'clan', op, http, address }); };
    if (typeof origin !== 'string' || !allowed.has(origin)) {
      res.writeHead(403, { 'cache-control': 'no-store' });
      res.end();
      req.resume();
      line(403);
      return true;
    }
    const cors = { 'access-control-allow-origin': origin, vary: 'Origin', 'cache-control': 'no-store' };
    const answer = (http: number, body: unknown = null): void => {
      res.writeHead(http, body === null ? cors : { ...cors, 'content-type': 'application/json' });
      res.end(body === null ? undefined : JSON.stringify(body));
      line(http);
    };
    const failed = (e: unknown): void => {
      if (!res.headersSent) answer(500);
      opts.log({ level: 'error', msg: 'clan', op, error: e instanceof Error ? e.name : 'unknown' });
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...cors, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type, authorization', 'access-control-max-age': '600',
      });
      res.end();
      return true;
    }
    if (req.method !== 'POST') { req.resume(); answer(405); return true; }
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) { req.resume(); answer(415); return true; }
    // The session's caller (MLS.cs:1523-1529): no ticket, or one of no session, 401 -- as clans.ts's clanHandler.
    let caller: LobbyPlayer | null;
    try {
      caller = opts.identify(req);
    } catch (e: unknown) {
      req.resume();
      failed(e);
      return true;
    }
    if (!caller) { req.resume(); answer(401); return true; }
    const who = caller;
    void readBody(req).then((raw) => {
      const body = raw === null ? null : parseJson(raw);
      if (!body) { answer(400); return; }
      const start = body['start'], pageSize = body['pageSize'];
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(pageSize)) { answer(400); return; }
      const q = { start: start as number, pageSize: pageSize as number };
      answer(200, { replies: myClanInvitations(opts.store, who.accountId, q) });
    }).catch(failed);
    return true;
  };
}
