import type { IncomingMessage, ServerResponse } from 'node:http';
import { PAGE_SIZE_MAX_READING, type LobbyPlayer, type RoomService } from './lobby';
import { parseJson, readBody } from './accountHttp';
import { LOADOUT_PATH } from './loadoutHttp';
import { clientAddress } from '../../match/src/server';
import { decodeAccountStats, STATS_OLDER_VERSIONS } from './stats/accountStatsCodec';
import { playerInfoLines } from './statsRecord';
import type { PlayerInfoService } from './playerInfo';
import type { AccountStatsRecord } from '../../match/src/stats/accountStats';
import type { AccountRecord, ClanRecord, LoadoutRecord } from './serviceStore';

/**
 * The modern UI's two read routes (`docs/plans/2026-10-09-modern-ui-parallel.md`: MU-3 the lobby browser, MU-4 the
 * profile; MU.R6). **Browser adaptations (MU.R6), not the original's wire**: the console never asked either question
 * of a server -- its room and game lists carry counts and names only, and its profile is read off its own card -- so
 * these are written BESIDE `/lobby/*`, `/account/*` and `/lobby/loadout`, change none of them, and add nothing to the
 * match server's socket. The online seat reviews them before anything lands on main.
 *
 * Both are `POST` with an empty body or an empty JSON object (`content-type: application/json`, as `/lobby/channel-list`
 * is asked), signed in only (the same `identify` contract as `lobbyHttp.ts`, the bearer `bearerIdentify` reads; a
 * request with none is 401 and no body), JSON, `cache-control: no-store`, with `accountHttp.ts`'s and `lobbyHttp.ts`'s
 * Origin check (an Origin not in `allowedOrigins`, or none, is 403 before anything is read; the allowed one is echoed
 * with `Vary: Origin`, never with credentials and never `*`). Another method is 405 (`GET` among them); another content
 * type 415; a body that is not empty or `{}` -- or past `readBody`'s bound -- 400. Why `POST` for a read (the controller's
 * ruling of the MU-3 review, 2026-10-09): a browser sends `Origin` on a same-origin request only when it is not a `GET`
 * or `HEAD` (the Fetch standard), so the page's own same-origin `GET` came without one and the Origin check refused it.
 * The request rate and the declared body's bound are the match server's door's (`limits.ts`, for every path), and the
 * answer's size is bounded below.
 *
 * | method and path | answer |
 * |---|---|
 * | `POST /modern/lobby-members` `{}` | `{ rooms: [{ mediusWorldId, name, private?: true, players: [{ name }], count? }], games: [{ mediusWorldId, name, room, variant?: 'day' | 'night', private?: true, players: [{ name, side?: 'seal' | 'terrorist', spectator?: true }] }] }` |
 * | `POST /modern/account` `{}` | `{ displayName, mpName, serviceRecord: { clan: { name } \| null, friends, ignored, ladderPosted, stats: { posted, unreadable?: true, rows: [{ label, value }] } }, loadouts: { route, missions } }` |
 *
 * LUI-11 (the launcher submenus plan; a labelled adaptation): a room's `count` and a seat's `side` and `spectator` are
 * additive -- the route carries no version and none moves: no field is renamed or removed, each new one is absent when
 * it says nothing, and a reader that takes `name` alone reads what it read before. `count` is a password room's list
 * withheld from a caller outside it (how many, never who).
 *
 * **MU-H3's default** (what the lobby browser may show of other players: the name and the room, as the original's
 * lobby list shows): a player is `{ name }` and nothing else -- no account id, no address, no rank or stats, no clan; a
 * room or a game's `mediusWorldId` and a game's `room` are world ids the lobby list already sends (`channel-list`,
 * `game-list`). The members are the room service's own (`RoomService.lobbyView`: a room's seats, and the games the
 * list shows -- staging or active -- with their seats); no second model, no copy.
 *
 * **The account route** answers the bearer's own account and no other (the account is `identify`'s, never a query or a
 * body field). It carries the display name and the MP name -- the server holds one name per account, which is both --
 * and a summary of the service record from the store: the clan's name (a clan the account belongs to), the friend and
 * ignore counts, and `ladderPosted`: whether the account is on the ladder's board -- its one-way `ratedOnce`, set by the
 * first result that rated it above 0 (SVC-23a, OT.R33 call 5 (b), research 264 §3.2; not `AccountRecord.ladder`, which
 * no production path writes). `stats` is the account's stats record DECODED by the one codec
 * (`stats/accountStatsCodec.ts`, SVC-12e, research 261 §11) into PLAYER INFO's own rows (`statsRecord.ts`'s
 * `playerInfoLines`: `FUN_002f0020`, research 155), label and value as
 * the original formats them, in its order (the clan line, list 1, DESCRIPTION, list 2); the spacer cells, the medal
 * (an image, and its ladder total is not stored) and the ONLINE / NOT CURRENTLY LOGGED IN row (presence, not the
 * record) are left out. The 256 zero bytes of a new account show the DEFAULT record's rows (the original shows them:
 * rating 1000, zeros); an older version the original upgrades, and the codec does not, shows the same rows and adds
 * `unreadable: true` (the page's labelled note). The presence
 * row (ONLINE / NOT CURRENTLY LOGGED IN) is dropped: it is not the record's. The record's counters and rating are written
 * by the match server's results queue (`stats/results.ts`, SVC-07, research 264 §2: the rating at each counted round's
 * end, the fold at the match's end; never by a page's post) and only read here. `posted` is whether a counted result has
 * been applied to the account (its `lastResult`), not the record's bytes: OPT-15's PLAYER DESCRIPTION save writes an
 * `'E'` record for a never-played account (`ownerFields.ts`), which answers `posted: false` with its rows. The raw
 * blob and the ladder's ints are NOT exposed, nor another account's; never the password hash, a token or an e-mail
 * (the store holds none). The loadouts are `GET /lobby/loadout`'s (SVC-24): the route is named and
 * the mission count given, not repeated.
 */
export const MODERN_MEMBERS_PATH = '/modern/lobby-members';
export const MODERN_ACCOUNT_PATH = '/modern/account';
export const MODERN_PATHS = [MODERN_MEMBERS_PATH, MODERN_ACCOUNT_PATH] as const;

export interface ModernHttpOptions {
  /** The page origins allowed, as `accountHttp.ts`'s and `lobbyHttp.ts`'s. */
  allowedOrigins: readonly string[];
  log: (entry: Record<string, unknown>) => void;
  trustProxy?: boolean;
  /** The account a request is made for (`bearerIdentify`); null: 401; a throw: 500 (the contract of `lobbyHttp.ts`). */
  identify: (req: IncomingMessage) => LobbyPlayer | null;
  /**
   * SVC-15a (research 268 §1.6): PLAYER INFO's lookup, whose served record the account route's rows read -- LADDER
   * POSITION the ladder's live one (0 off the board) and the minutes the session's; absent, the record as stored.
   */
  playerInfo?: Pick<PlayerInfoService, 'served'>;
}

/** What the routes read of the service store: the account's own record, its clan, its loadouts. */
export interface ModernStore {
  account(id: number): AccountRecord | null;
  clan(id: number): ClanRecord | null;
  loadouts(id: number): LoadoutRecord[];
  accountStats(id: number): Uint8Array;
}

/**
 * The members answer: rooms and live games with the names of who is in them, bounded as the lists' pages are. MU-H3's
 * open owner call: the global who-is-where list goes beyond the original's lobby, which shows a room's list only after
 * joining; it stands on the owner's words ("show all briefing rooms / lobbies and the players in them"). A password
 * ROOM's players go only to a caller in it (the rest get `players: []`, `private: true` and, LUI-11, its `count`). A private GAME -- its own
 * password, or an open game in a password room -- shows its seats to every signed-in caller, still marked
 * `private: true` (LATER 1809, a browser adaptation; the owner, 2026-11-29T22:16Z: "the logged in lobby should show
 * those players yes"), as the public live view shows them (LATER 1796). No password, invite or id goes with them.
 */
function members(lobby: RoomService, who: LobbyPlayer): unknown {
  const view = lobby.lobbyView();
  const inRoom = lobby.roomOf(who.accountId);
  return {
    rooms: view.rooms.map((r) => {
      const shown = !r.locked || inRoom === r.mediusWorldId;
      // LUI-11: a withheld list says how many, never who (`count`); a list shown is its own count.
      return { mediusWorldId: r.mediusWorldId, name: r.name, ...(r.locked ? { private: true } : {}), players: shown ? r.players.map((p) => ({ name: p.name })) : [], ...(shown ? {} : { count: r.players.length }) };
    }),
    // The game list's own page bound (PAGE_SIZE_MAX_READING): no more games than a client could ask for in one page.
    games: view.games.slice(0, PAGE_SIZE_MAX_READING).map((g) => {
      // Every game's seats, a private one's too (LATER 1809); `private: true` still marks its own password or its room's.
      const variant = lobby.gameVariant(g.mediusWorldId);   // LATER 1799 (b): the room's variant, for the list's map name; absent when plain
      // LUI-11: each seat's side and watcher flag (`lobbyView`), each sent only when it says something -- a seat with
      // neither is `{ name }` as before, so an older reader that takes the name alone reads the same list.
      return {
        mediusWorldId: g.mediusWorldId, name: g.name, room: g.room, ...(variant ? { variant } : {}), ...(g.locked || g.roomLocked ? { private: true } : {}),
        players: g.seats.map((m) => ({ name: m.name, ...(m.side ? { side: m.side } : {}), ...(m.spectator ? { spectator: true } : {}) })),
      };
    }),
  };
}

/**
 * PLAYER INFO's rows of an account's stats blob, untrimmed (a caption's trailing "\n" is the original's line break; the
 * page renders it with `white-space: pre-wrap`), decoded by the one codec (`decodeAccountStats`, SVC-12e) and laid out
 * by `statsRecord.ts`'s layer. A record never written still shows the DEFAULT record's rows, as the original's PLAYER
 * INFO does (rating 1000, zeros). A record of one of the older versions the original upgrades (`STATS_OLDER_VERSIONS`)
 * decodes as the default too (`STATS_OLDER_VERSION_PLACEHOLDER`: the upgrade is not transcribed, research 261 §11 (a))
 * and adds `unreadable: true` -- a browser adaptation's note that the rows are the stand-in's, not the record's. A blob
 * of another length than 256 the codec refuses (261 §11 (d); the store never holds one): the route's fault, a 500.
 * `posted` is the caller's: a counted result applied (the account's `lastResult`, research 264 §2), never read off the
 * bytes. LADDER POSITION is the record's +0x08 as PLAYER INFO's lookup serves it (SVC-15a, research 268 §1.6;
 * research 261 §11 (e)): the ladder's live position, 0 off the board -- not the stored +0x08, the poster's last-heard
 * position (`DAT_0044f7f8`, D:L198555) -- and its +0x0c the session's minutes; without the lookup, the stored record.
 * The ONLINE / NOT CURRENTLY LOGGED IN row stays out (presence, not the record): the minutes are carried, not drawn.
 */
function statsOf(blob: Uint8Array, served: AccountStatsRecord, posted: boolean): { posted: boolean; unreadable?: true; rows: { label: string; value: string }[] } {
  const r = served;
  const unreadable = STATS_OLDER_VERSIONS.has(blob[0]!);
  const { list1, description, list2 } = playerInfoLines(r, { online: false });
  const rows = [...list1, ...description, ...list2]
    .filter(([label]) => !label.startsWith('NOT CURRENTLY LOGGED IN'))
    .map(([label, value]) => ({ label, value }));
  return { posted, ...(unreadable ? { unreadable: true as const } : {}), rows };
}

/** The account answer: the bearer's own record, summarised. */
function mine(store: ModernStore, who: LobbyPlayer, playerInfo?: Pick<PlayerInfoService, 'served'>): unknown | null {
  const a = store.account(who.accountId);
  if (!a) return null;
  const clan = a.clanId === null ? null : store.clan(a.clanId);
  const blob = store.accountStats(a.id);
  return {
    displayName: a.name,
    mpName: a.name,
    serviceRecord: {
      clan: clan && !clan.disbanded ? { name: clan.name } : null,
      friends: a.friends.length,
      ignored: a.ignored.length,
      // The board's entry (SVC-23a, research 264 §3.2) and a counted result applied (SVC-07, research 264 §2). The
      // operator's void (`ServiceStore.applyVoid`, an operator-only path) restores the record and `ratedOnce` but keeps
      // `lastResult`: after an account's only match is voided this answers `posted: true` over the default rows -- the
      // void's record is the audit's truth (pinned in `modernHttp.test.ts`).
      ladderPosted: a.ratedOnce,
      stats: statsOf(blob, playerInfo ? playerInfo.served(who.accountId, a.id) : decodeAccountStats(blob), a.lastResult !== null),
    },
    loadouts: { route: LOADOUT_PATH, missions: store.loadouts(a.id).length },
  };
}

/** The handler a `MatchServer`'s `http` list takes: true when the path is its own. */
export function modernHandler(lobby: RoomService, store: ModernStore, opts: ModernHttpOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const allowed = new Set(opts.allowedOrigins);
  return (req, res) => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (!(MODERN_PATHS as readonly string[]).includes(path)) return false;
    const op = path.slice('/modern/'.length);
    const origin = req.headers.origin;
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, opts.trustProxy ?? false);
    const line = (http: number): void => { opts.log({ level: 'info', msg: 'modern', op, http, address }); };
    if (typeof origin !== 'string' || !allowed.has(origin)) {
      res.writeHead(403, { 'cache-control': 'no-store' });
      res.end();
      req.resume();
      line(403);
      return true;
    }
    const cors = { 'access-control-allow-origin': origin, vary: 'Origin', 'cache-control': 'no-store' };
    const reply = (http: number, body: unknown = null): void => {
      res.writeHead(http, body === null ? cors : { ...cors, 'content-type': 'application/json' });
      res.end(body === null ? undefined : JSON.stringify(body));
      line(http);
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...cors, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type, authorization', 'access-control-max-age': '600',
      });
      res.end();
      return true;
    }
    if (req.method !== 'POST') { req.resume(); reply(405); return true; }
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) { req.resume(); reply(415); return true; }
    const fault = (e: unknown): void => {
      if (!res.headersSent) reply(500);
      opts.log({ level: 'error', msg: 'modern', op, error: e instanceof Error ? e.name : 'unknown' });
    };
    let who: LobbyPlayer | null;
    try {
      who = opts.identify(req);
    } catch (e: unknown) {
      req.resume();
      fault(e);
      return true;
    }
    if (!who) { req.resume(); reply(401); return true; }
    const caller = who;
    void readBody(req).then((raw) => {
      // The body asks nothing: empty, or `{}`; anything else (a field, a list, past the bound) is 400.
      const parsed = raw === null ? null : raw.trim() === '' ? {} : parseJson(raw);
      if (parsed === null || Object.keys(parsed).length !== 0) { reply(400); return; }
      const body = path === MODERN_MEMBERS_PATH ? members(lobby, caller) : mine(store, caller, opts.playerInfo);
      if (body === null) { reply(401); return; }
      reply(200, body);
    }).catch(fault);
    return true;
  };
}
