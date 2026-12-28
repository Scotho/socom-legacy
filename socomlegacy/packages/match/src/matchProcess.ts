import { mkdirSync } from 'node:fs';
import { BOOT_WAIT_MS, LOOPBACK_BINDS } from './binds';
import type { AssetSource } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import type { MatchEdition } from './edition';
import { healthBuild, MatchServer, parseDrainMaxMs, type ServerOptions } from './server';
import { envLimits } from './limits';
import { ReplayFiles } from './replay/files';
import { installLastResort } from './lastResort';
import { MemoryLog } from './memoryLine';
import { FF_BOOT_REFUSED_REASON, FfLobbyRefused, MatchGame, type MatchGameOptions } from './game';
import { warmBotNavigation } from './roomBots';
import { RESPAWN_RULES_ENABLED } from '../../viewer/src/net/protocol';
import { ipcPipe, type CloseReason, type DownMessage, type PipeEnd, type PlacementRecord, type UpMessage } from './pipe';
import { openDeclaredPlugin, type DeclaredPlugin } from './creator/plugin/load';
import type { RoomRuleHost } from './creator/rules/seam';
import { setPressFrameTiming } from '../../viewer/src/mover';

/**
 * SA-7a (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R6, SA.R13, SA.R21 (e); the seat's rulings of
 * 2026-10-18): **a match process** -- one game, started by its host's supervisor (SA-7c) with `fork` and an IPC channel
 * (`./pipe.ts`), and ended with the game. Product track for the process (an adaptation: no original had hosts); the
 * game it runs is `./game.ts`'s, whose behaviour the comparison test holds to today's in-process bridge.
 *
 * PSYNC-3: this is the process's shared body. The file that is started hands it its edition's parts (`./edition.ts`):
 * `main.ts` ours, `publicMain.ts` the public ones. Nothing here chooses between them, and nothing here starts itself.
 *
 *   SOCOM_DISC          the disc directory holding `RUN/`                                                    required
 *   PORT                its listener's port: the supervisor gives 0 (an ephemeral port, told in `ready`)    0
 *   HOST                the address to bind: the door reaches it on the loopback; with TRUST_PROXY=1 only    127.0.0.1
 *                       127.0.0.1 or ::1 (SA-7c: else exit 2, the fix named)
 *   REPLAYS_DIR         the host's replay directory: this process writes its game's files there and never sweeps
 *                       it (the host keeps the retention, SA-9: SA.R24); unset: nothing recorded        unset
 *   GIT_COMMIT, RELEASE_NAME  the build, for the replays' header and `/health` (HEALTH-RELEASE)               unset
 *   IDLE_KICK_MS, SERVER_NAME, COMBAT_REPORT, VOICE_REPORT, CLOSE_REPORT, TRUST_PROXY, ALLOWED_ORIGINS, SOCKETS_PER_ADDRESS,
 *   METRICS_TOKEN       as central's `main.ts` reads them, from the host's environment (the seat's ruling 11)
 *   S2U_SEAL_REQUIRED   1: a hello without `seal: true` is refused 4003 'seal required' (THE SNAPSHOT SEAL, a browser  unset
 *                       adaptation); set only by the owner at a deploy
 *
 * The rounds and the round's length are the record's (central resolves them, `placement.ts`), never `ROUND_SECONDS` or
 * `MAX_ROUNDS`. Its life: the pipe's first message is `boot` (the record, the key document, the issuer: ruling 8); the
 * boot's disc reads and the one map's parse, then the listener and `ready { port }`; the game's close (`gameClosed`,
 * every seat told 4007), then the stop and exit 0 -- or 70 for a failed room or a throw nothing caught (`lastResort`):
 * 70 means the game ended, never "restart me". A drain (`drain` down, or SIGTERM / SIGINT) lets a running round finish
 * (`MatchServer.drain`) and closes the game (`drain`); a second stops at once. The pipe gone: every seat 4007 and exit 0
 * (ruling 9: central sees the host's game gone and ends it uncounted). OBF-4 (OBF.R4; an adaptation): the supervisor's
 * `updatePending` reaches the game as its other pushes do (kept with them while the map loads); while it holds, the
 * match's end closes the game (`gameClosed 'update'`, exit 0) in place of its return to the lobby. The drain is unchanged.
 * LATER 373: every exit after a message up (`bootFailed`; the stop's last `replay` and `gameClosed`) waits for the pipe's
 * flush first, bounded by `EXIT_FLUSH_MAX_MS`.
 */

// SA-12c P0: BOOT_WAIT_MS and LOOPBACK_BINDS live in `binds.ts` (declarations only), so a module that needs them never
// imports an entry -- a bundle that took one in would start a match process there. Re-exported for the entry's tests.
export { BOOT_WAIT_MS, LOOPBACK_BINDS };

/** Why the process stops: the exit code for each close (`lastResort`'s 70 for a failed room). */
/** The reason a failed boot answers (`bootFailed`): FF-2's refused FF room by its own words (review F2), else the map's load. */
/**
 * The maps whose bot navigation the match process reads at its boot: the record's map, then the rest of its play list
 * (the 24/7 lobby's rotation hotfix, product track: game 2755 on FIREHUGE3, v0.3.34-36, warmed only its boot map and closed
 * `failed` at every rotation to MP51), each only if `admits` it -- the game's bot gates
 * (`MatchGame.botNavigationAdmits`; FF-WARM-BOUND, dot's second review, P2), so a play list's other maps start no read
 * whose graph no room could use. A map with no file reads null, as before.
 */
export function bootNavigationStems(record: Pick<PlacementRecord, 'map' | 'playlist'>, admits: (stem: string) => boolean): string[] {
  return [...new Set([record.map, ...(record.playlist ?? [])])].filter(admits);
}

export function bootFailedReason(e: unknown): string {
  return e instanceof FfLobbyRefused ? FF_BOOT_REFUSED_REASON : 'map failed to load';
}

export function exitCodeOf(reason: CloseReason): number {
  return reason === 'failed' ? 70 : 0;
}

/**
 * LATER 373 (product track, an adaptation: no original had a match process): the longest the process waits for its last
 * messages up (`bootFailed`, the last `replay`, `gameClosed`) to be written before it exits anyway -- a channel whose writes
 * never call back must not hold a finished game's process. A bound on a stuck pipe, not a pace: a healthy write takes
 * well under a millisecond on the host's loopback.
 */
export const EXIT_FLUSH_MAX_MS = 2_000;

/** LATER 373: the pipe's `flush` (when it has one), bounded by `maxMs`; never rejects. */
export function flushBounded(pipe: Pick<PipeEnd<UpMessage, DownMessage>, 'flush'>, maxMs: number): Promise<void> {
  if (!pipe.flush) return Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<void>((ok) => { timer = setTimeout(ok, maxMs); timer.unref?.(); });
  return Promise.race([pipe.flush().catch(() => undefined), bound]).finally(() => clearTimeout(timer));
}

export interface MatchProcessOptions {
  env: Readonly<Record<string, string | undefined>>;
  pipe: PipeEnd<UpMessage, DownMessage>;
  log: (entry: Record<string, unknown>) => void;
  exit: (code: number) => void;
  /** The disc; `SOCOM_DISC`'s directory unless a test hands its own. */
  source?: AssetSource;
  now?: () => number;
  bootWaitMs?: number;
  /** The one-second sweep's timer; `setInterval` unless a test drives it. */
  every?: (ms: number, f: () => void) => { stop(): void };
  /** LATER 373: the bound on the last messages' flush before the exit; `EXIT_FLUSH_MAX_MS` unless a test hands its own. */
  flushWaitMs?: number;
  /**
   * One plugin the server declared for this match (product-track adaptation). Absent: no plugin is considered.
   * With the gates off the match stays retail. With the gates on, a pack that fails `validatePack` or `packDigest`
   * refuses this match (`bootFailed`, exit 0). Not exit 2, not 75, and nothing here writes `last-exit.json`.
   * TODO(CM-15): the live supervisor does not pass a declaration until the install directory is settled.
   */
  declaredPlugin?: DeclaredPlugin;
}

export interface MatchProcess {
  server: MatchServer;
  game: MatchGame;
  port: number;
  /** The drain (`drain` down, a signal); a second call stops at once. */
  drain(): void;
}

const num = (v: string | undefined, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/**
 * Boots the game from the pipe's `boot` and runs it; resolves once it listens (`ready` sent), or null when it could not
 * start (exit called: 2 for a missing disc or no boot, 0 after `bootFailed`).
 */
export async function startMatch(edition: MatchEdition, o: MatchProcessOptions): Promise<MatchProcess | null> {
  const env = o.env;
  const drainMax = parseDrainMaxMs(env['DRAIN_MAX_MS']);
  if (typeof drainMax !== 'number') {
    o.log({ level: 'fatal', msg: drainMax.error });
    o.exit(2);
    return null;
  }
  // SA-7c (SA-7b's ruling): the door's X-Forwarded-For is trusted only from the loopback -- a process bound off it with
  // TRUST_PROXY=1 would take any peer's header as the client's address. Refused before anything else, the fix named.
  const bind = env['HOST'] ?? '127.0.0.1';
  const respawnRules = RESPAWN_RULES_ENABLED;   // OT.R71: the record's RulesSet decides, in every environment
  if (env['TRUST_PROXY'] === '1' && !LOOPBACK_BINDS.includes(bind)) {
    o.log({ level: 'fatal', msg: `TRUST_PROXY=1 needs HOST to be the loopback address 127.0.0.1 or ::1 (a name such as localhost may resolve off it); HOST=${bind} -- set HOST=127.0.0.1 or unset TRUST_PROXY` });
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
  // LATER 373: the last messages written (or the bound passed) before the process exits
  const flushed = (): Promise<void> => flushBounded(o.pipe, o.flushWaitMs ?? EXIT_FLUSH_MAX_MS);
  let game: MatchGame | null = null;
  let running: MatchProcess | null = null;
  const early: DownMessage[] = [];
  /** The drains asked before the game listens, counted: the second is the stop at once, as it is live. */
  let drainsAsked = 0;
  const boot = await new Promise<Extract<DownMessage, { t: 'boot' }> | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), o.bootWaitMs ?? BOOT_WAIT_MS);
    let booted = false;
    o.pipe.onMessage((m) => {
      if (m === null) { o.log({ level: 'warn', msg: 'a malformed message on the pipe: ignored' }); return; }
      if (!booted) {
        if (m.t !== 'boot') { o.log({ level: 'warn', msg: 'a message before the boot: ignored', t: m.t }); return; }
        booted = true;
        clearTimeout(timer);
        resolve(m);
        return;
      }
      if (m.t === 'boot') { o.log({ level: 'warn', msg: 'a second boot: ignored' }); return; }
      // a drain before the game listens (the map still loading) is kept and run once it does (the review's finding 3)
      if (m.t === 'drain') { if (running) running.drain(); else drainsAsked++; return; }
      // SA-43c Part 2: the host's restart notice to every seat, once the game listens (its `ready` sent after `running` is
      // set: the supervisor's re-tell there lands, LATER 261 -- the room keeps it for each later welcome, with a lead's
      // `restartAt`); before it, no seat to tell: dropped
      if (m.t === 'system') { running?.server.tellSystem(m.severity, m.text, m.restartAt); return; }
      if (game) game.down(m); else early.push(m);
    });
    o.pipe.onClose(() => {
      if (!booted) { clearTimeout(timer); resolve(null); return; }
      if (game) game.close('pipe'); else o.exit(0);
    });
  });
  if (!boot) {
    o.log({ level: 'fatal', msg: 'no boot on the pipe: nothing to run' });
    o.exit(2);
    return null;
  }
  const record: PlacementRecord = boot.record;
  const log = (entry: Record<string, unknown>): void => o.log({ game: record.game, ...entry });

  let pluginHost: RoomRuleHost | undefined;
  if (o.declaredPlugin) {
    const opened = await openDeclaredPlugin({ env, declared: o.declaredPlugin });
    if (!opened.ok) {
      // The error's class only. Exit 0: this match does not start, the host process is not this process's exit 2,
      // and a plugin does not choose 75 or write last-exit.json.
      log({ level: 'error', msg: 'a declared plugin refused this match', error: opened.refused });
      o.pipe.send({ t: 'bootFailed', game: record.game, reason: 'plugin' });
      await flushed();
      o.exit(0);
      return null;
    }
    if (opened.host) pluginHost = opened.host;
  }

  let replays: ReplayFiles | undefined;
  const replaysDir = env['REPLAYS_DIR'];
  if (replaysDir) {
    mkdirSync(replaysDir, { recursive: true });
    replays = new ReplayFiles(replaysDir, (l) => log({ level: 'info', msg: l }), {}, {
      sweep: false,                                                          // the host's retention (SA-9, SA.R24), never this process's
      onWritten: (sidecar) => o.pipe.send({ t: 'replay', game: record.game, id: sidecar.id }),
    });
  }
  // The edition's observer, made once here: null, none. It is told what this host serves files from.
  const observer = edition.observer({ env, log, ...(o.now ? { now: o.now } : {}), served: replaysDir ? [replaysDir] : [] });
  const allowedOrigins = (env['ALLOWED_ORIGINS'] ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
  // The memory line (product track, an operator's instrument; `memoryLine.ts`): at the listen, once a minute after, and on
  // each side of a rotation (`onRotate`); its major GCs on /metrics (`metricsLines`).
  // Its `rooms` (operator's instrument, product track, no original): each live room's map and seated bots and humans, read
  // through the server made below (the closure reads it late).
  const memory = new MemoryLog({ log, rooms: () => server.roomLoads() });
  // The game's rooms are the server's; the server is made after the game it seats (`games`), so the game reads it late.
  let server!: MatchServer;
  // PSYNC-3: the edition's parts are required here, whatever the classes ask of a test or of central.
  const gameOptions: MatchGameOptions & Required<Pick<MatchGameOptions, 'roundData' | 'seatExtension'>> = {
    record, respawnRules, keys: boot.keys, iss: boot.iss, hostId: boot.host, log, ...(o.now ? { now: o.now } : {}),
    ...(pluginHost ? { ruleHost: pluginHost } : {}),
    onRotate: (phase, map) => memory.line(phase === 'before' ? 'rotate-before' : 'rotate-after', { map }),
    rooms: { makeRoom: (stem, opts, g) => server.makeRoom(stem, opts, g), addRoom: (r) => server.addRoom(r), dropRoom: (r) => server.dropRoom(r),
      eventReady: () => edition.seasonalMap.ready() },
    roundData: edition.roundData, seatExtension: edition.seatExtension,
    up: (m) => o.pipe.send(m),
  };
  game = new MatchGame(gameOptions);
  const serverOptions: ServerOptions & Required<Pick<ServerOptions, 'observer' | 'seasonalMap'>> = {
    role: 'game', source, port: num(env['PORT'], 0), host: bind, maps: record.playlist ?? [record.map], respawnRules,
    build: healthBuild({ RELEASE_NAME: env['RELEASE_NAME'], GIT_COMMIT: env['GIT_COMMIT'] }),
    room: { idleKickMs: num(env['IDLE_KICK_MS'], 240_000), serverName: env['SERVER_NAME'], combatReport: env['COMBAT_REPORT'] === '1' },
    trustProxy: env['TRUST_PROXY'] === '1', voiceReport: env['VOICE_REPORT'] === '1', closeReport: env['CLOSE_REPORT'] === '1', log, games: game, allowedOrigins,
    // THE SNAPSHOT SEAL REQUIRED (a browser adaptation): read once here; on only by the
    // owner's act at a deploy (every page served must say `seal: true` first). Unset or anything else: off.
    // S2U_SNAPSHOT_SEAL=1: the seal itself (off unless set: a server not told to seal serves the clear frames).
    seal: env['S2U_SNAPSHOT_SEAL'] === '1', sealRequired: env['S2U_SEAL_REQUIRED'] === '1',
    limits: envLimits({ SOCKETS_PER_ADDRESS: env['SOCKETS_PER_ADDRESS'] }), metricsToken: env['METRICS_TOKEN'] || undefined,
    ...(replays ? { replays } : {}), metricsLines: () => memory.metricsLines(),
    observer, seasonalMap: edition.seasonalMap,
  };
  server = new MatchServer(serverOptions);

  let stopping = false;
  const finish = (code: number): void => {
    if (stopping) return;
    stopping = true;
    memory.stop();
    void server.stop().then(() => (observer !== null ? observer.settled() : undefined)).then(flushed).then(() => { log({ level: 'info', msg: 'stopped', code }); o.exit(code); });
  };
  let sweep: { stop(): void } | null = null;
  game.onClose((reason) => { sweep?.stop(); finish(exitCodeOf(reason)); });

  try {
    // BOTS-LAND (area (b) 6): the map's bot navigation read beside the map, so the game's `RoomBots.for` finds it; the
    // 24/7 lobby's rotation hotfix (game 2755): every map of its play list the bot gates admit, so a rotation finds its
    // map's read too.
    await Promise.all([server.load(), ...bootNavigationStems(record, (stem) => game.botNavigationAdmits(stem)).map(warmBotNavigation)]);
    await game.open();
  } catch (e) {
    log({ level: 'error', msg: 'the game did not start', error: e instanceof Error ? e.constructor.name : typeof e });
    o.pipe.send({ t: 'bootFailed', game: record.game, reason: bootFailedReason(e) });
    await flushed();
    o.exit(0);
    return null;
  }
  for (const m of early.splice(0)) game.down(m);
  if (game.closedBy) return null;
  const port = await server.start();
  const every = o.every ?? ((ms, f) => { const t = setInterval(f, ms); t.unref(); return { stop: () => clearInterval(t) }; });
  sweep = every(1000, () => { server.resetRates(); game!.sweep(); });
  memory.start();
  memory.line('start');
  let draining = false;
  const g = game;
  running = {
    server, game: g, port,
    drain: () => {
      if (draining) { log({ level: 'warn', msg: 'stopping now' }); g.close('drain'); return; }
      draining = true;
      log({ level: 'info', msg: 'draining' });
      void server.drain(drainMax).then((end) => {
        if (end === 'bound') o.log({ level: 'warn', msg: 'drain cap: the round still running is closed, not scored', maxMs: drainMax });
        g.close('drain');
      });
    },
  };
  o.pipe.send({ t: 'ready', game: record.game, port });
  for (let i = 0; i < Math.min(drainsAsked, 2); i++) running.drain();   // the graceful drain, then (a second asked) the stop
  return running;
}

/** The process whole, as an entry the supervisor forks runs it (`main.ts`, `publicMain.ts`). */
export async function runMatchProcess(edition: MatchEdition): Promise<void> {
  const log = (entry: Record<string, unknown>): void => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
  installLastResort(log);                                                   // exit 70: the game ended (SA-7c never restarts it)
  const other = edition.otherLaunch(process.env, log);                      // a launch that is no game: its run, the exit
  if (other !== null) process.exit(await other);
  const pipe = ipcPipe(process, edition.seatExtension);
  if (!pipe) {
    log({ level: 'fatal', msg: 'no IPC channel: a match process is started by its supervisor (fork)' });
    process.exit(2);
  }
  // LATER 1219's PLAYTEST INSTRUMENT (a browser adaptation, the owner's hands-on of both press timings): a server started with
  // S2U_PLAYTEST_PRESS_FRAME=at-once runs the port's old press timing; unset -- every release server -- the original's
  // (`PRESS_FRAME_READING`). The page picks the same with `?devmode&pressframe=at-once` (`viewer/src/pressFrameSwitch`).
  if (process.env.S2U_PLAYTEST_PRESS_FRAME === 'at-once') setPressFrameTiming('at-once');
  const running = await startMatch(edition, { env: process.env, pipe, log, exit: (code) => process.exit(code) });
  if (!running) return;
  process.on('SIGTERM', () => running.drain());
  process.on('SIGINT', () => running.drain());
}
