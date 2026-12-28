import { explicitPlaylist } from '../../match/src/playlist';
import { CROSSROADS_XMAS, mapRow } from '@s2u/archive/mapNames';
import { authoredRespawnMap, ownerRespawnMap } from '@s2u/archive/respawnMaps';
import { isDiscArchiveStem } from '@s2u/archive/discArchives';
import { DEFAULT_OPTIONS } from '../../match/src/room';
import { RESPAWN_MAX_ROUNDS, RESPAWN_ROUND_SECONDS } from '../../viewer/src/net/rules';
import { isClanGame } from '../../match/src/gameLobby';
import { allMapsSwitch, botGatesAdmit } from '../../match/src/botGates';
import type { RoomRoundResult } from '../../match/src/stats/roomResults';
import type { SeatExtension } from '../../match/src/seatExtension';
import type { HostMarks } from './edition';
import { FactsClock } from './factsSeq';
import type { SeatTold } from './stats/results';
import type { ForgePlacementRecord, GameCloseDetail, HostState, LinkGames, PlacementRecord } from './controlLink';
import { HOST_REPORT_MS } from './controlLink';
import type { ForgeHostLeftWire, ForgeLockWire } from '../../match/src/pipe';
import { HOST_CAP_DEFAULT_ADAPTATION, HOST_GONE_GRACE_MS, HOST_NAME, type Directory, type EligibleOnly, type HostView } from './directory';
import { RESULTS_ACCEPT_MS, RESULTS_RESEND_KEEP_MS_ADAPTATION } from './hostResults';
import type { HeldAs, PlacementEnd, PlacementEndDetail, ServiceStore } from './serviceStore';
import { sideLoadouts, type GameTokenSources } from './gameToken';
import type { DeployState } from './deployAnnounce';
import { JOIN_TYPE, RULES_SET, SECURITY_LEVEL, WORLD_STATUS, gameStatsD, type GameRecord, type LobbyEvent, type RoomService } from './lobby';

/**
 * SA-6 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R4, SA.R6, SA.R13, SA.R16, SA.R18, SA.R19,
 * SA.R21, SA.R22): **placement** -- where a game's match runs. The hook is today's room-making: the host's first world
 * report that names a map (`bridge.ts` `worldReport` -> `open`). With no validated host placeable (`Directory.eligible`)
 * the game is central's own, the room made in this process exactly as before (**the local host**). With one, the game
 * is **placed**: its record goes to the host (`place`, SA.R13), the host answers `placed { door }` or `placeRefused`,
 * and the game is recorded on the host it runs on. From then the match server owns the game (SA.R13); central keeps
 * its list's mirror from the host's reports (SA.R21 (b)), mirrors the host's hand-over (`hostHandOver`), pushes what
 * changes on its side (SA.R19: `seatFreed`, `gameEnded`, `worldChanged`, `loadoutChanged`, `ignoreChanged`), frees the
 * seats it frees in the directory's custody (SA.R18), and ends a placed game whose host is gone past the grace (the
 * game ended on the list, the result not counted: the SA-6 row).
 *
 * **Product track, an adaptation throughout** (OT.R27): no original had community hosts. Nothing the game does changes.
 * Tested over SA-5's in-process control link; wiring the link into central's process is SA-7's (the seat's ruling 8).
 */

/**
 * An adaptation: how long central waits for one host's `placed` or `placeRefused` before trying the next. The host
 * starts the game's process and loads its map inside it (SA.R6; SA-0 measured a map's load at about 0.13 s); 8 s
 * covers a slow start and leaves room for a second host within `PLACEMENT_BUDGET_MS`.
 */
export const PLACEMENT_WAIT_MS = 8_000;

/**
 * An adaptation (XMAS-START-LIMIT; the owner's decision of 2026-12-21 in the main controller's seat: "Also give
 * Frostroads games alone a 15 s start limit on hosts, with central waiting to match. Stock maps unchanged."): how long
 * central waits for one host's answer to a Frostroads game (a variant position on MP72, as `localTakes` reads it) --
 * the host's `FROSTROADS_SPAWN_READY_WAIT_MS_ADAPTATION` (15 000, `host/src/supervisor.ts`) plus the margin the stock
 * pair keeps (`PLACEMENT_WAIT_MS` 8 000 over the host's 7 000), so the host's `slow start` still reaches central first.
 * Inside `PLACEMENT_BUDGET_MS`, which bounds it as it bounds the stock wait: a second host is asked only when the first
 * answered inside the budget's 4 s left. Every other game, a forge lobby's included, keeps `PLACEMENT_WAIT_MS`.
 */
export const EVENT_PLACEMENT_WAIT_MS_ADAPTATION = 16_000;

/**
 * An adaptation: the whole placement's bound, every host tried inside it, then the local host. The page waits 30 s for
 * the creator's world report (`HOST_REPORT_WAIT_READING`, `ui/src/screens/gameLobbyCommands.ts`: SA.R6's hard budget);
 * 20 s leaves the local room's make and the page's door connect inside it. No host is tried whose wait would pass it.
 */
export const PLACEMENT_BUDGET_MS = 20_000;

/**
 * The room's own default length for classic (OPL `opDefaultLength`). Until LATER 660 it was also a 0's in GameStats bytes
 * 1 and 2 (the seat's ruling 10, 2026-10-18); a 0 is now the original's `ORIGINAL_ZERO_VALVE_ROUNDS`. The figures are the
 * room's own defaults, `DEFAULT_OPTIONS`
 * (`packages/match/src/room.ts`): `maxRounds` the create-game default 11 (`MAX_ROUNDS`, `viewer/src/net/rules.ts`) and
 * `roundSeconds` 6 minutes (W3.R11) -- the same figures `main.ts` gives the in-process rooms when `MAX_ROUNDS` and
 * `ROUND_SECONDS` are unset. A central with other values passes them (`PlacementOptions.roundDefaults`). A respawn
 * game's are `PLACEMENT_RESPAWN_ROUND_DEFAULTS`.
 */
export const PLACEMENT_ROUND_DEFAULTS = { rounds: DEFAULT_OPTIONS.maxRounds, roundSeconds: DEFAULT_OPTIONS.roundSeconds } as const;

/**
 * Respawn's own default length (OPL `opDefaultLength`). History: under P32 (the online-parity sweep's RS-3; research 348
 * §1), until LATER 660, a respawn game's (RulesSet `AllowRespawn`) 0 in GameStats bytes 1 and 2 resolved respawn's CREATE
 * GAME settings -- `RUN/UIZANIM.ZAR` `dlgCreateGame.rdr` `set_respawn_valve`
 * `RTimeValve` 20 / `RCountValve` 1, which `refresh_cg_screen` writes as `mp_max_round_time` 1200 / `mp_max_rounds` 1
 * (`RESPAWN_ROUND_SECONDS`, `RESPAWN_MAX_ROUNDS`, `viewer/src/net/rules.ts`) -- the figures the bridge's room takes for
 * the same game (`Room`, its respawn defaults), so a placed respawn game and an in-process one play the same length.
 * The bit is resolved as the room resolves it (the review's F1): `playedRules` over the map's missionlist TYPE
 * (`missionTypeOf`, central's `lobbyCard.ts` table), so respawn holds on SUPPRESSION -- the only missions the original's
 * CREATE GAME offers with respawn on (`FUN_00274940`, D:L121528-121530) --, on a map off the list (type 0,
 * `RESPAWN_TYPE0_KEEPS_CHOICE_ADAPTATION`) and, since OT.R282 (the owner's divergence), on every other map
 * too. Since LATER 660 a 0 is the original's `ORIGINAL_ZERO_VALVE_ROUNDS` whatever the rules; these figures stay respawn's own default length (OPL `opDefaultLength`).
 */
export const PLACEMENT_RESPAWN_ROUND_DEFAULTS = { rounds: RESPAWN_MAX_ROUNDS, roundSeconds: RESPAWN_ROUND_SECONDS } as const;

/**
 * LATER 660 (simulation track; **reading, pending review**; research 348 §1): a 0 in GameStats byte 1 (ROUND COUNT) or
 * byte 2 (ROUND TIME) is the original's load-time fallback. `FUN_001f5e70` (D:L55599-55631), on the session master's
 * console as a map's load starts -- online (`DAT_0045a0c1`), the load not yet begun (`DAT_00408685` clear), the session
 * master (`DAT_0045a0c0`, research 107 `IsSessionMaster`) -- sets the Respawn rule (`FUN_002a7560`: the one valve it
 * writes, respawn on SUPPRESSION; research 91, 192), then a round-time valve of 0 to 300 (s; the round's clock `* 1000`
 * ms, D:L55626) and a round-count valve of 0 to 9, each on its own; the two checks never read the Respawn rule set the
 * line before, so there is no respawn condition (the review of 5d0716b0c7, F1). It supersedes the seat's ruling 10 (classic 11 x 360 s) and P32
 * (respawn 1 x 1200 s) for the 0. An original client never sends the 0 (CREATE GAME writes the valves): only a forged or a
 * system game meets it. Central is the port's session master, so both its paths take it: placement's record and the
 * bridge's room (`bridge.ts` `roomOptions`, `liveReport`).
 */
export const ORIGINAL_ZERO_VALVE_ROUNDS = { rounds: 9, roundSeconds: 300 } as const;

/**
 * What a 0 in GameStats bytes 1 and 2 plays (LATER 660; its box's matchProcessReplay x6): an operator's or a test's explicit
 * override, each figure on its own -- central's `ROUND_SECONDS` / `MAX_ROUNDS` (`main.ts`, `roomRoundOverrides`) for the
 * bridge's room, `PlacementOptions.roundDefaults` for placement's record -- else the original's `ORIGINAL_ZERO_VALVE_ROUNDS`.
 */
export function zeroRounds(over?: { rounds?: number | undefined; roundSeconds?: number | undefined }): { rounds: number; roundSeconds: number } {
  return { rounds: over?.rounds ?? ORIGINAL_ZERO_VALVE_ROUNDS.rounds, roundSeconds: over?.roundSeconds ?? ORIGINAL_ZERO_VALVE_ROUNDS.roundSeconds };
}

/**
 * SA-6e (the re-review's finding): the most game ids a host's ignored reports are remembered for (a game not placed on
 * it, `onReport`), so a host reporting made-up ids cannot grow central's memory: past it, a new id is neither kept nor
 * logged on its own. Its entries go with its drop or its revoke. An adaptation: a host's cap of games is far below it.
 */
export const IGNORED_REPORTS_PER_HOST_MAX = 256;

/**
 * SA-6e: the warn log of a host's ignored reports, at most one line a host per this window, the line naming how many it
 * held back since the last (`suppressed`). An adaptation: one minute.
 */
export const IGNORED_REPORT_LOG_WINDOW_MS = 60_000;

/**
 * LATER 216 (live 2026-10-21 01:38:37Z: SA-6e's warn 47 ms after "placed game ended"): how long a game ended on its host
 * -- central's own end (`onLobbyEvent`), its host's close (`gameClosed`), its forge registry's (`endForge`) -- is
 * remembered for that host, so a report of it inside this age is the race of a report that crossed the end and is
 * ignored at info, not warned. An adaptation (OT.R27), derived from the host's report cadence (`HOST_REPORT_MS`, 5 s):
 * three intervals, 15 s -- one for the periodic report already built or in flight when central ended the game, one for
 * the next if the host's game process has not yet gone from its state, and one for the link's delivery. Below
 * `HOST_SILENCE_MS` (four intervals). Past it, the report takes SA-6e's warn path again.
 */
export const JUST_ENDED_REPORT_MS_ADAPTATION = 3 * HOST_REPORT_MS;

/**
 * LATER 216: the most just-ended games remembered a host (the oldest forgotten past it: its late report warns, as before).
 * An adaptation: eight times a host's default cap of games (`HOST_CAP_DEFAULT_ADAPTATION`, 8), 64 -- each held for
 * `JUST_ENDED_REPORT_MS_ADAPTATION` at most.
 */
export const JUST_ENDED_PER_HOST_MAX = 8 * HOST_CAP_DEFAULT_ADAPTATION;

/**
 * An adaptation (P3's review F5): how often central's one-second sweep forgets the split rows of games ended before
 * `RESULTS_ACCEPT_MS` (a scan of the meta rows): once a minute, so a long-running central's rows stay bounded without a
 * scan each second. The open prunes too.
 */
export const SPLIT_PRUNE_EVERY_MS_ADAPTATION = 60_000;

/**
 * The page's wait for a game socket's welcome, as SA-55 sets it (`packages/viewer/src/gameLobbyHost.ts`
 * `GAME_HELLO_WAIT_MS_ADAPTATION` :510, 30 s, the original's own connect wait, research 343 R343.7; on main since
 * b1b42d44b): cited, not imported -- central does not import the page.
 */
const PAGE_HELLO_WAIT_MS = 30_000;
/** The page's backoff's first two steps for a door never reached (`packages/viewer/src/netPage.ts` `retryDelayMs`: 2 s, then 4 s). */
const PAGE_FIRST_BACKOFFS_MS = 2_000 + 4_000;

/**
 * LATER 224 SEAT-RECONCILE (product track, an adaptation: the original's client gives up on its own 30 s connect failure,
 * R343.7, and what Sony's server did with a joined seat that never reached the game is not observable): how long a member
 * of a game placed on a host that reports it may stay absent from that host's reported seats -- counted from its join, or
 * from the host's first report of the game when that is later -- before central unseats it as its leave would
 * (`RoomService.unseatUnseen`), so a seat the host's door refused stops holding a place on the list. Derived, 101 s: three of
 * the page's door attempts, each its whole hello wait (`PAGE_HELLO_WAIT_MS`, 30 s), the backoff's first two steps between
 * them (2 s + 4 s), and one host report for the seat to show (`HOST_REPORT_MS`, 5 s) -- 3 x 30 + 2 + 4 + 5. A member its
 * host has once reported seated is never judged by it (a seat lost after is the host's own release, `seatReleased`).
 * **The game's current host (`hostAccountId`) is judged like any member** (LATER 231, lifting LATER 224's exemption):
 * its unseat is its leave's (`RoomService.unseat` -> `hostGone`), which ends the game with no player left and otherwise
 * leaves a placed game's hand-over to its match server (SA.R13) -- whose `seatFreed` hands an unlaunched game's role on
 * for a host with no socket there (`match/src/game.ts` `seatFreed` -> `hostGone` -> `hostHandOver`, LATER 225), mirrored
 * here (`hostHandOver` -> `RoomService.mirrorHost`); a launched game with seats plays on (`keepsGame`), its host handed
 * nowhere, as any launched game's host leaving. Time with the host's link down counts against a member (no report, no
 * seat shown): past `HOST_GONE_GRACE_MS` (20 s) of it the game ends anyway (`sweep`), so a member who joined just before a link loss
 * still has about 81 s of reports, which covers two whole hello waits and their backoff (30 + 2 + 30 + 4 = 66 s).
 */
export const GAME_SEAT_UNSEEN_MS_ADAPTATION = 3 * PAGE_HELLO_WAIT_MS + PAGE_FIRST_BACKOFFS_MS + HOST_REPORT_MS;

/**
 * GHOST-LOBBY (product track, an adaptation of the lobby's lifetime): how long a placed game that is not kept (an
 * FF or operator's lobby) and not launched may stay with no member in central's record and no seat in its host's report
 * before central ends it (`Placement.onReport`), for any path that empties a game without ending it -- the page's BACK
 * closing its game socket before its /lobby/leave-game, so the host's `seatReleased { left: true }` frees the last seat
 * (`RoomService.releaseSeat`, which ends nothing) and the leave then finds none. `releaseSeat` must not end it at once:
 * NCW-12's abandon return releases every seat as left within ~0.15 s of the reopen while its players come back inside
 * the host's hold (`ABANDON_HOST_GRACE_MS_ADAPTATION`, 30 s); a member back restarts the clock, and nobody
 * back, the host itself closes 'host-gone' at 30 s. Only a game that has had a member is judged (one whose creator has
 * not yet sat is spared). 90 s: longer than that 30 s hold, and than a map rotation's rejoin window
 * (`MAP_REJOIN_MS_ADAPTATION`, 60 s; its held seats are reported, `match/src/game.ts` `liveReportOf`, so a rotation does
 * not start it) and one host report (`HOST_REPORT_MS`, 5 s), with room for a late report -- 60 + 5 rounded up to the
 * next half-minute (its margin pinned by `test/ghostLobby.test.ts`).
 */
export const EMPTY_PLACED_GAME_GRACE_MS_ADAPTATION = 90_000;

/**
 * The doors' zone (H251, SA.R22 (3)): a host's door is `wss://<its name, lower case>.<zone>/g/<gameId>`, the name one DNS
 * label (`directory.ts` `HOST_NAME`, SA-6f).
 */
export const DOOR_ZONE = 'play.socom2legacy.com';
/** The dev doors (SA.R17's local stack; SA.R22 (3)): the loopback, a match server's port from 5343 to 5349. Tests and devmode only. */
export const DEV_DOOR_PORTS = [5343, 5344, 5345, 5346, 5347, 5348, 5349] as const;

/**
 * Whether a host's `placed` door is one central hands a page (SA.R22 (3); the seat's ruling 4): exactly
 * `wss://<hostName lower-cased>.play.socom2legacy.com/g/<game>`, or with `devDoors` `ws://127.0.0.1:<5343-5349>/g/<game>`.
 * Nothing else: no other scheme, host, port, path, query or credentials. SA-6f: a host whose name is no DNS label
 * (`HOST_NAME`; a record written before that rule) has no production door -- only the dev loopback, when allowed.
 */
export function doorAccepted(door: string, game: number, hostName: string, devDoors: boolean): boolean {
  if (HOST_NAME.test(hostName) && door === `wss://${hostName.toLowerCase()}.${DOOR_ZONE}/g/${game}`) return true;
  return devDoors && DEV_DOOR_PORTS.some((port) => door === `ws://127.0.0.1:${port}/g/${game}`);
}

/**
 * LATER 455 (OT.R84; product track, a browser adaptation -- the original's 0xed entry names no host): the door origin a
 * briefing room's PING probe times (`GET <origin>/ping`, `packages/host/src/door.ts` `DOOR_PING_PATH`) -- the host a game
 * made in the room would be placed on now, as `Directory.eligible` ranks them (REGION-ONLY, OT.R147: the room's region's
 * hosts alone, as `place` narrows them -- `REGION_ONLY_PLACEMENT_ADAPTATION`; a room of no region ('') any host; within
 * the requested region the operator's priority, LATER 465; the most free, then the name) among the hosts `hostViews`
 * calls placeable (`placeable`, or `grace`). Its door's origin,
 * `https://<name lower-cased>.play.socom2legacy.com` -- the hostname the page later dials (`doorAccepted`); with dev doors
 * (`devDoor`), that host's own loopback door when one is known. Null: no host placeable, or none with a door to name.
 */
export function roomPingDoor(views: readonly HostView[], region: string, devDoor?: (hostId: string) => string | null): string | null {
  const byName = (a: HostView, b: HostView): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const free = (v: HostView): number => v.live?.free ?? 0;
  const prio = (v: HostView): number => v.priority ?? 0;
  // LATER 465 (the B141 batch review's F2): the same order as `Directory.eligible` -- the room's region, then the operator's
  // priority within that region, then the most free, then the name -- so the door the PING probes is the host a game
  // made in the room would be placed on.
  // CHT-3 (#668's review 3): never a community host -- a briefing room's game is never placed there, so never its door
  // CMV-1: nor a modded host, nor one of a tier not known -- a view with no tier is a trusted host's
  // REGION-ONLY (OT.R147): a room of a region names a host of that region alone -- the hosts `place` would ask
  const best = views.filter((v) => (v.state === 'placeable' || v.state === 'grace') && v.tier === undefined && (region === '' || v.region === region))
    .sort((a, b) => Number(b.region === region) - Number(a.region === region)
      || (a.region === region && b.region === region ? prio(b) - prio(a) : 0)
      || free(b) - free(a) || byName(a, b))[0];
  if (!best) return null;
  if (devDoor) return devDoor(best.hostId);
  return HOST_NAME.test(best.name) ? `https://${best.name.toLowerCase()}.${DOOR_ZONE}` : null;
}

/** LATER 455: a dev door's origin for its ping (`ws://127.0.0.1:<5343-5349>/g/<id>` -> `http://127.0.0.1:<port>`); else null. */
export function devDoorOrigin(door: string): string | null {
  const m = /^ws:\/\/127\.0\.0\.1:(\d+)\/g\/\d+$/.exec(door);
  return m && (DEV_DOOR_PORTS as readonly number[]).includes(Number(m[1])) ? `http://127.0.0.1:${m[1]}` : null;
}

/**
 * SA-21: the host's reconnect backoff's cap, as the host package has it (`host/src/link.ts` `HOST_RECONNECT_MAX_MS`;
 * central does not import the host package -- `restartSurvival.test.ts` holds the two equal): after central's restart a
 * host retries at most this long apart.
 */
export const HOST_RECONNECT_CAP_MS = 30_000;

/**
 * SA-21 RESTART-SURVIVAL (SA.R21 (c) as amended; an adaptation, computed): how long a restarted central waits, from the
 * moment it listens (LATER 3458; was from its store's open), for the hello of a host it had placed games on -- the host's longest wait between two tries
 * (`HOST_RECONNECT_CAP_MS`) and then the grace a gone host's games have (`HOST_GONE_GRACE_MS`): 50 s. A game whose host
 * says no hello inside it ends as its host gone (`sweep`).
 */
export const RESTART_GRACE_MS_ADAPTATION = HOST_RECONNECT_CAP_MS + HOST_GONE_GRACE_MS;

/**
 * LATER 3458 CENTRAL-SLOW-START (an adaptation; the number is ours): how long after its store's open central may take to
 * listen before its hosts' grace runs anyway. No host can say hello to a central that does not listen yet: on 2026-12-22
 * two starts listened 28 s and 56 s after the open, and every restored game was ended as its host gone. Ten minutes is
 * ten times the slowest start seen. Past it and the grace, a central that never listened ends the games it made again;
 * one that exits first ends none, and the next start makes them again.
 */
export const RESTART_LISTEN_MAX_MS_ADAPTATION = 600_000;

/**
 * SA-7e CENTRAL-NO-LOCAL-HOST (SA.R2: central holds no disc): central's environment switch for the local host --
 * `SPLIT_LOCAL_HOST=0` with `SPLIT=1` (`main.ts`). An adaptation (the console had no central server; OT.R27): nothing the
 * game does changes, only where a game no validated host takes goes -- refused (`Placement.localHostOff`) instead of
 * made in central's process.
 */
export const SPLIT_LOCAL_HOST_ADAPTATION = 'SPLIT_LOCAL_HOST' as const;

/**
 * REGION-ONLY (MISSION OT.R147, the owner's word 2026-11-24T03:41:05Z; **product track, an adaptation** -- the console had
 * no host directory and its rooms no region; nothing the game does changes): a game made in a briefing room is placed ONLY
 * on a host of that room's region (`place` sets `PlaceOnly.regionOnly` whenever `RoomService.regionOf` names one), never
 * SA-6's "then any", during a drain or ever. With no host of the region able to take it the game does not start: refused
 * with no local host (`refuse`, its line naming the region), made in central's process with one (the local-host branch,
 * unchanged); it is never moved to another region's host. A game of no region ('') is placed on any host, as before. The
 * briefing room's ping door (`roomPingDoor`) names a host of the room's region alone, so it never names one `place` would
 * not use.
 */
export const REGION_ONLY_PLACEMENT_ADAPTATION = 'a room\'s game on a host of its room\'s region only; none: refused (no local host), never another region' as const;

/**
 * SA-7i P5: what the forge registry hears of its placed lobbies through the link: a lobby's game ended on its host (its
 * `gameClosed`, its host gone past the grace, or its host's hello not listing it) and, since the review's re-check,
 * its host gone or leaving with the seats central chooses a successor from.
 */
export interface ForgeListener {
  closed(game: number): void;
  /** SA-7i's re-check: the lobby's host gone or leaving on its host (`forgeHostLeft`), its seats in join order. */
  hostLeft(game: number, left: ForgeHostLeftWire): void;
  /** SA-7i's last review F2: its kick `req` judged by its host's driver. */
  kicked(game: number, req: number, answer: 'ok' | 'seat' | 'self', account: number | null): void;
  /** SA-7i's last re-check: its lock as its host holds it -- its rev, the accounts seated at it. */
  locked(game: number, rev: number, seated: number[]): void;
  /** SA-7i's review F3: the lobby's game as its host last reported it (kept by the registry through an outage). */
  reported(game: number, reported: HostState['games'][number]): void;
  /** SA-7i's review F2/F3: its host welcomed again, the lobby's game as its hello reported it (what the outage lost, repaired). */
  welcomed(game: number, reported: HostState['games'][number]): void;
  /**
   * LATER 302: whether the lobby's seat `account` may be held on central (`Directory.syncForge`) -- an account the registry
   * admitted to that lobby and has not barred. Absent: none.
   */
  admits?(game: number, account: number): boolean;
}

/**
 * FF-3 (`docs/plans/2026-10-27-ff-respawn-247-lobby.md`, FF.R6; **product track, an adaptation**): what narrows a
 * placement's hosts, each absent by default (placement as before). `hostId`: that host alone (an FF lobby's pin).
 * `regionOnly`: the game's region's hosts alone, never SA-6's "then any" (an FF lobby's fallback, US CENTRAL only; since
 * REGION-ONLY, `place` sets it for every game of a region, `REGION_ONLY_PLACEMENT_ADAPTATION`).
 * `first`: that host asked first when it is eligible (the pin, once the fallback's wait is over).
 * LATER 545 (product track, an adaptation): `cpus` -- a game that may ask for CPUs (`mayAskCpus`): a host that holds its
 * map's bot graph preferred, never required (`EligibleOnly.preferNav`; the FF lobby keeps LATER 531's `needsNav`); `place` sets it.
 * ROT-247 (Scotho, 2026-10-31; the 24/7 lobby's adaptation): `maps` -- an FF lobby's play list: a host is eligible only when
 * it is for EVERY map of it (served, and its bot graph held: LATER 531's `needsNav` asked of each), so the lobby's rotation
 * never reaches a map its host cannot fill with CPUs; `place` reads it from the game's GameStats. A game that is no FF
 * lobby is never narrowed by it.
 * OPL (product track, an operator tool): `currentRelease` -- the hosts at central's own release alone, never one in SA-49's
 * grace (an operator's lobby: a host of the release before refuses its record's `opLobby`); `place` sets it for one.
 */
export interface PlaceOnly { hostId?: string; regionOnly?: boolean; first?: string; cpus?: boolean; maps?: readonly string[]; currentRelease?: boolean }

/**
 * OPL (`docs/plans/2026-11-07-operator-lobby.md`; product track, an operator tool with no original): how the reasons an
 * operator's named host cannot take his lobby are told -- one line each, naming the host, for `op open`'s refusal and
 * `op list`'s waiting row (`Placement.opHostRefusal`). The host view's states (`HOST_VIEW_STATES`) in the operator's words.
 */
export const OP_HOST_REFUSAL_WORDS_ADAPTATION = {
  unknown: 'is not in hosts.json, or is revoked (host list names the hosts)',
  down: 'is down (no live link to central)',
  silent: 'is silent (not heard within the silence bound)',
  drain: 'is draining',
  release: 'is not at central\'s release (an operator\'s lobby goes only to a host at central\'s release)',
  digest: 'reports disc files that differ from central\'s expected digests',
  update: 'is in its update drain: it runs the release before central\'s, an update pending, so no new game goes to it until it updates',   // RELEASE-DRAIN
  cap: 'is allowed no game by central (its cap)',
  full: 'is full (no free game)',
  grace: 'is in its release grace, at the release before central\'s (an operator\'s lobby goes only to a host at central\'s release)',
} as const;

/**
 * LATER 545 (product track, an adaptation: central's placement; nothing the game does changes): whether a person's game
 * may ask for CPUs -- the gates of `RoomBots.for` its record carries, asked of their one source (`match/src/botGates.ts`
 * `botGatesAdmit`: H314, H315, H317 / BTL.R9) with its stem, its RulesSet's respawn bit (`RULES_SET.AllowRespawn`) and
 * whether it is a clan game (GenericField3 not 0, `isClanGame`, as the room's `PreMatch` reads it). Its CPUs are not asked
 * at CREATE GAME: its host asks in GAME LOBBY once the room is made, and the room offers them only when `RoomBots.for`
 * finds this host's graph at its making (`match/src/game.ts` `open`). `RoomBots.for`'s play-list game-type gate (5) is
 * not in central's record (a stated limit): a Frostfire respawn game of another type is ordered as one that may ask --
 * only ordered, never refused.
 */
export function mayAskCpus(stem: string, rulesSet: number, genericField3: number): boolean {
  return botGatesAdmit(stem, (rulesSet & RULES_SET.AllowRespawn) !== 0, isClanGame(genericField3));
}

/**
 * OT.R282 (an adaptation: central's placement): whether a respawn game's maps hold one that ruling newly opened -- one the
 * owner's rule admits and the rule before it did not (`authoredRespawnMap`: Desert Glory). SUPPRESSION's maps and Desert
 * Glory play respawn on every host that says so, as before. `variants`: the play list's positions that play a version of
 * their map -- Desert Glory's night was opened by that ruling too.
 */
export function openedRespawnGame(stems: readonly string[], variants: readonly number[] = []): boolean {
  return stems.some((s, i) => { const type = mapRow(s)?.type; return ownerRespawnMap(s, type) && (variants.includes(i) || !authoredRespawnMap(s, type)); });
}

/** The same of a placement's record, as it is sent (a play list its host changed while it waited is the one asked of). */
const openedRespawn = (r: PlacementRecord | ForgePlacementRecord): boolean => !('forge' in r)
  && (r.rulesSet & RULES_SET.AllowRespawn) !== 0 && (openedRespawnGame([r.map]) || openedRespawnGame(r.playlist ?? [r.map], r.variants));

/** A placed game: its host, its door, its map. */
export interface PlacedGame { hostId: string; door: string; stem: string }

/**
 * LATER 252 (SA-46c; product track, an adaptation, OT.R27): why central gave up on a placement -- no host took the game
 * -- counted once a placement, at the moment it gives up (`Placement.refusedCount`; the private `/metrics`'
 * `s2u_central_placements_refused_total{why}`, `hostMetrics.ts`). `none`: no host asked -- none eligible at the start
 * (`place`, `placeForge`), or every one queued passed by unasked (`next`'s `cap` and `unsent`). The last host asked's
 * answer, no host left within the budget after it: `refused` (its `placeRefused`), `unanswered` (silent past
 * `PLACEMENT_WAIT_MS`, or welcomed again without answering), `closed` (its `gameClosed` first), `door` (`placed` at a door
 * central does not hand out, `doorAccepted`). `history`: placed, and central's history not written (SA-37's `refuse`).
 * A host's answer a later host's placement follows is not counted; nor a placement whose game ended meanwhile. Whatever
 * follows -- the local host, the game refused with it off, the forge registry's answer -- and lobby games and forge
 * lobbies alike. No host named (the logs name it, privately).
 */
export const PLACEMENT_REFUSALS = ['none', 'refused', 'unanswered', 'closed', 'door', 'history'] as const;
export type PlacementRefusal = typeof PLACEMENT_REFUSALS[number];

interface Pending {
  /** DAY-5a's review F1: the record's dropped variant positions logged for this placement (one line, not one per record). */
  variantsLogged?: boolean;
  /** SA-7i P3: a forge lobby's record (`placeForge`), else none (a lobby game's, read from the room service). */
  forge?: ForgePlacementRecord;
  /** SA-7i P3: each host's refusal's reason, in order (a forge lobby's base refused on every host is `{ refused: 'base' }`). */
  reasons: string[];
  /** LATER 252: the last host asked's answer that was no placement (`PlacementRefusal`), null while none -- `none` at the give-up. */
  lastWhy: PlacementRefusal | null;
  stem: string;
  started: number;
  queue: string[];
  hostId: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  done: (placed: PlacedGame | null) => void;
  promise: Promise<PlacedGame | null>;
}

export interface PlacementOptions {
  directory: Directory;
  lobby: RoomService;
  /** Central's release (SA.R8): a host at another is not placeable. */
  release: string;
  /** The expected `RUN/` digests (SA.R16). */
  expected: Readonly<Record<string, string>>;
  now: () => number;
  log: (line: Record<string, unknown>) => void;
  /** The loopback doors accepted (SA.R22 (3)): tests and devmode only. */
  devDoors?: boolean;
  /**
   * Central's round defaults for a 0 in GameStats bytes 1 and 2, for every game when given (a test's: no production
   * caller passes it); by default the original's `ORIGINAL_ZERO_VALVE_ROUNDS` (LATER 660), whatever the rules.
   */
  roundDefaults?: { rounds: number; roundSeconds: number };
  /** The stored records, for `loadoutChanged`'s both sides. */
  loadout?: GameTokenSources['loadout'];
  /** SA-7a (the seat's ruling 6): the facts' stamp, shared with the game tokens' (`FactsClock`); one of its own unless given. */
  factsSeq?: () => number;
  /**
   * SA-8b (SA.R23 (2)-(3)): the durable placement history and ever-held set (`ServiceStore`'s split rows), read by the
   * results intake (`hostResults.ts`). Absent: none kept (and every placed game's result refused there as not placed).
   */
  history?: PlacementHistory;
  /** SA-21: an account's name (the store's), for the seats a host's hello reports of a game made again at the open. */
  nameOf?: (accountId: number) => string | null;
  /** Whether an account is banned, asked for each seat a host's hello confirms. */
  banned: (accountId: number) => boolean;
  /** Whether the edition keeps an account out of the seat, asked for each seat a host's hello confirms. */
  unseated: (accountId: number, game: number, placedAt: number) => boolean;
  /**
   * SA-38 (the release review's H4): an account's told pair as central holds it now (`seatToldOf`, the bridge's `toldOf`),
   * for the told pairs a welcome sends again (`resync`). Absent: none sent again.
   */
  toldOf?: (accountId: number) => { rating: number; medal: number };
  /** SA-38: an account's ignore list now (the store's), for the lists a welcome sends again. Absent: none sent again. */
  ignored?: (accountId: number) => readonly number[];
  /** LATER 1682: whether an account's chat is refused now (`edition.ts`, `talkRefused`), for an admission and a welcome. */
  muted: (accountId: number) => boolean;
  /** PSYNC-2: the members the edition adds to an admission (`edition.ts`), asked once for each. */
  marks: Pick<HostMarks, 'admitted'>;
  /**
   * LATER 1921 (CENTRAL-DRAIN-ENDS-GAMES; an adaptation of our match service, no original): whether central's own SIGTERM
   * drain is under way (`main.ts`: the match server's `draining`, true from the drain's start to the exit). While it is,
   * the sweep ends no placed game for its host gone (a revoke apart): see `sweep`. Absent: never draining.
   */
  draining?: () => boolean;
  /** LATER 3521: the announced deploy's state (`deployAnnounce.ts`), or null. Absent: none is ever announced. */
  deploy?: () => DeployState | null;
}

/** SA-8b: what the placement writes of a placed game's history (`ServiceStore`); SA-21: and reads at its open. */
export type PlacementHistory = Pick<ServiceStore, 'notePlacement' | 'noteHeld' | 'endPlacement' | 'openPlacements' | 'pruneSplitGames'>
  & Partial<Pick<ServiceStore, 'noteGameDescriptor'>>                    // SA-21: the lobby game's descriptor
  & Partial<Pick<ServiceStore, 'noteBotMatch'>>;                         // BOTS-LAND: a bot match's serial

export class Placement implements LinkGames {
  private readonly placedOn = new Map<number, PlacedGame>();
  private readonly pending = new Map<number, Pending>();
  /**
   * SA-6d/6e: each host's ignored reports -- the game ids it reported that are not placed on it (at most
   * `IGNORED_REPORTS_PER_HOST_MAX`), when its warn line was last written and how many were held back since.
   */
  private readonly ignored = new Map<string, { ids: Set<number>; loggedAt: number | null; suppressed: number }>();
  /**
   * LATER 216: each host's games just ended there, in the order they ended -- when, and whether its report was logged --
   * at most `JUST_ENDED_PER_HOST_MAX`, each for `JUST_ENDED_REPORT_MS_ADAPTATION`; forgotten at the host's drop.
   */
  private readonly justEnded = new Map<string, Map<number, { at: number; logged: boolean }>>();
  private readonly o: PlacementOptions;
  /** SA-7a: the facts' stamp. */
  private readonly factsSeq: () => number;
  /** SA-7a: each placed game's host as its match server last handed it on -- the mirror's own event is no news to it. */
  private readonly handedOver = new Map<number, number>();
  /** P3's review F5: when the sweep last pruned the split rows (the open's prune counts). */
  private prunedAt: number;
  /** SA-7e: whether a game no host takes is made in this process (the local host); `localHostOff` clears it. */
  private localHost = true;
  /** SA-21: each game made again at the open and awaiting its host's hello, with its ever-held set (a seat's join type) and when it was placed. */
  private readonly restored = new Map<number, { held: Record<string, HeldAs>; placedAt: number }>();
  /** SA-44: each host whose link this process saw lost, and when (`forgetHost`), until its next welcome (`welcomed`). */
  private readonly lostAt = new Map<string, number>();
  /**
   * SA-37 (its review's F1): each placed game's ever-held set as this process knows it written -- the placement's seats
   * (`begin`), each `noteHeld` written, the set a game made again at the open kept (`rebuild`) -- each account at its level
   * (0 a player, 1 a watcher; a player once a player). A failed `noteHeld` fails closed only for a level not known here.
   */
  private readonly heldKnown = new Map<number, Map<number, HeldAs>>();
  /**
   * SA-37 (its review's F2/F3): each placed game's end whose write failed, with its own time, reason and loss -- owed, and
   * written again at each one-second sweep (`payEnds`; SA-42, the re-review's L1) until it is, and once more at central's
   * stop (`close`, L2); a later end of the game meanwhile adds none (the first end only, as the store keeps it).
   */
  private readonly endsOwed = new Map<number, { at: number; reason: PlacementEnd; lostAt?: number; detail?: PlacementEndDetail }>();
  /** SA-42's batch review (medium): a run of refused sweep payments is under way (logged at its first refusal). */
  private endsRefusing = false;
  /**
   * SA-38 WELCOME-RESYNC (the release review's H4): each placed game's host decision of central's own (`hostChanged`) not
   * yet seen in its host's report -- `host` -- with the host it replaced as the match last reported it (`from`; null: no
   * report yet) -- sent again at a welcome only while the hello still shows `from` (the push lost); taken once a report
   * shows `host`. Its review's F1: a report showing anyone else, or its host's own hand-over (`hostHandOver`), is the match
   * server's own decision (SA.R13), which stands -- the owed push dropped, never sent over it.
   */
  private readonly hostOwed = new Map<number, { host: number; from: number | null }>();
  /** LATER 1682: the hosts whose last hello said `modMutes: true` -- the ones told `muteChanged`. */
  private readonly modMuteHosts = new Set<string>();
  /** DRAIN-ENDS-ROTATION (LATER 2550): the hosts whose last hello said `updatePushes: true` -- the ones told `updatePending`. */
  private readonly updatePushHosts = new Set<string>();
  /** DRAIN-ENDS-ROTATION (LATER 2550): the hosts told their hand drain (`updatePending` true for each game), until told it ended. */
  private readonly handDrained = new Set<string>();
  /** LATER 3521: the hosts welcomed since central's own start: what the last run told their games is not known before. */
  private readonly drainTold = new Set<string>();
  /**
   * BOTS-LAND (H315's defence in depth): each placed game's bot-match serials written to its split row (`noteBots`), so a
   * report every `HOST_REPORT_MS` writes nothing again; and the serials of a classic game's claimed CPUs already flagged.
   * Both let go once the game is no longer placed (`onReport`).
   */
  private readonly botMatches = new Map<number, Set<number>>();
  private readonly botsFlagged = new Map<number, Set<number>>();
  /** HS-033: by game, the watchers its host was last told `watchOnly` (`watchOnlyField`). */
  private readonly watchOnly = new Map<number, Set<number>>();
  /** SA-38: each placed game's last round's tell (`seatsTold`) as it was sent, its stamps kept -- sent again at each welcome. */
  private readonly lastTold = new Map<number, Record<string, unknown>>();
  /**
   * LATER 224 SEAT-RECONCILE: each placed lobby game's watch of its members against its host's reported seats -- when its
   * host first reported it (null: not yet), each member's join not yet seen seated (a seat taken before the placement at
   * the placement's time), and the members seen seated once (never judged again). `onReport` reads it.
   */
  private readonly unseen = new Map<number, { reportedAt: number | null; joined: Map<number, number>; seen: Set<number> }>();
  /** GHOST-LOBBY: the placed games that have had a member, and since when each has had none and no reported seat. */
  private readonly membered = new Set<number>();
  private readonly emptySince = new Map<number, number>();
  /** LATER 252: the placements central gave up on, by why (`PLACEMENT_REFUSALS`), from this process's start. */
  private readonly refused = new Map<PlacementRefusal, number>();

  constructor(options: PlacementOptions) {
    this.o = options;
    const clock = options.factsSeq ? null : new FactsClock(options.now);
    this.factsSeq = options.factsSeq ?? (() => clock!.next());
    this.prunedAt = options.now();
    // SA-21 (P2, replacing SA-8b's close at the open): central's open -- every placement left open by the last run made
    // again from its descriptor, unlisted until its host's hello confirms it (`welcomed`); then the rows of games ended
    // before the window forgotten
    this.history((h) => {
      const now = options.now();
      this.rebuild(h, now);
      h.pruneSplitGames(now - RESULTS_ACCEPT_MS, now - RESULTS_RESEND_KEEP_MS_ADAPTATION);   // SA-8c: a held game kept
    });
  }

  /**
   * SA-21 P2 (SA.R21 (c) as amended): the open's rebuild. Each open placement with its descriptor, door and map is made
   * again in the room service (`RoomService.restoreGame`: unlisted, no seat, not joinable), recorded as placed on its host,
   * and the host counted gone so its hello has `RESTART_GRACE_MS_ADAPTATION` from central's listening (`seedHost`); one
   * the store cannot make again -- no descriptor (an older build's placement), no door, or a game of that id here
   * already -- ends as a normal close at the open, as before SA-21 (its late results count inside RESULTS_ACCEPT_MS).
   * SA-54 ROOMS-LISTED: so does one whose briefing room the setting no longer lists (`CENTRAL_BRIEFING_ROOMS` narrowed
   * across the restart; `RoomService.listsRoom`), logged with its own reason -- its host told gameEnded, its round lost.
   * SA-37 (its review's F4): each row on its own -- a close not written is owed (`ended`), and each host seeded as its
   * first game is made (the first seed stands), so a busy store partway loses that row's close only, never the others'
   * grace.
   */
  private rebuild(h: PlacementHistory, now: number): void {
    const made: number[] = [];
    const ended: number[] = [];
    const unlisted: number[] = [];                                         // SA-54: their room no longer listed
    for (const o of h.openPlacements()) {
      const { door, stem } = o.placement;
      const roomGone = o.descriptor !== null && !this.o.lobby.listsRoom(o.descriptor.record.room);
      if (roomGone || !o.descriptor || door === undefined || stem === undefined || !this.o.lobby.restoreGame(o.descriptor)) {
        this.ended(o.game, 'normal');                                    // SA-37: its own write, owed when it fails
        (roomGone ? unlisted : ended).push(o.game);
        continue;
      }
      this.placedOn.set(o.game, { hostId: o.placement.hostId, door, stem });
      this.restored.set(o.game, { held: o.held, placedAt: o.placement.placedAt });
      for (const [account, as] of Object.entries(o.held)) this.knowHeld(o.game, Number(account), as);   // SA-37 (F1)
      this.seedHost(o.placement.hostId, now);
      made.push(o.game);
    }
    if (made.length > 0) this.o.log({ level: 'info', msg: 'placed games of the last run made again at the open, awaiting their hosts\' hellos', games: made, graceMs: RESTART_GRACE_MS_ADAPTATION });
    if (ended.length > 0) this.o.log({ level: 'info', msg: 'placed games of the last run not made again (no descriptor): closed at the open (a normal close)', games: ended });
    if (unlisted.length > 0) this.o.log({ level: 'info', msg: 'placed games of the last run not made again (their room is no longer listed: CENTRAL_BRIEFING_ROOMS): closed at the open (a normal close)', games: unlisted });
  }

  /**
   * LATER 3458: a host of a game made again counted gone so that its whole wait is `RESTART_GRACE_MS_ADAPTATION` from
   * central's listening; until `listening` says so, from the latest it may come (`RESTART_LISTEN_MAX_MS_ADAPTATION`).
   */
  private seedHost(hostId: string, now: number): void {
    const from = this.listens ? now : now + RESTART_LISTEN_MAX_MS_ADAPTATION;
    this.o.directory.seedGone(hostId, from + RESTART_GRACE_MS_ADAPTATION - HOST_GONE_GRACE_MS);
  }
  private listens = false;

  /** LATER 3458: central's listener is open (`central.ts`, after `server.start()`): the hosts can say hello, their grace runs from now. */
  listening(): void {
    if (this.listens) return;
    this.listens = true;
    const hosts = this.o.directory.listening(this.o.now() + RESTART_GRACE_MS_ADAPTATION - HOST_GONE_GRACE_MS);
    if (hosts > 0) this.o.log({ level: 'info', msg: 'central listens: the hosts\' grace runs from now, for the games made again at the open', hosts, graceMs: RESTART_GRACE_MS_ADAPTATION });
  }

  /** SA-21: whether a placed game made again at central's open still awaits its host's hello (a re-token answers "not yet"). */
  awaitingHello(game: number): boolean {
    return this.restored.has(game) && this.placedOn.has(game);
  }

  /**
   * SA-8b: a write to the placement history, its failure logged. SA-37 (the release review's H3): answers whether it was
   * written -- false when it threw, or answered `false` (a descriptor not kept) -- so a write whose missing row would later
   * refuse an honest result fails closed at its caller: the placement's begin (`begin`) and the ever-held set (`held`:
   * only for a level not known written, its review's F1). The others go on, logged: the end is owed and written again
   * (`ended`, `payEnds`: a row left open would keep its descriptor for a later restart to make again and end as its host
   * gone or restarted, and would loosen a host-gone or host-restarted game's intake -- its review's F2/F3), the prune (rows kept
   * longer), and the open's read (`openPlacements` unread: nothing made again, each game its host's hello reports ended
   * there as one central does not run; the rows stay for the next open). With no history kept at all (a test's
   * services), true: nothing is refused for it here.
   */
  private history(write: (h: PlacementHistory) => unknown): boolean {
    if (!this.o.history) return true;
    try {
      if (write(this.o.history) !== false) return true;
      this.o.log({ level: 'error', msg: 'placement history not written', error: 'not kept' });
    } catch (e) { this.o.log({ level: 'error', msg: 'placement history not written', error: String(e) }); }
    return false;
  }

  /**
   * SA-8b: a placed game's end in its history -- the first end only (a host gone's before the lobby's echo). SA-44: a host
   * restarted's with `lostAt`, when its host's link was lost or it first came back after central's own restart. (Its answer, false for an end already written, is no failure.)
   * SA-37 (its review's F2/F3): an end not written is owed, at its own time, and written again at the next sweep
   * (`payEnds`); one already owed for the game takes no later end (the lobby's echo of a host-gone end, say).
   */
  private ended(game: number, reason: PlacementEnd, lostAt?: number, detail?: PlacementEndDetail): void {
    this.heldKnown.delete(game);
    if (this.endsOwed.has(game)) return;
    const at = this.o.now();
    if (!this.history((h) => { h.endPlacement(game, at, reason, lostAt, detail); })) {
      this.endsOwed.set(game, { at, reason, ...(lostAt !== undefined ? { lostAt } : {}), ...(detail !== undefined ? { detail } : {}) });
    }
  }

  /**
   * LATER 537 (product track, an adaptation: our record; nothing the game does changes): a host's close as the placement's
   * end -- `normal`, and for a process its host says crashed or failed, its kind and exit's detail beside it (`endDetail`;
   * code and signal null when the host sent none). LATER 550: that end is `host: crashed` / `host: failed` -- 537's review
   * F2's one-release soak (`normal` with the detail, for a central before 537) done once 537 is on main (v0.3.11); read
   * as a normal close by every reader (`hostResults.ts` reads only `host gone` and `host restarted` apart).
   */
  private hostClosed(game: number, reason: string, detail?: GameCloseDetail): void {
    if (reason === 'crashed' || reason === 'failed') this.ended(game, reason === 'crashed' ? 'host: crashed' : 'host: failed', undefined, { ...(detail ?? { code: null, signal: null }), kind: reason });
    else this.ended(game, 'normal');
  }

  /** SA-37 (its review's F2/F3): the ends owed written again, each at its own time; one failing again stays owed. */
  private payEnds(): void {
    for (const [game, e] of [...this.endsOwed]) {
      if (this.history((h) => { h.endPlacement(game, e.at, e.reason, e.lostAt, e.detail); })) this.endsOwed.delete(game);
    }
  }

  /**
   * SA-42's batch review (medium): the sweep's payment of the owed ends -- stopped at the first refusal (the store still
   * refuses: each try may wait `CHANGE_BUSY_MS`, so trying every owed end would hold the loop a second at a time) and
   * logged once a run of refusals, as `flushSessions` and the host's outbox log theirs; a write that goes ends the run.
   * `close` still tries every end (`payEnds`).
   */
  private payEndsAtSweep(): void {
    const history = this.o.history;
    if (!history) { this.endsOwed.clear(); return; }
    for (const [game, e] of [...this.endsOwed]) {
      try {
        history.endPlacement(game, e.at, e.reason, e.lostAt, e.detail);
      } catch (err) {
        if (!this.endsRefusing) {
          this.endsRefusing = true;
          this.o.log({ level: 'error', msg: 'placement ends owed not written: the store refuses', owed: this.endsOwed.size, error: String(err), detail: 'tried again each sweep, logged once until a write goes' });
        }
        return;
      }
      this.endsOwed.delete(game);
      this.endsRefusing = false;
    }
  }

  /**
   * SA-37's re-review L2 (SA-42): central's stop (`main.ts`'s flush): the ends owed tried once more. They live in memory
   * only, so one still not written is lost with the process -- a restart makes its row's game again and ends it by what
   * its host says at its hello (an honest late result refused, or SA-33's bound loosened by the downtime); logged with how many.
   */
  close(): void {
    if (this.endsOwed.size === 0) return;
    this.payEnds();
    if (this.endsOwed.size > 0) this.o.log({ level: 'error', msg: 'placement ends not written at the stop', owed: this.endsOwed.size, games: [...this.endsOwed.keys()] });
  }

  /** SA-37 (its review's F1): `account` known written in `game`'s ever-held set at `as` (a player once a player). */
  private knowHeld(game: number, account: number, as: HeldAs): void {
    let known = this.heldKnown.get(game);
    if (!known) this.heldKnown.set(game, (known = new Map()));
    known.set(account, known.get(account) === 0 || as === 0 ? 0 : 1);
  }

  /**
   * SA-8b: `account` held in `game` at `join` -- its `noteHeld`. SA-37 (the release review's H3; its review's F1): whether
   * the ever-held set has it: written now, or, the write failed (logged), already known written at that level -- a seat
   * re-asserted at a host's reconnect, a member re-joining -- so a busy store refuses only a seat whose row is missing at
   * the level it needs (a newcomer, a watcher become a player).
   */
  private held(game: number, account: number, join: HeldAs): boolean {
    if (this.history((h) => h.noteHeld(game, account, join))) {
      this.knowHeld(game, account, join);
      return true;
    }
    const known = this.heldKnown.get(game)?.get(account);
    return known === 0 || (known === 1 && join === 1);
  }

  /** Where a placed game runs, or null for a local game (or one still placing). */
  where(game: number): PlacedGame | null {
    const p = this.placedOn.get(game);
    return p ? { ...p } : null;
  }

  isPlaced(game: number): boolean { return this.placedOn.has(game); }

  /**
   * LATER 455 (`roomPingDoor`'s `devDoor`; dev doors only): a host's loopback door origin as its latest placed game's door
   * names it (`ws://127.0.0.1:<port>/g/<id>` -> `http://127.0.0.1:<port>`), or null -- a dev host's port is known to central
   * only from its `placed` answers.
   */
  devDoorOf(hostId: string): string | null {
    let door: string | null = null;
    for (const p of this.placedOn.values()) if (p.hostId === hostId) door = p.door;
    return door === null ? null : devDoorOrigin(door);
  }

  /**
   * SA-14 P1 (SA.R8: "an older host finishes its games and drops off the room's placement until it updates"): whether a
   * placed game's host is placeable now -- live, at central's release, with every expected digest equal. A game on a host
   * that is not takes no newcomer (the bridge's join answers `WorldIsFull`); its seated players reconnect, so it
   * finishes. A local game, or one not placed: true (nothing of a host to wait for).
   */
  hostCurrent(game: number): boolean {
    const p = this.placedOn.get(game);
    return !p || this.o.directory.isPlaceable(p.hostId, this.o.now());
  }

  /**
   * SA-7e CENTRAL-NO-LOCAL-HOST (SA.R2: central holds no disc): the local host switched off, once, at central's start
   * (`main.ts`, `SPLIT_LOCAL_HOST=0`), before any report. From then a game no validated host takes -- none placeable, or
   * every host refused or silent within the budget -- is refused, never made here: the game ends on the list
   * (`RoomService.endGame`, its seats freed), and the report's answer is the one a game ended meanwhile answers today
   * (`bridge.ts` `afterPlacement`: `{ status: Fail }`), which the page takes as a report not accepted.
   */
  localHostOff(): void { this.localHost = false; }

  /** The seasonal map's files are not beside this process (`localEvent.ts`): the local host takes every game but one of it. */
  localEventOff(): void { this.localEvent = false; }
  private localEvent = true;

  /** Whether a game no host takes is made in this process: the local host on, and no seasonal map it has no files for in its play list. */
  private localTakes(game: number, stem: string): boolean {
    if (this.deployHolds()) return false;                                // LATER 3521
    if (!this.localHost || this.localEvent) return this.localHost;
    const record = this.record(game, stem);
    const maps = record?.playlist ?? [stem];
    return !record?.variants?.some((i) => maps[i]?.toUpperCase() === CROSSROADS_XMAS.stem);
  }

  /** The stem of a game being placed (the report's map check), or null. */
  placingStem(game: number): string | null { return this.pending.get(game)?.stem ?? null; }

  /**
   * SA-22's review F1: the games central has placed on `hostId` or is placing there now (asked, unanswered) -- counted
   * against central's maximum for it beside those it reports (`Directory.eligible`, `freeNow`).
   */
  private readonly gamesOn = (hostId: string): number[] => {
    const out: number[] = [];
    for (const [game, p] of this.placedOn) if (p.hostId === hostId) out.push(game);
    for (const [game, p] of this.pending) if (p.hostId === hostId) out.push(game);
    return out;
  };

  /** M1 (the re-check's 2): how many games central has placed on `hostId` or is placing there -- the link's budget reads it. */
  placedCount(hostId: string): number { return this.gamesOn(hostId).length; }

  /**
   * FF-3 (FF.R6; an adaptation): the hosts a game on `stem` in `region` would be asked now, in order -- `Directory.eligible`
   * narrowed by `only` (`hostId`, `regionOnly`; REGION-ONLY: `place` sets `regionOnly` for every game of a region, so
   * SA-6's "then any" is left only to a caller that asks without it -- the operator's refusal, asked with no region; the
   * FF seeder asks as `place` narrows, `regionOnly` for its look before an unpinned lobby, its pin and its fallback,
   * `ffLobby.ts` `placeOnly`, `pinEligible`), at central's own release alone for an FF lobby
   * (`ffLobby`) -- and (LATER 531) for an FF lobby only on a host whose reported `navMaps` names the stem, or that
   * reports none -- and (LATER 545) for any other game that may ask for CPUs (`only.cpus`) ordered, never narrowed: region first, then within each region
   * tier the hosts that hold the graph, then those that report no `navMaps`, then those still building
   * (`EligibleOnly.preferNav`) -- `only.first`
   * moved to the front when it is among them. `place`'s queue; the FF seeder's question "is the pin eligible?" before it
   * makes a game.
   */
  eligibleHosts(stem: string, region: string, respawn: boolean, ffLobby: boolean, only: PlaceOnly = {}): string[] {
    // CMV-0 (LATER 963): a stem off the disc's list (`isDiscArchiveStem`), or a play list naming one, is never placeable --
    // whatever a host reports of it, there is nothing to compare its archive with
    if (!isDiscArchiveStem(stem) || (only.maps ?? []).some((m) => !isDiscArchiveStem(m))) return [];
    if (this.deployHolds()) return [];                                   // LATER 3521
    const narrow: EligibleOnly = {
      ...(only.hostId !== undefined ? { hostId: only.hostId } : {}),
      ...(only.regionOnly ? { regionOnly: true } : {}),
      // LATER 531: an FF lobby (its CPUs) only on a host that holds the map's bot graph, when it reports one (`EligibleOnly.needsNav`)
      ...(ffLobby ? { currentRelease: true, needsNav: true } : {}),
      // LATER 545: any other game that may ask for CPUs (`mayAskCpus`): region first, then the graph's holders, never a filter
      ...(only.cpus && !ffLobby ? { preferNav: true } : {}),
      // OPL: an operator's lobby at central's own release alone (an older host's pipe refuses its record's flag)
      ...(only.currentRelease && !ffLobby ? { currentRelease: true } : {}),
    };
    let queue = this.o.directory.eligible(stem, region, this.o.now(), this.o.release, this.o.expected, this.gamesOn, respawn, narrow).map((h) => h.hostId);
    // ROT-247: an FF lobby's play list -- every other map of it asked under the same narrowing; the stem's order kept
    if (ffLobby && only.maps) {
      for (const m of new Set(only.maps.map((x) => x.toUpperCase()))) {
        if (m === stem.toUpperCase()) continue;
        const also = new Set(this.o.directory.eligible(m, region, this.o.now(), this.o.release, this.o.expected, this.gamesOn, respawn, narrow).map((h) => h.hostId));
        queue = queue.filter((h) => also.has(h));
      }
    }
    const first = only.first;
    return first !== undefined && queue.includes(first) ? [first, ...queue.filter((h) => h !== first)] : queue;
  }

  /**
   * FF-7 (FF.R10; an adaptation): whether a host has an update pending -- it is known and its reported release (`HostState.version`,
   * `Directory.hostViews`' `live.version`) is not central's own (`release`), the comparison FF-3's `eligibleHosts` makes. A host
   * with no live link reports none: not lagging (a lost host is `hostGone`'s).
   */
  hostLags(hostId: string): boolean {
    const v = this.o.directory.hostViews(this.o.now()).find((h) => h.hostId === hostId)?.live;
    return v != null && v.version !== this.o.release;
  }

  /** LATER 3521: whether an announced deploy keeps every new game from being placed: until central runs a newer release. */
  private deployHolds(): boolean { return this.o.deploy?.()?.switched === false; }

  /**
   * LATER 3521: whether a lobby central keeps on `hostId` ends while no match is on: its host's update (FF-7), or an
   * announced deploy's time (before it the lobby stays as a player's does; its host closes it at its match's end). Of a
   * host heard within two report intervals alone (`deployCloses`): a game made again at central's open says nothing of
   * its match until its host's hello.
   */
  lobbyCloses(hostId: string): boolean {
    return (this.deployHolds() && this.o.deploy?.()?.due === true && this.o.directory.heardWithin(hostId, this.o.now(), 2 * HOST_REPORT_MS)) || this.hostLags(hostId);
  }

  /** LATER 3521: the forge lobbies seen in a match while a deploy is announced: each ends when it is back from it. */
  private readonly deployForge = new Set<number>();

  /**
   * LATER 3521: from an announced deploy's time, each placed lobby whose host reports no match under way is ended (off
   * the list, its host told). A forge lobby takes no `updatePending`, so one seen in a match under the announcement is
   * ended here once it is back from it, before that time too. Once central has switched release, only those of a host
   * still on another and given no new game (one whose update failed takes games again after its update drain's limit or
   * the operator's clear, and its lobbies stay). A match under way plays on: its host closes it at its end. The host's
   * own report decides, so a game made again after central's restart is not judged before its host has said how it
   * stands, nor one of a host not heard for two report intervals: its link may be dying, a match begun since then unsaid.
   */
  private deployCloses(now: number): void {
    const deploy = this.o.deploy?.();
    if (!deploy) { this.deployForge.clear(); return; }
    for (const [game, placed] of [...this.placedOn]) {
      const host = placed.hostId, d = this.o.directory, forge = this.forgeGames.has(game);
      if (!forge && !deploy.due) continue;
      if (!d.heardWithin(host, now, 2 * HOST_REPORT_MS) || (deploy.switched && (!this.hostLags(host) || (d.isPlaceable(host, now) && !d.isUpdateDraining(host, now))))) continue;
      const reported = d.reportedGame(game);
      if (!reported) continue;
      if (reported.launched) { if (forge) this.deployForge.add(game); continue; }
      if (!deploy.due && !this.deployForge.has(game)) continue;
      this.deployForge.delete(game);
      this.o.log({ level: 'info', msg: 'a lobby with no match on ended for the announced deploy', game, hostId: host, forge });
      if (forge) {
        this.placedOn.delete(game);
        this.tellEnded(host, game);
      }
      this.endOnList(game);
    }
  }

  /** FF-3 (FF.R6): a host named by NAME or hostId, resolved through the directory as the `host` CLI resolves its targets; null for none or a revoked one. */
  hostIdOf(target: string): string | null {
    const r = this.o.directory.find(target);
    return r && r.revoked === undefined ? r.hostId : null;
  }

  /**
   * OPL (`docs/plans/2026-11-07-operator-lobby.md`; product track, an operator tool): why the host `hostId` cannot take an
   * operator's lobby on `stem` now, in the operator's words (`OP_HOST_REFUSAL_WORDS_ADAPTATION`, the host's name first),
   * or null when it can -- the question `place` asks of it, `eligibleHosts` narrowed to that host at central's release,
   * with the reason read from the host view (`Directory.hostViews`) and, for a placeable host, its hello's served stems and
   * its respawn. No other host is looked at: the operator's lobby goes to his host or nowhere.
   */
  opHostRefusal(hostId: string | null, named: string, stem: string, respawn: boolean): string | null {
    const words = OP_HOST_REFUSAL_WORDS_ADAPTATION;
    // CMV-0's review, S1 (LATER 963): a map that is not one of the disc's archives is said first and as that, whatever the
    // host -- never "cannot take it now", never "its disc holds no ..." of a host that holds a file of that name. The name
    // is given upper case when it is of a stem's shape, never echoed otherwise.
    if (!isDiscArchiveStem(stem)) return `${/^[A-Z0-9_]{1,16}$/i.test(stem) ? stem.toUpperCase() : 'the map'} is not one of the disc's archives: an operator's lobby plays the disc's own maps`;
    if (hostId === null) return `no host ${named}: ${named} ${words.unknown}`;
    const now = this.o.now();
    const view = this.o.directory.hostViews(now, this.gamesOn).find((h) => h.hostId === hostId);
    const name = view?.name ?? named;
    if (!view) return `${name} ${words.unknown}`;
    if (this.eligibleHosts(stem, '', respawn, false, { hostId, currentRelease: true }).length > 0) return null;
    if (view.state !== 'placeable') return `${name} ${words[view.state]}`;
    const state = this.o.directory.placeableHosts(now).find((h) => h.hostId === hostId)?.state;
    if (state && !state.stems.some((x) => x.toUpperCase() === stem.toUpperCase())) {
      return `${name} does not serve ${stem.toUpperCase()} (its disc's RUN/ holds no ${stem.toUpperCase()}.ZDB)`;
    }
    if (state && respawn && state.respawn !== true) return `${name} does not play respawn (an older release)`;
    return `${name} cannot take it now`;
  }

  /**
   * OPL: `place`, answered with the hosts' refusals' reasons beside the host it was placed on (as `placeForge` answers
   * them) -- the operator's refusal names his host's own word ('map not served', 'full', 'unanswered'). Null as `place`.
   */
  placeExplained(game: number, stem: string, only: PlaceOnly = {}): Promise<{ placed: PlacedGame | null; reasons: string[] }> | null {
    const promise = this.place(game, stem, only);
    if (!promise) return null;
    const p = this.pending.get(game);
    return promise.then((placed) => ({ placed, reasons: p ? [...p.reasons] : [] }));
  }

  /** A placement under way, to await (a second report meanwhile answers with it), or null. */
  placing(game: number): Promise<PlacedGame | null> | null { return this.pending.get(game)?.promise ?? null; }

  /**
   * Places a game on `stem`: null at once when no host is placeable (the local host: the caller makes the room as
   * today; SA-7e: with the local host off, a promise of null with the game ended -- `refuse`); else a promise of the host it runs on, or null when every host refused or was silent within the budget
   * (the caller then makes it locally), or the game ended meanwhile (the caller reads the lobby). SA-17 (SA.R4): the
   * hosts of the game's briefing room's region (`RoomService.regionOf`), each by free capacity, then by name
   * (`Directory.eligible`). REGION-ONLY (OT.R147, `REGION_ONLY_PLACEMENT_ADAPTATION`): those hosts ALONE -- SA-6's "then
   * any" is gone for a game of a region (`PlaceOnly.regionOnly` set), so a game no host of its region takes is refused
   * (no local host) or made here (the local host), never placed in another region; a game of no region ('') any host.
   *
   * FF-3 (FF.R6; an adaptation): `only` narrows the hosts (`PlaceOnly`; absent, as before), and an FF lobby
   * (`RoomService.isFfLobby`) is placed only on a host at central's own release -- never one in SA-49's grace.
   *
   * LATER 545 (an adaptation): a game that is no FF lobby and may ask for CPUs (`mayAskCpus`: its stem, RulesSet and
   * GenericField3) asks, within each region tier, the hosts that hold the map's bot graph first (`PlaceOnly.cpus`) -- a
   * building host still takes it (its room with no CPUs, as before LATER 545), never a refusal for the graph alone.
   */
  place(game: number, stem: string, only: PlaceOnly = {}): Promise<PlacedGame | null> | null {
    const already = this.pending.get(game);
    if (already) return already.promise;
    const now = this.o.now();
    const record = this.o.lobby.game(game);
    const respawn = ((record?.rulesSet ?? 0) & RULES_SET.AllowRespawn) !== 0;   // OT.R71: only on a host that plays it
    const ffLobby = this.o.lobby.isFfLobby(game);
    const opLobby = this.o.lobby.isOpLobby(game);                        // OPL: no CPUs; central's release alone
    const cpus = !ffLobby && !opLobby && record ? mayAskCpus(stem, record.rulesSet, record.genericField3) : false;   // LATER 545
    // ROT-247: an FF lobby asks for every map of its play list (its GameStats', as `record` hands it to the host)
    const maps = ffLobby && record ? explicitPlaylist(gameStatsD(record.gameStats), stem) : undefined;
    // DAY-5b (DAY.R6): a variant game, as an operator's lobby, only on a host at central's release (an older pipe drops `variants`);
    // DAY-5a's review F1: a variant game is one whose record keeps a position (`record` below, the same helper)
    const variant = record ? (this.o.lobby.variantPositions(game, explicitPlaylist(gameStatsD(record.gameStats), stem))?.kept.length ?? 0) > 0 : false;
    // ROOM-BANS: a game with bans, as a variant one, only at central's release (an older pipe drops `bans`: nothing banned)
    const banned = record?.bans !== undefined;
    // OT.R282: a respawn game with a map that ruling opened, as a variant one, only at central's release (an older host says it
    // plays respawn and would run that map's classic round)
    const opened = respawn && record !== null && openedRespawnGame([stem, ...explicitPlaylist(gameStatsD(record.gameStats), stem)]);
    const region = this.o.lobby.regionOf(game);                          // SA-17: the game's briefing room's ('' none)
    // REGION-ONLY (OT.R147, REGION_ONLY_PLACEMENT_ADAPTATION): a game of a region is placed on that region's hosts alone
    const regionOnly = region !== '';
    const narrowed: PlaceOnly = {
      ...only, ...(regionOnly ? { regionOnly: true } : {}), ...(cpus ? { cpus } : {}), ...(maps ? { maps } : {}), ...(opLobby || variant || banned || opened ? { currentRelease: true } : {}),
    };
    const queue = this.eligibleHosts(stem, region, respawn, ffLobby, narrowed);   // SA-17; FF-3; REGION-ONLY
    if (queue.length === 0) {
      this.gaveUp('none');                                               // LATER 252: no host to ask
      if (this.localTakes(game, stem)) return null;
      // RELEASE-DRAIN: the refusal's line counts the hosts held back for their update (the servers updating, not broken)
      const hostsUpdating = this.o.directory.hostViews(now).filter((v) => v.state === 'update').length;
      // REGION-ONLY: the line names the region no host of could take it (a product-track log line, no player-facing text)
      return this.refuse(game, {
        level: 'info', msg: 'no host placed the game and no local host: refused', ...(hostsUpdating > 0 ? { hostsUpdating } : {}),
        ...(regionOnly ? { why: 'no host of the room\'s region', region } : {}),
      });
    }
    let done!: (placed: PlacedGame | null) => void;
    const promise = new Promise<PlacedGame | null>((resolve) => { done = resolve; });
    const p: Pending = { stem, started: now, queue, hostId: null, timer: null, done, promise, reasons: [], lastWhy: null };
    this.pending.set(game, p);
    this.next(game, p);
    return promise;
  }

  /**
   * SA-7i P3 (SA.R14): places a forge lobby, `record` whole, on a host whose disc holds every one of `archives`
   * (`Directory.eligibleArchives`), within the same budget and waits as a game's: the host it runs on, or null with each
   * host's refusal's reason (none when no host was eligible) -- the registry then answers the base's refusal, its local
   * host, or `'full'` (`forgeLobby.ts`). Nothing of the room service's: the lobby is the forge registry's.
   * CMV-5: the queue is `forgeQueue`'s at this call, from the live state now, with the record's own needs
   * (`record.forge.packs`; absent, a pack-free lobby's queue as before).
   */
  placeForge(record: ForgePlacementRecord, archives: readonly string[]): Promise<{ placed: PlacedGame | null; reasons: string[] }> {
    const game = record.game;
    const now = this.o.now();
    // CMV-0 (LATER 963): an archive off the disc's list is asked of no host (central's create refuses it first,
    // `forgeLobby.ts` `layoutArchiveRefusal`; this holds for any caller) -- the give-up below, no host
    const offList = archives.some((a) => !isDiscArchiveStem(a));
    const queue = this.forgeQueue(archives, record.forge?.packs);       // CMV-5: one method with the create's probe
    if (queue.length === 0) {                                            // SA-7i P5: said, as a lobby game's exhausted queue is
      this.o.log({ level: 'info', msg: 'no host to place the forge lobby on', game, ...(offList ? { why: 'an archive not of the disc\'s' } : {}) });
      this.gaveUp('none');                                               // LATER 252
      return Promise.resolve({ placed: null, reasons: [] });
    }
    let done!: (placed: PlacedGame | null) => void;
    const promise = new Promise<PlacedGame | null>((resolve) => { done = resolve; });
    const p: Pending = { forge: record, reasons: [], lastWhy: null, stem: record.map, started: now, queue, hostId: null, timer: null, done, promise };
    this.pending.set(game, p);
    this.next(game, p);
    return promise.then((placed) => ({ placed, reasons: [...p.reasons] }));
  }

  /**
   * CMV-5: the hosts a forge lobby reading `archives`, needing `packs`, would be asked now, in order -- none for an archive
   * off the disc's list (CMV-0), else `Directory.eligibleArchives` with the needs (non-empty: live modded hosts declaring
   * every one by identity). The create's probe (`ForgeHosts.canPlace`) and `placeForge`'s queue are this one method, so
   * they cannot disagree; it logs, counts and sends nothing.
   */
  forgeQueue(archives: readonly string[], packs?: readonly NonNullable<ForgePlacementRecord['forge']['packs']>[number][]): string[] {
    if (this.deployHolds() || archives.some((a) => !isDiscArchiveStem(a))) return [];   // LATER 3521
    return this.o.directory.eligibleArchives(archives, '', this.o.now(), this.o.release, this.o.expected, this.gamesOn, packs).map((h) => h.hostId);
  }

  /**
   * SA-21b P2 (the owner's word on H260): a forge lobby the last run placed, made again at central's open from its kept
   * row -- recorded as placed on its host, heard of by its registry, and its host counted gone so its hello has
   * SA-21's `RESTART_GRACE_MS_ADAPTATION` from central's listening (`seedHost`; none inside it: the sweep ends it, its registry drops it). False when its host is
   * not a validated one now (unknown, revoked) or the game is placed or placing already.
   */
  restoreForge(game: number, placed: PlacedGame): boolean {
    if (this.placedOn.has(game) || this.pending.has(game)) return false;
    const r = this.o.directory.get(placed.hostId);
    if (!r || r.revoked !== undefined) return false;
    this.placedOn.set(game, { ...placed });
    this.forgeGames.add(game);
    this.seedHost(placed.hostId, this.o.now());
    this.o.log({ level: 'info', msg: 'a placed forge lobby of the last run made again at the open, awaiting its host\'s hello', game, hostId: placed.hostId, graceMs: RESTART_GRACE_MS_ADAPTATION });
    return true;
  }

  /** SA-7i P5: the forge lobbies placed (their games), and who hears of them. */
  private readonly forgeGames = new Set<number>();
  private forgeListener: ForgeListener | null = null;

  /** SA-7i P5: the forge registry listens to its placed lobbies (`ForgeHosts.listen`). */
  listenForge(listener: ForgeListener): void { this.forgeListener = listener; }

  /** SA-7i P5: a placed forge lobby's game as its host last reported it (`Directory.reportedGame`), or null. */
  forgeReport(game: number): ReturnType<PlacementOptions['directory']['reportedGame']> {
    return this.forgeGames.has(game) ? this.o.directory.reportedGame(game) : null;
  }

  /** SA-7i P5: central's kick of a placed forge lobby's seat, pushed to its host (`forgeKick`, the account to bar). */
  forgeKick(game: number, seat: number, req: number, account: number | null, own: number[]): boolean {
    const placed = this.forgeGames.has(game) ? this.placedOn.get(game) : undefined;
    return placed ? this.o.directory.send(placed.hostId, { t: 'forgeKick', game, req, seat, account, own }) : false;   // its host judges; its target named
  }

  /** SA-7i P5: the host's LEAVE of a placed forge lobby, pushed to its host (`forgeLeave`; its host's seats come back, `forgeHostLeft`). */
  forgeLeave(game: number): boolean {
    const placed = this.forgeGames.has(game) ? this.placedOn.get(game) : undefined;
    return placed ? this.o.directory.send(placed.hostId, { t: 'forgeLeave', game }) : false;
  }

  /** SA-7i's re-check: central's answer to a placed forge lobby's hand-on `seq`, pushed to its host (`forgeHandOn`; null: none). */
  forgeHandOn(game: number, seq: number, seat: number | null, account: number | null): boolean {
    const placed = this.forgeGames.has(game) ? this.placedOn.get(game) : undefined;
    return placed ? this.o.directory.send(placed.hostId, { t: 'forgeHandOn', game, seq, seat, account }) : false;
  }

  /** SA-7i's row review N2: activity central saw on a placed forge lobby (a password changed), pushed (`forgeActive`). */
  forgeActive(game: number): boolean {
    const placed = this.forgeGames.has(game) ? this.placedOn.get(game) : undefined;
    return placed ? this.o.directory.send(placed.hostId, { t: 'forgeActive', game }) : false;
  }

  /**
   * LATER 1684 F7: a placed forge lobby's seat's chat gate (MODERATION-CORE's `muteChanged`, unchanged), pushed to its host
   * when that host's hello said `modMutes`; false when unsent (not a forge lobby, not placed, or a host that takes none).
   */
  forgeMute(game: number, account: number, muted: boolean): boolean {
    const placed = this.forgeGames.has(game) ? this.placedOn.get(game) : undefined;
    return placed && this.modMuteHosts.has(placed.hostId) ? this.o.directory.send(placed.hostId, { t: 'muteChanged', game, account, muted }) : false;
  }

  /** SA-7i's last re-check: a placed forge lobby's lock, state pushed whole (`forgeLock`). */
  forgeLock(game: number, lock: ForgeLockWire): boolean {
    const placed = this.forgeGames.has(game) ? this.placedOn.get(game) : undefined;
    return placed ? this.o.directory.send(placed.hostId, { t: 'forgeLock', game, ...lock }) : false;
  }

  /** SA-7i's last review F2 (`LinkGames`): a placed forge lobby's kick judged by its own host. */
  forgeKicked(hostId: string, game: number, req: number, answer: 'ok' | 'seat' | 'self', account: number | null): void {
    if (this.forgeGames.has(game) && this.placedOn.get(game)?.hostId === hostId) this.forgeListener?.kicked(game, req, answer, account);
  }

  /** SA-7i's last re-check (`LinkGames`): a placed forge lobby's lock as its own host holds it -- its rev, the accounts seated at it. */
  forgeLocked(hostId: string, game: number, rev: number, seated: number[]): void {
    if (this.forgeGames.has(game) && this.placedOn.get(game)?.hostId === hostId) this.forgeListener?.locked(game, rev, seated);
  }

  /** SA-7i's re-check (`LinkGames`): a placed forge lobby's host gone or leaving on its own host, its seats for central's choice. */
  forgeHostLeft(hostId: string, game: number, left: ForgeHostLeftWire): void {
    if (this.forgeGames.has(game) && this.placedOn.get(game)?.hostId === hostId) this.forgeListener?.hostLeft(game, left);
  }

  /**
   * LATER 302 (product track, an adaptation; `DirectoryOptions.admitsForge`): whether a host's report may hold `account`'s
   * seat in the forge lobby `game` -- a forge lobby placed on that host, and an account its registry admitted there and
   * has not barred (`ForgeListener.admits`). Reads nothing else: a forge lobby is uncounted (FG.R20), so neither the
   * ever-held set nor the results history is asked or written, as `admits` does for a lobby game's seat.
   */
  forgeAdmits(hostId: string, game: number, account: number): boolean {
    return this.forgeGames.has(game) && this.placedOn.get(game)?.hostId === hostId && (this.forgeListener?.admits?.(game, account) ?? false);
  }

  /**
   * A game ended on the list (`RoomService.endGame`); SA-7i P5: a forge lobby's end told to its registry. LATER 302: its
   * seats' holds released at once (`Directory.releaseForge`), before its host's next report.
   */
  private endOnList(game: number): void {
    this.o.lobby.endGame(game);
    if (this.forgeGames.delete(game)) {
      this.o.directory.releaseForge(game);
      this.forgeListener?.closed(game);
    }
  }

  /** SA-7i P3: the host a game is placed on, or being placed on now (`forgeLayout.ts`'s `layoutFor`), or null. */
  hostOf(game: number): string | null {
    return this.placedOn.get(game)?.hostId ?? this.pending.get(game)?.hostId ?? null;
  }

  /**
   * SA-7i P3: a forge lobby ended by its registry (its close, a guest host's pass refused after the placement): its host
   * told `gameEnded`, and a placement still under way settled with none.
   */
  endForge(game: number): void {
    const placed = this.placedOn.get(game);
    if (placed) {
      this.placedOn.delete(game);
      this.forgeGames.delete(game);                                      // SA-7i P5: the registry's own end, nothing told back
      this.o.directory.releaseForge(game);                               // LATER 302: its seats' holds with it
      this.tellEnded(placed.hostId, game);                               // LATER 216: a report crossing the end is no warn
      this.o.log({ level: 'info', msg: 'placed forge lobby ended', game, hostId: placed.hostId });
    }
    const p = this.pending.get(game);
    if (p) {
      if (p.hostId) this.tellEnded(p.hostId, game);
      this.finish(game, p, null);
    }
  }

  // ---- the host's answers (`LinkGames`, from the control link) ----

  placed(hostId: string, game: number, door: string): void {
    this.onPlaced(hostId, game, door);
  }

  placeRefused(hostId: string, game: number, reason: string): void {
    const p = this.pending.get(game);
    if (!p || p.hostId !== hostId) return;
    this.o.log({ level: 'info', msg: 'placement refused', game, hostId, reason });
    p.reasons.push(reason);                                              // SA-7i P3: a forge lobby's base refusal is read from these
    p.lastWhy = 'refused';                                               // LATER 252: its free-text reason never a label
    this.next(game, p);
  }

  /**
   * The review's F2 (the reconcile, from central's state at the host's new hello -- no outbox kept): what a host missed
   * while its link was down -- every message central sends a host in its grace is dropped -- is told once it is welcomed
   * again: `gameEnded` for each game its hello reports that central does not run there (ended meanwhile, or never
   * placed on it), and `seatFreed` (`SEAT_FREED_CLOSE`) for each seat it reports in a game central runs there whose
   * account is no longer seated in it. Its holds of such seats are refused as it holds them again (`admits`).
   */
  welcomed(hostId: string, state: HostState, closed: readonly { game: number; reason: string; detail?: GameCloseDetail }[] = []): void {
    // SA-6d (the re-review's 2): a game placed on this host that its hello does not report is gone (its process ended with
    // a restart, say) and a host never answers on a later link (`host/src/link.ts` `place`), so it ends on the list --
    // gameEnded told, its result not counted -- and a placement this host had not answered goes to the next host now.
    // P3's review F2 (protocol 5): one its hello lists as closed meanwhile (its `gameClosed` dropped with the link) ends as
    // a normal close -- its late results counted inside RESULTS_ACCEPT_MS -- not as its host gone. SA-44: one missing
    // with neither, after a link loss this process saw, ends as its host restarted (`lostAt` that loss);
    // and one missing at the first hello after central's own start, likewise (`lostAt` that hello)
    const lostAt = this.lostAt.get(hostId);
    this.lostAt.delete(hostId);                                         // one welcome per loss
    const reported = new Set(state.games.map((g) => g.game));
    const closedHere = new Map(closed.map((c) => [c.game, c]));
    for (const [id, placed] of [...this.placedOn]) {
      if (placed.hostId !== hostId || reported.has(id)) continue;
      const close = closedHere.get(id);
      if (close !== undefined) {
        const { reason, detail } = close;
        this.o.log({ level: 'info', msg: 'a placed game its host closed while the link was down: a normal close', game: id, hostId, reason, ...(detail ? { detail } : {}) });
        this.hostClosed(id, reason, detail);                             // LATER 537: a crashed or failed one kept as its host's
      } else if (lostAt !== undefined) {
        // SA-44 RESTART-RESULTS (SA-8b's Q2 amended by the seat; SA-18's cut case 2a): its process gone with its
        // supervisor's restart inside the grace -- its host restarted, the rounds ended before the link's loss still
        // counted (its durable outbox resends them after this welcome; `hostResults.ts` `timeRefusal`)
        this.o.log({ level: 'warn', msg: 'a placed game its host no longer runs (its host restarted): the game ended, a late result not counted unless its round ended before the link was lost', game: id, hostId, lostAt });
        this.ended(id, 'host restarted', lostAt);
      } else if (this.restored.has(id)) {
        // The host's first hello since central's own start (`restored` goes at it), inside the restart's grace, and it does
        // not run a game the last run left open: closed while central was away, too long ago for the hello's `closed` list
        // (host `HOST_CLOSED_KEEP_MS_ADAPTATION`, 120 s), or gone with its supervisor.
        // Its last round and match may be owed (LATER 3461): SA-44's end, the rounds
        // finished before this hello counted once inside `RESULTS_ACCEPT_MS`. When the loss began is not known here.
        this.o.log({ level: 'warn', msg: 'a placed game of the last run its host no longer runs: the game ended, its finished rounds still counted', game: id, hostId });
        this.ended(id, 'host restarted', this.o.now());
      } else {
        // no loss this process saw and none it made again: as SA-8b's Q2, none of its late results
        this.o.log({ level: 'warn', msg: 'a placed game its host no longer runs: the game ended, its result not counted', game: id, hostId });
        this.ended(id, 'host gone');                                     // SA-8b (Q2): its process gone with its supervisor
      }
      this.restored.delete(id);                                          // SA-21: one made again at the open, not reported
      this.endOnList(id);
      this.placedOn.delete(id);
    }
    for (const [id, p] of [...this.pending]) {
      if (p.hostId !== hostId) continue;
      this.o.log({ level: 'info', msg: 'a placement its host came back without answering: the next host', game: id, hostId });
      p.reasons.push('unanswered');                                      // SA-7i's review F5: no base refusal
      p.lastWhy = 'unanswered';                                          // LATER 252
      this.next(id, p);
    }
    for (const g of state.games) {
      const placed = this.placedOn.get(g.game);
      if (!placed || placed.hostId !== hostId) {
        this.o.log({ level: 'info', msg: 'a game the host runs is not central\'s there: ended', game: g.game, hostId });
        this.tellEnded(hostId, g.game);
        continue;
      }
      if (this.forgeGames.has(g.game)) { this.forgeListener?.welcomed(g.game, g); continue; }   // SA-7i's review F2/F3: its registry's
      if (this.restored.has(g.game)) {
        this.confirm(hostId, g);                                         // SA-21 P3: made again at the open, confirmed now
        if (!this.placedOn.has(g.game)) continue;                        // the review's F3: no seat left, ended (its host told)
      }
      for (const account of g.seats) {
        if (this.seated(g.game, account)) continue;
        this.o.log({ level: 'info', msg: 'a seat the host holds was freed meanwhile: freed', game: g.game, account, hostId });
        this.o.directory.send(hostId, { t: 'seatFreed', game: g.game, account, close: SEAT_FREED_CODE });
      }
      this.adoptRotation(g, placed);
      this.resync(hostId, g, placed);                                     // SA-38: what a push into the reconnect lost
    }
    this.tellHandDrain(hostId, true);                                    // LATER 2550: the hand drain told again after the welcome
  }

  private adoptRotation(g: HostState['games'][number], placed: PlacedGame): boolean {
    if (!g.rotation || !this.o.lobby.rotateMap(g.game, g.map, g.rotation)) return false;
    placed.stem = g.map;
    return true;
  }

  /**
   * SA-38 WELCOME-RESYNC (the release review's H4): central's pushes to a host are fire-and-forget (`Directory.send` answers
   * true into a link whose death is not yet seen), so a push sent into a reconnect is lost -- the review's F2 above
   * reconciles the removals; this the rest. At each welcome, every placed game its host still runs gets central's state of
   * it again, whatever was lost or not: each member's `admit` in central's join order (no `told`, no ever-held write: each
   * was written at its admission), every member's told pair (`toldRefresh`, stamped now, the first member named), the
   * record's GF3, GameStats and weapon restriction (`worldChanged`), central's own host decision while the hello still
   * shows the host it replaced (`hostChanged`, `hostOwed`; any other is the match's own, F1), each member's stored
   * loadouts for the map and ignore list (`loadoutChanged`, `ignoreChanged`, stamped now) and the game's last round's
   * tell as first sent (`seatsTold`, `lastTold`). Each is idempotent where it lands -- the match process (`match/src/game.ts` `apply`) sets a member again in its place, takes no
   * fact older than the one it holds and no host or world that is no change -- but a round's tell, which the supervisor
   * relays once (`host/src/supervisor.ts` `onGame`). A source the placement was not given (`toldOf`, `ignored`, `loadout`)
   * sends nothing of its own: a fact absent here must never overwrite the one a token carried. A forge lobby's is its
   * registry's (`ForgeListener.welcomed`), and a game its host no longer runs was ended above (SA-44), never sent again.
   */
  private resync(hostId: string, g: HostState['games'][number], placed: PlacedGame): void {
    const id = g.game;
    const record = this.o.lobby.game(id);
    if (!record) return;
    const members = this.o.lobby.members(id);
    for (const m of members) {
      // LATER 1682: each member's gate told again BEFORE its admit (LATER 1971: false as well as true -- the host's admit
      // keeps a mute, so a stale one, or a lift lost while the link was down, is cleared only by this false; fold 4: the admit
      // wakes a held hello, so the gate goes first -- the host takes a mute for an account not yet admitted, the link keeps order)
      if (this.modMuteHosts.has(hostId)) this.o.directory.send(hostId, { t: 'muteChanged', game: id, account: m.accountId, muted: this.o.muted(m.accountId) });
      this.o.directory.send(hostId, { ...this.marked(m.accountId, hostId), t: 'admit', game: id, account: m.accountId, name: m.name, join: m.joinType === JOIN_TYPE.Spectator ? 1 : 0, ...this.watchOnlyField(id, m.accountId) });
    }
    const toldOf = this.o.toldOf;
    if (toldOf && members.length > 0) {
      const told = members.map((m) => { const t = toldOf(m.accountId); return { account: m.accountId, rating: t.rating, medal: t.medal, factsSeq: this.factsSeq() }; });
      this.o.directory.send(hostId, { t: 'toldRefresh', game: id, account: members[0]!.accountId, told });
    }
    this.o.directory.send(hostId, {
      t: 'worldChanged', game: id, genericField3: record.genericField3, gameStats: record.gameStats, weaponRestriction: gameStatsD(record.gameStats)[5]!,
    });
    const owed = this.hostOwed.get(id);
    if (owed && owed.host === record.hostAccountId && g.host === owed.from) this.o.directory.send(hostId, { t: 'hostChanged', game: id, host: owed.host });
    else this.hostOwed.delete(id);                                       // taken, the match's own since (F1), or not central's record now
    for (const m of members) {
      if (this.o.loadout) {
        this.o.directory.send(hostId, { t: 'loadoutChanged', game: id, account: m.accountId, loadouts: sideLoadouts(this.o.loadout, m.accountId, placed.stem), factsSeq: this.factsSeq() });
      }
      if (this.o.ignored) {
        this.o.directory.send(hostId, { t: 'ignoreChanged', game: id, account: m.accountId, ignore: [...this.o.ignored(m.accountId)], factsSeq: this.factsSeq() });
      }
    }
    const tell = this.lastTold.get(id);
    if (tell) this.o.directory.send(hostId, structuredClone(tell));
  }

  /**
   * SA-21 P3 (the confirmation at the host's hello): a game made again at the open takes its seats from its host's report
   * -- each account a member (a watcher where its ever-held set says so, else a player) and its lobby session seated in
   * it -- its host and its launch state, and is listed (`RoomService.confirmGame`). The review's F1: only an account
   * central admitted there (one its ever-held set holds) and the game has not banned, with a name in the store; any other
   * reported seat is passed by (the welcome then frees it on the host, `seatFreed`), so a host's report seats no one
   * central never let in (SA-6's F2), nor an account the edition or a ban keeps out; the host is a confirmed player or stays as it was. The review's F3: with no seat
   * left, the game ends as its last leave would. The host's own hand-over is no news to it (`handedOver`), and the seats
   * it re-asserts next pass `admits`.
   */
  private confirm(hostId: string, g: HostState['games'][number]): void {
    const { held, placedAt } = this.restored.get(g.game) ?? { held: {} as Record<string, HeldAs>, placedAt: 0 };
    this.restored.delete(g.game);
    const seats = g.seats.flatMap((account) => {
      if (held[String(account)] === undefined || this.o.lobby.isBanned(g.game, account) || this.o.banned(account)) return [];   // the review's F1
      if (this.o.unseated(account, g.game, placedAt)) return [];
      const name = this.o.nameOf?.(account) ?? null;
      return name === null ? [] : [{ accountId: account, name, joinType: held[String(account)] === 1 ? JOIN_TYPE.Spectator : JOIN_TYPE.Player }];
    });
    const before = this.o.lobby.game(g.game)?.hostAccountId ?? null;
    if (g.host !== null && g.host !== before) this.handedOver.set(g.game, g.host);   // its host's own decision, no news to it
    if (!this.o.lobby.confirmGame(g.game, seats, { host: g.host, launched: g.launched })) {
      this.handedOver.delete(g.game);
      return;
    }
    if (this.handedOver.get(g.game) === g.host) this.handedOver.delete(g.game);   // the host unchanged: no echo to wait for
    if (!this.placedOn.has(g.game)) return;                              // the re-check's L1: ended by the confirmation (F3, M1)
    this.o.log({ level: 'info', msg: 'a placed game confirmed by its host after central\'s restart: listed', game: g.game, hostId, seats: seats.length });
  }

  /**
   * The review's F2 (`DirectoryOptions.admits`): whether a host may hold `account`'s seat in `game` -- the game placed on
   * that host, and the account seated in it now by central's own record.
   */
  admits(hostId: string, game: number, account: number): boolean {
    const ok = this.placedOn.get(game)?.hostId === hostId && this.seated(game, account);
    // SA-8b: a hold admitted is an account held there -- the ever-held set (already there from its admission, as a rule)
    if (ok) {
      const join = this.o.lobby.members(game).find((m) => m.accountId === account)?.joinType === JOIN_TYPE.Spectator ? 1 : 0;
      // SA-37 (the release review's H3): fail closed -- a hold whose ever-held row is neither written now nor known written
      // at its level (`held`; its review's F1: a seat re-asserted at a host's reconnect goes on through a busy store) is
      // refused (`not seated there`, the directory's refusal), since every result naming the account would be refused;
      // its seat in central's record stands, so its next hold (the page's reconnect) is judged again
      if (!this.held(game, account, join)) {
        this.o.log({ level: 'error', msg: 'seat hold refused: its ever-held row not written', game, account, hostId });
        return false;
      }
    }
    return ok;
  }

  /** SA.R13: the match server handed the game's host seat on; central's record is its mirror (`RoomService.mirrorHost`). */
  hostHandOver(hostId: string, game: number, host: number): void {
    if (this.placedOn.get(game)?.hostId !== hostId) return;
    this.hostOwed.delete(game);                                           // SA-38: its own decision stands, never sent over
    this.handedOver.set(game, host);                                      // SA-7a: the mirror's `host` event is its own echo
    if (!this.o.lobby.mirrorHost(game, host)) this.o.log({ level: 'info', msg: 'host hand-over not mirrored', game, hostId, host });
  }

  /**
   * SA-7a (the seat's ruling 3): a seat of a placed game left on its host (`seatReleased` with `left`) -- the in-process
   * bridge's leave frees the lobby seat (`bridge.ts` `leave`, `RoomService.releaseSeat`), so this does for a placed game,
   * for an account seated in it on its own host.
   */
  seatLeft(hostId: string, game: number, account: number): void {
    if (this.placedOn.get(game)?.hostId !== hostId || this.o.lobby.gameOf(account) !== game) return;
    this.o.lobby.releaseSeat(account);
  }

  /**
   * SA-7c2 (protocol 3): a game's process ended on its host (`gameClosed`): a game placed on that host ends on the list
   * (`RoomService.endGame`: its seats freed; nothing of its match is counted here -- results reach central only by SA-8),
   * no `gameEnded` told back (the record is dropped first); a game still placing on that host goes to the next host; from
   * any other host, or after central's own end (its echo), nothing.
   */
  gameClosed(hostId: string, game: number, reason: string, detail?: GameCloseDetail): void {
    if (this.placedOn.get(game)?.hostId === hostId) {
      this.placedOn.delete(game);
      this.handedOver.delete(game);
      this.endedOn(hostId, game);                                        // LATER 216: its report may cross the close
      this.o.log({ level: 'info', msg: 'placed game closed by its host', game, hostId, reason, ...(detail ? { detail } : {}) });   // LATER 537
      this.hostClosed(game, reason, detail);                             // SA-8b: its last round's result may follow (RESULTS_ACCEPT_MS)
      this.endOnList(game);
      return;
    }
    const p = this.pending.get(game);
    if (p && p.hostId === hostId) {
      this.o.log({ level: 'info', msg: 'a placement its host closed before answering: the next host', game, hostId, reason });
      p.reasons.push('closed');                                          // SA-7i's review F5: no base refusal
      p.lastWhy = 'closed';                                              // LATER 252
      this.next(game, p);
    }
  }

  /**
   * SA-7c2 (protocol 3): a passed team vote removed `account` from a game placed on that host (`voteBan`): refused the game
   * (-972, `RoomService.banFromGame`), as the in-process bridge's `onRemoved` does (`bridge.ts:838-843`). Another host's: nothing.
   * A vote removes a player of the game.
   */
  voteBan(hostId: string, game: number, account: number): void {
    if (this.placedOn.get(game)?.hostId !== hostId || !this.heldKnown.get(game)?.has(account)) return;
    this.o.lobby.banFromGame(game, account);
  }

  /**
   * SEAT_CLAIM_ADAPTATION (a service adaptation with no original; the owner's word, 2026-11-24): a seat the room's queue
   * made a player in a game placed on that host (`seatPlaying`; a watcher's claim, or a playing joiner past the players),
   * as the in-process bridge's `onPromoted` does: the member a player in central's record (`RoomService.markPlayer`)
   * and the account written to the game's ever-held set as a player (`held` at 0), so its re-join and its reconnect's
   * admit play. Another host's game, or an account that is no member: nothing.
   */
  seatPlaying(hostId: string, game: number, account: number): void {
    if (this.placedOn.get(game)?.hostId !== hostId) return;
    if (!this.o.lobby.members(game).some((m) => m.accountId === account)) return;
    if (!this.held(game, account, 0)) this.o.log({ level: 'warn', msg: 'a promotion not written to the ever-held set', game, account, hostId });
    this.o.lobby.markPlayer(game, account);
  }

  /**
   * SA-7a (the seat's ruling 4): a join of a placed game (`/lobby/join-game`, the room service's success) told to its host
   * (`admit`), in central's join order: the match server's members, for the host's successor (`lobby.ts` `successorOf`)
   * and a re-join after a free. The review's finding 1: with `told`, every seat central has in the game, the joiner
   * included, at its pair now (`seatToldOf`), each stamped -- the match server's cache refreshed where the bridge re-reads.
   * SA-37's F5 (SA-42): answers whether it admitted -- false for a seat refused for its ever-held row (or a game not
   * placed), so the join answers Fail with no door and no token (`GameBridge.joinGame`).
   */
  admitted(game: number, account: number, name: string, joinType: number, told: readonly SeatTold[] = []): boolean {
    const placed = this.placedOn.get(game);
    if (!placed) return false;
    const join = joinType === JOIN_TYPE.Spectator ? 1 : 0;
    if (!this.held(game, account, join)) {                               // SA-8b: the ever-held set (an account central admitted)
      // SA-37 (the release review's H3): fail closed -- an account the ever-held set lacks at its level (`held`; a member
      // re-joining at a level known written goes on, its review's F1) is not admitted: no `admit` told,
      // its seat freed in central's record (`RoomService.releaseSeat`: the custody's free and the host's `seatFreed` follow,
      // `onLobbyEvent`), so its host's hold of it is refused as any seat central does not hold there (`admits`)
      this.o.log({ level: 'error', msg: 'seat not admitted: its ever-held row not written', game, account, hostId: placed.hostId });
      this.o.lobby.releaseSeat(account);
      return false;
    }
    if (!this.forgeGames.has(game)) this.joinedAt(game, [account]);       // LATER 224: its first join's time, for the unseen bound
    // LATER 1682: an account admitted is told its gate with its admission, BEFORE the admit (LATER 1971: false as well
    // as true -- the host's admit keeps a mute, so one left from an earlier stay is cleared only by this false; fold 4: the
    // admit wakes his held hello, so the gate goes first -- the host takes a mute for an account not yet admitted)
    if (this.modMuteHosts.has(placed.hostId)) this.o.directory.send(placed.hostId, { t: 'muteChanged', game, account, muted: this.o.muted(account) });
    // The review's finding 1: every seat's pair as central holds it now, stamped (the bridge's re-read at each seat).
    this.o.directory.send(placed.hostId, {
      ...this.marked(account, placed.hostId),
      t: 'admit', game, account, name, join,
      told: told.map((t) => ({ account: t.account, rating: t.rating, medal: t.medal, factsSeq: this.factsSeq() })),
      ...this.watchOnlyField(game, account),
    });
    return true;
  }

  /**
   * SA-7a (the review's gap after finding 1): before a placed seat's re-token is answered -- the page's reconnect, which asks
   * it first (SA-6c) -- every seat's pair of the game as central holds it now, stamped, pushed to its host (`toldRefresh`):
   * the bridge re-reads every seat's pair at each hello, a reconnect's included (`tellSeats`).
   */
  toldRefresh(game: number, account: number, told: readonly SeatTold[]): void {
    const placed = this.placedOn.get(game);
    if (!placed) return;
    this.o.directory.send(placed.hostId, {
      // SA-7c3: `account`, the re-tokened seat: the match server tells a refresh that comes after that seat's hello at once
      t: 'toldRefresh', game, account, told: told.map((t) => ({ account: t.account, rating: t.rating, medal: t.medal, factsSeq: this.factsSeq() })),
    });
  }

  /**
   * SA-7a (SA.R13, SA.R20; the seat's ruling 7): a round's told pairs (`ResultsOptions.tell`) for a placed game, pushed to
   * its host with the round's match id -- its serial and start, the guard the match server holds them to -- and each pair
   * stamped. None for a respawn round (the in-process bridge tells none, `bridge.ts` `seatsTold`) or a game not placed.
   */
  seatsTold(told: readonly SeatTold[], result: RoomRoundResult): void {
    const game = result.match.room;
    const placed = this.placedOn.get(game);
    if (!placed || result.respawn) return;
    const tell = {
      t: 'seatsTold', game, match: { serial: result.match.serial, startedAt: result.match.startedAt }, round: result.round,
      told: told.map((t) => ({ account: t.account, rating: t.rating, medal: t.medal, factsSeq: this.factsSeq() })),
    };
    this.lastTold.set(game, tell);                                        // SA-38: sent again at a welcome, as sent now
    this.o.directory.send(placed.hostId, structuredClone(tell));
  }

  // ---- central's side of a placed game ----

  /**
   * The room service's events (`RoomService.onEvent`): a seat freed of a placed game -- BACK, a logoff or expiry, a join
   * elsewhere -- is freed in the custody at once (so the account may sit again) and pushed to the host (`seatFreed`,
   * `SEAT_FREED_CLOSE`) after the service's turn, unless the game ended meanwhile (its `gameEnded` closes every seat, as
   * the bridge's `onLobbyEvent` does). A game ended: the host told (`gameEnded`), the record dropped; one still placing
   * stops (its host told too).
   */
  onLobbyEvent(event: LobbyEvent): void {
    const id = event.mediusWorldId;
    // LATER 224: a seat freed is out of its game's watch (a later join starts afresh); a game ended, its watch with it
    if (event.kind === 'unseated') { this.unseen.get(id)?.joined.delete(event.accountId); this.unseen.get(id)?.seen.delete(event.accountId); }
    if (event.kind === 'ended') { this.unseen.delete(id); this.membered.delete(id); this.emptySince.delete(id); }
    if (event.kind === 'unseated' && this.placedOn.has(id)) this.membered.add(id);   // GHOST-LOBBY: it had a member
    if (event.kind === 'host') {
      // SA-7a (the seat's ruling 4): central's own host decision of a placed game mirrored to its host (`hostChanged`);
      // the echo of the match server's own hand-over (`hostHandOver` -> `mirrorHost`) is not news to it.
      const placed = this.placedOn.get(id);
      if (!placed) return;
      if (this.handedOver.get(id) === event.accountId) { this.handedOver.delete(id); return; }
      // SA-38: until a report shows it taken; its review's F1: with the host it replaced, as the match last reported it (the
      // first decision's, while one is still owed)
      const from = this.hostOwed.has(id) ? this.hostOwed.get(id)!.from : this.o.directory.reportedGame(id)?.host ?? null;
      this.hostOwed.set(id, { host: event.accountId, from });
      this.o.directory.send(placed.hostId, { t: 'hostChanged', game: id, host: event.accountId });
      return;
    }
    if (event.kind === 'unseated') {
      const placed = this.placedOn.get(id);
      if (!placed) return;
      this.o.directory.free(event.accountId, id);
      queueMicrotask(() => {
        if (this.placedOn.get(id) !== placed) return;
        this.o.directory.send(placed.hostId, { t: 'seatFreed', game: id, account: event.accountId, close: SEAT_FREED_CODE });
      });
      return;
    }
    if (event.kind !== 'ended') return;
    const placed = this.placedOn.get(id);
    if (placed) {
      this.placedOn.delete(id);
      this.handedOver.delete(id);
      this.ended(id, 'normal');                                          // SA-8b: central's own end (the last leave, BACK)
      this.tellEnded(placed.hostId, id);                                 // LATER 216: its host's report may cross the end
      this.o.log({ level: 'info', msg: 'placed game ended', game: id, hostId: placed.hostId });
    }
    const p = this.pending.get(id);
    if (p) {
      if (p.hostId) this.tellEnded(p.hostId, id);
      this.finish(id, p, null);
    }
  }

  /**
   * A host's report (`Directory`'s `onReport`): each of its placed games' world status and spectators mirrored on the list
   * as the bridge writes an in-process room's (`bridge.ts` `report`): staging until launched, active after, GameStats
   * byte 3 the spectators the room holds. Only a change is written.
   */
  onReport(hostId: string, state?: HostState): void {
    // SA-6d (the re-review's 3): a host's report of a game not placed on it is ignored (the directory's mirrors read the
    // game's own host only). SA-6e: remembered up to IGNORED_REPORTS_PER_HOST_MAX ids a host, logged at most once a host
    // per IGNORED_REPORT_LOG_WINDOW_MS (the line counting the others), forgotten at the host's drop (`forgetHost`).
    // LATER 216: one this host just ended (inside JUST_ENDED_REPORT_MS_ADAPTATION) is the report that crossed the end --
    // ignored at info, once per game, and not kept among the ignored.
    for (const g of state?.games ?? []) {
      if (this.placedOn.get(g.game)?.hostId === hostId || this.pending.get(g.game)?.hostId === hostId) continue;
      const ended = this.justEndedOf(hostId, g.game);
      if (ended) {
        if (!ended.logged) {
          ended.logged = true;
          this.o.log({ level: 'info', msg: 'a host reports a game it just ended: ignored', game: g.game, hostId, endedMsAgo: this.o.now() - ended.at });
        }
        continue;
      }
      let seen = this.ignored.get(hostId);
      if (!seen) this.ignored.set(hostId, (seen = { ids: new Set(), loggedAt: null, suppressed: 0 }));
      if (seen.ids.has(g.game)) continue;
      if (seen.ids.size < IGNORED_REPORTS_PER_HOST_MAX) seen.ids.add(g.game);
      const now = this.o.now();
      if (seen.loggedAt !== null && now - seen.loggedAt < IGNORED_REPORT_LOG_WINDOW_MS) { seen.suppressed++; continue; }
      this.o.log({ level: 'warn', msg: 'a host reports a game not placed on it: ignored', game: g.game, hostId, suppressed: seen.suppressed });
      seen.loggedAt = now;
      seen.suppressed = 0;
    }
    const at = this.o.now();
    const unseen: { game: number; account: number; unseenMs: number }[] = [];
    const empty: { game: number; emptyMs: number }[] = [];
    for (const [id, placed] of this.placedOn) {
      if (placed.hostId !== hostId) continue;
      const g = this.o.directory.reportedGame(id);
      const owed = this.hostOwed.get(id);                                 // SA-38: taken, or (F1) the match's own decision since
      if (g && owed && g.host !== owed.from) this.hostOwed.delete(id);
      if (g && this.forgeGames.has(id)) { this.forgeListener?.reported(id, g); continue; }   // SA-7i's review F3: its registry keeps it
      if (g) this.noteBots(hostId, id, g);                                // BOTS-LAND: before any skip below
      const record = this.o.lobby.game(id);
      if (!g || !record) continue;
      this.judgeEmpty(id, g, at, empty);                                  // GHOST-LOBBY: before any skip below
      if (this.adoptRotation(g, placed) && this.o.loadout) {
        for (const m of this.o.lobby.members(id)) this.o.directory.send(hostId, { t: 'loadoutChanged', game: id, account: m.accountId, loadouts: sideLoadouts(this.o.loadout, m.accountId, placed.stem), factsSeq: this.factsSeq() });
      }
      this.tellWatchOnly(id, hostId);                                    // HS-033
      this.seatsUnseen(id, g, at, unseen);                               // LATER 224: judged at each report of its own host
      const raw = Buffer.from(record.gameStats, 'hex');
      if (raw[0] === 0x44) raw[3] = Math.min(255, g.spectators);
      const status = g.launched ? WORLD_STATUS.Active : WORLD_STATUS.Staging;
      const stats = raw.toString('hex');
      if (status === record.worldStatus && stats === record.gameStats) continue;
      this.o.lobby.reportGame(record.hostAccountId, id, { worldStatus: status, gameStats: stats });
    }
    for (const id of this.botMatches.keys()) if (!this.placedOn.has(id)) this.botMatches.delete(id);   // BOTS-LAND
    for (const id of this.botsFlagged.keys()) if (!this.placedOn.has(id)) this.botsFlagged.delete(id);
    for (const id of this.watchOnly.keys()) if (!this.placedOn.has(id)) this.watchOnly.delete(id);
    for (const id of this.membered) if (!this.placedOn.has(id)) { this.membered.delete(id); this.emptySince.delete(id); }   // GHOST-LOBBY
    // GHOST-LOBBY: an empty game past the grace ends as its last leave would (`gameEnded` to its host, off the list) --
    // after the loop, as the unseen below, so no end changes a game the loop still reads. Logged once: it is gone after.
    for (const e of empty) {
      if (this.placedOn.get(e.game)?.hostId !== hostId || !this.o.lobby.game(e.game)) continue;
      this.o.log({ level: 'info', msg: 'an empty placed game ended', game: e.game, hostId, reason: 'no member and no reported seat', emptyMs: e.emptyMs });
      this.endOnList(e.game);
    }
    // LATER 224: the members never seen seated past the bound, unseated as their leave would -- after the loop, so an end
    // that follows (a game's last seat) changes no game the loop still reads. Logged once each: the seat is gone after.
    // LATER 231: the game's host too -- its hand-over the match server's (`seatFreed`, LATER 225), mirrored here.
    for (const u of unseen) {
      if (this.placedOn.get(u.game)?.hostId !== hostId || !this.seated(u.game, u.account)) continue;
      this.o.log({ level: 'info', msg: 'seat unseen: unseated', account: u.account, game: u.game, hostId, unseenMs: u.unseenMs });
      this.o.lobby.unseatUnseen(u.game, u.account);
    }
    this.tellHandDrain(hostId);                                          // LATER 2550: a hand drain (the cap 0) told at its change
  }

  /**
   * BOTS-LAND (OT.R81; H315's defence in depth): a placed game's report naming CPUs (`ReportedGame.bots` > 0) in the
   * match under way (`match`). A launched report's serial is written to the game's split row (`noteBotMatch`), so the
   * results intake refuses that match's results (`hostResults.ts`, reason `bots`) -- after a central restart too; a
   * report in the lobby (not launched) marks none, its serial the last match's. A CLASSIC game claiming CPUs (H315: bots
   * only in respawn games; the room refuses a bot seat in one) is flagged -- one warn a serial, naming the game and no
   * account -- and its serial recorded the same; its report is taken as any other. P537-L2: under
   * `CREATE_GAME_ALL_MAPS=1` (a developer's test server, where a classic room seats CPUs) no warn; its serial is recorded
   * and its results refused the same.
   */
  private noteBots(hostId: string, id: number, g: HostState['games'][number]): void {
    const bots = g.bots ?? 0, serial = g.match;
    // P537-F1, BTL.R10: a match the room marked unranked (a bot setting at its launch, a CPU at any point) refused the
    // same, with no CPU seated now -- the room and central refuse the same matches
    if ((bots === 0 && g.unranked !== true) || serial === undefined) return;
    if (bots > 0 && g.rules === 'classic' && !allMapsSwitch()) {                     // P537-L2: a dev server's classic CPUs are no anomaly
      let flagged = this.botsFlagged.get(id);
      if (!flagged) this.botsFlagged.set(id, (flagged = new Set()));
      if (!flagged.has(serial)) {
        flagged.add(serial);
        this.o.log({ level: 'warn', msg: 'a classic game reports CPUs (bots are only in respawn games): its match\'s results refused', game: id, hostId, match: serial, bots });
      }
    }
    if (!g.launched) return;
    let noted = this.botMatches.get(id);
    if (noted?.has(serial)) return;
    if (!this.history((h) => h.noteBotMatch?.(id, serial))) return;      // not written: tried again at the next report
    if (!noted) this.botMatches.set(id, (noted = new Set()));
    noted.add(serial);
  }

  /**
   * LATER 224 SEAT-RECONCILE: a placed lobby game's members judged against its host's report -- one in the reported seats
   * is seen (never judged again); one never seen, absent past `GAME_SEAT_UNSEEN_MS_ADAPTATION` since its join (or since
   * the host first reported the game, when that is later), is put in `out` -- the game's current host as any member
   * (LATER 231: its hand-over is the match server's, `GAME_SEAT_UNSEEN_MS_ADAPTATION`). A launched game is judged as an
   * unlaunched one. A game made again at central's open and awaiting its host's hello is not judged (its seats come with
   * the hello).
   */
  private seatsUnseen(game: number, reported: HostState['games'][number], at: number, out: { game: number; account: number; unseenMs: number }[]): void {
    if (this.restored.has(game)) return;
    const w = this.watch(game);
    if (w.reportedAt === null) w.reportedAt = at;
    const seats = new Set(reported.seats);
    for (const m of this.o.lobby.members(game)) {
      if (w.seen.has(m.accountId)) continue;
      if (seats.has(m.accountId)) { w.seen.add(m.accountId); w.joined.delete(m.accountId); continue; }
      let joined = w.joined.get(m.accountId);
      if (joined === undefined) w.joined.set(m.accountId, (joined = at));   // a member no join here named: from now
      const unseenMs = at - Math.max(joined, w.reportedAt);
      if (unseenMs > GAME_SEAT_UNSEEN_MS_ADAPTATION) out.push({ game, account: m.accountId, unseenMs });
    }
  }

  /**
   * GHOST-LOBBY (`EMPTY_PLACED_GAME_GRACE_MS_ADAPTATION`): a placed game judged at its host's report -- one with a member
   * is marked as having had one; one that has had one, is not kept (an FF or operator's lobby), not launched, not awaiting
   * its host's hello, with no member and no reported seat (a rotation's held seat is reported) is timed from the first
   * such report, and put in `out` once the grace has passed; any other report restarts the time.
   */
  private judgeEmpty(game: number, reported: HostState['games'][number], at: number, out: { game: number; emptyMs: number }[]): void {
    const members = this.o.lobby.members(game).length;
    if (members > 0) this.membered.add(game);
    const lobby = this.o.lobby;
    if (members > 0 || reported.seats.length > 0 || reported.launched || !this.membered.has(game) || this.restored.has(game)
      || lobby.awaitingHello(game) || lobby.isFfLobby(game) || lobby.isOpLobby(game)) {
      this.emptySince.delete(game);
      return;
    }
    const since = this.emptySince.get(game) ?? at;
    this.emptySince.set(game, since);
    if (at - since >= EMPTY_PLACED_GAME_GRACE_MS_ADAPTATION) out.push({ game, emptyMs: at - since });
  }

  /** LATER 224: a placed game's watch, made on first use. */
  private watch(game: number): { reportedAt: number | null; joined: Map<number, number>; seen: Set<number> } {
    let w = this.unseen.get(game);
    if (!w) this.unseen.set(game, (w = { reportedAt: null, joined: new Map(), seen: new Set() }));
    return w;
  }

  /** LATER 224: each account's join time in a placed game, now -- its first only (a re-join keeps it), none once seen seated. */
  private joinedAt(game: number, accounts: readonly number[]): void {
    const w = this.watch(game);
    const at = this.o.now();
    for (const a of accounts) if (!w.seen.has(a) && !w.joined.has(a)) w.joined.set(a, at);
  }

  /**
   * SA.R19: a world report after placement that changed GF3 or GameStats, pushed (`worldChanged`) -- the bridge read
   * the record live, so a change took at once; the match server now holds its own copy. Central's own writes (the
   * status and byte 3, `onReport`) are not reports and push nothing.
   */
  worldChanged(game: number, before: GameRecord, after: GameRecord): void {
    const placed = this.placedOn.get(game);
    if (!placed) return;
    const gf3 = before.genericField3 !== after.genericField3, stats = before.gameStats !== after.gameStats;
    if (!gf3 && !stats) return;
    // SA-7a: GameStats byte 5, the weapon restriction, decoded as the record carries it -- the match server reads no GameStats.
    this.o.directory.send(placed.hostId, {
      t: 'worldChanged', game, ...(gf3 ? { genericField3: after.genericField3 } : {}),
      ...(stats ? { gameStats: after.gameStats, weaponRestriction: gameStatsD(after.gameStats)[5]! } : {}),
    });
  }

  /** SA.R19: a stored loadout saved for a seated account's placed game's map: both sides pushed (`loadoutChanged`). */
  loadoutChanged(accountId: number, mission: string): void {
    const game = this.o.lobby.gameOf(accountId);
    const placed = game === null ? undefined : this.placedOn.get(game);
    if (!placed || placed.stem.toUpperCase() !== mission.toUpperCase()) return;
    this.o.directory.send(placed.hostId, { t: 'loadoutChanged', game, account: accountId, loadouts: sideLoadouts(this.o.loadout, accountId, placed.stem), factsSeq: this.factsSeq() });
  }

  /** LATER 1682: what a host's hello said of `modMutes` (the link's, at every hello): the hosts told `muteChanged`. */
  modMutes(hostId: string, on: boolean): void {
    if (on) this.modMuteHosts.add(hostId); else this.modMuteHosts.delete(hostId);
  }

  /** DRAIN-ENDS-ROTATION (LATER 2550): what a host's hello said of `updatePushes` (the link's, at every hello): the hosts told `updatePending`. */
  updatePushes(hostId: string, on: boolean): void {
    if (on) this.updatePushHosts.add(hostId); else this.updatePushHosts.delete(hostId);
  }

  /**
   * DRAIN-ENDS-ROTATION (LATER 2550; product track, a service adaptation with no original): the operator's hand drain --
   * the host's record cap 0 (`host set-cap <NAME> 0`) -- takes the update drain's path. While it holds, each game placed
   * on the host (a forge lobby's aside: it has no match's end) is told `updatePending` true, so its match process closes
   * it at its match's end after GAME COMPLETE in place of its return and its rotation (match `game.ts` `closeAtMatchEnd`,
   * OBF-4), as for a host left on an old release; the cap back, each is told the host's own update state (`hostLags`).
   * Told at a change (each report) and again after each welcome (`again`), a push into a reconnect being lost; only to a
   * host whose hello said `updatePushes` (a host from before would close the link on the message). A host never
   * drained is told once, at its first welcome since central's start: the last run may have told its games of a deploy
   * taken back since (LATER 3521); the value is the one its supervisor holds.
   */
  private tellHandDrain(hostId: string, again = false): void {
    if (!this.updatePushHosts.has(hostId)) return;
    const drained = this.o.directory.find(hostId)?.cap === 0 || this.deployHolds();   // LATER 3521: an announced deploy, as a cap of 0
    const told = this.handDrained.has(hostId);
    const first = again && !this.drainTold.has(hostId);                    // LATER 3521: a drain taken back while central was down
    if (again) this.drainTold.add(hostId);
    if (!drained && !told && !first) return;
    if (drained === told && !again) return;
    const pending = drained || this.hostLags(hostId);
    for (const [game, placed] of this.placedOn) {
      if (placed.hostId === hostId && !this.forgeGames.has(game)) this.o.directory.send(hostId, { t: 'updatePending', game, pending });
    }
    if (drained) this.handDrained.add(hostId); else this.handDrained.delete(hostId);
    if (drained || told) this.o.log({ level: 'info', msg: drained ? "host drained by its cap or a deploy: each game closes at its match's end" : 'host drain over', hostId, again });
  }

  /**
   * HS-033 (SEAT_CLAIM_ADAPTATION): `{ watchOnly: true }` for a watcher who would not be let in as a player now
   * (`RoomService.mayPlay`), else `{}` -- anybody else's admit is the message it always was; what is told is kept.
   */
  private watchOnlyField(game: number, account: number): { watchOnly?: true } {
    const told = this.watchOnly.get(game) ?? new Set<number>();
    this.watchOnly.set(game, told);
    if (this.o.lobby.mayPlay(game, account)) { told.delete(account); return {}; }
    told.add(account);
    return { watchOnly: true };
  }

  /** HS-033: at each report of its host, a member whose answer changed since (his rank, the game's, a player now) admitted again with it. */
  private tellWatchOnly(game: number, hostId: string): void {
    for (const m of this.o.lobby.members(game)) {
      if (this.o.lobby.mayPlay(game, m.accountId) !== (this.watchOnly.get(game)?.has(m.accountId) ?? false)) continue;
      this.o.directory.send(hostId, { ...this.marked(m.accountId, hostId), t: 'admit', game, account: m.accountId, name: m.name, join: m.joinType === JOIN_TYPE.Spectator ? 1 : 0, ...this.watchOnlyField(game, m.accountId) });
    }
  }

  /** The edition's members for an admission (`PlacementOptions.marks`); a throw: none, and the message is as it is without. */
  private marked(accountId: number, hostId: string): SeatExtension | null {
    try { return this.o.marks.admitted(accountId, hostId); } catch { return null; }
  }

  /** LATER 1682: a seated account's chat gate changed: told to its placed game's host when that host takes it. */
  muteChanged(accountId: number, muted: boolean): void {
    const game = this.o.lobby.gameOf(accountId);
    const placed = game === null ? undefined : this.placedOn.get(game);
    if (!placed || !this.modMuteHosts.has(placed.hostId)) return;
    this.o.directory.send(placed.hostId, { t: 'muteChanged', game, account: accountId, muted });
  }

  /** SA.R19: a seated account's ignore list changed (an add or a remove): the whole list pushed (`ignoreChanged`). */
  ignoreChanged(accountId: number, ignore: readonly number[]): void {
    const game = this.o.lobby.gameOf(accountId);
    const placed = game === null ? undefined : this.placedOn.get(game);
    if (!placed) return;
    this.o.directory.send(placed.hostId, { t: 'ignoreChanged', game, account: accountId, ignore: [...ignore], factsSeq: this.factsSeq() });
  }

  /**
   * Central's one-second sweep: a placed game whose host is gone -- revoked, or past `HOST_GONE_GRACE_MS` since its link
   * went or (the review's F3) since it fell silent, whichever came first and whether or not the link's tick has closed it
   * yet (`Directory.goneSince`) -- ends on the list (`RoomService.endGame`: its seats freed, no result counted: nothing
   * of its match reaches central). Run before the directory's own sweep, which forgets the grace.
   *
   * LATER 1921 (CENTRAL-DRAIN-ENDS-GAMES): while central itself drains (`draining`), no game ends for a silent or dropped
   * host -- a revoked host's still does. Why its hosts go unheard then: neither the drain nor the host stops the reports
   * (the drain, `match/src/server.ts` `drain` :961, touches no handed-over control link, and the control route takes
   * upgrades and frames as before; the host reports every `HOST_REPORT_MS` whenever live, `host/src/link.ts` `report`
   * :783 and the ticker :1147, and is told nothing of central's SIGTERM -- the supervisor's "central's drain",
   * `host/src/supervisor.ts` :300, is SA-28's drain of a host, a revoke's). It is central's stop: once the drain ends,
   * `MatchServer.stop` destroys the handed-over sockets (`server.ts` :931, its links dropped `detached`, the grace from
   * that instant) and then awaits its HTTP listener's close (:932) -- no new upgrade taken, so the host cannot come back --
   * while `main.ts`'s one-second interval still calls this sweep. What held the going process alive 20 s past the drop
   * is not pinned by source (the HTTP close at :932, or `wss.close` at :929 waiting on the pages' close handshakes
   * first); only the journal's timing shows it lived that long, and the fix holds for any length of linger. 20 s after
   * the drop the old process ended the game and wrote its row's `endedAt` (`ended`), so the next process's rebuild
   * (open rows only) never made it again, and the host's
   * hello was answered "not central's there: ended" (v0.4.34's swap). The stop's order is right for a process that is
   * going; what was wrong is a going process judging its hosts. So the hosts are not judged at all while it drains --
   * rather than ending without `endedAt`, which would still free the seats and end the game on the old process's list
   * and its host's -- and the rows stay open for the next process (SA-21: its 50 s from its listening for the host's hello).
   * A drain that reaches its bound and stops leaves them so too.
   */
  sweep(now: number): void {
    // SA-37's re-review L1 (SA-42): the ends owed paid at every sweep while any is owed, not only at the minute's prune --
    // while an end is owed its row is open, and a host's resend inside that minute would be judged as a running game's
    if (this.endsOwed.size > 0) this.payEndsAtSweep();                  // SA-42's batch review: one refusal a sweep
    // P3's review F5: the rows of games ended before the accept window forgotten here too, at most once a SPLIT_PRUNE_EVERY_MS_ADAPTATION
    if (this.o.history && now - this.prunedAt >= SPLIT_PRUNE_EVERY_MS_ADAPTATION) {
      this.prunedAt = now;
      this.history((h) => h.pruneSplitGames(now - RESULTS_ACCEPT_MS, now - RESULTS_RESEND_KEEP_MS_ADAPTATION));
    }
    for (const memory of [this.hostOwed, this.lastTold]) {                // SA-38: a game no longer placed is sent nothing again
      for (const id of [...memory.keys()]) if (!this.placedOn.has(id)) memory.delete(id);
    }
    for (const id of [...this.unseen.keys()]) if (!this.placedOn.has(id)) this.unseen.delete(id);   // LATER 224: as those
    for (const hostId of [...this.justEnded.keys()]) this.pruneJustEnded(hostId, now);   // LATER 216: past the age, forgotten
    this.deployCloses(now);                                              // LATER 3521
    const draining = this.o.draining?.() === true;                         // LATER 1921: central's own drain (above)
    for (const [id, placed] of [...this.placedOn]) {
      if (this.o.directory.isLive(placed.hostId, now)) continue;
      const since = this.o.directory.goneSince(placed.hostId, now);       // a drop's, or a silence's (the review's F3)
      const revoked = this.o.directory.get(placed.hostId)?.revoked !== undefined;
      if (!revoked && draining) continue;                                 // LATER 1921: the next process judges it
      if (!revoked && since !== null && now - since < HOST_GONE_GRACE_MS) continue;
      this.o.log({ level: 'warn', msg: 'placed game\'s host gone: the game ended, its result not counted', game: id, hostId: placed.hostId });
      this.ended(id, 'host gone');                                       // SA-8b: none of its late results counts
      this.restored.delete(id);                                          // SA-21: no hello inside the grace
      this.endOnList(id);
      this.placedOn.delete(id);
    }
  }

  // ---- inside ----

  /**
   * SA-6e: a host's ignored reports forgotten (its link dropped, or it was revoked: the directory's `onDrop`). SA-44: and
   * when its link was lost, kept for its next welcome -- the time its grace runs from (`Directory.goneSince`, read here:
   * the welcome's `attach` clears it before `welcomed`); a revoke's none (its holds released, no grace).
   */
  forgetHost(hostId: string): void {
    this.ignored.delete(hostId);
    this.justEnded.delete(hostId);                                       // LATER 216: as the ignored set
    const since = this.o.directory.goneSince(hostId);
    if (since === null) this.lostAt.delete(hostId);
    else this.lostAt.set(hostId, since);
  }

  /** SA-6e: how many ignored game ids are remembered for a host (the tests' and the metrics' view). */
  ignoredCount(hostId: string): number {
    return this.ignored.get(hostId)?.ids.size ?? 0;
  }

  /** LATER 252: how many placements central gave up on for `why` since its start (the tests' and the metrics' view). */
  refusedCount(why: PlacementRefusal): number {
    return this.refused.get(why) ?? 0;
  }

  /** LATER 252: a placement given up on, once, at that moment (`PLACEMENT_REFUSALS`). */
  private gaveUp(why: PlacementRefusal): void {
    this.refused.set(why, (this.refused.get(why) ?? 0) + 1);
  }

  /** LATER 216: how many games a host just ended are remembered for it now (the tests' view). */
  justEndedCount(hostId: string): number {
    this.pruneJustEnded(hostId, this.o.now());
    return this.justEnded.get(hostId)?.size ?? 0;
  }

  /**
   * LATER 216 (its review's finding): `gameEnded` told to `hostId` for a game it may run -- a placed game's end, a
   * placement's still under way, the welcome's game not central's there, a late `placed`, a door not handed out, a
   * history not written -- and the game remembered as just ended there, so its report crossing the tell is no warn.
   */
  private tellEnded(hostId: string, game: number): void {
    this.endedOn(hostId, game);
    this.o.directory.send(hostId, { t: 'gameEnded', game });
  }

  /** LATER 216: `game` ended on `hostId` now -- remembered, the oldest forgotten past `JUST_ENDED_PER_HOST_MAX`. */
  private endedOn(hostId: string, game: number): void {
    let games = this.justEnded.get(hostId);
    if (!games) this.justEnded.set(hostId, (games = new Map()));
    games.delete(game);                                                  // the insertion order is the end's
    games.set(game, { at: this.o.now(), logged: false });
    while (games.size > JUST_ENDED_PER_HOST_MAX) games.delete(games.keys().next().value!);
  }

  /** LATER 216: `game` as `hostId` just ended it, inside the age, or null. */
  private justEndedOf(hostId: string, game: number): { at: number; logged: boolean } | null {
    this.pruneJustEnded(hostId, this.o.now());
    return this.justEnded.get(hostId)?.get(game) ?? null;
  }

  /** LATER 216: a host's just-ended games past `JUST_ENDED_REPORT_MS_ADAPTATION` forgotten (in end order: oldest first). */
  private pruneJustEnded(hostId: string, now: number): void {
    const games = this.justEnded.get(hostId);
    if (!games) return;
    for (const [game, e] of games) {
      if (now - e.at < JUST_ENDED_REPORT_MS_ADAPTATION) break;
      games.delete(game);
    }
    if (games.size === 0) this.justEnded.delete(hostId);
  }

  /** Whether `account` is seated in `game` by the room service now (a member, its game that one). */
  private seated(game: number, account: number): boolean {
    return this.o.lobby.gameOf(account) === game && this.o.lobby.members(game).some((m) => m.accountId === account);
  }

  /**
   * The game's record whole, as the host takes it (SA.R13), resolved against central's round defaults. FF-1 (FF.R3): an
   * FF lobby's carries `ffLobby` (its host the system account, no seat); every other game's record is as before.
   */
  record(game: number, stem: string): PlacementRecord | null {
    const g = this.o.lobby.game(game);
    if (!g) return null;
    const d = gameStatsD(g.gameStats);
    // LATER 660: a 0 is the original's load-time 9 / 300 s (`FUN_001f5e70`), with no respawn condition
    const defaults = zeroRounds(this.o.roundDefaults);
    const playlist = explicitPlaylist(d, stem);
    const variants = this.o.lobby.variantPositions(game, playlist);       // DAY-5a's review F1: checked against the list
    const pending = this.pending.get(game);
    if (variants && variants.dropped.length > 0 && !pending?.variantsLogged) {
      this.o.log({ level: 'warn', msg: 'variant positions dropped: past the play list or no offered variant', game, dropped: variants.dropped });
      if (pending) pending.variantsLogged = true;
    }
    return {
      game, map: stem, rulesSet: g.rulesSet,
      ...(playlist.length > 1 ? { playlist } : {}),
      ...(g.rotation ? { rotation: g.rotation } : {}),
      rounds: d[1]! > 0 ? d[1]! : defaults.rounds,
      roundSeconds: d[2]! > 0 ? d[2]! * 60 : defaults.roundSeconds,
      spectatorSlots: d[4]!, weaponRestriction: d[5]!, maxPlayers: g.maxPlayers, playerSeats: this.o.lobby.playerSeats(game),
      host: g.hostAccountId, genericField3: g.genericField3, password: (g.securityLevel & SECURITY_LEVEL.PlayerPassword) !== 0,
      seats: this.o.lobby.members(game).map((m) => ({ account: m.accountId, name: m.name, join: m.joinType === JOIN_TYPE.Spectator ? 1 : 0 })),
      ...(this.o.lobby.isFfLobby(game) ? { ffLobby: true as const } : {}),   // FF-1 (FF.R3): the keep-alive flag, to its host
      ...(this.o.lobby.isOpLobby(game) ? { opLobby: true as const } : {}),   // OPL: the operator's lobby's, to its host
      ...(variants && variants.kept.length > 0 ? { variants: variants.kept } : {}),   // DAY-5b (DAY.R6): the create's offered positions
      ...(g.bans ? { bans: { items: [...g.bans.items], grenades: g.bans.grenades } } : {}),   // ROOM-BANS: the create's bans
    };
  }

  private onPlaced(hostId: string, game: number, door: string): void {
    const p = this.pending.get(game);
    if (!p || p.hostId !== hostId) {
      // A late answer (after its wait, or for a game ended): the host's game is not central's -- told to close it.
      this.o.log({ level: 'info', msg: 'late placed: the host told the game ended', game, hostId });
      this.tellEnded(hostId, game);
      return;
    }
    const name = this.o.directory.get(hostId)?.name ?? '';
    if (!doorAccepted(door, game, name, this.o.devDoors === true)) {
      this.o.log({ level: 'warn', msg: 'placed at a door central does not hand out: the next host', game, hostId });
      this.tellEnded(hostId, game);
      p.reasons.push('door');                                            // SA-7i's review F5: no base refusal
      p.lastWhy = 'door';                                                // LATER 252
      this.next(game, p);
      return;
    }
    const placed: PlacedGame = { hostId, door, stem: p.stem };
    const record = this.record(game, p.stem);                            // a lobby game's (a forge lobby's has none here)
    if (record && !this.begin(game, hostId, door, p.stem, record)) {
      // SA-37 (the release review's H3): fail closed -- a placement whose history is not written is not placed: every result
      // of it would be refused (`not placed on this host`) and a restarted central could not make it again. Its host told
      // to close it, and the game refused as one no host takes with the local host off (`refuse`: ended on the list, the
      // report answered Fail) -- never made in this process, whether or not the local host is on
      this.tellEnded(hostId, game);
      this.finish(game, p, null);                                        // settled first, then the game ended (as `next`)
      this.gaveUp('history');                                            // LATER 252: central's own refusal
      void this.refuse(game, { level: 'error', msg: 'placement refused: its history not written', hostId });
      return;
    }
    if (p.forge) this.forgeGames.add(game);                              // SA-7i P5: a forge lobby's, heard of by its registry
    this.placedOn.set(game, placed);
    if (!p.forge) this.joinedAt(game, this.o.lobby.members(game).map((m) => m.accountId));   // LATER 224: their doors from now
    this.o.log({ level: 'info', msg: 'game placed', game, hostId, map: p.stem });
    // LATER 1682 (the review's F1): a member seated before the placement -- the creator, whose join came first -- was
    // never admitted here; each one is told its gate now (LATER 1971: false as well as true), as an admission and a
    // welcome's resync tell theirs
    if (this.modMuteHosts.has(hostId)) {
      for (const m of this.o.lobby.members(game)) this.o.directory.send(hostId, { t: 'muteChanged', game, account: m.accountId, muted: this.o.muted(m.accountId) });
    }
    // DRAIN-ENDS-ROTATION (LATER 2550, the review's F1): a game placed on a host whose hand drain was already told -- its
    // placement in flight at the tell -- is told it now, as the supervisor tells a game placed under an update after its
    // boot (host `supervisor.ts`); else every later report is no change and it rotates on under the drain
    if (!p.forge && this.handDrained.has(hostId) && this.updatePushHosts.has(hostId)) this.o.directory.send(hostId, { t: 'updatePending', game, pending: true });
    // A member seated before the placement -- the creator -- rides the record's seats, never an admit, so what the edition
    // adds is told here: an admit again for each it marks (the host keeps its place in the join order, `game.ts`), before the
    // page is handed its door. Nothing for any other member.
    if (!p.forge) {
      for (const m of this.o.lobby.members(game)) {
        const mark = this.marked(m.accountId, hostId), watch = this.watchOnlyField(game, m.accountId);
        if (mark !== null || watch.watchOnly) this.o.directory.send(hostId, { ...mark, t: 'admit', game, account: m.accountId, name: m.name, join: m.joinType === JOIN_TYPE.Spectator ? 1 : 0, ...watch });
      }
    }
    this.finish(game, p, placed);
  }

  /**
   * SA-8b: the history begun -- the host, central's facts of the record (its password, rounds and round's seconds), its
   * seats held; SA-21: the lobby game's descriptor beside it (its passwords kept hashes), for a restarted central to make
   * it again. SA-37: whether both were written; a descriptor not written closes the row just begun (a normal close of a
   * game never played: no open row left for the rebuild -- one left open by a failed close too ends at the next open, as
   * a placement without its descriptor).
   */
  private begin(game: number, hostId: string, door: string, stem: string, record: PlacementRecord): boolean {
    const noted = this.history((h) => h.notePlacement(game, {
      hostId, placedAt: this.o.now(), password: record.password, rounds: record.rounds, roundSeconds: record.roundSeconds,
      door, stem,                                                        // SA-21: a restarted central hands it out again
    }, record.seats));
    if (!noted) return false;
    for (const seat of record.seats) this.knowHeld(game, seat.account, seat.join === 0 ? 0 : 1);   // SA-37 (F1)
    const descriptor = this.o.lobby.descriptor(game);
    if (descriptor && !this.history((h) => h.noteGameDescriptor?.(game, hostId, descriptor))) {
      this.ended(game, 'normal');
      return false;
    }
    return true;
  }

  /** XMAS-START-LIMIT: one host's wait for this placement -- `EVENT_PLACEMENT_WAIT_MS_ADAPTATION` for a Frostroads game, else `PLACEMENT_WAIT_MS`. */
  private waitFor(game: number, p: Pending): number {
    if (p.forge) return PLACEMENT_WAIT_MS;
    const record = this.record(game, p.stem);
    const maps = record?.playlist ?? [p.stem];
    return record?.variants?.some((i) => maps[i]?.toUpperCase() === CROSSROADS_XMAS.stem) ? EVENT_PLACEMENT_WAIT_MS_ADAPTATION : PLACEMENT_WAIT_MS;
  }

  /** The next host in the queue inside the budget, or the local host (null) when none is left. */
  private next(game: number, p: Pending): void {
    if (p.timer) clearTimeout(p.timer);
    p.timer = null;
    p.hostId = null;
    for (;;) {
      const hostId = p.queue.shift();
      const wait = this.waitFor(game, p);                                // XMAS-START-LIMIT: an event game's 16 s, else 8 s
      if (hostId === undefined || this.o.now() - p.started + wait > PLACEMENT_BUDGET_MS) {
        if (hostId !== undefined) p.reasons.push('budget');              // SA-7i's review F5: hosts left unasked, no base refusal
        this.gaveUp(p.lastWhy ?? 'none');                                // LATER 252: once, the last host asked's answer (none asked: none)
        if (p.forge) {                                                    // SA-7i P3: the forge registry decides what follows
          this.o.log({ level: 'info', msg: 'no host placed the forge lobby', game });
          this.finish(game, p, null);
          return;
        }
        if (!this.localTakes(game, p.stem)) {
          this.finish(game, p, null);                                     // SA-7e: settled first, then the game ended
          void this.refuse(game);
          return;
        }
        this.o.log({ level: 'info', msg: 'no host placed the game: the local host', game });
        this.finish(game, p, null);
        return;
      }
      const record = p.forge ?? this.record(game, p.stem);
      if (!record) { this.finish(game, p, null); return; }
      // SA-22's review F1: the queue was made at the start -- a host since filled to central's maximum is passed by
      const free = this.o.directory.freeNow(hostId, this.o.now(), this.gamesOn);
      if (free !== null && free <= 0) { p.reasons.push('cap'); continue; }
      // CMV-5's review F1: a pack lobby's host is sent it only while `forgeQueue` still names it now (its tier and declaration
      // as live at this send); one that fell out is passed over unasked, as a link that will not send ('unsent')
      const packs = p.forge?.forge?.packs;
      if (packs && packs.length > 0 && !this.forgeQueue(p.forge!.forge.archives, packs).includes(hostId)) { p.reasons.push('unsent'); continue; }
      // OT.R282: a host back on the release before since the queue was made would play an opened map's classic round: passed over
      if (openedRespawn(record) && !this.eligibleHosts(p.stem, '', true, false, { hostId, currentRelease: true }).includes(hostId)) { p.reasons.push('unsent'); continue; }
      if (!this.o.directory.send(hostId, { t: 'place', game, record })) { p.reasons.push('unsent'); continue; }   // the review's F5
      p.hostId = hostId;
      p.timer = setTimeout(() => {
        if (this.pending.get(game) !== p || p.hostId !== hostId) return;
        this.o.log({ level: 'info', msg: 'placement unanswered within its wait: the next host', game, hostId });
        p.reasons.push('timeout');                                       // SA-7i's review F5: a silent host refused no base
        p.lastWhy = 'unanswered';                                        // LATER 252
        this.next(game, p);
      }, wait);
      (p.timer as { unref?: () => void }).unref?.();
      return;
    }
  }

  /**
   * SA-7e: a game no host took, with the local host off -- ended on the list (its seats freed, `unseated` and `ended`
   * told as for any end), so the caller's settle reads it gone and answers `{ status: Fail }`. A promise of null. SA-37: a
   * placement whose history was not written is refused the same, its own line logged.
   */
  private refuse(game: number, line: Record<string, unknown> = { level: 'info', msg: 'no host placed the game and no local host: refused' }): Promise<null> {
    this.o.log({ ...line, game });
    this.o.lobby.endGame(game);
    return Promise.resolve(null);
  }

  private finish(game: number, p: Pending, placed: PlacedGame | null): void {
    if (p.timer) clearTimeout(p.timer);
    p.timer = null;
    if (this.pending.get(game) === p) this.pending.delete(game);
    p.done(placed);
  }
}

/** The close of a seat central freed (`bridge.ts` `SEAT_FREED_CLOSE`), carried by `seatFreed`. */
const SEAT_FREED_CODE = 4008;
