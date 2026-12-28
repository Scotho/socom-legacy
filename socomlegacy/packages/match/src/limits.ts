import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * The match server's own flood limits (HARD-FLOOD under OT.R26:
 * an open owner decision takes its stated default as a named constant). Server policy with no original: the console
 * spoke to Sony's servers, whose limits are unobservable (research 155 §9). The numbers are D9 (a)'s starting points,
 * "chosen for a small public server, not measured" -- each a `_PLACEHOLDER` listed in an unpublished note, to be revised
 * after the load test of §10 or replaced by the owner's (D9 (b)). Every refusal is counted (`LimitCounters`) and shown
 * on /metrics as `s2u_limit_total{limit="..."}`.
 */

/** D9 (a): WebSocket connections open from one address at once ("a household with a few players and their reconnects"). */
export const D9_SOCKETS_PER_ADDRESS_PLACEHOLDER = 8;
/** D9 (a): WebSocket connections open in all ("three rooms of 48 places, with room for the list's games"). */
export const D9_SOCKETS_TOTAL_PLACEHOLDER = 512;
/** D9 (a): bytes held unsent for one connection (`ws.bufferedAmount`) before it is closed: 1 MiB. */
export const D9_SEND_BACKLOG_BYTES_PLACEHOLDER = 1024 * 1024;
/** D9 (a): HTTP requests a second from one address, every path (the services' included). */
export const D9_HTTP_RATE_PER_S_PLACEHOLDER = 20;
/** D9 (a): the burst an address may run up above the rate. */
export const D9_HTTP_BURST_PLACEHOLDER = 40;
/**
 * Sprint 20, SVC-20b-relay (W20.R7; constraint 7; research 225 §4, §6): the bytes a listener's socket may hold unsent
 * (`bufferedAmount`) before a voice frame toward it is skipped -- never queued, never a close (`sendLossy`). 16 KiB is
 * 0.4-0.55 s of a full room's snapshot stream (29.6 KB/s for a 16-seat player, 42.5 KB/s for a 24-seat
 * spectator, research 224 §3), past which a frame would play that late. The snapshots' close stays at
 * `D9_SEND_BACKLOG_BYTES_PLACEHOLDER`.
 */
export const VOICE_BACKLOG_SKIP_PLACEHOLDER = 16 * 1024;
/**
 * A request body's declared size past which the request is refused 413 before any handler reads it: the services' own
 * bound (`accountHttp.ts` `readBody`'s 4096, which also drops an undeclared, chunked body past it). Not a D9 number and
 * no placeholder: the bound the tree already held, now checked at the door too.
 */
export const HTTP_BODY_BYTES = 4096;
/**
 * A game's or a briefing room's password tries (an unpublished note: "one small request-rate limiter used by every
 * HTTP endpoint, a game's password tries included"; research 154 §10's owed limit; HARD-FLOOD-2 under OT.R26). Wrong
 * tries are counted per address and per world in GAME_PASSWORD_WINDOW_MS_PLACEHOLDER; past either count a try that
 * carries a password is refused before it is compared (`PasswordTries`, `lobbyHttp.ts`), so a private game's password
 * cannot be guessed at speed from one machine (10 tries in 15 minutes) or from many (30 a world). Not D9 numbers (D9
 * names none for them): the login's own shape (LOGIN_ATTEMPTS_PLACEHOLDER, 10 in 15 minutes, `accounts.ts`) for the
 * address, three addresses' worth for the world. Stand-ins.
 */
export const GAME_PASSWORD_TRIES_PER_ADDRESS_PLACEHOLDER = 10;
/** Wrong password tries against one game or room, from any addresses, in the window (see the address's count). */
export const GAME_PASSWORD_TRIES_PER_WORLD_PLACEHOLDER = 30;
/** The password tries' window, from a key's first wrong try: the login limit's 15 minutes. */
export const GAME_PASSWORD_WINDOW_MS_PLACEHOLDER = 15 * 60 * 1000;

/**
 * The HTTP server's timeouts (an unpublished note's "HTTP timeouts: Node's defaults" row; slowloris). A server policy with
 * no original and no D9 number: every request here is a small JSON body (`HTTP_BODY_BYTES`) or a GET, so an honest
 * client sends its headers in well under a second; the bounds leave a slow mobile link ten times that. Node checks them
 * every `HTTP_TIMEOUT_CHECK_MS` (its own default is 30 s). An upgraded WebSocket leaves the HTTP parser and is bound by the
 * hello's wait and the heartbeat instead (`server.ts`).
 */
export const HTTP_HEADERS_TIMEOUT_MS = 10_000;
/** The whole request, headers and body, from the connection's first byte: a body trickled a byte at a time ends here (408). */
export const HTTP_REQUEST_TIMEOUT_MS = 15_000;
/** An idle kept-alive connection between two requests: Node's own default, now stated. */
export const HTTP_KEEP_ALIVE_TIMEOUT_MS = 5_000;
/** How often Node sweeps connections for the two request timeouts (`connectionsCheckingInterval`). */
export const HTTP_TIMEOUT_CHECK_MS = 1_000;

/** Wrong tries counted per key in a window: the window starts at a key's first wrong try (as `accounts.ts`'s limit). */
export class PasswordTries {
  private readonly tries = new Map<string, { failures: number; since: number }>();
  private lastPrune = -Infinity;

  constructor(
    private readonly window: number = GAME_PASSWORD_WINDOW_MS_PLACEHOLDER,
    private readonly now: () => number = Date.now,
  ) {}

  /** Whether `key` has `limit` wrong tries in its window. */
  limited(key: string, limit: number): boolean {
    const t = this.tries.get(key);
    if (t && this.now() - t.since > this.window) this.tries.delete(key);
    return (this.tries.get(key)?.failures ?? 0) >= limit;
  }

  /** One wrong try against each key. Once a window, every key whose window has ended is forgotten (the map stays bounded). */
  fail(...keys: string[]): void {
    const now = this.now();
    if (now - this.lastPrune > this.window) {
      for (const [k, t] of this.tries) if (now - t.since > this.window) this.tries.delete(k);
      this.lastPrune = now;
    }
    for (const key of keys) {
      const t = this.tries.get(key);
      if (t && now - t.since <= this.window) t.failures++;
      else this.tries.set(key, { failures: 1, since: now });
    }
  }

  get size(): number { return this.tries.size; }
}

/** What `proxyStartCheck` reads of the environment. */
export interface ProxyEnv { TRUST_PROXY?: string | undefined; DATA_DIR?: string | undefined; MP_DOMAIN?: string | undefined; ALLOWED_ORIGINS?: string | undefined }

/** A host no public front door serves: the loopback, or a name under RFC 6761's reserved `.localhost`, `.test`, `.invalid`. */
const LOCAL_HOST = /^(?:localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|\[::1\]|.+\.(?:localhost|test|invalid))$/i;

/**
 * The start-up check for `TRUST_PROXY` (an unpublished note; research 132 §6 (b); HARD-FLOOD-2). The server speaks plain
 * HTTP only, so the environment names a proxy in front when it holds `MP_DOMAIN` (the name the deploy's Caddy serves,
 * passed by compose's `env_file`) or an `ALLOWED_ORIGINS` page origin on `https://` at a host that is not the loopback
 * or a reserved test name (`.test`, `.localhost`, `.invalid`: the tests' `https://play.redotcom.test`)
 * (a page served over TLS can call only a TLS endpoint, and only a front door gives this server one). With a proxy named
 * and `TRUST_PROXY` unset, every client has the proxy's address: one player's ten wrong passwords lock every login, one
 * vote ban bans all, 8 sockets and 20 requests a second are the whole server's. So:
 * - services mounted (`DATA_DIR`): **refused** -- the logins and creations would lock everyone out (§6.8's table);
 * - no service: a loud **warning** at start (the maps' rooms run; the vote ban and the flood limits still misfire);
 * - any other `TRUST_PROXY` value (`true`, `yes`): refused by its value, whatever else is set;
 * - `TRUST_PROXY=1`, or an explicit `TRUST_PROXY=0` (clients reach the port directly), or no proxy named (local
 *   development: an `http://` or loopback origin): ok.
 * The first-header warning (`proxy header without TRUST_PROXY`, `server.ts`) stays for a proxy the environment does not name.
 */
export function proxyStartCheck(env: ProxyEnv): { action: 'ok' } | { action: 'warn' | 'refuse'; msg: string } {
  if (env.TRUST_PROXY === '1' || env.TRUST_PROXY === '0') return { action: 'ok' };
  // Any other value is no setting the server reads (`main.ts` trusts the header on '1' only): refused by its value.
  if (env.TRUST_PROXY !== undefined && env.TRUST_PROXY !== '') return { action: 'refuse', msg: `TRUST_PROXY must be 1 or 0 (got '${env.TRUST_PROXY}')` };
  const publicTls = (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).some((o) => {
    try {
      const u = new URL(o);
      return u.protocol === 'https:' && !LOCAL_HOST.test(u.hostname);
    } catch {
      return false;
    }
  });
  const named = (env.MP_DOMAIN ?? '').trim() !== '' ? 'MP_DOMAIN' : publicTls ? 'an https ALLOWED_ORIGINS' : null;
  if (named === null) return { action: 'ok' };
  const msg = `${named} names a proxy in front but TRUST_PROXY is unset: every client would share the proxy's address. Set TRUST_PROXY=1 behind a proxy, or TRUST_PROXY=0 when clients reach the port directly`;
  return { action: env.DATA_DIR ? 'refuse' : 'warn', msg };
}

/** A connection closed for holding more than the backlog unsent (RFC 6455 7.4.1: 1008, policy violation). */
export const SEND_BACKLOG_CLOSE = { code: 1008, reason: 'send backlog' } as const;
/** A connection past the socket caps that got in before the upgrade's check (1013: try again later). */
export const SOCKETS_FULL_CLOSE = { code: 1013, reason: 'too many connections' } as const;

/** The limits a server applies (`ServerOptions.limits` overrides any; the tests shrink them). */
export interface FloodLimits {
  socketsPerAddress: number;
  socketsTotal: number;
  sendBacklog: number;
  httpRate: number;
  httpBurst: number;
  httpBody: number;
}

export const DEFAULT_LIMITS: Readonly<FloodLimits> = {
  socketsPerAddress: D9_SOCKETS_PER_ADDRESS_PLACEHOLDER,
  socketsTotal: D9_SOCKETS_TOTAL_PLACEHOLDER,
  sendBacklog: D9_SEND_BACKLOG_BYTES_PLACEHOLDER,
  httpRate: D9_HTTP_RATE_PER_S_PLACEHOLDER,
  httpBurst: D9_HTTP_BURST_PLACEHOLDER,
  httpBody: HTTP_BODY_BYTES,
};

/**
 * What each counter counts:
 * - `sockets_address`, `sockets_total`: an upgrade refused 503 (or a connection closed 1013) past the socket caps;
 * - `send_backlog`: a connection closed 1008 for its unsent backlog;
 * - `frame_size`: a frame over `MAX_PAYLOAD`, its connection closed 1009 by `ws`;
 * - `frame_rate`: a frame past the per-second rate, or malformed (a strike); `rate_close`: a connection closed 4005;
 * - `http_rate`: a request refused 429, or an upgrade refused 503 (NET-STORE: an upgrade takes the same bucket); `http_body`: one refused 413;
 * - `upgrade_origin`: an upgrade refused 403 for its `Origin` (LATER 110: after it took the request bucket; its log line once a window);
 * - `watcher_idle`: a watcher closed for its silence (`Room.takeWatcherIdle`);
 * - `metrics`: a /metrics request refused 403;
 * - VOICE-LATE (research 226 §3.2; the owner's playtest of 2026-10-10/11 -- counters, a playtest instrument, so a run
 *   tells the relay's drops from the page's lateness; each also in the server's once-a-second `voice` log line):
 *   `voice_skip`, a voice frame not sent to a listener whose socket held past `VOICE_BACKLOG_SKIP_PLACEHOLDER`
 *   (`sendLossy`, counted by the room); `voice_bucket`, a frame past its sender's bucket (`room.ts`
 *   `VOICE_FRAMES_PER_S_PLACEHOLDER`); `voice_rate`, a voice frame among the binary frames past the socket's rate
 *   (`server.ts` `RATE.binary`; counted in `frame_rate` too).
 */
export const LIMITS = [
  'sockets_address', 'sockets_total', 'send_backlog', 'frame_size', 'frame_rate', 'rate_close', 'http_rate', 'http_body', 'upgrade_origin', 'watcher_idle', 'metrics',
  'voice_skip', 'voice_bucket', 'voice_rate',
] as const;
export type Limit = typeof LIMITS[number];
export type LimitCounters = Record<Limit, number>;

/**
 * The limits the environment overrides (`main.ts`): `SOCKETS_PER_ADDRESS`, a test-only knob for a load test from one
 * machine (`tools/mp-bots.ts` against a running server; `deploy/env.example`). Anything but a positive integer is
 * ignored and D9's 8 stands.
 */
export function envLimits(env: { SOCKETS_PER_ADDRESS?: string | undefined }): Partial<FloodLimits> {
  const v = env.SOCKETS_PER_ADDRESS;
  return v !== undefined && /^[1-9]\d*$/.test(v) ? { socketsPerAddress: Number(v) } : {};
}

export function limitCounters(): LimitCounters {
  return Object.fromEntries(LIMITS.map((l) => [l, 0])) as LimitCounters;
}

/** A token bucket per key (an address): `burst` at most, refilled at `rate` a second. */
export class RateBuckets {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor(private readonly rate: number, private readonly burst: number, private readonly now: () => number = () => performance.now()) {}

  /** One request from `key`: true when it is let through. */
  take(key: string): boolean {
    const now = this.now();
    const b = this.buckets.get(key) ?? { tokens: this.burst, at: now };
    b.tokens = Math.min(this.burst, b.tokens + ((now - b.at) / 1000) * this.rate);
    b.at = now;
    this.buckets.set(key, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  /** Forgets every bucket that has refilled (`MatchServer.resetRates`, once a second): the map stays the live set. */
  sweep(): void {
    const now = this.now();
    for (const [key, b] of this.buckets) if (b.tokens + ((now - b.at) / 1000) * this.rate >= this.burst) this.buckets.delete(key);
  }

  get size(): number { return this.buckets.size; }
}

/** What `sendBounded` needs of a socket (`ws`'s `WebSocket`). */
export interface BoundedSocket {
  readonly readyState: number;
  readonly OPEN: number;
  readonly bufferedAmount: number;
  send(frame: Uint8Array | string): void;
  close(code: number, reason: string): void;
}

/**
 * One frame to a connection, unless what it already holds unsent and the frame pass `max`: then nothing is sent and
 * the connection is closed (`SEND_BACKLOG_CLOSE`) -- a reader that stopped reading while still answering pings no
 * longer piles snapshots up in the server's memory (an unpublished note). The close frame queues behind the backlog;
 * `ws` destroys the socket when its close handshake times out. 'skipped': the socket was not open.
 */
export function sendBounded(socket: BoundedSocket, frame: Uint8Array | string, max: number): 'sent' | 'closed' | 'skipped' {
  if (socket.readyState !== socket.OPEN) return 'skipped';
  const size = typeof frame === 'string' ? Buffer.byteLength(frame) : frame.byteLength;
  if (socket.bufferedAmount + size > max) {
    socket.close(SEND_BACKLOG_CLOSE.code, SEND_BACKLOG_CLOSE.reason);
    return 'closed';
  }
  socket.send(frame);
  return 'sent';
}

/**
 * Sprint 20, SVC-20b-relay (W20.R7; constraint 7): one voice frame to a connection, unless what it already holds unsent
 * and the frame pass `max`: then it is skipped -- not queued, and the connection not closed (`sendBounded` closes; a
 * slow reader loses voice, never its seat). 'skipped' too when the socket is not open.
 */
export function sendLossy(socket: BoundedSocket, frame: Uint8Array, max: number): 'sent' | 'skipped' {
  if (socket.readyState !== socket.OPEN) return 'skipped';
  if (socket.bufferedAmount + frame.byteLength > max) return 'skipped';
  socket.send(frame);
  return 'sent';
}

/** The headers a proxy in front adds: a request carrying any came through one, whatever its peer. */
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip'];

const isLoopback = (address: string): boolean => {
  const a = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address;
  return a === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(a);
};

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

/**
 * Whether a /metrics request is answered (an unpublished note; HARD-FLOOD). With `token` (`METRICS_TOKEN`) set, only a
 * request bearing it (`Authorization: Bearer <token>`, compared in constant time), from anywhere. Without one, only the
 * loopback: the socket's own peer -- never `X-Forwarded-For`, whatever `TRUST_PROXY` says -- and no proxy header at all,
 * so a request a local proxy or tunnel forwards from outside is refused even though its peer is the loopback. Behind
 * compose the host's scrape arrives from the Docker bridge, not the loopback: it needs the token (`deploy/README.md`).
 */
export function metricsAllowed(req: { headers: Record<string, string | string[] | undefined>; socket: { remoteAddress?: string } }, token: string | undefined): boolean {
  if (token) {
    const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers['authorization'] ?? ''));
    return m !== null && timingSafeEqual(digest(m[1]!), digest(token));
  }
  if (PROXY_HEADERS.some((h) => req.headers[h] !== undefined)) return false;
  return isLoopback(req.socket.remoteAddress ?? '');
}
