import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { AssetSource } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import { onlineCreatorLayoutRefusal, parseLayout, settingsOf, type Layout } from '../../viewer/src/forge/layout';
import { ForgeBaseUnread, ForgeDoorsPastWire, ForgeLayoutTooLarge, ForgePlacedTooLarge } from './forgeSimMap';
import { FORGE_LOBBY_BARRED, FORGE_LOBBY_EMPTY_GRACE_MS, FORGE_LOBBY_IDLE_MS, FORGE_LOBBY_LOCKED, FORGE_NOT_THE_HOST, ForgeGame } from './forgeGame';
import { healthBuild, MatchServer, parseDrainMaxMs, type ForgeJoin, type MapSeat } from './server';
import { envLimits } from './limits';
import { installLastResort } from './lastResort';
import { NO_SEAT_EXTENSION } from './seatExtension';
import { BOOT_WAIT_MS, LOOPBACK_BINDS } from './binds';                   // SA-12c P0: never the entry `main.ts`
import { ipcPipe, type CloseReason, type DownMessage, type PipeEnd, type UpMessage } from './pipe';
import { NOT_LOGGED_IN, parsePublicKeys, verifyForgeToken, type ForgeTokenClaims, type VerifyKeys } from './ticket';
import { KeyWaits, tokenKid } from './keyWait';

/**
 * SA-7i P3 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R14; FG.R19, FG.R20, FG.R21, OT.R55): **a host's
 * forge process** -- one forge lobby placed on a host, started by its supervisor (`host/src/supervisor.ts`) as a game's
 * match process is, and ended with the lobby.
 *
 * - Its life: the pipe's first message is `bootForge` (the placement record, the layout's JSON the supervisor fetched at
 *   its digest, central's key document, the issuer, the host's id); the layout composed on this host's own disc
 *   (`MatchServer.makeForgeRoom`, FG.R20: never the disc's bytes over a wire, FG.R19) and its room driven by the one
 *   shared driver (`forgeGame.ts`); then the listener and `ready { port }`. A base the disc lacks: `bootFailed
 *   'base:<STEM>'` (central reads it as the base's refusal), a layout past its bounds `'layout'`, anything else `'map
 *   failed to load'`; exit 0.
 * - Its seats: every hello by its **forge token** alone (`verifyForgeToken`, for this game on this host; central's gates --
 *   the password's admission, the bars, a guest bound to its lobby -- passed at its signing): the account's seat under
 *   the token's name (an OT.R55 guest's negative id too), the token's `watch`, its `hostTicket` seating the lobby's host
 *   (the SEALs and the star, as the host ticket does in central's own lobbies) and its `lobbyHost` the host's account (the
 *   star back, never a side: SA-7i P5). After a hand-on here the old host's tokens (a 60 s life) prove nothing: no
 *   `hostTicket` holds (central's ticket is dead, FG-48c) and `lobbyHost` holds for the account it went to alone. No
 *   token, another game's or host's, any other type: refused 4003. A token by a key not held yet asks for the document again (`keysWanted`) and
 *   (SA-29's review F1, `keyWait.ts`) is held for it up to `HELLO_HOLD_MS_ADAPTATION`, then seated by it or refused.
 * - Its end: central's `gameEnded` (the lobby's close), the lobby empty past `FORGE_LOBBY_EMPTY_GRACE_MS` or idle past
 *   `FORGE_LOBBY_IDLE_MS` (the seat's answer 4 at SA-7i's step 1), a room that failed, the pipe gone, or a drain: every
 *   seat closed `FORGE_LOBBY_CLOSED`, `gameClosed` with its reason, the stop and exit 0.
 * - Uncounted (FG.R20): no game bridge and no replays -- nothing of a forge lobby is a result or a recording.
 *
 * - SA-7i P5: its state reported on a change (`forgeStatus`: players, the launch, the pre-match's state, each seat's
 *   account, creator and star, and a hand-on pending) for central's summary, `get` and kick; central's kick (`forgeKick`:
 *   the seat closed 4030, its account barred here, its next hello refused `FORGE_LOBBY_BARRED`).
 * - The review's re-check (the seat's call: central decides every placed lobby's hand-on): this driver never chooses a
 *   successor. The host's LEAVE (`forgeLeave`) or its socket's end clears the star and reports the seats in join order
 *   (`forgeHostLeft`); central chooses by the local driver's rule (`forgeSuccessor`) and answers `forgeHandOn` (a seat,
 *   or none), applied only while that seat sits, else reported again. **The named residual (the seat accepts it): a
 *   placed lobby is hostless for that round trip, and through an outage until its host's welcome; no seat holds the
 *   host's powers in it. The local lobby hands on at once: the outcomes are equal, the timing is not.**
 * - At its welcome the host is told each lobby's lock again; a clear is confirmed by its rev.
 * - A token's `hostTicket` seats as central's host-ticket hello (the SEALs and the star); its `lobbyHost` is the host's
 *   account, the star back only, never a side (the seat's call); after a hand-on here a create-ticket token is refused
 *   'not the host' (4003), as the local hello refuses the dead ticket, and an older host-account token proves nothing;
 *   a seat the ticket seated while the hand-on was pending is refused the same way once it is made (`ForgeGame`).
 *   Its `canHost` is read nowhere here: central's choice reads central's rule as of then.
 *
 * **Product track, an adaptation**; `room.ts`, `gameLobby.ts` and `forgeSimMap.ts` are not touched.
 */

/** The lobby's empty and idle bounds (the driver's, `forgeGame.ts`), as this process closes on them. */
export const FORGE_GAME_EMPTY_GRACE_MS = FORGE_LOBBY_EMPTY_GRACE_MS;
export const FORGE_GAME_IDLE_MS = FORGE_LOBBY_IDLE_MS;

/** An adaptation (as `game.ts`'s): the least time between two asks for the key document on an unknown key id. */
const KEYS_WANTED_MIN_MS = 10_000;

export interface ForgeProcessOptions {
  env: Readonly<Record<string, string | undefined>>;
  pipe: PipeEnd<UpMessage, DownMessage>;
  log: (entry: Record<string, unknown>) => void;
  exit: (code: number) => void;
  /** The disc; `SOCOM_DISC`'s directory unless a test hands its own. */
  source?: AssetSource;
  now?: () => number;
  bootWaitMs?: number;
  /** The one-second timer (the rates' reset, the lobby's bounds); `setInterval` unless a test drives it. */
  every?: (ms: number, f: () => void) => { stop(): void };
}

export interface ForgeProcess {
  server: MatchServer;
  game: number;
  port: number;
  /** The drain (`drain` down, a signal); a second call stops at once. */
  drain(): void;
}

const num = (v: string | undefined, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** Boots the forge lobby from the pipe's `bootForge` and runs it; resolves once it listens (`ready` sent), or null. */
export async function startForgeProcess(o: ForgeProcessOptions): Promise<ForgeProcess | null> {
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
  let running: ForgeProcess | null = null;
  let close: ((reason: CloseReason) => void) | null = null;
  let drainsAsked = 0;
  const early: DownMessage[] = [];
  let down: ((m: DownMessage) => void) | null = null;
  const boot = await new Promise<Extract<DownMessage, { t: 'bootForge' }> | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), o.bootWaitMs ?? BOOT_WAIT_MS);
    let booted = false;
    o.pipe.onMessage((m) => {
      if (m === null) { o.log({ level: 'warn', msg: 'a malformed message on the pipe: ignored' }); return; }
      if (!booted) {
        if (m.t !== 'bootForge') { o.log({ level: 'warn', msg: 'a message before the boot: ignored', t: m.t }); return; }
        booted = true;
        clearTimeout(timer);
        resolve(m);
        return;
      }
      if (m.t === 'bootForge') { o.log({ level: 'warn', msg: 'a second boot: ignored' }); return; }
      if (m.t === 'drain') { if (running) running.drain(); else drainsAsked++; return; }
      // SA-43c Part 2: the host's restart notice to every seat, once the lobby listens (its `ready` sent after `running` is
      // set: the supervisor's re-tell there lands, LATER 261 -- the room keeps it for each later welcome, with a lead's
      // `restartAt`); before it, no seat to tell: dropped
      if (m.t === 'system') { running?.server.tellSystem(m.severity, m.text, m.restartAt); return; }
      if (down && running) down(m); else early.push(m);
    });
    o.pipe.onClose(() => {
      if (!booted) { clearTimeout(timer); resolve(null); return; }
      if (close) close('pipe'); else o.exit(0);
    });
  });
  if (!boot) {
    o.log({ level: 'fatal', msg: 'no boot on the pipe: nothing to run' });
    o.exit(2);
    return null;
  }
  const record = boot.record;
  const gameId = record.game;
  const log = (entry: Record<string, unknown>): void => o.log({ game: gameId, ...entry });
  const failed = (reason: string): null => {
    o.pipe.send({ t: 'bootFailed', game: gameId, reason });
    o.exit(0);
    return null;
  };
  let keys: VerifyKeys;
  try { keys = parsePublicKeys(boot.keys); } catch {
    log({ level: 'fatal', msg: 'the boot\'s key document does not read' });
    o.exit(2);
    return null;
  }
  let layout: Layout;
  try { layout = parseLayout(boot.layout); } catch { log({ level: 'error', msg: 'the layout does not read' }); return failed('layout'); }
  // FCW-07a, FCW-10 (H273, H274; product track): a host plays the disc's own content online -- an authored map's base, a
  // creator pack or a creator mode is refused (`onlineCreatorLayoutRefusal`, the one policy)
  const online = onlineCreatorLayoutRefusal(layout);
  if (online.length > 0) { log({ level: 'error', msg: 'the layout names creator content: not played online', codes: online.map((d) => d.code) }); return failed('layout'); }

  let closed = false;
  const barred = new Set<number>();                                      // SA-7i P5: central's kicks, pushed with the account
  let lobbyHost: number | null = null;                                   // the lobby's host's account, as the tokens and hand-ons say
  let handedTo: number | null = null;                                    // the account a hand-on here gave the lobby to, or null
  const muted = new Set<number>();                                       // LATER 1684 F7: the seats central told muted (`muteChanged`)
  const game = new ForgeGame({
    id: String(gameId), now, log, live: () => !closed,
    barred: (accountId) => barred.has(accountId),
    mayHost: () => false,                                                // never asked: central chooses (`hostLeft`)
    handedOn: (accountId) => {                                           // central's choice applied (its registry's half is central's)
      lobbyHost = accountId;
      handedTo = accountId;
    },
    hostLeft: (left) => { o.pipe.send({ t: 'forgeHostLeft', game: gameId, ...left }); },
    muted: (accountId) => muted.has(accountId),                          // LATER 1684 F7: central's mute, as a match process's
  }, settingsOf(layout), now());

  // the seats by their forge token (`ForgeJoin.tokenSeat`), each account's room session kept for its takeover
  const sessions = new Map<number, string>();
  const claimsOf = new Map<string, ForgeTokenClaims>();
  let keysAskedAt = -Infinity;
  const keyWaits = new KeyWaits();                                        // SA-29's review F1: hellos held for a key not held yet
  const unknownKey = (token: unknown): void => {
    const kid = tokenKid(token);
    if (kid === null || keys.keys.has(kid)) return;
    const t = now();
    if (t - keysAskedAt < KEYS_WANTED_MIN_MS) return;
    keysAskedAt = t;
    o.pipe.send({ t: 'keysWanted', kid });
  };
  const lobbyKey = String(gameId);
  const forge: ForgeJoin = {
    bodyBytes: 0,
    idOf: () => (closed ? null : lobbyKey),                              // the one lobby this process holds, its door's game
    // SA-29's review F1: a token by a key not held here (central rotated) waits for it, the document asked again
    awaitKey: (token): Promise<void> | null => {
      const kid = tokenKid(token);
      if (kid === null || keys.keys.has(kid)) return null;
      unknownKey(token);
      return keyWaits.wait(() => keys.keys.has(kid));
    },
    tokenSeat: (token): MapSeat | { refused: string } => {
      const claims = verifyForgeToken(token, keys, now(), { game: gameId, iss: boot.iss, host: boot.host });
      if ('refused' in claims) {
        if (claims.refused === NOT_LOGGED_IN) unknownKey(token);
        return { refused: claims.refused };
      }
      if (barred.has(claims.acct)) return { refused: FORGE_LOBBY_BARRED };   // SA-7i P5: kicked, for the lobby's life
      if (claims.lobbyHost && (handedTo === null || claims.acct === handedTo)) lobbyHost = claims.acct;
      let session = sessions.get(claims.acct);
      if (!session) { session = randomBytes(16).toString('base64url'); sessions.set(claims.acct, session); }
      claimsOf.set(session, claims);
      return { name: claims.name, accountId: claims.acct, session, ...(claims.acct < 0 ? { guest: true as const } : {}), seated: () => undefined, left: () => undefined };
    },
    join: (_id, who) => {
      if (closed || !who.account) return { refused: 'no such lobby' };
      const claims = claimsOf.get(who.account.session);
      if (!claims) return { refused: NOT_LOGGED_IN };
      // the seat's call: lobbyHost is never a side; after a hand-on here a create-ticket token is the dead ticket the local
      // hello refuses (the residual folded): the same words, closed 4003
      if (claims.hostTicket && handedTo !== null) return { refused: FORGE_NOT_THE_HOST };
      // the last review F1: a locked lobby seats an account admitted at its lock, or by a token signed after it (as locally)
      const asHost = claims.hostTicket || (claims.lobbyHost && (handedTo === null || handedTo === claims.acct));
      if (!game.admits(claims.acct, claims.lockEpoch, claims.admitted, asHost)) return { refused: FORGE_LOBBY_LOCKED };   // its lock's epoch, no clock
      const host = claims.hostTicket;
      const hostAccount = claims.lobbyHost && (handedTo === null || claims.acct === handedTo);
      return game.seat({
        account: { name: who.account.name, session: who.account.session, accountId: who.account.accountId },
        host, hostAccount, watch: claims.watch === 1,
      });
    },
    roomFailed: () => { close?.('failed'); },
  };
  const allowedOrigins = (env['ALLOWED_ORIGINS'] ?? '').split(',').map((x) => x.trim()).filter((x) => x !== '');
  const server = new MatchServer({
    role: 'game', source, port: num(env['PORT'], 0), host: bind, maps: [], forge,
    seal: env['S2U_SNAPSHOT_SEAL'] === '1', sealRequired: env['S2U_SEAL_REQUIRED'] === '1',   // THE SNAPSHOT SEAL's switches (a browser adaptation): on only by the owner's act at a deploy
    build: healthBuild({ RELEASE_NAME: env['RELEASE_NAME'], GIT_COMMIT: env['GIT_COMMIT'] }),
    room: { idleKickMs: num(env['IDLE_KICK_MS'], 240_000), serverName: env['SERVER_NAME'], combatReport: env['COMBAT_REPORT'] === '1' },
    trustProxy: env['TRUST_PROXY'] === '1', log, allowedOrigins,
    limits: envLimits({ SOCKETS_PER_ADDRESS: env['SOCKETS_PER_ADDRESS'] }), metricsToken: env['METRICS_TOKEN'] || undefined,
  });
  try {
    await server.load();
    const made = await server.makeForgeRoom(layout, game.roomOptions(), `forge/${lobbyKey}`);
    game.attach(made.room);
    server.addRoom(made.room);
    log({ level: 'info', msg: 'forge lobby', base: record.map, pieces: layout.pieces.length, missing: made.missing, ...(made.notes?.length ? { notes: made.notes } : {}) });   // FP-1a fold F4
  } catch (e) {
    const reason = e instanceof ForgeBaseUnread ? (e.map !== null ? `base:${e.map}` : 'base') : e instanceof ForgeLayoutTooLarge ? 'layout' : 'map failed to load';
    const bound = e instanceof ForgeDoorsPastWire ? { code: e.code, count: e.count, bound: e.bound }   // FP-1a (Codex on #745)
      : e instanceof ForgePlacedTooLarge ? { code: e.code, kind: e.kind, count: e.count } : {};          // FP-1a (Codex P1 on #745)
    log({ level: 'error', msg: 'the forge lobby did not start', reason, error: e instanceof Error ? e.constructor.name : typeof e, ...bound });
    return failed(reason);
  }

  let stopping = false;
  let timers: { stop(): void }[] = [];
  close = (reason) => {
    if (closed) return;
    closed = true;
    game.closeSeats();
    o.pipe.send({ t: 'gameClosed', game: gameId, reason });
    log({ level: 'info', msg: 'forge lobby closed', reason });
    if (stopping) return;
    stopping = true;
    for (const t of timers) t.stop();
    void server.stop().then(() => o.exit(0));
  };
  down = (m) => {
    if (m.t === 'keys') {
      try { keys = parsePublicKeys(m.keys); } catch { log({ level: 'warn', msg: 'a key document that does not read: kept the one held' }); }
      keyWaits.check();
      return;
    }
    if (m.t === 'gameEnded') { if (m.game === gameId) close?.('ended'); return; }
    if (m.t === 'forgeKick' && m.game === gameId) {                       // the last review F2: judged here, as the local driver
      const r = game.judgeKick(m.req, m.seat, m.account, m.own);        // a number asked again: answered as judged; its target named
      if (r.answer === 'ok' && r.account !== null) {
        barred.add(r.account);
        game.kickAccount(r.account);                                     // the whole row's N1: every seat it holds
      }
      o.pipe.send({ t: 'forgeKicked', game: gameId, req: m.req, answer: r.answer, account: r.account });
      return;
    }
    if (m.t === 'muteChanged') {                                          // LATER 1684 F7: MODERATION-CORE's chat gate for the seat
      if (m.game === gameId) { if (m.muted) muted.add(m.account); else muted.delete(m.account); }
      return;
    }
    if (m.t === 'forgeActive' && m.game === gameId) { game.markActive(); return; }   // the whole row's N2: a password changed
    if (m.t === 'forgeLock' && m.game === gameId) {                       // the last re-check: the lock as state, answered by rev
      const r = game.lock(m);
      o.pipe.send({ t: 'forgeLocked', game: gameId, rev: r.rev, seated: r.seated });
      return;
    }
    if (m.t === 'forgeLeave' && m.game === gameId) { game.vacateHost(); return; }   // the host's LEAVE: the seats reported, central chooses
    if (m.t === 'forgeHandOn' && m.game === gameId) { game.handTo({ seq: m.seq, seat: m.seat, account: m.account }); return; }   // central's choice (another hand-on's: ignored)
    log({ level: 'warn', msg: 'a message the forge process does not take: ignored', t: m.t });
  };
  const port = await server.start();
  const every = o.every ?? ((ms, f) => { const t = setInterval(f, ms); t.unref(); return { stop: () => clearInterval(t) }; });
  // SA-7i P5: the lobby's state, reported on a change (central's summary, `get` and kick read it)
  let lastStatus = '';
  const status = (): void => {
    if (closed) return;
    const st = game.room.stats();
    const report = { players: st.players, spectators: st.spectators, launched: game.launched, state: game.state(), seats: game.seatsInfo(), pending: game.pendingHandOn(), handed: game.handOnsDone() };
    const text = JSON.stringify(report);
    if (text === lastStatus) return;
    lastStatus = text;
    o.pipe.send({ t: 'forgeStatus', game: gameId, ...report });
  };
  timers = [every(1000, () => {
    server.resetRates();
    const t = now();
    if (game.emptyPast(t, FORGE_LOBBY_EMPTY_GRACE_MS)) close?.('empty');
    else if (game.idlePast(t, FORGE_LOBBY_IDLE_MS)) close?.('idle');
    else status();
  })];
  let draining = false;
  running = {
    server, game: gameId, port,
    drain: () => {
      if (draining) { log({ level: 'warn', msg: 'stopping now' }); close?.('drain'); return; }
      draining = true;
      log({ level: 'info', msg: 'draining' });
      void server.drain(drainMax).then((end) => {
        if (end === 'bound') log({ level: 'warn', msg: 'drain cap: the round still running is closed, not scored', maxMs: drainMax });
        close?.('drain');
      });
    },
  };
  o.pipe.send({ t: 'ready', game: gameId, port });
  for (const m of early.splice(0)) down(m);
  for (let i = 0; i < Math.min(drainsAsked, 2); i++) running.drain();
  return running;
}

/** The process's own entry: run by the supervisor's `fork` (`tsx src/forgeProcess.ts`), never on import. */
async function main(): Promise<void> {
  const log = (entry: Record<string, unknown>): void => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
  installLastResort(log);
  const pipe = ipcPipe(process, NO_SEAT_EXTENSION);
  if (!pipe) {
    log({ level: 'fatal', msg: 'no IPC channel: a forge process is started by its supervisor (fork)' });
    process.exit(2);
  }
  const running = await startForgeProcess({ env: process.env, pipe, log, exit: (code) => process.exit(code) });
  if (!running) return;
  process.on('SIGTERM', () => running.drain());
  process.on('SIGINT', () => running.drain());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
