import { NO_SEAT_EXTENSION, type ReadSeatExtension } from './seatExtension';
import { validRotation, type MapRotation } from './playlist';
import { MAP_VARIANTS } from '@s2u/archive/mapNames';
import type { HandOver } from './stats/roomResults';
import type { SeatSignals } from './stats/roomResults';
import { NOTICE_LEAD_MAX_MS_ADAPTATION } from './noticeHold';   // LATER 261 (the review's L2): a lead's bound
import type { MatchRecordPart } from './stats/matchRecord';
/**
 * CMV-3 (the community-mods plan, `docs/plans/2026-11-12-community-mods-validation.md`; its import route): the declared-packs
 * contract (`@s2u/creator-contracts` `declared.ts`, CMV-2) re-exported here, so central (`controlLink.ts`) and the host
 * (`link.ts`, `supervisor.ts`), which already import this module by relative path and declare no dependency on the
 * contracts, read a modded host's declaration and a placed forge record's packs by the one shared reader. `@s2u/match`
 * depends on the contracts (its package.json); nothing here changes what the pipe carries.
 */
export {
  checkDeclaredPacks, checkPackRef, DECLARED_CODES, DECLARED_PACKS_MAX_ADAPTATION, readDeclaredPacks, type DeclaredPack, type PackRef,
} from '@s2u/creator-contracts';
import { checkPackRef, DECLARED_PACKS_MAX_ADAPTATION, type PackRef } from '@s2u/creator-contracts';

/**
 * SA-7a (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R6, SA.R13, SA.R18-SA.R21): the **pipe** between
 * a match process (`./main.ts`, one game) and its host's supervisor (SA-7c, `packages/host`). Node's IPC channel of a
 * `fork`ed child, JSON-serialised; one object a message, `{ v: PIPE_VERSION, t, ... }`. The supervisor relays the game
 * families of the control link both ways (`packages/central/src/controlLink.ts`). The supervisor imports this module's
 * parser and types (`packages/host/src/games.ts`, `supervisor.ts`; SA-7c2, the seat's answer 5): one source for the pipe,
 * as the door imports `./limits`.
 *
 * **Product track, an adaptation throughout** (OT.R27: no original had community hosts): the pipe changes nothing a
 * game does. What crosses it is what today's in-process bridge reads from, or writes to, central's services
 * (`packages/central/src/bridge.ts`); each message names the bridge's line it stands for in `./game.ts`.
 *
 * Down (supervisor -> match process): `boot` first (the record, the key document, the issuer: SA.R13, the seat's ruling
 * 8), then any of `keys`, `admit`, `seatFreed`, `seatRefused`, `gameEnded`, `hostChanged`, `worldChanged`,
 * `loadoutChanged`, `ignoreChanged`, `seatsTold`, `drain`, `system` (SA-43c Part 2), `matchRecords` (MS-3). Up: `ready`,
 * `bootFailed`, `status`, `seatHeld`, `seatReleased`, `hostHandOver`, `voteBan`, `roundResult`, `gameClosed`, `replay`,
 * `keysWanted`, `matchRecord` (MS-3).
 *
 * SA-7h (SA.R14): a **standing room's process** (`./standing.ts`) speaks its own few: down `bootStanding` first (the
 * room's key, its host's id, the key document, the issuer), then `keys`, `roomRefused`, `origins` (central's page
 * origins at each later welcome), `drain`; up `standingReady`, `standing` (the room
 * as the host reports it), `roomHeld`, `roomReleased`, `keysWanted`. It never sends a result.
 */

/**
 * The pipe's version: 4 since SA-7h (the standing room's messages); 3 since SA-8b (`roundResult` carries `starts`, the
 * account lists by side); 2 since SA-7c3 (`toldRefresh` names the seat it is for, `account`); 1 was SA-7a's.
 */
export const PIPE_VERSION = 4;

/** SA-7h: a standing room's key, `MP<n>/classic` (the match server's own key for a classic map room; central's `ROOM_KEY`). */
export const STANDING_ROOM_KEY = /^(MP\d{1,2})\/classic$/;

/**
 * SA-7i P3 (SA.R14): a forge lobby's placement record (central's `controlLink.ts` `ForgePlacementRecord`): its game id,
 * its base's stem, and the layout's sha256, length and archives -- the layout itself comes with `bootForge`, as the
 * supervisor fetched and checked it (`host/src/forgeLayout.ts`).
 */
export interface ForgeRecord {
  game: number; map: string;
  /**
   * CMV-3: `packs`, when present -- the packs the layout needs (`layoutPackNeeds`; central emits it from CMV-5), each by its
   * exact identity; the supervisor refuses the placement unless its host declares every one, and this pipe carries it to
   * the child only well-formed (`readForgePacks`). Absent: a pack-free layout, as before.
   */
  forge: { digest: string; bytes: number; archives: string[]; packs?: PackRef[] };
}

/**
 * CMV-3: a forge record's `packs` read off an untrusted member -- a list of at most `DECLARED_PACKS_MAX_ADAPTATION` (64, the
 * record's own bound on `requires`) entries, each a `PackRef` `checkPackRef` takes; fresh copies, in the order given. Null
 * when it is not a list, longer, or any entry is refused: the supervisor answers that `packs:malformed`, and this pipe
 * refuses the whole `bootForge`. An empty list is a list (the supervisor reads it as none).
 */
export function readForgePacks(v: unknown): PackRef[] | null {
  if (!Array.isArray(v) || v.length > DECLARED_PACKS_MAX_ADAPTATION) return null;
  const out: PackRef[] = [];
  for (const r of Array.from(v as unknown[])) {
    if (checkPackRef(r) !== null) return null;
    const ref = r as PackRef;
    out.push({ id: ref.id, version: ref.version, hash: ref.hash });
  }
  return out;
}

/** SA-7i P5: a forge lobby's pre-match as the host reports it (`ForgeGame.state`): every seat, the countdown, the launch. */
export interface ForgeStateWire {
  seats: { id: number; name: string; team: 'seal' | 'terrorist' | null; ready: boolean; host: boolean }[];
  countdown: number | null;
  launched: boolean;
}
/** SA-7i P5: a forge lobby's seat as central's kick reads it: its room id, its account (null ticketless), the creator's, the star's. */
export interface ForgeSeatWire { id: number; account: number | null; creator: boolean; hostSeat: boolean }
/**
 * The SA-7i review's re-check: a placed lobby's host gone or leaving, its seats in join order for central's choice
 * (`forgeGame.ts` `ForgeHostLeft`, read by `forgeSuccessor`): why, the leaving seat's room id (null: no seat held the
 * star), and each seat's room id, account (null ticketless), name, creator's mark and whether it plays.
 */
export interface ForgeHostLeftWire {
  /** The hand-on's number (the redesign's review, F3/F5): central's answer echoes it. */
  seq: number;
  why: 'leave' | 'left'; except: number | null;
  seats: { id: number; account: number | null; name: string; creator: boolean; player: boolean }[];
}

/**
 * MS-3 (MS.R6): the most bytes a match record's part serialises to (UTF-8) -- central's `CONTROL_MAX_MESSAGE_BYTES`
 * (262 144, `controlLink.ts:131`) less 1 KiB for the link's envelope (`v`); `parseUp` refuses a part past it.
 */
export const PIPE_MATCH_RECORD_MAX_BYTES = 262_144 - 1_024;

/** MS-3: the bytes a message serialises to (UTF-8), as the link counts its frames. */
export function utf8Bytes(m: unknown): number {
  return new TextEncoder().encode(JSON.stringify(m)).byteLength;
}

/** SA-7i P3: the longest layout `bootForge` carries (FG.R19's `FORGE_LAYOUT_MAX_BYTES`, 512 KB, as UTF-16 code units at most). */
export const PIPE_FORGE_LAYOUT_MAX = 512 * 1024;

/** SA-7h: a standing room as its process reports it (the host's `ReportedStanding` but its door, which the supervisor adds). */
export interface StandingStatus { room: string; map: string; rules: string; round: number; players: number; spectators: number; seats: number[] }

/** The batch review's F4: the longest `seatRefused` reason the pipe carries (the supervisor cuts central's to it). */
export const PIPE_SEAT_REFUSED_REASON_MAX = 64;

/**
 * SA-43c Part 2: the longest `system` text the pipe carries -- the original's buffer (`FUN_0030dce0`'s 1000 bytes, the
 * page's `SERVER_MESSAGE_BYTES`, which cuts a longer one to "[Server message too long]"); the notices' approved texts
 * are a few dozen characters.
 */
export const PIPE_SYSTEM_TEXT_MAX = 1000;

/** The game's record as central places it (central's `controlLink.ts` `PlacementRecord`, SA.R13). */
export interface PlacementRecord {
  playlist?: string[];
  rotation?: MapRotation;
  game: number;
  map: string;
  rulesSet: number;
  rounds: number;
  roundSeconds: number;
  spectatorSlots: number;
  weaponRestriction: number;
  maxPlayers: number;
  playerSeats: number;
  host: number;
  genericField3: number;
  password: boolean;
  seats: { account: number; name: string; join: 0 | 1 }[];
  /**
   * FF-2 (product track, a browser/server adaptation: the original has no server-owned lobby; plan
   * 2026-10-27-ff-respawn-247-lobby.md FF.R3/FF.R8): an FF lobby's keep-alive flag, as central's record carries it (FF-1,
   * central `controlLink.ts` `PlacementRecord`): `true` or absent. Its `host` is then the system account
   * (`FF_SYSTEM_HOST_ACCOUNT_ADAPTATION`), never a seat.
   */
  ffLobby?: true;
  /**
   * OPL (`docs/plans/2026-11-07-operator-lobby.md`; product track, an operator tool: the original's online had no
   * server-owned game): an operator's lobby's flag, as central's record carries it (central `controlLink.ts`
   * `PlacementRecord`), `true` or absent, never beside `ffLobby`. Its `host` is then the system account, never a seat;
   * the game is kept by central as an FF lobby is (no session master, no close at its last seat, no empty sweep), with
   * no CPUs (`game.ts` `kept`).
   */
  opLobby?: true;
  /**
   * DAY-6 (DAY.R6, `docs/plans/2026-11-23-day-mode.md`; an adaptation, product track): the 0-based positions in
   * `playlist ?? [map]` played as their map's `@s2u/archive` `MAP_VARIANTS` row, as central's record carries them
   * (central `controlLink.ts` `PlacementRecord`, DAY-5b); absent on a plain game's record. `readRecord` refuses a position
   * past the list or naming a map with no row; `game.ts` names each room's (`MatchGame.roomVariant`).
   */
  variants?: number[];
  /**
   * ROOM-BANS (`viewer/src/roomBans.ts` `ROOM_BANS_ADAPTATION`): the game's banned items and grenade limit, as central's
   * record carries them; absent for none. `readRecord` checks the shape alone (`isBansShape`: the supervisor reads this
   * module and loads no item tables); the room re-reads the items (`roomBans`), which drops an unbannable one.
   */
  bans?: { items: number[]; grenades: number };
}

/** ROOM-BANS: a record's bans' shape -- the two keys alone, distinct ascending item ids 1..255, the limit 9, 6 or 3, something set. */
function isBansShape(x: unknown): x is { items: number[]; grenades: number } {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  const keys = Object.keys(x), v = x as { items?: unknown; grenades?: unknown };
  if (keys.length !== 2 || !Array.isArray(v.items) || ![9, 6, 3].includes(v.grenades as number)) return false;
  const items = v.items as unknown[];
  if (!items.every((id, i) => Number.isSafeInteger(id) && (id as number) >= 1 && (id as number) <= 255 && (i === 0 || (id as number) > (items[i - 1] as number)))) return false;
  return items.length > 0 || v.grenades !== 9;
}

/**
 * FF-2 (product track, a browser/server adaptation: the original has no server-owned lobby; plan
 * 2026-10-27-ff-respawn-247-lobby.md FF.R3/FF.R8): the system host account an FF lobby's record names (central's
 * `lobby.ts` `FF_SYSTEM_HOST_ACCOUNT_ADAPTATION`, 0: no stored account, never logs in, never a member) -- read as a
 * record's host only beside `ffLobby: true`; every other record's host is an account id from 1, as before.
 */
export const FF_SYSTEM_HOST_ACCOUNT_ADAPTATION = 0;

/** A side's stored record (central's `SideLoadout`): `profile` null for none. */
export interface SideLoadout { side: 'seal' | 'terrorist'; profile: unknown }

/** A game as the host reports it (central's `ReportedGame`, SA.R21 (b)). */
export interface ReportedGame {
  rotation?: MapRotation;
  game: number; map: string; rules: string; round: number; players: number; spectators: number; launched: boolean; host: number | null; seats: number[];
  /** BOTS-LAND (OT.R81): the CPU seats among `players`, and the match they play -- absent from a game without bots. */
  bots?: number; match?: number;
  /** P537-F1, BTL.R10: the match under way is a bot match (`BotLobby.unranked`), CPUs seated or not -- absent otherwise. */
  unranked?: true;
  /**
   * LOGIN-CRASH (central's `ReportedGame.parked`, `accounts.ts` PARKED_SEAT_NOT_HOLDING_ADAPTATION): the seats parked by
   * their socket's unannounced close (`GameSeat.parked`), a subset of `seats` -- absent when none is.
   */
  parked?: number[];
  /**
   * LCM-3 (the LIVE cards plan, `docs/plans/2026-11-09-live-cards-and-match-pages.md`; product track, an adaptation:
   * central's live view's data, nothing a game does; additive, the pipe's and the control link's versions kept -- an
   * older process omits them and central answers nulls): each seat's side and watcher flag, the match's rounds won per
   * side, its round and the wins it takes, a respawn match's side totals, the playlist's next map and the match's start
   * (`./game.ts` `liveReportOf`).
   */
  roster?: LiveRosterSeat[];
  rounds?: LiveRounds | null;
  respawnScore?: LiveSideTotals | null;
  /** The playlist's next map's stem (central names it); null with no rotation. */
  nextMap?: string | null;
  /** The match's start on the room's clock (epoch ms; `Room.currentMatch().startedAt`), null before its first round. */
  matchStartedAt?: number | null;
}

/** LCM-3: one seat of a game's report -- its account, its side (null: none yet, or a watcher) and whether it watches. */
export interface LiveRosterSeat { seat: number; team: 'seal' | 'terrorist' | null; spectator: boolean }
/** LCM-3: a classic match's rounds -- each side's wins, the round now (0 before the first) and the wins that end it. */
export interface LiveRounds { seal: number; terrorist: number; current: number; toWin: number }
/** LCM-3: a respawn match's side totals. */
export interface LiveSideTotals { seal: number; terrorist: number }

/** What the game knew of a result when the room handed it over (central's `ResultGame`, journaled with it). */
export interface ResultInfo {
  playersAtStart: number;
  password: boolean;
  roundMs?: number;
  roundKills?: Record<string, number>;
  sidesAtStart?: { seal: number; terrorist: number };
  signals?: Record<string, SeatSignals>;
}

/** SA-8b: accounts by side (ascending), as the game seated them. */
export interface SideLists { seal: number[]; terrorist: number[] }

/**
 * SA-8b (SA.R23 (2) as amended at SA-8's step 1): who was seated on each side at the match's start (round 1's), and for a
 * round's result at that round's start -- the lists central counts the players and sides at the start from, each
 * account checked against its ever-held set. Beside `info`, not in it: `ResultInfo` is what central's results worker
 * journals (`ResultGame`), and the comparison rig's journal stays the in-process bridge's.
 */
export interface ResultStarts { match: SideLists; round?: SideLists }

/** Why a game closed on the match process's side. */
/** OBF-4: `update`, a game closed at its match's end while its host's update is pending (`updatePending`; an adaptation). */
export type CloseReason = 'empty' | 'abandoned' | 'host-gone' | 'failed' | 'ended' | 'drain' | 'idle' | 'pipe' | 'update';

/** A seat's told pair after a round, stamped (SA.R20; the seat's ruling 6). */
export interface ToldWire { account: number; rating: number; medal: number; factsSeq: number }

export type DownMessage =
  | { t: 'boot'; record: PlacementRecord; keys: unknown; iss: string; host: string }   // SA-29: the host's own id (the game token's `host`)
  | { t: 'keys'; keys: unknown }
  /**
   * SA-7a (the review's finding 1): `told`, every seat central has in the game, the joiner included, as it holds them now.
   * PSYNC-3: beside its own members it may carry the edition's (`SeatExtension`), kept only as the process's reader answers them.
   */
  | { t: 'admit'; game: number; account: number; name: string; join: 0 | 1; told?: ToldWire[]; /** HS-033: a watcher central would not let in as a player; absent for every other, and from an older central. */ watchOnly?: true }
  | { t: 'seatFreed'; game: number; account: number; close: number }
  | { t: 'seatRefused'; game: number; account: number; reason: string }
  | { t: 'gameEnded'; game: number }
  /**
   * SA-7a: every seat's told pair, before a seat's re-token (its reconnect): the cache refreshed as the bridge re-reads.
   * SA-7c3: `account`, the re-tokened seat's -- a refresh that comes after that seat's hello is told at once (`game.ts`).
   */
  | { t: 'toldRefresh'; game: number; account: number; told: ToldWire[] }
  | { t: 'hostChanged'; game: number; host: number }
  | { t: 'worldChanged'; game: number; genericField3?: number; gameStats?: string; weaponRestriction?: number }
  | { t: 'loadoutChanged'; game: number; account: number; loadouts: SideLoadout[]; factsSeq: number }
  | { t: 'ignoreChanged'; game: number; account: number; ignore: number[]; factsSeq: number }
  /** MODERATION-CORE (LATER 1682): a seated account's chat gate (central's `muteChanged`). Additive: the version kept; an older process reads it as malformed and logs it. */
  | { t: 'muteChanged'; game: number; account: number; muted: boolean }
  | { t: 'seatsTold'; game: number; match: { serial: number; startedAt: number }; round: number; told: ToldWire[] }
  | { t: 'drain' }
  /**
   * SA-43c RESTART-NOTICE, Part 2 (an adaptation of the transport): the host's restart notice, told by the process to
   * every connection of its rooms (`MatchServer.tellSystem`) as the room's `system` event, the page's server system
   * message (RT_MSG_SERVER_SYSTEM_MESSAGE, research 345); a game's, a standing room's and a forge lobby's process alike.
   * Additive: the version kept (the forge's precedent); an older process reads it as malformed and logs it. LATER 261:
   * `restartAt`, a lead's restart (epoch ms, a positive safe integer, at most `NOTICE_LEAD_MAX_MS_ADAPTATION` past the
   * reader's clock), for the rooms to keep it and tell each later
   * welcome the minutes left (`notices.ts` `noticeHeldAt`); absent for the "now". Additive again: a process before it
   * reads `severity` and `text` only.
   */
  | { t: 'system'; severity: number; text: string; restartAt?: number }
  /** SA-7h: a standing room's boot, and central's refusal of an account's hold there. */
  | { t: 'bootStanding'; room: string; host: string; keys: unknown; iss: string }
  | { t: 'roomRefused'; room: string; account: number; reason: string }
  /** SA-7h (the review's F3): central's page origins, at each welcome after the first (the door's `allow` at the same time). */
  | { t: 'origins'; origins: string[] }
  /** SA-7i P3: a forge process's boot -- its record, the layout's JSON, central's keys, the issuer, the host's own id. */
  | { t: 'bootForge'; record: ForgeRecord; layout: string; keys: unknown; iss: string; host: string }
  /**
   * SA-7i P5: central's kick, the last review's F2: the seat by its room id, judged by the host's driver (`own`: the
   * accounts central counts as the host's own), answered `forgeKicked` under its `req`; and the host's LEAVE.
   */
  | { t: 'forgeKick'; game: number; req: number; seat: number; account: number | null; own: number[] }   // the re-check: its target's account
  | { t: 'forgeLeave'; game: number }
  /**
   * The review's re-check: central's answer to hand-on `seq` -- the chosen seat by its room id and its account (F4: the
   * host hands to that account even when the seat has gone), or both null: none to take it.
   */
  | { t: 'forgeHandOn'; game: number; seq: number; seat: number | null; account: number | null }
  /** The whole row's N2: activity central saw (a password changed): the lobby's idle clock restarted on its host. */
  | { t: 'forgeActive'; game: number }                                              // the whole row's N2: a password changed, activity
  /** The last re-check: a placed lobby's lock, state pushed whole (on every change and every welcome), applied by a newer `rev`. */
  | ({ t: 'forgeLock'; game: number } & ForgeLockWire)
  /**
   * OBF-4 (OBF.R4; product track, an adaptation of the transport): whether this host's update is pending -- the supervisor's
   * welcome names a release of central's that is not the host's own (central's `Placement.hostLags`, FF-7's test for its
   * bot lobbies) -- told to each game's process at a welcome that changes it and after a boot while it holds. The game
   * closes at its match's end while it is true (`MatchGame.updatePending`). Additive: the version kept (`system`'s
   * precedent); a process before it reads it as malformed and logs it.
   */
  | { t: 'updatePending'; pending: boolean }
  /**
   * MS-3 (MS.R4; product track, an adaptation of the transport): central's hello advertised `matchRecords: true` -- the
   * supervisor tells a game's process so right after its boot, and the game then sends each match's record up
   * (`matchRecord`). Additive: the version kept (`updatePending`'s precedent); a process before it reads it as malformed
   * and logs it, and sends nothing.
   */
  | { t: 'matchRecords' }
  /**
   * SEAT_CLAIM_ADAPTATION (a service adaptation with no original; product track, an adaptation of the transport): whether
   * central's welcome advertises `seatClaims: true` (it takes `seatPlaying`) -- the supervisor tells a game's process so
   * right after its boot while it does, and every game's process again when a welcome changes it (`updatePending`'s
   * rule); the game's room takes a watcher's claim only while it holds (`MatchGame.centralSeatClaims`). Additive: the
   * version kept; a process before it reads it as malformed and logs it.
   */
  | { t: 'seatClaims'; on: boolean };

export type UpMessage =
  | { t: 'ready'; game: number; port: number }
  | { t: 'bootFailed'; game: number; reason: string }
  | { t: 'status'; game: ReportedGame }
  | { t: 'seatHeld'; game: number; account: number }
  | { t: 'seatReleased'; game: number; account: number; left: boolean }
  | { t: 'hostHandOver'; game: number; host: number }
  | { t: 'voteBan'; game: number; account: number }
  /**
   * SEAT_CLAIM_ADAPTATION (a service adaptation with no original; the owner's word, 2026-11-24): a seat the room's queue
   * made a player (`RoomOptions.onPromoted`: a watcher's claim, or a playing joiner past the players), for central's
   * record of the game (`Placement.seatPlaying`).
   */
  | { t: 'seatPlaying'; game: number; account: number }
  | { t: 'roundResult'; game: number; result: HandOver; info: ResultInfo; starts?: ResultStarts }
  | { t: 'gameClosed'; game: number; reason: CloseReason }
  | { t: 'replay'; game: number; id: string }
  | { t: 'keysWanted'; kid: string }
  /** SA-7h: a standing room's process -- it listens, its room's state, an account's seat held and released by the room's key. */
  | { t: 'standingReady'; room: string; port: number }
  | { t: 'standing'; room: StandingStatus }
  | { t: 'roomHeld'; room: string; account: number }
  | { t: 'roomReleased'; room: string; account: number; left: boolean }
  /** SA-7i P5: a forge lobby's state (the review's re-check: with the hand-on pending, if any); its host gone or leaving. */
  | { t: 'forgeStatus'; game: number; players: number; spectators: number; launched: boolean; state: ForgeStateWire; seats: ForgeSeatWire[]; pending: ForgeHostLeftWire | null; handed: number }
  | ({ t: 'forgeHostLeft'; game: number } & ForgeHostLeftWire)
  /** The last review's F2: the host driver's judgment of central's kick `req` (its seat's account: the bar's). */
  | { t: 'forgeKicked'; game: number; req: number; answer: 'ok' | 'seat' | 'self'; account: number | null }
  /** The last re-check: the host's lock now -- its `rev` and the accounts seated at its lock (central admits exactly those). */
  | { t: 'forgeLocked'; game: number; rev: number; seated: number[] }
  /**
   * MS-3 (MS.R4, MS.R6): one part of a match's record (`./stats/matchRecord`), sent only by a process told `matchRecords`;
   * at most `PIPE_MATCH_RECORD_MAX_BYTES` serialised. Additive: the version kept.
   */
  | MatchRecordPart;

export type DownType = DownMessage['t'];
export type UpType = UpMessage['t'];
export const DOWN_TYPES: readonly DownType[] = [
  'boot', 'keys', 'admit', 'seatFreed', 'seatRefused', 'gameEnded', 'toldRefresh', 'hostChanged', 'worldChanged', 'loadoutChanged', 'ignoreChanged', 'seatsTold', 'drain', 'system',
  'bootStanding', 'roomRefused', 'origins', 'bootForge', 'forgeKick', 'forgeLeave', 'forgeHandOn', 'forgeActive', 'forgeLock',
  'updatePending', 'matchRecords', 'seatClaims', 'muteChanged',
];
export const UP_TYPES: readonly UpType[] = [
  'ready', 'bootFailed', 'status', 'seatHeld', 'seatReleased', 'hostHandOver', 'voteBan', 'seatPlaying', 'roundResult', 'gameClosed', 'replay', 'keysWanted',
  'standingReady', 'standing', 'roomHeld', 'roomReleased', 'forgeStatus', 'forgeHostLeft', 'forgeKicked', 'forgeLocked',
  'matchRecord',
];
export const CLOSE_REASONS: readonly CloseReason[] = ['empty', 'abandoned', 'host-gone', 'failed', 'ended', 'drain', 'idle', 'pipe', 'update'];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1;
const isInt = (n: unknown): n is number => Number.isSafeInteger(n);
const isSeq = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const isText = (s: unknown, max = 256): s is string => typeof s === 'string' && s.length <= max;
/** SA-43c Part 2: a system message's severity, the transport's byte (research 345 section 1). */
const isSeverity = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= 255;
const isJoin = (j: unknown): j is 0 | 1 => j === 0 || j === 1;
const isSide = (s: unknown): s is 'seal' | 'terrorist' => s === 'seal' || s === 'terrorist';
/** SA-7h: a standing room's key. */
const isRoom = (r: unknown): r is string => typeof r === 'string' && STANDING_ROOM_KEY.test(r);

/** LCM-3: a side's total or a count on the live report -- bounded as the control link bounds it (central `controlLink.ts`). */
const isLiveTotal = (n: unknown): n is number => Number.isSafeInteger(n) && Math.abs(n as number) <= 1_000_000;

/**
 * LCM-3: a status's live fields, copied member by member -- each optional (an older process omits it); `{}` when none is
 * sent, null when one is malformed (the message refused). A roster's seats are the status's own `seats`.
 */
function readLiveReport(g: Record<string, unknown>): Pick<ReportedGame, 'roster' | 'rounds' | 'respawnScore' | 'nextMap' | 'matchStartedAt'> | null {
  const out: Pick<ReportedGame, 'roster' | 'rounds' | 'respawnScore' | 'nextMap' | 'matchStartedAt'> = {};
  if (g.roster !== undefined) {
    const seats = g.seats as unknown[];
    if (!Array.isArray(g.roster) || !g.roster.every((r) => isObject(r) && isId(r.seat) && seats.includes(r.seat)
      && (r.team === null || isSide(r.team)) && typeof r.spectator === 'boolean')) return null;
    out.roster = (g.roster as LiveRosterSeat[]).map((r) => ({ seat: r.seat, team: r.team, spectator: r.spectator }));
  }
  if (g.rounds !== undefined) {
    const r = g.rounds;
    if (r !== null && !(isObject(r) && isSeq(r.seal) && isSeq(r.terrorist) && isSeq(r.current) && isSeq(r.toWin))) return null;
    out.rounds = r === null ? null : { seal: r.seal as number, terrorist: r.terrorist as number, current: r.current as number, toWin: r.toWin as number };
  }
  if (g.respawnScore !== undefined) {
    const r = g.respawnScore;
    if (r !== null && !(isObject(r) && isLiveTotal(r.seal) && isLiveTotal(r.terrorist))) return null;
    out.respawnScore = r === null ? null : { seal: r.seal as number, terrorist: r.terrorist as number };
  }
  if (g.nextMap !== undefined) {
    if (g.nextMap !== null && !(typeof g.nextMap === 'string' && /^[A-Za-z0-9_]{1,16}$/.test(g.nextMap))) return null;
    out.nextMap = g.nextMap as string | null;
  }
  if (g.matchStartedAt !== undefined) {
    if (g.matchStartedAt !== null && !isSeq(g.matchStartedAt)) return null;
    out.matchStartedAt = g.matchStartedAt as number | null;
  }
  return out;
}
/** SA-7h (the review's F2): a host's id (RFC 7638's thumbprint, base64url: 43 characters), as the room token names it. */
const isHostId = (h: unknown): h is string => typeof h === 'string' && /^[A-Za-z0-9_-]{43}$/.test(h);

/** SA-8b: an account's id in a start list -- a stored account's from 1, or a guest's, negative (central's `guestId.ts`); never 0. */
const isAccount = (n: unknown): n is number => Number.isSafeInteger(n) && n !== 0;
const isAccounts = (a: unknown): a is number[] => Array.isArray(a) && a.length <= 256 && a.every(isAccount);

/** SA-8b: a side's lists (`SideLists`), copied; null when malformed. */
function readSides(x: unknown): SideLists | null {
  if (!isObject(x) || !isAccounts(x.seal) || !isAccounts(x.terrorist)) return null;
  return { seal: [...x.seal], terrorist: [...x.terrorist] };
}

function readRecord(r: unknown): PlacementRecord | null {
  if (!isObject(r)) return null;
  const ints = ['rulesSet', 'rounds', 'roundSeconds', 'spectatorSlots', 'weaponRestriction', 'maxPlayers', 'playerSeats', 'genericField3'] as const;
  // FF-2 (FF.R3): a flagged record's host is the system account (0) and nothing else -- a player named as its host would
  // hold the host's controls while the status says none, and `hostGone` could close the lobby (review F1); an unflagged
  // record's host is an account id from 1, as before
  if (r.playlist !== undefined && (!Array.isArray(r.playlist) || r.playlist.length < 1 || r.playlist.length > 32 || !r.playlist.every(x => typeof x === 'string' && /^MP[0-9]{1,2}$/.test(x)))) return null;
  if (r.rotation !== undefined && (!validRotation(r.rotation, Array.isArray(r.playlist) ? r.playlist.length : 1) || ((r.playlist as string[] | undefined) ?? [r.map])[r.rotation.index] !== r.map)) return null;
  const ff = r.ffLobby === true;
  const op = r.opLobby === true;                                         // OPL: an operator's lobby, never an FF lobby too
  if (ff && op) return null;
  const host = ff || op ? r.host === FF_SYSTEM_HOST_ACCOUNT_ADAPTATION : isId(r.host);
  if (!isId(r.game) || typeof r.map !== 'string' || !/^[A-Z0-9_]{1,16}$/i.test(r.map) || !host || typeof r.password !== 'boolean') return null;
  if (!ints.every((k) => isInt(r[k]))) return null;
  if (!Array.isArray(r.seats) || !r.seats.every((s) => isObject(s) && isId(s.account) && isText(s.name, 64) && isJoin(s.join))) return null;
  // DAY-6 (DAY.R6): distinct positions in the play list, each naming a map on the variant table; any other list refuses the record
  const maps = (r.playlist as string[] | undefined) ?? [r.map.toUpperCase()];
  if (r.variants !== undefined && (!Array.isArray(r.variants) || r.variants.length < 1 || new Set(r.variants).size !== r.variants.length
    || !r.variants.every((p) => Number.isSafeInteger(p) && p >= 0 && p < maps.length && MAP_VARIANTS.some((v) => v.stem === maps[p as number]!.toUpperCase())))) return null;
  if (r.bans !== undefined && !isBansShape(r.bans)) return null;      // ROOM-BANS: a malformed one refuses the record
  return {
    ...(Array.isArray(r.playlist) ? { playlist: [...r.playlist as string[]] } : {}),
    ...(validRotation(r.rotation) ? { rotation: { ...r.rotation } } : {}),
    game: r.game, map: r.map.toUpperCase(), rulesSet: r.rulesSet as number, rounds: r.rounds as number, roundSeconds: r.roundSeconds as number,
    spectatorSlots: r.spectatorSlots as number, weaponRestriction: r.weaponRestriction as number, maxPlayers: r.maxPlayers as number,
    playerSeats: r.playerSeats as number, host: r.host as number, genericField3: r.genericField3 as number, password: r.password,
    seats: (r.seats as { account: number; name: string; join: 0 | 1 }[]).map((s) => ({ account: s.account, name: s.name, join: s.join })),
    ...(ff ? { ffLobby: true as const } : {}),                              // FF-2 (FF.R3): the flag kept, absent otherwise
    ...(op ? { opLobby: true as const } : {}),                              // OPL: the flag kept, absent otherwise
    ...(Array.isArray(r.variants) ? { variants: [...r.variants as number[]] } : {}),   // DAY-6: absent on an unflagged record
    ...(isBansShape(r.bans) ? { bans: { items: [...r.bans.items], grenades: r.bans.grenades } } : {}),   // ROOM-BANS: absent for none
  };
}

function readLoadouts(l: unknown): SideLoadout[] | null {
  if (!Array.isArray(l) || !l.every((x) => isObject(x) && isSide(x.side))) return null;
  return (l as Record<string, unknown>[]).map((x) => ({ side: x.side as 'seal' | 'terrorist', profile: x.profile ?? null }));
}

/** Told pairs, each stamped; null for anything malformed. */
function readTold(l: unknown): ToldWire[] | null {
  if (!Array.isArray(l)) return null;
  const told: ToldWire[] = [];
  for (const t of l as unknown[]) {
    if (!isObject(t) || !isId(t.account) || !isInt(t.rating) || !isInt(t.medal) || !isSeq(t.factsSeq)) return null;
    told.push({ account: t.account, rating: t.rating, medal: t.medal, factsSeq: t.factsSeq });
  }
  return told;
}

/**
 * A message down the pipe, checked; null for anything malformed (the caller logs it and ignores it). `now`, the reader's
 * clock (the wall clock by default): LATER 261's bound on a `system`'s `restartAt` (the review's L2). PSYNC-3: `extension`,
 * the edition's reader of an admit (`edition.ts` `seatExtension`); without one what an admit adds is dropped, as any member
 * the parser does not know.
 */
export function parseDown(m: unknown, now: number = Date.now(), extension: ReadSeatExtension = NO_SEAT_EXTENSION): DownMessage | null {
  if (!isObject(m) || m.v !== PIPE_VERSION || typeof m.t !== 'string') return null;
  switch (m.t) {
    case 'boot': {
      const record = readRecord(m.record);
      return record && typeof m.iss === 'string' && isHostId(m.host) && m.keys !== undefined ? { t: 'boot', record, keys: m.keys, iss: m.iss, host: m.host } : null;
    }
    case 'keys': return m.keys !== undefined ? { t: 'keys', keys: m.keys } : null;
    case 'admit': {
      if (!isId(m.game) || !isId(m.account) || !isText(m.name, 64) || !isJoin(m.join)) return null;
      const watch = m.watchOnly === true ? { watchOnly: true as const } : {};   // HS-033: exactly true, else absent
      const added = extension(m);                                         // the edition's; the seat's own members stand over it
      if (m.told === undefined) return { ...added, t: 'admit', game: m.game, account: m.account, name: m.name, join: m.join, ...watch };
      const told = readTold(m.told);
      return told ? { ...added, t: 'admit', game: m.game, account: m.account, name: m.name, join: m.join, told, ...watch } : null;
    }
    case 'seatFreed': return isId(m.game) && isId(m.account) && isInt(m.close) ? { t: 'seatFreed', game: m.game, account: m.account, close: m.close } : null;
    case 'muteChanged': return isId(m.game) && isId(m.account) && typeof m.muted === 'boolean' ? { t: 'muteChanged', game: m.game, account: m.account, muted: m.muted } : null;
    case 'seatRefused': return isId(m.game) && isId(m.account) && isText(m.reason, PIPE_SEAT_REFUSED_REASON_MAX) ? { t: 'seatRefused', game: m.game, account: m.account, reason: m.reason } : null;
    case 'gameEnded': return isId(m.game) ? { t: 'gameEnded', game: m.game } : null;
    case 'toldRefresh': {
      const told = readTold(m.told);
      return isId(m.game) && isId(m.account) && told ? { t: 'toldRefresh', game: m.game, account: m.account, told } : null;
    }
    case 'hostChanged': return isId(m.game) && isId(m.host) ? { t: 'hostChanged', game: m.game, host: m.host } : null;
    case 'worldChanged': {
      if (!isId(m.game)) return null;
      if (m.genericField3 !== undefined && !isInt(m.genericField3)) return null;
      if (m.gameStats !== undefined && !(typeof m.gameStats === 'string' && /^(?:[0-9a-f]{2}){0,512}$/i.test(m.gameStats))) return null;
      if (m.weaponRestriction !== undefined && !isInt(m.weaponRestriction)) return null;
      return {
        t: 'worldChanged', game: m.game, ...(m.genericField3 !== undefined ? { genericField3: m.genericField3 as number } : {}),
        ...(m.gameStats !== undefined ? { gameStats: m.gameStats as string } : {}), ...(m.weaponRestriction !== undefined ? { weaponRestriction: m.weaponRestriction as number } : {}),
      };
    }
    case 'loadoutChanged': {
      const loadouts = readLoadouts(m.loadouts);
      return isId(m.game) && isId(m.account) && loadouts && isSeq(m.factsSeq) ? { t: 'loadoutChanged', game: m.game, account: m.account, loadouts, factsSeq: m.factsSeq } : null;
    }
    case 'ignoreChanged':
      return isId(m.game) && isId(m.account) && Array.isArray(m.ignore) && m.ignore.every(isId) && isSeq(m.factsSeq)
        ? { t: 'ignoreChanged', game: m.game, account: m.account, ignore: [...m.ignore as number[]], factsSeq: m.factsSeq } : null;
    case 'seatsTold': {
      const match = m.match;
      if (!isId(m.game) || !isObject(match) || !isInt(match.serial) || !isInt(match.startedAt) || !isInt(m.round)) return null;
      const told = readTold(m.told);
      if (!told) return null;
      return { t: 'seatsTold', game: m.game, match: { serial: match.serial, startedAt: match.startedAt }, round: m.round, told };
    }
    case 'drain': return { t: 'drain' };
    case 'updatePending': return typeof m.pending === 'boolean' ? { t: 'updatePending', pending: m.pending } : null;   // OBF-4
    case 'matchRecords': return { t: 'matchRecords' };                                                                  // MS-3
    case 'seatClaims': return typeof m.on === 'boolean' ? { t: 'seatClaims', on: m.on } : null;                        // SEAT_CLAIM_ADAPTATION
    case 'system':
      // LATER 261: `restartAt` absent, or a positive safe integer (epoch ms) at most NOTICE_LEAD_MAX_MS_ADAPTATION past the
      // reader's clock (the review's L2: the message carries no `at`); anything else refuses the message
      if (m.restartAt !== undefined && !(isId(m.restartAt) && m.restartAt - now <= NOTICE_LEAD_MAX_MS_ADAPTATION)) return null;
      return isSeverity(m.severity) && isText(m.text, PIPE_SYSTEM_TEXT_MAX)
        ? { t: 'system', severity: m.severity, text: m.text, ...(m.restartAt !== undefined ? { restartAt: m.restartAt as number } : {}) } : null;
    case 'bootStanding':
      return isRoom(m.room) && isHostId(m.host) && typeof m.iss === 'string' && m.keys !== undefined ? { t: 'bootStanding', room: m.room, host: m.host, keys: m.keys, iss: m.iss } : null;
    case 'bootForge': {
      const r = m.record;
      if (!isObject(r) || !isId(r.game) || typeof r.map !== 'string' || !/^[A-Z0-9_]{1,16}$/i.test(r.map) || !isObject(r.forge)) return null;
      const f = r.forge;
      if (typeof f.digest !== 'string' || !/^[0-9a-f]{64}$/.test(f.digest) || !isSeq(f.bytes)) return null;
      if (!Array.isArray(f.archives) || f.archives.length === 0 || f.archives.length > 256 || !f.archives.every((a) => typeof a === 'string' && /^[A-Z0-9_]{1,16}$/i.test(a))) return null;
      if (typeof m.layout !== 'string' || m.layout.length > PIPE_FORGE_LAYOUT_MAX || typeof m.iss !== 'string' || m.keys === undefined || !isHostId(m.host)) return null;
      // CMV-3: the packs the record names, copied when well-formed; a malformed list refuses the message
      const packs = f.packs === undefined ? undefined : readForgePacks(f.packs);
      if (packs === null) return null;
      return {
        t: 'bootForge', record: { game: r.game, map: r.map, forge: { digest: f.digest, bytes: f.bytes, archives: [...f.archives as string[]], ...(packs ? { packs } : {}) } },
        layout: m.layout, keys: m.keys, iss: m.iss, host: m.host,
      };
    }
    case 'forgeKick':
      return isId(m.game) && isId(m.req) && isSeq(m.seat) && (m.account === null || isForgeAccount(m.account)) && Array.isArray(m.own) && m.own.length <= 8 && m.own.every(isForgeAccount)
        ? { t: 'forgeKick', game: m.game, req: m.req, seat: m.seat, account: m.account as number | null, own: [...m.own as number[]] } : null;
    case 'forgeLeave': return isId(m.game) ? { t: 'forgeLeave', game: m.game } : null;
    case 'forgeActive': return isId(m.game) ? { t: 'forgeActive', game: m.game } : null;
    case 'forgeLock': { const k = readForgeLock(m); return isId(m.game) && k ? { t: 'forgeLock', game: m.game, ...k } : null; }
    case 'forgeHandOn': {
      const none = m.seat === null && m.account === null, some = isSeq(m.seat) && isForgeAccount(m.account);
      return isId(m.game) && isId(m.seq) && (none || some) ? { t: 'forgeHandOn', game: m.game, seq: m.seq, seat: m.seat as number | null, account: m.account as number | null } : null;
    }
    case 'origins':
      return Array.isArray(m.origins) && m.origins.length <= 64 && m.origins.every((x) => isText(x, 256)) ? { t: 'origins', origins: [...m.origins as string[]] } : null;
    case 'roomRefused':
      return isRoom(m.room) && isId(m.account) && isText(m.reason, PIPE_SEAT_REFUSED_REASON_MAX) ? { t: 'roomRefused', room: m.room, account: m.account, reason: m.reason } : null;
    default: return null;
  }
}

/** SA-7i P5: an account's id as the forge names it: a stored account's from 1, an OT.R55 guest's negative; never 0. */
const isForgeAccount = (n: unknown): n is number => Number.isSafeInteger(n) && n !== 0;

/** SA-7i P5: a forge lobby's pre-match and seats as reported, copied; null when malformed. */
export function readForgeState(x: unknown): ForgeStateWire | null {
  if (!isObject(x) || !Array.isArray(x.seats) || x.seats.length > 64 || !(x.countdown === null || (typeof x.countdown === 'number' && Number.isFinite(x.countdown))) || typeof x.launched !== 'boolean') return null;
  const seats: ForgeStateWire['seats'] = [];
  for (const s of x.seats as unknown[]) {
    if (!isObject(s) || !isSeq(s.id) || !isText(s.name, 64) || s.name === '' || !(s.team === null || isSide(s.team)) || typeof s.ready !== 'boolean' || typeof s.host !== 'boolean') return null;
    seats.push({ id: s.id, name: s.name, team: s.team as 'seal' | 'terrorist' | null, ready: s.ready, host: s.host });
  }
  return { seats, countdown: x.countdown as number | null, launched: x.launched };
}
/**
 * The review's re-check: a host's report of its seats for central's choice, copied (only its own keys); undefined when
 * malformed (`null` is a status's "nothing pending").
 */
export function readForgeHostLeft(x: unknown): ForgeHostLeftWire | undefined {
  if (!isObject(x) || !isId(x.seq) || (x.why !== 'leave' && x.why !== 'left') || !(x.except === null || isSeq(x.except)) || !Array.isArray(x.seats) || x.seats.length > 64) return undefined;
  const seats: ForgeHostLeftWire['seats'] = [];
  for (const s of x.seats as unknown[]) {
    if (!isObject(s) || !isSeq(s.id) || !(s.account === null || isForgeAccount(s.account)) || !isText(s.name, 64) || s.name === ''
      || typeof s.creator !== 'boolean' || typeof s.player !== 'boolean') return undefined;
    seats.push({ id: s.id, account: s.account as number | null, name: s.name, creator: s.creator, player: s.player });
  }
  return { seq: x.seq, why: x.why, except: x.except as number | null, seats };
}

/** The last review's F2: a kick's judgment as the host sends it up, copied; null when malformed. */
export function readForgeKicked(x: unknown): { req: number; answer: 'ok' | 'seat' | 'self'; account: number | null } | null {
  if (!isObject(x) || !isId(x.req) || (x.answer !== 'ok' && x.answer !== 'seat' && x.answer !== 'self') || !(x.account === null || isForgeAccount(x.account))) return null;
  return { req: x.req, answer: x.answer, account: x.account as number | null };
}

/**
 * The last re-check: a placed lobby's lock as central pushes it whole -- small and bounded (the re-check's F4: an
 * account's admission rides in its token, so no list grows with the lobby).
 */
export interface ForgeLockWire { rev: number; locked: boolean; epoch: number }

/** The last re-check: a lock pushed whole, copied; null when malformed. */
export function readForgeLock(x: unknown): ForgeLockWire | null {
  if (!isObject(x) || !isId(x.rev) || typeof x.locked !== 'boolean' || !isSeq(x.epoch)) return null;
  return { rev: x.rev, locked: x.locked, epoch: x.epoch };
}

/** The last re-check: a lock's answer as the host sends it up -- its rev, the accounts seated at it; null when malformed. */
export function readForgeLocked(x: unknown): { rev: number; seated: number[] } | null {
  if (!isObject(x) || !isId(x.rev) || !Array.isArray(x.seated) || x.seated.length > 64 || !x.seated.every(isForgeAccount)) return null;
  return { rev: x.rev, seated: [...x.seated as number[]] };
}

export function readForgeSeats(x: unknown): ForgeSeatWire[] | null {
  if (!Array.isArray(x) || x.length > 64) return null;
  const out: ForgeSeatWire[] = [];
  for (const s of x as unknown[]) {
    if (!isObject(s) || !isSeq(s.id) || !(s.account === null || isForgeAccount(s.account)) || typeof s.creator !== 'boolean' || typeof s.hostSeat !== 'boolean') return null;
    out.push({ id: s.id, account: s.account as number | null, creator: s.creator, hostSeat: s.hostSeat });
  }
  return out;
}

/** SA-7h: a standing room's status, copied; null when malformed (its map is its key's, its seats accounts from 1). */
function readStanding(r: unknown): StandingStatus | null {
  if (!isObject(r) || !isRoom(r.room) || r.map !== STANDING_ROOM_KEY.exec(r.room)![1] || r.rules !== 'classic') return null;
  if (!isSeq(r.round) || !isSeq(r.players) || !isSeq(r.spectators) || !Array.isArray(r.seats) || r.seats.length > 256 || !r.seats.every(isId)) return null;
  return { room: r.room, map: r.map as string, rules: 'classic', round: r.round, players: r.players, spectators: r.spectators, seats: [...r.seats as number[]] };
}

/** A message up the pipe, checked (the supervisor's read, SA-7c; the tests'); null for anything malformed. */
export function parseUp(m: unknown): UpMessage | null {
  if (!isObject(m) || m.v !== PIPE_VERSION || typeof m.t !== 'string') return null;
  switch (m.t) {
    // SA-35 (the release review's H1): a port the door can route, from 1, as the standing room's (`door.ts` `route` throws below it)
    case 'ready': return isId(m.game) && isInt(m.port) && (m.port as number) >= 1 && (m.port as number) <= 65535 ? { t: 'ready', game: m.game, port: m.port as number } : null;
    case 'bootFailed': return isId(m.game) && isText(m.reason, 128) ? { t: 'bootFailed', game: m.game, reason: m.reason } : null;
    case 'status': {
      const g = m.game;
      if (!isObject(g) || !isId(g.game) || typeof g.map !== 'string' || typeof g.rules !== 'string' || !isInt(g.round) || !isInt(g.players)
        || !isInt(g.spectators) || typeof g.launched !== 'boolean' || !(g.host === null || isId(g.host)) || !Array.isArray(g.seats) || !g.seats.every(isId)) return null;
      // BOTS-LAND (OT.R81): the CPU seats among the players and the match under way, when sent (a count each).
      if (g.bots !== undefined && !(isInt(g.bots) && g.bots >= 0 && g.bots <= g.players)) return null;
      if (g.match !== undefined && !(isInt(g.match) && g.match >= 0)) return null;
      if (g.unranked !== undefined && g.unranked !== true) return null;                                   // P537-F1, BTL.R10
      if (g.parked !== undefined && !(Array.isArray(g.parked) && g.parked.every((a) => isId(a) && (g.seats as unknown[]).includes(a)))) return null;   // LOGIN-CRASH
      if (g.rotation !== undefined && !validRotation(g.rotation)) return null;
      const live = readLiveReport(g);                                                                     // LCM-3
      if (live === null) return null;
      return { t: 'status', game: { game: g.game, map: g.map, rules: g.rules, round: g.round, players: g.players, spectators: g.spectators, launched: g.launched, host: g.host as number | null, seats: [...g.seats as number[]],
        ...(validRotation(g.rotation) ? { rotation: { ...g.rotation } } : {}),
        ...(g.bots !== undefined ? { bots: g.bots as number } : {}), ...(g.match !== undefined ? { match: g.match as number } : {}),
        ...(g.unranked === true ? { unranked: true as const } : {}),
        ...(Array.isArray(g.parked) && g.parked.length > 0 ? { parked: [...g.parked as number[]] } : {}), ...live } };
    }
    case 'seatHeld': return isId(m.game) && isId(m.account) ? { t: 'seatHeld', game: m.game, account: m.account } : null;
    case 'seatReleased': return isId(m.game) && isId(m.account) && typeof m.left === 'boolean' ? { t: 'seatReleased', game: m.game, account: m.account, left: m.left } : null;
    case 'hostHandOver': return isId(m.game) && isId(m.host) ? { t: 'hostHandOver', game: m.game, host: m.host } : null;
    case 'voteBan': return isId(m.game) && isId(m.account) ? { t: 'voteBan', game: m.game, account: m.account } : null;
    case 'seatPlaying': return isId(m.game) && isId(m.account) ? { t: 'seatPlaying', game: m.game, account: m.account } : null;
    case 'roundResult': {
      if (!isId(m.game) || !isObject(m.result) || (m.result.kind !== 'round' && m.result.kind !== 'match') || !isObject(m.info)) return null;
      // SA-8b: the start lists, when sent, read whole (a list of account ids a side; the round's optional)
      let starts: ResultStarts | undefined;
      if (m.starts !== undefined) {
        const s = m.starts;
        const match = isObject(s) ? readSides(s.match) : null;
        const round = isObject(s) && s.round !== undefined ? readSides(s.round) : undefined;
        if (!match || round === null) return null;
        starts = { match, ...(round ? { round } : {}) };
      }
      return { t: 'roundResult', game: m.game, result: m.result as unknown as HandOver, info: m.info as unknown as ResultInfo, ...(starts ? { starts } : {}) };
    }
    case 'gameClosed': return isId(m.game) && (CLOSE_REASONS as readonly unknown[]).includes(m.reason) ? { t: 'gameClosed', game: m.game, reason: m.reason as CloseReason } : null;
    case 'replay': return isId(m.game) && typeof m.id === 'string' && /^[0-9a-f]{1,64}$/.test(m.id) ? { t: 'replay', game: m.game, id: m.id } : null;
    case 'keysWanted': return isText(m.kid, 128) && m.kid.length > 0 ? { t: 'keysWanted', kid: m.kid } : null;
    case 'standingReady':
      return isRoom(m.room) && isInt(m.port) && (m.port as number) >= 1 && (m.port as number) <= 65535 ? { t: 'standingReady', room: m.room, port: m.port as number } : null;
    case 'standing': { const room = readStanding(m.room); return room ? { t: 'standing', room } : null; }
    case 'forgeStatus': {
      const state = readForgeState(m.state), seats = readForgeSeats(m.seats);
      const pending = m.pending === null ? null : readForgeHostLeft(m.pending);
      if (!isId(m.game) || !isSeq(m.players) || !isSeq(m.spectators) || typeof m.launched !== 'boolean' || !state || !seats || pending === undefined || !isSeq(m.handed)) return null;
      return { t: 'forgeStatus', game: m.game, players: m.players, spectators: m.spectators, launched: m.launched, state, seats, pending, handed: m.handed };
    }
    case 'forgeKicked': { const k = readForgeKicked(m); return isId(m.game) && k ? { t: 'forgeKicked', game: m.game, ...k } : null; }
    case 'forgeLocked': { const k = readForgeLocked(m); return isId(m.game) && k ? { t: 'forgeLocked', game: m.game, ...k } : null; }
    case 'forgeHostLeft': {
      const left = readForgeHostLeft(m);
      return isId(m.game) && left ? { t: 'forgeHostLeft', game: m.game, ...left } : null;
    }
    case 'roomHeld': return isRoom(m.room) && isId(m.account) ? { t: 'roomHeld', room: m.room, account: m.account } : null;
    case 'roomReleased': return isRoom(m.room) && isId(m.account) && typeof m.left === 'boolean' ? { t: 'roomReleased', room: m.room, account: m.account, left: m.left } : null;
    case 'matchRecord': return readMatchRecordPart(m);
    default: return null;
  }
}

/**
 * MS-3: a match record's part as the supervisor forwards it -- its kind, its game, its match's identity and, within
 * `PIPE_MATCH_RECORD_MAX_BYTES` (the `v` dropped), the rest as sent; null otherwise. The shape inside is central's to read
 * (MS-4's intake); the pipe holds the frame to the link's bound.
 */
function readMatchRecordPart(m: Record<string, unknown>): MatchRecordPart | null {
  const match = m.match;
  if ((m.part !== 'open' && m.part !== 'round' && m.part !== 'close') || !isId(m.game) || !isObject(match)
    || !isText(match.room, 32) || !isSeq(match.serial) || !isSeq(match.startedAt)) return null;
  const { v: _v, ...part } = m;
  return utf8Bytes(part) <= PIPE_MATCH_RECORD_MAX_BYTES ? part as unknown as MatchRecordPart : null;
}

/** One end of a pipe, as the game and the supervisor see it. */
export interface PipeEnd<Out, In> {
  send(m: Out): void;
  /** The other end's messages, checked; `null` handed for a malformed one (logged by the caller). */
  onMessage(handler: (m: In | null) => void): void;
  /** The other end went (the channel closed). */
  onClose(handler: () => void): void;
  /**
   * LATER 373 (product track): resolves once every message sent so far has been written or dropped -- the process's last
   * messages (`bootFailed`, the last `replay`, `gameClosed`) waited on before its exit. Absent: nothing to wait for.
   */
  flush?(): Promise<void>;
}

/** SA-35's L2: a match process's log line, as its entries write them (`main.ts`): JSON on stdout, its time first. */
const STDOUT_LOG = (entry: Record<string, unknown>): void => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));

/** The process's channel as Node's `fork` gives it (`process.send`, `process.connected`, `message`, `disconnect`). */
export interface IpcProcess {
  send?: (message: unknown, handle?: undefined, options?: undefined, callback?: (error: Error | null) => void) => boolean;
  /** False once the channel has closed (Node's `process.connected`). */
  readonly connected?: boolean;
  on(event: 'message', handler: (m: unknown) => void): unknown;
  on(event: 'disconnect', handler: () => void): unknown;
}

/**
 * The match process's end of its IPC channel; null when the process has none (not forked with an IPC channel). The game's,
 * the standing room's and the forge lobby's processes all send through it (`main.ts`, `standing.ts`, `forgeProcess.ts`).
 *
 * SA-36 (the release review's H2): Node's `send` on a closed channel does not throw -- it returns false and, on the next
 * tick, emits `error` on the process (`ERR_IPC_CHANNEL_CLOSED`; a failed write the same), which with no listener is an
 * `uncaughtException` and `lastResort`'s exit 70 in the middle of the stop (the replay left a `.part`, the 4007 frames
 * unflushed). So a send once the channel is gone is a no-op, and every send passes a callback, which takes the error in
 * the event's place: a message the supervisor can no longer read is dropped, as its disconnect closes the game.
 *
 * SA-35's L2 (the server split's SA-42): a failed write (an EPIPE with `connected` still true, or the channel's close)
 * is said once, its error's code, to `log` -- the process's JSON lines on stdout by default; diagnosis only, the
 * disconnect still closes the game.
 *
 * PSYNC-3: `extension`, the edition's reader of an admit -- required, so a process says what it reads (`NO_SEAT_EXTENSION`:
 * nothing).
 */
export function ipcPipe(proc: IpcProcess, extension: ReadSeatExtension, log: (line: Record<string, unknown>) => void = STDOUT_LOG): PipeEnd<UpMessage, DownMessage> | null {
  if (typeof proc.send !== 'function') return null;
  const send = proc.send.bind(proc);
  let said = false;
  // LATER 373: the sends whose write has not called back yet, and the flushes waiting for them to reach none
  let pending = 0;
  const waiters: (() => void)[] = [];
  const settled = (): void => {
    if (pending > 0) pending--;
    if (pending === 0) for (const w of waiters.splice(0)) w();
  };
  const dropped = (err: Error | null): void => {
    settled();
    if (!err || said) return;                                            // null: the write went (Node's callback on success)
    said = true;
    log({ level: 'warn', msg: 'a message to the supervisor not written: dropped (logged once)', code: (err as NodeJS.ErrnoException).code ?? null });
  };
  return {
    send: (m) => {
      if (proc.connected === false) return;
      pending++;
      try { send({ v: PIPE_VERSION, ...m }, undefined, undefined, dropped); } catch { settled(); /* the channel is gone: its disconnect is on the way */ }
    },
    onMessage: (h) => { proc.on('message', (m) => h(parseDown(m, Date.now(), extension))); },
    onClose: (h) => { proc.on('disconnect', h); },
    flush: () => pending === 0 ? Promise.resolve() : new Promise<void>((ok) => { waiters.push(ok); }),
  };
}

/**
 * Two ends wired together in one process, delivering every message **synchronously**, in order (SA.R20: the comparison's
 * link, the tell on the round's own tick; the tests'). Each message goes through JSON and the parser on its way, as over
 * the IPC channel. `close()` tells both ends' close handlers. `extension` as `parseDown`'s.
 */
export function syncPipe(extension?: ReadSeatExtension): { match: PipeEnd<UpMessage, DownMessage>; supervisor: PipeEnd<DownMessage, UpMessage>; close(): void } {
  const toMatch: ((m: DownMessage | null) => void)[] = [];
  const toSupervisor: ((m: UpMessage | null) => void)[] = [];
  const closers: (() => void)[] = [];
  let open = true;
  const wire = (m: object): unknown => JSON.parse(JSON.stringify({ v: PIPE_VERSION, ...m }));
  return {
    match: {
      send: (m) => { if (open) { const w = parseUp(wire(m)); for (const h of toSupervisor) h(w); } },
      onMessage: (h) => { toMatch.push(h); },
      onClose: (h) => { closers.push(h); },
    },
    supervisor: {
      send: (m) => { if (open) { const w = parseDown(wire(m), Date.now(), extension); for (const h of toMatch) h(w); } },
      onMessage: (h) => { toSupervisor.push(h); },
      onClose: (h) => { closers.push(h); },
    },
    close: () => { if (!open) return; open = false; for (const c of closers) c(); },
  };
}
