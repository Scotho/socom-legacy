import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { AssetSource } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import type { Conn } from './room';
import { healthBuild, MatchServer, parseDrainMaxMs, type MapSeat, type StandingGuest, type StandingSeats } from './server';
import { envLimits } from './limits';
import { installLastResort } from './lastResort';
import { NO_SEAT_EXTENSION } from './seatExtension';
import { BOOT_WAIT_MS, LOOPBACK_BINDS } from './binds';                   // SA-12c P0: never the entry `main.ts`
import { ipcPipe, STANDING_ROOM_KEY, type DownMessage, type PipeEnd, type StandingStatus, type UpMessage } from './pipe';
import { NOT_LOGGED_IN, parsePublicKeys, verifyRoomToken, type VerifyKeys } from './ticket';
import { KeyWaits, tokenKid } from './keyWait';

/**
 * SA-7h (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R14, SA.R18; the seat's answers of 2026-10-19):
 * **a standing room's process** -- the test room's map room (`?mp`: one classic room a map, the match server's own
 * `Room`, today's maps' rooms), run on a host instead of central, started by the host's supervisor at its boot
 * (`STANDING_MAPS`, `packages/host/src/supervisor.ts`) and living as long as it does.
 *
 * - Its life: the pipe's first message is `bootStanding` (the room's key `MP<n>/classic`, its host's id, central's key
 *   document, the issuer); central's page origins replaced at each later welcome of its host (`origins`, the review's F3); the boot's disc reads and the map's room loaded, then the listener and `standingReady { room, port }`; its
 *   state up as `standing` when it changes (read each `STANDING_STATUS_MS`); a drain (down, SIGTERM or SIGINT) lets a
 *   running round finish and stops, exit 0; a second stops at once; the pipe gone, the stop and exit 0. No boot within
 *   `BOOT_WAIT_MS`: exit 2. A map that will not load: exit 0 and no ready (the supervisor sees it exit).
 * - Its seats (`ServerOptions.standing`): every hello is seated by its **room token** alone (central's
 *   `POST /lobby/room-pass`, checked offline here, `verifyRoomToken`, for this room on this host -- the review's F2): a signed-in account's under its account and name
 *   (one seat an account in this room, its second socket the first's takeover, HARD-SEAT's rule), held up the pipe by the
 *   room's key (`roomHeld`, `roomReleased`: SA.R18's custody, central's `admitsRoom`); a typed-name guest's under the
 *   token's name with no account and no hold (OT.R55's guests are the forge's only, FG.R21); no token, a login ticket,
 *   another room's token, a game token or a replay grant: refused 4003 before any seat. A token by a key this process does
 *   not hold yet asks for the document again (`keysWanted`, at most once a `KEYS_WANTED_MIN_MS`) and (SA-29's review F1,
 *   `keyWait.ts`) is held for it up to `HELLO_HOLD_MS_ADAPTATION`, then seated by it or refused; the page's retry asks a
 *   fresh pass. Central's refusal of a hold (`roomRefused`) closes that account's sockets 4003.
 * - Never counted: the server has no game bridge (no `games`: a round's result goes nowhere, SA-8b's intake refuses a
 *   result of no placed game anyway) and records no replay (no `replays`: SA.R24, a standing room's never reported).
 *
 * **Product track, an adaptation** (OT.R27: no original had community hosts). The room is today's map room, untouched:
 * `room.ts`, `gameLobby.ts` and their behaviour are not changed here.
 */

/** An adaptation: how often the room's state is read for its `standing` report (sent only when it changed). */
export const STANDING_STATUS_MS = 1000;

/** An adaptation (as `game.ts`'s): the least time between two asks for the key document on an unknown key id. */
const KEYS_WANTED_MIN_MS = 10_000;

export interface StandingProcessOptions {
  env: Readonly<Record<string, string | undefined>>;
  pipe: PipeEnd<UpMessage, DownMessage>;
  log: (entry: Record<string, unknown>) => void;
  exit: (code: number) => void;
  /** The disc; `SOCOM_DISC`'s directory unless a test hands its own. */
  source?: AssetSource;
  now?: () => number;
  bootWaitMs?: number;
  /** The one-second timers (the rates' reset, the status); `setInterval` unless a test drives them. */
  every?: (ms: number, f: () => void) => { stop(): void };
}

export interface StandingProcess {
  server: MatchServer;
  room: string;
  port: number;
  /** The drain (`drain` down, a signal); a second call stops at once. */
  drain(): void;
}

const num = (v: string | undefined, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** The seats of one standing room, by its room token (`StandingSeats`), and their holds up the pipe. */
class Seats implements StandingSeats {
  private readonly sessions = new Map<number, string>();
  private readonly conns = new Map<number, Set<Conn>>();
  private keysAskedAt = -Infinity;
  private readonly waits = new KeyWaits();
  private held: VerifyKeys;

  constructor(private readonly o: { room: string; host: string; iss: string; keys: VerifyKeys; now: () => number; up: (m: UpMessage) => void }) {
    this.held = o.keys;
  }

  /** The keys the room's tokens verify by. SA-29's review F1: a new document releases the hellos held for its keys. */
  get keys(): VerifyKeys { return this.held; }
  set keys(keys: VerifyKeys) { this.held = keys; this.waits.check(); }

  /**
   * SA-29's review F1: a hello whose token names a key not held here (central rotated) waits for it -- the document asked
   * again (`keysWanted`) -- up to `HELLO_HOLD_MS_ADAPTATION`; null when there is nothing to wait for.
   */
  awaitKey(token: unknown): Promise<void> | null {
    const kid = tokenKid(token);
    if (kid === null || this.held.keys.has(kid)) return null;
    this.unknownKey(token);
    return this.waits.wait(() => this.held.keys.has(kid));
  }

  seat(token: unknown, where: string): MapSeat | StandingGuest | { refused: string } {
    if (where !== this.o.room) return { refused: NOT_LOGGED_IN };
    const claims = verifyRoomToken(token, this.keys, this.o.now(), { room: this.o.room, iss: this.o.iss, host: this.o.host });   // F2: this host's room
    if ('refused' in claims) {
      if (claims.refused === NOT_LOGGED_IN) this.unknownKey(token);
      return { refused: claims.refused };
    }
    if (claims.acct === undefined) return { guestName: claims.name };
    const account = claims.acct;
    let session = this.sessions.get(account);
    if (!session) { session = randomBytes(16).toString('base64url'); this.sessions.set(account, session); }
    let mine: Conn | null = null;
    return {
      name: claims.name, accountId: account, session,
      seated: (conn) => {
        mine = conn;
        let set = this.conns.get(account);
        if (!set) { set = new Set(); this.conns.set(account, set); this.o.up({ t: 'roomHeld', room: this.o.room, account }); }
        set.add(conn);
      },
      left: () => {
        const set = this.conns.get(account);
        if (!mine || !set?.delete(mine)) return;
        if (set.size > 0) return;
        this.conns.delete(account);
        this.o.up({ t: 'roomReleased', room: this.o.room, account, left: true });
      },
    };
  }

  /** The accounts seated now, ascending (the report's `seats`). */
  accounts(): number[] { return [...this.conns.keys()].sort((a, b) => a - b); }

  /** Central refused `account`'s hold here: its sockets closed (each one's close releases it). */
  refused(account: number, reason: string): void {
    for (const conn of [...this.conns.get(account) ?? []]) conn.close(4003, reason);
  }

  /** A token refused for a key this process does not hold: the document asked again, at most once a `KEYS_WANTED_MIN_MS`. */
  private unknownKey(token: unknown): void {
    const kid = tokenKid(token);
    if (kid === null || this.keys.keys.has(kid)) return;
    const now = this.o.now();
    if (now - this.keysAskedAt < KEYS_WANTED_MIN_MS) return;
    this.keysAskedAt = now;
    this.o.up({ t: 'keysWanted', kid });
  }
}

/**
 * Boots the standing room from the pipe's `bootStanding` and runs it; resolves once it listens (`standingReady` sent), or
 * null when it could not start (exit called: 2 for a bad bind, a missing disc, no boot or a bad one; 0 after a map that
 * would not load).
 */
export async function startStandingProcess(o: StandingProcessOptions): Promise<StandingProcess | null> {
  const env = o.env;
  const drainMax = parseDrainMaxMs(env['DRAIN_MAX_MS']);
  if (typeof drainMax !== 'number') {
    o.log({ level: 'fatal', msg: drainMax.error });
    o.exit(2);
    return null;
  }
  const now = o.now ?? Date.now;
  const bind = env['HOST'] ?? '127.0.0.1';
  if (env['TRUST_PROXY'] === '1' && !LOOPBACK_BINDS.includes(bind)) {
    o.log({ level: 'fatal', msg: `TRUST_PROXY=1 needs HOST to be the loopback address 127.0.0.1 or ::1; HOST=${bind} -- set HOST=127.0.0.1 or unset TRUST_PROXY` });
    o.exit(2);
    return null;
  }
  const disc = env['SOCOM_DISC'];
  if (!o.source && !disc) {
    o.log({ level: 'fatal', msg: 'SOCOM_DISC is not set: the directory that holds RUN/' });
    o.exit(2);
    return null;
  }
  const source = o.source ?? new FsAssetSource(disc!);
  let seats: Seats | null = null;
  let running: StandingProcess | null = null;
  let stopNow: (() => void) | null = null;
  let drainsAsked = 0;
  const early: DownMessage[] = [];
  const boot = await new Promise<Extract<DownMessage, { t: 'bootStanding' }> | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), o.bootWaitMs ?? BOOT_WAIT_MS);
    let booted = false;
    o.pipe.onMessage((m) => {
      if (m === null) { o.log({ level: 'warn', msg: 'a malformed message on the pipe: ignored' }); return; }
      if (!booted) {
        if (m.t !== 'bootStanding') { o.log({ level: 'warn', msg: 'a message before the boot: ignored', t: m.t }); return; }
        booted = true;
        clearTimeout(timer);
        resolve(m);
        return;
      }
      if (m.t === 'bootStanding') { o.log({ level: 'warn', msg: 'a second boot: ignored' }); return; }
      if (m.t === 'drain') { if (running) running.drain(); else drainsAsked++; return; }
      // SA-43c Part 2: the host's restart notice to every seat, once the room listens (its `standingReady` sent after
      // `running` is set: the supervisor's re-tell there lands, LATER 261 -- the room keeps it for each later welcome, with
      // a lead's `restartAt`); before it, no seat to tell: dropped
      if (m.t === 'system') { running?.server.tellSystem(m.severity, m.text, m.restartAt); return; }
      if (seats && running) down(m); else early.push(m);
    });
    o.pipe.onClose(() => {
      if (!booted) { clearTimeout(timer); resolve(null); return; }
      if (stopNow) stopNow(); else o.exit(0);
    });
  });
  if (!boot) {
    o.log({ level: 'fatal', msg: 'no boot on the pipe: nothing to run' });
    o.exit(2);
    return null;
  }
  const room = boot.room;
  const stem = STANDING_ROOM_KEY.exec(room)![1]!;
  const log = (entry: Record<string, unknown>): void => o.log({ room, ...entry });
  /** A message down once the room listens: the key document, central's refusal of a hold; anything else ignored. */
  const down = (m: DownMessage): void => {
    if (m.t === 'keys') {
      try { if (seats) seats.keys = parsePublicKeys(m.keys); } catch { log({ level: 'warn', msg: 'a key document that does not read: kept the one held' }); }
      return;
    }
    if (m.t === 'roomRefused') { if (m.room === room) seats?.refused(m.account, m.reason); return; }
    if (m.t === 'origins') { server.allowOrigins(m.origins); log({ level: 'info', msg: 'origins replaced', count: m.origins.length }); return; }   // F3
    log({ level: 'warn', msg: 'a message a standing room does not take: ignored', t: m.t });
  };
  let keys: VerifyKeys;
  try { keys = parsePublicKeys(boot.keys); } catch {
    log({ level: 'fatal', msg: 'the boot\'s key document does not read' });
    o.exit(2);
    return null;
  }
  const s = new Seats({ room, host: boot.host, iss: boot.iss, keys, now, up: (m) => o.pipe.send(m) });
  seats = s;
  const allowedOrigins = (env['ALLOWED_ORIGINS'] ?? '').split(',').map((x) => x.trim()).filter((x) => x !== '');
  const server = new MatchServer({
    // #421 review F6: a standing room is classic (`STANDING_MAPS` keys `MP<n>/classic`; standing respawn rooms are LATER
    // 313) -- so a respawn ask (OT.R71) is served this classic room, as before, never keyed to a room it cannot seat.
    source, port: num(env['PORT'], 0), host: bind, maps: [stem], rules: 'classic', respawnRules: false, standing: s,
    seal: env['S2U_SNAPSHOT_SEAL'] === '1', sealRequired: env['S2U_SEAL_REQUIRED'] === '1',   // THE SNAPSHOT SEAL's switches (a browser adaptation): on only by the owner's act at a deploy
    build: healthBuild({ RELEASE_NAME: env['RELEASE_NAME'], GIT_COMMIT: env['GIT_COMMIT'] }),
    room: { idleKickMs: num(env['IDLE_KICK_MS'], 240_000), serverName: env['SERVER_NAME'], combatReport: env['COMBAT_REPORT'] === '1' },
    trustProxy: env['TRUST_PROXY'] === '1', log, allowedOrigins,
    limits: envLimits({ SOCKETS_PER_ADDRESS: env['SOCKETS_PER_ADDRESS'] }), metricsToken: env['METRICS_TOKEN'] || undefined,
  });
  try {
    await server.load();
    await server.mapRoom(stem, 'classic');                               // the map loaded before the listener (SA.R6's warm room)
  } catch (e) {
    log({ level: 'error', msg: 'the standing room did not start', error: e instanceof Error ? e.constructor.name : typeof e });
    o.exit(0);
    return null;
  }
  let stopping = false;
  let timers: { stop(): void }[] = [];
  const finish = (code: number): void => {
    if (stopping) return;
    stopping = true;
    for (const t of timers) t.stop();
    void server.stop().then(() => { log({ level: 'info', msg: 'stopped', code }); o.exit(code); });
  };
  stopNow = () => finish(0);
  const port = await server.start();
  let last = '';
  const status = (): void => {
    void server.mapRoom(stem, 'classic').then((r) => {
      const st = r.stats();
      const report: StandingStatus = { room, map: stem, rules: 'classic', round: st.round, players: st.players, spectators: st.spectators, seats: s.accounts() };
      const text = JSON.stringify(report);
      if (text === last || stopping) return;
      last = text;
      o.pipe.send({ t: 'standing', room: report });
    }, () => undefined);
  };
  const every = o.every ?? ((ms, f) => { const t = setInterval(f, ms); t.unref(); return { stop: () => clearInterval(t) }; });
  timers = [every(1000, () => server.resetRates()), every(STANDING_STATUS_MS, status)];
  let draining = false;
  running = {
    server, room, port,
    drain: () => {
      if (draining) { log({ level: 'warn', msg: 'stopping now' }); finish(0); return; }
      draining = true;
      log({ level: 'info', msg: 'draining' });
      void server.drain(drainMax).then(() => finish(0));
    },
  };
  o.pipe.send({ t: 'standingReady', room, port });
  for (const m of early.splice(0)) down(m);
  for (let i = 0; i < Math.min(drainsAsked, 2); i++) running.drain();
  return running;
}

/** The process's own entry: run by the supervisor's `fork` (`tsx src/standing.ts`), never on import. */
async function main(): Promise<void> {
  const log = (entry: Record<string, unknown>): void => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
  installLastResort(log);
  const pipe = ipcPipe(process, NO_SEAT_EXTENSION);
  if (!pipe) {
    log({ level: 'fatal', msg: 'no IPC channel: a standing room is started by its supervisor (fork)' });
    process.exit(2);
  }
  const running = await startStandingProcess({ env: process.env, pipe, log, exit: (code) => process.exit(code) });
  if (!running) return;
  process.on('SIGTERM', () => running.drain());
  process.on('SIGINT', () => running.drain());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
