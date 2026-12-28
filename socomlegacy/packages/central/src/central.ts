import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AssetSource } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import { serverMapAllowlist } from '../../viewer/src/multiplayerMaps';
import { offeredRules, parseRules, RESPAWN_RULES_ENABLED } from '../../viewer/src/sim';
import { healthBuild, MatchServer, NO_DISC_SOURCE, roomRoundOverrides, shutdownOnSignals } from '../../match/src/server';
import { cellDeathlessSeat } from '../../match/src/cellSeat';
import { hostListings, hostsPlayedMaps } from './hostListings';
import { createServices, type Services } from './bridge';
import type { Edition, MountsAt } from './edition';
import { onlineHandoffHandler } from './onlineHandoff';
import { signInOptionsHandler } from './signInOptions';
import { PUBLIC_SERVER_TEXTS, ServerTexts, TextsError, textsHandler, universeUsers } from './serverTexts';
import { ServiceStore, setStoreLog, storeWriterPath, storeWriterReady } from './serviceStore';
import { installLastResort } from './lastResort';
import { envLimits, proxyStartCheck } from '../../match/src/limits';
import { hashWorkerPath, setHashLog } from './passwordHash';
import { renderWorkerPath, setRenderLog, warmCardRenderer } from './lobbyPreview';
import { ReplayFiles, replaysRetentionEnv } from '../../match/src/replay/files';
import { mountReplays, NODE_REPLAYS_FS } from './replay/http';
import { ForgeLobbies } from './forgeLobby';
import { forgeLobbyHandler } from './forgeLobbyHttp';
import { bearerIdentify, forgeBearerIdentify } from './lobbyHttp';
import { lobbyLinkHandler } from './lobbyLinkHttp';
import { matchPageHandler } from './matchPageHttp';
import { playerPageHandler } from './playerPageHttp';
import { replayLinkHandler } from './replayLinkHttp';
import { statsApiHandler } from './statsApiHttp';
import { leaderboardHandler } from './leaderboardHttp';
import { BoardScanRun, WeaponScanRun, boardMatchesOf, timedBoardRead } from './stats/boards';
import { DAY_FOLD_WEEK_DAYS_KEPT_ADAPTATION, DayFold } from './stats/dayFold';
import { RESULTS_AUDIT_FILE, seatToldOf } from './stats/results';
import { seatClanTagText } from './clans';   // LATER 1030 (a): the lobby link's views read the tag as UTF-8
import { FF_END_LOCK_WAIT_MS_ADAPTATION, ffLobbiesFile, ffStateWriter } from './cli/ff';
import { NOTICES_FILE, Notices, watchNoticeFile } from './notices';
import { ANNOUNCEMENTS_FILE, watchAnnouncementsFile } from './announcementsFile';
import { watchDeploy } from './deployAnnounce';
import { FF_LOBBIES_FILE, FF_LOBBIES_STATE_FILE, splitFromEnv } from './splitEnv';
import { controlRoute, type ControlRoute } from './controlRoute';
import type { LinkMatchRecords } from './controlLink';
import { lastingGameFacts, MatchRecords } from './stats/matchRecords';
import { hostMetricsLines, publicHostCounts, type HostsHealthBody } from './hostMetrics';
import { TOKEN_KEY_MAX_AGE_ADAPTATION, startKeyRotation } from './tickets';
import { closeLocalEvent } from './localEvent';
import { eventAvailable } from '@s2u/archive/mapNames';
import { SPLIT_LOCAL_HOST_ADAPTATION } from './placement';
import { FF_LOBBY_ROOM_SETTING, FfLobbies, ffLobbyRoomSetting } from './ffLobby';
import { LOOPBACK_BINDS } from '../../match/src/binds';                   // SA-12c P0: never match's entry (a bundle would start it)
import { parseCidrs, setTrustedFronts } from '../../match/src/trustedFronts';
import { allMapsSwitch } from '../../match/src/botGates';
import { BRIEFING_ROOMS_SETTING, briefingRoomsSetting } from './rooms';
import { setPressFrameTiming } from '../../viewer/src/mover';

/**
 * PSYNC-2: central's start, the same for every edition of it -- `main.ts` starts the hosted service with its own parts.
 * What an edition adds comes in through `parts` (`./edition.ts`), each read plainly: this file has no default for any.
 * The settings it reads from the environment are the table over `main.ts`.
 *
 * SIGTERM / SIGINT (NET-DRAIN, OT.R38): drain -- no new hello, login, create or join; the running rounds finish, at most
 * DRAIN_MAX_MS_PLACEHOLDER (21 minutes) -- then stop; a second signal stops at once.
 */
export async function startCentral(parts: Pick<Edition, 'name' | 'store' | 'mounts' | 'registration' | 'rounds' | 'entry' | 'links' | 'marks'>): Promise<void> {
  const { mounts } = parts;
  // SA-43c: this central's start -- a notice written before it (the "now" of the restart that started it) is never told.
  const startedAt = Date.now();

  const env = process.env;
  // LATER 1219's PLAYTEST INSTRUMENT (a browser adaptation, the owner's hands-on of both press timings): a server started with
  // S2U_PLAYTEST_PRESS_FRAME=at-once runs the port's old press timing; unset -- every release server -- the original's
  // (`PRESS_FRAME_READING`). The page picks the same with `?devmode&pressframe=at-once` (`viewer/src/pressFrameSwitch`).
  if (process.env.S2U_PLAYTEST_PRESS_FRAME === 'at-once') setPressFrameTiming('at-once');
  // SA-7g FORWARDED-FROM-A-FRONT: X-Forwarded-For is the client's word only from a trusted front -- the loopback, or the
  // proxy's network named in TRUSTED_PROXIES (compose's bridge). TRUST_PROXY=1 bound off the loopback with no front named
  // would leave every per-address limit to a header nothing vouches for (the match process refuses that bind outright,
  // `LOOPBACK_BINDS`). Refused before the disc or a port is asked for, the fixes named.
  let fronts: string[];
  try {
    fronts = parseCidrs(env['TRUSTED_PROXIES']);
  } catch (e) {
    console.error(JSON.stringify({ level: 'fatal', msg: `TRUSTED_PROXIES: ${(e as Error).message}` }));
    process.exit(2);
  }
  setTrustedFronts(fronts);
  const bind = env['HOST'] ?? '0.0.0.0';
  const respawnRules = RESPAWN_RULES_ENABLED;   // OT.R71: respawn is a match option wherever games are hosted (no development gate)
  if (env['TRUST_PROXY'] === '1' && !LOOPBACK_BINDS.includes(bind) && fronts.length === 0) {
    console.error(JSON.stringify({ level: 'fatal', msg: `TRUST_PROXY=1 needs HOST to be the loopback address 127.0.0.1 or ::1, or the proxy's network named in TRUSTED_PROXIES; HOST is off the loopback -- set HOST=127.0.0.1, name the proxy's network in TRUSTED_PROXIES, or unset TRUST_PROXY` }));
    process.exit(2);
  }
  if (fronts.length > 0 && env['TRUST_PROXY'] !== '1') {
    console.log(JSON.stringify({ t: new Date().toISOString(), level: 'warn', msg: 'TRUSTED_PROXIES is set but TRUST_PROXY is not 1: no proxy header is read' }));
  }
  // The edition's own settings, a bad one refused before a port is asked for
  const unread = mounts.settings(env);
  if (unread !== null) {
    console.error(JSON.stringify({ level: 'fatal', msg: unread }));
    process.exit(2);
  }
  // SA-54 ROOMS-LISTED (an adaptation; the owner, 2026-10-21): the briefing rooms listed, the rest hidden everywhere; an
  // unknown name refused here, before the disc or a port is asked for, as central's other settings.
  const briefingRooms = briefingRoomsSetting(env[BRIEFING_ROOMS_SETTING]);
  if ('error' in briefingRooms) {
    console.error(JSON.stringify({ level: 'fatal', msg: briefingRooms.error }));
    process.exit(2);
  }
  // WM-3 (an adaptation): the FF lobby's briefing room (`CENTRAL_FF_LOBBY_ROOM`; unset, US CENTRAL as before), one of the
  // rooms just read -- a room not shown or not a briefing room refused here, as the rooms' own setting is.
  const ffRoom = ffLobbyRoomSetting(env[FF_LOBBY_ROOM_SETTING], briefingRooms.names);
  if ('error' in ffRoom) {
    console.error(JSON.stringify({ level: 'fatal', msg: ffRoom.error }));
    process.exit(2);
  }
  if (ffRoom.warn) console.log(JSON.stringify({ t: new Date().toISOString(), level: 'warn', msg: ffRoom.warn }));
  // SA-7e CENTRAL-NO-LOCAL-HOST (SA.R2: central holds no disc): under SPLIT=1 the local host -- the room a game no validated
  // host takes is made in this process, from the disc -- may be switched off; then the disc is neither asked for nor read
  // (`NO_DISC_SOURCE`, the match server's: its boot reads nothing and says so in one line). Every other start asks for it
  // exactly as before.
  const localHost = splitLocalHost(env);
  if (typeof localHost === 'object') {
    console.error(JSON.stringify({ level: 'fatal', msg: localHost.error }));
    process.exit(2);
  }
  let source: AssetSource;
  if (localHost) {
    const disc = env['SOCOM_DISC'];
    if (!disc) {
      console.error(JSON.stringify({ level: 'fatal', msg: 'SOCOM_DISC is not set: the directory that holds RUN/' }));
      process.exit(2);
    }
    source = new FsAssetSource(disc);
  } else {
    if (env['SOCOM_DISC']) console.log(JSON.stringify({ t: new Date().toISOString(), level: 'warn', msg: 'SOCOM_DISC is set but the local host is off (SPLIT_LOCAL_HOST=0): it is not read' }));
    source = NO_DISC_SOURCE;
  }
  const allowlist = serverMapAllowlist({ MAPS: env['MAPS'], VITE_S2U_MAP_ALLOWLIST: env['VITE_S2U_MAP_ALLOWLIST'] });
  // BAM.R4: local all-map bot testing, explicitly enabled; deployment defaults keep OT.R58's four.
  const allCreateGameMaps = allMapsSwitch(env);   // P537-L2: the one reader (`match/src/botGates.ts`), the bots' gates too
  if ('error' in allowlist) {
    console.error(JSON.stringify({ level: 'fatal', msg: allowlist.error }));
    process.exit(2);
  }
  // LATER 66 (MAP-OFFER-RETIRE): CREATE GAME's offer is the four narrowed by the maps the server plays on every start (OT.R58);
  // the setting that once chose it is ignored -- a value left on a box is named once, never a stop.
  if (env['MAP_OFFER'] !== undefined) console.log(JSON.stringify({ t: new Date().toISOString(), level: 'info', msg: 'MAP_OFFER is retired: ignored; CREATE GAME offers the four the server plays', value: env['MAP_OFFER'] }));
  const num = (key: string, fallback: number): number => {
    const v = Number(env[key]);
    return Number.isFinite(v) && v > 0 ? v : fallback;
  };

  const log = (entry: Record<string, unknown>): void => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
  // an unpublished note (HARD-FLOOD-2): a proxy the environment names, with TRUST_PROXY unset, would give every client the
  // proxy's address -- refused when the services are mounted, warned otherwise. Local development names none.
  const proxy = proxyStartCheck({ TRUST_PROXY: env['TRUST_PROXY'], DATA_DIR: env['DATA_DIR'], MP_DOMAIN: env['MP_DOMAIN'], ALLOWED_ORIGINS: env['ALLOWED_ORIGINS'] });
  if (proxy.action === 'refuse') {
    console.error(JSON.stringify({ level: 'fatal', msg: proxy.msg }));
    process.exit(2);
  }
  if (proxy.action === 'warn') log({ level: 'warn', msg: proxy.msg });
  // an unpublished note: a throw nothing caught (a room's own is `stepRoom`'s) is logged by its class and exits 70; the
  // supervisor restarts the process.
  installLastResort(log);
  const dataDir = env['DATA_DIR'];
  const allowedOrigins = (env['ALLOWED_ORIGINS'] ?? '').split(',').map((o) => o.trim()).filter((o) => o !== '');
  // PSYNC-2: who may make an account by name and password, made before a worker is started: what it takes out of the
  // environment as it reads it, none of them is handed
  const registration = parts.registration(env, allowedOrigins);
  const marks = parts.marks(env);
  const http: NonNullable<ConstructorParameters<typeof MatchServer>[0]['http']>[number][] = [];
  const trustProxy = env['TRUST_PROXY'] === '1';
  const at: MountsAt = { env, log, allowedOrigins, trustProxy, startedAt, draining: () => server.draining };
  http.push(...mounts.first(at));
  let services: Services | null = null;
  // SA-7e (SA.R16; the seat's fold): with no local host the maps played are the placeable hosts' -- the directory's union
  // narrowed by MAPS (`hostsPlayedMaps`, ./hostListings.ts, as the match server narrows its served set) -- for CREATE GAME's
  // offer and for GET /maps alike (`hostListings`). Read at each call.
  const hostsPlayed = (): string[] => hostsPlayedMaps(services?.split?.directory, allowlist.maps, Date.now());
  // SA-7c: SPLIT=1 (with DATA_DIR) places games on validated hosts; unset or 0, nothing below changes (`./splitEnv.ts`).
  const split = splitFromEnv(env, dataDir, Date.now(), log);       // SA-49 (the review's F3): the switch record's faults logged
  if (split !== null && 'error' in split) {
    console.error(JSON.stringify({ level: 'fatal', msg: split.error }));
    process.exit(2);
  }
  let control: ControlRoute | null = null;
  let hostsWatch: { close(): void } | null = null;                 // SA-32: hosts.json watched while central runs
  let noticesWatch: { close(): void } | null = null;               // SA-43c: notices.json watched while central runs
  let deployWatch: ReturnType<typeof watchDeploy> | null = null;   // LATER 3521: deploy.json watched while central runs, with the split
  let announcementsWatch: { close(): void } | null = null;         // SA-43c Part 3: announcements.json watched while central runs
  let ffLobbies: FfLobbies | null = null;                          // FF-1: the FF lobbies' seeder, with the split
  let ffState: ((rows: ReturnType<FfLobbies['status']>, now: number) => boolean) | null = null;   // FF-6: ff list's view
  let servicesStore: ServiceStore | null = null;                   // MS-6: the store, for the public replays' listing (with DATA_DIR)
  // Assists everywhere, gap A: central's match-record intake for the games it plays itself, set only with the local host on
  let localMatchRecords: LinkMatchRecords | null = null;
  /**
   * FF-1's review F3: a seed's failure logged, never an unhandled rejection (which would end central). FF-6: then central's
   * view written for `ff list` (at a change, or every FF_STATE_WRITE_MS_ADAPTATION); a failed write logged, never thrown.
   */
  const pollFf = (ff: FfLobbies): void => {
    ff.poll().catch((e: unknown) => log({ level: 'error', msg: 'FF lobby seed failed', error: e instanceof Error ? e.message : String(e) })).finally(() => {
      try { ffState?.(ff.status(), Date.now()); } catch (e) { log({ level: 'warn', msg: 'ff-lobbies.state.json not written', error: e instanceof Error ? e.message : String(e) }); }
    });
  };
  // CRT: the LIVE and stats cards are drawn on a worker thread when its file is beside this one (lobbyPreview.ts).
  setRenderLog(log);                                               // a crashed render worker is logged here, by its class
  if (renderWorkerPath() === null) log({ level: 'warn', msg: 'no renderWorker beside the server: card renders run on the thread that ticks the rooms' });
  if (dataDir) {
    // an unpublished note (HARD-FLOOD-2): the password hash runs on a worker thread when its file is beside this one.
    setHashLog(log);                                               // a crashed hash worker is logged here, by its class
    if (hashWorkerPath() === null) log({ level: 'warn', msg: 'no hashWorker beside the server: password hashes run on the thread that ticks the rooms' });
    // LOAD-TEST READINESS (c): a new account's synced write runs on the store's writer thread when its file is beside this one.
    if (storeWriterPath() === null) log({ level: 'warn', msg: 'no storeWriter beside the server: account writes run on the thread that ticks the rooms' });
    setStoreLog(log);                                              // the writer thread's end is logged here, by its class
    void storeWriterReady();                                       // started now, so the first creates are written off the thread
    // One store for every service on the data directory (SVC-04's services.sqlite; OT.R37, research 220).
    // A store that does not open (a damaged database, a newer schema, a Node without node:sqlite) is refused here with its
    // reason -- a StoreError's code and ids or the Node floor, never a player's input -- not left to the last resort,
    // which logs the class alone.
    let store: ServiceStore;
    try {
      store = servicesStore = parts.store(dataDir, { recordLadderFourFrom: true });   // OWNER-QUEUE 25: the server's start records the cutoff
    } catch (e) {
      console.error(JSON.stringify({ level: 'fatal', msg: 'the service store did not open', dir: dataDir, error: e instanceof Error ? e.message : String(e) }));
      process.exit(2);
    }
    if (store.importedFrom) log({ level: 'info', msg: 'services.json imported into services.sqlite once (left as it was)', dir: dataDir, sha256: store.importedFrom });
    // USERS (+0x224) is the live count, read when a query comes (research 147 §1): SA-16, central's live lobby sessions
    // (`universeUsers`, `UNIVERSE_USERS_PLACEHOLDER`) -- a host's players hold theirs, so the hosts' reports are not added.
    // A texts file with a mistake is refused here with its place, as the store above, for whoever wrote it.
    let texts: ServerTexts;
    try {
      texts = ServerTexts.open(dataDir, { store, ...(parts.name === 'public' ? { firstTexts: PUBLIC_SERVER_TEXTS } : {}), userCount: () => universeUsers({ lobby: services?.lobby, server }) });   // SA-16
    } catch (e) {
      if (!(e instanceof TextsError)) throw e;
      console.error(JSON.stringify({ level: 'fatal', msg: 'the server\'s texts have a mistake, so it does not start', dir: dataDir, error: e.message }));
      process.exit(2);
    }
    if (texts.isPlaceholder) log({ level: 'warn', msg: 'texts.json still holds the texts it came with: write your own there, then start again', dir: dataDir });
    // SA-16's review F1: a texts.json from before the owner named the universe is never overwritten -- say how to take it
    if (texts.predatesOwnerName) log({ level: 'warn', msg: 'texts.json predates the owner\'s universe name; edit its name or delete the file to take \'SOCOM 2 Legacy\'', dir: dataDir });
    http.push(textsHandler(texts, { allowedOrigins, log, trustProxy: env['TRUST_PROXY'] === '1' }));
    // SVC-03's login, SVC-06's lobby and SVC-07a's bridge (research 159): the same MAPS allowlist as the match server --
    // the release's deployment sets MAPS=MP1,MP2,MP5,MP6,MP7,MP8,MP11,MP12,MP51,MP52,MP53,MP64,MP71,MP72,MP81,MP83 (OT.R16, OT.R45; V13-2, V13-3, DF-14, B5, RN-1, R41, OT.R193, R993, DT; MP61, SJ, held out until the owner adds it, OT.R194). The lobby and
    // the loadout records offer the eight the match server plays (`played`, read at each check; OT.R58; the served rule, on
    // every start since LATER 66).
    // SA-7e: with no local host the maps played are the live hosts' (SA.R16, the directory's `/maps` union), read the same way
    log({ level: 'info', msg: 'briefing rooms listed', rooms: briefingRooms.names });   // SA-54
    // SA-43c RESTART-NOTICE: the operator's notices (`notice restart`, box.sh before a restart) polled from notices.json
    // and carried by /lobby/chat-lines while they live; one written before this central started is not told
    const notices = new Notices();
    noticesWatch = watchNoticeFile(join(dataDir, NOTICES_FILE), notices, { since: startedAt, log });
    // SA-43c Part 3: the operator's announcements (`notice announce`) polled from announcements.json -- the file is the
    // store's whole set of announcements (a present file reconciled into the store; a missing one leaves it untouched)
    announcementsWatch = watchAnnouncementsFile(join(dataDir, ANNOUNCEMENTS_FILE), store, { log });
    mounts.storeOpened(at, store);
    // LATER 660: the operator's ROUND_SECONDS / MAX_ROUNDS (the in-process rooms' `room` options below) win over a game's 0's
    // original 9 x 300 s at the bridge too, each figure on its own (`placement.ts` `zeroRounds`).
    const roundEnv = roomRoundOverrides({ ROUND_SECONDS: env['ROUND_SECONDS'], MAX_ROUNDS: env['MAX_ROUNDS'] });
    const roundOverrides = { ...(roundEnv.maxRounds !== undefined ? { rounds: roundEnv.maxRounds } : {}), ...(roundEnv.roundSeconds !== undefined ? { roundSeconds: roundEnv.roundSeconds } : {}) };
    // LATER 1921 (CENTRAL-DRAIN-ENDS-GAMES): the split told when central's own SIGTERM drain is under way, so the one-second
    // sweep below ends no placed game for its host unheard while this process drains and stops (`Placement.sweep`)
    if (split) deployWatch = watchDeploy(dataDir, { release: split.release, log });              // LATER 3521
    for (const line of registration.said) log(line);               // the rule, said once
    services = createServices({ store, notices, registration, rounds: parts.rounds, entry: parts.entry, links: parts.links, marks: marks.of, entered: mounts.entered, roundOverrides, maps: allowlist.maps, allCreateGameMaps, briefingRooms: briefingRooms.names, offered: localHost ? () => server.played() : hostsPlayed, allowedOrigins, trustProxy: env['TRUST_PROXY'] === '1', respawnRules, log, rooms: () => server, localMatchRecords: () => localMatchRecords, ...(split ? { split: { ...split, draining: () => server.draining, ...(deployWatch ? { deploy: deployWatch.state } : {}) } } : {}) });
    // The seasonal map on the local host: its files verified beside this process, else such a game is refused (`./localEvent.ts`)
    if (localHost && eventAvailable()) await closeLocalEvent(services, mounts.seasonalMap.ready, log);
    http.push(...mounts.identity(at, services));                   // before the handover's route below
    // PSYNC-2 (a browser adaptation): POST /account/online-handoff, a password sign-in's handoff, whether or not there is a provider
    http.push(onlineHandoffHandler(services.accounts, { log, allowedOrigins, draining: () => server.draining, trustProxy: env['TRUST_PROXY'] === '1' }));
    http.push(signInOptionsHandler({ allowedOrigins, passwords: true, registration }));   // PSYNC-2: GET /account/options
    // MS-4 (MS.R4; the spec's B2): the match records kept as rows -- the hosts' over the control link (with the split, below)
    // and, assists everywhere (gap A), the games central plays itself (its local host) in-process, under
    // CENTRAL_LOCAL_HOST_RECORD_ID_ADAPTATION. PR #753 P1: a placed game's records only from the host its placement names
    // (the split row's, as the results' check); an unplaced game's (FF, Forge, bot, a local one) accepted, bound to its first writer
    // WM-3: each match's region stored at its first part, from the split's directory (`matches.region`, schema 11)
    const regionDirectory = services.split?.directory;
    const matchRecords = new MatchRecords({ store, game: lastingGameFacts(services.lobby, respawnRules), ...(split ? { placedOn: (g: number) => store.splitGame(g)?.placement?.hostId ?? null } : {}), ...(regionDirectory ? { regionOf: (h: string) => regionDirectory.get(h)?.region ?? null } : {}), log });
    if (localHost) localMatchRecords = matchRecords.link;
    http.push(...services.http);
    // LINK-3..5: the public lobby card. Beside the logged-in /lobby routes, and only while the lobby service exists.
    // The takeover: with no page beside this release, the page is fetched from a configured page origin (never the Host's).
    // LCM-13 (LCM.R17 b): the live seams -- /api/live's matchId (the share id's game, `liveGameId`, its open match row,
    // `openMatchOf`), the players card's cells (each named session's medal, `seatToldOf` at its standing, and clan tag,
    // `seatClanTag`; an unnamed or unknown account none) and the ladder rows' tags
    const lobby = services.lobby, ladder = services.ladder;
    // LCM batch 1 (C-2's finding 2): the card renderer's wasm and fonts started now, not on the first card's budget; never awaited
    warmCardRenderer().catch((e: unknown) => log({ level: 'warn', msg: 'card renderer not warmed', error: e instanceof Error ? e.message : String(e) }));
    http.push(lobbyLinkHandler(lobby, {
      trustProxy: env['TRUST_PROXY'] === '1', log, pageOrigins: allowedOrigins, ladder,   // LIVE-3: the ladder
      matches: store,
      // LNS-G (the owner, seat e4, 2026-11-12 ~02:25Z): a Forge guest's cell carries the forge's mark, never a stored account's medal
      playerCells: () => lobby.playerList().map(({ name, guest }) => {
        if (guest) return { name, medal: 0, tag: '', guest: true };
        const a = store.accountByName(name);
        return { name, medal: a ? seatToldOf(store, ladder, a.id).medal : 0, tag: a ? seatClanTagText(store, a.id) : '' };
      }),
      clanTagOf: (accountId) => seatClanTagText(store, accountId),
    }));
    http.push(matchPageHandler({ store, pageOrigins: allowedOrigins, trustProxy: env['TRUST_PROXY'] === '1', log }));   // LCM-8: /match/<id>, its head the match's
    http.push(playerPageHandler({ store, ladder, pageOrigins: allowedOrigins, trustProxy: env['TRUST_PROXY'] === '1', log }));   // LCM-12: /player/<name>, its head the player's
    // LCM-RP (RB-12): /replay/<id>, the launcher's page with the replay's head; the public replays as the stats routes read them
    http.push(replayLinkHandler({
      store, pageOrigins: allowedOrigins, trustProxy: env['TRUST_PROXY'] === '1', log,
      ...(services.split ? { replays: { hosted: services.split.replays, store, directory: services.split.directory } } : {}),
    }));
    // LCM-11a: the leaderboard's /api/ladder/ routes, after the lobby link's (/api/ladder and top.png stay its); one day fold
    // kept a week (made after createServices, MS-2's F5), shared with the stats routes, whose today reads only today
    const weekFold = new DayFold({ rows: (afterId) => store.resultsRowsAfter(RESULTS_AUDIT_FILE, afterId), pending: () => store.pendingRestores(), daysKept: DAY_FOLD_WEEK_DAYS_KEPT_ADAPTATION });
    http.push(leaderboardHandler({ ladder: services.ladder, deletions: () => store.deletions, fold: weekFold, matches: () => boardMatchesOf(store, { log }), matchesSliced: () => new BoardScanRun(store, { log }), defer: (fn) => { setImmediate(fn); }, log, weaponKills: (from) => timedBoardRead('weapon kills', () => store.boardWeaponKills(from), { log }), weaponKillsSliced: () => new WeaponScanRun(store, { log }), weaponSince: () => timedBoardRead('weapon since', () => store.boardWeaponSince(), { log }), clans: { board: () => ladder.clanBoard(), clan: (id) => store.clan(id) } }, { trustProxy: env['TRUST_PROXY'] === '1', log, allowedOrigins, identify: bearerIdentify(services.accounts) }));
    // MS-5 (MS.R1; SL-05): the public /api/stats/ routes, after the lobby link's; made after createServices (the results worker open, MS-2's F5)
    // MS-8: a match's replay link is MS-6's public path, from the same pieces as mountReplays' `public` (the split only)
    http.push(statsApiHandler({
      store, offLadder: (now) => services!.entry.offLadder(now), lobby: services.lobby, ladder: services.ladder, trustProxy: env['TRUST_PROXY'] === '1', log, dayFold: weekFold,
      ...(services.split ? { replays: { hosted: services.split.replays, store, directory: services.split.directory } } : {}),
    }));
    http.push(...mounts.reports(at, store));
    if (services.split) {
      // SA-7c: the token key rotated at the start when older than TOKEN_KEY_MAX_AGE_ADAPTATION (the old one kept for the
      // overlap), then the control link's route on this listener (`/hosts/control`, the match server's `upgrades`).
      if (services.split.keys.rotateIfOlder(Date.now(), TOKEN_KEY_MAX_AGE_ADAPTATION)) log({ level: 'info', msg: 'token key rotated at the start', kid: services.split.keys.activeKid });
      // SA-29 (3.4): and while it runs, past its age (unref'd); its review F1: each rotation told to every live host (keysChanged)
      const placed = services.split;
      startKeyRotation(placed.keys, { now: Date.now, log, onRotated: (kid) => log({ level: 'info', msg: 'token key rotation told', kid, hosts: placed.directory.tellLive({ t: 'keysChanged' }, Date.now()) }) });
      // MS-4 (MS.R4; the spec's B2): the hosts' match records (`matchRecords`, made above), the hosted replays persisted; the
      // hook given, the welcome says matchRecords
      services.split.replays.persistTo(matchRecords.replays);
      control = controlRoute({ ...services.split.link, matchRecords: matchRecords.link }, { trustProxy: env['TRUST_PROXY'] === '1', log });   // the batch review's F2: its caps
      // SA-32 HOST-RELOAD (the release review's B1): hosts.json polled (HOSTS_FILE_POLL_MS_ADAPTATION) and each change applied
      // on this running central -- an added host accepted, a cap at the next placement, a revoke drained or (--now) its link
      // closed and its games ended -- a file that does not parse ignored, logged, the list kept
      hostsWatch = split!.hosts.watch?.(() => { placed.directory.reload(Date.now()); }) ?? null;
      log({ level: 'info', msg: 'split: placing games on validated hosts', release: split!.release, devDoors: split!.devDoors });
      for (const line of marks.said) log({ ...line });
      if (!localHost) {
        services.split.placement.localHostOff();                       // SA-7e: a game no host takes is refused
        log({ level: 'info', msg: 'split: no local host', detail: 'no disc read; a game no validated host takes is refused' });
        log({ level: 'info', msg: 'forge lobbies are placed on validated hosts (SA-7i); one no host takes is refused' });   // SA-7e: no forge room is made here
      }
      // FF-1 (FF.R4, FF.R12; an adaptation): the FF lobbies central keeps open itself -- seeded at the start and at each poll
      // of their configuration (the one-second sweep below), placed on validated hosts only. FF-6 (FF.R7): the configuration
      // is DATA_DIR's ff-lobbies.json (`ff open | close | move`, `./cli/ff.ts`), polled (FF_LOBBIES_FILE_POLL_MS_ADAPTATION)
      // as hosts.json is; with no file it is the code's default, empty: no FF lobby is seeded on any central until the
      // operator's `ff open` (the owner's go-live word, H348). An end carried out is cleared from the file under its lock.
      const ffFile = ffLobbiesFile(join(dataDir, FF_LOBBIES_FILE), { log, lockWaitMs: FF_END_LOCK_WAIT_MS_ADAPTATION });   // FF-6 review F2: an end carried out is cleared, waiting briefly for the lock
      ffFile.watch();                                                // unref'd: holds no process; the stop's flush is as before
      ffState = ffStateWriter(join(dataDir, FF_LOBBIES_STATE_FILE));
      ffLobbies = new FfLobbies({
        lobby: services.lobby, placement: services.split.placement, lobbies: () => ffFile.lobbies(), room: ffRoom.room, log,   // WM-3: CENTRAL_FF_LOBBY_ROOM
        ended: (name, id) => { ffFile.endDone(name, id); },
        reported: (g) => placed.directory.reportedGame(g),
        hostName: (id) => placed.directory.get(id)?.name ?? null,
      });
      pollFf(ffLobbies);
      mounts.lobbies(at, { dataDir, lobby: services.lobby, split: placed, ffNames: () => ffFile.lobbies().map((l) => l.name) });
    }
    http.push(...mounts.last(at, store, services, { timeoutUnseat: (id) => forge.timeoutUnseat(id) }));   // LATER 1684 (`forge` read at call time)
  }

  // FG-25 (FG.R20; a browser/server adaptation, no original): the forge's lobbies -- /lobby/forge/lobby, /lobby/forge/lobbies and a
  // hello's `forge` -- with the services (a bearer is the account's; FG-38, OT.R55: a guest is FG-28's account, given by the
  // accounts and named by the forge's own bearer, `forgeBearerIdentify`, which no other mount takes) and without them
  // (local development: every host and seat a guest's, FG.R21's lobby seat), where the rule takes guests (`registration.guests`). Their HTTP answers the ALLOWED_ORIGINS pages
  // only, as the services'; their rooms are never recorded (REPLAYS_DIR below records the maps' and the games' rooms).
  const forge: ForgeLobbies = new ForgeLobbies({
    rooms: (): MatchServer => server, log, ...(services ? { guests: services.accounts } : {}), ...(registration.guests ? {} : { noGuests: true as const }),
    ...(localHost ? {} : { noLocalHost: true as const }),          // SA-7e: no forge room made here -- one no host takes is refused `full`
    ...(services?.split ? { hosts: services.split.forge } : {}),   // SA-7i P3: placed on a host at its create, with the split
    // LATER 1684 F7: who may not talk or play, as the edition answers it, holds in the forge's lobbies too
    ...(services ? { moderation: { chatRefused: (id: number) => services!.entry.talkRefused(id), playRefused: (id: number) => services!.entry.playRefused(id) } } : {}),
  });
  http.push(forgeLobbyHandler(forge, { allowedOrigins, log, trustProxy: env['TRUST_PROXY'] === '1', ...(services ? { identify: forgeBearerIdentify(services.accounts) } : {}) }));
  http.push(...mounts.always(at));

  // PT-04 (research 240 §6): REPLAYS_DIR set, every room's match is recorded there; unset, nothing is recorded.
  const replaysDir = env['REPLAYS_DIR'];
  let replays: ReplayFiles | undefined;
  if (replaysDir) {
    // PT-24 (W36.R3; research 245 §2): the retention beside it -- unset, the defaults (LATER 900: the budget's the owner's,
    // bounded by the disk at each sweep); a bad value stops the start.
    const retention = replaysRetentionEnv({ REPLAYS_BUDGET_MB: env['REPLAYS_BUDGET_MB'], REPLAYS_KEEP_DAYS: env['REPLAYS_KEEP_DAYS'] });
    if ('error' in retention) {
      console.error(JSON.stringify({ level: 'fatal', msg: retention.error }));
      process.exit(2);
    }
    mkdirSync(replaysDir, { recursive: true });
    replays = new ReplayFiles(replaysDir, (l) => log({ level: 'info', msg: l }), {}, retention);
    log({ level: 'info', msg: 'recording every room', dir: replaysDir, budgetMb: retention.budgetMb, keepDays: retention.keepDays });
    http.push(mountReplays(NODE_REPLAYS_FS, services?.accounts ?? null, {
      allowedOrigins, metricsToken: env['METRICS_TOKEN'] || undefined, dir: replaysDir, log,
      // lane NAMES (`deletedNames.ts`): a deleted profile's name served as its label in every listing, with or without the split
      ...(servicesStore ? { relabel: (players, startedAt, accounts) => servicesStore!.relabelReplayPlayers(players, startedAt, accounts) } : {}),
      ...(services?.split ? { hosted: services.split.replays, public: { keys: services.split.keys, directory: services.split.directory, store: servicesStore, trustProxy: env['TRUST_PROXY'] === '1' } } : {}),   // SA-9: the hosts' replays beside these; MS-6 (MS.R2): every replay public
    }));   // PT-26: /replays, /replays/<id> (W36.R2)
  } else if (services?.split) {
    // SA-9 (SA.R24): under the split with no REPLAYS_DIR, the listing names the hosts' replays alone (fetched at their doors)
    http.push(mountReplays(NODE_REPLAYS_FS, services.accounts, { allowedOrigins, metricsToken: env['METRICS_TOKEN'] || undefined, dir: null, hosted: services.split.replays, public: { keys: services.split.keys, directory: services.split.directory, store: servicesStore, trustProxy: env['TRUST_PROXY'] === '1' }, log }));   // MS-6 (MS.R2): every replay public
  }

  // SA-7e (SA.R3, SA.R16): with no local host, /rooms and /maps are the directory's -- the live hosts' standing rooms and
  // the union of their stems narrowed by MAPS (`hostsPlayed`), with the match server's own `offer: "served"`.
  const directory = !localHost ? services?.split?.directory : undefined;
  const listings = directory ? hostListings({ directory, maps: allowlist.maps, now: Date.now }) : null;
  // SA-14 P1 (its review's F1): /health's hosts, live and placeable, whenever central has a split -- the local host on or off
  const splitDirectory = services?.split?.directory;
  // SA-22: and both numbers of their caps -- the claimed, and central's bound of them (`capClaimed`, `capAllowed`)
  // SA-46b HOST-VISIBILITY: and after those four, why the others are not -- `validated`, `full`, `notPlaceable` (`publicHostCounts`);
  // counts only: /health is public (no name, id, address, digest or host release; no `release` key under `hosts`)
  const hostsHealth = splitDirectory ? (): HostsHealthBody => {
    const now = Date.now();
    return { ...splitDirectory.hostsHealth(now), ...publicHostCounts(splitDirectory.hostViews(now)) };
  } : undefined;
  // SA-46b: /metrics' host series (`hostMetricsLines`) with the split -- answered on the loopback or METRICS_TOKEN's bearer only
  const splitParts = services?.split;
  const route = control;
  const hostLines = splitParts ? (): readonly string[] => hostMetricsLines(splitParts.directory, splitParts.placement, splitParts.counters, route, Date.now()) : undefined;
  // and the edition's own beside them
  const metricsLines = hostLines || services ? (): readonly string[] => [...(hostLines?.() ?? []), ...mounts.metrics()] : undefined;

  // SEAT_CLAIM_ADAPTATION (a local test's knob, no original): the maps' rooms' players, so a full room is a few seats;
  // unset, the default 16 (`MAX_PLAYERS`). A game's room keeps its own CREATE GAME limit (the bridge's). A named value spread
  // below, not a spread of a conditional on `env`: esbuild prints a spread's argument without its parentheses, and the bundle's
  // line then read as a dotenv file name to the artifact leak check (LATER 1615; workflow/tests/test_l1615_bundle_sources.py).
  const roomSeats: { maxPlayers?: number } = env['ROOM_MAX_PLAYERS'] ? { maxPlayers: Math.max(2, Math.min(16, num('ROOM_MAX_PLAYERS', 16))) } : {};

  const server: MatchServer = new MatchServer({
    source,                                                        // SA-7e: the disc's, or none with no local host
    port: env['PORT'] === '0' ? 0 : num('PORT', 8787),            // 0: any free port (the tests read it from the log)
    host: env['HOST'] ?? '0.0.0.0',
    seal: env['S2U_SNAPSHOT_SEAL'] === '1', sealRequired: env['S2U_SEAL_REQUIRED'] === '1',   // THE SNAPSHOT SEAL's switches (a browser adaptation): on only by the owner's act at a deploy
    maps: allowlist.maps,
    allCreateGameMaps,
    build: healthBuild({ RELEASE_NAME: env['RELEASE_NAME'], GIT_COMMIT: env['GIT_COMMIT'], VERSION: env['VERSION'], RELEASE_BUILT_AT: env['RELEASE_BUILT_AT'] }),   // HEALTH-RELEASE: /health's release, commit; LATER 534: its version; NCW-13: builtAt
    room: {
      idleKickMs: num('IDLE_KICK_MS', 240_000),
      ...roomRoundOverrides({ ROUND_SECONDS: env['ROUND_SECONDS'], MAX_ROUNDS: env['MAX_ROUNDS'] }),
      serverName: env['SERVER_NAME'], combatReport: env['COMBAT_REPORT'] === '1',
      ...cellDeathlessSeat(env),   // CPS cell-alive: the live perf cell's dev-only switch; unset, nothing (`../../match/src/cellSeat.ts`)
      ...roomSeats,   // SEAT_CLAIM_ADAPTATION: ROOM_MAX_PLAYERS, a local test's knob (above `server`)
    },
    rules: offeredRules(parseRules(env['RULES']) ?? 'classic', respawnRules), respawnRules,
    trustProxy: env['TRUST_PROXY'] === '1',
    voiceReport: env['VOICE_REPORT'] === '1',   // VOICE-LATE-3: the dev page's voice report (off for a match)
    log,
    http,
    seasonalMap: mounts.seasonalMap,                               // PSYNC-3: the room of it central makes itself, loaded by the edition
    ...(services ? { games: services.bridge } : {}),
    ...(registration.guests ? {} : { guestSeats: false }),
    forge,                                                         // FG-25: the forge lobbies' hellos and their body bound
    allowedOrigins,                                                // the upgrade's Origin check (N2); empty: none
    limits: envLimits({ SOCKETS_PER_ADDRESS: env['SOCKETS_PER_ADDRESS'] }),   // a load test's knob; unset: D9's 8
    metricsToken: env['METRICS_TOKEN'] || undefined,               // /metrics: its bearer only; unset, the loopback only
    ...(replays ? { replays } : {}),                               // PT-04: REPLAYS_DIR's recordings
    ...(control ? { upgrades: [control.hook] } : {}),            // SA-7c: /hosts/control, with SPLIT=1 only
    ...(listings ? { listings } : {}),                             // SA-7e: /rooms and /maps from the directory
    ...(hostsHealth ? { hostsHealth } : {}),                       // SA-14 P1: /health's hosts with the split
    ...(metricsLines ? { metricsLines } : {}),                     // SA-46b: /metrics' host series with the split; the edition's own
    bodyBounds: mounts.bodyBounds(services !== null),
  });

  // HS-035: central's own pause told to the directory first, before the sweeps judge its hosts
  setInterval(() => { services?.split?.directory.pauseSeen(Date.now()); server.resetRates(); services?.sweep(); forge.sweep(); if (ffLobbies) pollFf(ffLobbies); mounts.everySecond(); }, 1000).unref();
  await server.start();
  services?.split?.placement.listening();   // LATER 3458: the hosts can say hello only now; the restart's grace runs from here
  mounts.started(at);                                              // after the listening line: a start that exits early prints none of it

  // NET-DRAIN (OT.R38 / H117, "Finish rounds, keep logins"; research 223 §7): the first SIGTERM or SIGINT refuses new hellos
  // and logins, lets the running rounds finish (at most DRAIN_MAX_MS_PLACEHOLDER) and stops, the sessions' last uses written
  // to the store; a second signal stops at once. The sessions themselves are in the store from their login. SA-42 (SA-37's
  // re-review L2): the placement's owed ends tried once more (`Placement.close`).
  const shutdown = shutdownOnSignals(server, { log, exit: (code) => process.exit(code), flush: () => { mounts.close(); deployWatch?.close(); hostsWatch?.close(); noticesWatch?.close(); announcementsWatch?.close(); control?.close(); services?.split?.placement.close(); services?.accounts.flushSessions(); } });
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

/**
 * SA-7e: `SPLIT_LOCAL_HOST` under `SPLIT=1` -- true (the local host: `1` or unset), false (`0`), or the error naming it;
 * without `SPLIT=1` always true, whatever it says (alone it changes nothing: central as before).
 */
function splitLocalHost(e: NodeJS.ProcessEnv): boolean | { error: string } {
  if (e['SPLIT'] !== '1') return true;
  const v = e[SPLIT_LOCAL_HOST_ADAPTATION] ?? '';
  if (v === '' || v === '1') return true;
  if (v === '0') return false;
  return { error: `SPLIT_LOCAL_HOST is 1 or 0 (got '${v}')` };
}
