import { CROSSROADS_XMAS, CROSSROADS_XMAS_REVISION, eventAvailable } from '@s2u/archive/mapNames';
import { createHash, randomBytes } from 'node:crypto';
import { hitboxTraceRoomOptions } from './hitboxTraceFile';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { Zar, type AssetSource } from '@s2u/archive';
import { isDiscArchiveStem } from '@s2u/archive/discArchives';
import { parseMissionList, type MissionEntry } from '@s2u/scene';
import {
  forkGround, Frame, gameTypeOf, groundGrid, isSessionToken, JOIN_FAILED_CLOSE, loadKitSource, loadSimClips, loadSimSkeletons, offeredRules, parseRules, PROTOCOL_VERSION, RESPAWN_RULES_ENABLED, simKitsFromBytes, simMapFromBytes, SNAPSHOT_HZ, TICK_HZ,
  type ClientEvent, type KitSource, type Rules, type SimClips, type SimKits, type SimMap, type SimSkeleton,
} from '../../viewer/src/sim';
import { SERVER_CLOSING_REFUSAL, type ServerEvent, type Team } from '../../viewer/src/net/protocol';
import { MAP_OFFER_SERVED } from '../../viewer/src/multiplayerMaps';
import { setTurnStepClips } from '../../viewer/src/footPlant';
import { VOICE_REPORT_MIN_INTERVAL_MS, parseVoiceReport } from '../../viewer/src/voice/voiceReport';
import { CLOSE_REPORT_BODY_MAX_BYTES, CLOSE_REPORT_PATH, VOICE_REPORT_BODY_MAX_BYTES, VOICE_REPORT_PATH } from './reportBounds';
import { parseCloseReport } from '../../viewer/src/net/closeReport';
import { SEAL_NONCE_HEX_LENGTH, nextSealIv, sealFrame, sealKey } from '../../viewer/src/net/seal';   // THE SNAPSHOT SEAL (an adaptation)
import { withRespawnPlaces } from './respawnPlaces';
import { authoredRules } from '../../viewer/src/net/rules';
import { DEFAULT_OPTIONS, playedGameType, playedRules, Room, type Conn, type PageStallsReport, type RoomOptions, type VoiceTalkerCounts } from './room';
import { HOSTAGE_ID_BASE } from './extraction';
import { LatencyHistogram, LoopDelay, processLines } from './loadMetrics';
import { FS_WRITE_LINE_MS_ADAPTATION } from './memoryLine';
import { borrowedEscortees, composeForgeSimMap, ForgeBaseUnread, forgeRoomKits, forgeRoomRoster, forgeRosterStems, type RoomRosterDonor } from './forgeSimMap';
import type { Layout } from '../../viewer/src/forge/layout';
import { replayMapHeader, type ReplayHeader } from './replay/format';
import { RoomRecording, type ReplayFiles } from './replay/files';
import type { RoomRecorder } from './replay/recorder';
import type { SeasonalMap, ServerObserver } from './edition';
import { bindScope, peerIsFront } from './trustedFronts';
import { STRIKE_CAUSES, StrikeTally, textFrameType, type StrikeCause } from './strikeTally';
import { botProfiler } from './bots/botProfile';
import { nodeProfileSamplers } from './bots/botProfileNode';
import { RewindTally, ShownTally } from './stats/roomResults';
import {
  DEFAULT_LIMITS, HTTP_HEADERS_TIMEOUT_MS, HTTP_KEEP_ALIVE_TIMEOUT_MS, HTTP_REQUEST_TIMEOUT_MS, HTTP_TIMEOUT_CHECK_MS, limitCounters, LIMITS,
  metricsAllowed, RateBuckets, sendBounded, sendLossy, SOCKETS_FULL_CLOSE, VOICE_BACKLOG_SKIP_PLACEHOLDER, type FloodLimits, type Limit,
} from './limits';
import { releaseBuiltAt } from './releaseStamp';
import { entryColo } from './entryColo';

/**
 * The server (web sprint 3, M3; W3.R6, W3.R9): one HTTP port for `/health`, `/metrics`, `/rooms` and the WebSocket
 * (`/ws`); one `Room` per map and rules (protocol 4: a hello names `respawn` or `classic`, the server's default when it
 * does not), made when its first client says hello and loaded from the private disc directory (never served) -- a
 * map's two rules rooms share one parse of it (`forkSimMap`); the rooms stepped at the game's 60 Hz by a
 * drift-corrected clock; per-connection rate limits; a WebSocket ping/pong heartbeat; JSON-line logs. Respawn rooms
 * are opened since OT.R71 (`RESPAWN_RULES_ENABLED`; `respawnRules` false, a test's, keeps every room classic).
 *
 * The public surface (owner ruling 2026-09-29, OWNER-4): `/health`, `/rooms` (anonymous per-room counts, CORS `*`, an
 * ETag answered with 304 and `Cache-Control: public, max-age=10`, `roomsHeaders`), `/maps` (MAPS-4, OT.R45: the stems
 * this server plays, `playedMaps`, with `/rooms`' headers) and `/ws`; `/metrics` is for the host only (the Caddyfile's
 * 403, the tunnel's ingress). `deploy/README.md` names them and `test/deployEnv.test.ts` pins the set.
 */

export interface ServerOptions {
  source: AssetSource;
  port: number;
  host: string;
  /**
   * The maps a client may ask for (stems, `MP2`): the operator's narrowing of the served set -- the `RUN/MP<n>.ZDB`
   * archives the source holds (MAPS-4, OT.R45: the server plays any map it serves; `playedMaps`); empty: all of them.
   * A stem listed here that the source does not hold is not played.
   */
  maps: readonly string[];
  /** BAM.R4: advertise the explicit all-map CREATE GAME test-server adaptation. */
  allCreateGameMaps?: boolean;
  /**
   * HEALTH-RELEASE (an adaptation with no original: an operator's instrument): the build `/health` names -- the
   * release's name and the commit it was built from (`healthBuild`, from the release's `RELEASE_NAME` and `GIT_COMMIT`).
   * Absent (dev, the tests): `/health` answers null for both.
   */
  build?: HealthBuild;
  room: Partial<RoomOptions>;
  /** The rules of a hello that names none (`RULES`; classic by default, the original's create-game default). */
  rules?: Rules;
  /**
   * Whether respawn rooms are opened (`RESPAWN_RULES_ENABLED`, on since OT.R71, which lifted the owner's ruling of
   * 2026-09-29). Off (a test's), every room is classic: a hello asking for respawn joins the map's classic room.
   */
  respawnRules?: boolean;
  log: (entry: Record<string, unknown>) => void;
  /**
   * `TRUST_PROXY`: the server sits behind a proxy that writes the client's address into `X-Forwarded-For` (Caddy,
   * cloudflared): the address -- the vote ban's key -- is that header's LAST entry. Off, the header is never read.
   */
  trustProxy?: boolean;
  /** The heartbeat's sweep (`HEARTBEAT_MS`); the tests shorten it. */
  heartbeatMs?: number;
  /** The silence a socket is terminated after (`PEER_SILENCE_MS_PLACEHOLDER`); the tests shorten it. */
  peerSilenceMs?: number;
  /** The wait for a hello (`HELLO_MS`); the tests shorten it. */
  helloMs?: number;
  /** PT-04: how long `stop` waits for the replay files to finish (`REPLAYS_IDLE_LIMIT_MS`); the tests shorten it. */
  replaysIdleLimitMs?: number;
  /**
   * The services' HTTP handlers beside the routes above, asked in order before the 404: each answers true when the path
   * is its own (SVC-05's `textsHandler`, `/texts/*`, mounted by ONL-04 for SELECT UNIVERSE's query; research 147 §4).
   * `main.ts` mounts them only with a data directory (`DATA_DIR`); the deploy's public surface is the owner's (HUMAN_TASKS H32).
   * A handler may also hand its work back as a promise: the path is then its own, whatever the promise answers, and a
   * rejection is that request's error (`requestFailed`).
   */
  http?: readonly ((req: IncomingMessage, res: ServerResponse) => boolean | Promise<void>)[];
  /**
   * SVC-07a's bridge (`bridge.ts`, research 159 §2): a hello naming a `game` is resolved by it -- the game's match room,
   * the account's name and seat -- instead of a map's room. Absent: such a hello is refused (`no such game`).
   */
  games?: GameJoin;
  /**
   * FG-25 (FG.R20; a browser/server adaptation, no original): the forge's lobbies (`forgeLobby.ts`) -- a hello naming a
   * `forge` lobby is seated in its room (`joinForge`), and a `/lobby/forge/` request's body may reach `ForgeJoin.bodyBytes` (a
   * layout). Absent: such a hello is refused (`no such lobby`).
   */
  forge?: ForgeJoin;
  /**
   * The page origins a WebSocket upgrade may come from (`ALLOWED_ORIGINS`, the list the services' HTTP handlers check;
   * the SVC-07a fix round's N2). Set and non-empty: an upgrade whose `Origin` header names another page is refused 403
   * before the socket opens -- a browser always sends the header, so no other site's page can open a socket here in its
   * visitor's name (today the ticket rides the hello's body, so nothing ambient is at stake; a ticket in a cookie would
   * be). An upgrade with no `Origin` at all is not a browser's (a bot, a probe, the tests' sockets) and passes, as
   * before. Unset or empty (no `DATA_DIR`, the test room of `?mp`): every upgrade passes, as before. LATER 110: a refused
   * upgrade has taken the address's request bucket first (past it, 503 as any request), is counted `upgrade_origin`, and
   * logs its `refused` line at most once a window for the whole server (the counter keeps the volume, the line a sample).
   */
  allowedOrigins?: readonly string[];
  /** The flood limits (`limits.ts`, an unpublished note): D9 (a)'s numbers, any overridden (the tests shrink them). */
  limits?: Partial<FloodLimits>;
  /**
   * `METRICS_TOKEN`: set, /metrics answers only a request bearing it (`Authorization: Bearer`); unset, only the loopback
   * with no proxy header (`metricsAllowed`; an unpublished note).
   */
  metricsToken?: string;
  /**
   * The HTTP timeouts in ms (`limits.ts`: HTTP_HEADERS_TIMEOUT_MS, HTTP_REQUEST_TIMEOUT_MS, HTTP_KEEP_ALIVE_TIMEOUT_MS;
   * an unpublished note, slowloris); the tests shorten them.
   */
  httpTimeouts?: { headers?: number; request?: number; keepAlive?: number };
  /**
   * PT-04 (web sprint 33; research 240 §6): `REPLAYS_DIR`'s recordings. Set, every room this server makes -- a map's
   * (`dedicated`) and a game's (`game`) -- records each match it plays to `.s2r` (`RoomRecording`); a room's recording
   * ends when the room is dropped (`removed`), throws in its step (`error`) or the server stops (`removed`). A
   * replay instrument with no original (REPLAY_ADAPTATION): the rooms' bytes to their pages are the same with it set.
   */
  replays?: ReplayFiles;
  /**
   * VOICE-LATE-3 (research 226 §3.3; `VOICE_REPORT=1`, read by `main.ts`): a PLAYTEST INSTRUMENT WITH NO ORIGINAL, off
   * unless set, off for a match (as `COMBAT_REPORT` is). On, `POST /dev/voice-report` takes a development page's posted
   * voice counters (`../../viewer/src/voice/voiceReport` `VOICE_REPORT_ADAPTATION`: the fixed shape `parseVoiceReport`
   * reads, at most `VOICE_REPORT_BODY_MAX_BYTES`, one a session per `VOICE_REPORT_MIN_INTERVAL_MS`, from a page seated on
   * this server at the request's own address, from an `allowedOrigins` page when the list is set) and logs each as one
   * `voice report` line with the session's room and the relay's own numbers for the same window; anything else is
   * refused and logged nothing. It changes nothing a room does. Off, the path is a 404.
   */
  voiceReport?: boolean;
  /**
   * LATER 62 (`CLOSE_REPORT=1`, read by `main.ts`; `../../viewer/src/net/closeReport` `CLOSE_REPORT_ADAPTATION`): a
   * DEVELOPMENT AND PLAYTEST INSTRUMENT WITH NO ORIGINAL, off unless set, never on in a release. On, the server keeps each
   * seated socket's close a short while (`CLOSE_REPORT_RECENT_MS`, at most `CLOSE_REPORT_RECENT_MAX`, in memory only) and
   * `POST /dev/close-report` takes a development page's report of how its match ended against one -- the same seat, the
   * same address, each close once -- logging one `close report` line (the room, the seat, the page's fields, the server's
   * own close code); no name, account, ticket or address in it. It changes nothing a room does. Off, the path is a 404.
   */
  closeReport?: boolean;
  /**
   * THE SNAPSHOT SEAL REQUIRED (`S2U_SEAL_REQUIRED=1`, read by `main.ts`; a BROWSER ADAPTATION with no original, the
   * product track; `../../viewer/src/net/seal`): on, a hello without `seal: true` is
   * refused 4003 'seal required' -- only a page that reads sealed snapshots is seated. Turning it on is the owner's act
   * at a deploy (every page served must say the word first). Off (the default): nothing is refused for it, and a hello
   * without the word gets the clear frames as before.
   */
  sealRequired?: boolean;
  /**
   * THE SNAPSHOT SEAL's SWITCH (`S2U_SNAPSHOT_SEAL=1`, read by each entry: `main.ts`, `forgeProcess.ts`, `standing.ts`,
   * central's `main.ts`; a BROWSER ADAPTATION): on, a hello that says `seal: true` gets
   * its snapshots sealed. Off (the default: a server built without it, every test harness and browser spec): the word
   * is ignored, every frame is clear as before, and `sealRequired` refuses nobody. Turning it on is the owner's act at
   * a deploy; turning it off again is the way back.
   */
  seal?: boolean;
  /** Whether a maps' hello with no ticket is seated as a guest; false: refused (`ROOMS_CLOSED_REASON`). Absent: `GUEST_SEATS_IN_UNCOUNTED_ROOMS_DEFAULT`. */
  guestSeats?: boolean;
  /**
   * SA-7a (the server split): `game` -- a match process's server, running one placed game (`main.ts`, `game.ts`): no map's
   * room (a hello by `map` is refused 4004 'no such map'), no `/rooms` or `/maps` (central's: SA.R3, SA.R16), and a drain
   * refuses none of central's paths (`DRAIN_REFUSED_PATHS`: it serves none). Absent: today's server, unchanged.
   */
  role?: 'game';
  /**
   * SA-7h (the server split, SA.R14; a product-track adaptation): a **standing room**'s seats (`./standing.ts`) -- every
   * maps' hello is seated by its room token alone, an account's (`MapSeat`) or a typed-name guest's (`StandingGuest`'s `guestName`:
   * the token's name, no account, renamed never), and one without a good token is refused; no guest by a typed name.
   * Absent: today's maps' hello (`GUEST_SEATS_IN_UNCOUNTED_ROOMS_DEFAULT`, the bridge's `mapSeat`).
   */
  standing?: StandingSeats;
  /**
   * SA-7c (the server split; a product-track adaptation): upgrades on paths another part of this process owns (central's
   * `/hosts/control`, `controlRoute.ts`), each answering true when the path is its own and it took the socket. Such an
   * upgrade passes the Origin check and the address's request bucket as the page's does, then is handed over with an
   * error listener already on its socket (#317); a path no owner claims is refused 404 (`refuseUpgrade`); `stop()` lets
   * every socket handed over go. Absent or empty: any path but `/ws` is destroyed at once, as before.
   */
  upgrades?: readonly UpgradeOwner[];
  /**
   * SA-7e CENTRAL-NO-LOCAL-HOST (the server split, SA.R3, SA.R16; a product-track adaptation): central's `/rooms` and
   * `/maps` bodies when it has no local host -- its directory's (`Directory.roomsBody`, `mapsBody`), read at each request
   * and answered with today's headers (`roomsHeaders`). Absent: today's bodies, the server's map rooms and its played maps.
   */
  listings?: { rooms(): string; maps(): string };
  /** SA-14 P1: central's hosts for `/health`, live and placeable (`Directory.hostsHealth`), whenever it has a split; absent, no `hosts` field. */
  hostsHealth?: () => { live: number; placeable: number };
  /**
   * SA-46b HOST-VISIBILITY (the server split; a product-track adaptation): central's host series for `/metrics`
   * (`central/src/hostMetrics.ts` `hostMetricsLines`), after this server's own; `/metrics` answers only as `metricsAllowed`
   * says (the loopback, or `METRICS_TOKEN`'s bearer). Absent: `/metrics` as before.
   */
  metricsLines?: () => readonly string[];
  /**
   * The client error beacon, part B (2026-11-05; an instrument, product track): a route's own declared-body bound, by its
   * exact path (the query aside), above the services' `httpBody` -- central's `POST /client-errors` takes a 16 KB report
   * (`central/src/clientErrorsHttp.ts`), and its handler holds that bound itself as the body streams. Absent: every
   * path but the forge's is held to `httpBody`, as before.
   */
  bodyBounds?: Readonly<Record<string, number>>;
  /**
   * PSYNC-3: the edition's observer, or null (`./edition.ts` `ServerObserver`, which says when each of its members is
   * called). The match process always says it; absent (central's own server, a forge lobby's, a standing room's): none.
   */
  observer?: ServerObserver | null;
  /**
   * PSYNC-3: the edition's seasonal map, for its room (`makeRoom`). The match process and central always hand it. Absent
   * (a forge lobby's server, a standing room's, a tool's): that room is refused.
   */
  seasonalMap?: Pick<SeasonalMap, 'load'>;
}

/**
 * SA-7e CENTRAL-NO-LOCAL-HOST (SA.R2: central holds no disc; an adaptation, the console had no central server): the source
 * of a central with no local host (`SPLIT_LOCAL_HOST=0`, `central/src/main.ts`). It holds no file and refuses every read;
 * given it, the boot reads nothing and logs `NO_DISC_BOOT_LINE` alone in place of the missing files' warnings -- no map
 * is served, so a hello by `map` is refused 4004 'no such map' as for any map not served. Any other source boots as before.
 */
export const NO_DISC_SOURCE: AssetSource = Object.freeze({
  list: (): Promise<string[]> => Promise.resolve([]),
  read: (path: string): Promise<Uint8Array> => Promise.reject(new Error(`${path}: central holds no disc (SA.R2)`)),
});
/** SA-7e: the boot's one line with `NO_DISC_SOURCE` (the seat's word, 2026-10-18). */
export const NO_DISC_BOOT_LINE = 'no disc: central serves no rooms of its own';

/** SA-7c: an owner of an upgrade path (`ServerOptions.upgrades`): true when it took the socket. */
export type UpgradeOwner = (req: IncomingMessage, socket: Duplex, head: Buffer) => boolean;

/** A hello naming a game, as the bridge answers it: the room and how to seat the page, or a refusal's reason. */
export type GameJoinAnswer = GameSeat | { refused: string };

/** SVC-07a: what the match server asks the bridge (`GameBridge`). */
export interface GameJoin {
  join(ev: Extract<ClientEvent, { type: 'hello' }>): Promise<GameJoinAnswer>;
  /** A game's room threw in its step and was dropped (`stepRoom`): its game ends. */
  roomFailed?(room: Room): void;
  /**
   * HARD-SEAT (an unpublished note): a maps' hello that carries a ticket -- the account's seat in the room keyed
   * `where` (`MP2/classic`), or a refusal (no live session; the account seated in another room).
   */
  mapSeat?(ticket: string, where: string): MapSeat | { refused: string };
}

/**
 * FG-25 (FG.R20, FG.R21; a browser/server adaptation, no original): what the match server asks the forge's lobbies
 * (`forgeLobby.ts` `ForgeLobbies`). `join`: the lobby's seat for a hello naming it -- an account's (the bridge's
 * `mapSeat` name and room token) or a guest's (`account` null) -- shaped as a game's (`GameSeat`: its room, its name,
 * the lobby's text events), or a refusal. `bodyBytes`: the bound of a `/lobby/forge/` request's body (a layout's JSON).
 */
export interface ForgeJoin {
  /** FG-38 R1: the stored lobby's own id for a hello's, or null -- asked before the bridge's `mapSeat`, which keys on it. */
  idOf(id: string): string | null;
  /** FG-43: `account` carries `MapSeat`'s account id and guest mark -- the lobby binds a guest to itself by them (`forgeLobby.ts`). */
  join(id: string, who: { account: { name: string; session: string; accountId: number; guest?: true } | null; hostTicket?: string; watch: boolean }): GameSeat | { refused: string };
  readonly bodyBytes: number;
  /** A forge lobby's room threw in its step and was dropped (`stepRoom`): its lobby closes. */
  roomFailed?(room: Room): void;
  /**
   * SA-7i P3 (the server split): a host's forge process -- every forge hello seated by its forge token (`ev.token`) alone,
   * the account's seat it names, or a refusal; never the bridge's `mapSeat`. Absent (central's own lobbies): as before.
   */
  tokenSeat?(token: unknown, id: string): MapSeat | { refused: string };
  /**
   * SA-29's review F1: a forge token by a key this process does not hold yet (central rotated) -- a wait for it, the hello
   * judged again after (`tokenSeat`); null when there is none to wait for. Absent: never waits.
   */
  awaitKey?(token: unknown): Promise<void> | null;
}

/**
 * SA-7h: a typed-name guest's seat in a standing room -- the room token's name; no account, no hold. Its own member name,
 * `guestName`, never `MapSeat`'s `guest` mark (OT.R55's forge guest, an account's seat), so the two never read as each other.
 */
export interface StandingGuest { guestName: string }
/** SA-7h (`ServerOptions.standing`): a standing room's hello seated by its room token (`ev.token`), for the room `where`. */
export interface StandingSeats {
  seat(token: unknown, where: string): MapSeat | StandingGuest | { refused: string };
  /** SA-29's review F1: as `ForgeJoin.awaitKey`, for a room token. */
  awaitKey?(token: unknown): Promise<void> | null;
}

/** HARD-SEAT: an account's seat in a maps' room, as the bridge gives it (`GameJoin.mapSeat`). */
export interface MapSeat {
  /** The account's persona name: the room's player name, never the hello's; no `name` event renames it. */
  name: string;
  /** MAPSEAT-ACCOUNT: the session's account id (`attach`'s; a guest's is negative), so a reader needs no second lookup. */
  accountId: number;
  /** MAPSEAT-ACCOUNT: FG-28's mark -- a forge guest's seat (OT.R55; a forge room only); absent for an account. */
  guest?: true;
  /** The account's room session token in that room, the server's: its second socket there takes the seat over. */
  session: string;
  /** The room seated the page on `conn`. */
  seated(conn: Conn): void;
  /** The page is gone (its close, or the room refused it). Called once. */
  left(): void;
  /**
   * LOGIN-CRASH (central `accounts.ts` PARKED_SEAT_NOT_HOLDING_ADAPTATION): the seat's socket closed without the page's
   * `bye` and the room parked it (OT.R59, NET-RES.R4): no connection is behind it until a hello takes it or `left` ends
   * it. At most once, before `left`.
   */
  parked?(): void;
}

/**
 * HARD-SEAT (an unpublished note; OT.R26): whether a hello without a ticket -- a guest's typed name -- may sit in a
 * maps' room (`?mp`, the test room). The maps' rooms count no result (an unpublished note), so guests stay, as today; a
 * game made through the list never takes one (the bridge needs a live ticket). An owner's default under OT.R26, the
 * decision left open (D3's "as the original" for watchers stands).
 */
export const GUEST_SEATS_IN_UNCOUNTED_ROOMS_DEFAULT = true;
/** A maps' hello refused where no guest is seated: the page shows it as it is, to one who is signed in too (its hello says no account). */
export const ROOMS_CLOSED_REASON = 'these rooms are closed on this server';

/** One page's seat in a game's room, as the bridge gives it. */
export interface GameSeat {
  room: Room;
  /** The account's name: the room's player name, never the hello's. */
  name: string;
  /** OT.R59 (RECONNECT-GHOST): the seat's account (the bridge's), for the room's resume rule (`Room.hello`'s `as.account`). */
  accountId?: number;
  /**
   * The account's room session token in this game, the server's: the hello is seated under it, so the account's second
   * socket takes its seat over in place (`Room.hello`'s takeover), never by a leave.
   */
  session?: string;
  /** The game's host: it takes the SEALs (`Lobby.join`'s host), or `side`. */
  host: boolean;
  /**
   * CLAN-JOIN (research 308 §4.2): the host's own side (TERRORISTS in a clan game of affiliation 1), or the side a clan
   * game's rule forces on a playing joiner (`Room.hello`'s `side`: full, refused "Too many players"). Absent: the balance.
   */
  side?: Team;
  /** LATER 1800: where `side` came from (an FF rotation's kept side, or a clan rule), for the room's operator line only. */
  sideFrom?: 'retained' | 'clan';
  /** The seat's join type is a watcher's. */
  watch: boolean;
  /**
   * LATER 85 (research 322 section 5.3): the seat's console joined a launched game and has not loaded its level -- the
   * bridge's late flag (+0xcc, its `SeatEntry.late`). A classic room gives such a seat no body until its `loaded`.
   */
  late?: boolean;
  /** The room seated the page as `id`. */
  seated(id: number, conn: Conn): void;
  /** The page is gone: its socket closed, or the room refused it after `join`. Called once. */
  left(): void;
  /** LOGIN-CRASH: the seat parked by its socket's unannounced close (as `MapSeat.parked`). At most once, before `left`. */
  parked?(): void;
  /**
   * The other end answered the server's own close of the seat's connection: that close's code came back, as a browser
   * sends it. Not for a dead line or a terminated socket (1006), nor for a close the page had begun itself (a silent line
   * given up, 1000): that page took nothing more from this connection. At most once, before `left`; not for a seat parked by that end.
   */
  answered?(): void;
  /** A text event of the game lobby's (`lobbyReady`, `switchTeams`, `launch`): true when the bridge took it. */
  text(ev: ClientEvent): boolean;
}

/** Frames a connection may send a second before the extras are dropped, and the burst it may run up. */
const RATE = { binary: 120, text: 40 };
/** A frame larger than this closes the connection (a command batch is 51 bytes, a fire event under 300). */
const MAX_PAYLOAD = 4096;
/** A connection that says nothing for this long after connecting is closed: it never said hello. */
const HELLO_MS = 10_000;
/** Body ids are one byte on the wire (`./codec`): 1..255; a room's members 1..`MEMBER_ID_CAP`, the hostages above. */
const MAX_ID = 255;
/** The WebSocket's path: an upgrade anywhere else is refused. */
const WS_PATH = '/ws';
/**
 * UPGRADE-REFUSAL-CLOSE (OT.R26; a server bound with no original, not a game value): the longest a refused upgrade's
 * socket is kept for its refusal to flush before it is destroyed anyway. Node's server keeps a socket half open and an
 * upgraded one is outside its request and header timeouts, so a refusal that only ended our side would leave the socket
 * to the client, uncounted by the caps, and `stop()` waiting on it.
 */
export const REFUSED_UPGRADE_FLUSH_MS_ADAPTATION = 1000;

/**
 * Answers a refused upgrade and closes its socket: destroyed once the answer is flushed, or at
 * REFUSED_UPGRADE_FLUSH_MS_ADAPTATION if it never is. Node takes its own error listener off a socket it hands to
 * `upgrade`, so one is put back here: a client's reset during the flush ends the socket, never the process.
 */
export function refuseUpgrade(socket: Duplex, response: string): void {
  socket.on('error', () => socket.destroy());
  const timer = setTimeout(() => socket.destroy(), REFUSED_UPGRADE_FLUSH_MS_ADAPTATION);
  timer.unref();
  socket.end(response, () => { clearTimeout(timer); socket.destroy(); });
}
/**
 * The heartbeat (a server policy, not a game value): every sweep pings each socket at the WebSocket protocol level
 * (RFC 6455 section 5.5.2; browsers answer on their own). Each ping carries the sweep's clock and its pong echoes it
 * (section 5.5.3), so each pong is timed against its own ping: that seat's round trip (`noteSeatRtt`, PT195-4). A
 * socket not heard from (no pong) for longer than
 * `PEER_SILENCE_MS_PLACEHOLDER` is terminated -- its close frees its seat (LATER 13: one missed sweep no longer drops a
 * seated socket). The heartbeat counts no game frames; the room's silence sweep does (HARD-FLOOD): a watcher that sends
 * no frame for the idle kick's time is closed 4009 (`Room.idle`, `WATCHER_IDLE_CLOSE`) -- the page pings every 2 s while
 * it watches.
 */
export const HEARTBEAT_MS = 5_000;

/**
 * NCW-1 (B-count; an operator's switch, no original): `S2U_REWIND_PROBE=0` in the server's environment turns the rooms'
 * rewind-outcome instrument off (`RoomOptions.rewindOutcome` false: no second read of a round at its `viewTick`, no
 * `rewind` line, the `/metrics` series at zero) -- for a host whose step cost matters more than the measure. Unset, or
 * any other value, leaves it on; a room option the caller sets wins (`MatchServer`'s constructor lays `opts.room` over it).
 */
export function rewindProbeRoomOptions(env: Readonly<Record<string, string | undefined>>): Partial<RoomOptions> {
  return env['S2U_REWIND_PROBE'] === '0' ? { rewindOutcome: false } : {};
}

/**
 * How often a seated connection's round trip is written (`msg: 'rtt'`), ms. The first sample is written at once, then
 * one line each interval (PT195-4, LATER 329): the playtest's log had no per-seat number. A labelled adaptation, as
 * the ping itself is (`room.ts` `PING_FROM_HEARTBEAT_ADAPTATION`).
 */
export const RTT_LOG_EVERY_MS_ADAPTATION = 30_000;

/**
 * The `rtt` line's fields (PT195-4): `seat`, `rttMs`, `ping`, `map` as before; lag read v4 s6 (an operator's instrument,
 * the product track, no original): `pageStallMaxMs` and `pageStalls100`, the seat's page stalls from its app ping as the
 * room stored them (`Room.pageStalls`), only when it has some -- a seat that never sent them writes the line as before.
 */
export function rttLine(seat: number, rttMs: number, ping: number, map: string, stalls: Readonly<PageStallsReport> | null): Record<string, unknown> {
  return {
    level: 'info', msg: 'rtt', seat, rttMs, ping, map,
    ...(stalls ? { pageStallMaxMs: stalls.pageStallMaxMs, pageStalls100: stalls.pageStalls100 } : {}),
  };
}

/**
 * LATER 13: how long a socket may go unheard (no pong to the heartbeat's pings) before the sweep terminates it, in ms.
 * A chosen server tolerance, not the original's: 20 s rides out a multi-second stall (host load, a hitch, a background
 * tab) across three missed sweeps, where the one-sweep rule dropped and re-seated a slow socket mid-round 5-10 s after
 * it went quiet. The original: its SCE-RT per-app tick `FUN_00624dc0` pings a peer in state 2 not heard from in
 * 1500 ms and re-sends JOIN every 3 s, and in a round the DME TCP channel carries only `RT_MSG_CLIENT_ECHO`
 * keepalives (`desktop@be557831:docs/research/18-online-round-start.md:80-84,283,290-291`, the desktop's decomp
 * reading); its silence threshold for dropping a peer is not read. Settles: what moves a peer out of state 2
 * (`FUN_00624dc0`'s callers, `rt_msg_client_idisconnect`'s callers), or a capture suspending one PCSX2 peer for
 * 10/20/30/60 s. Research 223 §4. [placeholder]
 */
export const PEER_SILENCE_MS_PLACEHOLDER = 20_000;

/**
 * RATE_BANK_ADAPTATION (NET-RES-1; OT.R77, LATER 359; a server policy under OT.R27, no game value -- the original's
 * DME channel has no rate close to read): a connection banks the part of each rate window's allowance (`RATE`) it did
 * not use, and a frame past the window's rate takes a banked frame before it is a strike. The bank is bounded by the
 * longest silence the heartbeat keeps a socket through -- `PEER_SILENCE_MS_PLACEHOLDER` and one sweep
 * (`HEARTBEAT_MS`), 25 s as shipped: 3000 binary and 1000 text frames (`rateBank`). Why: a page sends a command batch
 * each 60 Hz tick (`walk.ts` `tap` -> `client.ts` `tick`) and a ping each 2 s whatever its socket's state, so a stalled
 * link delivers its whole backlog in the window it recovers in; counted against that one window, a stall of more than
 * about 5.4 s was closed 4005 (never parked, OT.R59 F2), the seat freed and, behind it, a late seat closed 4007 (the
 * owner's game 260, 2026-10-23; `test/rateFlush.test.ts`). A stall the heartbeat keeps banks at least what it held back
 * (120 a second against the page's 60 commands and its voice's 12.5); a flood still closes once its bank is spent, and
 * a socket banks only what its windows left unused -- none before its first sweep, though its first window, only part
 * of a second (the sweep runs on the server's clock), banks its whole unused allowance (120, 40). No limit, strike count, close or game timing changes.
 */
export const RATE_BANK_ADAPTATION = 'a quiet connection banks its unused rate allowance, up to the heartbeat\'s longest silence' as const;

/**
 * LATER 1955 RECONNECT-SHORT-DROP (R373, R377; a labelled adaptation of the port's own netcode -- the original has no
 * reconnect, `KEPT_RECONNECT_READING`): the rate close (4005, `strike`) of a seated connection parks its seat as a drop
 * -- no `bye` -- this many times a round; the next in the same round departs as before (`bye`: OT.R59 F2). The close
 * itself always happens. The count is the room's, on the seat (`Room.rateClosed`), zeroed at each round's start.
 * The owner (2026-12-01T22:05:27Z, verbatim): "i believe i tried to give a 30s-1m grace on drops like that" and "let's
 * go with the test-driven case that could resolve this, now knowing my intent" -- his intent, as R373 says it back: a
 * brief drop that returns inside the grace gets its living body back and no death, whatever ended the old socket. A
 * flooder gains at most one return a round into the same body, which stands hittable while parked
 * (`RECONNECT_ALIVE_WINDOW_MS_ADAPTATION`, then `takeAway` with the recent-hit credit): never an unkillable body.
 * OT.R59 F2 ("the server's own close is a leave") is amended by this and by `SEND_BACKLOG_CLOSE_PARKS_ADAPTATION` (MISSION OT.R59).
 */
export const RATE_CLOSE_PARKS_ONCE_A_ROUND_ADAPTATION = 1;

/**
 * LATER 1955 RECONNECT-SHORT-DROP (R373, R377; a labelled adaptation, as `RATE_CLOSE_PARKS_ONCE_A_ROUND_ADAPTATION`): the
 * send-backlog close (1008, `sendBounded`, an unpublished note) is the server's outbound queue to a reader that stalled
 * -- the player's network, which the page cannot force but by not reading -- so it no longer sets `bye`: the close is
 * kept (the socket gone, its backlog dropped) and the seat is parked as any unannounced drop (OT.R59 F2 amended). The
 * owner's words and intent are `RATE_CLOSE_PARKS_ONCE_A_ROUND_ADAPTATION`'s.
 */
export const SEND_BACKLOG_CLOSE_PARKS_ADAPTATION = true;

/** `RATE_BANK_ADAPTATION`'s bound for each rate, frames: `RATE` over the heartbeat's longest kept silence. */
export function rateBank(heartbeatMs: number, peerSilenceMs: number): { binary: number; text: number } {
  const seconds = (peerSilenceMs + heartbeatMs) / 1000;
  return { binary: Math.round(RATE.binary * seconds), text: Math.round(RATE.text * seconds) };
}

/**
 * NET-DRAIN (OT.R38 / H117, the owner 2026-10-06: "Finish rounds, keep logins"; research 223 §7): the most a drain
 * waits for the running rounds before the server stops anyway, in ms. The source is the round's length: the longest
 * round the original's CREATE GAME sets is respawn's 20 minutes (`RTimeValve` 20 -> `mp_max_round_time` 1200 s,
 * `dlgCreateGame.rdr`'s `set_respawn_valve`; research 179 §13.3, PROVEN), past classic's 4-10 minutes (240-600 s,
 * `SetRT_valve`; research 203); the margin, one minute, covers a round's end after its clock -- TIME EXPIRED's 15 + 1 s,
 * an elimination's hold (at most 2 + 20 + 1 s, `eliminatedHoldS`), a bomb planted at the clock's end (`FUSE_S` 30 s,
 * then its result's 2 + 2 + 20 + 1 s). No original: the console had no server to restart; a server policy. Settles: the
 * owner's number. [placeholder]
 */
export const DRAIN_MAX_MS_PLACEHOLDER = (1200 + 60) * 1000;

/**
 * CHT (product track, an adaptation): `DRAIN_MAX_MS` from the environment. Unset or empty is
 * `DRAIN_MAX_MS_PLACEHOLDER`, so a trusted host that does not set it is unchanged. A whole number of
 * milliseconds from 1 through that placeholder. A community panel whose stop wait is 10 minutes sets
 * 540000 (9 minutes) or lower, so the drain finishes before the panel's SIGKILL.
 */
export function parseDrainMaxMs(text: string | undefined): number | { error: string } {
  if (text === undefined || text === '') return DRAIN_MAX_MS_PLACEHOLDER;
  if (!/^[1-9]\d*$/.test(text)) {
    return { error: `DRAIN_MAX_MS must be a whole number of milliseconds from 1 to ${DRAIN_MAX_MS_PLACEHOLDER} (got '${text.slice(0, 32)}')` };
  }
  const n = Number(text);
  if (n > DRAIN_MAX_MS_PLACEHOLDER) {
    return { error: `DRAIN_MAX_MS must be a whole number of milliseconds from 1 to ${DRAIN_MAX_MS_PLACEHOLDER} (got '${text.slice(0, 32)}')` };
  }
  return n;
}

/**
 * NET-DRAIN: a hello during the drain is refused as the server refuses any hello it will not seat -- the `refused` event
 * and the close (4003, as 'not logged in'); the page shows the line and retries on its backoff (`NetPage`). The constant's
 * home is the protocol (`viewer/src/net/protocol.ts`), shared by the page. A server adaptation.
 */
export { SERVER_CLOSING_REFUSAL };

/**
 * NET-DRAIN: the HTTP requests refused during the drain -- a new login, a new account, a new game or briefing room, a
 * join of either -- each
 * answered 503 with the Medius status its page already reads as a refusal: the login's LoginFailed (-995, `MEDIUS` in
 * `accounts.ts`: "Login Failure", `FUN_002eefa0` D:L191179-191182), the registration's RegistrationFailed (-994), the
 * lobby's MediusFail (-966, `LOBBY_STATUS.Fail` in `lobby.ts`). A session's own requests (its keep-alive, its logoff, the
 * lists) are answered as ever, so a page in its lobby keeps its session through the restart.
 */
export const DRAIN_REFUSED_PATHS: Readonly<Record<string, number>> = {
  '/account/login': -995, '/account/create': -994,
  '/account/online-handoff': -995,
  '/lobby/create-game': -966, '/lobby/join-game': -966,
  '/lobby/create-channel': -966, '/lobby/join-channel': -966,
};

/** HEALTH-RELEASE (an adaptation): the build `/health` names; null where it is not known. */
export interface HealthBuild {
  release: string | null;
  /** NCW-13: the release's build time, `RELEASE_BUILT_AT` (`releaseStamp.ts`'s form, UTC to the minute); null when unset or
   * malformed; absent for a caller that never names it (match's, the forge's and the standing rooms' processes). */
  builtAt?: string | null;
  commit: string | null;
  /** LATER 534 (OT.R90): the release's `v*` tag (release.env's `VERSION`); absent when it has none. */
  version?: string;
}

/**
 * HEALTH-RELEASE (an adaptation with no original): the release and the commit `/health` names, from the release's
 * environment -- `RELEASE_NAME` (`deploy/nightly.sh`'s `<yyyymmdd>-<short sha>`, written into `release.env`; box.sh's
 * `-r2` of a same-day re-run never reaches it) and `GIT_COMMIT` (its full sha, the same file). Only those forms are
 * echoed -- a release name that is not `<8 digits>-<hex sha>`, a commit that is not a hex sha, is null -- so nothing else
 * the environment holds (a path, a word or a token set by hand) can reach the public `/health`. What it shows: the short
 * sha is in the page's bundle already (`vite.config.ts`'s `rev-parse --short`); the full sha is in the replays' header
 * (`recording()`) and now in `/health`.
 * LATER 534 (OT.R90): `VERSION`, the release's `v*` tag (`deploy/central/stage.sh` writes it into `release.env` when the
 * released commit has one), named as `version` -- only a tag's form (`v` and two to four dot-separated numbers, an
 * optional `-` suffix of letters, digits and dots, at most 40 characters); anything else, or none, leaves the key out, so
 * a release without a tag answers exactly as before.
 * NCW-13 (a deploy adaptation): `RELEASE_BUILT_AT`, the release's build time (`release.env`, written by stage.sh and
 * nightly.sh; `releaseStamp.ts`'s one form, `YYYY-MM-DDTHH:MMZ`), named as `builtAt` beside `release` -- null when unset or
 * of another form -- whenever the caller names the variable (central's main.ts always does); a caller that does not
 * answers exactly as before.
 */
export function healthBuild(env: { RELEASE_NAME?: string | undefined; GIT_COMMIT?: string | undefined; VERSION?: string | undefined; RELEASE_BUILT_AT?: string | undefined }): HealthBuild {
  const release = env.RELEASE_NAME ?? '';
  const commit = env.GIT_COMMIT ?? '';
  const version = env.VERSION ?? '';
  return {
    release: /^\d{8}-[0-9a-f]{7,40}$/.test(release) ? release : null,
    ...('RELEASE_BUILT_AT' in env ? { builtAt: releaseBuiltAt(env.RELEASE_BUILT_AT) } : {}),
    commit: /^[0-9a-f]{7,40}$/.test(commit) ? commit : null,
    ...(version.length <= 40 && /^v\d+(?:\.\d+){1,3}(?:-[0-9A-Za-z.]+)?$/.test(version) ? { version } : {}),
  };
}

/**
 * Operator/test adaptation: only an explicitly supplied positive clock/count overrides Room's original defaults.
 * Unset or invalid values leave the choice to the room's played rules (research 348 §1); no classic fallback is
 * injected into a respawn room. These environment knobs do not enable the parked ruleset.
 */
export function roomRoundOverrides(env: { ROUND_SECONDS?: string | undefined; MAX_ROUNDS?: string | undefined }): Partial<Pick<RoomOptions, 'roundSeconds' | 'maxRounds'>> {
  const seconds = Number(env.ROUND_SECONDS), rounds = Number(env.MAX_ROUNDS);
  return {
    ...(Number.isFinite(seconds) && seconds > 0 ? { roundSeconds: seconds } : {}),
    ...(Number.isFinite(rounds) && rounds > 0 ? { maxRounds: rounds } : {}),
  };
}

/** How a drain ended: no room left, the bound reached (`DRAIN_MAX_MS_PLACEHOLDER`), or the server stopped under it. */
export type DrainEnd = 'finished' | 'bound' | 'stopped';

/** What the signals' handler needs of the server (`shutdownOnSignals`). */
export interface Drainable {
  drain(maxMs?: number): Promise<DrainEnd>;
  stop(): Promise<void>;
}

/**
 * NET-DRAIN: `main.ts`'s SIGTERM and SIGINT. The first drains (`MatchServer.drain`), then stops the server (the
 * recordings' bounded wait, `REPLAYS_IDLE_LIMIT_MS`, then the sockets), flushes what the services hold for the store (the
 * sessions' rows and last uses) and exits 0; a second signal during the drain stops at once the same way -- the drain cut
 * short, the rounds still running ended where they are, their recordings closed and given the same bounded wait (a file
 * not finished by then stays a readable `.part`, as at any stop); any later one does nothing more. Each step logged:
 * `draining`, `stopping now`, `stopped`.
 */
export function shutdownOnSignals(server: Drainable, o: {
  log: (entry: Record<string, unknown>) => void; exit: (code: number) => void; flush?: () => void; maxMs?: number;
}): (signal: string) => void {
  let phase: 'running' | 'draining' | 'stopping' = 'running';
  const stop = (): void => {
    phase = 'stopping';
    void server.stop().then(() => {
      try { o.flush?.(); } catch (e) { o.log({ level: 'error', msg: 'flush on stop failed', error: e instanceof Error ? e.constructor.name : typeof e }); }
      o.log({ level: 'info', msg: 'stopped' });
      o.exit(0);
    });
  };
  return (signal) => {
    if (phase === 'running') {
      phase = 'draining';
      o.log({ level: 'info', msg: 'draining', signal });
      void server.drain(o.maxMs).then(() => { if (phase === 'draining') stop(); });
    } else if (phase === 'draining') {
      o.log({ level: 'warn', msg: 'stopping now', signal });
      stop();
    }
  };
}

export interface Session {
  id: number; room: Room | null; socket: WebSocket; binary: number; text: number; strikes: number; address: string;
  /** SVC-07a: the seat a game's hello was given (`games`), else null. */
  game: GameSeat | null;
  /** HARD-SEAT: the account's seat a maps' hello with a ticket was given (`mapSeat`), else null (a guest). */
  account: MapSeat | null;
  /** SA-7h: a standing room's guest seated under its room token's name: no `name` event renames it. */
  named?: boolean;
  /** A hello is being answered (the room's load, then its `hello`): a second hello is refused, not answered twice. */
  joining: boolean;
  /** SA-29's review F1: this socket's hello has waited once for its token's key; the next judgment is final. */
  keyWaited?: boolean;
  /** When the socket last answered a heartbeat ping (`performance.now()`; its connection's time before the first). */
  heardAt: number;
  /** A frame threw inside the room: logged once per connection. */
  threw: boolean;
  /** RECONNECT-GHOST's instrument (OT.R59): when a newer connection took this socket's seat (`takeoverLine`), else null. */
  replacedAt: number | null;
  /** OT.R59 (step 2): the seated socket said `bye` (the page leaves on purpose): its close is never parked. */
  bye: boolean;
  /** The code the server closed this connection with (`Conn.close`), the first one; absent while it did not. */
  closedWith?: number;
  /** NET-4005 (`./strikeTally`, a playtest instrument): its strikes by cause and its frames by kind, logged at a 4005. */
  tally: StrikeTally;
  /** NET-4005: when the socket connected (`performance.now()`), the `rate close` line's age. */
  openedAt: number;
  /** NET-RES-1 (`RATE_BANK_ADAPTATION`): the frames banked from its windows' unused allowance, each rate's. */
  banked: { binary: number; text: number };
  /** The entry colo (`./entryColo`; an operator's instrument, product track, no original): the upgrade's `cf-ray`
   *  suffix, read once at connect, on each `joined` line; null without a well-formed header. No address. */
  colo: string | null;
  /**
   * THE SNAPSHOT SEAL (a BROWSER ADAPTATION): set at a hello that said `seal: true` (its
   * nonce on the connection's `Conn.seal`): the key and the next iv, a u32 counter started at a random value and
   * advanced at each snapshot sealed. Absent: the clear frames.
   */
  seal?: { key: Uint32Array; iv: number; start: number };
}

/** What the heartbeat sweeps: when the socket was last heard from, and the socket. */
export interface Beat {
  heardAt: number;
  /** `ping`'s payload is the sweep's clock (`String(now)`), echoed by the pong (`pongSentAt`, PT195-4). */
  socket: { ping(data?: string): void; terminate(): void };
}

/**
 * One heartbeat sweep at `now` (the clock `heardAt` is on): a socket unheard for longer than `silenceMs`
 * (`PEER_SILENCE_MS_PLACEHOLDER`) is terminated; each other one is pinged (its pong sets `heardAt`). Returns how many
 * were terminated.
 */
export function sweepHeartbeat(beats: Iterable<Beat>, now: number, silenceMs = PEER_SILENCE_MS_PLACEHOLDER): number {
  let dropped = 0;
  for (const b of beats) {
    if (now - b.heardAt > silenceMs) { b.socket.terminate(); dropped++; continue; }
    try { b.socket.ping(String(now)); } catch { /* a socket closing under the sweep: its close is on the way */ }
  }
  return dropped;
}

/**
 * PT195-4 (the takeover review's F1): when a pong's ping was sent -- the sweep's clock its payload carried, echoed back
 * (`sweepHeartbeat`) -- so a pong that comes after the next ping is still timed against its own. 0 (no round trip) when
 * the payload is empty, not a number, or later than `now`.
 */
export function pongSentAt(data: Buffer, now: number): number {
  if (data.length === 0) return 0;
  const sent = Number(data.toString('latin1'));
  return Number.isFinite(sent) && sent > 0 && sent <= now ? sent : 0;
}

/**
 * The client's address, the vote ban's key (`Room.banned`). Behind a trusted proxy it is the LAST `X-Forwarded-For`
 * entry: Caddy (v2) replaces a client's own header with the peer it saw, Cloudflare appends that peer after it, so
 * the last entry is the proxy's word either way and a client's own entries only ever come before it.
 * SA-7g: the header is read only from a trusted front (`trustedFronts.ts`: the loopback, plus `TRUSTED_PROXIES` --
 * compose names its network there, so its proxy's word is still read); from any other peer the peer is the address,
 * so a client reaching the process directly cannot forge it.
 */
export function clientAddress(forwarded: string | string[] | undefined, remote: string | undefined, trustProxy: boolean): string {
  if (trustProxy && forwarded !== undefined && peerIsFront(remote)) {
    const entries = (Array.isArray(forwarded) ? forwarded.join(',') : forwarded).split(',').map((e) => e.trim()).filter(Boolean);
    const last = entries.at(-1);
    if (last) return last;
  }
  return (remote ?? '').trim();
}

/**
 * A room's own copy of a shared parse (PL-10; MAP-02): the doors (`DoorSet`) rewrite the hull's points in place and the
 * world's state (`WorldState`) its owners' active bits, so every room -- doors or none -- has its own owners, its own
 * points and the grid over them (`forkGround`): no flag is shared between two rooms on one map. Everything else (the
 * spawn slots, the doors' specs, the metadata, the name) is read only and shared. `map` must be the pristine parse.
 */
export function forkSimMap(map: SimMap): SimMap {
  const ground = forkGround(map.ground);
  return { ...map, ground, grid: groundGrid(ground) };
}

/**
 * Each side's types' skeletons for the room's hit volumes (`Room` `TeamHitBodies`; web sprint 5 S2: the four ARMORY
 * columns a side, `chartype.rdr` order); empty, or null for a type, where they did not read.
 */
/** Every type's skeleton of a map (`loadSimSkeletons`): each side's, and (HX-2) the hostages' -- the room's hit volumes. */
type TeamSkeletons = { catalogue?: import('../../viewer/src/characters/catalogue').CharacterCatalogue; seal: readonly (SimSkeleton | null)[]; terrorist: readonly (SimSkeleton | null)[]; escortees?: readonly (SimSkeleton | null)[] };
/** A side's first type's model for the log, or what stands in for it. */
const modelOf = (side: readonly (SimSkeleton | null)[]): string | null => side[0]?.model ?? null;

/**
 * PT-04 (research 240 §6): how long `stop` waits for the replay files closed at the stop to be gzipped and renamed
 * before it resolves anyway. A chosen value of this port (a shutdown bound, no original: REPLAY_ADAPTATION), not a
 * game value: long enough for an hour's file on a sound disk, short of a supervisor's kill.
 */
export const REPLAYS_IDLE_LIMIT_MS = 10_000;

export class MatchServer {
  private readonly rooms = new Map<string, Room>();
  /** SVC-07a: the games' rooms (`makeRoom`, `addRoom`), stepped with the maps' but not listed on `/rooms`. */
  private readonly gameRooms = new Set<Room>();
  private readonly loading = new Map<string, Promise<Room>>();
  /** Each map's parse, kept pristine and shared by its rules rooms (`forkSimMap`); its kits are read only, shared too. */
  private readonly parsed = new Map<string, Promise<{ map: SimMap; skeleton: TeamSkeletons; kits: SimKits | null }>>();
  private clips: SimClips | null = null;
  /** The arsenal (web sprint 4): `RUN/ZWEAPON.ZAR` and `READERC.ZAR`'s kits, read once at the start (`loadKitSource`). */
  private kits: KitSource | null = null;
  /** PF-12: `READERC.ZAR/missionlist.rdr`'s multiplayer maps (`parseMissionList`), each map's game type; empty unread. */
  private missions: ReadonlyMap<string, MissionEntry> = new Map();
  /** MAPS-4: the map stems the source holds (`servedMaps`, read once: at the start, or a game's first room before it). */
  private served: ReadonlySet<string> = new Set();
  private servedRead: Promise<ReadonlySet<string>> | null = null;
  /** SA-7a: the boot's disc reads, once (`load`). */
  private booted: Promise<void> | null = null;
  private readonly http: HttpServer;
  private readonly wss: WebSocketServer;
  /** SA-7c: the sockets handed to an `upgrades` owner and still open (`stop()` lets them go). */
  private readonly handedOver = new Set<Duplex>();
  private timer: NodeJS.Timeout | null = null;
  private readonly sessions = new Set<Session>();
  /** PSYNC-3: the edition's observer (`ServerOptions.observer`); null: none. */
  private readonly observer: ServerObserver | null;
  private readonly started = Date.now();
  /** Step timings: the last second's worst and mean, milliseconds. */
  private readonly stepMs: number[] = [];
  /**
   * VOICE-LATE (research 226 §3.2): the longest the tick's timer fired late since the last `resetRates`, ms -- the event
   * loop's lag, a cheap probe beside the tick's own duration (`stepMs`), so a playtest tells a busy server from drops.
   */
  private loopLagMs = 0;
  /**
   * LOAD-TEST READINESS (d) (an operator's instrument, no original): each tick's lateness behind its slot, ms -- every
   * tick in a histogram and the last second's worst -- and the event loop's delay, read by `/metrics` (`./loadMetrics`).
   */
  private readonly tickLate = new LatencyHistogram();
  private readonly lateMs: number[] = [];
  private readonly loopDelay = new LoopDelay();
  private bytesOut = 0;
  private ticks = 0;
  /**
   * LATER 163 (an operator's and a test's instrument, no original): the steps the clock dropped -- a stall's backlog past
   * five, the clock re-phased to the wake (`loop`) -- in whole steps, each re-phase's fraction of a step carried
   * (`dropCarry`) so `ticks + ticksDropped` is the clock's whole periods since its start, whatever the host's load.
   * `/metrics` `s2u_ticks_dropped_total`, a total as `s2u_ticks_total` is (never reset by `resetRates`).
   */
  private ticksDropped = 0;
  private dropCarry = 0;
  private lastBeat = 0;
  /** NCW-1 (B-count; an instrument): the rooms' classed rounds since the start, `/metrics` `s2u_rewind_rounds_total`. */
  private readonly rewindTally = new RewindTally();
  /** NCW-17 (an instrument): the rooms' rounds by the claim's lead over the picture, and its misses, `/metrics` `s2u_shown_*`. */
  private readonly shownTally = new ShownTally();
  /** The server's options; `room`, every room's, laid over `S2U_REWIND_PROBE`'s (`rewindProbeRoomOptions`, NCW-1). */
  private readonly opts: ServerOptions;
  /** When each seated socket last had its round trip logged (PT195-4); absent until the first sample. */
  private readonly rttLoggedAt = new Map<Session, number>();
  /** HARD-FLOOD: the limits in force, the refusals counted, the open sockets by address, the HTTP buckets. */
  private readonly limits: FloodLimits;
  private readonly refused = limitCounters();
  /** NET-4005 (`./strikeTally`): every strike by its cause, `/metrics` `s2u_strike_total{cause}`. */
  private readonly struck = Object.fromEntries(STRIKE_CAUSES.map((c) => [c, 0])) as Record<StrikeCause, number>;
  /** NET-RES-1 (`RATE_BANK_ADAPTATION`): the most a connection banks, each rate's, from this server's heartbeat. */
  private readonly bank: { binary: number; text: number };
  private readonly perAddress = new Map<string, number>();
  private readonly httpBuckets: RateBuckets;
  /**
   * LATER 110: an origin refusal's `refused` line written in this window (`resetRates` clears it): one line a second at
   * most for the whole server -- the `upgrade_origin` counter keeps the volume, the line is a sample.
   */
  private originLogged = false;
  private proxyWarned = false;
  /** SA-7g's review F2: the warning for a proxy header from a peer that is no trusted front, written once. */
  private frontWarned = false;
  /** NET-DRAIN: the drain once begun (`drain`); from then no hello and no login is taken, to the stop. */
  private drained: Promise<DrainEnd> | null = null;
  /** The drain still waiting on rounds: its end and its bound's timer; null once ended. */
  private drainWait: { end: (how: DrainEnd) => void; timer: NodeJS.Timeout; since: number } | null = null;
  /** The rooms the drain has seen playing a round: their close is that round's end (the log's reason). */
  private readonly drainPlayed = new WeakSet<Room>();
  /** VOICE-LATE-3: a game's room's name in the voice lines (`game/<MAP>/<game id>`, as its replays' key; `roomLabel`). */
  private readonly roomLabels = new WeakMap<Room, string>();
  /** VOICE-LATE-3: each room's `voiceCounts` at the last `voice` line (the line's differences). */
  private readonly voiceLogged = new WeakMap<Room, Map<number, VoiceTalkerCounts>>();
  /** VOICE-LATE-3: each session's last voice report -- when, and its room's `voiceCounts` then (the window's differences). */
  private readonly voiceReported = new WeakMap<Session, { at: number; room: Room; counts: Map<number, VoiceTalkerCounts> }>();
  /** LATER 62: the seated sockets' closes a page may report (`closeReport`), oldest first; in memory only, never logged. */
  private readonly recentCloses: { address: string; id: number; room: string; code: number; at: number }[] = [];

  constructor(opts: ServerOptions) {
    // HITBOX-TRACE (`./hitboxTraceFile`, a dev instrument): `S2U_HITBOX_TRACE=<path>` names the rooms' trace file; unset, nothing
    this.opts = { ...opts, room: { ...rewindProbeRoomOptions(process.env), ...hitboxTraceRoomOptions(process.env), ...opts.room } };
    this.observer = opts.observer !== undefined ? opts.observer : null;
    this.limits = { ...DEFAULT_LIMITS, ...opts.limits };
    const prof = botProfiler();   // BOP-1 (an instrument, S2U_BOT_PROFILE=1 only): its minute line through this server's log
    if (prof) { prof.sink = (entry) => this.opts.log(entry); prof.samplers ??= nodeProfileSamplers(); }
    this.bank = rateBank(opts.heartbeatMs ?? HEARTBEAT_MS, opts.peerSilenceMs ?? PEER_SILENCE_MS_PLACEHOLDER);
    this.httpBuckets = new RateBuckets(this.limits.httpRate, this.limits.httpBurst);
    // HARD-FLOOD-2 (an unpublished note): a request's headers, its whole body and an idle kept-alive connection are bounded,
    // so a client trickling bytes holds no connection for long; Node sweeps for them every HTTP_TIMEOUT_CHECK_MS (at most
    // the request's own bound, for the tests' short ones). An upgraded socket leaves the parser: these never touch it.
    const t = opts.httpTimeouts ?? {};
    const requestTimeout = t.request ?? HTTP_REQUEST_TIMEOUT_MS;
    this.http = createServer({
      headersTimeout: Math.min(t.headers ?? HTTP_HEADERS_TIMEOUT_MS, requestTimeout),
      requestTimeout,
      keepAliveTimeout: t.keepAlive ?? HTTP_KEEP_ALIVE_TIMEOUT_MS,
      connectionsCheckingInterval: Math.min(HTTP_TIMEOUT_CHECK_MS, Math.max(100, Math.floor(requestTimeout / 4))),
    }, (req, res) => this.requestAlone(req, res));
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD, perMessageDeflate: false });
    const origins = new Set(opts.allowedOrigins ?? []);
    this.upgradeOrigins = origins;                                // SA-7h F3: replaced by `allowOrigins`
    const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
      // SA-7c: a path another owner may hold (`upgrades`) goes on to the same checks; with none, any path but the page's
      // is destroyed at once, as before.
      const page = req.url?.startsWith(WS_PATH) === true;
      if (!page && !opts.upgrades?.length) { socket.destroy(); return; }
      this.proxyCheck(req);
      const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, this.opts.trustProxy === true);
      // NET-STORE (OT.R26; research 223 §5): an upgrade is an HTTP request and takes the address's request bucket, as
      // `request` does (an unpublished note's one limiter for every path), so a churn of upgrades from one address is
      // bounded too; refused before the handshake with the socket cap's 503, counted as `http_rate`. LATER 110: taken
      // before the origin check, so an origin refusal is metered like any request, never free.
      if (!this.httpBuckets.take(address)) {
        this.count('http_rate');
        refuseUpgrade(socket, 'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      // The SVC-07a fix round's N2: another page's Origin refused 403 (`allowedOrigins`). LATER 110 (OT.R26): counted
      // `upgrade_origin`, its `refused` line written at most once a window (`originLogged`, reopened by `resetRates`).
      const origin = req.headers.origin;
      if (origins.size > 0 && typeof origin === 'string' && !origins.has(origin)) {
        this.count('upgrade_origin');
        refuseUpgrade(socket, 'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        if (!this.originLogged) { this.originLogged = true; this.opts.log({ level: 'info', msg: 'refused', reason: 'origin', address }); }
        return;
      }
      if (!page) { this.handOver(req, socket, head); return; }     // SA-7c: metered above, never a page's socket cap
      // an unpublished note: the socket caps, checked before the handshake (the address as `connect` keys it).
      const full = this.socketsFull(address);
      if (full) {
        this.count(full);
        refuseUpgrade(socket, 'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.connect(ws, req));
    };
    // As a request (`requestAlone`): an upgrade that fails ends its own socket only. The socket's close lets go what
    // `connect` counted for it, once `connect` has its close listener on.
    this.http.on('upgrade', (req, socket, head) => {
      try { upgrade(req, socket, head); } catch (e) {
        this.opts.log({ level: 'error', msg: 'upgrade failed', error: e instanceof Error ? e.constructor.name : typeof e });
        socket.on('error', () => undefined);
        socket.destroy();
      }
    });
  }

  /**
   * SA-7c: an upgrade on another owner's path, handed over. #317's lesson: the socket's errors are held in this tick,
   * before any owner runs (an owner that only takes the socket, or a client resetting mid-handshake, never reaches the last
   * resort); a path no owner claims is refused with `refuseUpgrade`, never a bare end; each socket taken is kept until its
   * close, so `stop()` lets it go.
   */
  private handOver(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on('error', () => socket.destroy());
    let taken = false;
    try {
      taken = (this.opts.upgrades ?? []).some((owner) => owner(req, socket, head));
    } catch (e) {
      this.opts.log({ level: 'error', msg: 'an upgrade owner threw: refused', error: e instanceof Error ? e.constructor.name : typeof e });
      taken = false;
    }
    if (!taken) {
      if (!socket.destroyed) refuseUpgrade(socket, 'HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    if (socket.destroyed) return;
    this.handedOver.add(socket);
    socket.once('close', () => this.handedOver.delete(socket));
  }

  /**
   * SA-7a (the server split): the boot's disc reads alone -- the clips, the kits, `missionlist.rdr`, the served list and
   * the `maps` line -- once; `start` runs it first. A match process loads its game's map between the two (`main.ts`).
   */
  load(): Promise<void> {
    this.booted ??= this.boot();
    return this.booted;
  }

  private async boot(): Promise<void> {
    if (this.opts.source === NO_DISC_SOURCE) {
      // SA-7e: no disc -- nothing read, nothing served, the one line (the clips, kits and mission list stay absent)
      this.servedRead = Promise.resolve(this.served);
      this.opts.log({ level: 'info', msg: NO_DISC_BOOT_LINE });
      return;
    }
    try { this.clips = await loadSimClips(this.opts.source); setTurnStepClips(this.clips.clips); } catch (e) {   // R4P-301: the plant's leg
      this.opts.log({ level: 'warn', msg: 'no MOTION_P.ZAR: movers run without the clips\' root motion, and without the standing turn\'s foot plant (R4P-301)', error: String(e) });
    }
    this.kits = await loadKitSource(this.opts.source);
    if (!this.kits) this.opts.log({ level: 'warn', msg: 'no RUN/ZWEAPON.ZAR or READERC.ZAR: every player carries the baked M4A1 SD and Mark 23' });
    // PF-12 (research 192 s1): each map's game type, for its rooms' rules (`SimMap.gameType`).
    try { this.missions = parseMissionList(Zar.parse(this.kits?.readerc ?? await this.opts.source.read('RUN/READERC.ZAR'))); } catch (e) {
      this.opts.log({ level: 'warn', msg: 'no missionlist.rdr: every room plays the SUPPRESSION rules', error: String(e) });
    }
    await this.servedMaps();
    this.opts.log({ level: 'info', msg: 'maps', played: this.played() });   // MAPS-4: what a hello may name
  }

  async start(): Promise<number> {
    await this.load();
    await new Promise<void>((resolve) => this.http.listen(this.opts.port, this.opts.host, resolve));
    this.loopDelay.start();                                      // LOAD-TEST READINESS (d): /metrics' event loop delay
    this.loop();
    const address = this.http.address();
    const port = typeof address === 'object' && address ? address.port : this.opts.port;
    // The ad6e4de827 review's close: where it is bound in words and the port, never the host (the
    // operator's own HOST); the head `"msg":"listening","port":` is kept, start scripts and tests read the port from it.
    this.opts.log({ level: 'info', msg: 'listening', port, bind: bindScope(typeof address === 'object' && address ? address.address : this.opts.host) });
    return port;
  }

  async stop(): Promise<void> {
    // PSYNC-3: the rooms the edition's observer is told of at the end, collected before anything below removes one
    const heldRooms = new Set<Room>([...this.rooms.values(), ...this.gameRooms]);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.loopDelay.stop();
    // The order (NET-DRAIN beside PT-04): the drain is over (ended here if a stop cut it short); every room's recording
    // ends with the server (`removed`) and gets its bounded wait to be finished; then the sockets close (1001) and the
    // ports. After a drain no room plays a round, so the pages left wait those seconds in a still room.
    this.endDrain('stopped');
    const replays = this.opts.replays;
    if (replays) {
      for (const room of [...this.rooms.values(), ...this.gameRooms]) room.closeRecording('removed');
      // PT-04 review A: bounded -- a stalled disk never hangs the shutdown; what is unfinished stays a readable .part.
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise<'limit'>((resolve) => { timer = setTimeout(() => resolve('limit'), this.opts.replaysIdleLimitMs ?? REPLAYS_IDLE_LIMIT_MS); });
      const ended = await Promise.race([replays.idle().then(() => 'idle' as const), limit]);
      clearTimeout(timer);
      if (ended === 'limit') this.opts.log({ level: 'warn', msg: 'replay files unfinished at stop (left as .part)', files: replays.pending() });
    }
    // OT.R59 (step 2; the review's F1, F2): every pending park ends (its deferred lefts fired), and the server's own
    // closes are announced (never parked).
    for (const room of [...this.rooms.values(), ...this.gameRooms]) room.endParks();
    for (const s of this.sessions) { s.bye = true; s.socket.close(1001, 'server stopping'); }
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
    // SA-7c: the sockets handed to an `upgrades` owner (central's control links) go with the server; each owner sees its close.
    for (const s of [...this.handedOver]) s.destroy();
    await new Promise<void>((resolve) => this.http.close(() => resolve()));
    if (this.observer !== null) this.observer.stopped(heldRooms, this.sessions);   // last: after every send and close
  }

  /**
   * The pages joined to a room now, players and spectators (a socket that has not said its hello is no user): SELECT
   * UNIVERSE's USERS (+0x224, web research 147 §1), handed to SVC-05's `ServerTexts` by `main.ts`.
   */
  userCount(): number {
    let n = 0;
    for (const s of this.sessions) if (s.room) n++;
    return n;
  }

  // ---- the drain (NET-DRAIN, OT.R38 / H117) ----

  /** Whether a drain has begun: new seats and the logins and joins are refused until the stop. */
  get draining(): boolean {
    return this.drained !== null;
  }

  /**
   * Begins the drain (research 223 §7): from now every hello is refused (`SERVER_CLOSING_REFUSAL`) but one that takes back
   * a seat in a running round (`drainRefuses`), and the logins and joins answered 503 (`DRAIN_REFUSED_PATHS`); a room with
   * no round running -- in its lobby, waiting, loading, between rounds, or with no page left -- is closed at once, its
   * sockets told 1001 (the going-away close the page reconnects on); a room playing a round is stepped on until the round
   * ends (`Room.roundRunning`), then closed the same way. Ends `finished` when no room is left, `bound` at `maxMs` (the
   * rooms still playing are closed by the stop), `stopped` if the server stops first. A second call answers the same
   * drain. It does not stop the server: the caller does (`shutdownOnSignals`).
   */
  drain(maxMs = DRAIN_MAX_MS_PLACEHOLDER): Promise<DrainEnd> {
    if (this.drained) return this.drained;
    this.drained = new Promise<DrainEnd>((end) => {
      const rooms = [...this.rooms.values(), ...this.gameRooms];
      this.opts.log({ level: 'info', msg: 'drain started', rooms: rooms.length, rounds: rooms.filter((r) => this.playing(r)).length, maxMs });
      this.drainWait = { end, since: Date.now(), timer: setTimeout(() => this.endDrain('bound'), maxMs) };
      this.drainRooms();
    });
    return this.drained;
  }

  /**
   * SA-43c RESTART-NOTICE, Part 2 (an adaptation of the transport): the host's restart notice, from the supervisor's
   * `system` down the pipe, told to every connection of every room this server holds -- a map's room, a game's, a forge
   * lobby's -- as the room's `system` event (`Room.tellSystem`), which the page routes as the original routes the server's
   * system message (research 345 section 2). Nothing else: the drain says nothing of its own (the controller's ruling).
   * LATER 261: `restartAt`, a lead's, handed on: each room keeps the latest and tells each later welcome
   * (`Room.tellSystem`); the server keeps nothing -- every process makes its room before its `ready`, where the
   * supervisor tells it the notice holding (a later room-making path would need a hand-off here).
   */
  tellSystem(severity: number, text: string, restartAt?: number): void {
    for (const room of [...this.rooms.values(), ...this.gameRooms]) room.tellSystem(severity, text, restartAt);
  }

  /**
   * HS-202 (an adaptation of the transport): while draining, whether a hello for `room` is refused -- every one but the
   * hello that takes back a seat the room holds in a round still going on, so a line dropped in a drained round costs
   * such a player nothing more than at any other time (who holds no such seat: research 223 §7.4). Nothing new is
   * seated, and the drain waits for the round as before.
   */
  private drainRefuses(room: Room, session: string | undefined, watch: boolean): boolean {
    return this.drained !== null && !(this.playing(room) && room.takesBack(session, watch));
  }

  private refuseClosing(session: Session, conn: Conn, extra: Record<string, unknown> = {}): void {
    this.refuse(session, conn, SERVER_CLOSING_REFUSAL.code, SERVER_CLOSING_REFUSAL.reason, extra);
  }

  /** A room's round goes on: one is running and a page is there to play it (an empty room is never stepped). */
  private playing(room: Room): boolean {
    const s = room.stats();
    return s.players + s.spectators > 0 && room.roundRunning;
  }

  /** Each tick of a drain: every room whose round is not going on is closed; with none left the drain ends. */
  private drainRooms(): void {
    if (!this.drainWait) return;
    for (const [key, room] of [...this.rooms]) {
      if (this.playing(room)) this.drainPlayed.add(room);
      else { this.rooms.delete(key); this.closeRoom(room, key); }
    }
    for (const room of [...this.gameRooms]) {
      if (this.playing(room)) this.drainPlayed.add(room);
      else { this.gameRooms.delete(room); this.closeRoom(room, null); }
    }
    if (this.rooms.size === 0 && this.gameRooms.size === 0) this.endDrain('finished');
  }

  /** A drained room's end: logged, and each of its sockets closed 1001 (its close leaves the room as any close does). */
  private closeRoom(room: Room, key: string | null): void {
    const s = room.stats();
    this.opts.log({ level: 'info', msg: 'drain room ended', map: room.map.stem, room: key, game: key === null, round: s.round, reason: this.drainPlayed.has(room) ? 'round finished' : 'no round' });
    room.reportCut();                                             // LATER 3498: before a park ends or a page is closed
    if (this.opts.replays) room.closeRecording('removed');        // PT-04: gone from the rooms, its recording ends here
    room.endParks();                                              // OT.R59 F1: its parks end with it
    for (const session of this.sessions) if (session.room === room) { session.bye = true; session.socket.close(1001, 'server stopping'); }
    // The edition's observer is NOT told here: the rooms closed after it in this drain, and the callback's later sends, come first
  }

  private endDrain(how: DrainEnd): void {
    const w = this.drainWait;
    if (!w) return;
    this.drainWait = null;
    clearTimeout(w.timer);
    this.opts.log({ level: 'info', msg: 'drain ended', end: how, ms: Date.now() - w.since, rooms: this.rooms.size + this.gameRooms.size });
    w.end(how);
  }

  // ---- the clock ----

  private loop(): void {
    const period = 1000 / TICK_HZ;
    const beat = this.opts.heartbeatMs ?? HEARTBEAT_MS;
    const silence = this.opts.peerSilenceMs ?? PEER_SILENCE_MS_PLACEHOLDER;
    let next = performance.now();
    this.lastBeat = next;
    let due = next;
    const run = (): void => {
      const now = performance.now();
      this.loopLagMs = Math.max(this.loopLagMs, now - due);       // VOICE-LATE: the event loop's lag, the probe
      due = Number.POSITIVE_INFINITY;
      let steps = 0;
      while (next <= now && steps < 5) {
        const t0 = performance.now();
        // LOAD-TEST READINESS (d): how far behind its own slot this tick runs (an instrument; the stepping is unchanged).
        this.tickLate.observe(t0 - next);
        this.lateMs.push(Math.max(0, t0 - next));
        if (this.lateMs.length > TICK_HZ) this.lateMs.shift();
        for (const [key, room] of [...this.rooms]) this.stepRoom(room, key);
        for (const room of [...this.gameRooms]) this.stepRoom(room, null);
        this.stepMs.push(performance.now() - t0);
        if (this.stepMs.length > TICK_HZ) this.stepMs.shift();
        this.ticks++;
        if (this.ticks % TICK_HZ === 0) this.loopDelay.roll();
        next += period;
        steps++;
      }
      // PT195-4 (the takeover review's F2): the heartbeat after the ticks, on a fresh clock, so a ping's send time
      // carries none of this callback's tick work.
      const swept = performance.now();
      if (swept - this.lastBeat >= beat) {
        this.lastBeat = swept;
        // NCW-7 (`PING_SCORE_RESEND_MS_ADAPTATION`): the last sweep's pongs are folded; a moved ping marks its room's board.
        for (const room of [...this.rooms.values(), ...this.gameRooms]) room.notePingSweep();
        sweepHeartbeat(this.sessions, swept, silence);
      }
      if (next < now - period * 5) {                            // a long stall is dropped, not replayed
        this.countDropped((now - next) / period);               // LATER 163: counted (an instrument; the stepping is unchanged)
        next = now;
      }
      if (steps > 0) this.drainRooms();                         // NET-DRAIN: a round that ended this tick closes its room
      const wait = Math.max(0, next - performance.now());
      due = performance.now() + wait;
      this.timer = setTimeout(run, wait);
    };
    this.timer = setTimeout(run, 0);
  }

  /** LATER 163: `steps` periods of a stall dropped (fractional), counted whole with the fraction carried (`ticksDropped`). */
  private countDropped(steps: number): void {
    this.dropCarry += steps;
    const whole = Math.floor(this.dropCarry);
    this.ticksDropped += whole;
    this.dropCarry -= whole;
  }

  /**
   * One room's tick, alone (the SVC-07a fix round's N3): the bridge's callbacks run inside a game room's step
   * (`onRoundStart`, `onAbandon`), so a throw in one room is caught here, logged by the error's class only (never its
   * message, which may carry a page's input), and that room is ended -- dropped, its sockets closed (1011), a game's
   * game ended through the bridge (`roomFailed`) -- while every other room and the process run on.
   */
  private stepRoom(room: Room, key: string | null): void {
    try {
      if (room.stats().players + room.stats().spectators > 0) room.step();
    } catch (e) {
      this.opts.log({ level: 'error', msg: 'room threw', map: room.map?.stem, game: key === null, error: e instanceof Error ? e.constructor.name : typeof e });
      if (key === null) this.gameRooms.delete(room);
      else if (this.rooms.get(key) === room) this.rooms.delete(key);
      if (this.opts.replays) room.closeRecording('error');      // PT-04: its recording ends with it (never throws)
      if (key === null) {
        try { this.opts.games?.roomFailed?.(room); } catch (f) { this.opts.log({ level: 'error', msg: 'room failure threw', error: f instanceof Error ? f.constructor.name : typeof f }); }
        // FG-25: a forge lobby's room is stepped beside the games' (`makeForgeRoom` -> `addRoom`); its lobby closes too.
        try { this.opts.forge?.roomFailed?.(room); } catch (f) { this.opts.log({ level: 'error', msg: 'forge room failure threw', error: f instanceof Error ? f.constructor.name : typeof f }); }
      }
      // OT.R59 F1 (the re-review's low 1): its parks end after the game's and the forge's failure (a game's through its
      // `dropRoom`, the game already gone; a maps room's here) -- a second call ends nothing more.
      try { room.endParks(); } catch { /* a broken room: its parks' hooks are the server's own */ }
      for (const s of this.sessions) {
        if (s.room !== room) continue;
        s.room = null;                                            // its close touches the broken room no more
        if (s.socket.readyState === s.socket.OPEN) { s.bye = true; s.socket.close(1011, 'room failed'); }   // OT.R59 F2
      }
      // The edition's observer is NOT told here: the loop's later rooms and its heartbeat's pings come first
    }
  }

  // ---- rooms ----

  /** The room for a map under its rules, keyed `MP2` (respawn, as before protocol 4) or `MP2/classic`. */
  /** SA-7h (the review's F3): the page origins a `/ws` upgrade may come from, replaced (a standing room's, at each welcome of its host). */
  allowOrigins(list: readonly string[]): void {
    this.upgradeOrigins.clear();
    for (const o of list) this.upgradeOrigins.add(o);
  }
  private upgradeOrigins: Set<string> = new Set();

  /** SA-7h: a map's room for `rules`, loaded once (`./standing.ts` loads its one at boot and reads its state). */
  mapRoom(stem: string, rules: Rules): Promise<Room> {
    return this.room(stem, rules);
  }

  private room(stem: string, asked: Rules): Promise<Room> {
    const upper = stem.toUpperCase();
    // LATER 212: keyed by the rules the room will play (`playedRules`, LATER 153: respawn is SUPPRESSION's alone), off the
    // mission list's type for the stem (`gameTypeOf`, as `parse` stamps the map), so a respawn hello and a classic one on a
    // type 1-4 map share their one classic room.
    const rules = playedRules(asked, gameTypeOf(upper, this.missions), upper);   // DGR A1 (OT.R137): by its stem too
    const key = rules === 'respawn' ? upper : `${upper}/${rules}`;
    const have = this.rooms.get(key);
    if (have) return Promise.resolve(have);
    const pending = this.loading.get(key);
    if (pending) return pending;
    const load = this.parse(upper).then(({ map: parse, skeleton, kits }) => {
      const map = rules === 'respawn' ? withRespawnPlaces(forkSimMap(parse)) : forkSimMap(parse);   // OT.R282: The Mixer's SEALs
      const room = new Room(map, this.clips, { ...this.opts.room, rules, ...this.recording(map, { ...this.opts.room, rules }, 'dedicated', key) }, skeleton, kits);
      this.rooms.set(key, room);
      this.loading.delete(key);
      this.opts.log({ level: 'info', msg: 'room loaded', map: upper, rules, name: map.name, hitVolumes: modelOf(skeleton.seal) ?? 'placeholder', hitVolumesTerrorist: modelOf(skeleton.terrorist) ?? (modelOf(skeleton.seal) ? 'as seal' : 'placeholder'), hitVolumeTypes: [...skeleton.seal, ...skeleton.terrorist].map((k) => k?.model ?? null), ...(skeleton.escortees?.length ? { hitVolumeEscortees: skeleton.escortees.map((k) => k?.model ?? null) } : {}), kits: kits?.map ? 'the types\' own' : 'baked', slots: map.slots.length, respawns: map.respawns.length, notes: map.notes });
      return room;
    });
    load.catch(() => this.loading.delete(key));
    this.loading.set(key, load);
    return load;
  }

  /** A map's parse, read from the disc once for both its rules rooms (PL-10); a failed read is not kept. */
  private parse(upper: string): Promise<{ map: SimMap; skeleton: TeamSkeletons; kits: SimKits | null }> {
    const have = this.parsed.get(upper);
    if (have) return have;
    const path = `RUN/${upper}.ZDB`;
    // Every type's skeleton for the hit volumes (2026-09-30 per side; web sprint 5 S2 per ARMORY type): without the
    // SEAL's first the room keeps the placeholder capsules; a type without its own takes its side's first's, a side
    // without one the SEAL's.
    const body: Promise<TeamSkeletons> = loadSimSkeletons(this.opts.source, path).catch(() => ({ seal: [], terrorist: [] }));
    // The map's hull and, off the same bytes, its kits (`READERM.ZAR` through the start's tables): each side's types;
    // MAP-10a: its turrets through the same start's READERC and arsenal (`SimMap.turrets`).
    const type = gameTypeOf(upper, this.missions);
    const read = this.opts.source.read(path).then((bytes) => ({
      map: { ...simMapFromBytes(bytes, path, this.kits), ...(type ? { gameType: type } : {}) }, kits: this.kits ? simKitsFromBytes(this.kits, bytes) : null,
    }));
    const load = Promise.all([read, body]).then(([{ map, kits }, skeleton]) => ({ map: { ...map, ...(skeleton.catalogue ? { characters: skeleton.catalogue } : {}) }, skeleton, kits }));
    load.catch(() => this.parsed.delete(upper));
    this.parsed.set(upper, load);
    return load;
  }

  /**
   * SVC-07a: a room of its own for a game -- the map's parse shared as the maps' rooms share it (`forkSimMap`), the
   * game's options over the server's (`room`). Not stepped until `addRoom`. PT-24 (W36.R1): `game`, when the caller
   * hands it, is the game's id and its seats' account ids, for `REPLAYS_DIR`'s files and sidecars; unused without it.
   */
  async makeRoom(stem: string, opts: Partial<RoomOptions>, game?: { id: number; accounts: () => readonly number[] }): Promise<Room> {
    const upper = stem.toUpperCase();
    await this.servedMaps();                                       // a game's room may come before the start's read
    if (!this.allowed(upper)) throw new Error(`map not offered: ${upper}`);
    const { map: parse, skeleton: stock, kits } = await this.parse(upper);
    let skeleton = stock;
    const merged = { ...this.opts.room, ...opts };
    let map = forkSimMap(parse);
    if (merged.variant === 'xmas') {
      if (upper !== CROSSROADS_XMAS.stem || !eventAvailable() || !CROSSROADS_XMAS_REVISION) throw new Error('Frostroads unavailable');
      const event = this.opts.seasonalMap;
      if (event === undefined) throw new Error('Frostroads unavailable');
      ({ map, skeleton } = await event.load(this.opts.source, `RUN/${upper}.ZDB`, CROSSROADS_XMAS_REVISION, { map, skeleton, kits }));
      if (merged.rules === 'respawn' && !map.respawns.length) throw new Error('Frostroads has no respawn points');
    }
    if (merged.rules === 'respawn') map = withRespawnPlaces(map);   // OT.R282: a side with no respawn record (The Mixer's SEALs)
    // PT-24 (W36.R1): with its game, the room records under `game/<MAP>/<game id>` and its sidecars hold the seats' accounts.
    const key = game ? `game/${upper}/${game.id}` : `game/${upper}`;
    // PSYNC-3: the edition's observer bound to the room by its key: its option before the room is made, told once it stands
    const recorded = this.observer !== null ? this.observer.room(key) : null;
    const room = new Room(map, this.clips, { ...merged, ...this.recording(map, merged, 'game', key, game?.accounts), ...(recorded !== null ? recorded.options : {}) }, skeleton, kits);
    if (recorded !== null) recorded.made(room);
    this.roomLabels.set(room, key);                               // VOICE-LATE-3: its name in the voice lines
    return room;
  }

  /**
   * FG-25 (FG.R20; a browser/server adaptation, no original): a forge lobby's room -- the layout composed on this
   * server's own disc (`forgeSimMap.ts`: an archive by its stem, `RUN/<STEM>.ZDB`; a base it does not hold throws), the
   * base's game type, kits and bodies as a map's room takes them (`parse`), the lobby's options over the server's. Not
   * recorded (FG.R21: nothing of a guest is written; the room is uncounted) and not stepped until `addRoom`. `makeRoom`'s
   * game path is not touched.
   */
  /**
   * FP-1a fold F4: `notes` -- the composition's own (`forge:`) notes, what of the layout the room left out (hostages past
   * the room's bound or off the AI grid, zones off it, placed objects not on this disc), said where `missing` is. FN-1a:
   * and what of the layout's arsenal the kits step refused (`forgeRoomKits`, `forge: arsenal: ` lines). FN-1b: and what of
   * its character roster the room could not lend (`forgeRoomRoster`, `forge: roster: ` lines).
   */
  async makeForgeRoom(layout: Layout, opts: Partial<RoomOptions>, key: string): Promise<{ room: Room; missing: number; notes: string[] }> {
    const cache = new Map<string, Promise<Uint8Array>>();
    // CMV-0 (LATER 963): a stem becomes a disc path only through `forgeArchivePath` -- one off the disc's list (FLOOR, a
    // name off the table, an HDD map's) is refused without any read: a base so is `ForgeBaseUnread`, a piece missing
    const read = (stem: string): Promise<Uint8Array> => {
      const path = forgeArchivePath(stem);
      if (path === null) return Promise.reject(new Error("not one of the disc's archives"));
      let have = cache.get(path);
      if (!have) { have = this.opts.source.read(path); cache.set(path, have); }
      return have;
    };
    const { map, missing, archive } = await composeForgeSimMap(layout, read, this.kits);
    // FG-51: a layout that names its game type plays that (`composeForgeSimMap` set it). Otherwise the base's, as before.
    const type = map.gameType ? map.gameType : gameTypeOf(archive, this.missions);
    const basePath = forgeArchivePath(archive);
    if (basePath === null) throw new ForgeBaseUnread(archive);    // read above, so on the list: never here
    const [bytes, baseSkeleton] = await Promise.all([
      read(archive), loadSimSkeletons(this.opts.source, basePath).catch((): TeamSkeletons => ({ seal: [], terrorist: [] })),
    ]);
    // FN-1b (research 425): the layout's roster first, as the page's `composeLayoutFinish` lays it before the arsenal --
    // each donor map's kits and type skeletons read off its archive on this disc (`forgeArchivePath`, through `read` and
    // `loadSimSkeletons`; one not read lends nothing, "would not load"; skeletons not read, none), each column's kit and
    // skeleton by the page's own rule (`forgeRoomRoster`, `rosterLending`)
    const donors = new Map<string, RoomRosterDonor<SimSkeleton> | null>();
    for (const stem of forgeRosterStems(layout)) {
      if (stem === archive) continue;
      const path = forgeArchivePath(stem);
      donors.set(stem, path === null ? null : await Promise.all([read(stem), loadSimSkeletons(this.opts.source, path).catch(() => null)])
        .then(([b, s]): RoomRosterDonor<SimSkeleton> => ({ kits: this.kits ? simKitsFromBytes(this.kits, b) : null, skeletons: s }), () => null));
    }
    const lent = forgeRoomRoster(this.kits ? simKitsFromBytes(this.kits, bytes) : null, layout, (stem) => donors.get(stem) ?? null, baseSkeleton);
    const skeleton: TeamSkeletons = { ...(lent.skeleton ?? baseSkeleton) };
    // FN-1a (research 424): the layout's arsenal over the base's kits, by the page's own step (`forgeRoomKits`, `arsenalWith`);
    // what it refuses joins the composition's `forge:` notes, the type keeping its own kit
    const armed = forgeRoomKits(lent.kits, layout);
    const kits = armed.kits;
    // PR #745's P2 (FP-1a): a placed hostage wears a character its base archive lacks when its own archive lends it
    // (`forgeSimMap.ts` `wornCharacters`, the page's `withLentHostageBodies`); that character's escortee skeleton is read
    // from the same archive (`loadSimSkeletons`: `chartype.rdr`'s escortee types, research 238 s1) and handed to the room
    // beside the base's, so `Room.volumesOf({ escortee })` hits the body the pages draw. One whose skeleton is not read
    // wears the first escortee character the room holds a body for, so the wire never names a body without volumes.
    const escortees = await borrowedEscortees(layout, map.escortees ?? [], skeleton.escortees ?? [], (stem) => {
      const path = forgeArchivePath(stem);                          // CMV-0: a source off the disc's list lends no body
      return path === null ? Promise.resolve([]) : loadSimSkeletons(this.opts.source, path).then((s) => s.escortees ?? [], () => []);
    });
    if (map.escortees) map.escortees = escortees.starts;
    skeleton.escortees = escortees.bodies;
    // OT.R282 is not the Forge's: the layout's rules settled as before it (`authoredRules`)
    const asked = { ...this.opts.room, ...opts };
    if (asked.rules) asked.rules = authoredRules(asked.rules, type || map.gameType, map.stem);
    const room = new Room({ ...map, ...(skeleton.catalogue ? { characters: skeleton.catalogue } : {}), ...(type ? { gameType: type } : {}) }, this.clips, asked, skeleton, kits);
    this.roomLabels.set(room, key);
    const notes = [...map.notes.filter((n) => n.startsWith('forge: ')), ...lent.notes, ...armed.notes];
    this.opts.log({ level: 'info', msg: 'forge room', key, map: archive, missing, ...(notes.length ? { notes } : {}), slots: map.slots.length, owners: map.ground.owners.length });
    return { room, missing, notes };
  }

  /** VOICE-LATE-3: a room's name in the voice lines -- a map's room its key (`MP2/classic`), a game's `game/<MAP>/<id>`. */
  private roomLabel(room: Room): string {
    const known = this.roomLabels.get(room);
    if (known) return known;
    for (const [key, r] of this.rooms) if (r === room) return key;
    return `game/${room.map.stem.toUpperCase()}`;
  }

  /**
   * Each live room's load for the memory line (an operator's instrument, product track, no original; `memoryLine.ts`
   * `RoomLoad`, `main.ts`): its map's stem and `Room.seatCounts`. A pure read: nothing a room does changes.
   */
  roomLoads(): { map: string; bots: number; humans: number }[] {
    return [...this.rooms.values(), ...this.gameRooms].map((room) => ({ map: room.map.stem, ...room.seatCounts() }));
  }

  /** SVC-07a: a game's room is stepped from now (`dropRoom` stops it). */
  addRoom(room: Room): void {
    this.gameRooms.add(room);
  }

  dropRoom(room: Room): void {
    this.gameRooms.delete(room);
    room.retire();                                                // OT.R59 F1: a game's end ends its parks (their deferred lefts); LATER 752: and parks no more
    if (this.opts.replays) room.closeRecording('removed');        // PT-04: the game's end ends its recording
    // The edition's observer is NOT told here: the caller's later sends (central's rotation reports on and closes the old
    // seats after `dropRoom`) come first
  }

  /**
   * PT-04 (research 240 §6): a room's `recorder` when `replays` is set, else nothing. Each file's header is built when
   * it opens (`RoomRecording`: one per match): the map's stem, the room's rules, `SimMap.gameType` as a string, the
   * kind, the server's name, the wall clock then, and the build -- the commit from `GIT_COMMIT` (`unknown` unset; the
   * server has no git), never dirty, no branch: a server recording has no playtest session. PT-24 (W36.R1; research 245
   * §1): `accounts`, a game's room's seats' account ids (`makeRoom`'s `game`), goes to each file's sidecar; a map's
   * room has none (`[]`). MS-3 (the match stats plan; product track, an adaptation): a recorder the caller already hands
   * (`opts.recorder`: the game's match record, `MatchGame.recorded`) is kept beside the file's, both told the same stream
   * (`teeRecorder`): the replay's recording is the same with it or without.
   */
  private recording(map: SimMap, opts: Partial<RoomOptions>, kind: 'dedicated' | 'game', key: string, accounts?: () => readonly number[]): Pick<RoomOptions, 'recorder'> {
    const replays = this.opts.replays;
    if (!replays) return {};
    const headerOf = (): ReplayHeader => ({
      ...replayMapHeader(map.stem, opts.variant), protocol: PROTOCOL_VERSION,
      build: { commit: process.env['GIT_COMMIT'] || 'unknown', dirty: false, branch: null, branchCreated: null },
      // LATER 153's review: the rules the room plays (`playedRules`), never only the ones the hello asked.
      // DGR A1 (OT.R137): the rules and the game type the room plays (`playedGameType`: SUPPRESSION's in the owner's
      // respawn room), using the same map and variant as the room.
      rules: playedRules(opts.rules ?? DEFAULT_OPTIONS.rules, map.gameType, map.stem, opts.variant),
      gameType: ((t) => (t !== undefined ? String(t) : null))(playedGameType(opts.rules ?? DEFAULT_OPTIONS.rules, map.gameType, map.stem, opts.variant)),
      tickHz: TICK_HZ, snapshotHz: SNAPSHOT_HZ, kind, serverName: opts.serverName ?? null, startedAt: new Date().toISOString(), session: null,
    });
    // PR #753 P2-a: the match record told each file's id (its sidecar's) at its open and null at its close
    const observer = opts.recorder;
    const own = new RoomRecording(() => replays.open(headerOf(), key, undefined, { accounts, ...(observer?.replayId ? { onId: (id: string | null) => observer.replayId!(id) } : {}) }));
    return { recorder: opts.recorder ? teeRecorder(own, opts.recorder) : own };
  }

  /** A loaded room by its key (`MP2`, `MP2/classic`), for the tests. */
  loadedRoom(key: string): Room | undefined {
    return this.rooms.get(key);
  }

  /**
   * MAPS-4 (OT.R45; the owner's playtest 4004 on MP6 and MP10): a stem is played when the source holds its archive (the
   * served set) and `MAPS`, when set, names it -- whatever the default list (`FIRST_RELEASE_MAPS`, CREATE GAME's). A
   * stem the source does not hold is refused here (4004 "no such map"), never left to fail its load.
   */
  private allowed(stem: string): boolean {
    if (!/^MP\d{1,2}$/i.test(stem)) return false;
    const upper = stem.toUpperCase();
    return this.served.has(upper) && (this.opts.maps.length === 0 || this.opts.maps.includes(upper));
  }

  /**
   * MAPS-4: the served set -- the source's `RUN/MP<n>.ZDB` archives (`AssetSource.list`: the disc directory's, or the
   * extracted `public/maps` tree's, where `extract-maps` copies every map) -- read once. A list that fails serves none,
   * logged.
   */
  private servedMaps(): Promise<ReadonlySet<string>> {
    this.servedRead ??= this.opts.source.list().then((paths) => servedStems(paths), (e: unknown) => {
      this.opts.log({ level: 'error', msg: 'the source did not list its files: no map is served', error: String(e) });
      return new Set<string>();
    }).then((set) => { this.served = set; return set; });
    return this.servedRead;
  }

  /** MAPS-4: the stems a hello may name, in `missionlist.rdr`'s order (`playedMaps`), as `/maps` answers them. */
  played(): string[] {
    return playedMaps(this.served, this.opts.maps, this.missions);
  }

  /**
   * PT195-4: one heartbeat pong's round trip, folded into the seat's scoreboard ping (`Room.noteRoundTrip`) and, at
   * `RTT_LOG_EVERY_MS_ADAPTATION`, one `rtt` line. The first sample is written at once. A socket not yet seated, or a
   * sample that is not a round trip, writes nothing.
   */
  private noteSeatRtt(session: Session, sent: number, now: number): void {
    const room = session.room;
    if (!sent || !room || session.id === 0) return;
    const ping = room.noteRoundTrip(session.id, now - sent);
    if (ping === null) return;
    const last = this.rttLoggedAt.get(session) ?? 0;
    if (last !== 0 && now - last < RTT_LOG_EVERY_MS_ADAPTATION) return;
    this.rttLoggedAt.set(session, now);
    this.opts.log(rttLine(session.id, Math.round(now - sent), ping, room.map.stem, room.pageStalls(session.id)));
  }

  // ---- sessions ----

  private connect(socket: WebSocket, req: IncomingMessage): void {
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, this.opts.trustProxy === true);
    const session: Session = { id: 0, room: null, socket, binary: 0, text: 0, strikes: 0, address, joining: false, heardAt: performance.now(), threw: false, game: null, account: null, replacedAt: null, bye: false, tally: new StrikeTally(), openedAt: performance.now(), banked: { binary: 0, text: 0 }, colo: entryColo(req.headers['cf-ray']) };
    // Upgrades in flight together pass the check one by one: the caps are held again here, the extra closed 1013.
    const full = this.socketsFull(address);
    this.sessions.add(session);
    this.perAddress.set(address, (this.perAddress.get(address) ?? 0) + 1);
    if (full) { this.count(full); socket.close(SOCKETS_FULL_CLOSE.code, SOCKETS_FULL_CLOSE.reason); }
    // n-4 of review 2: a hello being answered (its map still loading) is a hello: only a socket that never said one is
    // closed. A load that never settles is not held for good: the heartbeat drops a socket that stops answering, and a
    // failed load closes it (1011).
    const hello = setTimeout(() => { if (!session.room && !session.joining) this.refuse(session, null, 4003, 'no hello'); }, this.opts.helloMs ?? HELLO_MS);
    const conn: Conn = {
      send: (frame) => {
        // THE SNAPSHOT SEAL (`../../viewer/src/net/seal`; a BROWSER ADAPTATION): a snapshot
        // to a connection whose hello said `seal: true` goes sealed under its own iv; every other frame as before.
        let out: Uint8Array | string = frame;
        const seal = session.seal;
        if (seal && typeof frame !== 'string' && frame.byteLength > 0 && frame[0] === Frame.Snapshot) {
          out = sealFrame(seal.key, seal.iv, frame);
          // An iv once a connection (`nextSealIv`): at the counter's wrap the connection is ended, never an iv repeated --
          // closed here, this frame and every later one find the socket not open and are skipped (`sendBounded`).
          const next = nextSealIv(seal.iv, seal.start);
          if (next === null) socket.close(1012, 'seal spent'); else seal.iv = next;
        }
        // an unpublished note: past the backlog bound nothing more is queued; the connection is closed (1008).
        const sent = sendBounded(socket, out, this.limits.sendBacklog);
        if (sent === 'sent') this.bytesOut += typeof out === 'string' ? out.length : out.byteLength;
        // SEND_BACKLOG_CLOSE_PARKS_ADAPTATION (LATER 1955; OT.R59 F2 amended): the close kept, the seat parked as a drop
        else if (sent === 'closed') { if (!SEND_BACKLOG_CLOSE_PARKS_ADAPTATION) session.bye = true; this.count('send_backlog'); }
      },
      // SVC-20b-relay (W20.R7; constraint 7): a voice frame toward a slow reader is skipped -- never queued, never a close.
      // VOICE-LATE: its answer goes back to the room, which counts a skip (`Room.takeVoiceDrops`, `voice_skip`).
      sendLossy: (frame) => {
        const sent = sendLossy(socket, frame, VOICE_BACKLOG_SKIP_PLACEHOLDER);
        if (sent === 'sent') this.bytesOut += frame.byteLength;
        return sent;
      },
      // OT.R59 (step 2; the review's F2): a close the server makes (the room's, the bridge's) is announced: never parked.
      close: (code, reason) => { session.bye = true; session.closedWith ??= code; socket.close(code, reason); },
    };
    socket.on('pong', (data: Buffer) => {
      const now = performance.now();
      session.heardAt = now;
      this.noteSeatRtt(session, pongSentAt(data, now), now);
    });
    socket.on('message', (data, isBinary) => this.frame(session, conn, hello, data, isBinary));
    socket.on('close', (code: number, why: Buffer) => {
      clearTimeout(hello);
      this.sessions.delete(session);
      this.rttLoggedAt.delete(session);
      const open = (this.perAddress.get(session.address) ?? 1) - 1;
      if (open > 0) this.perAddress.set(session.address, open); else this.perAddress.delete(session.address);
      // 2026-09-30 (the owner's play test): a connection that ends before its welcome is logged with its code and reason
      // -- a refusal's (logged as `refused` too), the client's own close, a dropped socket -- so a page that never joined
      // leaves a line saying why.
      if (!session.room) {
        this.opts.log({ level: 'info', msg: 'closed before welcome', address: session.address, code, reason: String(why ?? ''), joining: session.joining });
      }
      // S2 round 4: a socket whose seat its session's newer connection took over leaves nothing (`Room.leave` checks the
      // conn: the id may be a new joiner's by now).
      if (session.room && this.opts.closeReport === true) this.keepClose(session.address, session.id, metricsRoomLabel(this.roomLabel(session.room)), code);   // LATER 62: a forge room hashed
      if (session.room && session.room.connOf(session.id) === conn) {
        const room = session.room, id = session.id;
        // OT.R59 (step 2): a close the page did not announce (no `bye`) may park the seat, whatever its code -- behind the
        // tunnel the close the server hears is cloudflared's. Its game's and account's `left` wait for the park's end
        // (`whenUnparked`; a hello that took it, `settleUnparked`). The code stays in the log line.
        if (room.leave(id, conn, !session.bye)) {
          const game = session.game, account = session.account;
          session.game = null; session.account = null;
          this.opts.log({ level: 'info', msg: 'parked', map: room.map.stem, rules: room.rules, id, code });
          game?.parked?.(); account?.parked?.();                     // LOGIN-CRASH: no connection behind the seat now
          room.whenUnparked(id, (how) => {
            if (how === 'left') this.opts.log({ level: 'info', msg: 'left', map: room.map.stem, rules: room.rules, id, parked: true });
            game?.left(); account?.left();
          });
        } else this.opts.log({ level: 'info', msg: 'left', map: room.map.stem, rules: room.rules, id, code, ...(session.bye ? { bye: true } : {}) });
      } else if (session.replacedAt !== null) {
        // RECONNECT-GHOST's instrument (OT.R59): a socket whose seat a newer connection took, closing at last.
        this.opts.log({ level: 'info', msg: 'replaced closed', id: session.id, code, ms: Math.round(performance.now() - session.replacedAt) });
      }
      if (code === session.closedWith) session.game?.answered?.();
      // SVC-07a: the game's seat goes with its socket (the bridge frees it, and a host's unstarted game ends).
      session.game?.left();
      session.game = null;
      session.account?.left();
      session.account = null;
      // PSYNC-3: the edition's observer told after every outward call of the close (the room's messages, the game's and the
      // account's left)
      if (this.observer !== null) this.observer.left(session);
    });
    // A frame over `maxPayload`: `ws` closes the socket 1009 and reports it here (an unpublished note's count).
    socket.on('error', (e: Error & { code?: string }) => {
      if (e.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') { session.bye = true; this.count('frame_size'); }   // OT.R59 F2: ws's 1009, ours
    });
  }

  /** Which socket cap a new connection from `address` would pass, if any (`limits.ts`). */
  private socketsFull(address: string): Limit | null {
    if (this.sessions.size >= this.limits.socketsTotal) return 'sockets_total';
    if ((this.perAddress.get(address) ?? 0) >= this.limits.socketsPerAddress) return 'sockets_address';
    return null;
  }

  private count(limit: Limit): void {
    this.refused[limit]++;
  }

  /**
   * ws emits 'message' synchronously from the socket's data handler: a throw here would take the process (and every
   * match on it) down. Whatever a frame makes the room throw costs that connection a strike, nothing more. SA-29's
   * re-check M1: a hello judged again after its key's wait comes here too, so its throw is a strike as well.
   */
  private frame(session: Session, conn: Conn, hello: NodeJS.Timeout, data: unknown, isBinary: boolean): void {
    try {
      this.message(session, conn, hello, data, isBinary);
    } catch (e) {
      if (!session.threw) {
        session.threw = true;
        this.opts.log({ level: 'warn', msg: 'frame threw', id: session.id, map: session.room?.map.stem, error: String(e) });
      }
      this.strike(session, 'threw', 'threw');
    }
  }

  /** One frame from a connection: a command batch, a hello, or an event for its room. */
  private message(session: Session, conn: Conn, hello: NodeJS.Timeout, data: unknown, isBinary: boolean): void {
    const socket = session.socket;
    // S2 round 4: a socket replaced by its session's newer connection (`Room.takeOver`) speaks for no seat any more.
    const seated = session.room !== null && session.room.connOf(session.id) === conn;
    if (isBinary) {
      const kind = binaryKind(data);                              // NET-4005: the frame counted by its kind
      session.tally.frame(kind);
      if (++session.binary > RATE.binary && !drawBanked(session.banked, 'binary')) {   // NET-RES-1: the bank first
        if (isVoiceFrame(data)) this.count('voice_rate');           // VOICE-LATE: a voice frame the budget dropped
        this.strike(session, kind, 'binary_rate');
        return;
      }
      // Round 3 of NET-FIX2's review (research 223 s6): a command number implausibly far ahead is a strike.
      if (seated && !session.room!.binary(session.id, toBytes(data))) this.strike(session, kind === 'binary:voice' ? 'room:voice' : 'room:commands', 'room_refused');
      return;
    }
    const raw = String(data);
    if (++session.text > RATE.text && !drawBanked(session.banked, 'text')) { const kind = `text:${textFrameType(raw)}`; session.tally.frame(kind); this.strike(session, kind, 'text_rate'); return; }
    let ev: ClientEvent;
    try { ev = JSON.parse(raw) as ClientEvent; } catch { session.tally.frame('text:other'); this.strike(session, 'json', 'json'); return; }
    if (!ev || typeof ev !== 'object' || typeof ev.type !== 'string') { session.tally.frame('text:other'); this.strike(session, 'json', 'json'); return; }
    session.tally.frame(/^[A-Za-z]{1,24}$/.test(ev.type) ? `text:${ev.type}` : 'text:other');   // NET-4005
    if (ev.type === 'hello') {
      // One hello per connection: `session.room` is set only once the room has answered, so a second hello in the
      // same burst, or during the map's first load, would otherwise take a second id on the same socket -- a member
      // no close ever removes.
      if (session.room || session.joining) { this.strike(session, 'hello', 'hello'); return; }
      // NET-DRAIN: no new seat once the drain has begun, a game's or a map's (`SERVER_CLOSING_REFUSAL`). HS-202: which seat a
      // hello asks for is known only once it is resolved, so each path below asks `drainRefuses`, and `refuse` words it.
      // THE SNAPSHOT SEAL (a BROWSER ADAPTATION): `sealRequired` refuses a hello without the
      // word; a hello with it gets the connection's nonce (on `conn`, named by the room's welcome) and its key and iv
      // here, once -- a hello judged again after its key's wait keeps the first. Without the word: nothing changes.
      if (this.opts.seal === true && this.opts.sealRequired === true && ev.seal !== true) { this.refuse(session, conn, 4003, 'seal required'); return; }
      if (this.opts.seal === true && ev.seal === true && conn.seal === undefined) {
        const nonce = randomBytes(SEAL_NONCE_HEX_LENGTH / 2).toString('hex');
        const key = sealKey(nonce);
        const iv = randomBytes(4).readUInt32LE(0);
        if (key) { conn.seal = nonce; session.seal = { key, iv, start: iv }; }
      }
      if (ev.game !== undefined) { this.joinGame(session, conn, hello, ev); return; }
      // SA-29's review F1: a standing room's or a forge process's token by a key not held yet (central rotated) -- the
      // hello held for it once (as `MatchGame` holds a game's), then judged again from the top: seated, or refused as before
      const wait = session.keyWaited ? null
        : ev.forge !== undefined ? this.opts.forge?.awaitKey?.((ev as { token?: unknown }).token) ?? null
          : this.opts.standing?.awaitKey?.((ev as { token?: unknown }).token) ?? null;
      if (wait) {
        session.keyWaited = true;
        session.joining = true;
        void wait.then(() => {
          session.joining = false;
          if (socket.readyState !== socket.OPEN || session.room) return;
          this.frame(session, conn, hello, data, false);                // M1: under the socket's own catch
        });
        return;
      }
      if (ev.forge !== undefined) { this.joinForge(session, conn, hello, ev); return; }   // FG-25 (FG.R20)
      if (this.opts.role === 'game' || typeof ev.map !== 'string' || !this.allowed(ev.map)) { this.refuse(session, conn, 4004, 'no such map', { map: String(ev.map) }, typeof ev.map === 'string' ? ev.map : undefined); return; }
      const asked = ev.rules === undefined ? (this.opts.rules ?? null) : parseRules(ev.rules);
      if (ev.rules !== undefined && !asked) { this.refuse(session, conn, 4004, 'no such rules', { map: ev.map, rules: String(ev.rules) }, ev.map); return; }
      const rules = playedRules(offeredRules(asked, this.opts.respawnRules ?? RESPAWN_RULES_ENABLED), gameTypeOf(ev.map, this.missions), ev.map);   // LATER 212; DGR A1: by its stem
      const where = rules === 'respawn' ? ev.map.toUpperCase() : `${ev.map.toUpperCase()}/${rules}`;
      // HS-202: a drain makes no room, and asks no seat for one that is not there
      if (this.drained && !this.rooms.has(where)) { this.refuseClosing(session, conn); return; }
      // HARD-SEAT: a ticket makes the hello the account's (its name, one seat an account); none, a guest's.
      const seat = this.mapSeat(ev, where);
      if (seat && 'refused' in seat) { this.refuse(session, conn, 4003, seat.refused, { map: ev.map }, ev.map); return; }
      const guest = seat && 'guestName' in seat ? seat.guestName : null;   // SA-7h: a standing room's guest, its token's name
      const account = seat && 'guestName' in seat ? null : seat;
      if (guest !== null) session.named = true;
      // Held from now: every way this socket ends -- seated or refused, the load failed, the page gone -- is its close,
      // which frees the account's seat (`left`, once).
      session.account = account;
      session.joining = true;
      const map = ev.map;
      this.room(map, rules).then((room) => {
        if (socket.readyState !== socket.OPEN) return;
        if (this.drainRefuses(room, account ? account.session : ev.session, ev.watch === true)) { this.refuseClosing(session, conn); return; }
        const id = freeId(room);
        if (id === null) { this.refuse(session, conn, 4000, 'The game is full.', { map }, map); return; }
        let joined = false;
        try {
          joined = room.hello(id, conn, account ? { ...ev, name: account.name, session: account.session } : { ...ev, name: guest ?? String(ev.name ?? '') }, session.address,
            account ? { account: account.accountId } : {});
        } catch (e) {
          // The room threw answering the hello: whatever it seated goes again, and so does that socket; the process
          // and the room stay.
          try { room.leave(id); } catch { /* nothing was seated */ }
          try { room.failUnparked(); } catch { /* OT.R59 (the re-review's low 2): a park it took, ended */ }
          this.opts.log({ level: 'error', msg: 'hello threw', map, error: String(e) });
          socket.close(JOIN_FAILED_CLOSE.code, JOIN_FAILED_CLOSE.reason);   // HARD-SEAT: the room lives; not 1011
          return;
        }
        if (joined) {
          const seated = room.lastResumed ?? id;                   // OT.R59: a resumed seat keeps its own id
          session.id = seated;
          session.room = room;
          account?.seated(conn);
          room.settleUnparked();                                 // OT.R59 (step 2): a parked seat this hello took, its deferred left
          clearTimeout(hello);
          // S2 round 4: the session token is never logged; a short hash of it at most (`sessionTag`), and the id a
          // takeover replaced.
          const tag = sessionTag(ev.session);
          this.opts.log({
            level: 'info', msg: 'joined', map: room.map.stem, rules, id: seated, address: session.address, colo: session.colo,
            ...(tag ? { session: tag } : {}), ...this.takeoverLine(room, session),
          });
        } else {
          // The room refused the hello (a ban, another protocol, the game full) and closed the socket: its reason logged.
          this.opts.log({ level: 'info', msg: 'refused', map, rules, address: session.address, reason: room.lastRefusal ?? 'refused' });
        }
      }, (e: unknown) => {
        this.opts.log({ level: 'error', msg: 'room load failed', map, error: String(e) });
        socket.close(1011, 'map failed to load');
      }).catch((e: unknown) => {
        this.opts.log({ level: 'error', msg: 'join failed', map, error: String(e) });
        socket.close(JOIN_FAILED_CLOSE.code, JOIN_FAILED_CLOSE.reason);
      }).finally(() => { session.joining = false; });
      return;
    }
    // OT.R59 (step 2): the page's own leave said; nothing more until its close.
    if (ev.type === 'bye') { if (seated) session.bye = true; return; }
    if (seated && session.game?.text(ev)) return;                // SVC-07a: the game lobby's own requests
    if ((session.account || session.named) && ev.type === 'name') return;   // HARD-SEAT: an account's seat keeps its name (SA-7h: a token's guest too)
    if (seated) session.room!.text(session.id, ev);
  }

  /**
   * HARD-SEAT: a maps' hello's seat. A ticket (any string) is resolved by the bridge (`mapSeat`) -- the account's seat,
   * or a refusal, never a guest's seat for a ticket that does not hold; no bridge, no account: refused. No ticket: a
   * guest (null) while the server's rule holds (`guestSeats`, by default `GUEST_SEATS_IN_UNCOUNTED_ROOMS_DEFAULT`), else refused.
   */
  private mapSeat(ev: Extract<ClientEvent, { type: 'hello' }>, where: string): MapSeat | StandingGuest | { refused: string } | null {
    if (this.opts.standing) return this.opts.standing.seat((ev as { token?: unknown }).token, where);   // SA-7h: the room token alone
    if (ev.ticket === undefined) return this.opts.guestSeats ?? GUEST_SEATS_IN_UNCOUNTED_ROOMS_DEFAULT ? null : { refused: ROOMS_CLOSED_REASON };
    return this.opts.games?.mapSeat?.(typeof ev.ticket === 'string' ? ev.ticket : '', where) ?? { refused: 'not logged in' };
  }

  /**
   * SVC-07a: a hello naming a game. The bridge answers its room and the seat -- the account the hello's ticket names,
   * its name and join type, the host's side -- or a refusal; the room then seats the page as any hello, under the
   * account's name.
   */
  private joinGame(session: Session, conn: Conn, hello: NodeJS.Timeout, ev: Extract<ClientEvent, { type: 'hello' }>): void {
    const socket = session.socket;
    if (!this.opts.games || !Number.isSafeInteger(ev.game)) { this.refuse(session, conn, 4004, 'no such game', { game: String(ev.game) }); return; }
    session.joining = true;
    this.opts.games.join(ev).then((answer) => {
      if ('refused' in answer) { this.refuse(session, conn, 4003, answer.refused, { game: ev.game }); return; }
      if (socket.readyState !== socket.OPEN) { answer.left(); return; }
      const room = answer.room;
      if (this.drainRefuses(room, answer.session, answer.watch)) { answer.left(); this.refuseClosing(session, conn); return; }
      const id = freeId(room);
      let joined = false;
      try {
        joined = id !== null && room.hello(id, conn, { ...ev, name: answer.name, watch: answer.watch, session: answer.session }, session.address, {
          host: answer.host, ...(answer.side ? { side: answer.side } : {}), ...(answer.sideFrom ? { sideFrom: answer.sideFrom } : {}), ...(answer.accountId !== undefined ? { account: answer.accountId } : {}),
          ...(answer.late ? { late: true } : {}),                 // LATER 85
        });
      } catch (e) {
        if (id !== null) try { room.leave(id); } catch { /* nothing was seated */ }
        try { room.failUnparked(); } catch { /* OT.R59 (the re-review's low 2): a park it took, ended */ }
        this.opts.log({ level: 'error', msg: 'hello threw', game: ev.game, error: String(e) });
      }
      if (!joined || id === null) {
        answer.left();
        if (socket.readyState === socket.OPEN) socket.close(4000, room.lastRefusal ?? 'The game is full.');
        this.opts.log({ level: 'info', msg: 'refused', game: ev.game, address: session.address, reason: room.lastRefusal ?? 'refused' });
        return;
      }
      const seated = room.lastResumed ?? id;                       // OT.R59: a resumed seat keeps its own id
      session.id = seated;
      session.room = room;
      session.game = answer;
      clearTimeout(hello);
      answer.seated(seated, conn);
      room.settleUnparked();                                       // OT.R59 (step 2): a parked seat this hello took, its deferred left
      // NAMES-MIDDLE (5; an operator's line, product track): the seat's account beside its id, so a name is traced to its account.
      this.opts.log({ level: 'info', msg: 'joined', game: ev.game, map: room.map.stem, id: seated, account: answer.accountId ?? null, address: session.address, colo: session.colo, ...this.takeoverLine(room, session) });
      // PSYNC-3: the edition's observer
      if (this.observer !== null) this.observer.joined(session, room, answer, { id: session.id, matchId: this.roomLabel(room), build: this.opts.build?.release ?? this.opts.build?.commit ?? 'unknown' });
    }).catch((e: unknown) => {
      this.opts.log({ level: 'error', msg: 'join failed', game: ev.game, error: String(e) });
      if (socket.readyState === socket.OPEN) socket.close(JOIN_FAILED_CLOSE.code, JOIN_FAILED_CLOSE.reason);
    }).finally(() => { session.joining = false; });
  }

  /**
   * FG-25 (FG.R20, FG.R21; a browser/server adaptation, no original): a hello naming a forge lobby (`forge: { id,
   * ticket }`, the ticket the lobby's host ticket). A hello `ticket` is the account's seat, resolved by the bridge as a
   * maps' hello's is (HARD-SEAT: its persona name, one seat an account, keyed `forge/<id>`); none is a guest's -- in a
   * forge lobby always (FG.R21) but where the server takes none (`ForgeLobbies`' `noGuests`), whatever `GUEST_SEATS_IN_UNCOUNTED_ROOMS_DEFAULT` says of the maps' rooms. The lobby
   * answers the seat (`ForgeJoin.join`: the room, the name, the host); the room then seats the page as `joinGame`'s,
   * under that name, and the seat is held as a game's (`session.game`): its text events go to the lobby, its close
   * frees it. Refused: no such lobby (4004); a stale ticket, an account seated elsewhere, a wrong host ticket (4003).
   *
   * FG-38 R1 (FG-28's fresh review): the lobby is looked up first (`ForgeJoin.idOf`) and the bridge's room key is built
   * from the stored lobby's own id, so no string of the page's reaches `mapSeat` (which seats a guest where its key
   * starts with `forge/`); a hello naming no lobby is refused before any seat is asked for.
   */
  private joinForge(session: Session, conn: Conn, hello: NodeJS.Timeout, ev: Extract<ClientEvent, { type: 'hello' }>): void {
    const socket = session.socket;
    const f: unknown = ev.forge;
    const asked = typeof f === 'object' && f !== null && typeof (f as { id?: unknown }).id === 'string' ? (f as { id: string }).id : null;
    const id = asked === null ? null : this.opts.forge?.idOf(asked) ?? null;
    if (!this.opts.forge || id === null) { this.refuse(session, conn, 4004, 'no such lobby', { forge: String(asked) }); return; }
    const ticket = (f as { ticket?: unknown }).ticket;
    const account = this.opts.forge.tokenSeat ? this.opts.forge.tokenSeat(ev.token, id)   // SA-7i P3: a host's, by its forge token
      : ev.ticket === undefined ? null
        : this.opts.games?.mapSeat?.(typeof ev.ticket === 'string' ? ev.ticket : '', `forge/${id}`) ?? { refused: 'not logged in' };
    if (account && 'refused' in account) { this.refuse(session, conn, 4003, account.refused, { forge: id }); return; }
    // FG-43 (MAPSEAT-ACCOUNT): the seat's account id and guest mark go with it, so the lobby refuses a guest it did not give.
    const seat = this.opts.forge.join(id, {
      account: account ? { name: account.name, session: account.session, accountId: account.accountId, ...(account.guest ? { guest: true as const } : {}) } : null,
      ...(typeof ticket === 'string' ? { hostTicket: ticket } : {}), watch: ev.watch === true,
    });
    if ('refused' in seat) { account?.left(); this.refuse(session, conn, seat.refused === 'no such lobby' ? 4004 : 4003, seat.refused, { forge: id }); return; }
    session.account = account;                                     // its close frees the account's seat (`left`, once)
    const room = seat.room;
    if (this.drainRefuses(room, seat.session, seat.watch)) { seat.left(); this.refuseClosing(session, conn); return; }
    const rid = freeId(room);
    let joined = false;
    try {
      joined = rid !== null && room.hello(rid, conn, { ...ev, name: seat.name, watch: seat.watch, session: seat.session }, session.address, {
        host: seat.host, ...(account ? { account: account.accountId } : {}),
      });
    } catch (e) {
      if (rid !== null) try { room.leave(rid); } catch { /* nothing was seated */ }
      try { room.failUnparked(); } catch { /* OT.R59 (the re-review's low 2): a park it took, ended */ }
      this.opts.log({ level: 'error', msg: 'hello threw', forge: id, error: String(e) });
    }
    if (!joined || rid === null) {
      seat.left();
      if (socket.readyState === socket.OPEN) socket.close(4000, room.lastRefusal ?? 'The game is full.');
      this.opts.log({ level: 'info', msg: 'refused', forge: id, address: session.address, reason: room.lastRefusal ?? 'refused' });
      return;
    }
    const seated = room.lastResumed ?? rid;                        // OT.R59: a resumed seat keeps its own id
    session.id = seated;
    session.room = room;
    session.game = seat;
    clearTimeout(hello);
    account?.seated(conn);
    seat.seated(seated, conn);
    room.settleUnparked();                                         // OT.R59 (step 2): a parked seat this hello took, its deferred left
    // FG-43: a guest is FG.R21's ticketless seat or an FG-28 guest's account (`MapSeat.guest`).
    this.opts.log({ level: 'info', msg: 'joined', forge: id, map: room.map.stem, id: seated, address: session.address, colo: session.colo, guest: account === null || account.guest === true, ...this.takeoverLine(room, session) });
  }

  /**
   * RECONNECT-GHOST's instrument (OT.R59): at a takeover, the connection taken over -- marked, so its late close is
   * logged -- and how long it had been silent: since the room's last frame from it (`Room.lastSilentMs`) and since its
   * last pong (`heardAt`); `resumed` when its body was handed back alive. Empty when the hello took nothing over.
   */
  private takeoverLine(room: Room, session: Session): Record<string, unknown> {
    if (room.lastReplaced === null) return {};
    const old = [...this.sessions].find((s) => s !== session && s.room === room && s.id === room.lastReplaced && s.replacedAt === null);
    if (old) old.replacedAt = performance.now();
    return {
      replaced: room.lastReplaced,
      ...(room.lastSilentMs !== null ? { silentMs: Math.round(room.lastSilentMs) } : {}),
      ...(old ? { pongMs: Math.round(performance.now() - old.heardAt) } : {}),
      ...(room.lastResumed !== null ? { resumed: true } : {}),
    };
  }

  /**
   * A connection refused before its welcome: the `refused` event (when there is a `conn` to send it on), the close with
   * `code`, and a log line with the reason -- every refusal is logged (2026-09-30). REFUSED-MAP (the merge controller's
   * note for the playtest lane's TR-2, 2026-10-12): a refusal of a map's hello -- 4004's "no such map" among them --
   * carries the hello's map on the frame too (`map`, `protocol.ts`'s `refused.map`), and only a map the hello sent as a
   * string: a number or none is named in the log alone (`String(ev.map)`), never "5" or "undefined" on the frame.
   */
  private refuse(session: Session, conn: Conn | null, code: number, reason: string, extra: Record<string, unknown> = {}, map?: string): void {
    // HS-202: a hello refused while draining is told the server closes, whatever else it is refused for: its page tries again
    if (conn && this.drained && reason !== SERVER_CLOSING_REFUSAL.reason) { this.refuseClosing(session, conn, { ...extra, otherwise: reason }); return; }
    this.opts.log({ level: 'info', msg: 'refused', address: session.address, code, reason, ...extra });
    const frame: Extract<ServerEvent, { type: 'refused' }> = { type: 'refused', reason, ...(map !== undefined ? { map } : {}) };
    conn?.send(JSON.stringify(frame));
    session.socket.close(code, reason);
  }

  /**
   * A frame past the rate: dropped; a connection that keeps at it is closed. NET-4005 (a playtest instrument): the
   * strike counted under `key` in the session's tally and `cause` on `/metrics`, and the close logged with the tally
   * (`rate close`: the strikes by cause, the frames by kind -- the session's, this window's and the last whole one's).
   */
  private strike(s: Session, key: string, cause: StrikeCause): void {
    this.count('frame_rate');
    this.struck[cause]++;
    s.tally.strike(key);
    if (++s.strikes > 200 && s.socket.readyState === s.socket.OPEN) {
      this.count('rate_close');
      this.opts.log({
        level: 'info', msg: 'rate close', id: s.id, ...(s.room ? { room: this.roomLabel(s.room) } : {}),
        ms: Math.round(performance.now() - s.openedAt), ...s.tally.summary(),
      });
      // RATE_CLOSE_PARKS_ONCE_A_ROUND_ADAPTATION (LATER 1955; OT.R59 F2 amended): a seated connection's first rate close
      // of the round parks its seat (no `bye`); a later one in the same round, or an unseated socket's, departs as before.
      const seated = s.room !== null && s.room.connOf(s.id) !== undefined;
      if (!seated || s.room!.rateClosed(s.id) > RATE_CLOSE_PARKS_ONCE_A_ROUND_ADAPTATION) s.bye = true;
      s.socket.close(4005, 'rate');
    }
  }

  // ---- HTTP ----

  /**
   * HARD-FLOOD: a proxy header while `TRUST_PROXY` is unset means every client has the proxy's address. Warned once.
   */
  private proxyCheck(req: IncomingMessage): void {
    if (req.headers['x-forwarded-for'] === undefined) return;
    if (this.opts.trustProxy !== true) {
      if (this.proxyWarned) return;
      this.proxyWarned = true;
      this.opts.log({ level: 'warn', msg: 'proxy header without TRUST_PROXY', detail: 'every client shares the proxy address: set TRUST_PROXY=1 behind a proxy' });
      return;
    }
    // SA-7g's review F2 (as the door's, `host/src/door.ts`): a proxy's header from a peer that is no trusted front is a
    // front nobody named -- every client behind it shares its address (the socket caps, one vote ban). Warned once.
    if (this.frontWarned || peerIsFront(req.socket.remoteAddress)) return;
    this.frontWarned = true;
    this.opts.log({ level: 'warn', msg: 'proxy header from a peer that is no trusted front', detail: 'set TRUSTED_PROXIES to the proxy\'s network (beside the loopback), or every client behind it shares its address' });
  }

  /**
   * A request is answered alone (a server policy, no original): an error of its handling, at once or in the promise a
   * handler answered, ends that request (`requestFailed`) and the server goes on. What fails outside a request still
   * goes to the last resort (`./lastResort`).
   */
  private requestAlone(req: IncomingMessage, res: ServerResponse): void {
    const failed = (e: unknown): void => this.requestFailed(req, res, e);
    res.on('error', failed);
    try { this.request(req, res)?.catch(failed); } catch (e) { failed(e); }
  }

  /**
   * The failed request's end: nothing of the error goes to the caller, and the log has its class and the path's first
   * part only. Not begun, the answer is a bare 500 with none of the headers set for it but the cross-origin ones (so a
   * page reads the status); begun, its connection is closed, never a second answer; finished, it stays as it is.
   */
  private requestFailed(req: IncomingMessage, res: ServerResponse, e: unknown): void {
    const route = /^\/[A-Za-z0-9_-]{0,40}/.exec(req.url ?? '')?.[0] ?? '';
    this.opts.log({ level: 'error', msg: 'request failed', error: e instanceof Error ? e.constructor.name : typeof e, route });
    if (res.writableEnded || res.destroyed) return;
    if (res.headersSent) { res.destroy(); return; }
    for (const name of res.getHeaderNames()) if (!name.startsWith('access-control-') && name !== 'vary') res.removeHeader(name);
    res.writeHead(500, { 'cache-control': 'no-store' });
    res.end();
    if (!req.complete) req.resume();
  }

  /** The request's routes; the promise of a handler that answered one, else nothing. */
  private request(req: IncomingMessage, res: ServerResponse): Promise<void> | void {
    this.proxyCheck(req);
    // an unpublished note: one request-rate limiter for every path, per address (`TRUST_PROXY`'s, as the services
    // key theirs); a body declared past the services' bound refused before any handler reads it.
    if (!this.httpBuckets.take(clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, this.opts.trustProxy === true))) {
      this.count('http_rate');
      req.resume();
      res.writeHead(429, { 'retry-after': '1', 'cache-control': 'no-store' });
      res.end();
      return;
    }
    // FG-25 (FG.R19): a `/lobby/forge/` request carries a layout, past the services' bound; its handler holds its own.
    // The client error beacon (part B): a route's own bound by its exact path (`bodyBounds`), above the services'.
    const ownBound = this.opts.bodyBounds && Object.hasOwn(this.opts.bodyBounds, (req.url ?? '').split('?')[0]!) ? this.opts.bodyBounds[(req.url ?? '').split('?')[0]!]! : 0;
    const bodyBound = this.opts.forge && (req.url ?? '').startsWith('/lobby/forge/') ? Math.max(this.limits.httpBody, this.opts.forge.bodyBytes) : Math.max(this.limits.httpBody, ownBound);
    if (Number(req.headers['content-length'] ?? 0) > bodyBound) {
      this.count('http_body');
      res.writeHead(413, { connection: 'close' });
      res.end();
      req.destroy();
      return;
    }
    if (this.drained && req.method === 'POST' && this.opts.role !== 'game' && this.drainRefusal(req, res)) return;
    if (req.url === '/health') {
      // LR-41 (LATER 569): the launcher reads central's version here (LR-33) from the page's origin, another one under
      // `?server=` (dev, LAN, the e2e runs); the answer is public, so GET and HEAD carry `Access-Control-Allow-Origin: *`
      // with no credentials, and a preflight is answered with the two methods. No other route gains it (`/rooms` and
      // `/maps` keep `roomsHeaders`' own). `test/healthCors.test.ts`. An adaptation: a live server's response headers.
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD', 'access-control-max-age': '600' });
        res.end();
        return;
      }
      const shared = req.method === 'GET' || req.method === 'HEAD' ? { 'access-control-allow-origin': '*' } : {};
      res.writeHead(200, { 'content-type': 'application/json', ...shared });
      res.end(JSON.stringify({
        // LATER 41: the games' rooms (lobby and forge) beside the maps' -- `games`, as the host door's /health names its own
        ok: true, uptime: Math.round((Date.now() - this.started) / 1000), rooms: this.rooms.size, games: this.gameRooms.size,
        release: this.opts.build?.release ?? null,                                            // HEALTH-RELEASE (an adaptation)
        ...(this.opts.build?.builtAt !== undefined ? { builtAt: this.opts.build.builtAt } : {}),  // NCW-13: the build's time, beside it
        commit: this.opts.build?.commit ?? null,
        ...(this.opts.build?.version ? { version: this.opts.build.version } : {}),          // LATER 534: the release's tag, when it has one
        ...(this.opts.hostsHealth ? { hosts: this.opts.hostsHealth() } : {}),               // SA-14 P1: central's, live and placeable
        ...(this.drained ? { draining: true } : {}),
      }));
      return;
    }
    if (req.url === '/rooms' && this.opts.role !== 'game') {
      // The room list (`roomsBody`), with a validator and a short public cache (`roomsHeaders`): a page's poll that
      // finds it unchanged is a 304, and a CDN in front may answer a burst of polls from one copy.
      const body = this.opts.listings ? this.opts.listings.rooms() : roomsBody(this.rooms.values());   // SA-7e: central's directory
      const headers = roomsHeaders(body);
      if (etagMatches(req.headers['if-none-match'], headers.etag)) {
        res.writeHead(304, headers);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', ...headers });
      res.end(body);
      return;
    }
    if (req.url === '/maps' && this.opts.role !== 'game') {
      // MAPS-4 (OT.R45): the stems this server plays (`played`), for the test room's dropdown (TR-2) -- read from the
      // page's origin as `/rooms` is, so with `/rooms`' headers (`roomsHeaders`: CORS `*`, the ETag and its 304, the
      // short public cache). `offer: "served"` (NB-7; on every server since LATER 66, the served rule): CREATE GAME offers
      // the four among them (OT.R58, the lobby's `played`); `maps` still names every played map (the test room's read).
      const body = this.opts.listings ? this.opts.listings.maps()                                      // SA-7e: central's directory
        : JSON.stringify({ maps: this.played(), offer: MAP_OFFER_SERVED, ...(this.opts.allCreateGameMaps ? { allCreateGameMaps: true } : {}) });
      const headers = roomsHeaders(body);
      if (etagMatches(req.headers['if-none-match'], headers.etag)) {
        res.writeHead(304, headers);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', ...headers });
      res.end(body);
      return;
    }
    // VOICE-LATE-3 (research 226 §3.3): a development page's voice counters, only with `voiceReport` (`VOICE_REPORT=1`)
    if (this.opts.voiceReport === true && (req.url ?? '').split('?')[0] === VOICE_REPORT_PATH) { this.voiceReport(req, res); return; }
    // LATER 62: a development page's close report, only with `closeReport` (`CLOSE_REPORT=1`)
    if (this.opts.closeReport === true && (req.url ?? '').split('?')[0] === CLOSE_REPORT_PATH) { this.closeReport(req, res); return; }
    if (req.url === '/metrics') {
      if (!metricsAllowed(req, this.opts.metricsToken)) {
        this.count('metrics');
        res.writeHead(403, { 'cache-control': 'no-store' });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
      res.end(this.metrics());
      return;
    }
    for (const handle of this.opts.http ?? []) {
      const took = handle(req, res);
      if (took) return took === true ? undefined : took;
    }
    res.writeHead(404);
    res.end();
  }

  /**
   * NET-DRAIN: a login, a create, a new game or a join during the drain (`DRAIN_REFUSED_PATHS`): 503 with its Medius
   * status, before any handler reads it; with the CORS of an allowed page origin, so the page reads the status (a
   * preflight `OPTIONS` goes on to its handler as ever). True when answered.
   */
  private drainRefusal(req: IncomingMessage, res: ServerResponse): boolean {
    const status = DRAIN_REFUSED_PATHS[(req.url ?? '').split('?')[0] ?? ''];
    if (status === undefined) return false;
    const origin = req.headers.origin;
    const cors = typeof origin === 'string' && (this.opts.allowedOrigins ?? []).includes(origin)
      ? { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', vary: 'Origin' } : {};
    req.resume();
    res.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store', 'retry-after': '60', ...cors });
    res.end(JSON.stringify({ status }));
    this.opts.log({ level: 'info', msg: 'refused', reason: 'draining', path: req.url });
    return true;
  }

  /** Prometheus text: the rooms, the step's cost, the traffic. */
  metrics(): string {
    const lines: string[] = [];
    const mean = this.stepMs.length ? this.stepMs.reduce((a, b) => a + b, 0) / this.stepMs.length : 0;
    lines.push(`s2u_step_ms_mean ${mean.toFixed(3)}`, `s2u_step_ms_max ${Math.max(0, ...this.stepMs).toFixed(3)}`);
    lines.push(`s2u_ticks_total ${this.ticks}`, `s2u_ticks_dropped_total ${this.ticksDropped}`);   // LATER 163: the dropped beside the run
    lines.push(`s2u_bytes_out_total ${this.bytesOut}`, `s2u_connections ${this.sessions.size}`);
    lines.push(`s2u_connection_addresses ${this.perAddress.size}`);
    for (const limit of LIMITS) lines.push(`s2u_limit_total{limit="${limit}"} ${this.refused[limit]}`);
    for (const cause of STRIKE_CAUSES) lines.push(`s2u_strike_total{cause="${cause}"} ${this.struck[cause]}`);   // NET-4005
    lines.push(...this.rewindTally.lines());                     // NCW-1: the rounds by rewind class and age bucket
    lines.push(...this.shownTally.lines());                      // NCW-17: the claim's lead over the picture, and its misses
    for (const room of this.rooms.values()) {
      const s = room.stats();
      const at = `map="${room.map.stem.toUpperCase()}",rules="${s.rules}"`;
      lines.push(`s2u_room_players{${at}} ${s.players}`, `s2u_room_spectators{${at}} ${s.spectators}`, `s2u_room_round{${at}} ${s.round}`);
    }
    // LOAD-TEST READINESS (d) (an operator's instrument, no original): the games' rooms in all, the ticks' lateness, the
    // event loop's delay, the process's memory and CPU (`./loadMetrics`; read by tools/loadtest/loadtest.ts).
    let gamePlayers = 0;
    for (const room of this.gameRooms) gamePlayers += room.stats().players;
    lines.push(`s2u_game_rooms ${this.gameRooms.size}`, `s2u_game_room_players ${gamePlayers}`);
    // LATER 41: each game's room by its name (`metricsRoomLabel`: game/<MAP>/<id>; a forge room's hashed), under names of its own so a sum
    // over the aggregate above never counts a seat twice. Game ids churn: a series comes and goes with each game, so a
    // scraper storing these keeps a label per game played -- a cap is a later call if one appears (the merge controller's).
    for (const room of this.gameRooms) {
      const s = room.stats();
      const at = `room="${metricsRoomLabel(this.roomLabel(room))}"`;
      lines.push(`s2u_game_players{${at}} ${s.players}`, `s2u_game_spectators{${at}} ${s.spectators}`, `s2u_game_round{${at}} ${s.round}`);
    }
    lines.push(...this.tickLate.lines('s2u_tick_lateness_ms'), `s2u_tick_lateness_ms_max ${Math.max(0, ...this.lateMs).toFixed(3)}`);
    lines.push(...this.loopDelay.lines(), ...processLines());
    const writes = this.opts.replays?.writes;                              // the write probe (`memoryLine.ts`): the replay's
    if (writes) lines.push(`s2u_fs_write_ms_max ${writes.lastMax.toFixed(3)}`, `s2u_fs_write_call_ms_max ${writes.lastCallMax.toFixed(3)}`, `s2u_fs_write_ms_total ${writes.totalMs.toFixed(3)}`, `s2u_fs_writes_total ${writes.count}`);
    if (this.opts.metricsLines) lines.push(...this.opts.metricsLines());   // SA-46b: central's hosts, with the split
    return `${lines.join('\n')}\n`;
  }

  /** The `voice_rate` count at the last `voice` line. */
  private voiceRateLogged = 0;

  /**
   * VOICE-LATE-3 (research 226 §3.3): one development page's posted voice counters (`ServerOptions.voiceReport`). Refused,
   * with nothing logged: not a POST (405); a page of another origin when `allowedOrigins` is set (403); a body past
   * `VOICE_REPORT_BODY_MAX_BYTES` (413) or not `parseVoiceReport`'s shape (400); no page of that member id seated from
   * the request's address (409); a second report of the session within `VOICE_REPORT_MIN_INTERVAL_MS` (429). Taken (204):
   * one `voice report` line -- the room's name, the page's id, the page's report, and the relay's numbers for the same
   * window (each talker's `voiceCounts` differences since the session's last report; the room's from its start at the
   * first, `windowMs` null).
   */
  private voiceReport(req: IncomingMessage, res: ServerResponse): void {
    const end = (status: number): void => { res.writeHead(status, { 'cache-control': 'no-store' }); res.end(); };
    if (req.method !== 'POST') { req.resume(); end(405); return; }
    const origin = req.headers.origin, origins = this.opts.allowedOrigins ?? [];
    if (origins.length > 0 && typeof origin === 'string' && !origins.includes(origin)) { req.resume(); end(403); return; }
    if (Number(req.headers['content-length'] ?? 0) > VOICE_REPORT_BODY_MAX_BYTES) { req.resume(); end(413); return; }
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, this.opts.trustProxy === true);
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size <= VOICE_REPORT_BODY_MAX_BYTES) chunks.push(c); });
    req.on('error', () => undefined);
    req.on('end', () => {
      if (size > VOICE_REPORT_BODY_MAX_BYTES) { end(413); return; }
      const report = parseVoiceReport(Buffer.concat(chunks).toString('utf8'));
      if (!report) { end(400); return; }
      const session = [...this.sessions].find((s) => s.room !== null && s.address === address && s.id === report.id);
      if (!session || !session.room) { end(409); return; }
      const now = performance.now(), last = this.voiceReported.get(session);
      if (last && now - last.at < VOICE_REPORT_MIN_INTERVAL_MS) { end(429); return; }
      const room = session.room, counts = room.voiceCounts();
      const since = last && last.room === room ? last : undefined;
      this.voiceReported.set(session, { at: now, room, counts: copyVoiceCounts(counts) });
      const { kind, ...page } = report;
      void kind;                                                  // the marker: not logged
      this.opts.log({
        level: 'info', msg: 'voice report', room: this.roomLabel(room), id: report.id, page,
        server: { windowMs: since ? Math.round(now - since.at) : null, talkers: voiceTalkerDeltas(counts, since?.counts) },
      });
      end(204);
    });
  }

  /** LATER 62: a seated socket's close kept for its page's report -- the oldest past `CLOSE_REPORT_RECENT_MS` or the cap dropped. */
  private keepClose(address: string, id: number, room: string, code: number): void {
    const now = performance.now();
    this.recentCloses.push({ address, id, room, code, at: now });
    while (this.recentCloses.length > 0 && (now - this.recentCloses[0]!.at > CLOSE_REPORT_RECENT_MS || this.recentCloses.length > CLOSE_REPORT_RECENT_MAX)) this.recentCloses.shift();
  }

  /**
   * LATER 62 (`ServerOptions.closeReport`): one development page's report of how its match ended. Refused, with nothing
   * logged: not a POST (405); a page of another origin when `allowedOrigins` is set (403); a body past
   * `CLOSE_REPORT_BODY_MAX_BYTES` (413) or not `parseCloseReport`'s shape (400); no close of that seat from the request's
   * address within `CLOSE_REPORT_RECENT_MS`, or that close already reported (409: each close once, the record its own rate
   * limit). Taken (204): one `close report` line -- the room's name (a forge room's hashed, `metricsRoomLabel`), the seat, the page's fields, the server's own close
   * code and the ms since it; never the address.
   */
  private closeReport(req: IncomingMessage, res: ServerResponse): void {
    const end = (status: number): void => { res.writeHead(status, { 'cache-control': 'no-store' }); res.end(); };
    if (req.method !== 'POST') { req.resume(); end(405); return; }
    const origin = req.headers.origin, origins = this.opts.allowedOrigins ?? [];
    if (origins.length > 0 && typeof origin === 'string' && !origins.includes(origin)) { req.resume(); end(403); return; }
    if (Number(req.headers['content-length'] ?? 0) > CLOSE_REPORT_BODY_MAX_BYTES) { req.resume(); end(413); return; }
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, this.opts.trustProxy === true);
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size <= CLOSE_REPORT_BODY_MAX_BYTES) chunks.push(c); });
    req.on('error', () => undefined);
    req.on('end', () => {
      if (size > CLOSE_REPORT_BODY_MAX_BYTES) { end(413); return; }
      const report = parseCloseReport(Buffer.concat(chunks).toString('utf8'));
      if (!report) { end(400); return; }
      const now = performance.now();
      // the review's F2: the newest close of that seat from that address -- a page that retried reports its last socket's
      let i = this.recentCloses.length - 1;
      while (i >= 0 && !(this.recentCloses[i]!.address === address && this.recentCloses[i]!.id === report.id && now - this.recentCloses[i]!.at <= CLOSE_REPORT_RECENT_MS)) i--;
      if (i < 0) { end(409); return; }
      const close = this.recentCloses.splice(i, 1)[0]!;
      const { kind, id, ...page } = report;
      void kind;                                                  // the marker: not logged
      this.opts.log({ level: 'info', msg: 'close report', room: close.room, id, page, server: { code: close.code, sinceCloseMs: Math.round(now - close.at) } });
      end(204);
    });
  }

  /**
   * VOICE-LATE (research 226 §3.2; the owner's playtest of 2026-10-10/11): once a second, the relay's voice drops --
   * every room's (`Room.takeVoiceDrops`: the bucket's, the lossy send's skips; the game rooms' lobbies included) into the
   * limit counters, and the binary budget's voice strikes (`voice_rate`) -- logged as one `voice` line when any moved or
   * the loop ran a whole tick (1000 / `TICK_HZ` ms) late, with the probe: the event loop's lag and the tick's longest
   * step over the last second, and the replay's worst write (`memoryLine.ts`, `WriteTimer`: its call's synchronous part
   * `fsCallMsMax`, its settle time `fsMsMax`). A playtest instrument (no original); the counters stay on /metrics.
   */
  private voiceLine(): void {
    let bucket = 0, skipped = 0;
    // VOICE-LATE-3 (research 226 §3.3): each room's talkers whose frames moved since the last line -- received, and
    // what came of them (`Room.voiceCounts`)
    const rooms: { room: string; talkers: ({ id: number } & VoiceTalkerCounts)[] }[] = [];
    for (const room of [...this.rooms.values(), ...this.gameRooms]) {
      const d = room.takeVoiceDrops();
      if (d) { bucket += d.bucket; skipped += d.skipped; }
      const counts = room.voiceCounts();
      if (counts.size === 0) continue;
      const talkers = voiceTalkerDeltas(counts, this.voiceLogged.get(room));
      this.voiceLogged.set(room, copyVoiceCounts(counts));
      if (talkers.length > 0) rooms.push({ room: this.roomLabel(room), talkers });
    }
    this.refused.voice_bucket += bucket;
    this.refused.voice_skip += skipped;
    const rate = this.refused.voice_rate - this.voiceRateLogged;
    this.voiceRateLogged = this.refused.voice_rate;
    const lagMs = this.loopLagMs;
    this.loopLagMs = 0;
    // the write probe (product track, an operator's instrument; `memoryLine.ts`): the replay's largest write this second,
    // its call's synchronous part (the step's time) and its settle time (the disk's wait and the loop's) apart
    const fs = this.opts.replays?.writes?.take() ?? { callMs: 0, settleMs: 0 };
    // a line when a drop moved, a talker's frames moved (VOICE-LATE-3), the loop ran a whole tick late (lateness
    // with no drop: the server's own), a write's call held the step a whole tick, or a write stalled past
    // `FS_WRITE_LINE_MS_ADAPTATION` (a settle time also carries the loop's lag: one tick is the loop's ordinary wait)
    if (bucket + skipped + rate === 0 && rooms.length === 0 && lagMs <= 1000 / TICK_HZ
      && fs.callMs <= 1000 / TICK_HZ && fs.settleMs <= FS_WRITE_LINE_MS_ADAPTATION) return;
    this.opts.log({
      level: 'info', msg: 'voice', bucket, skipped, rate,
      loopLagMs: Math.round(lagMs), stepMsMax: Number(Math.max(0, ...this.stepMs).toFixed(3)),
      fsMsMax: Number(fs.settleMs.toFixed(3)), fsCallMsMax: Number(fs.callMs.toFixed(3)), rooms,
    });
  }

  /**
   * Per-second counters: the rate limits' windows. The strikes decay with them (m-14 of review 2), a window's worth of
   * frames forgiven each: the burst a stall flushes (its seconds of commands at once) costs strikes once, not for the
   * connection's life, while a flood well past the rate still reaches the close within a few windows. NET-RES-1
   * (`RATE_BANK_ADAPTATION`): first each connection banks what its window left of the allowance, up to the bound, so a
   * stall's flush is paid from the windows it was silent in.
   */
  resetRates(): void {
    for (const s of this.sessions) {
      s.banked.binary = Math.min(this.bank.binary, s.banked.binary + Math.max(0, RATE.binary - s.binary));
      s.banked.text = Math.min(this.bank.text, s.banked.text + Math.max(0, RATE.text - s.text));
      s.binary = 0; s.text = 0; s.strikes = Math.max(0, s.strikes - RATE.binary); s.tally.roll();
    }
    this.httpBuckets.sweep();
    this.originLogged = false;                          // LATER 110: the next origin refusal's line
    for (const room of [...this.rooms.values(), ...this.gameRooms]) this.refused.watcher_idle += room.takeWatcherIdle();
    this.voiceLine();
    // Once a second (`main.ts`): the rounds and throws each room dropped, by why (`Room.takeDrops`; 2026-10-01).
    for (const [key, room] of this.rooms) {
      const drops = room.takeDrops();
      if (drops) this.opts.log({ level: 'info', msg: 'dropped', room: key, drops });
      this.logRefusals(key, room);
      this.logRewind(key, room);
      this.logLockLate(key, room);
    }
    // LATER 41: a game's room too, by its name (`roomLabel`), as the voice lines name it.
    for (const room of this.gameRooms) {
      const drops = room.takeDrops();
      if (drops) this.opts.log({ level: 'info', msg: 'dropped', room: this.roomLabel(room), drops });
      this.logRefusals(this.roomLabel(room), room);
      this.logRewind(this.roomLabel(room), room);
      this.logLockLate(this.roomLabel(room), room);
    }
  }

  /**
   * LOCK-END-RELIEF (`room.ts` `LOCK_LATE_BUCKETS`; an instrument with no original, nothing judged reads it): beside the
   * drops, once a second, a `lockLate` line of the locks the room laid since the last (`Room.takeLockLate`) by the raw
   * lateness of the event that laid them -- counts only, no seat. Phase 2's gate (how often a real line lays a lock past
   * the stall credit's clamp). Nothing written in a second with none.
   */
  private logLockLate(label: string, room: Room): void {
    const late = typeof room.takeLockLate === 'function' ? room.takeLockLate() : null;   // a stand-in room may lack it
    if (late) this.opts.log({ level: 'info', msg: 'lockLate', room: label, late });
  }

  /**
   * NCW-1 (B-count, `docs/plans/2026-11-05-netcode-wave.md` sections 2, 5; an instrument with no original): beside the
   * drops, once a second, a `rewind` line of the rounds the room classed since the last (`Room.takeRewind`) -- by seat,
   * each seat's rounds by `class:bucket` (`a` struck at both the shooter's `viewTick` and the clamped rewind, `b` lost to
   * the cap, `c` neither, `d` the clamped only, `e` past the kept history; the bucket the rewind age in ticks), its
   * newest heartbeat round trip (`rttMs`, raw) and the score row's `ping` -- and the counts into `/metrics`. Nothing
   * written in a second with none.
   */
  private logRewind(label: string, room: Room): void {
    const take = room.takeRewind();
    if (!take) return;
    this.rewindTally.add(take);
    this.shownTally.add(take);                                   // NCW-17: the seats' `shownLead` / `shownMiss`, in the line as taken
    this.opts.log({ level: 'info', msg: 'rewind', room: label, seats: take.seats });
  }

  /**
   * SIMDROP-INSTR (REFUSAL_RECORD_ADAPTATION): beside the drops, a line a `fire: cone: *` refusal -- the claim's eye, the
   * room's eye locus and the distance, the body -- the first `REFUSAL_LINES_PER_ROUND` of a seat's round, then one line of
   * the counts past them by seat (`Room.takeRefusals`).
   */
  private logRefusals(label: string, room: Room): void {
    const refusals = room.takeRefusals();
    if (!refusals) return;
    for (const line of refusals.lines) this.opts.log({ level: 'info', msg: 'refusal', room: label, ...line });
    if (Object.keys(refusals.over).length) this.opts.log({ level: 'info', msg: 'refusals past the cap', room: label, over: refusals.over });
    // REFUSAL-FIELDS (reader B's fold): the muzzle and turret lines past their own cap, on a line of their own.
    if (refusals.otherOver) this.opts.log({ level: 'info', msg: 'refusals past the cap', room: label, kind: 'muzzle or turret', over: refusals.otherOver });
  }
}

/**
 * LATER 41's review F1: a game room's name as `/metrics` labels it -- a lobby game's as it is (`game/<MAP>/<id>`: its world
 * id is the game list's, public), a forge room's as `forge/#` and the first 8 hex of its name's SHA-256, never its id: an
 * unlisted forge lobby is joined by that id alone (`forgeLobby.ts`), and a scrape may reach a store others read. The
 * operator matches it to the log's `forge room` key by the same hash.
 */
export function metricsRoomLabel(label: string): string {
  return label.startsWith('forge/') ? `forge/#${createHash('sha256').update(label).digest('hex').slice(0, 8)}` : label;
}

/**
 * LATER 62 (`CLOSE_REPORT_ADAPTATION`, a development instrument): how long a seated socket's close waits for its page's
 * report, ms -- a page posts it at once from the return; a minute covers a slow page and a door's forward.
 */
export const CLOSE_REPORT_RECENT_MS = 60_000;

/** LATER 62: the closes kept at most (the oldest dropped first): an instrument's bound on what one process holds. */
export const CLOSE_REPORT_RECENT_MAX = 256;

/**
 * The public room list (`GET /rooms`): each loaded room's map, rules, players, spectators and round -- anonymous counts.
 * Not the room's tick: it moves 60 times a second, so with it no two answers would be alike and no validator could
 * ever match; nothing reads it from here (`/metrics` has the ticks). The viewer's PLAYERS ONLINE polls this
 * (`viewer/src/playersOnline.ts`).
 */
export function roomsBody(rooms: Iterable<{ map: { stem: string }; stats(): { players: number; spectators: number; round: number; rules: Rules } }>): string {
  return JSON.stringify([...rooms].map((room) => {
    const { players, spectators, round, rules } = room.stats();
    return { map: room.map.stem.toUpperCase(), rules, players, spectators, round };
  }));
}

/** MAPS-4: a source path that is a map's archive, `RUN/MP<n>.ZDB` (the stem rule `allowed` holds), any case. */
const MAP_ARCHIVE = /^RUN\/(MP\d{1,2})\.ZDB$/i;

/**
 * MAPS-4: the map stems, upper case, of a source's file list (`AssetSource.list`): the served set. CMV-0 (LATER 963): only
 * the disc's archives (`@s2u/archive` `isDiscArchiveStem`) -- a stem-shaped file off the list (MP99, an HDD map's MP54)
 * is never offered, played or reported, whatever the folder holds.
 */
export function servedStems(paths: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const p of paths) {
    const m = MAP_ARCHIVE.exec(p);
    if (m && isDiscArchiveStem(m[1]!)) out.add(m[1]!.toUpperCase());
  }
  return out;
}

/**
 * CMV-0 (LATER 963; product track, an admission rule of ours, OT.R27): the one place a Forge composition's archive stem
 * becomes its disc path, `RUN/<STEM>.ZDB` (`makeForgeRoom`'s reads, its base's skeletons, a hostage's lent body) -- or
 * null for a stem that is not one of the disc's archives (`isDiscArchiveStem`: `FLOOR`, a name off the table, the HDD
 * maps' names), so no path is formed and nothing is read for it.
 */
export function forgeArchivePath(stem: string): string | null {
  return isDiscArchiveStem(stem) ? `RUN/${stem.toUpperCase()}.ZDB` : null;
}

/**
 * MAPS-4 (OT.R45): the stems a server plays -- the served set, narrowed by `MAPS` when it is set -- in the original's
 * mission-table order: `missionlist.rdr`'s, the order `FUN_00274940` walks it for CREATE GAME's rows (D:L121473-121555;
 * the server's `parseMissionList`, read for a map's game type). A stem the table does not name comes after, by its
 * number; with no table read, all by number. Never a stem the source does not hold.
 */
export function playedMaps(served: Iterable<string>, maps: readonly string[], missions: ReadonlyMap<string, unknown>): string[] {
  const table = [...missions.keys()];
  const rank = (stem: string): number => { const i = table.indexOf(stem); return i >= 0 ? i : table.length + Number(stem.slice(2)); };
  return [...served].filter((s) => maps.length === 0 || maps.includes(s)).sort((a, b) => rank(a) - rank(b));
}

/** How long a cache may keep `/rooms` (seconds): short, so a count is at most this stale, long enough to fold a burst. */
export const ROOMS_MAX_AGE = 10;

/**
 * `/rooms`' headers beside its type, on the 200 and the 304 alike: CORS `*` (as ever: a page on any origin may read the
 * counts), a strong ETag -- the body's hash, so an unchanged list has the same one on any process -- and
 * `Cache-Control: public, max-age=10`.
 */
export function roomsHeaders(body: string): { 'access-control-allow-origin': '*'; 'cache-control': string; etag: string } {
  const etag = `"${createHash('sha1').update(body).digest('base64url').slice(0, 16)}"`;
  return { 'access-control-allow-origin': '*', 'cache-control': `public, max-age=${ROOMS_MAX_AGE}`, etag };
}

/**
 * Whether an `If-None-Match` names this ETag (RFC 9110 section 13.1.2: the weak comparison, so a `W/` a proxy added
 * still matches; a list, or `*`).
 */
export function etagMatches(header: string | string[] | undefined, etag: string): boolean {
  if (header === undefined) return false;
  const bare = (t: string): string => t.trim().replace(/^W\//, '');
  const want = bare(etag);
  for (const tag of (Array.isArray(header) ? header.join(',') : header).split(',')) {
    const t = tag.trim();
    if (t === '*' || (t !== '' && bare(t) === want)) return true;
  }
  return false;
}

/**
 * A hello's session token as the log may name it (S2 round 4): the first 8 hex digits of its SHA-256 -- enough to
 * follow one page's reconnects through the log, never the token itself. Null for a hello without a well-formed one.
 */
export function sessionTag(session: unknown): string | null {
  return isSessionToken(session) ? createHash('sha256').update(session).digest('hex').slice(0, 8) : null;
}

/** VOICE-LATE-3: a room's `voiceCounts` as they stand, copied (the next line's or report's base). */
export function copyVoiceCounts(counts: ReadonlyMap<number, Readonly<VoiceTalkerCounts>>): Map<number, VoiceTalkerCounts> {
  return new Map([...counts].map(([id, c]) => [id, { ...c }]));
}

/**
 * VOICE-LATE-3: each talker's counts moved since `before` (absent: since the room's start), by id, lowest first -- a
 * talker none of whose counts moved left out.
 */
export function voiceTalkerDeltas(
  now: ReadonlyMap<number, Readonly<VoiceTalkerCounts>>, before: ReadonlyMap<number, Readonly<VoiceTalkerCounts>> | undefined,
): ({ id: number } & VoiceTalkerCounts)[] {
  const out: ({ id: number } & VoiceTalkerCounts)[] = [];
  for (const [id, c] of [...now].sort((a, b) => a[0] - b[0])) {
    const b = before?.get(id);
    const d: VoiceTalkerCounts = {
      received: c.received - (b?.received ?? 0), bad: c.bad - (b?.bad ?? 0), bucket: c.bucket - (b?.bucket ?? 0), floor: c.floor - (b?.floor ?? 0),
      relayed: c.relayed - (b?.relayed ?? 0), sends: c.sends - (b?.sends ?? 0), skipped: c.skipped - (b?.skipped ?? 0),
      muted: c.muted - (b?.muted ?? 0),                          // LATER 1971: a muted seat's frames dropped
    };
    if (Object.values(d).some((v) => v !== 0)) out.push({ id, ...d });
  }
  return out;
}

/** VOICE-LATE: whether a binary frame is a voice frame (its first byte `Frame.Voice`), read without copying it. */
function isVoiceFrame(data: unknown): boolean {
  const head = Array.isArray(data) ? (data[0] as unknown) : data instanceof ArrayBuffer ? new Uint8Array(data, 0, Math.min(1, data.byteLength)) : data;
  return head instanceof Uint8Array && head.byteLength > 0 && head[0] === Frame.Voice;
}

/** NET-RES-1 (`RATE_BANK_ADAPTATION`): one banked frame of `kind` taken, if any is left; false with the bank empty. */
function drawBanked(banked: { binary: number; text: number }, kind: 'binary' | 'text'): boolean {
  if (banked[kind] < 1) return false;
  banked[kind]--;
  return true;
}

/** NET-4005 (`./strikeTally`): a binary frame's kind by its first byte, for the tally. */
function binaryKind(data: unknown): string {
  const head = Array.isArray(data) ? (data[0] as unknown) : data instanceof ArrayBuffer ? new Uint8Array(data, 0, Math.min(1, data.byteLength)) : data;
  const b = head instanceof Uint8Array && head.byteLength > 0 ? head[0] : -1;
  return b === Frame.Commands ? 'binary:commands' : b === Frame.Voice ? 'binary:voice' : 'binary:other';
}

function toBytes(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data as Buffer[]));
  return new Uint8Array(0);
}

/**
 * The highest id a room's member is handed (the sprint 31 fix-up, research 239 s9.2): one below the hostages' bodies
 * (`HOSTAGE_ID_BASE` 240-242, HX.R2), which share the snapshot's u8 id list. A port rule, as `HOSTAGE_ID_BASE` is: the
 * original's ids are net object indices (191 s1, D:L455453) and its own player limit is 16 (`MAX_PLAYERS`, research 91);
 * its spectator limit is unread here -- a game lobby's room takes its spectator slots from the host's GameStats byte 4
 * (`bridge.ts` `roomOptions`), which alone could seat past 239.
 */
export const MEMBER_ID_CAP = HOSTAGE_ID_BASE - 1;

/**
 * The lowest id 1..`MEMBER_ID_CAP` the room has not handed out; null past it, which both join paths refuse as the full
 * room's ('The game is full.', 4000).
 */
export function freeId(room: Room): number | null {
  const taken = new Set([...room.lobby.players(), ...room.lobby.spectators()].map((m) => m.id));
  for (let id = 1; id <= Math.min(MAX_ID, MEMBER_ID_CAP); id++) if (!taken.has(id)) return id;
  return null;
}

/**
 * MS-3 (product track, an adaptation): one room's stream told to two recorders -- the replay's file (`replay`, first, its
 * every call as it would be alone) and an observer (the game's match record). An optional site is offered when either
 * has it, and each is called only on the one that has it; the observer's throw is its own (`MatchRecorder` contains its
 * own), never the replay's.
 */
export function teeRecorder(replay: RoomRecorder, observer: RoomRecorder): RoomRecorder {
  const both = <A extends unknown[]>(a?: (...x: A) => void, b?: (...x: A) => void) => (...x: A): void => {
    a?.(...x);
    try { b?.(...x); } catch { /* the observer's trouble, never the replay's */ }
  };
  return {
    snapshot: both(replay.snapshot.bind(replay), observer.snapshot.bind(observer)),
    event: both(replay.event.bind(replay), observer.event.bind(observer)),
    players: both(replay.players.bind(replay), observer.players.bind(observer)),
    ...(replay.command || observer.command ? { command: both(replay.command?.bind(replay), observer.command?.bind(observer)) } : {}),
    ...(replay.hostages || observer.hostages ? { hostages: both(replay.hostages?.bind(replay), observer.hostages?.bind(observer)) } : {}),
    ...(replay.health || observer.health ? { health: both(replay.health?.bind(replay), observer.health?.bind(observer)) } : {}),   // REPLAY-HEALTH
    ...(replay.matchReset || observer.matchReset ? { matchReset: both(replay.matchReset?.bind(replay), observer.matchReset?.bind(observer)) } : {}),
    ...(replay.refusal || observer.refusal ? { refusal: both(replay.refusal?.bind(replay), observer.refusal?.bind(observer)) } : {}),
    ...(replay.rewind || observer.rewind ? { rewind: both(replay.rewind?.bind(replay), observer.rewind?.bind(observer)) } : {}),
    close: both(replay.close.bind(replay), observer.close.bind(observer)),
  };
}
