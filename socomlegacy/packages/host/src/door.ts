import { createServer, request as forwardTo, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { connect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import {
  D9_SOCKETS_TOTAL_PLACEHOLDER, DEFAULT_LIMITS, HTTP_HEADERS_TIMEOUT_MS, HTTP_KEEP_ALIVE_TIMEOUT_MS, HTTP_REQUEST_TIMEOUT_MS,
  HTTP_TIMEOUT_CHECK_MS, envLimits, metricsAllowed, RateBuckets, type FloodLimits,
} from '../../match/src/limits';
import { CLOSE_REPORT_BODY_MAX_BYTES, CLOSE_REPORT_PATH, VOICE_REPORT_BODY_MAX_BYTES, VOICE_REPORT_PATH } from '../../match/src/reportBounds';
import { bindScope } from '../../match/src/trustedFronts';
import {
  CLOUDFLARE_RANGES, DOOR_LOOPBACK_FRONTS, addressRule, carriesCloudflare, doorAddress, doorFront, isTrustedFront, parseCidrs,
  tunnelAddress, type DoorFront,
} from './doorAddress';
import { parseStandingMaps } from './games';

/**
 * SA-7b (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R15 as corrected, SA.R22 (3), the seat's rulings of
 * 2026-10-18): **the door** -- a host's one public listener. A page's socket at `/g/<gameId>` is **spliced** to that game's
 * match process on the loopback: the door checks the page's Origin, reads the client's address (`./doorAddress.ts`) and
 * the host-wide caps, then opens a TCP connection to the process's port, writes the upgrade request again with the path
 * the match server serves (`/ws`, `packages/match/src/server.ts:235`) and one `X-Forwarded-For` naming the client, and
 * pipes the two sockets both ways. The match process does the WebSocket handshake itself, so its 101, its refusals and
 * every close code pass through unchanged. Not a handed-over socket (the seat's ruling Q1): Node can pass a TCP socket
 * to a forked child on Linux and Windows, but after an HTTP upgrade the request would be rebuilt in the child, the pipe
 * would carry handles, and the door would lose sight of each socket's close -- which the host-wide caps count.
 *
 * The door terminates no TLS: Caddy in front (`wss://<host>.play.socom2legacy.com`) or a Cloudflare tunnel to the loopback
 * (SA.R15), and in development the page reaches it directly at `ws://127.0.0.1:<5343-5349>` (SA.R22 (3), ruling A2; the
 * match processes on ephemeral loopback ports, reported in their `ready { port }`). It serves `/health` and `/metrics`
 * (the loopback with no proxy header, or `METRICS_TOKEN`'s bearer) besides the games, and -- SA-7d, with `VOICE_REPORT=1` --
 * a placed game's playtest voice report, `POST /g/<id>/dev/voice-report`, forwarded to that game's process at its own
 * `/dev/voice-report` (`DOOR_VOICE_REPORT_WAIT_MS_ADAPTATION`); and -- SA-9 -- the host's kept replays, `GET /replays/<id>`
 * behind central's replay grant (`./replays.ts`, handed in as `replays`); and -- LATER 455 -- the page's round-trip probe,
 * `GET /ping` (`DOOR_PING_PATH`); anything else is 404. Its routes
 * are the supervisor's (SA-7c): `route` at a process's `ready`, `ended` at its close or exit.
 *
 * **The Origin rule** (SA-27, the mid-lane review's 3.9): the door checks an upgrade's `Origin` only when one is sent --
 * a browser always sends one, and it must be one of central's page origins (`allow`) -- while a client that sends none
 * (a test harness, the comparison's rig, a tool) passes to the game, where the game token is the gate (the match
 * process's hello). Requiring it would stop no one: any non-browser client can send whatever `Origin` it likes. The
 * replays' route is stricter (`./replays.ts`: an `Origin` required, the grant's CORS answer echoes it). Two exceptions
 * (SA-27's review F3): while the origins list is empty -- before the supervisor's first welcome hands central's
 * (`allow`) -- any `Origin` passes, still to the token's gate; and the voice report (`VOICE_REPORT=1`, development
 * only) carries no token: its process takes it only from a page of that member id seated from the request's address.
 *
 * **Product track, an adaptation throughout** (OT.R27: no original had community hosts). Nothing the game does changes.
 * Owed (the seat's ruling Q5): a load run behind the door, measuring what the loopback hop adds -- its kernel buffers sit
 * between the match server's `bufferedAmount` and the page, as a front's already do today.
 */

/**
 * LATER 455 (OT.R84; `docs/plans/2026-10-22-public-status.md` PST-3, its headers; product track, a browser adaptation --
 * no original had a door, and the briefing room's PING column is the browser's own measure): the door's round-trip
 * probe. `GET` or `HEAD /ping` answers 204 with no body, `Cache-Control: no-store`, `Access-Control-Allow-Origin: *` (a
 * simple request from any page, so no preflight and no OPTIONS branch) and `Timing-Allow-Origin: *` (so the page's
 * Resource Timing entry carries its phases, not zeros); another method 405. It sits after the address rule and the
 * request bucket, so a probe spends the same per-address bucket as every door request (PST-3).
 */
export const DOOR_PING_PATH = '/ping';
const PING_HEADERS = { 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'timing-allow-origin': '*' } as const;

function ping(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { ...PING_HEADERS, allow: 'GET, HEAD' }); res.end(); return; }
  res.writeHead(204, PING_HEADERS);
  res.end();
}

/** The match server's WebSocket path (`packages/match/src/server.ts:235` `WS_PATH`, not exported there). */
export const MATCH_WS_PATH = '/ws';

/** A game's door path (SA.R22 (3)): `/g/<id>`, the id a positive integer of at most 16 digits, as the page's door has it. */
const GAME_PATH = /^\/g\/([1-9][0-9]{0,15})$/;
/** SA-7h (SA.R14): a standing room's door path, `/r/<MAP>/classic` -- the room's key (`MP<n>/classic`) after `/r/`. */
const ROOM_PATH = /^\/r\/(MP\d{1,2}\/classic)$/;

/** The close a page is told for a game that ended (`packages/central/src/bridge.ts:213` `GAME_ENDED_CLOSE`; the page's 4007). */
export const GAME_ENDED_CLOSE = { code: 4007, reason: 'game ended' } as const;

/**
 * An adaptation: how many ended games the door remembers, so a page reconnecting to one is told 4007 at once rather than
 * a 404 (after which its re-token, SA.R22 (5), learns the same thing a round trip later). Far above a host's games in a
 * day's churn of reconnects; past it, the oldest is forgotten.
 */
export const DOOR_ENDED_GAMES_MAX = 1024;

/**
 * An adaptation (the seat's ruling Q4, 2026-10-18): the door's sockets in all are 24 a game times the host's cap of
 * games (`HOST_CAP`) when that is below D9's total (`D9_SOCKETS_TOTAL_PLACEHOLDER`, an unpublished note), else D9's.
 */
export const DOOR_SOCKETS_A_GAME = 24;

/** An adaptation (ruling A2): the door's port when `DOOR_PORT` is unset -- the first dev door (`DEV_DOOR_PORTS`). */
export const DOOR_PORT_DEFAULT = 5343;

/**
 * An adaptation (SA-7b's review, finding 1): the most header lines a door request may carry. Node 22.23 answers 431
 * itself, and does not call the handler, when the count exceeds `maxHeadersCount` (measured: the count set to this
 * cut never delivers the request that reaches it). The server's count sits above this cut (`DOOR_NODE_MAX_HEADERS`)
 * so the handler sees the headers and refuses 431 here -- a refusal, not a silent drop, because a drop still leaves
 * the door's own read of a front's `X-Forwarded-For` or `CF-Connecting-IP` blind past the cut (Caddy and cloudflared
 * are Go, which writes headers sorted: `A-...` first). A browser's upgrade carries about fifteen and a front adds
 * about as many; a hundred leaves room for both. Past `maxHeaderSize` Node still answers 431 itself, unmetered.
 */
export const DOOR_MAX_HEADERS = 100;

/** Above `DOOR_MAX_HEADERS` so Node 22.23 delivers the request the cut refuses. Node's own default count is 2000. */
export const DOOR_NODE_MAX_HEADERS = 2000;

/**
 * An adaptation (SA-7b's review, findings 2 and 3): how long the door holds a socket it has finished with -- a refusal
 * written, or a link the game's process closed -- for the page to read the last bytes, before it destroys it. A page
 * holding its half open (the server's sockets allow it, and an upgraded socket is outside the HTTP timeouts) is let go
 * here; most are gone at once, a refusal once its answer is flushed.
 */
export const DOOR_LINGER_MS = 2_000;

/**
 * WM-43a (LATER 367, the release review's M4; an adaptation, never a game value): the longest the door waits, from a
 * splice's start, for a game's process to send its first byte (its upgrade's answer). A hung process (its event loop
 * blocked) still has its kernel complete the loopback handshake into the listen backlog, so the hang is "connected, no
 * answer"; a live process answers in milliseconds, and 10 s is above any GC pause and the spawn wait
 * (`SPAWN_READY_WAIT_MS_ADAPTATION`, 7 s) and far under a page's patience. Past it the page is told 504, counted under the
 * existing `upstream` refusal, and the link let go.
 */
export const DOOR_UPSTREAM_ANSWER_MS_ADAPTATION = 10_000;

/**
 * An adaptation (SA-7d): the longest the door waits for a game's process to answer a forwarded voice report before it
 * answers 504 itself -- the report is a playtest counter posted every few seconds (`VOICE_REPORT_PERIOD_MS`), never worth
 * holding a request open for.
 */
export const DOOR_VOICE_REPORT_WAIT_MS_ADAPTATION = 5_000;

/**
 * An adaptation (SA-7d's review F1): the voice reports the door holds in flight at once -- 4 an address (a household of
 * players behind one address, each page posting one report every few seconds, `VOICE_REPORT_PERIOD_MS`) and 32 in all
 * (far above a host's playtests) -- so a page dribbling its body cannot hold a game's process's connections open past
 * the bucket's reach. Past either, 503, counted `in_flight`.
 */
export const DOOR_VOICE_REPORTS_IN_FLIGHT_ADAPTATION = { perAddress: 4, total: 32 } as const;

/** SA-7d: a placed game's voice report at its door, `/g/<id>` + the match server's route (`reportBounds.ts`). */
const VOICE_ROUTE = new RegExp(`^/g/([1-9][0-9]{0,15})${VOICE_REPORT_PATH}$`);
/** LATER 62: a placed game's close report (`CLOSE_REPORT=1`), forwarded as the voice report is. */
const CLOSE_ROUTE = new RegExp(`^/g/([1-9][0-9]{0,15})${CLOSE_REPORT_PATH}$`);

/** The ended-games answer's frame bound (a close frame's payload is at most 125 bytes, RFC 6455 5.5): nothing else is read. */
export const DOOR_ENDED_MAX_PAYLOAD = 125;

/** The door's total of sockets (`DOOR_SOCKETS_A_GAME`). */
export function doorSocketsTotal(hostCap: number | undefined): number {
  return hostCap !== undefined && Number.isInteger(hostCap) && hostCap > 0
    ? Math.min(D9_SOCKETS_TOTAL_PLACEHOLDER, DOOR_SOCKETS_A_GAME * hostCap)
    : D9_SOCKETS_TOTAL_PLACEHOLDER;
}

/** The door's limits: the host-wide socket caps and the one request bucket an address (`packages/match/src/limits.ts`). */
export type DoorLimits = Pick<FloodLimits, 'socketsPerAddress' | 'socketsTotal' | 'httpRate' | 'httpBurst'>;

/** The build `/health` names (`packages/match/src/server.ts` `HealthBuild`, `healthBuild`). */
export interface DoorBuild {
  release: string | null; commit: string | null;
  /** NCW-13: the release's build time (`RELEASE_BUILT_AT`, `match/src/releaseStamp.ts`), named beside `release`; absent, no key. */
  builtAt?: string | null;
}

export interface DoorOptions {
  port: number;
  host: string;
  log: (entry: Record<string, unknown>) => void;
  /** The page origins an upgrade may come from at the start; the supervisor replaces them with central's at each welcome (`allow`). Empty or absent: any. */
  allowedOrigins?: readonly string[];
  /** The trusted fronts (CIDRs): `DOOR_LOOPBACK_FRONTS` by default; the tests' `[]` is a direct client. */
  fronts?: readonly string[];
  /** Cloudflare's edges (CIDRs): `CLOUDFLARE_RANGES` by default. */
  cloudflare?: readonly string[];
  /** SA-12b: the door's front (`DOOR_FRONT_ADAPTATION`): `tunnel` reads `CF-Connecting-IP` first and refuses a front's request without it; absent, `caddy`'s rule. */
  front?: DoorFront;
  limits?: Partial<DoorLimits>;
  metricsToken?: string;
  build?: DoorBuild;
  /** `DOOR_ENDED_GAMES_MAX` unless a test shrinks it. */
  endedMax?: number;
  /** `DOOR_LINGER_MS` unless a test shortens it. */
  lingerMs?: number;
  /** WM-43a: `DOOR_UPSTREAM_ANSWER_MS_ADAPTATION` unless a test shortens it. */
  upstreamAnswerMs?: number;
  /** The HTTP timeouts in ms (`limits.ts`'s); the tests may shorten them. */
  httpTimeouts?: { headers?: number; request?: number; keepAlive?: number };
  /** SA-7d: `VOICE_REPORT=1` -- a placed game's voice report forwarded to its process (`doorEnv`); off or absent, 404. */
  voiceReport?: boolean;
  /** `DOOR_VOICE_REPORT_WAIT_MS_ADAPTATION` unless a test shortens it. */
  voiceReportWaitMs?: number;
  /** `DOOR_VOICE_REPORTS_IN_FLIGHT_ADAPTATION` unless a test shrinks it. */
  voiceReportsInFlight?: { perAddress: number; total: number };
  /**
   * LATER 62 (`CLOSE_REPORT=1`; `viewer/src/net/closeReport.ts` `CLOSE_REPORT_ADAPTATION`, a development and playtest
   * instrument with no original): a placed game's close report forwarded to its process, under the voice report's wait and
   * in-flight caps; off or absent, the path answers as an unknown one (404).
   */
  closeReport?: boolean;
  /**
   * SA-9 (SA.R24): the host's replays' route (`replays.ts` `replayRoute`), asked for every plain request past the door's
   * bucket and its own paths: true when it answered (`/replays` and below). Absent, such a path is the door's 404.
   */
  replays?: (req: IncomingMessage, res: ServerResponse, ctx: DoorRequestContext) => boolean;
}

/** SA-9: what the door hands its replays' route with a request -- the client's address and central's page origins now. */
export interface DoorRequestContext { address: string; origins: ReadonlySet<string> }

/** Why the door refused a request, counted on `/metrics` (`s2u_door_refused_total`). */
export const DOOR_REFUSALS = ['headers', 'path', 'upgrade', 'origin', 'unknown_game', 'ended_game', 'upstream', 'body', 'in_flight', 'front'] as const;
/** The flood limits the door counts (`s2u_door_limit_total`), as the match server names them (`limits.ts` `LIMITS`). */
export const DOOR_LIMITS = ['sockets_address', 'sockets_total', 'http_rate', 'frame_size', 'metrics'] as const;
type Refusal = typeof DOOR_REFUSALS[number] | typeof DOOR_LIMITS[number];

export interface DoorStats {
  routes: number;
  /** SA-7h: the standing rooms routed. */
  rooms: number;
  sockets: number;
  addresses: number;
  /** Every upgraded socket the door holds: linked, being refused, or told 4007. */
  upgrades: number;
  /** The bytes the door's links hold in their streams (both legs, both ways): bounded by the streams' marks. */
  buffered: number;
  refused: Record<Refusal, number>;
}

/** SA-46a: what the supervisor's link reader answers the door (`linkState`): its phase, its last close's code, its seconds down. */
export interface DoorLinkState { phase: string; closed: number | null; downS: number | null }

/** DD-2: what the supervisor's tunnel guard answers the door (`tunnelState`, `tunnelReady.ts` `TunnelHealth`): flat values only. */
export type DoorTunnelState = Readonly<Record<string, string | number | boolean | null>>;

export interface Door {
  /** The port it listens on (the asked one, or the system's for 0). */
  readonly port: number;
  /** A game's process listens on `port` (its `ready`): `/g/<game>` goes there. A second call moves it. */
  route(game: number, port: number): void;
  /** A game ended (its process closed or exited): no route, and a page asking for it is told 4007. */
  ended(game: number): void;
  /** SA-7h: a standing room's process listens on `port` (its `standingReady`): `/r/<room>` goes there. */
  routeRoom(room: string, port: number): void;
  /** SA-7h: a standing room's process went: no route (a page asking for it is told 404). */
  roomEnded(room: string): void;
  /** The host drains (SA.R21 (e)): `/health` says so; the games' sockets are still routed (their processes drain them). */
  drain(): void;
  /** SA-7c2: the page origins an upgrade may come from, replaced (central's, from each welcome). Empty: any. */
  allow(origins: readonly string[]): void;
  /**
   * SA-14 P1 (SA.R8, SA.R16): whether central places games here, as the last welcome said -- its release the host's and
   * every expected digest equal. `/health` names it (`placeable`) once told; null (before the first welcome, or while the
   * control link is down) leaves it absent: not known.
   */
  placeable(value: boolean | null): void;
  /**
   * SA-34 HOST-FRONT-HEALTH (the release review's B3): whether the supervisor's control link is welcomed. Told false,
   * `/health` answers 503 (`ok: false`, `link: false`), so the image's HEALTHCHECK reads a host central does not hear
   * (its front's namespace gone, central unreachable, the host refused) as unhealthy; told true, 200 with `link: true`.
   * Never told (a door started alone, with no supervisor), `/health` answers as before, with no `link`.
   */
  linked(value: boolean): void;
  /**
   * SA-42 (the whole-lane review's host tier): whether the supervisor's results outbox is failing -- its last append
   * failed (a full disk, say) and none has succeeded since (`Outbox.failing`). Told true, `/health` carries
   * `outboxFailing: true` (a boolean only: the page is public, so no path and no error text), read by the operator's
   * alert; told false, the field is absent, as `draining` is. It changes neither `ok` nor the status.
   */
  outboxFailing(value: boolean): void;
  /**
   * SA-46a HOST-VISIBILITY (OPS-3, the release review's M2; an adaptation): the supervisor's control link as `/health`
   * names it, read at each request. Registered, `/health` carries `linkPhase` (the link's phase, `HostLinkPhase`) and,
   * while the phase is not `live`, `linkClosed` (the last close's code only, never its reason: the page is public) and
   * `linkDownS` (whole seconds since the link was last live, or since the supervisor started), each absent when the reader has none. Never
   * registered (a door alone), none of the three. They follow the existing keys and change neither `ok` nor the status.
   */
  linkState(read: () => DoorLinkState): void;
  /** SA-46a: the results outbox's depth (`Outbox.depth`), as `/health`'s `outbox` (an integer), read at each request; absent unregistered. */
  outboxDepth(read: () => number): void;
  /** WM-43a: the supervisor's watchdog, its count of hung match processes (`Watchdog.hung`), as `/metrics`' `s2u_host_games_hung`; 0 unregistered. */
  gamesHung(read: () => number): void;
  /**
   * DD-2 "door down = not placeable" (product track, an adaptation): the supervisor's tunnel guard, as `/health`'s
   * `tunnel` (an object: its state, since when, whether it refuses placements, its flags), read at each request, after
   * every other key; absent unregistered (the guard off). It changes neither `ok` nor the status.
   */
  tunnelState(read: () => DoorTunnelState): void;
  stats(): DoorStats;
  /** Closes the listener and lets every link go. */
  stop(): Promise<void>;
}

/** What `doorEnv` reads of the host's environment. */
export interface DoorEnv {
  DOOR_PORT?: string | undefined; DOOR_HOST?: string | undefined; DOOR_TRUSTED_PROXIES?: string | undefined;
  DOOR_CLOUDFLARE_RANGES?: string | undefined; SOCKETS_PER_ADDRESS?: string | undefined; HOST_CAP?: string | undefined;
  METRICS_TOKEN?: string | undefined;
  /** SA-7d: the playtest voice report (`VOICE_REPORT=1`), the same variable `childEnv` hands every match process. */
  VOICE_REPORT?: string | undefined;
  /** LATER 62: the development close report (`CLOSE_REPORT=1`), the same variable `childEnv` hands every match process. */
  CLOSE_REPORT?: string | undefined;
  /** SA-12b: the door's front, `caddy` or `tunnel` (`DOOR_FRONT_ADAPTATION`); unset, `caddy`. */
  DOOR_FRONT?: string | undefined;
  /** SA-7h: the standing rooms (`games.ts` `parseStandingMaps`), counted in the door's total beside HOST_CAP's games. */
  STANDING_MAPS?: string | undefined;
}

/**
 * The door's settings from the host's environment (SA-7c's names): `DOOR_PORT` (`DOOR_PORT_DEFAULT`), `DOOR_HOST`
 * (`127.0.0.1`: the tunnel's and a local Caddy's; `0.0.0.0` in a container), `DOOR_TRUSTED_PROXIES` (CIDRs trusted beside
 * the loopback), `DOOR_CLOUDFLARE_RANGES` (replaces `CLOUDFLARE_RANGES`), `SOCKETS_PER_ADDRESS` (`envLimits`), `HOST_CAP`
 * (the total, `doorSocketsTotal`), `METRICS_TOKEN`, `VOICE_REPORT` (SA-7d: `1` forwards a placed game's voice report),
 * `DOOR_FRONT` (SA-12b: `tunnel` behind `cloudflared`; unset or `caddy`, the options carry no front and today's rule holds).
 * A value that is none of its kind throws, naming the variable.
 */
export function doorEnv(env: DoorEnv): Omit<DoorOptions, 'log'> & { limits: Partial<DoorLimits> } {
  const portText = env.DOOR_PORT;
  const port = portText === undefined || portText === '' ? DOOR_PORT_DEFAULT : /^\d{1,5}$/.test(portText) && Number(portText) <= 65535 ? Number(portText) : NaN;
  if (Number.isNaN(port)) throw new Error(`DOOR_PORT must be a port (got '${portText}')`);
  const capText = env.HOST_CAP;
  const cap = capText === undefined || capText === '' ? undefined : /^[1-9]\d*$/.test(capText) ? Number(capText) : NaN;
  if (Number.isNaN(cap)) throw new Error(`HOST_CAP must be a positive integer (got '${capText}')`);
  let trusted: string[];
  try { trusted = parseCidrs(env.DOOR_TRUSTED_PROXIES); } catch (e) { throw new Error(`DOOR_TRUSTED_PROXIES: ${(e as Error).message}`); }
  let cloudflare: string[];
  try { cloudflare = parseCidrs(env.DOOR_CLOUDFLARE_RANGES); } catch (e) { throw new Error(`DOOR_CLOUDFLARE_RANGES: ${(e as Error).message}`); }
  const front = doorFront(env.DOOR_FRONT);
  const standing = parseStandingMaps(env.STANDING_MAPS);
  if ('error' in standing) throw new Error(standing.error);
  return {
    port, host: env.DOOR_HOST || '127.0.0.1', fronts: [...DOOR_LOOPBACK_FRONTS, ...trusted],
    ...(cloudflare.length > 0 ? { cloudflare } : {}),              // unset: the door's own table (`CLOUDFLARE_RANGES`)
    // SA-7h: each standing room is a room's sockets beside the games' (`DOOR_SOCKETS_A_GAME`)
    limits: { ...envLimits({ SOCKETS_PER_ADDRESS: env.SOCKETS_PER_ADDRESS }), socketsTotal: doorSocketsTotal(cap === undefined ? undefined : cap + standing.length) },
    ...(env.METRICS_TOKEN ? { metricsToken: env.METRICS_TOKEN } : {}),
    ...(env.VOICE_REPORT === '1' ? { voiceReport: true } : {}),      // SA-7d; unset or anything else: off
    ...(env.CLOSE_REPORT === '1' ? { closeReport: true } : {}),      // LATER 62; unset or anything else: off
    ...(front === 'tunnel' ? { front } : {}),                        // SA-12b; caddy is the rule without a front
  };
}

/** The headers a front adds: never passed on (the door writes the one `X-Forwarded-For` the process reads). */
const PROXY_HEADERS = new Set(['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip']);

const STATUS: Record<number, string> = {
  400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 431: 'Request Header Fields Too Large', 502: 'Bad Gateway', 503: 'Service Unavailable',
};

/**
 * A refusal before any handshake, as the match server writes its own (`match/src/server.ts`'s `refuseUpgrade`, #317 /
 * B69): the stream's errors held, destroyed once the answer is flushed, and at `lingerMs` if it never is. The door keeps
 * its own beside the match server's: it also reads and drops the page's bytes, its bound is the door's linger (a test
 * shortens it), and the host's supervisor takes no dependency on the match server's module.
 */
export function refuseDoorUpgrade(socket: Duplex, status: number, lingerMs: number): void {
  socket.on('error', () => socket.destroy());
  socket.resume();                                   // the page's own bytes read and dropped
  const t = setTimeout(() => socket.destroy(), lingerMs);
  t.unref();                                         // a page that never reads its answer: let go anyway
  socket.once('close', () => clearTimeout(t));
  socket.end(`HTTP/1.1 ${status} ${STATUS[status] ?? ''}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => socket.destroy());
}

/** Whether a request's headers reach the door's own cut (`DOOR_MAX_HEADERS`); Node's count sits above it. */
const atTheCut = (req: IncomingMessage): boolean => req.rawHeaders.length >= 2 * DOOR_MAX_HEADERS;

/**
 * The upgrade request again, for the process: its path the match server's, the client's address **first** (the review's
 * finding 1: no header the page sends can push it past the process's own cut), the proxy headers out.
 */
function upstreamHead(req: IncomingMessage, address: string): string {
  const lines = [`GET ${MATCH_WS_PATH} HTTP/1.1`];
  if (address !== '') lines.push(`X-Forwarded-For: ${address}`);
  const raw = req.rawHeaders;
  for (let i = 0; i + 1 < raw.length; i += 2) if (!PROXY_HEADERS.has(raw[i]!.toLowerCase())) lines.push(`${raw[i]}: ${raw[i + 1]}`);
  return `${lines.join('\r\n')}\r\n\r\n`;
}

/** Starts the door; resolves once it listens. */
export async function startDoor(o: DoorOptions): Promise<Door> {
  const limits: DoorLimits = {
    socketsPerAddress: o.limits?.socketsPerAddress ?? DEFAULT_LIMITS.socketsPerAddress,
    socketsTotal: o.limits?.socketsTotal ?? DEFAULT_LIMITS.socketsTotal,
    httpRate: o.limits?.httpRate ?? DEFAULT_LIMITS.httpRate,
    httpBurst: o.limits?.httpBurst ?? DEFAULT_LIMITS.httpBurst,
  };
  const rule = addressRule({ fronts: o.fronts ?? DOOR_LOOPBACK_FRONTS, cloudflare: o.cloudflare ?? CLOUDFLARE_RANGES });
  const origins = new Set(o.allowedOrigins ?? []);
  const endedMax = o.endedMax ?? DOOR_ENDED_GAMES_MAX;
  const routes = new Map<number, number>();
  const roomRoutes = new Map<string, number>();                   // SA-7h: the standing rooms' processes
  const endedGames = new Set<number>();
  const buckets = new RateBuckets(limits.httpRate, limits.httpBurst);
  /** SA-7d's review F1: the voice reports being forwarded now, in all and by address. */
  let reportsInFlight = 0;
  const reportsByAddress = new Map<string, number>();
  const perAddress = new Map<string, number>();
  const links = new Set<{ client: Duplex; up: Socket }>();
  /** Every upgraded socket, from its upgrade to its close (the review's finding 2: `stop` lets each go). */
  const open = new Set<Duplex>();
  const lingerMs = o.lingerMs ?? DOOR_LINGER_MS;
  const answerMs = o.upstreamAnswerMs ?? DOOR_UPSTREAM_ANSWER_MS_ADAPTATION;
  const refused = Object.fromEntries([...DOOR_REFUSALS, ...DOOR_LIMITS].map((r) => [r, 0])) as Record<Refusal, number>;
  const started = Date.now();
  let sockets = 0;
  let draining = false;
  let placeable: boolean | null = null;                 // SA-14 P1: as the last welcome said; null before the first
  let linked: boolean | null = null;                    // SA-34: the control link welcomed; null, never told (no supervisor)
  let outboxFails = false;                              // SA-42: the results outbox's last append failed, none since
  let readLink: (() => DoorLinkState) | null = null;    // SA-46a: the supervisor's link, read at each /health
  let readDepth: (() => number) | null = null;          // SA-46a: the outbox's depth, read at each /health
  let readHung: (() => number) | null = null;           // WM-43a: the watchdog's hung count, read at each /metrics
  let readTunnel: (() => DoorTunnelState) | null = null;   // DD-2: the tunnel guard, read at each /health
  let proxyWarned = false;
  const tunnel = o.front === 'tunnel';
  let edgeWarned = false;
  let boxWarned = false;
  const wss = new WebSocketServer({ noServer: true, maxPayload: DOOR_ENDED_MAX_PAYLOAD, perMessageDeflate: false });

  /** Destroys a socket the door has finished with once `lingerMs` has passed (a page holding its half open). */
  const letGoLater = (socket: Duplex): void => {
    const t = setTimeout(() => socket.destroy(), lingerMs);
    t.unref();
    socket.once('close', () => clearTimeout(t));
  };

  const refuseUpgrade = (socket: Duplex, status: number): void => refuseDoorUpgrade(socket, status, lingerMs);

  /**
   * The client's address, or null -- under `tunnel` only (SA-12b): a front's request without a valid `CF-Connecting-IP`
   * (and a game's upgrade from the box itself), refused before the bucket, counted `front`, each cause warned once.
   */
  const addressOf = (req: IncomingMessage, upgrade: boolean): string | null => {
    const xff = req.headers['x-forwarded-for'];
    const cf = req.headers['cf-connecting-ip'];
    let address: string;
    if (tunnel) {
      const t = tunnelAddress({ peer: req.socket.remoteAddress, xff, cf, cloudflare: carriesCloudflare(req.headers) }, rule);
      // Two causes, each warned once on its own (SA-12b's review): an operator's test from inside the container never
      // uses up the warning a zone that strips the visitor's address needs.
      if (t === null) {
        refused.front++;
        if (!edgeWarned) {
          edgeWarned = true;
          o.log({ level: 'warn', msg: 'door: a request from the tunnel without CF-Connecting-IP, refused', detail: 'DOOR_FRONT=tunnel: the zone must keep the visitor address headers (Cloudflare\'s "Remove visitor IP headers" off)' });
        }
        return null;
      }
      if (upgrade && t.from === 'box') {
        refused.front++;
        if (!boxWarned) {
          boxWarned = true;
          o.log({ level: 'warn', msg: 'door: a game upgrade from the box itself, refused', detail: 'DOOR_FRONT=tunnel: a game socket comes through the tunnel only; the box\'s own /health and /metrics still answer' });
        }
        return null;
      }
      address = t.address;
    } else {
      address = doorAddress({ peer: req.socket.remoteAddress, xff, cf }, rule);
    }
    // As the match server's `proxyCheck` (server.ts:1233-1237): a proxy's header from a peer the door does not trust means
    // a front it was not told of (`DOOR_TRUSTED_PROXIES`): every client would share its address. Warned once.
    if (!proxyWarned && (xff !== undefined || cf !== undefined) && !isTrustedFront(req.socket.remoteAddress, rule)) {
      proxyWarned = true;
      o.log({ level: 'warn', msg: 'door: a proxy header from a peer that is no trusted front', detail: 'set DOOR_TRUSTED_PROXIES to the front network, or every client shares its address' });
    }
    return address;
  };

  const release = (address: string): void => {
    sockets--;
    const open = (perAddress.get(address) ?? 1) - 1;
    if (open > 0) perAddress.set(address, open); else perAddress.delete(address);
  };

  const splice = (req: IncomingMessage, client: Duplex, head: Buffer, game: number | string, port: number, address: string): void => {
    sockets++;
    perAddress.set(address, (perAddress.get(address) ?? 0) + 1);
    const up = connect({ port, host: '127.0.0.1' });
    const link = { client, up };
    let linked = false;
    let released = false;
    let answered = false;                                 // WM-43a: the process's first byte seen
    let timedOut = false;
    // WM-43a (LATER 367): a process that takes the connection and never answers -- the page told 504, the link let go
    const answerWait = setTimeout(() => {
      if (answered || released) return;
      timedOut = true;
      refused.upstream++;
      o.log({ level: 'warn', msg: "door: the game's process did not answer in time", game, port, address, ms: answerMs });
      client.unpipe?.(up);
      up.destroy();
      refuseUpgrade(client, 504);
      letGo();
    }, answerMs);
    answerWait.unref();
    up.once('data', () => { answered = true; clearTimeout(answerWait); });
    up.once('close', () => clearTimeout(answerWait));
    const letGo = (): void => {
      if (released) return;
      released = true;
      links.delete(link);
      release(address);
    };
    links.add(link);
    client.on('error', () => { client.destroy(); up.destroy(); });
    client.on('close', () => { clearTimeout(answerWait); up.destroy(); letGo(); });
    up.on('error', () => {
      if (timedOut) return;
      if (!linked) {
        refused.upstream++;
        o.log({ level: 'warn', msg: 'door: the game\'s process did not answer', game, port, address });
        refuseUpgrade(client, 502);
        letGo();
      } else client.destroy();
    });
    // The process closed the link: the page's socket ended (its last frames flushed), then let go -- a page holding its
    // half open no longer holds its count (the review's finding 3).
    up.on('close', () => {
      if (!linked || timedOut) return;
      if (!client.writableEnded) client.end(() => client.destroy());
      letGoLater(client);
    });
    up.once('connect', () => {
      linked = true;
      // Nagle off on both legs: the 60 Hz snapshots are small frames, never held back for a fuller packet.
      up.setNoDelay(true);
      (client as Socket).setNoDelay?.(true);
      up.write(upstreamHead(req, address));
      if (head.length > 0) up.write(head);
      client.pipe(up);
      up.pipe(client);
    });
  };

  const http: HttpServer = createServer({
    headersTimeout: Math.min(o.httpTimeouts?.headers ?? HTTP_HEADERS_TIMEOUT_MS, o.httpTimeouts?.request ?? HTTP_REQUEST_TIMEOUT_MS),
    requestTimeout: o.httpTimeouts?.request ?? HTTP_REQUEST_TIMEOUT_MS,
    keepAliveTimeout: o.httpTimeouts?.keepAlive ?? HTTP_KEEP_ALIVE_TIMEOUT_MS,
    connectionsCheckingInterval: HTTP_TIMEOUT_CHECK_MS,
  }, (req, res) => request(req, res));
  http.maxHeadersCount = DOOR_NODE_MAX_HEADERS;

  http.on('upgrade', (req: IncomingMessage, client: Duplex, head: Buffer) => {
    (client as Socket).pause?.();                    // nothing read off the page's socket before the process takes it
    open.add(client);
    client.once('close', () => open.delete(client));
    client.on('error', () => client.destroy());
    // A request at the header cut first, unmetered (the re-review's finding 1): past the cut a front's own header may be
    // gone, so its address would be the front's -- the loopback's, under the tunnel -- and metering it would let a remote
    // client spend the box's own bucket. Node's own 431 (headers past `maxHeaderSize`) is unmetered too.
    if (atTheCut(req)) { refused.headers++; refuseUpgrade(client, 431); return; }
    // One bucket an address for every other door request, refusals included (an unpublished note, as
    // `server.ts:512-519`; the review's finding 2): a probe of paths, ids or origins spends it.
    const address = addressOf(req, true);
    // SA-12b: under tunnel, a front's upgrade without the visitor's address -- unmetered, as the cut above.
    if (address === null) { refuseUpgrade(client, 403); return; }
    if (!buckets.take(address)) { refused.http_rate++; refuseUpgrade(client, 503); return; }
    const m = GAME_PATH.exec(req.url ?? '');
    const room = m ? null : ROOM_PATH.exec(req.url ?? '')?.[1] ?? null;   // SA-7h: a standing room's path
    const game = m ? Number(m[1]) : NaN;
    if (room === null && (!m || !Number.isSafeInteger(game))) { refused.path++; refuseUpgrade(client, 404); return; }
    if (req.method !== 'GET' || String(req.headers.upgrade ?? '').toLowerCase() !== 'websocket') { refused.upgrade++; refuseUpgrade(client, 400); return; }
    const origin = req.headers.origin;
    if (origins.size > 0 && typeof origin === 'string' && !origins.has(origin)) {
      refused.origin++;
      o.log({ level: 'info', msg: 'door: refused', reason: 'origin', game, address });
      refuseUpgrade(client, 403);
      return;
    }
    // The host-wide socket caps (the seams' §1.3: per game in each process, host-wide here).
    if (sockets >= limits.socketsTotal) { refused.sockets_total++; refuseUpgrade(client, 503); return; }
    if ((perAddress.get(address) ?? 0) >= limits.socketsPerAddress) { refused.sockets_address++; refuseUpgrade(client, 503); return; }
    if (room !== null) {
      const to = roomRoutes.get(room);
      if (to === undefined) { refused.unknown_game++; refuseUpgrade(client, 404); return; }
      splice(req, client, head, room, to, address);
      return;
    }
    const port = routes.get(game);
    if (port === undefined) {
      if (endedGames.has(game)) {
        refused.ended_game++;
        client.resume();                             // the close handshake reads the page's reply
        wss.handleUpgrade(req, client, head, (ws) => {
          // A frame past `DOOR_ENDED_MAX_PAYLOAD` is ws's 1009, counted; the page has the 4007 already (sent first).
          ws.on('error', (e: Error & { code?: string }) => { if (e.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') refused.frame_size++; });
          ws.close(GAME_ENDED_CLOSE.code, GAME_ENDED_CLOSE.reason);
        });
        letGoLater(client);                          // the re-review's finding 2: a page that never answers the close, gone at the linger
        return;
      }
      refused.unknown_game++;
      o.log({ level: 'info', msg: 'door: refused', reason: 'unknown game', game, address });
      refuseUpgrade(client, 404);
      return;
    }
    splice(req, client, head, game, port, address);
  });

  /** SA-46a: `/health`'s link keys -- the phase; while not live the last close's code and the seconds down, each when known. */
  function linkFields(): Record<string, string | number> {
    if (!readLink) return {};
    const l = readLink();
    const down = l.phase !== 'live';
    return {
      linkPhase: l.phase,
      ...(down && l.closed !== null ? { linkClosed: l.closed } : {}),
      ...(down && l.downS !== null ? { linkDownS: l.downS } : {}),
    };
  }

  function request(req: IncomingMessage, res: ServerResponse): void {
    req.resume();
    // The cut first and unmetered, as at the upgrade (the re-review's finding 1).
    if (atTheCut(req)) { refused.headers++; res.writeHead(431, { connection: 'close', 'cache-control': 'no-store' }); res.end(); return; }
    const address = addressOf(req, false);
    if (address === null) { res.writeHead(403, { connection: 'close', 'cache-control': 'no-store' }); res.end(); return; }
    if (!buckets.take(address)) {
      refused.http_rate++;
      res.writeHead(429, { 'retry-after': '1', 'cache-control': 'no-store' });
      res.end();
      return;
    }
    const path = req.url ?? '';
    if (path === DOOR_PING_PATH) { ping(req, res); return; }
    if (path === '/health') {
      // SA-34 (the release review's B3): unhealthy while the supervisor's control link is not welcomed (`linked`)
      const ok = linked !== false;
      res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({
        ok, uptime: Math.round((Date.now() - started) / 1000), games: routes.size,
        release: o.build?.release ?? null, ...(o.build?.builtAt !== undefined ? { builtAt: o.build.builtAt } : {}),
        commit: o.build?.commit ?? null, ...(draining ? { draining: true } : {}),
        ...(placeable !== null ? { placeable } : {}), ...(linked !== null ? { link: linked } : {}),
        ...(outboxFails ? { outboxFailing: true } : {}),                // SA-42: a boolean only, absent when fine
        ...linkFields(), ...(readDepth ? { outbox: readDepth() } : {}),   // SA-46a: after the existing keys, absent unregistered
        ...(readTunnel ? { tunnel: readTunnel() } : {}),                // DD-2: last, absent unregistered
      }));
      return;
    }
    if (path === '/metrics') {
      // SA-12b: under tunnel, never to a request that came through Cloudflare's edge, a bearer's included.
      if ((tunnel && carriesCloudflare(req.headers)) || !metricsAllowed(req, o.metricsToken)) { refused.metrics++; res.writeHead(403, { 'cache-control': 'no-store' }); res.end(); return; }
      res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
      res.end(metrics());
      return;
    }
    const report = VOICE_ROUTE.exec(path);
    if (report) { devReport(req, res, Number(report[1]), address, VOICE_REPORT_KIND); return; }
    const closed = CLOSE_ROUTE.exec(path);                         // LATER 62
    if (closed) { devReport(req, res, Number(closed[1]), address, CLOSE_REPORT_KIND); return; }
    if (o.replays?.(req, res, { address, origins })) return;     // SA-9: /replays/<id>, behind central's grant
    res.writeHead(GAME_PATH.test(path) ? 426 : 404, { 'cache-control': 'no-store' });
    res.end();
  }

  /**
   * SA-7d VOICE-REPORT-DOOR: a placed game's voice report (a playtest instrument, `VOICE_REPORT_ADAPTATION`), forwarded
   * to the game's process at its own `/dev/voice-report` -- which judges it as it judges a local page's (its 400, 409,
   * 429, 204, relayed). The door refuses first: off 404, not a POST 405, another page's Origin 403, a body past
   * `VOICE_REPORT_BODY_MAX_BYTES` 413 (declared, or as it streams: counted `body`), no such game 404, the process gone 502
   * (counted `upstream`), silent past the wait 504. Forwarded with exactly one `X-Forwarded-For` -- the door's reading of
   * the client, first -- and the page's `Origin`, `Content-Type` and `Content-Length`; no other header of the page's.
   */
  /** SA-7d's forward, LATER 62's too: one development report's kind -- its switch, its route at the process, its bound. */
  interface DevReportKind { on: () => boolean; path: string; max: number; what: string }
  const VOICE_REPORT_KIND: DevReportKind = { on: () => o.voiceReport === true, path: VOICE_REPORT_PATH, max: VOICE_REPORT_BODY_MAX_BYTES, what: 'voice report' };
  const CLOSE_REPORT_KIND: DevReportKind = { on: () => o.closeReport === true, path: CLOSE_REPORT_PATH, max: CLOSE_REPORT_BODY_MAX_BYTES, what: 'close report' };

  function devReport(req: IncomingMessage, res: ServerResponse, game: number, address: string, kind: DevReportKind): void {
    const end = (status: number): void => {
      if (res.headersSent) return;
      res.writeHead(status, { 'cache-control': 'no-store' });
      res.end();
    };
    if (!kind.on()) { end(404); return; }
    if (req.method !== 'POST') { end(405); return; }
    const origin = req.headers.origin;
    if (origins.size > 0 && typeof origin === 'string' && !origins.has(origin)) { refused.origin++; end(403); return; }
    if (Number(req.headers['content-length'] ?? 0) > kind.max) { refused.body++; end(413); return; }
    const port = routes.get(game);
    if (port === undefined) { end(404); return; }
    // the review's F1: the reports in flight, an address's and in all, before an upstream connection is opened
    const cap = o.voiceReportsInFlight ?? DOOR_VOICE_REPORTS_IN_FLIGHT_ADAPTATION;
    if (reportsInFlight >= cap.total || (reportsByAddress.get(address) ?? 0) >= cap.perAddress) { refused.in_flight++; end(503); return; }
    reportsInFlight++;
    reportsByAddress.set(address, (reportsByAddress.get(address) ?? 0) + 1);
    let held = true;
    const letGo = (): void => {
      if (!held) return;
      held = false;
      reportsInFlight--;
      const n = (reportsByAddress.get(address) ?? 1) - 1;
      if (n > 0) reportsByAddress.set(address, n); else reportsByAddress.delete(address);
    };
    res.once('close', letGo);
    const headers: Record<string, string> = {};
    if (address !== '') headers['x-forwarded-for'] = address;                // first: the door's reading of the client
    if (typeof origin === 'string') headers['origin'] = origin;
    const type = req.headers['content-type'];
    if (typeof type === 'string') headers['content-type'] = type;
    const length = req.headers['content-length'];
    if (typeof length === 'string') headers['content-length'] = length;
    const up = forwardTo({ host: '127.0.0.1', port, method: 'POST', path: kind.path, headers }, (answer) => {
      answer.resume();
      clearTimeout(wait);
      end(answer.statusCode ?? 502);
    });
    const wait = setTimeout(() => { end(504); up.destroy(); }, o.voiceReportWaitMs ?? DOOR_VOICE_REPORT_WAIT_MS_ADAPTATION);
    wait.unref();
    up.on('error', () => {
      clearTimeout(wait);
      if (res.headersSent) return;
      refused.upstream++;
      o.log({ level: 'warn', msg: `door: the game's process did not answer a ${kind.what}`, game, port, address });
      end(502);
    });
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= kind.max) { up.write(c); return; }
      if (res.headersSent) return;
      refused.body++;
      clearTimeout(wait);
      end(413);
      up.destroy();
    });
    req.on('end', () => { if (size <= kind.max) up.end(); });
    // the review's F1: a page that goes before its body is in lets the process go at once, not at the wait
    req.on('close', () => { if (!req.complete) { clearTimeout(wait); up.destroy(); letGo(); } });
  }

  function metrics(): string {
    const lines = [
      `s2u_door_routes ${routes.size}`, `s2u_door_sockets ${sockets}`, `s2u_door_addresses ${perAddress.size}`,
      ...DOOR_REFUSALS.map((r) => `s2u_door_refused_total{reason="${r}"} ${refused[r]}`),
      ...DOOR_LIMITS.map((l) => `s2u_door_limit_total{limit="${l}"} ${refused[l]}`),
      `s2u_host_games_hung ${readHung ? readHung() : 0}`,           // WM-43a: the watchdog's hung match processes
    ];
    return `${lines.join('\n')}\n`;
  }

  const sweep = setInterval(() => buckets.sweep(), 1000);
  sweep.unref();
  // The ad6e4de827 review's close: a failed listen is told by its code alone -- Node's message holds the
  // address and port asked for (DOOR_HOST, the operator's own) -- and the start line by `bindScope` and the port, never the host.
  await new Promise<void>((resolve, reject) => {
    const failed = (e: NodeJS.ErrnoException): void => {
      const code = e.code ?? 'EUNKNOWN';
      reject(Object.assign(new Error(`door: listen failed: ${code}`), { code }));
    };
    http.once('error', failed);
    http.listen(o.port, o.host, () => { http.off('error', failed); resolve(); });
  });
  const a = http.address();
  const port = typeof a === 'object' && a ? a.port : o.port;
  o.log({ level: 'info', msg: 'door listening', port, bind: bindScope(typeof a === 'object' && a ? a.address : o.host), origins: origins.size, cloudflareRanges: o.cloudflare ? 'override' : 'built-in' });

  return {
    port,
    route(game, to) {
      if (!Number.isSafeInteger(game) || game <= 0) throw new Error(`not a game id: ${game}`);
      if (!Number.isInteger(to) || to < 1 || to > 65535) throw new Error(`not a port: ${to}`);
      endedGames.delete(game);
      routes.set(game, to);
    },
    ended(game) {
      routes.delete(game);
      endedGames.delete(game);
      endedGames.add(game);
      while (endedGames.size > endedMax) endedGames.delete(endedGames.values().next().value as number);
    },
    routeRoom(room, to) {
      if (!ROOM_PATH.test(`/r/${room}`)) throw new Error(`not a standing room: ${room}`);
      if (!Number.isInteger(to) || to < 1 || to > 65535) throw new Error(`not a port: ${to}`);
      roomRoutes.set(room, to);
    },
    roomEnded(room) { roomRoutes.delete(room); },
    drain() { draining = true; },
    placeable(value) { placeable = value; },
    linked(value) { linked = value; },
    outboxFailing(value) { outboxFails = value; },
    linkState(read) { readLink = read; },
    outboxDepth(read) { readDepth = read; },
    gamesHung(read) { readHung = read; },
    tunnelState(read) { readTunnel = read; },
    allow(list) {
      origins.clear();
      for (const origin of list) origins.add(origin);
    },
    stats: () => {
      let buffered = 0;
      for (const l of links) buffered += l.client.writableLength + l.client.readableLength + l.up.writableLength + l.up.readableLength;
      return { routes: routes.size, rooms: roomRoutes.size, sockets, addresses: perAddress.size, upgrades: open.size, buffered, refused: { ...refused } };
    },
    async stop() {
      clearInterval(sweep);
      const closed = new Promise<void>((resolve) => http.close(() => resolve()));
      const gone = [...open].map((c) => (c.closed ? Promise.resolve() : new Promise<void>((resolve) => c.once('close', () => resolve()))));
      for (const l of [...links]) l.up.destroy();
      for (const c of [...open]) c.destroy();
      await Promise.all(gone);
      http.closeAllConnections();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await closed;
    },
  };
}

